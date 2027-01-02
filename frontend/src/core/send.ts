export type Source = 'keepalive' | 'ai' | 'terminal' | 'paste' | 'quick' | 'composer' | 'history' | 'shortcut'
export type Input = { version: 1; sessionId: string; source: Source; text: string }
export type Receipt = { sessionId: string; output: string }
export interface Transport {
  send(input: Input): Promise<Receipt>
}
export type Intent = {
  source: Source
  text: string
  targets: readonly string[]
  execute?: boolean
  valid?: () => boolean
}
// text 供确认界面预览内容；确认期间不得据此改写目标。
export type Confirm = (targets: readonly string[], multiline: boolean, text: string, execute: boolean, source: Source) => Promise<boolean>

// Each session owns its own queue. Nothing inside an await reads the active pane.
export function createDispatcher(port: Transport, confirm: Confirm) {
  const tails = new Map<string, Promise<void>>()
  const queues = new Map<string, { count: number; bytes: number }>()
  const encoder = new TextEncoder()
  function enqueue(input: Input, valid?: () => boolean) {
    const id = input.sessionId
    const queue = queues.get(id) ?? { count: 0, bytes: 0 }
    const bytes = encoder.encode(input.text).length
    if (queue.count >= 256 || queue.bytes + bytes > 1024 * 1024)
      return Promise.reject(new Error('发送队列已满或内容超过 1 MiB，本次输入未发送'))
    queue.count++
    queue.bytes += bytes
    queues.set(id, queue)
    const pending = (tails.get(id) ?? Promise.resolve()).then(async () => {
      if (valid && !valid()) throw new Error('操作已取消或目标已失效')
      const reply = await port.send(input)
      if (reply.sessionId !== id) throw new Error('回执目标不匹配')
      return reply
    })
    const tail = pending.then(() => {}, () => {})
    tails.set(id, tail)
    void tail.then(() => {
      queue.bytes -= bytes
      queue.count--
      if (!queue.count) queues.delete(id)
      if (tails.get(id) === tail) tails.delete(id)
    })
    return pending
  }
  return async function dispatch(intent: Intent) {
    const { source, targets, text, execute } = intent
    const ids = Object.freeze([...new Set(targets)])
    if (!ids.length || ids.some(id => !id.trim())) throw new Error('缺少目标会话')
    const raw = source === 'keepalive' || source === 'ai' || source === 'terminal' || source === 'paste'
    if (raw && (ids.length !== 1 || execute)) throw new Error('原始输入只能发往一个目标，禁止追加回车')
    if (!text.length) return []
    const multiline = source !== 'terminal' && source !== 'ai' && /[\r\n]/.test(text)
    if ((ids.length > 1 || multiline) && !(await confirm(ids, multiline, text, !!execute, source))) return []
    const payload = execute && !/[\r\n]$/.test(text) ? text + '\r' : text
    const results = await Promise.allSettled(ids.map(sessionId =>
      enqueue({ version: 1, sessionId, source, text: payload }, intent.valid)))
    return results.map((result, i) => ({ sessionId: ids[i], result }))
  }
}
