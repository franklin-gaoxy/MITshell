import { defineStore } from 'pinia'
import { actionTable, actions, type Action } from './actions'
import { chordConflicts, parseChord, type KeyBindings } from './keys'

export const defaults = Object.freeze({
  fontSize: 15 as number,
  theme: 'night' as 'night' | 'paper',
  scrollback: 3000 as number,
  clearAfterSend: false as boolean,
  copyOnSelect: false as boolean, // 选中终端文字后自动写入剪贴板
  keyBindings: Object.freeze({}) as KeyBindings, // 用户键位层，缺省为空表示全部沿用默认
  rightClick: 'menu' as 'menu' | 'paste' | 'none', // 终端右键：弹菜单 / 粘贴剪贴板 / 不执行操作
  wordSeparator: ' ~`!@#$%^&*()-=+[{]}\\|;:\'",<>/?' as string, // 双击选词的分隔符
})
export type RightClick = typeof defaults.rightClick
export const rightClickModes: Readonly<Record<RightClick, string>> = {
  menu: '打开弹出式菜单', paste: '粘贴剪贴板内容', none: '不做什么',
}
export type Preferences = typeof defaults
export type ThemeName = Preferences['theme']

// 终端配色方案：界面外框固定为 Xshell 式浅色，这里只切换终端区。
export const themes: Readonly<Record<ThemeName, Record<string, string>>> = {
  night: { background: '#000000', foreground: '#e6e6e6', cursor: '#5de2bb', selectionBackground: '#264f78' },
  paper: { background: '#f6f3ea', foreground: '#33352f', cursor: '#1f8f6b', selectionBackground: '#c9dcd2' },
}

type Layer = Record<string, unknown>

export function resolveSettings(...layers: unknown[]): Preferences {
  const next = { ...defaults }
  for (const layer of layers) {
    if (!layer || typeof layer !== 'object') continue
    const p = layer as Layer
    if (typeof p.fontSize === 'number' && Number.isInteger(p.fontSize) && p.fontSize >= 8 && p.fontSize <= 48) next.fontSize = p.fontSize
    if (p.theme === 'night' || p.theme === 'paper') next.theme = p.theme
    if (typeof p.scrollback === 'number' && Number.isInteger(p.scrollback) && p.scrollback >= 0 && p.scrollback <= 100000) next.scrollback = p.scrollback
    if (typeof p.clearAfterSend === 'boolean') next.clearAfterSend = p.clearAfterSend
    if (typeof p.copyOnSelect === 'boolean') next.copyOnSelect = p.copyOnSelect
    if (p.rightClick === 'menu' || p.rightClick === 'paste' || p.rightClick === 'none') next.rightClick = p.rightClick
    if (typeof p.wordSeparator === 'string' && p.wordSeparator.length <= 64) next.wordSeparator = p.wordSeparator
    if (p.keyBindings && typeof p.keyBindings === 'object') next.keyBindings = sanitizeKeys(p.keyBindings as Layer)
  }
  return Object.freeze(next)
}

// 键位层逐项校验：丢弃未知动作、非法键位，以及与已接受键位在同一作用域冲突的项，避免静默覆盖。
function sanitizeKeys(raw: Layer): KeyBindings {
  const keys: KeyBindings = {}
  for (const def of actionTable) {
    if (!def.bindings.length) continue // 标签等无键位动作不接受键位
    const v = raw[def.id]
    if (typeof v !== 'string' || !(v === '' || parseChord(v))) continue
    const chord = v ? parseChord(v)! : null
    if (chord && chordConflicts(chord, def.id, keys).length) continue
    keys[def.id] = v
  }
  return Object.freeze(keys)
}

