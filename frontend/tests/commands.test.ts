import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { nextTick, shallowRef } from 'vue'
import { memoryPreferences, examples, splitWorkspace } from './fixtures'
import { groupError, move, newCommand, remember, resolveCommand, type HistoryEntry } from '../src/core/commands'
import { settingsError, usePreferences } from '../src/core/settings'
import { createDelivery } from '../src/core/delivery'
import { useWorkspace } from '../src/core/workspace'
import { useCommands } from '../src/composables/useCommands'
import type { Input, Intent } from '../src/core/send'

// 每例使用独立的窗口状态和内存宿主。
beforeEach(() => { setActivePinia(createPinia()) })

// 命令与设置共用版本化端口。
describe('快速命令与撰写设置', () => {
  it('旧设置回退，编辑副本不串改，重载保留组、顺序、颜色、键位和高度，重置不删命令', async () => {
    const port = memoryPreferences()
    const prefs = usePreferences()
    await port.save({ fontSize: 17 })
    await prefs.load(port)
    expect(prefs.groups).toEqual([{ name: '常用', items: [] }])
    expect(prefs.composeHeight).toBeUndefined()
    expect(prefs.sharedDraft).toBe(true)
    expect(prefs.effective.clearAfterSend).toBe(true)
    const groups = examples()
    move(groups[0].items, 0, 3)
    groups.push({ name: '本地', items: [{ ...newCommand(), label: 'demo', text: 'demo', color: '#003388', mode: 'text', shortcut: 'F8' }] })
    await prefs.update(port, { quickGroups: groups, sharedDraft: false, composeHeight: 135 })
    const reload = usePreferences(createPinia())
    await reload.load(port)
    expect(reload.effective.fontSize).toBe(17)
    expect(reload.groups).toEqual(groups)
    expect(reload.groups[0].items[3].label).toBe('pwd')
    expect(reload.composeHeight).toBe(135)
    expect(reload.sharedDraft).toBe(false)
    reload.open()
    reload.reset()
    await reload.save(port)
    expect(reload.sharedDraft).toBe(true)
    expect(reload.composeHeight).toBeUndefined()
    expect(reload.groups).toEqual(groups)
  })
  it('无效字段、冲突和只读或失败的保存不激活新命令', async () => {
    const prefs = usePreferences()
    for (const composeHeight of [59, 60.5, 4097, null]) expect(settingsError({ composeHeight })).toBeTruthy()
    for (const composeHeight of [60, 4096]) expect(settingsError({ composeHeight })).toBeFalsy()
    expect(settingsError({ sharedDraft: 1 })).toBeTruthy()
    const groups = examples()
    const [first, second] = groups[0].items
    first.shortcut = 'Ctrl+Shift+Z'
    expect(groupError(groups)).toBeTruthy()
    first.shortcut = 'F11'
    expect(groupError(groups)).toMatch(/冲突/)
    first.shortcut = 'F8'
    expect(settingsError({ quickGroups: groups, keyBindings: { settings: 'F8' } })).toMatch(/冲突/)
    second.shortcut = 'f8'
    expect(groupError(groups)).toMatch(/已使用/)
    second.shortcut = ''
    second.text = 'Authorization:'
    expect(groupError(groups)).toMatch(/凭据/)
    const port = memoryPreferences()
    await port.save({ quickGroups: groups })
    await prefs.load(port)
    expect(prefs.groups).toEqual([])
    prefs.readOnly = true
    await expect(prefs.update(port, { quickGroups: examples() })).rejects.toThrow('只读')
    prefs.readOnly = false
    port.save = vi.fn().mockRejectedValue(new Error('拒绝保存'))
    await expect(prefs.update(port, { quickGroups: examples() })).rejects.toThrow('拒绝保存')
    expect(prefs.groups).toEqual([])
    expect(prefs.saving).toBe(false)
  })
  it('命令快捷键只响应终端和编辑器，跳过输入框、弹窗和组合输入', () => {
    const groups = examples()
    const cmd = groups[0].items[0]
    cmd.shortcut = 'Ctrl+Shift+J'
    const e = { ctrl: true, shift: true, key: 'J' }
    for (const focus of ['terminal', 'composer'] as const) expect(resolveCommand({ ...e, focus }, groups)).toBe(cmd)
    for (const focus of ['field', 'dialog'] as const) expect(resolveCommand({ ...e, focus }, groups)).toBeUndefined()
    expect(resolveCommand({ ...e, focus: 'terminal', composing: true }, groups)).toBeUndefined()
  })
  it('历史按文本和回车意图去重，限制长度，过滤常见敏感标记', () => {
    const entries: HistoryEntry[] = []
    for (let i = 0; i < 102; ++i) remember(entries, String(i), true)
    remember(entries, '100', false)
    remember(entries, '100', true)
    remember(entries, 'Authorization:', true)
    expect(entries).toHaveLength(100)
    expect(entries[0]).toMatchObject({ text: '100', execute: true })
    expect(entries[1]).toMatchObject({ text: '100', execute: false })
    expect(entries[99].text).toBe('3')
  })
})

