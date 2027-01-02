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

// 会话级设置独立于旧版手动日志选项。空目录始终跟随当前数据目录。
export interface SessionLogging {
  autoStart: boolean
  directory: string
  filename: string
  mode: LogOptions['mode']
  sizeMiB: number
  timestamp: boolean
  timeFormat: string
}

export function sessionLogDefaults(): SessionLogging {
  return { autoStart: false, directory: '', filename: '%n_%Y-%m-%d_%t.log', mode: 'text',
    sizeMiB: 10, timestamp: false, timeFormat: '[%a]' }
}

const token = /%(?:\{(?:H|h|HN|hn)\}|[%nuYmdthMsNal])/g
const unsafe = /[<>:"/\\|?*\x00-\x1f\x7f]/g

function validTemplate(value: unknown): value is string {
  return typeof value === 'string' && value.trim() !== '' && value.length <= 128
    && !/[\x00-\x1f\x7f%]/.test(value.replace(token, ''))
}

export function sessionLogError(value: unknown): string {
  const p = value as SessionLogging
  if (!p || typeof p !== 'object' || Object.keys(p).some(k => !Object.hasOwn(sessionLogDefaults(), k))
    || !['text', 'raw'].includes(p.mode) || typeof p.autoStart !== 'boolean' || typeof p.timestamp !== 'boolean')
    return '日志设置无效'
  if (typeof p.directory !== 'string' || (p.directory && !/^[a-z]:[\\/][^<>:"|?*\x00-\x1f]*$/i.test(p.directory)))
    return '日志目录请填写本机绝对路径，留空使用默认目录'
  if (!validTemplate(p.filename) || p.filename.search(unsafe) >= 0 || !/^.+\.(log|txt|bin)$/i.test(p.filename)
    || /^(con|nul|prn|aux|com[1-9]|lpt[1-9]) *\./i.test(p.filename) || /^[. ]+\.(log|txt|bin)$/i.test(p.filename))
    return '日志文件名请使用有效的变量和 .log、.txt 或 .bin 扩展名，目录请单独选择'
  if (!validTemplate(p.timeFormat)) return '日志时间格式无效，请检查下方变量，百分号用 %% 表示'
  if (!Number.isInteger(p.sizeMiB) || p.sizeMiB < 1 || p.sizeMiB > 1024) return '日志分卷大小应为 1～1024 MiB 的整数'
  return ''
}

export function logPreview(pattern: string, profile: { name: string; host: string; user: string }, file: boolean, now = new Date()) {
  const pad = (n: number) => String(n).padStart(2, '0')
  const year = String(now.getFullYear()), month = now.getMonth() + 1, day = now.getDate()
  const hour = pad(now.getHours()), minute = pad(now.getMinutes()), second = pad(now.getSeconds())
  const time = [hour, minute, second].join(file ? '-' : ':')
  const host = profile.host || 'server.example'
  const values: Record<string, string> = {
    '%n': profile.name || '新建会话', '%u': profile.user || 'user', '%{H}': host, '%{h}': host.split('.')[0],
    '%{HN}': host, '%{hn}': host.split('.')[0],
    '%Y': year, '%m': pad(month), '%d': pad(day), '%h': hour, '%M': minute, '%s': second, '%t': time,
    '%N': String(now.getMilliseconds()).padStart(3, '0'), '%l': '1', '%%': '%',
    '%a': file ? [year, pad(month), pad(day)].join('-') + '_' + time : [year, month, day].join('/') + ' ' + time,
  }
  const result = pattern.replace(token, key => values[key])
  if (!file) return result
  const name = result.replace(unsafe, '_')
  const dot = name.lastIndexOf('.')
  return dot < 0 ? name : [...name.slice(0, dot).trim()].slice(0, 120).join('') + name.slice(dot)
}

export type RecordingOptions = LogOptions | SessionLogging
export interface LogPort {
  StartLog(id: string, options: RecordingOptions): Promise<string>
  StopLog(id: string): Promise<void>
  PickLogDirectory(): Promise<string>
  OpenLogs(id: string, directory: string): Promise<void>
  OpenLog(id: string): Promise<void>
  PauseLog(id: string, paused: boolean): Promise<void>
}