// 保存前对显式层做逐字段校验，返回错误提示；空串表示可保存。
// resolveSettings 会静默回落，这里负责把问题讲清楚。
export function settingsError(layer: unknown): string {
  if (!layer || typeof layer !== 'object') return ''
  const p = layer as Layer
  if ('fontSize' in p && !(typeof p.fontSize === 'number' && Number.isInteger(p.fontSize) && p.fontSize >= 8 && p.fontSize <= 48)) return '字号需为 8～48 的整数'
  if ('theme' in p && !(p.theme === 'night' || p.theme === 'paper')) return '主题只能是 night 或 paper'
  if ('scrollback' in p && !(typeof p.scrollback === 'number' && Number.isInteger(p.scrollback) && p.scrollback >= 0 && p.scrollback <= 100000)) return '历史行数需为 0～100000 的整数'
  if ('clearAfterSend' in p && typeof p.clearAfterSend !== 'boolean') return '发送后清空需为开关值'
  if ('copyOnSelect' in p && typeof p.copyOnSelect !== 'boolean') return '选中自动复制需为开关值'
  if ('rightClick' in p && !(p.rightClick === 'menu' || p.rightClick === 'paste' || p.rightClick === 'none')) return '右键操作只能是菜单、粘贴或不执行操作'
  if ('wordSeparator' in p && !(typeof p.wordSeparator === 'string' && p.wordSeparator.length <= 64)) return '分隔符最多 64 个字符'
  if ('keyBindings' in p) {
    if (!p.keyBindings || typeof p.keyBindings !== 'object') return '键位设置格式无效'
    const keys = p.keyBindings as Layer
    for (const [id, v] of Object.entries(keys)) {
      if (!(id in actions)) return `未知动作的键位：${id}`
      if (!actions[id as Action].bindings.length) return `「${actions[id as Action].label}」不支持自定义键位`
      if (typeof v !== 'string' || !(v === '' || parseChord(v))) return `「${actions[id as Action].label}」的键位无效`
    }
    const accepted: KeyBindings = {}
    for (const def of actionTable) {
      const v = keys[def.id]
      if (typeof v !== 'string' || !v) continue
      const hit = chordConflicts(parseChord(v)!, def.id, accepted)
      if (hit.length) return `「${def.label}」与「${hit[0]}」键位冲突`
      accepted[def.id] = v
    }
  }
  return ''
}

// 持久化端口：浏览器用内存实现，桌面为 Go 数据目录的 settings.json。
// load 返回 null 表示无配置；notice 用于损坏或未来版本的提示；readOnly 禁止覆盖。
export interface Loaded { global: Record<string, unknown> | null; notice?: string; readOnly?: boolean }
export interface PreferencesPort {
  load(): Promise<Loaded>
  save(global: Record<string, unknown>): Promise<void>
}

export const usePreferences = defineStore('preferences', {
  state: () => ({
    saved: {} as Record<string, unknown>, // 已持久化的显式覆盖项
    ready: false,
    readOnly: false,
    notice: '',
    draft: null as Record<string, unknown> | null, // null 表示未打开；打开后为完整编辑副本
  }),
  getters: {
    // 预览只看编辑副本；未打开时与生效值一致，生效值始终来自已保存层。
    effective: state => resolveSettings(state.saved),
    preview: state => state.draft === null ? resolveSettings(state.saved) : resolveSettings(state.draft),
    editing: state => state.draft !== null,
  },
  actions: {
    async load(port: PreferencesPort) {
      try {
        const { global, notice, readOnly } = await port.load()
        if (global && typeof global === 'object') this.saved = { ...global }
        this.readOnly = !!readOnly
        this.notice = notice ?? ''
      } catch (err) {
        this.notice = err instanceof Error ? err.message : '读取设置失败'
      }
      this.ready = true
    },
    async save(port: PreferencesPort) {
      if (this.draft === null) return false
      const error = settingsError(this.draft)
      if (error) { this.notice = error; return false }
      await port.save(this.draft) // 失败会抛出，调用方提示且不关闭窗口
      this.saved = { ...this.draft }
      this.draft = null
      this.notice = ''
      return true
    },
    open() { if (this.draft === null) this.draft = { ...this.saved } },
    cancel() { this.draft = null; this.notice = '' },
    reset() { if (this.draft !== null) this.draft = {} }, // 本页恢复默认：清除全部覆盖项
  },
})