// 使用纯内存传输检查真实队列与逐目标回执。
describe('一次性群发', () => {
  it('仅发送选区给 A、C，取消零写入，变更选择不改投，部分失败不重发', async () => {
    const ids = ['A', 'C', 'A']
    const confirm = vi.fn().mockResolvedValueOnce(false).mockResolvedValue(true)
    const write = vi.fn()
    // 模拟一个失败会话。
    const send = vi.fn(async (i: Input) => {
      if (i.sessionId === 'C') throw new Error('不可写')
      return { sessionId: i.sessionId, output: i.text }
    })
    const deliver = createDelivery({ send }, confirm, /* 所有会话均存活 */ () => true, write)
    const request = { targets: ids, text: '选\n区', source: 'composer', execute: true } as const
    expect((await deliver(request)).ok).toBe(false)
    expect(send).not.toHaveBeenCalled()
    const pending = deliver(request)
    ids.splice(0, 3, 'B')
    expect(await pending).toEqual({ ok: false, count: 2, failures: [{ id: 'C', reason: '不可写' }] })
    expect(confirm).toHaveBeenCalledTimes(2)
    expect(confirm).toHaveBeenCalledWith(['A', 'C'], true, request.text, true, 'composer')
    expect(send).toHaveBeenCalledTimes(2)
    expect(write).toHaveBeenCalledExactlyOnceWith('A', '选\n区\r')
  })
  it('排队中关闭、回执时关闭与错误回执均不会写到其他会话', async () => {
    const live = new Set(['A', 'C'])
    // 首条回执前关闭 A，C 则返回错误目标。
    const send = vi.fn(async (i: Input) => {
      live.delete('A')
      return { sessionId: i.sessionId === 'C' ? 'B' : 'A', output: i.text }
    })
    const write = vi.fn()
    const deliver = createDelivery({ send }, vi.fn().mockResolvedValue(true), /* 按 ID 检查 */ id => live.has(id), write)
    const intent: Intent = { targets: ['A'], text: 'test', source: 'quick' }
    const [a, b, c] = await Promise.all([deliver(intent), deliver(intent), deliver({ ...intent, targets: ['C'] })])
    expect(a.failures[0].reason).toMatch(/回执到达前/)
    expect(b.failures[0].reason).toMatch(/已关闭/)
    expect(c.failures[0].reason).toMatch(/不匹配/)
    expect(send).toHaveBeenCalledTimes(2)
    expect(write).not.toHaveBeenCalled()
  })
  it('仅全文全部成功可清空，目标选择不保留，暂停记录只影响历史', async () => {
    const ws = useWorkspace()
    const clear = vi.fn()
    const snapshot = vi.fn().mockReturnValue({ text: 'full', selection: 'part', clear })
    const editor = shallowRef({ snapshot } as unknown as NonNullable<Parameters<typeof useCommands>[1]['value']>)
    const send = vi.fn().mockResolvedValueOnce(false).mockResolvedValue(true)
    const ui = useCommands(memoryPreferences(), editor, send, vi.fn(), vi.fn())
    ui.compose('submit')
    await nextTick()
    expect(ui.entries).toHaveLength(0)
    ui.compose('send-to')
    ui.confirmTargets(['A', 'C'], true, false)
    await nextTick()
    expect(ui.target).toBeUndefined()
    expect(send).toHaveBeenLastCalledWith({ text: 'part', source: 'composer', targets: ['A', 'C'], execute: false })
    expect(clear).not.toHaveBeenCalled()
    ui.privateMode = true
    ui.compose('submit')
    await nextTick()
    expect(send).toHaveBeenLastCalledWith({ text: 'full', source: 'composer', targets: [ws.active], execute: true })
    expect(clear).toHaveBeenCalledOnce()
    expect(ui.entries).toHaveLength(1)
    ui.reuse(ui.entries[0], 'current')
    expect(send).toHaveBeenLastCalledWith({ text: 'part', source: 'history', targets: [ws.active], execute: false })
  })
})

