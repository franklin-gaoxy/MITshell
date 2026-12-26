import { expect, it } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { listRows, localTime } from '../src/core/catalog'
import { profilesError } from '../src/core/ssh'
import { usePreferences } from '../src/core/settings'
import { memoryPreferences } from './fixtures'

const base = { name: '终端 2', host: 'test.invalid', user: 'tester', port: 22, group: '' }
const profiles = [
  { ...base, name: '终端 10', port: 2200, modifiedAt: 3000 },
  { ...base, group: '实验室', description: '第一行\nBuild', modifiedAt: 5000 },
  base,
]

it('一级分组置顶，排序保持原索引，搜索可限定当前分组', () => {
  const keys = (group = '', q = '', col = 0, desc = false) =>
    listRows(profiles, group, q, col, desc).map(row => row.key)
  expect(keys()).toEqual(['g实验室', 'p2', 'p0'])
  expect(keys('实验室')).toEqual(['p1'])
  expect(keys('', ' BUILD ')).toEqual(['p1'])
  expect(keys('实验室', '2200')).toEqual([])
  expect(keys('', 'ssh', 6, true)).toEqual(['p1', 'p0', 'p2'])
  expect(keys('', '', 4, true)).toEqual(['g实验室', 'p0', 'p2'])
  expect(localTime()).toBe('')
  expect(localTime(new Date(2026, 0, 5, 9, 8, 7).getTime())).toBe('2026-01-05 09:08:07')
})

it('旧配置与新属性共存，拒绝异常时间、超长说明、重复名称与凭据', () => {
  expect(profilesError(profiles)).toBe('')
  expect(profilesError([...profiles, base])).toBeTruthy()
  for (const patch of [{ modifiedAt: -1 }, { modifiedAt: '123' }, { modifiedAt: 1e16 },
    { description: 'x'.repeat(513) }, { description: '\0' }, { password: 'x' }])
    expect(profilesError([{ ...base, ...patch }])).toBeTruthy()
})

it('启动时默认打开，写入失败、重载与恢复默认都保留会话', async () => {
  setActivePinia(createPinia())
  const prefs = usePreferences()
  const port = memoryPreferences()
  await port.save({ profiles, showSessionsOnStartup: 'false' })
  await prefs.load(port)
  expect(prefs.saved.showSessionsOnStartup).toBeUndefined()
  await prefs.update(port, { showSessionsOnStartup: false })
  await prefs.load(port)
  expect(prefs.saved.showSessionsOnStartup).toBe(false)
  await expect(prefs.update({ ...port, save: async () => { throw Error('写入失败') } },
    { showSessionsOnStartup: true })).rejects.toThrow()
  expect(prefs.saved.showSessionsOnStartup).toBe(false)
  prefs.open()
  prefs.reset()
  expect(await prefs.save(port)).toBe(true)
  expect(prefs.saved.showSessionsOnStartup).toBeUndefined()
  expect(prefs.saved.profiles).toEqual(profiles)
})
