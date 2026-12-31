import { describe, it, expect, beforeEach } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { defaults, resolveSettings, settingsError, usePreferences, type Loaded, type PreferencesPort } from '../src/core/settings'
import { memoryPreferences } from './fixtures'

function fakePort(initial: Record<string, unknown> | null = null) {
  const state = { current: initial }
  const calls: Record<string, unknown>[] = []
  const port: PreferencesPort = {
    async load() { return { global: state.current && { ...state.current } } },
    async save(global) { calls.push({ ...global }); state.current = { ...global } },
  }
  return { port, calls }
}

describe('设置存储与预览', () => {
  beforeEach(() => setActivePinia(createPinia()))
  it('历史 Alt+数字保留用户动作，重新分配标签键位不受动作表顺序影响', async () => {
    const p = usePreferences()
    await p.load(fakePort({ keyBindings: { paste: 'Alt+1' } }).port)
    expect(p.effective.keyBindings).toMatchObject({ paste: 'Alt+1', 'tab-1': '' })
    const keyBindings = { 'tab-1': 'Alt+2', 'tab-2': 'Alt+1' }
    expect(settingsError({ keyBindings })).toBe('')
    expect(resolveSettings({ keyBindings }).keyBindings).toEqual(keyBindings)
  })
  it('加载后生效值来自已保存覆盖项，其余回落默认', async () => {
    const p = usePreferences()
    await p.load(fakePort({ fontSize: 18, theme: 'paper' }).port)
    expect(p.effective.fontSize).toBe(18)
    expect(p.effective.theme).toBe('paper')
    expect(p.effective.clearAfterSend).toBe(defaults.clearAfterSend)
    expect(p.ready).toBe(true)
  })
  it('编辑即时预览，取消完整回滚且不落盘', async () => {
    const p = usePreferences()
    const { port, calls } = fakePort({ fontSize: 18 })
    await p.load(port)
    p.open()
    p.draft!.fontSize = 22
    p.draft!.theme = 'paper'
    p.draft!.clearAfterSend = false
    expect(p.preview.fontSize).toBe(22)
    expect(p.preview.theme).toBe('paper')
    expect(p.preview.clearAfterSend).toBe(false)
    expect(p.effective.fontSize).toBe(18)
    p.cancel()
    expect(p.editing).toBe(false)
    expect(p.preview.fontSize).toBe(18)
    expect(p.preview.theme).toBe('xterm')
    expect(p.preview.clearAfterSend).toBe(true)
    expect(calls).toEqual([])
  })
  it('恢复默认值清除覆盖项，保存一次提交', async () => {
    const p = usePreferences()
    const { port, calls } = fakePort({ fontSize: 18, clearAfterSend: false })
    await p.load(port)
    p.open()
    p.reset()
    expect(p.preview.fontSize).toBe(defaults.fontSize)
    expect(p.preview.clearAfterSend).toBe(true)
    expect(p.preview.scrollback).toBe(defaults.scrollback)
    expect(await p.save(port)).toBe(true)
    expect(calls).toEqual([{}])
    expect(p.saved).toEqual({})
    expect(p.editing).toBe(false)
  })
  it('显式覆盖 false 与 0 在预览和保存中保留', async () => {
    const p = usePreferences()
    const { port, calls } = fakePort({ fontSize: 20, clearAfterSend: true })
    await p.load(port)
    p.open()
    p.draft!.clearAfterSend = false
    expect(p.preview.clearAfterSend).toBe(false)
    await p.save(port)
    expect(calls[0].clearAfterSend).toBe(false)
  })
  it('非法字段阻止保存并提示', async () => {
    const p = usePreferences()
    const { port, calls } = fakePort()
    await p.load(port)
    p.open()
    p.draft!.fontSize = 99
    expect(await p.save(port)).toBe(false)
    expect(calls).toEqual([])
    expect(p.editing).toBe(true)
    expect(p.notice).toContain('字号')
  })
  it('端口写入失败抛出且保持编辑状态', async () => {
    const p = usePreferences()
    const port: PreferencesPort = {
      load: async () => ({ global: null }),
      save: async () => { throw new Error('写入失败') },
    }
    await p.load(port)
    p.open()
    p.draft!.fontSize = 20
    await expect(p.save(port)).rejects.toThrow('写入失败')
    expect(p.editing).toBe(true)
    expect(p.saved).toEqual({})
  })
  it('损坏或未来版本提示并可禁用保存', async () => {
    const p = usePreferences()
    const loadOnly = (r: Loaded): PreferencesPort =>
      ({ load: async () => r, save: async () => { throw new Error('不应保存') } })
    await p.load(loadOnly({ global: null, notice: '设置文件已损坏' }))
    expect(p.notice).toContain('损坏')
    await p.load(loadOnly({ global: { fontSize: 20 }, notice: '仅读取', readOnly: true }))
    expect(p.readOnly).toBe(true)
    expect(p.effective.fontSize).toBe(20)
  })
})

