import { describe, it, expect, beforeEach } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { actionTable, chordConflicts, conflictingActions, defaultChord, effectiveTable, formatChord, menuMnemonic, parseChord, resolveKey, type KeyContext, type Focus } from '../src/core/keys'
import { defaults, resolveSettings } from '../src/core/settings'
import { attach, splitWorkspace } from './fixtures'

describe('键位弦与用户键位层', () => {
  const term = (key: string, ctrl = false, shift = false): KeyContext => ({ key, ctrl, shift, focus:'terminal' })
  it('解析与格式化', () => {
    expect(parseChord('Ctrl+Shift+D')).toEqual({ ctrl:true, shift:true, alt:false, key:'d' })
    expect(formatChord(parseChord('ctrl+shift+d')!)).toBe('Ctrl+Shift+D')
    expect(parseChord('F12')!.key).toBe('f12')
    expect(parseChord('Alt+C')).toEqual({ ctrl:false, shift:false, alt:true, key:'c' })
    expect(formatChord(parseChord('alt+c')!)).toBe('Alt+C')
    for (const bad of ['', 'ctrl', 'meta+v', 'ctrl+ctrl+v', 'tab', 'f13', 'enter']) expect(parseChord(bad)).toBeNull()
  })
  it('覆盖只替换主键位并保留作用域与条件，附加键位不变', () => {
    const t = effectiveTable({ paste:'', split:'ctrl+shift+k', copy:'ctrl+q' })
    const by = Object.fromEntries(t.map(d => [d.id, d]))
    expect(by.paste.bindings).toHaveLength(0)
    expect(by.split.bindings[0]).toMatchObject({ key:'k', ctrl:true, shift:true, scopes:['terminal','composer'] })
    expect(by.copy.bindings[0]).toMatchObject({ key:'q', ctrl:true, when:'selected' })
    const full = effectiveTable({ fullscreen:'f10' }).find(d => d.id === 'fullscreen')!
    expect(full.bindings.map(b => b.key)).toEqual(['f10', 'escape'])
    expect(resolveKey(term('v', true))).toBe('paste')
    expect(resolveKey(term('v', true), t)).toBeUndefined()
    expect(resolveKey(term('k', true, true), t)).toBe('split')
    expect(resolveKey({ ...term('q', true), selected:true }, t)).toBe('copy')
    expect(resolveKey(term('q', true), t)).toBeUndefined()
    expect(resolveKey({ key:'f11', ctrl:false, focus:'terminal' }, effectiveTable({ fullscreen:'f10' }))).toBeUndefined()
  })
  it('同一作用域相同键位冲突，互斥作用域可复用', () => {
    expect(chordConflicts(parseChord('ctrl+c')!, 'paste')).toEqual(['复制（终端）'])
    expect(chordConflicts(parseChord('ctrl+v')!, 'submit')).toEqual([]) // 终端与撰写窗格互斥
    expect(chordConflicts(parseChord('ctrl+v')!, 'settings')).toEqual(['粘贴（终端）'])
    expect(chordConflicts(parseChord('ctrl+shift+d')!, 'split', { split:'' })).toEqual([])
    expect(defaultChord('split')).toBe('ctrl+shift+d')
    // Alt+字母可用作快捷键；主菜单占用的字母不能再用
    expect(chordConflicts(parseChord('alt+c')!, 'copy')).toEqual([])
    expect(chordConflicts(parseChord('alt+v')!, 'copy')).toEqual(['主菜单「查看」'])
    expect(chordConflicts(parseChord('alt+c')!, 'copy', { paste:'alt+c' })).toEqual(['粘贴（终端）'])
    expect(conflictingActions(parseChord('alt+v')!, 'copy', { paste:'alt+v' })).toEqual(['paste'])
    const alt = effectiveTable({ copy:'alt+c' })
    expect(resolveKey({ ...term('c'), alt:true, selected:true }, alt)).toBe('copy')
    expect(resolveKey({ ...term('c'), alt:true, selected:true })).toBeUndefined()
    expect(resolveKey({ ...term('c'), alt:true, meta:true, selected:true }, alt)).toBeUndefined()
    expect(menuMnemonic({ ...term('c'), alt:true })).toBe('C')
    // 无默认键位的动作由菜单和按钮等入口触发
    expect(actionTable.filter(d => !d.bindings.length).map(d => d.id)).toEqual(['new-tab', 'dup-tab', 'close-tab', 'split-down', 'merge', 'new-window',
      'split-right', 'session-sidebar', 'quick-bar', 'compose-pane', 'style-default', 'style-light', 'style-dark', 'style-xshell', 'style-custom', 'style-edit', 'style-import',
      'about', 'files', 'log-start', 'log-stop', 'log-pause', 'log-resume', 'log-dir', 'log-file',
      'screen-select', 'clear-screen', 'clear-history', 'clear-all', 'logs', 'display', 'ssh', 'disconnect', 'reconnect', 'session-properties', 'default-properties', 'toolbar', 'address', 'status', 'mouse', 'keys', 'manage-keys', 'highlights', 'manage-commands', 'history', 'send-selection', 'send-to', 'quit'])
  })
})

