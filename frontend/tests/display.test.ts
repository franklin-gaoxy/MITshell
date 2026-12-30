import { beforeEach, expect, it } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import type { IBufferCell } from '@xterm/xterm'
import { displayError, resolveDisplay, spans } from '../src/core/display'
import { profileError } from '../src/core/ssh'
import { defaults, extendedAnsi, resolveSettings, settingsError, themes, usePreferences } from '../src/core/settings'
import { memoryPreferences, examples } from './fixtures'
import { attach, splitWorkspace } from './fixtures'
import { resolveKey } from '../src/core/keys'

const old = { name: '测试', group: '', host: 'test.invalid', user: 'tester', port: 22 }
beforeEach(() => { setActivePinia(createPinia()) })

it('全局字体与行间距支持预览、撤销、重载和恢复默认', async () => {
  const prefs = usePreferences(), port = memoryPreferences()
  expect(prefs.effective).toMatchObject({ fontSize: 16, fontFamily: 'Consolas', lineHeight: 1.04 })
  prefs.open()
  Object.assign(prefs.draft!, { fontSize: 18, fontFamily: 'Courier New', lineHeight: 1.35 })
  expect(resolveDisplay({}, prefs.preview).fontFamily).toContain('Courier New')
  expect(prefs.preview.lineHeight).toBe(1.35)
  prefs.cancel()
  expect(prefs.preview.lineHeight).toBe(1.04)
  await prefs.update(port, { fontSize: 18, fontFamily: 'Courier New', lineHeight: 1.35 })
  await prefs.load(port)
  expect(prefs.effective).toMatchObject({ fontFamily: 'Courier New', fontSize: 18, lineHeight: 1.35 })
  const display = { font: 'Consolas', size: 20, lineHeight: 1.5 } as const
  await prefs.update(port, { profiles: [{ ...old, display }] })
  expect(resolveDisplay(display, prefs.effective)).toMatchObject({ fontSize: 20, lineHeight: 1.5 })
  expect(resolveDisplay(display, prefs.effective).fontFamily).toContain('Consolas')
  prefs.open()
  prefs.reset()
  expect(await prefs.save(port)).toBe(true)
  expect(prefs.effective.lineHeight).toBe(1.04)
  expect(prefs.saved.profiles).toEqual([{ ...old, display }])
})

it('非法行间距与字体无法保存，加载时回落，边界有效', async () => {
  for (const lineHeight of [0, 0.99, 1.234, 3.01, '2', null, Infinity, NaN]) {
    expect(settingsError({ lineHeight })).toContain('行间距')
    expect(displayError({ lineHeight })).toContain('行间距')
    expect(resolveSettings({ lineHeight }).lineHeight).toBe(1.04)
  }
  for (const lineHeight of [1, 1.15, 2.99, 3]) expect(displayError({ lineHeight })).toBe('')
  expect(settingsError({ fontFamily: 'unknown' })).toContain('字体')
  const prefs = usePreferences(), port = memoryPreferences()
  await port.save({ fontFamily: 'unknown', lineHeight: 100, fontSize: 17 })
  await prefs.load(port)
  expect(prefs.saved).toEqual({ fontSize: 17 })
})

it('默认 XTerm，明暗切换保留显式终端配色和会话覆盖', () => {
  expect(resolveSettings({}).theme).toBe('xterm')
  expect(resolveSettings({ uiStyle: 'dark' }).theme).toBe('night')
  expect(resolveSettings({ uiStyle: 'xshell' }).theme).toBe('xshell')
  expect(resolveSettings({ theme: 'white', uiStyle: 'xshell' }).theme).toBe('white')
  expect(resolveSettings({ uiStyle: 'custom', customStyle: { base: 'dark' } }).theme).toBe('night')
  expect(resolveSettings({ uiStyle: 'default', theme: 'night' }).theme).toBe('night')
  expect(resolveSettings({ theme: 'white' }, { uiStyle: 'dark' }).theme).toBe('white')
  expect(resolveDisplay({ theme: 'paper' }, defaults).theme).toBe('paper')
  expect(resolveDisplay({ theme: 'xshell' }, defaults).theme).toBe('xshell')
  expect(Object.keys(themes.xshell)).toHaveLength(21)
  expect(themes.xshell).toMatchObject({ blue: '#2087ff', brightBlue: '#50beff' })
  expect(themes.xterm.blue).toBe('#0000ee')
  expect(extendedAnsi('xshell')?.[33 - 16]).toBe('#50beff')
  expect(extendedAnsi('xshell')?.[32 - 16]).toBe('#0087d7')
  expect(extendedAnsi('xterm')).toBeUndefined()
  expect(displayError({ theme: 'white' })).toBe('')
})

