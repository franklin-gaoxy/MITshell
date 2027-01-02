import { displayError, encodings, type Charset, type Display } from './display'
import { keepAliveError, type KeepAlive } from './keepAlive'
import { sessionLogError, type SessionLogging } from './logging'

export interface Profile {
  keepAlive?: KeepAlive
  logging?: SessionLogging
  keyId?: string
  description?: string
  modifiedAt?: number
  encoding?: Charset
  display?: Display
  name: string
  group: string
  host: string
  port: number
  user: string
}

export function blank(): Profile {
  return { keepAlive: undefined, logging: undefined, keyId: undefined, description: '', modifiedAt: undefined, encoding: 'UTF-8', display: {}, name: '', group: '', host: '', port: 22, user: '' }
}

// 默认属性只预填新建表单，不包含主机、会话标识或登录凭据。
export type SessionDefaults = Pick<Profile, 'port' | 'user' | 'encoding' | 'display' | 'logging' | 'keepAlive'>
export function sessionDefaults(p: Profile): SessionDefaults {
  return { port: p.port, user: p.user, encoding: p.encoding, display: { ...p.display }, logging: p.logging && { ...p.logging },
    keepAlive: p.keepAlive && { ...p.keepAlive } }
}

// 复用会话字段校验。模板允许留空用户名，正式登录仍须填写。
export function defaultsError(value: unknown): string {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return '默认会话属性无效'
  const p = value as SessionDefaults
  const fields = sessionDefaults(blank())
  if (Object.keys(p).some(/* 限定可预填字段 */ key => !Object.hasOwn(fields, key))) return '默认会话属性含未知字段'
  return profileError({ ...p, name: 'default', group: '', host: 'example.invalid', user: p.user === '' ? 'user' : p.user })
}

// 每个编辑器使用独立副本，取消时不会修改默认值。
export function newProfile(value: unknown, inheritGlobal = false): Profile {
  // 未指定模板时以 XTerm 起步。已显式选过全局配色时继续继承用户选择。
  if (defaultsError(value)) return inheritGlobal ? blank() : { ...blank(), display: { theme: 'xterm' } }
  const p = value as SessionDefaults
  return { ...blank(), ...p, display: { ...p.display }, logging: p.logging && { ...p.logging },
    keepAlive: p.keepAlive && { ...p.keepAlive } }
}

export function profileError(value: unknown): string {
  if (!value || typeof value !== 'object') return '会话配置格式无效'
  const p = value as Profile
  if (Object.keys(p).some(k => !Object.hasOwn(blank(), k))) return '会话配置含未知字段'
  if (p.keyId !== undefined && (typeof p.keyId !== 'string' || !/^[a-f0-9]{64}$/.test(p.keyId))) return '用户密钥标识无效'
  if (p.description !== undefined && (typeof p.description !== 'string' || p.description.length > 512 ||
    /[\x00-\x08\x0b\x0c\x0e-\x1f\u202a-\u202e\u2066-\u2069]/.test(p.description))) return '说明限 512 字，请检查控制字符'
  if (p.modifiedAt !== undefined && (!Number.isSafeInteger(p.modifiedAt) || p.modifiedAt < 0 || p.modifiedAt > 8640000000000000))
    return '修改时间无效'
  if (p.encoding !== undefined && !encodings.includes(p.encoding)) return '会话编码无效'
  if (p.keepAlive !== undefined) {
    const error = keepAliveError(p.keepAlive)
    if (error) return error
  }
  if (p.logging !== undefined) {
    const error = sessionLogError(p.logging)
    if (error) return error
  }
  if (p.display !== undefined) {
    const error = displayError(p.display)
    if (error) return error
  }
  for (const field of [p.name, p.group, p.host, p.user]) {
    if (typeof field !== 'string' || field.length > 253 || field !== field.trim()
      || /[\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]/.test(field)) return '请检查字段长度、空格或控制字符'
  }
  if (!p.name || !p.user || /[@/\\\s]/.test(p.user)) return '请填写名称和用户名，用户名不能包含空格、@ 或斜线'
  if (!p.host || /[\s/@\\?#\[\]]/.test(p.host) || (p.host.includes(':') && !/^[0-9a-f:]*:[0-9a-f:]*:[0-9a-f:]*$/i.test(p.host)))
    return '请填写主机名或 IP 地址，端口请单独填写'
  if (!Number.isInteger(p.port) || p.port < 1 || p.port > 65535) return '端口应为 1～65535 的整数'
  return ''
}

export function profilesError(value: unknown): string {
  if (!Array.isArray(value)) return '会话列表格式无效'
  const seen = new Set<string>()
  for (const p of value) {
    const error = profileError(p)
    if (error) return error
    const key = JSON.stringify([p.group, p.name])
    if (seen.has(key)) return '同一组内的会话不能重名'
    seen.add(key)
  }
  return ''
}

export function endpoint(p: Profile) {
  return 'ssh://' + p.user + '@' + (p.host.includes(':') ? '[' + p.host + ']' : p.host) + ':' + p.port
}

export interface SSHPort {
  ConnectSSH(request: Pick<Profile, 'name' | 'group' | 'host' | 'port' | 'user' | 'encoding'> & {
    keepAliveSeconds: number; tcpKeepAlive: boolean
    password: string; keyFile: string; trust: string; cols: number; rows: number
  }): Promise<{ id: string; fingerprint: string }>
  ReadSSH(id: string): Promise<string>
  CloseSSH(id: string): Promise<void>
  ResizeSSH(id: string, cols: number, rows: number): Promise<void>
}
