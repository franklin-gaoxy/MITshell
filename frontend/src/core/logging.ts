export interface LogOptions {
  mode: 'text' | 'raw'
  folder: string
  prefix: string
  sizeMiB: number
  days: number
  timestamp: boolean
}

export function logDefaults(): LogOptions {
  return { mode: 'text', folder: '默认', prefix: 'SSH', sizeMiB: 10, days: 0, timestamp: true }
}

export function logError(value: unknown): string {
  const p = value as LogOptions
  if (!p || typeof p !== 'object' || Object.keys(p).some(k => !Object.hasOwn(logDefaults(), k))
    || !['text', 'raw'].includes(p.mode) || typeof p.timestamp !== 'boolean') return '日志格式无效'
  for (const name of [p.folder, p.prefix]) {
    if (typeof name !== 'string' || !/^[\p{Script=Han}a-zA-Z0-9_-]{1,32}$/u.test(name))
      return '子目录和前缀限 1～32 个汉字、字母、数字、下划线或短横线'
  }
  if (!Number.isInteger(p.sizeMiB) || p.sizeMiB < 1 || p.sizeMiB > 1024) return '分卷大小应为 1～1024 MiB 的整数'
  if (!Number.isInteger(p.days) || p.days < 0 || p.days > 3650) return '保留天数应为 0～3650 的整数'
  return ''
}

export interface LogPort {
  StartLog(id: string, options: LogOptions): Promise<string>
  StopLog(id: string): Promise<void>
  OpenLogs(): Promise<void>
  OpenLog(id: string): Promise<void>
  PauseLog(id: string, paused: boolean): Promise<void>
}
