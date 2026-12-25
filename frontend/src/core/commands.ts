import { chordConflicts, formatChord, parseChord, matchesChord, type Chord, type KeyContext, type KeyBindings } from './keys'

export const modes = { fill: '填入撰写窗格', text: '只发送文本', run: '发送并回车' }
export interface Command {
  label: string
  text: string
  mode: keyof typeof modes
  color: string
  shortcut: string
}
export interface Group { name: string; items: Command[] }
export interface HistoryEntry { text: string; execute: boolean; time: number }

// 新建按钮默认只填入，已有四个回显示例保留原来的发送方式。
export function newCommand(label = ''): Command {
  return { label, text: label, mode: label ? 'run' : 'fill', color: '#11151b', shortcut: '' }
}
// 每次重置生成独立副本。
export function examples(): Group[] {
  return [{ name: '常用', items: ['pwd', 'ls -la', 'df -h', 'whoami'].map(newCommand) }]
}
// 阻止明显的凭据进入命令配置和内存历史。未知的敏感文本仍需用户选择不记录。
export function sensitive(text: string) {
  return /-----BEGIN [^-]*PRIVATE KEY-----|\b(?:password|passwd|token|secret|api[_-]?key|access[_-]?key|authorization)\s*[:=]|\bBearer\s+\S+|\w+:\/\/[^/\s]+:[^/\s]+@|(?:^|\s)(?:--password|--token)(?:\S*|\s)/i.test(text)
}
// 录制和加载共用规则，保留编辑器重做键。
export function validCommandChord(chord: Chord | null): chord is Chord {
  return !!chord && (/^f\d+$/.test(chord.key) ||
    (chord.ctrl && chord.shift && /^[a-y]$/.test(chord.key)))
}
// 所有分组的快捷键在同一窗口生效，避免普通按键或编辑器常用组合触发命令。
export function groupError(value: unknown, keys: KeyBindings = {}): string {
  if (!Array.isArray(value) || !value.length) return '至少保留一个分组'
  const names = new Set<string>()
  const shortcuts = new Set<string>()
  for (const group of value) {
    if (!group || typeof group.name !== 'string' || !group.name.trim() || !Array.isArray(group.items)) return '请填写分组名'
    if (names.has(group.name.trim())) return '分组名不能重复'
    names.add(group.name.trim())
    if (sensitive(group.name)) return '请勿在分组名中保存凭据'
    for (const item of group.items) {
      if (!item || typeof item.label !== 'string' || !item.label.trim() || typeof item.text !== 'string' || !item.text.trim())
        return '请填写按钮名称和命令内容'
      if (!['fill', 'text', 'run'].includes(item.mode) || typeof item.color !== 'string' ||
        !/^#[0-9a-f]{6}$/i.test(item.color) || typeof item.shortcut !== 'string') return '命令格式无效'
      if (sensitive(item.text) || sensitive(item.label)) return '请勿在快速命令中保存凭据'
      if (!item.shortcut) continue
      const chord = parseChord(item.shortcut)
      if (!validCommandChord(chord)) return '请用 Ctrl+Shift 加 A～Y 或功能键 F1～F12'
      const name = formatChord(chord)
      if (shortcuts.has(name)) return name + ' 在其他命令中已使用'
      if (chordConflicts(chord, 'manage-commands', keys).length || chordConflicts(chord, 'manage-commands').length)
        return name + ' 与应用快捷键冲突'
      shortcuts.add(name)
    }
  }
  return ''
}
// 加载和编辑都复制白名单字段，避免引用外层设置或将附带字段写回。
export function copyGroups(groups: Group[]): Group[] {
  return groups.map(/* 不共享按钮对象 */ group => ({
    name: group.name,
    items: group.items.map(/* 只保留格式定义的字段 */ ({ label, text, mode, color, shortcut }) =>
      ({ label, text, mode, color, shortcut })),
  }))
}
// 拖放和上下移动共用一次移位操作。
export function move<T>(list: T[], from: number, to: number) {
  if (from === to || from < 0 || to < 0 || from >= list.length || to >= list.length) return
  list.splice(to, 0, list.splice(from, 1)[0])
}
// 每窗口最多保留 100 条成功的显式命令；不接收逐键输入、粘贴和被取消的请求。
export function remember(list: HistoryEntry[], text: string, execute: boolean) {
  if (!text.trim() || sensitive(text)) return
  const i = list.findIndex(/* 相同内容和回车策略只保留最近一次 */ entry => entry.text === text && entry.execute === execute)
  if (i >= 0) list.splice(i, 1)
  list.unshift({ text, execute, time: Date.now() })
  list.splice(100)
}

// 快捷命令仅作用于终端和撰写，模态框、普通输入框及组合输入不参与。
export function resolveCommand(e: KeyContext, groups: Group[]) {
  if (e.focus !== 'terminal' && e.focus !== 'composer') return
  for (const group of groups) for (const command of group.items) {
    const key = command.shortcut && parseChord(command.shortcut)
    if (key && matchesChord(e, key)) return command
  }
}
