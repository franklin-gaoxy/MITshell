import { actionTable, actions, type Action, type ActionDef, type Binding, type Focus } from './actions'

export type { Action, ActionDef, Focus }
export { actionTable, actions }

export interface KeyContext {
  key: string
  ctrl: boolean
  shift?: boolean
  alt?: boolean
  meta?: boolean
  composing?: boolean
  focus: Focus
  selected?: boolean
  fullscreen?: boolean
}

// ---- 键位弦：Ctrl、Shift、Alt 可选，加单个字符或 F1～F12 ----
export interface Chord { ctrl: boolean; shift: boolean; alt: boolean; key: string } // key 为小写

// 主菜单标题占用的 Alt+字母；这些键位会被菜单优先接走，不能再作为快捷键。
export const menuKeys: Readonly<Record<string, string>> = { f: '文件', e: '编辑', v: '查看', t: '工具', b: '选项卡', w: '窗口', h: '帮助', s: '风格' }

// 用户键位层：动作 ID → 键位弦；'' 表示清除该动作的主键位；缺省表示沿用默认。
export type KeyBindings = Record<string, string>

function isKey(key: string): boolean {
  return /^f(?:[1-9]|1[0-2])$/.test(key) || [...key].length === 1 && key !== ' ' && key !== '\t'
}
export function parseChord(input: string): Chord | null {
  const parts = input.split('+').map(s => s.trim().toLowerCase()).filter(Boolean)
  if (!parts.length) return null
  const key = parts.pop()!
  const mods = parts
  if (mods.some(m => m !== 'ctrl' && m !== 'shift' && m !== 'alt') || new Set(mods).size !== mods.length) return null
  if (!isKey(key)) return null
  return { ctrl: mods.includes('ctrl'), shift: mods.includes('shift'), alt: mods.includes('alt'), key }
}
export function formatChord(c: Chord): string {
  return [c.ctrl && 'Ctrl', c.shift && 'Shift', c.alt && 'Alt', c.key.toUpperCase()].filter(Boolean).join('+')
}
const chordOf = (b: { ctrl: boolean; shift: boolean; alt?: boolean; key: string }) =>
  [b.ctrl && 'ctrl', b.shift && 'shift', b.alt && 'alt', b.key].filter(Boolean).join('+')

const allScopes: readonly Focus[] = ['terminal', 'composer', 'field']
const scopeName = (s: Focus) => ({ terminal: '终端', composer: '撰写窗格', field: '输入框', dialog: '弹窗' })[s]

// 有效动作表：覆盖层只替换各动作的主键位（首个绑定），保留其作用域与条件；
// 附加键位（如全屏中的 Esc）固定不变。'' 移除主键位，非法值回落默认。
export function effectiveTable(overrides: KeyBindings = {}): ActionDef[] {
  return actionTable.map(def => {
    const raw = overrides[def.id]
    if (raw === undefined) return def
    const primary = def.bindings[0]
    if (raw === '') return { ...def, bindings: def.bindings.slice(1) }
    const chord = parseChord(raw)
    if (!chord || !primary) return def
    return { ...def, bindings: [{ ...primary, ...chord }, ...def.bindings.slice(1)] }
  })
}

// 与候选键位在同一焦点下命中的其他动作；同一作用域相同键位视为冲突，互斥作用域可复用。
export function conflictingActions(chord: Chord, action: Action, overrides: KeyBindings = {}): Action[] {
  const mine = actions[action].bindings[0]?.scopes ?? allScopes
  const found: Action[] = []
  for (const def of effectiveTable(overrides)) {
    if (def.id === action) continue
    for (const b of def.bindings) {
      if (b.key !== chord.key || b.ctrl !== chord.ctrl || b.shift !== chord.shift || !!b.alt !== chord.alt) continue
      if (b.scopes && !b.scopes.some(s => mine.includes(s))) continue
      found.push(def.id)
      break
    }
  }
  return found
}
export function chordConflicts(chord: Chord, action: Action, overrides: KeyBindings = {}): string[] {
  const mine = actions[action].bindings[0]?.scopes ?? allScopes
  const found = conflictingActions(chord, action, overrides).map(id => {
    const b = actions[id].bindings[0]
    const where = (b?.scopes ?? allScopes).filter(s => mine.includes(s)).map(scopeName).join('、')
    return `${actions[id].label}（${where}）`
  })
  // 不带 Ctrl、Shift 的 Alt+字母会先被主菜单接走。
  if (chord.alt && !chord.ctrl && !chord.shift && menuKeys[chord.key]) found.push(`主菜单「${menuKeys[chord.key]}」`)
  return found
}

// 动作默认主键位的键位弦；无主键位时为 ''。
export const defaultChord = (action: Action): string => {
  const b = actions[action].bindings[0]
  return b ? chordOf(b) : ''
}

// Undefined lets xterm, CodeMirror or the current native input handle the event.
// 输入法组合态与弹窗一律透传；未命中的修饰组合不拦截。
export function resolveKey(e: KeyContext, table: readonly ActionDef[] = actionTable): Action | undefined {
  if (e.composing || e.focus === 'dialog' || e.meta) return
  for (const def of table) for (const b of def.bindings) {
    if (b.scopes && !b.scopes.includes(e.focus)) continue
    if (!matchesChord(e, b)) continue
    if (b.when === 'selected' && !e.selected) continue
    if (b.when === 'fullscreen-only' && !e.fullscreen) continue
    return def.id
  }
}

// 主菜单助记符仅匹配 Alt + 单个英文字母，具体标题由可见菜单决定。
export function menuMnemonic(e: KeyContext): string | undefined {
  if (e.composing || e.focus === 'dialog' || !e.alt || e.ctrl || e.meta || e.shift || !/^[a-z]$/i.test(e.key)) return
  return e.key.toUpperCase()
}

// 静态动作与用户快速命令使用相同的键位匹配规则。
export function matchesChord(e: KeyContext, b: Pick<Binding, 'ctrl' | 'shift' | 'alt' | 'key'>) {
  return !e.composing && e.focus !== 'dialog' && !e.meta &&
    e.key.toLowerCase() === b.key && e.ctrl === b.ctrl && !!e.shift === b.shift && !!e.alt === !!b.alt
}
