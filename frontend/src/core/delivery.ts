import { createDispatcher, type Intent, type Transport, type Confirm } from './send'

// 在队列真正写入时检查会话。绑定稳定运行 ID，排队期间关闭的目标不能被替换。
export function createDelivery(port: Transport, confirm: Confirm, live: (id: string) => boolean,
  write?: (id: string, text: string) => void) {
  const dispatch = createDispatcher({
    // 每个目标独立校验回执，慢目标不阻塞其他目标的输出。
    async send(input) {
      const id = input.sessionId
      if (!live(id)) throw new Error('会话已关闭')
      const reply = await port.send(input)
      if (reply.sessionId !== id) throw new Error('回执目标不匹配')
      if (!live(id)) throw new Error('回执到达前会话已关闭')
      write?.(id, reply.output)
      return reply
    },
  }, confirm)
  // 取消与空输入都不算成功。完整收集失败项，不对已成功目标重发。
  return async function deliver(intent: Intent) {
    const results = await dispatch(intent)
    const failures: { id: string; reason: string }[] = []
    for (const { sessionId, result } of results) {
      if (result.status === 'rejected') failures.push({
        id: sessionId, reason: result.reason instanceof Error ? result.reason.message : '发送失败',
      })
    }
    return { ok: results.length > 0 && !failures.length, count: results.length, failures }
  }
}