describe('撰写范围与快速命令', () => {
  it('仅记忆范围，不保存目标。跨窗口发现期间固定原文和本地会话，快速命令不跟随群发', async () => {
    const ws = splitWorkspace()
    const prefs = usePreferences()
    const port = memoryPreferences()
    const snapshot = vi.fn().mockReturnValue({ text: 'test', selection: 'part' })
    const insert = vi.fn()
    const editor = shallowRef({ snapshot, insert } as unknown as NonNullable<Parameters<typeof useCommands>[1]['value']>)
    const send = vi.fn().mockResolvedValue(true)
    const peers = vi.fn().mockResolvedValue(['peer:1:ssh-x'])
    const ui = useCommands(port, editor, send, vi.fn(), vi.fn(), peers)
    const current = ws.active
    expect(prefs.composeScope).toBe('current')
    ui.compose('submit')
    expect(send).toHaveBeenLastCalledWith(expect.objectContaining({ targets: [current] }))
    await ui.setScope('window')
    ui.compose('send-selection')
    expect(send).toHaveBeenLastCalledWith(expect.objectContaining({ text: 'part', targets: ['ssh-a', 'ssh-b'] }))
    expect(peers).not.toHaveBeenCalled()
    await port.save({ composeScope: 'window', fontSize: 18 })
    await ui.setScope('all')
    ws.session('ssh-b')!.connected = false
    ui.compose('submit')
    ws.session('ssh-b')!.connected = true
    snapshot.mockReturnValue({ text: 'new' })
    await nextTick()
    expect(send).toHaveBeenLastCalledWith(expect.objectContaining({ text: 'test', targets: ['ssh-a', 'peer:1:ssh-x'] }))
    expect((await port.load()).global).toEqual({ composeScope: 'all', fontSize: 18 })
    const cmd = { ...newCommand(), text: 'single' }
    ui.quick(cmd)
    expect(send).toHaveBeenLastCalledWith({ source: 'quick', text: 'single', execute: true, targets: [current] })
    ui.quick({ ...cmd, mode: 'fill' })
    await nextTick()
    expect(insert).toHaveBeenCalledWith('single')
    expect(send).toHaveBeenCalledTimes(4)
    peers.mockRejectedValueOnce(new Error('unavailable'))
    ui.compose('submit')
    await nextTick()
    expect(send).toHaveBeenCalledTimes(4)
  })
  it('无效范围回退到当前，重载和重置保留正确的开关', async () => {
    const port = memoryPreferences()
    const prefs = usePreferences()
    const bad = { composeScope: 'invalid', confirmBroadcast: 'false' }
    expect(settingsError(bad)).toBeTruthy()
    expect(settingsError({ confirmDeleteRemote: 0 })).toBeTruthy()
    await port.save(bad)
    await prefs.load(port)
    expect(prefs.composeScope).toBe('current')
    expect(prefs.prompt('confirmBroadcast')).toBe(true)
    await prefs.update(port, { composeScope: 'all', confirmBroadcast: false })
    await prefs.load(port)
    expect(prefs.composeScope).toBe('all')
    expect(prefs.prompt('confirmBroadcast')).toBe(false)
    prefs.open()
    prefs.reset()
    await prefs.save(port)
    expect(prefs.composeScope).toBe('current')
    expect(prefs.prompt('confirmBroadcast')).toBe(true)
  })
})
