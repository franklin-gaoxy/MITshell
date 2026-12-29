// @vitest-environment happy-dom
import { it, expect } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { lineCells, cellRange, displayError, resolveDisplay, palette } from '../src/core/display'
import { newProfile, sessionDefaults } from '../src/core/ssh'
import { usePreferences, themes, defaults, settingsError } from '../src/core/settings'
import { blankRule, matchLines, sampleSets, ruleError, setsError } from '../src/core/highlights'
import { styleRow } from '../src/composables/useHighlights'
import { memoryPreferences } from './fixtures'
import type { IBufferCell } from '@xterm/xterm'

it('XTerm 默认与颜色覆盖独立，拒绝非法光标参数', () => {
  const d = { cursorStyle: 'bar', cursor: '#ffffff', cursorAccent: '#123abc', cursorBlink: false, blinkMs: 800 } as const
  expect(newProfile(undefined).display?.theme).toBe('xterm')
  expect(newProfile(undefined, true).display?.theme).toBeUndefined()
  expect(resolveDisplay(undefined, defaults)).toMatchObject({ theme: 'xterm', cursorStyle: 'block', cursorBlink: true, blinkMs: 500 })
  expect(resolveDisplay(d, defaults)).toMatchObject({ cursorStyle: 'bar', cursorBlink: false, blinkMs: 800 })
  const colors = palette(themes.xterm, d)
  expect(colors.cursor).toBe('#ffffff')
  expect(themes.xterm.cursor).toBe('#00ff00')
  for (const invalid of [{ blinkMs: 99 }, { blinkMs: 5001 }, { cursorStyle: 'line' }, { cursorBlink: 0 },
    { cursor: 'red' }, { background: 'bad' }, { highlightId: 'invalid id' }]) expect(displayError(invalid)).toBeTruthy()
})

it('规则大小写、字面量、正则、禁用项、顺序与零宽匹配', () => {
  const rule = { ...blankRule('a.b'), sensitive: true }
  const regex = { ...blankRule('a.b'), regex: true }
  const zero = { ...blankRule('(?=a)'), regex: true }
  expect(matchLines(['a.b A.B a1b'], [{ ...rule, enabled: false }, zero, rule, regex])[0]).toEqual([
    { start: 0, end: 3, rule: 2 }, { start: 4, end: 7, rule: 3 }, { start: 8, end: 11, rule: 3 },
  ])
  expect(matchLines(['a1b'], [blankRule('a.b')])[0]).toEqual([])
  expect(matchLines(['x'.repeat(1200)], [blankRule('x')])[0]).toHaveLength(1000)
  expect(ruleError({ ...regex, text: '[' })).toBeTruthy()
  expect(setsError([...sampleSets(), ...sampleSets()])).toBeTruthy()
  expect(settingsError({ highlightSets: [{ ...sampleSets()[0], rules: [{ ...rule, password: 'bad' }] }] })).toBeTruthy()
})

it('宽字符与组合字符按终端列着色，添加字形时文本不变', () => {
  const cells = ['中', '', '🙂', '', 'é', 'a']
  const { text, columns } = lineCells({ length: cells.length, getCell: i => ({
    getWidth: () => cells[i] ? (cells[i + 1] === '' ? 2 : 1) : 0, getChars: () => cells[i],
  } as IBufferCell) })
  const rules = [{ ...blankRule('🙂e'), bold: true, strike: true, italic: true, underline: true }]
  const hits = matchLines([text], rules)[0]
  expect(cellRange(columns, hits[0].start, hits[0].end)).toEqual({ x: 2, width: 3 })
  const row = document.createElement('div')
  for (const c of cells.filter(Boolean)) {
    const span = document.createElement('span')
    span.textContent = c
    row.appendChild(span)
  }
  styleRow(row, hits, rules)
  expect(row.textContent).toBe(text)
  expect((row.children[1] as HTMLElement).style.fontWeight).toBe('bold')
  expect((row.children[3] as HTMLElement).style.fontWeight).toBe('')
})

it('模板和共享集重载后保留，取消与偏好重置不会丢失集合', async () => {
  setActivePinia(createPinia())
  const prefs = usePreferences()
  const port = memoryPreferences()
  const sets = sampleSets()
  sets[0].name = '自定义'
  const base = newProfile(undefined)
  base.display = { highlightId: 'sample', cursorStyle: 'underline', blinkMs: 600, theme: 'xterm' }
  await prefs.update(port, { highlightSets: sets, sessionDefaults: sessionDefaults(base) })
  await prefs.load(port)
  expect(newProfile(prefs.saved.sessionDefaults).display).toEqual(base.display)
  prefs.open()
  prefs.reset()
  expect(prefs.draft?.highlightSets).toEqual(sets)
  prefs.cancel()
  expect(prefs.highlightSets).toEqual(sets)
  await prefs.update(port, { highlightSets: [] })
  expect(prefs.highlightSets).toEqual([])
})
