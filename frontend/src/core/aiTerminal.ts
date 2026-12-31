import type { Terminal } from '@xterm/xterm'

export type Access = 'off' | 'read' | 'write'
export interface AIRequest {
  windowId: string
  owner: string
  tool: string
  args: {
    terminalId?: string; requestId?: string; taskId?: string; text?: string; command?: string
    timeoutMs?: number; continuous?: boolean; waitMs?: number; cursor?: number
    lines?: number; offset?: number; profile?: unknown
  }
}
export type AIReply = Record<string, unknown>
export const fail = (code: string) => ({ ok: false, code })
const limit = 256 * 1024
const page = 16384

// 单调游标以 JS 字符串偏移计数，页边界不拆开代理对。
export class Output {
  private text = ''
  private base = 0
  append(value: string) {
    this.text += value
    if (this.text.length <= limit) return
    let drop = this.text.length - limit
    if (/[\uDC00-\uDFFF]/.test(this.text[drop])) drop++
    this.text = this.text.slice(drop)
    this.base += drop
  }
  get end() { return this.base + this.text.length }
  read(cursor: number) {
    if (cursor > this.end || cursor < 0) return fail('INVALID_CURSOR')
    const start = Math.max(cursor - this.base, 0)
    let end = Math.min(this.text.length, start + page)
    if (/[\uD800-\uDBFF]/.test(this.text[end - 1])) end--
    return { output: this.text.slice(start, end), nextCursor: this.base + end,
      truncated: cursor < this.base, hasMore: end < this.text.length }
  }
}

// 历史按物理行从尾部翻页。无行数参数时只读用户当前视口。
export function snapshot(term: Terminal, lines?: number, offset = 0) {
  const b = term.buffer.active
  const end = lines ? Math.max(0, b.length - offset) : Math.min(b.length, b.viewportY + term.rows)
  const start = lines ? Math.max(0, end - lines) : b.viewportY
  const rows: string[] = []
  let bytes = 0
  for (let i = end - 1; i >= start; i--) {
    const row = b.getLine(i)?.translateToString(true) ?? ''
    if (rows.length && bytes + row.length > 65536) break
    rows.push(row)
    bytes += row.length
  }
  return { ok: true, output: rows.reverse().join('\n'), totalLines: b.length,
    nextOffset: end > rows.length ? b.length - end + rows.length : null, buffer: b.type }
}

export function token() {
  return Array.from(crypto.getRandomValues(new Uint8Array(16)), b => b.toString(16).padStart(2, '0')).join('')
}

type Status = 'running' | 'stopping' | 'exited' | 'cancelled' | 'timed_out' | 'unknown'
export type Write = (text: string, valid: () => boolean) => Promise<boolean>

// 同一 PTY 只解析本次发送生成的随机 OSC 边界。原始字节仍交给 xterm 渲染。
export class SharedTask {
  readonly id = token()
  readonly output = new Output()
  readonly startedAt = Date.now()
  private readonly nonce = token()
  private readonly begin = '\x1b]777;MITshell;' + this.nonce + ';start\x07'
  private readonly end = '\x1b]777;MITshell;' + this.nonce + ';end;'
  private pending = ''
  private started = false
  continuous = false
  private timer?: ReturnType<typeof setTimeout>
  private readonly waiting = new Set<() => void>()
  status: Status = 'running'
  reason = ''
  exitCode: number | null = null
  constructor(readonly owner: string, readonly request: string, private write: Write,
    private changed: () => void) {}

  get active() { return this.status === 'running' || this.status === 'stopping' }

  info() {
    return { ok: true, taskId: this.id, status: this.status, exitCode: this.exitCode, reason: this.reason,
      startedAt: this.startedAt, boundaryDetected: this.started }
  }

  // 记录运行模式，撤销持续权限不会干扰限时任务。
  async start(command: string, timeout: number | null) {
    this.continuous = timeout === null
    // 单引号转义后交给当前 POSIX shell，保留 cd 等对当前会话的影响。
    const quoted = "'" + command.replaceAll("'", "'\\''") + "'"
    const mark = "printf '\\033]777;MITshell;" + this.nonce
    const line = mark + ";start\\007'; eval " + quoted + "; " + mark + ";end;%d\\007' \"$?\"\r"
    if (timeout !== null) this.timer = setTimeout(() => void this.stop('timeout'), timeout)
    const sent = await this.write(line, () => this.status === 'running')
    if (!sent && this.active) this.unknown('delivery')
    return this.info()
  }

  private wake() {
    for (const notify of this.waiting) notify()
    this.waiting.clear()
  }
  private finish(status: Status) {
    clearTimeout(this.timer)
    this.status = status
    this.pending = ''
    this.wake()
    this.changed()
  }
  unknown(reason: string) {
    if (!this.active) return
    this.reason = reason
    this.finish('unknown')
  }
  feed(text: string) {
    if (!this.active) return
    this.pending += text
    if (!this.started) {
      const at = this.pending.indexOf(this.begin)
      if (at < 0) { this.pending = this.pending.slice(1 - this.begin.length); return }
      this.started = true
      this.pending = this.pending.slice(at + this.begin.length)
    }
    const at = this.pending.indexOf(this.end)
    if (at >= 0) {
      this.output.append(this.pending.slice(0, at))
      this.pending = this.pending.slice(at)
      const tail = this.pending.slice(this.end.length)
      const match = /^(\d{1,3})\x07/.exec(tail)
      if (!match) {
        if (tail.length > 3) this.unknown('invalid_boundary')
        return
      }
      this.exitCode = Number(match[1])
      this.finish(this.reason === 'timeout' ? 'timed_out' : this.reason ? 'cancelled' : 'exited')
      return
    }
    let keep = Math.min(this.pending.length, this.end.length - 1)
    while (keep && !this.pending.endsWith(this.end.slice(0, keep))) keep--
    this.output.append(this.pending.slice(0, this.pending.length - keep))
    this.pending = keep ? this.pending.slice(-keep) : ''
    this.wake()
  }

  async read(cursor = 0, waitMs = 0) {
    if (waitMs && this.active && cursor === this.output.end) {
      await new Promise<void>(resolve => {
        const done = () => { clearTimeout(timer); this.waiting.delete(done); resolve() }
        const timer = setTimeout(done, waitMs)
        this.waiting.add(done)
      })
    }
    return { ...this.info(), ...this.output.read(cursor) }
  }

  async stop(reason: string) {
    if (this.status !== 'running') return this.info()
    clearTimeout(this.timer)
    this.reason = reason
    this.status = 'stopping'
    this.changed()
    this.wake()
    // 未观察到开始边界时，不能把中断误投给原先的前台程序。
    if (!this.started) this.unknown(reason)
    else {
      this.timer = setTimeout(() => this.unknown(reason), 2000)
      const sent = await this.write('\x03', () => this.status === 'stopping')
      if (!sent) this.unknown(reason)
    }
    return this.info()
  }
}
