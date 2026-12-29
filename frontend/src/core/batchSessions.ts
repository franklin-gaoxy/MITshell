import { credentialKey } from './secrets'
import { profileError, type Profile } from './ssh'

export const batchLimit = 1024

// 以无符号整数表示 IPv4，允许跨网段，拒绝含歧义的八进制写法。
function ipv4(value: string) {
  const parts = value.split('.')
  if (parts.length !== 4 || parts.some(/* 每段为十进制 0～255 */ part =>
    !/^(0|[1-9]\d{0,2})$/.test(part) || Number(part) > 255)) return undefined
  return parts.reduce(/* 从高位开始累加 */ (sum, part) => sum * 256 + Number(part), 0)
}

// 先检查数量再分配列表。起止地址都包含，末地址可只填最后一段。
export function addressRange(input: string): { hosts: string[]; error: string } {
  const parts = input.trim().split(/\s*[-~～—–至到]\s*/)
  const start = ipv4(parts[0])
  const right = parts[1] ?? ''
  const end = ipv4(right.includes('.') ? right : parts[0].slice(0, parts[0].lastIndexOf('.') + 1) + right)
  if (parts.length !== 2 || start === undefined || end === undefined)
    return { hosts: [], error: '请输入有效的 IPv4 范围，例如 192.0.2.100-110' }
  if (end < start) return { hosts: [], error: '结束地址不能小于起始地址' }
  if (end - start + 1 > batchLimit) return { hosts: [], error: '每次最多创建 ' + batchLimit + ' 个会话，请分段输入' }
  const hosts = Array.from({ length: end - start + 1 }, /* 逐个还原 IP */ (_, i) => {
    const n = start + i
    return [n >>> 24, n >>> 16 & 255, n >>> 8 & 255, n & 255].join('.')
  })
  return { hosts, error: '' }
}

// 预览与提交使用同一份会话数据，密码始终由独立参数传递。
export function planSessions(input: string, base: Profile, existing: Profile[]) {
  const range = addressRange(input)
  const keys = new Set(existing.map(credentialKey))
  const hosts = new Set(existing.filter(/* 同组同账号和端口才视为相同连接 */ p =>
    p.group === base.group && p.user === base.user && p.port === base.port).map(p => p.host))
  const profiles: Profile[] = []
  const rows = range.hosts.map(/* 使用 IP 作为名称，不覆盖已有凭据 */ host => {
    const p: Profile = { ...base, host, name: host, display: { ...base.display } }
    const skip = keys.has(credentialKey(p)) ? '名称已存在' : hosts.has(host) ? '连接已存在' : ''
    if (!skip) profiles.push(p)
    return { host, skip }
  })
  const error = range.error || (!profiles.length ? '范围内的会话均已存在' : profileError(profiles[0]))
  return { profiles, rows, error }
}
