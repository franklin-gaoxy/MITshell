import { useWorkspace } from '../src/core/workspace'
import { beforeEach, expect, it } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { attach, splitWorkspace } from './fixtures'
import { endpoint, profilesError } from '../src/core/ssh'
import { usePreferences } from '../src/core/settings'
import { memoryPreferences } from './fixtures'
import { createDelivery } from '../src/core/delivery'

const p = { name: '开发', group: '测试', host: '::1', port: 22, user: 'tester' }
beforeEach(() => { setActivePinia(createPinia()) })

it('拒绝额外凭据、同组重名、非法地址和端口', () => {
  expect(endpoint(p)).toBe('ssh://tester@[::1]:22')
  for (const patch of [{ password: 'secret' }, { host: 'a/b' }, { port: 0 }, { port: 65536 }, { user: '' }])
    expect(profilesError([{ ...p, ...patch }])).toBeTruthy()
  expect(profilesError([p, p])).toBeTruthy()
  expect(profilesError([p, { ...p, group: '' }])).toBe('')
})

it('设置重置保留会话，保存失败后仍沿用旧配置', async () => {
  const prefs = usePreferences()
  const port = memoryPreferences()
  await prefs.update(port, { profiles: [p] })
  prefs.open()
  prefs.reset()
  await prefs.save(port)
  await expect(prefs.update(port, { profiles: [{ ...p, password: 'test' }] })).rejects.toThrow()
  expect((await port.load()).global?.profiles).toEqual([p])
})

it('复制连接保留其他分屏，断开后重连换 ID 并迁移草稿，旧发送不能改投', async () => {
  // 显式关闭共享后仍应保留原有的独立草稿迁移。
  usePreferences().saved = { sharedDraft: false }
  const ws = splitWorkspace()
  expect(ws.attach('ssh-first', p, 'ssh-a', false)).toBe(true)
  ws.drafts['ssh-first'] = '草稿'
  expect(ws.attach('ssh-second', p, 'ssh-first', false)).toBe(true)
  expect(ws.panes).toEqual(['ssh-second', 'ssh-b'])
  expect(ws.draftText).toBe('')
  expect(ws.attach('ssh-c', p, 'ssh-first', true)).toBe(false)
  const sent: string[] = []
  const deliver = createDelivery({
    async send({ sessionId }) {
      sent.push(sessionId)
      return { sessionId, output: '' }
    },
  }, async () => {
    ws.session('ssh-first')!.connected = false
    expect(ws.attach('ssh-c', p, 'ssh-first', true)).toBe(true)
    return true
  }, id => !!ws.session(id)?.connected, () => {})
  const result = await deliver({ source: 'composer', targets: ['ssh-first', 'ssh-second'], text: 'test' })
  expect(result.failures.map(f => f.id)).toEqual(['ssh-first'])
  expect(sent).toEqual(['ssh-second'])
  expect(ws.draftText).toBe('草稿')
  expect(ws.panes).toEqual(['ssh-c', 'ssh-b'])
})

it('空窗口只接受 SSH 连接，取消或关闭后不补建标签', () => {
  const ws = useWorkspace()
  expect(ws.sessions).toEqual([])
  expect(ws.connection(ws.active)).toBe('未连接')
  expect(ws.address(ws.active)).toBe('')
  expect(ws.attach('demo-a', p, '', false)).toBe(false)
  expect(ws.attach('s-1', p, '', false)).toBe(false)
  expect(ws.attach('ssh-1', p, 'missing', false)).toBe(false)
  expect(ws.attach('ssh-1', p, '', true)).toBe(false)
  expect(ws.panes).toEqual([])
  expect(ws.attach('ssh-1', p, '', false)).toBe(true)
  expect(ws.panes).toEqual(['ssh-1'])
  expect(ws.weights).toEqual([1])
  expect(ws.name(ws.active)).toBe(p.name)
  expect(ws.close()).toBe(true)
  ws.merge()
  expect([ws.active, ws.panes, ws.weights, ws.drafts]).toEqual(['', [], [], {}])
  expect(ws.attach('ssh-2', p, '', false)).toBe(true)
  expect(ws.panes).toEqual(['ssh-2'])
})