describe('动态标签', () => {
  beforeEach(() => setActivePinia(createPinia()))
  it('新标签插在当前标签之后并激活，复制得到同名副本', () => {
    const ws = splitWorkspace()
    const id = attach(ws)
    expect(ws.sessions.map(s => s.id)).toEqual(['ssh-a', id, 'ssh-b'])
    expect(ws.name(id)).toBe('运维')
    expect(ws.active).toBe(id)
    expect(ws.drafts[id]).toBe('')
    const copy = attach(ws, 'ssh-b', ws.name('ssh-b'))
    expect(ws.sessions.map(s => s.id)).toEqual(['ssh-a', id, 'ssh-b', copy])
    expect(ws.name(copy)).toBe('生产')
    expect(ws.active).toBe(copy)
  })
  it('关闭后转到相邻标签，会话 ID 不复用，最后一个标签关闭后清空工作区', () => {
    const ws = splitWorkspace()
    const first = attach(ws)
    const second = attach(ws)
    expect(second).not.toBe(first) // 新建的 ID 互不重复
    expect(ws.close(first)).toBe(true)
    expect(ws.active).toBe(second)
    expect(first in ws.drafts).toBe(false)
    ws.close(second)
    ws.close('ssh-b')
    expect(ws.sessions).toHaveLength(1)
    expect(ws.close('ssh-a')).toBe(true)
    expect(ws.panes).toEqual([])
    expect(ws.active).toBe('')
    expect(ws.close('missing')).toBe(false)
    expect(attach(ws)).not.toBe(first) // 已关闭的 ID 不会被重新使用
  })
  it('新标签单窗显示，拆分把第一个不在窗格里的标签加入，关闭会话时同步移出窗格', () => {
    const ws = splitWorkspace()
    ws.merge()
    const c = attach(ws)
    ws.drafts[c] = 'c'
    expect(ws.visible(c)).toBe(true)
    expect(ws.visible('ssh-a')).toBe(false)
    expect(ws.split()).toBe(true)
    expect(ws.panes).toEqual([c, 'ssh-a'])
    expect(ws.close('ssh-a')).toBe(true)
    expect(ws.panes).toEqual([c])
    expect(ws.drafts[c]).toBe('c')
  })
  it('拆分最多四格，取消拆分只留当前窗格，点击窗格外的标签回到单窗', () => {
    const ws = splitWorkspace()
    expect(ws.split('down', 'ssh-a')).toBe(false) // 已在窗格中
    expect(ws.split()).toBe(false) // 所有标签都已在窗格中
    ws.merge()
    const c = attach(ws)
    const d = attach(ws)
    ws.focus('ssh-a')
    expect(ws.panes).toEqual(['ssh-a'])
    // 新标签插在当前标签之后，所以标签顺序为 A、c、d、B；拆分按此顺序取第一个不在窗格里的标签
    expect(ws.split()).toBe(true)
    expect(ws.panes).toEqual(['ssh-a', c])
    expect(ws.split('down', d)).toBe(true)
    expect(ws.panes).toEqual(['ssh-a', c, d])
    expect(ws.dir).toBe('down')
    expect(ws.split(undefined, 'ssh-b')).toBe(true)
    expect(ws.panes).toHaveLength(4)
    expect(ws.split()).toBe(false)
    ws.merge()
    expect(ws.panes).toEqual([ws.active])
    ws.focus(c)
    expect(ws.panes).toEqual([c])
    ws.focus('missing')
    expect(ws.active).toBe(c)
  })
  it('拖动分隔条只在相邻两格之间分配比例，并保证每格不低于下限', () => {
    const ws = splitWorkspace()
    ws.resize(0, 0.25)
    expect(ws.weights).toEqual([1.25, 0.75])
    ws.resize(0, 5)
    expect(ws.weights[1]).toBeCloseTo(0.2)
    expect(ws.weights[0]).toBeCloseTo(1.8)
    ws.resize(0, -5)
    expect(ws.weights[0]).toBeCloseTo(0.2)
    ws.resize(0, 0)
    expect(ws.weights.reduce((a, b) => a + b, 0)).toBeCloseTo(2)
    ws.merge()
    ws.resize(0, 1) // 没有分隔条时不改动
    expect(ws.weights).toEqual([1])
  })
})

