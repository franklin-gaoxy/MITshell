import { createPinia, setActivePinia } from 'pinia'
import { expect, it } from 'vitest'
import { memoryPreferences } from './fixtures'
import { commandColor, palette, preset, readStyle, styleError, styleVars, xshellStyle } from '../src/core/style'
import { settingsError, usePreferences } from '../src/core/settings'

const sample = { ...preset('dark'), colors: { accent: '#81ddce' } }
function file(text: string) {
  return new File([text], 'style.json')
}

it('默认风格保留原外观，导入部分颜色继承基础色，命令文字按背景调整', async () => {
  expect(styleVars()).toEqual({})
  const style = await readStyle(file(JSON.stringify(sample)))
  expect(styleVars(style)['--accent']).toBe('#81ddce')
  expect(styleVars(style)['--paper']).toBe(palette(preset('dark')).paper)
  expect(styleVars(style)['color-scheme']).toBe('dark')
  expect(commandColor('#11151b', style)).toBe(palette(style).text)
  expect(commandColor('#11151b')).toBe('#11151b')
  expect(commandColor('#11151b', preset('light'))).toBe('#11151b')
  expect(styleError(preset('light'))).toBe('')
})

it('拒绝异常格式、额外属性、非纯色、过低对比度与超大文件', async () => {
  for (const change of [{ base: 'unknown' }, { version: 2 }, { name: ' ' }, { name: 'x'.repeat(33) },
    { script: 'x' }, { colors: [] }, { colors: { face: 'url(x)' } }, { colors: { accent: '#123' } },
    { colors: { unknown: '#abcdef' } }, { colors: { text: '#111111' } }]) {
    await expect(readStyle(file(JSON.stringify({ ...sample, ...change })))).rejects.toThrow()
  }
  await expect(readStyle(file('{'))).rejects.toThrow('JSON')
  await expect(readStyle(file(' '.repeat(16385)))).rejects.toThrow('16 KB')
  expect(styleError(JSON.parse('{"version":1,"name":"X","base":"light","colors":{"__proto__":"#abcdef"}}'))).toBeTruthy()
})

it('切换与重载保留独立终端配色，保存失败回退，恢复默认保留自定义文件内容', async () => {
  setActivePinia(createPinia())
  const prefs = usePreferences()
  const port = memoryPreferences()
  await prefs.update(port, { theme: 'paper', uiStyle: 'custom', customStyle: sample })
  await prefs.load(port)
  expect(prefs.activeStyle).toEqual(sample)
  await prefs.update(port, { uiStyle: 'xshell' })
  expect(prefs.activeStyle).toEqual(xshellStyle)
  expect(styleVars(prefs.activeStyle)['--on-tab']).toBe('#ffffff')
  expect(settingsError({ uiStyle: 'xshell' })).toBe('')
  await prefs.update(port, { uiStyle: 'light' })
  await expect(prefs.update({ ...port, save: async () => { throw Error('写入失败') } }, { uiStyle: 'dark' })).rejects.toThrow()
  expect(prefs.uiStyle).toBe('light')
  expect(prefs.effective.theme).toBe('paper')
  prefs.open()
  prefs.reset()
  expect(await prefs.save(port)).toBe(true)
  expect(prefs.activeStyle).toBeUndefined()
  expect(prefs.customStyle).toEqual(sample)
  await prefs.update(port, { uiStyle: 'custom' })
  expect(prefs.activeStyle).toEqual(sample)
})

it('旧配置与异常导入配置安全回落', async () => {
  setActivePinia(createPinia())
  const prefs = usePreferences()
  const port = memoryPreferences()
  await prefs.load(port)
  expect(prefs.uiStyle).toBe('default')
  expect(settingsError({ uiStyle: 'custom' })).toBeTruthy()
  expect(settingsError({ uiStyle: 'other' })).toBeTruthy()
  await port.save({ theme: 'night', uiStyle: 'custom', customStyle: { ...sample, version: 0 } })
  await prefs.load(port)
  expect(prefs.customStyle).toBeUndefined()
  expect(prefs.uiStyle).toBe('default')
  expect(prefs.effective.theme).toBe('night')
})
