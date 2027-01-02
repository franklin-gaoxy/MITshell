import { expect, it, vi } from 'vitest'
import { createIdleSender, keepAliveDefaults, keepAliveError } from '../src/core/keepAlive'
import { blank, newProfile, sessionDefaults } from '../src/core/ssh'
import type { Intent } from '../src/core/send'

it('保活模板副本独立，间隔和字符串有界且禁止控制字符', () => {
  const keepAlive = keepAliveDefaults()
  const template = sessionDefaults({ ...blank(), keepAlive })
  const p = newProfile(template)
  p.keepAlive!.interval = 8
  expect(template.keepAlive?.interval).toBe(60)
  for (const patch of [{ interval: 0 }, { interval: 1.1 }, { idleInterval: 86401 }, { idle: true },
    { text: 'test\r' }, { text: '\x1b' }, { text: 'x'.repeat(65) }, { password: 'bad' }])
    expect(keepAliveError({ ...keepAlive, ...patch })).toBeTruthy()
})

it('空闲发送仅绑定原连接，流量重置计时，断开后排队内容失效', async () => {
  vi.useFakeTimers()
  let live = true
  const send = vi.fn(async (_intent: Intent) => {})
  const idle = createIdleSender(send, () => live)
  try {
    idle.start('a', { ...keepAliveDefaults(), idle: true, idleInterval: 2, text: ' ' })
    idle.start('b', keepAliveDefaults())
    await vi.advanceTimersByTimeAsync(1500)
    idle.touch('a')
    await vi.advanceTimersByTimeAsync(1000)
    expect(send).not.toHaveBeenCalled()
    live = false
    await vi.advanceTimersByTimeAsync(1000)
    expect(send).not.toHaveBeenCalled()
    live = true
    await vi.advanceTimersByTimeAsync(2000)
    expect(send).toHaveBeenCalledTimes(1)
    const sent = send.mock.calls[0][0]
    expect(sent).toMatchObject({ source: 'keepalive', targets: ['a'], text: ' ' })
    idle.stop('a')
    expect(sent.valid!()).toBe(false)
    await vi.advanceTimersByTimeAsync(60000)
    expect(send).toHaveBeenCalledTimes(1)
  } finally {
    idle.dispose()
    vi.useRealTimers()
  }
})
