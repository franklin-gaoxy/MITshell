import { credentialKey } from './secrets'
import type { Profile } from './ssh'

export const columns = ['名称', '主机', '用户名', '协议', '端口', '说明', '修改时间']
export type Row = { key: string; name: string; index: number; path?: string; profile?: Profile }

// 只复制会话表单中的公开字段，外观使用独立副本，不访问系统剪贴板或凭据存储。
export function snapshotProfile(p: Profile): Profile {
  return {
    name: p.name, group: p.group, host: p.host, port: p.port, user: p.user,
    keepAlive: p.keepAlive && { ...p.keepAlive },
    logging: p.logging && { ...p.logging },
    description: p.description, encoding: p.encoding, display: p.display && { ...p.display },
  }
}

// 同组生成带序号的副本，跨组尽量保留原名。也要避开已有凭据关联键。
export function pastedProfile(source: Profile, group: string, profiles: Profile[]): Profile {
  return allocateCopy(source, group, new Set(profiles.map(credentialKey)))
}

// 整批共用名称索引，避免每粘贴一行都重新扫描会话列表。
export function pasteMany(sources: Profile[], group: string, profiles: Profile[]) {
  const occupied = new Set(profiles.map(credentialKey))
  const modifiedAt = Date.now()
  return sources.map(source => {
    const copy = allocateCopy(source, group, occupied)
    occupied.add(credentialKey(copy))
    return { ...copy, modifiedAt }
  })
}
function allocateCopy(source: Profile, group: string, occupied: Set<string>): Profile {
  occupied.add(credentialKey(source))
  const profile = { ...snapshotProfile(source), group }
  let count = 0
  while (occupied.has(credentialKey(profile))) {
    count++
    const suffix = count === 1 ? ' - 副本' : ' - 副本 (' + count + ')'
    // 名称限 253 个 UTF-16 单元，截断时不要拆开代理对。
    const prefix = source.name.slice(0, 253 - suffix.length).replace(/[\uD800-\uDBFF]$/, '').trimEnd()
    profile.name = prefix + suffix
  }
  return profile
}

// 目录沿用现有分组字段，反斜线表示层级。旧配置里不规范的名字仍可作为单层分组打开。
export function validFolder(path: unknown): path is string {
  return typeof path === 'string' && path.length <= 253 &&
    !/[\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]/.test(path) &&
    path.split('\\').every(/* 每级都有有效名称 */ part => part && part === part.trim() && part !== '.' && part !== '..')
}

export function parentFolder(path: string) {
  return validFolder(path) ? path.slice(0, Math.max(0, path.lastIndexOf('\\'))) : ''
}

// 显式目录保留空文件夹，已有会话按需补齐所有父级。
export function folderPaths(profiles: Profile[], explicit: string[] = []): string[] {
  const paths = new Set<string>()
  for (let path of [...explicit, ...profiles.map(p => p.group)]) {
    while (path && !paths.has(path)) {
      paths.add(path)
      path = parentFolder(path)
    }
  }
  return [...paths].sort()
}

// 列表和侧边栏的搜索使用相同字段。
function matches(p: Profile, query: string) {
  return [p.name, p.host, p.user, p.group, p.description, p.port, 'SSH'].some(
    value => String(value ?? '').toLowerCase().includes(query))
}

export type SessionNode = {
  key: string; name: string; path: string; profile?: Profile; children: SessionNode[]
}

// 先建立完整目录索引，避免每展开一个文件夹都重新扫描全部会话。
export function sessionTree(profiles: Profile[], explicit: string[]): SessionNode {
  const root: SessionNode = { key: 'g', name: '所有会话', path: '', children: [] }
  const folders = new Map([['', root]])
  // folderPaths 按完整路径排序，相同前缀的父目录排在子目录之前。
  for (const path of folderPaths(profiles, explicit)) {
    const parent = folders.get(parentFolder(path))!
    const name = parent.path ? path.slice(parent.path.length + 1) : path
    const node: SessionNode = { key: 'g' + path, name, path, children: [] }
    folders.set(path, node)
    parent.children.push(node)
  }
  for (const profile of profiles) {
    const { group, name } = profile
    folders.get(group)!.children.push({
      key: 'p' + JSON.stringify([group, name]), name, path: group, profile, children: [],
    })
  }
  const collator = new Intl.Collator('zh-CN', { numeric: true, sensitivity: 'base' })
  for (const folder of folders.values()) {
    folder.children.sort((a, b) => Number(!!a.profile) - Number(!!b.profile) || collator.compare(a.name, b.name))
  }
  return root
}

export function treeRows(root: SessionNode, filter: string, collapsed: Set<string>) {
  const query = filter.trim().toLowerCase()
  const rows: { node: SessionNode; depth: number; expanded?: boolean }[] = []
  // 保留匹配项的祖先节点。折叠时仍用原目录统计直接子项。
  function visit(node: SessionNode, depth: number) {
    if (node.profile && query && !matches(node.profile, query)) return
    const index = rows.length
    const expanded = node.children.length ? !collapsed.has(node.key) : undefined
    rows.push({ node, depth, expanded })
    if (expanded || query) for (const child of node.children) visit(child, depth + 1)
    if (!query || node.profile) return
    if (depth && rows.length === index + 1 && !node.path.toLowerCase().includes(query)) rows.pop()
    else if (expanded === false) rows.length = index + 1
  }
  visit(root, 0)
  return rows
}

// 正常视图只展示直接子项，搜索覆盖当前目录的整棵子树。
export function listRows(profiles: Profile[], folder: string, filter: string, sort: number, reverse: boolean, explicit: string[] = []): Row[] {
  const query = filter.trim().toLowerCase()
  const folders = query ? [] : folderPaths(profiles, explicit).filter(path => parentFolder(path) === folder)
  const rows: Row[] = []
  profiles.forEach((p, index) => {
    if (folder !== p.group && (!query || (folder && !p.group.startsWith(folder + '\\')))) return
    if (query && !matches(p, query)) return
    rows.push({ key: 'p' + index, name: p.name, index, profile: p })
  })
  const collator = new Intl.Collator('zh-CN', { numeric: true, sensitivity: 'base' })
  const direction = reverse ? -1 : 1
  function value(p: Profile) {
    return [p.name, p.host, p.user, 'SSH', p.port, p.description ?? '', p.modifiedAt ?? 0][sort]
  }
  rows.sort((a, b) => {
    const x = value(a.profile!), y = value(b.profile!)
    const order = typeof x === 'number' && typeof y === 'number' ? x - y : collator.compare(String(x), String(y))
    return direction * (order || collator.compare(a.name, b.name))
  })
  const groups = folders.sort((a, b) => collator.compare(a, b) * (sort === 0 ? direction : 1))
    .map(path => ({ key: 'g' + path, name: folder ? path.slice(folder.length + 1) : path, path, index: -1 }))
  return [...groups, ...rows]
}

export function localTime(ms?: number) {
  if (ms === undefined) return ''
  const date = new Date(ms)
  const two = (n: number) => String(n).padStart(2, '0')
  return date.getFullYear() + '-' + two(date.getMonth() + 1) + '-' + two(date.getDate()) + ' ' +
    [date.getHours(), date.getMinutes(), date.getSeconds()].map(two).join(':')
}
