import { afterEach, expect, it, vi } from 'vitest'
import { Output, SharedTask, snapshot } from '../src/core/aiTerminal'
import type { Terminal } from '@xterm/xterm'

afterEach(() => vi.useRealTimers())

async function fixture(timeout: number | null = 30000) {
  const sent: string[] = []
  const task = new SharedTask('owner', 'r', async (line, valid) => {
    if (!valid()) return false
    sent.push(line)
    return true
  }, vi.fn())
  expect((await task.start("echo 'hello'", timeout)).status).toBe('running')
  expect(sent[0]).toContain("'\\''hello")
  const nonce = sent[0].match(/;MITshell;([0-9a-f]+);/)![1]
  const marker = '\x1b]777;MITshell;' + nonce + ';'
  return { task, sent, begin: marker + 'start\x07', end: marker + 'end;7\x07' }
}

it('标记跨包，回显和后续提示符不会混入输出，退出 7 仍可续读', async () => {
  const { task, sent, begin, end } = await fixture()
  task.feed(sent[0])
  expect(task.info().boundaryDetected).toBe(false)
  for (const c of begin + 'first\n') task.feed(c)
  const pending = task.read(6, 5000)
  task.feed('second')
  expect(await pending).toMatchObject({ output: 'second', nextCursor: 12, status: 'running' })
  for (const c of end + 'prompt') task.feed(c)
  expect(await task.read()).toMatchObject({ output: 'first\nsecond', exitCode: 7, status: 'exited' })
  await task.stop('ai')
  expect(sent).toHaveLength(1)
})

it('默认超时只发送一次中断，未证实停止时结果未知', async () => {
  vi.useFakeTimers()
  const { task, sent, begin } = await fixture()
  task.feed(begin)
  await vi.advanceTimersByTimeAsync(30000)
  expect(task.status).toBe('stopping')
  await task.stop('ai')
  expect(sent.slice(1)).toEqual(['\x03'])
  await vi.advanceTimersByTimeAsync(2000)
  expect(task.info()).toMatchObject({ status: 'unknown', reason: 'timeout', exitCode: null })
})

it('持续跟读没有输出不会结束，有明确结束边界后才报告取消', async () => {
  vi.useFakeTimers()
  const { task, sent, begin, end } = await fixture(null)
  task.feed(begin)
  const r = task.read(0, 1000)
  await vi.advanceTimersByTimeAsync(400000)
  expect(await r).toMatchObject({ output: '', status: 'running' })
  expect(sent).toHaveLength(1)
  await task.stop('ai')
  task.feed(end)
  expect(task.status).toBe('cancelled')
})

it('人工输入接管后不再有迟到中断，无任务起点也不盲发 Ctrl+C', async () => {
  vi.useFakeTimers()
  const { task, sent, begin } = await fixture(100)
  task.feed(begin)
  task.unknown('human_input')
  await vi.advanceTimersByTimeAsync(3000)
  expect(sent).toHaveLength(1)
  const b = await fixture(100)
  await vi.advanceTimersByTimeAsync(3000)
  expect(b.sent).toHaveLength(1)
  expect(b.task.status).toBe('unknown')
})

it('屏幕读取固定视口，历史从末尾翻页，增量越界会提示缺口', () => {
  const term = { rows: 2, buffer: { active: { length: 9, viewportY: 2, getLine: (n: number) => ({ translateToString: () => String(n) }) } } } as unknown as Terminal
  expect(snapshot(term).output).toBe('2\n3')
  expect(snapshot(term, 2, 1)).toMatchObject({ output: '6\n7', nextOffset: 3 })
  const buffer = new Output()
  buffer.append('z'.repeat(300000))
  expect(buffer.read(0)).toMatchObject({ truncated: true, hasMore: true })
  expect(buffer.read(300001)).toMatchObject({ code: 'INVALID_CURSOR' })
})
