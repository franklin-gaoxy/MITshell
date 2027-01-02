import { expect, it } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { folderPaths, listRows, localTime, parentFolder, pastedProfile, snapshotProfile, sessionTree, treeRows } from '../src/core/catalog'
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
  await port.save({ profiles, sessionFolders: ['空\\下级'], showSessionsOnStartup: 'false' })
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
  expect(prefs.saved.sessionFolders).toEqual(['空\\下级'])
  await expect(prefs.update(port, { sessionFolders: ['a\\\\b'] })).rejects.toThrow()
})

it('粘贴副本保留外观快照，在目标组中自动避开重名和凭据键冲突', () => {
  const source = { ...base, display: { size: 16 }, modifiedAt: 1000 }
  const snapshot = snapshotProfile(source)
  source.display.size = 24
  const copy = pastedProfile(snapshot, '', profiles)
  expect(copy.name).toBe('终端 2 - 副本')
  expect(copy.display?.size).toBe(16)
  expect(copy.modifiedAt).toBeUndefined()
  expect(pastedProfile(snapshot, '', [...profiles, copy]).name).toBe('终端 2 - 副本 (2)')
  expect(pastedProfile(snapshot, '新组', profiles)).toMatchObject({ name: base.name, group: '新组' })
  expect(pastedProfile(snapshot, '实验室', profiles).name).toBe('终端 2 - 副本')
  expect(pastedProfile({ ...base, group: 'a/b', name: 'c' }, 'a/b', [{ ...base, group: 'a', name: 'b/c - 副本' }]).name).toBe('c - 副本 (2)')
  const long = { ...base, name: '长'.repeat(247) + '🙂结束' }
  const shortened = pastedProfile(long, '', [long])
  expect(profilesError([long, shortened])).toBe('')
  expect(shortened.name).not.toMatch(/[\uD800-\uDBFF] - 副本/)
})

it('多级目录合并显式空目录和旧分组，搜索严格限定子树', () => {
  const data = [{ ...base, group: 'A\\B\\C' }, { ...base, group: 'AB' }]
  const extra = ['A\\D']
  expect(folderPaths(data, extra)).toEqual(['A', 'AB', 'A\\B', 'A\\B\\C', 'A\\D'])
  expect(parentFolder(data[0].group)).toBe('A\\B')
  expect(listRows(data, 'A', '', 0, false, extra).map(row => row.name)).toEqual(['B', 'D'])
  expect(listRows(data, 'A', 'ssh', 0, false, extra).map(row => row.key)).toEqual(['p0'])
})

it('侧边栏补齐多级父目录，保留空文件夹、同名会话与数字顺序', () => {
  const nested = { ...base, group: '服务\\节点\\集群', description: 'Build' }
  const root = sessionTree([base, { ...nested, name: '终端 10', description: '' }, nested], ['服务\\备份'])
  const visible = (q = '', closed: string[] = []) => treeRows(root, q, new Set(closed))
  expect(root.children).toHaveLength(2)
  expect(visible().map(r => r.node.name)).toEqual(['所有会话', '服务', '备份', '节点', '集群', '终端 2', '终端 10', '终端 2'])
  expect(visible('', ['g服务\\节点']).map(r => r.depth)).toEqual([0, 1, 2, 2, 1])
  expect(visible(' build ').map(r => r.node.name)).toEqual(['所有会话', '服务', '节点', '集群', '终端 2'])
  expect(visible('备份').at(-1)?.node.children).toEqual([])
  expect(visible('不存在')).toHaveLength(1)
  expect(visible('', ['g'])).toHaveLength(1)
  expect(visible().at(-1)?.node.key).not.toBe(visible('build').at(-1)?.node.key)
})
