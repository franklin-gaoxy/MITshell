import type { Intent } from './send'

export interface KeepAlive {
  ssh: boolean
  interval: number
  tcp: boolean
  idle: boolean
  idleInterval: number
  text: string
}

export function keepAliveDefaults(): KeepAlive {
  return { ssh: true, interval: 60, tcp: false, idle: false, idleInterval: 60, text: '' }
}

export function keepAliveError(p: KeepAlive): string {
  if (!p || typeof p !== 'object' || Object.keys(p).some(k => !Object.hasOwn(keepAliveDefaults(), k))
    || typeof p.ssh !== 'boolean' || typeof p.tcp !== 'boolean' || typeof p.idle !== 'boolean')
    return '保持活动状态配置无效'
  for (const n of [p.interval, p.idleInterval]) {
    if (!Number.isInteger(n) || n < 1 || n > 86400) return '保持活动状态的间隔应为 1～86400 秒的整数'
  }
  if (typeof p.text !== 'string' || p.text.length > 64 || /[\x00-\x1f\x7f-\x9f\u2028\u2029]/.test(p.text) || (p.idle && !p.text))
    return '保持活动状态的字符串限 1～64 个字符，不能包含换行或控制符'
  return ''
}

// 每个运行 ID 单独计时。等待发送期间若发生输入、输出或断开，已排队的空闲文本立即失效。
export function createIdleSender(send: (intent: Intent) => Promise<unknown>, available: (id: string) => boolean) {
  const timers = new Map<string, { timer?: ReturnType<typeof setTimeout>; touch: () => void }>()
  function stop(id: string) {
    clearTimeout(timers.get(id)?.timer)
    timers.delete(id)
  }
  function start(id: string, options: KeepAlive) {
    stop(id)
    if (!options.idle || keepAliveError(options)) return
    const { text, idleInterval } = options
    const delay = idleInterval * 1000
    let revision = 0
    const state = { timer: undefined as ReturnType<typeof setTimeout> | undefined, touch }
    function touch() {
      revision++
      clearTimeout(state.timer)
      state.timer = setTimeout(tick, delay)
    }
    async function tick() {
      const expected = revision
      const current = () => timers.get(id) === state && revision === expected
      const valid = () => current() && available(id)
      try {
        if (valid()) await send({ source: 'keepalive', targets: [id], text, valid })
      } finally {
        if (current()) touch()
      }
    }
    timers.set(id, state)
    touch()
  }
  return { start, stop, touch: (id: string) => timers.get(id)?.touch(), dispose: () => timers.forEach((_, id) => stop(id)) }
}
