import { displayError, encodings, type Charset, type Display } from './display'

export interface Profile {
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
  return { description: '', modifiedAt: undefined, encoding: 'UTF-8', display: {}, name: '', group: '', host: '', port: 22, user: '' }
}

export function profileError(value: unknown): string {
  if (!value || typeof value !== 'object') return '会话配置格式无效'
  const p = value as Profile
  if (Object.keys(p).some(k => !Object.hasOwn(blank(), k))) return '会话配置含未知字段'
  if (p.description !== undefined && (typeof p.description !== 'string' || p.description.length > 512 ||
    /[\x00-\x08\x0b\x0c\x0e-\x1f\u202a-\u202e\u2066-\u2069]/.test(p.description))) return '说明限 512 字，请检查控制字符'
  if (p.modifiedAt !== undefined && (!Number.isSafeInteger(p.modifiedAt) || p.modifiedAt < 0 || p.modifiedAt > 8640000000000000))
    return '修改时间无效'
  if (p.encoding !== undefined && !encodings.includes(p.encoding)) return '会话编码无效'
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
    password: string; trust: string; cols: number; rows: number
  }): Promise<{ id: string; fingerprint: string }>
  ReadSSH(id: string): Promise<string>
  CloseSSH(id: string): Promise<void>
  ResizeSSH(id: string, cols: number, rows: number): Promise<void>
}