it('旧配置跟随默认显示，未知编码或异常属性拒绝保存', () => {
  expect(profileError(old)).toBe('')
  expect(resolveDisplay(undefined, defaults)).toMatchObject({ theme: 'xterm', fontSize: 16, lineHeight: 1.04, keywords: [] })
  expect(profileError({ ...old, encoding: 'unknown' })).toBeTruthy()
  for (const invalid of [{ theme: 'bad' }, { size: 60 }, { font: 'bad' }, { keywords: 'x'.repeat(257) }, { password: 'x' }])
    expect(displayError(invalid)).toBeTruthy()
})

it('保存配置后分屏各用独立编码与配色，临时调整不改配置', async () => {
  const prefs = usePreferences(), port = memoryPreferences()
  const first = { ...old, encoding: 'GBK', display: { theme: 'paper', keywords: '警告，ERROR,警告' } } as const
  const second = { ...old, name: '日文', encoding: 'Shift_JIS' } as const
  await prefs.update(port, { profiles: [first, second] })
  const ws = splitWorkspace()
  ws.attach('ssh-1', first, 'ssh-a', false)
  ws.attach('ssh-2', second, 'ssh-b', false)
  const [a, b] = ws.panes.map(id => ws.session(id)!)
  expect([a.profile?.encoding, b.profile?.encoding]).toEqual(['GBK', 'Shift_JIS'])
  expect(resolveDisplay(a.display, defaults)).toMatchObject({ theme: 'paper', keywords: ['警告', 'ERROR'] })
  expect(resolveDisplay(b.display, defaults).theme).toBe('xterm')
  a.display!.theme = 'night'
  expect((await port.load()).global?.profiles).toEqual([first, second])
})

it('按终端列而非字符串偏移定位宽字符、组合字符和重复关键词', () => {
  const cells = ['中', '', '🙂', '', 'é', '中', '']
  const line = { length: cells.length, getCell: (i: number) => ({
    getWidth: () => cells[i] ? (cells[i+1] === '' ? 2 : 1) : 0, getChars: () => cells[i],
  } as IBufferCell) }
  expect(spans(line, ['中', '🙂é'])).toEqual([{ x: 0, width: 2 }, { x: 5, width: 2 }, { x: 2, width: 3 }])
})

it('查找快捷键只在终端生效，组合输入时放行', () => {
  const key = { ctrl: true, shift: true, key: 'f', focus: 'terminal' } as const
  expect(resolveKey(key)).toBe('find')
  expect(resolveKey({ ...key, composing: true })).toBeFalsy()
  expect(resolveKey({ ...key, focus: 'composer' })).toBeFalsy()
})

it('旧命令若占用查找键，升级及恢复偏好不会禁用命令组', async () => {
  const prefs = usePreferences(), port = memoryPreferences()
  const quickGroups = examples()
  quickGroups[0].items[0].shortcut = 'Ctrl+Shift+F'
  await port.save({ quickGroups })
  await prefs.load(port)
  expect(prefs.groups).toEqual(quickGroups)
  expect(prefs.effective.keyBindings.find).toBe('')
  prefs.open()
  prefs.reset()
  expect(await prefs.save(port)).toBe(true)
  expect(prefs.groups).toEqual(quickGroups)
})