describe('焦点与按键', () => {
  const ctrlC: KeyContext = { key:'c', ctrl:true, focus:'terminal' }
  it('有选区才拦截 Ctrl+C', () => {
    expect(resolveKey(ctrlC)).toBeUndefined()
    expect(resolveKey({...ctrlC,selected:true})).toBe('copy')
  })
  it('仅终端接管 Ctrl+V', () => {
    expect(resolveKey({...ctrlC,key:'v'})).toBe('paste')
    expect(resolveKey({...ctrlC,key:'v',focus:'composer'})).toBeUndefined()
    expect(resolveKey({...ctrlC,key:'v',focus:'field'})).toBeUndefined()
  })
  it('输入法组合中和弹窗中禁止触发动作', () => {
    const submit: KeyContext = { key:'Enter', ctrl:false, focus:'composer' }
    expect(resolveKey(submit)).toBe('submit')
    expect(resolveKey({...submit,composing:true})).toBeUndefined()
    expect(resolveKey({...submit,focus:'dialog'})).toBeUndefined()
    expect(resolveKey({...submit,ctrl:true})).toBeUndefined()
  })
  it('普通模式下 Esc 透传，纯终端模式下可退出', () => {
    const esc: KeyContext = { key:'Escape',ctrl:false,focus:'terminal' }
    expect(resolveKey(esc)).toBeUndefined()
    expect(resolveKey({...esc,fullscreen:true})).toBe('fullscreen')
    expect(resolveKey({...esc,key:'F11'})).toBe('fullscreen')
    expect(resolveKey({...ctrlC,key:'D',shift:true})).toBe('split')
  })
  it('设置入口在终端与撰写可用，字段和弹窗中不触发', () => {
    const comma: KeyContext = { key:',',ctrl:true,focus:'terminal' }
    expect(resolveKey(comma)).toBe('settings')
    expect(resolveKey({...comma,focus:'composer'})).toBe('settings')
    expect(resolveKey({...comma,focus:'field'})).toBeUndefined()
    expect(resolveKey({...comma,focus:'dialog'})).toBeUndefined()
    expect(resolveKey({ key:'F11',ctrl:false,focus:'dialog' })).toBeUndefined()
    expect(resolveKey({...comma,key:'D',shift:true,focus:'field'})).toBeUndefined()
  })
  it('动作表键位与解析器一致', () => {
    for (const def of actionTable) for (const b of def.bindings) {
      expect(resolveKey({
        key:b.key, ctrl:b.ctrl, shift:b.shift, alt:b.alt,
        focus:(b.scopes?.[0] ?? 'terminal') as Focus,
        selected:b.when === 'selected' || undefined,
        fullscreen:b.when === 'fullscreen-only' || undefined,
      })).toBe(def.id)
    }
  })
})
it('并排、单窗和全屏切换不丢失焦点目标与独立草稿', () => {
  setActivePinia(createPinia())
  const ws = splitWorkspace()
  ws.drafts['ssh-a'] = 'a'
  ws.focus('ssh-b')
  ws.drafts['ssh-b'] = 'b'
  ws.toggleSplit()
  ws.fullscreen = true
  expect(ws.visible('ssh-a')).toBe(false)
  expect(ws.visible('ssh-b')).toBe(true)
  ws.fullscreen = false
  ws.toggleSplit()
  expect(ws.visible('ssh-a')).toBe(true)
  expect(ws.active).toBe('ssh-b')
  expect(ws.drafts).toEqual({'ssh-a':'a','ssh-b':'b'})
})
it('设置逐字段覆盖，错误值回落，保留 false 和 0，忽略未知字段', () => {
  const p = resolveSettings({fontSize:19,theme:'paper',clearAfterSend:true},
    {fontSize:-1,theme:'bad',clearAfterSend:false,scrollback:0,privateKey:'no'})
  expect(p).toEqual({fontSize:19,fontFamily:'Consolas',lineHeight:1.04,theme:'paper',clearAfterSend:false,scrollback:0,copyOnSelect:false,confirmMultilinePaste:true,keyBindings:{},
    rightClick:'menu',wordSeparator:defaults.wordSeparator})
  expect(resolveSettings(null)).toEqual(defaults)
})

it('直接切换拆分方向时保留会话、比例、草稿与活动目标', () => {
  setActivePinia(createPinia())
  const ws = splitWorkspace()
  ws.focus('ssh-b')
  ws.drafts[ws.active] = 'keep'
  ws.resize(0, 0.25)
  expect(ws.canArrange('right')).toBe(false)
  expect(ws.canArrange('down')).toBe(true)
  ws.arrange('down')
  expect(ws.dir).toBe('down')
  expect(ws.panes).toEqual(['ssh-a', 'ssh-b'])
  expect(ws.weights).toEqual([1.25, 0.75])
  expect(ws.active).toBe('ssh-b')
  expect(ws.drafts[ws.active]).toBe('keep')
  ws.merge()
  ws.arrange('right')
  expect(ws.dir).toBe('right')
  expect(ws.panes).toEqual(['ssh-b', 'ssh-a'])
  ws.close('ssh-a')
  expect(ws.canArrange('down')).toBe(false)
})