it('内存端口仅在运行期保存，不落盘', async () => {
  const p = memoryPreferences()
  expect((await p.load()).global).toBe(null)
  await p.save({ fontSize: 17, theme: 'paper' })
  const loaded = await p.load()
  expect(loaded.global).toEqual({ fontSize: 17, theme: 'paper' })
})

it('settingsError 逐字段校验显式层', () => {
  expect(settingsError({ fontSize: 15 })).toBe('')
  expect(settingsError({ fontSize: 15.5 })).toContain('字号')
  expect(settingsError({ fontSize: 0 })).toContain('字号')
  expect(settingsError({ theme: 'red' })).toContain('主题')
  expect(settingsError({ clearAfterSend: 'yes' })).toContain('清空')
  expect(settingsError({ scrollback: -1 })).toContain('历史行数')
  expect(settingsError({ confirmMultilinePaste: 'false' })).toContain('多行粘贴')
  expect(resolveSettings({ confirmMultilinePaste: 'false' }).confirmMultilinePaste).toBe(true)
  expect(resolveSettings({ confirmMultilinePaste: false }).confirmMultilinePaste).toBe(false)
  expect(settingsError({ copyOnSelect: 'on' })).toContain('选中自动复制')
  expect(settingsError({ rightClick: 'delete' })).toContain('右键')
  expect(settingsError({ wordSeparator: 'x'.repeat(65) })).toContain('分隔符')
  expect(settingsError({ rightClick: 'paste', wordSeparator: '' })).toBe('')
  expect(resolveSettings({ rightClick: 'paste', wordSeparator: ':;' }).rightClick).toBe('paste')
  expect(resolveSettings({ rightClick: 'bad', wordSeparator: 'x'.repeat(65) }).wordSeparator).toBe(defaults.wordSeparator)
  expect(settingsError(null)).toBe('')
  expect(resolveSettings({ fontSize: 7 }, { fontSize: 16 }).fontSize).toBe(16)
})

describe('键位层的加载与保存校验', () => {
  beforeEach(() => setActivePinia(createPinia()))
  it('加载时丢弃未知动作、非法键位和冲突项，保留清除与合法覆盖', () => {
    const p = resolveSettings({ keyBindings: { nope:'ctrl+b', paste:'meta+v', copy:'ctrl+q', settings:'ctrl+q', split:'', submit:'ctrl+g' } })
    expect(p.keyBindings).toEqual({ copy:'ctrl+q', split:'', submit:'ctrl+g' })
    expect(resolveSettings({ keyBindings: 'bad' }).keyBindings).toEqual({})
    // 后出现的冲突项让位：settings 与已接受的 copy 同为终端 ctrl+q
    expect(resolveSettings({ keyBindings: { settings:'ctrl+q', copy:'ctrl+q' } }).keyBindings).toEqual({ copy:'ctrl+q' })
  })
  it('保存前报告冲突与非法键位', () => {
    expect(settingsError({ keyBindings: { paste:'ctrl+c' } })).toContain('键位冲突')
    expect(settingsError({ keyBindings: { paste:'ctrl+v', submit:'ctrl+v' } })).toBe('')
    expect(settingsError({ keyBindings: { paste:'meta+v' } })).toContain('键位无效')
    expect(settingsError({ keyBindings: { paste:'alt+d' } })).toBe('')
    expect(settingsError({ keyBindings: { paste:'alt+v' } })).toContain('键位冲突')
    expect(settingsError({ keyBindings: { nope:'ctrl+b' } })).toContain('未知动作')
    expect(settingsError({ keyBindings: { 'new-tab':'ctrl+n' } })).toContain('不支持自定义键位')
    expect(resolveSettings({ keyBindings: { 'new-tab':'ctrl+n', split:'' } }).keyBindings).toEqual({ split:'' })
    expect(settingsError({ keyBindings: { split:'' } })).toBe('')
  })
  it('取消不改变已保存的键位，保存后生效', async () => {
    const p = usePreferences()
    const { port } = fakePort({ keyBindings: { split:'ctrl+shift+k' } })
    await p.load(port)
    p.open()
    const keys = () => ({ ...(p.draft!.keyBindings as Record<string, string>) })
    p.draft!.keyBindings = { ...keys(), split:'ctrl+shift+j' }
    expect(p.preview.keyBindings.split).toBe('ctrl+shift+j')
    p.cancel()
    expect(p.effective.keyBindings.split).toBe('ctrl+shift+k')
    p.open()
    p.draft!.keyBindings = { ...keys(), paste:'' }
    await p.save(port)
    expect(p.effective.keyBindings).toEqual({ split:'ctrl+shift+k', paste:'' })
  })
})

// 视觉精修只改变缺省字号，旧版保存过的字号必须原样保留。
it('无设置采用 16px，已有字号与主题优先', () => {
  expect(resolveSettings({}).fontSize).toBe(16)
  expect(resolveSettings({ fontSize: 15, theme: 'paper' })).toMatchObject({ fontSize: 15, theme: 'paper' })
})
