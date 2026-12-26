import type { Profile } from './ssh'

export const columns = ['名称', '主机', '用户名', '协议', '端口', '说明', '修改时间']
export type Row = { key: string; name: string; index: number; profile?: Profile }

export function listRows(profiles: Profile[], folder: string, filter: string, sort: number, reverse: boolean): Row[] {
  const query = filter.trim().toLowerCase()
  const folders = new Set<string>()
  const rows: Row[] = []
  profiles.forEach((p, index) => {
    if (folder && folder !== p.group) return
    if (!query && !folder && p.group) {
      folders.add(p.group)
      return
    }
    if (query && ![p.name, p.host, p.user, p.group, p.description, p.port, 'SSH'].some(
      value => String(value ?? '').toLowerCase().includes(query))) return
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
  const groups = [...folders].sort((a, b) => collator.compare(a, b) * (sort === 0 ? direction : 1))
    .map(name => ({ key: 'g' + name, name, index: -1 }))
  return [...groups, ...rows]
}

export function localTime(ms?: number) {
  if (ms === undefined) return ''
  const date = new Date(ms)
  const two = (n: number) => String(n).padStart(2, '0')
  return date.getFullYear() + '-' + two(date.getMonth() + 1) + '-' + two(date.getDate()) + ' ' +
    [date.getHours(), date.getMinutes(), date.getSeconds()].map(two).join(':')
}