// 覆盖 P2.5 分组场景，特别是非活动格操作及分隔条回收。
describe('分屏标签归属', () => {
  // 每例隔离工作区。
  beforeEach(() => setActivePinia(createPinia()))
  // 右侧加号和复制都不能重排左侧。
  it('按锚点插入，切换和关闭只影响本组，合并后可重拆', () => {
    const ws = splitWorkspace()
    ws.resize(0, 0.25)
    const c = attach(ws, 'ssh-b')
    ws.drafts[c] = '独立草稿'
    const d = attach(ws, 'ssh-a', ws.name('ssh-a'))
    expect(ws.panes).toEqual([d, c])
    expect(ws.weights).toEqual([1.25, 0.75])
    ws.focus('ssh-b')
    expect(ws.panes).toEqual([d, 'ssh-b'])
    expect(ws.close(d)).toBe(true)
    expect(ws.active).toBe('ssh-b')
    expect(ws.panes).toEqual(['ssh-a', 'ssh-b'])
    ws.close('ssh-b')
    expect(ws.active).toBe(c)
    expect(ws.drafts[c]).toBe('独立草稿')
    ws.merge()
    expect(ws.groups).toHaveLength(1)
    expect(ws.split('right', 'missing')).toBe(false)
    expect(ws.split('right', 'ssh-a')).toBe(true)
    expect(ws.panes).toEqual([c, 'ssh-a'])
  })
  // 中间格移除后，右侧活动标签与隐藏标签一起迁移。
  it('回收空组后重排索引，不改变其他组草稿或目标', () => {
    const ws = splitWorkspace()
    const c = attach(ws, 'ssh-b')
    ws.split('down', 'ssh-b')
    const d = attach(ws, 'ssh-b', ws.name('ssh-b'))
    ws.drafts[d] = '保留'
    ws.close(c)
    expect(ws.panes).toEqual(['ssh-a', d])
    expect(ws.groups[1].map(/* 读取迁移后的稳定 ID */ s => s.id)).toEqual(['ssh-b', d])
    ws.focus('ssh-b')
    expect(ws.panes).toEqual(['ssh-a', 'ssh-b'])
    expect(ws.drafts[d]).toBe('保留')
  })
})

// Alt 菜单不能拦截组合键、输入法和弹窗。
it('仅在普通焦点下解析主菜单助记符', () => {
  const key: KeyContext = { key: 'v', focus: 'terminal', ctrl: false, alt: true }
  expect(menuMnemonic(key)).toBe('V')
  for (const override of [{ ctrl: true }, { composing: true }, { focus: 'dialog' as const }, { key: 'F11' }, { alt: false }])
    expect(menuMnemonic({ ...key, ...override })).toBeUndefined()
})

it('拖动标签到窗格边缘拆分：标签离开原窗格形成新窗格，左右横向、上下纵向，满四格后不再拆分', () => {
  const ws = splitWorkspace()
  const c = attach(ws) // 标签顺序 A、c、B，c 与 A 同窗格
  ws.focus('ssh-a')
  expect(ws.drop(c, 'ssh-b', 'bottom')).toBe(true)
  expect(ws.panes).toEqual(['ssh-a', 'ssh-b', c])
  expect(ws.dir).toBe('down')
  expect(ws.session(c)?.pane).toBe(2)
  expect(ws.active).toBe(c)
  // 唯一标签的窗格拖走后回收，新窗格位于目标窗格左侧
  expect(ws.drop(c, 'ssh-a', 'left')).toBe(true)
  expect(ws.panes).toEqual([c, 'ssh-a', 'ssh-b'])
  expect(ws.dir).toBe('right')
  expect(ws.session(c)?.pane).toBe(0)
  // 拖到自己所在的唯一窗格，位置不变
  expect(ws.drop(c, c, 'right')).toBe(false)
  expect(ws.panes).toEqual([c, 'ssh-a', 'ssh-b'])
  // 放到窗格中间不算落点，由界面判断；未知目标直接拒绝
  expect(ws.drop(c, 'ssh-none', 'right')).toBe(false)
  const d = attach(ws) // d 与 c 同窗格
  expect(ws.drop(d, 'ssh-b', 'right')).toBe(true)
  expect(ws.panes).toEqual([c, 'ssh-a', 'ssh-b', d])
  expect(ws.drop(d, 'ssh-a', 'top')).toBe(false)
  expect(ws.panes).toEqual([c, 'ssh-a', 'ssh-b', d])
})
