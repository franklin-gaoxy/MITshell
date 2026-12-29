import type { Profile } from './ssh'

// 改名、移目录或删除时仅传标识，空目标表示删除。
export type KeyChange = { from: string; to: string }

// 与 Xshell 一致：凭据按会话保存，密码以本机账户加密写入独立文件，不进入会话配置。
export interface Secret {
  method: 'password' | 'key'
  password: string
  keyFile: string
}

export interface SecretPort {
  LoadSecret(key: string): Promise<{ value: Secret; found: boolean }>
  SaveSecret(key: string, value: Secret): Promise<void>
  DeleteSecret(key: string): Promise<void>
}

// 凭据以“组/名称”关联会话；重命名或改组时需同步迁移。
export function credentialKey(p: Pick<Profile, 'group' | 'name'>) {
  return p.group + '/' + p.name
}

// normalize 把后端返回的凭据补齐为固定结构：后端保存时省略空字段，空密码记录只有 method。
export function normalizeSecret(value: unknown): Secret | undefined {
  if (!value || typeof value !== 'object') return undefined
  const s = value as Record<string, unknown>
  if (s.method !== 'password' && s.method !== 'key') return undefined
  const field = (v: unknown) => v === undefined ? '' : v
  if (typeof field(s.password) !== 'string' || typeof field(s.keyFile) !== 'string') return undefined
  return { method: s.method, password: field(s.password) as string, keyFile: field(s.keyFile) as string }
}

export function secretError(value: unknown): string {
  const s = normalizeSecret(value)
  if (!s) return '凭据格式无效'
  if (s.method === 'password' && (s.keyFile || s.password.length > 4096)) return '密码过长或含有多余字段'
  if (s.method === 'key' && (s.password || !s.keyFile || /[\x00\r\n]/.test(s.keyFile))) return '私钥路径无效'
  return ''
}

// 服务器拒绝凭据或私钥无法读取时，已记住的凭据失效，需要重新输入；网络、指纹等问题保留凭据。
export function rejected(error: string) {
  return error.includes('SSH 认证未完成') || error.includes('无法加载私钥')
}

export const rejectedMessage = 'SSH 服务器拒绝了已保存的密码，请再试一次'
export const rejectedKeyMessage = '已保存的私钥无法使用，请重新选择'
