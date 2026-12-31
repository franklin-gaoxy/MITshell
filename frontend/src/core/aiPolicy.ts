import type { Profile } from './ssh'
import type { Access } from './aiTerminal'

export type Target = Pick<Profile, 'name' | 'group' | 'host' | 'user' | 'port'>
export interface Rights {
  open: 'deny' | 'ask' | 'allow'
  close: boolean
  continuous?: boolean // 兼容旧配置，只有显式 true 才能取消总时限
  share: Access
  independent: boolean
  commands?: string // 仅限单个会话，每行一条完整命令
  saved: boolean
}
export type Permissions = { catalog: Access | 'ask'; defaults: Rights; rules: {target: Target; rights: Rights}[] }
export type AIState = { enabled: boolean; permissions: Permissions; timeout?: number }
export type AIEvent = { time: string; action: string; caller: string; target: string; result: string }
export const baseline: Permissions = { catalog: 'read', defaults: {
  open: 'ask', close: false, continuous: false, share: 'write', independent: true, saved: true,
}, rules: [] }
export const blocked: Rights = { open: 'deny', close: false, continuous: false, share: 'off', independent: false, saved: false }
export const disabled: Permissions = { catalog: 'off', defaults: blocked, rules: [] }

export function target({ group, name, user, host, port }: Target): Target { return { group, name, user, host, port } }
export function same(a: Target, b: Target) {
  return a.name === b.name && a.group === b.group && a.user === b.user && a.host === b.host && a.port === b.port
}
export function rights(p: Permissions, t: Target) {
  return p.rules.find(r => same(r.target, t))?.rights ?? p.defaults
}
// 只替换编辑副本，取消设置不修改生效中的对象。
export function setRule(p: Permissions, t: Target, r?: Rights): Permissions {
  const rules = p.rules.filter(v => !same(v.target, t))
  if (r) rules.push({ target: target(t), rights: { ...r } })
  return { ...p, rules }
}
const validAccess = (s: unknown) => s === 'write' || s === 'read' || s === 'off'
// 旧规则可缺少开关，字符串等非法值不能被当成授权。
function validRights(r: Rights) {
  return !!r && (r.commands === undefined || (typeof r.commands === 'string' && r.commands.length <= 16384 && !/[\r\0]/.test(r.commands))) && (r.continuous === undefined || typeof r.continuous === 'boolean') && validAccess(r.share) && ['deny', 'ask', 'allow'].includes(r.open) &&
    [r.close, r.saved, r.independent].every(v => typeof v === 'boolean')
}
// 旧版 write 保留可读取性，只有显式 ask 才能逐次确认写入。
export function validPermissions(value: unknown): value is Permissions {
  const p = value as Permissions
  if (!p || (!validAccess(p.catalog) && p.catalog !== 'ask') || !validRights(p.defaults) || !!p.defaults.commands || p.defaults.open === 'allow' || !Array.isArray(p.rules)) return false
  const keys = new Set<string>()
  return p.rules.every(r => {
    const t = r?.target
    if (!t || ![t.group, t.name, t.host, t.user].every(x => typeof x === 'string') ||
      !t.name || !t.host || !t.user || !Number.isInteger(t.port) || t.port < 1 || t.port > 65535 || !validRights(r.rights)) return false
    const key = JSON.stringify(target(t))
    if (keys.has(key)) return false
    keys.add(key)
    return true
  })
}
export function permissions(value: unknown) {
  return value === undefined ? baseline : validPermissions(value) ? value : disabled
}
