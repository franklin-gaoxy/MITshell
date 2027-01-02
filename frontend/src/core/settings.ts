import { validPermissions } from './aiPolicy'
import { isScope, promptKeys, type Prompt, type Scope } from './prompts'
import { sampleSets, setsError, type HighlightSet } from './highlights'
import { validFont, validLineHeight, validSize, validTheme, type FontName, type TerminalTheme } from './display'
import { preset, styleError, styleId, xshellStyle, type CustomStyle, type StyleId } from './style'
import { logError } from './logging'
import { validFolder } from './catalog'
import { defaultsError, profilesError } from './ssh'
import { groupError, emptyGroups, copyGroups, type Group } from './commands'
import { defineStore } from 'pinia'
import { actionTable, actions, tabActions, type Action } from './actions'
import { chordConflicts, parseChord, type KeyBindings } from './keys'

export const defaults = Object.freeze({
  fontSize: 16 as number,
  fontFamily: 'Consolas' as FontName,
  lineHeight: 1.04 as number,
  theme: 'xterm' as TerminalTheme,
  scrollback: 3000 as number,
  clearAfterSend: true as boolean,
  confirmMultilinePaste: true as boolean, // 仅影响单个终端的原文粘贴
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
export const headerModes = { remember: '记住上次状态', closed: '固定收起', open: '固定展开' } as const
// 未指定或旧版偏好默认记忆上次状态，首次收起。
function validHeaderMode(value: unknown): value is keyof typeof headerModes {
  return typeof value === 'string' && Object.hasOwn(headerModes, value)
}

// 保留 XTerm 原色。Xshell 单独提高黑底下普通蓝、亮蓝和目录蓝的可读性。
const xterm = {
    background: '#000000', foreground: '#ffffff', cursor: '#00cd00', cursorAccent: '#000000', selectionBackground: '#264f78',
    black: '#000000', red: '#cd0000', green: '#00cd00', yellow: '#cdcd00', blue: '#0000ee', magenta: '#cd00cd', cyan: '#00cdcd', white: '#e5e5e5',
    brightBlack: '#7f7f7f', brightRed: '#ff0000', brightGreen: '#00ff00', brightYellow: '#ffff00', brightBlue: '#5c5cff', brightMagenta: '#ff00ff', brightCyan: '#00ffff', brightWhite: '#ffffff',
  }

export const themes: Readonly<Record<ThemeName, Record<string, string>>> = {
  white: { background: '#ffffff', foreground: '#14181f', cursor: '#006dcc', cursorAccent: '#ffffff', selectionBackground: '#bfdeff' },
  night: { background: '#000000', foreground: '#ffffff', cursor: '#00dc34', selectionBackground: '#264f78' },
  paper: { background: '#f6f3ea', foreground: '#33352f', cursor: '#1f8f6b', selectionBackground: '#c9dcd2' },
  xterm: { ...xterm, cursor: '#00ff00' },
  xshell: { ...xterm, blue: '#2087ff', brightBlue: '#50beff' },
}

// xterm.js 的扩展色下标从 16 起算，补到目录常用的 33，保留其他色位的标准值。
const directoryPalette = [0, 95, 135].flatMap(
  /* 前三行固定红色为 0 */ green => [0, 95, 135, 175, 215, 255].map(
    /* 每行仅蓝色分量变化 */ blue => '#00' + green.toString(16).padStart(2, '0') + blue.toString(16).padStart(2, '0')))
directoryPalette[33 - 16] = themes.xshell.brightBlue

// 限定到 Xshell 终端方案，切换方案时恢复 xterm.js 内置扩展色。
export function extendedAnsi(theme: ThemeName) {
  return theme === 'xshell' ? directoryPalette : undefined
}

type Layer = Record<string, unknown>

export function resolveSettings(...layers: unknown[]): Preferences {
  const next = { ...defaults }
  let explicitTheme = false
  for (const layer of layers) {
    if (!layer || typeof layer !== 'object') continue
    const p = layer as Layer
    if (validFont(p.fontFamily)) next.fontFamily = p.fontFamily
    if (validSize(p.fontSize)) next.fontSize = p.fontSize
    if (validLineHeight(p.lineHeight)) next.lineHeight = p.lineHeight
    if (validTheme(p.theme)) {
      next.theme = p.theme
      explicitTheme = true
    } else if (!explicitTheme && styleId(p.uiStyle)) {
      const dark = p.uiStyle === 'dark' || (p.uiStyle === 'custom' && (p.customStyle as CustomStyle | undefined)?.base === 'dark')
      next.theme = p.uiStyle === 'xshell' ? 'xshell' : dark ? 'night' : p.uiStyle === 'default' ? 'xterm' : 'white'
    }
    if (typeof p.scrollback === 'number' && Number.isInteger(p.scrollback) && p.scrollback >= 0 && p.scrollback <= 100000) next.scrollback = p.scrollback
    if (typeof p.clearAfterSend === 'boolean') next.clearAfterSend = p.clearAfterSend
    if (typeof p.confirmMultilinePaste === 'boolean') next.confirmMultilinePaste = p.confirmMultilinePaste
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
    const v = raw[def.id]
    if (def.bindings.length && typeof v === 'string' && (v === '' || parseChord(v))) keys[def.id] = v
  }
  // 先看完整覆盖层，允许互换或重新分配已清除的默认键。无效覆盖回退后重新核对。
  let changed: boolean
  do {
    changed = false
    for (const def of [...actionTable].reverse()) {
      const v = keys[def.id]
      if (!v || !chordConflicts(parseChord(v)!, def.id, keys).length) continue
      delete keys[def.id]
      changed = true
    }
  } while (changed)
  return Object.freeze(keys)
}

// 保存前对显式层做逐字段校验，返回错误提示；空串表示可保存。
// resolveSettings 会静默回落，这里负责把问题讲清楚。
export function settingsError(layer: unknown): string {
  if (!layer || typeof layer !== 'object') return ''
  const p = layer as Layer
  if ('aiPermissions' in p && !validPermissions(p.aiPermissions)) return 'AI 权限无效，请在 AI 与自动化中重置权限'
  if ('aiEnabled' in p && typeof p.aiEnabled !== 'boolean') return 'AI 接入需为开关值'
  if ('aiTimeout' in p && !validAITimeout(p.aiTimeout)) return '命令超时需为 1～300 秒的整数'
  if ('composeScope' in p && !isScope(p.composeScope)) return '撰写发送范围无效'
  for (const key of promptKeys) {
    if (key in p && typeof p[key] !== 'boolean') return key === 'confirmMultilinePaste' ? '多行粘贴确认需为开关值' : '提示框选项需为开关值'
  }
  if ('headerMode' in p && !validHeaderMode(p.headerMode)) return '菜单栏和地址栏显示方式无效'
  if ('headerExpanded' in p && typeof p.headerExpanded !== 'boolean') return '顶部展开状态需为开关值'
  if ('sharedDraft' in p && typeof p.sharedDraft !== 'boolean') return '共享草稿需为开关值'
  if ('composeHeight' in p && !validHeight(p.composeHeight)) return '撰写高度超出范围'
  if ('fontFamily' in p && !validFont(p.fontFamily)) return '终端字体无效'
  if ('lineHeight' in p && !validLineHeight(p.lineHeight)) return '行间距应为 1～3 倍，最多两位小数'
  if ('fontSize' in p && !validSize(p.fontSize)) return '字号需为 8～48 的整数'
  if ('theme' in p && !validTheme(p.theme)) return '终端主题无效'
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
    for (const def of actionTable) {
      const v = keys[def.id]
      if (typeof v !== 'string' || !v) continue
      const hit = chordConflicts(parseChord(v)!, def.id, keys as KeyBindings)
      if (hit.length) return `「${def.label}」与「${hit[0]}」键位冲突`
    }
  }
  if ('uiStyle' in p && !styleId(p.uiStyle)) return '界面风格无效'
  if ('customStyle' in p || p.uiStyle === 'custom') {
    const error = styleError(p.customStyle)
    if (error) return error
  }
  if ('showSessionsOnStartup' in p && typeof p.showSessionsOnStartup !== 'boolean') return '启动选项需为开关值'
  if ('logging' in p) {
    const error = logError(p.logging)
    if (error) return error
  }
  if ('highlightSets' in p) {
    const error = setsError(p.highlightSets)
    if (error) return error
  }
  if ('sessionDefaults' in p) {
    const error = defaultsError(p.sessionDefaults)
    if (error) return error
  }
  if ('sessionFolders' in p && (!Array.isArray(p.sessionFolders) || !p.sessionFolders.every(validFolder) ||
    new Set(p.sessionFolders).size !== p.sessionFolders.length)) return '会话文件夹路径无效或重复'
  if ('profiles' in p) {
    const error = profilesError(p.profiles)
    if (error) return error
  }
  if ('quickGroups' in p) return groupError(p.quickGroups, resolveSettings(p).keyBindings)
  return ''
}

// 高度只记录拖动结束后的整数，实际可见高度仍受窗口约束。
function validAITimeout(v: unknown): v is number {
  return typeof v === 'number' && Number.isInteger(v) && v >= 1 && v <= 300
}
function validHeight(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 60 && value <= 4096
}

// 持久化端口：浏览器用内存实现，桌面为 Go 数据目录的 settings.json。
// load 返回 null 表示无配置；notice 用于损坏或未来版本的提示；readOnly 禁止覆盖。
export interface Loaded { global: Record<string, unknown> | null; notice?: string; readOnly?: boolean }
export interface PreferencesPort {
  load(): Promise<Loaded>
  save(global: Record<string, unknown>): Promise<void>
}

// 新增默认绑定时优先沿用旧版已分配的用户键位。
function preserveShortcuts(layer: Layer): Layer {
  const keys = layer.keyBindings && typeof layer.keyBindings === 'object' ? layer.keyBindings as KeyBindings : {}
  const preserved: KeyBindings = {}
  for (const tab of tabActions) {
    if (tab.id in keys) continue
    const occupied = Object.values(keys).some(/* 显式用户快捷键优先 */ value => {
      const chord = typeof value === 'string' && parseChord(value)
      return chord && chord.alt && !chord.ctrl && !chord.shift && chord.key === tab.bindings[0].key
    })
    if (occupied) preserved[tab.id] = ''
  }
  const usesFind = (value: unknown) => {
    const chord = typeof value === 'string' && parseChord(value)
    return chord && chord.ctrl && chord.shift && chord.key === 'f'
  }
  const groups = layer.quickGroups
  const occupied = Object.values(keys).some(usesFind) || (Array.isArray(groups) &&
    groups.some(g => Array.isArray(g?.items) && g.items.some((item: { shortcut?: unknown }) => usesFind(item?.shortcut))))
  if (!('find' in keys) && occupied) preserved.find = ''
  return Object.keys(preserved).length ? { ...layer, keyBindings: { ...preserved, ...keys } } : layer
}

export const usePreferences = defineStore('preferences', {
  state: () => ({
    saved: {} as Record<string, unknown>, // 已持久化的显式覆盖项
    ready: false,
    saving: false,
    readOnly: false,
    notice: '',
    draft: null as Record<string, unknown> | null, // null 表示未打开；打开后为完整编辑副本
  }),
  getters: {
    // 仅在没有自定义集合时提供示例。用户删除全部后保持为空。
    highlightSets(state): HighlightSet[] {
      const sets = state.saved.highlightSets
      return sets === undefined ? sampleSets() : setsError(sets) ? [] : sets as HighlightSet[]
    },
    headerMode: state => validHeaderMode(state.saved.headerMode) ? state.saved.headerMode : 'remember',
    headerExpanded(): boolean {
      return this.headerMode === 'remember' ? this.saved.headerExpanded === true : this.headerMode === 'open'
    },
    uiStyle: (state): StyleId => styleId(state.saved.uiStyle) ? state.saved.uiStyle : 'default',
    customStyle: (state) => state.saved.customStyle as CustomStyle | undefined,
    activeStyle(): CustomStyle | undefined {
      if (this.uiStyle === 'custom') return this.customStyle
      if (this.uiStyle === 'xshell') return xshellStyle
      if (this.uiStyle !== 'default') return preset(this.uiStyle)
    },
    // 预览只看编辑副本；未打开时与生效值一致，生效值始终来自已保存层。
    effective: state => resolveSettings(state.saved),
    preview: state => state.draft === null ? resolveSettings(state.saved) : resolveSettings(state.draft),
    editing: state => state.draft !== null,
    // 仅在保存后切换草稿所属，取消设置不会影响编辑状态。
    aiTimeout: state => validAITimeout(state.saved.aiTimeout) ? state.saved.aiTimeout : 30,
    composeScope: (state): Scope => isScope(state.saved.composeScope) ? state.saved.composeScope : 'current',
    prompt: state => (key: Prompt) => state.saved[key] !== false,
    // 缺省使用窗口级草稿，仅在明确关闭时按会话隔离。
    sharedDraft: state => state.saved.sharedDraft !== false,
    // 缺省高度交给响应式样式决定。
    composeHeight: state => validHeight(state.saved.composeHeight) ? state.saved.composeHeight : undefined,
    // 旧版没有命令字段。损坏数据不注册任何快捷键。
    groups(state): Group[] {
      const data = state.saved.quickGroups
      if (data === undefined) return emptyGroups()
      return groupError(data, resolveSettings(state.saved).keyBindings) ? [] : copyGroups(data as Group[])
    },
  },
  actions: {
    async load(port: PreferencesPort) {
      try {
        const { global, notice, readOnly } = await port.load()
        this.saved = global && typeof global === 'object' ? preserveShortcuts({ ...global }) : {}
        if (!validFont(this.saved.fontFamily)) delete this.saved.fontFamily
        if (!validLineHeight(this.saved.lineHeight)) delete this.saved.lineHeight
        if (styleError(this.saved.customStyle)) delete this.saved.customStyle
        if (!styleId(this.saved.uiStyle) || (this.saved.uiStyle === 'custom' && !this.saved.customStyle)) delete this.saved.uiStyle
        if (defaultsError(this.saved.sessionDefaults)) delete this.saved.sessionDefaults
        for (const key of promptKeys) if (typeof this.saved[key] !== 'boolean') delete this.saved[key]
        if (typeof this.saved.aiEnabled !== 'boolean') delete this.saved.aiEnabled
        if (!validAITimeout(this.saved.aiTimeout)) delete this.saved.aiTimeout
        if (!isScope(this.saved.composeScope)) delete this.saved.composeScope
        if (!validHeaderMode(this.saved.headerMode)) delete this.saved.headerMode
        if (typeof this.saved.headerExpanded !== 'boolean') delete this.saved.headerExpanded
        if (typeof this.saved.showSessionsOnStartup !== 'boolean') delete this.saved.showSessionsOnStartup
        if ('logging' in this.saved && logError(this.saved.logging)) delete this.saved.logging
        this.readOnly = !!readOnly
        this.notice = notice ?? ''
      } catch (err) {
        this.notice = err instanceof Error ? err.message : '读取设置失败'
        return false
      } finally { this.ready = true }
      return true
    },
    // 单独保存命令库或高度，不让并发操作覆盖更新后的设置。
    async update(port: PreferencesPort, patch: Layer) {
      if (this.readOnly) throw new Error('设置只读，不能保存')
      if (this.saving || this.editing) throw new Error('设置正在编辑或保存，请稍后再试')
      this.saving = true
      try {
        let base = this.saved
        // 多个桌面进程可以分别切换范围。只在写入单一范围时合并最新数据，避免覆盖其他窗口的编辑。
        if ('composeScope' in patch && Object.keys(patch).length === 1) {
          const latest = await port.load()
          if (latest.readOnly || latest.notice) throw new Error(latest.notice || '设置只读，不能保存')
          base = preserveShortcuts(latest.global ?? {})
        }
        const value = { ...base, ...patch }
        const error = settingsError(value)
        if (error) throw new Error(error)
        await port.save(value)
        this.saved = value
      } finally { this.saving = false }
    },
    // 写入时使用快照，防止保存期间编辑副本被关闭或替换。
    async save(port: PreferencesPort) {
      if (this.draft === null) return false
      const error = settingsError(this.draft)
      if (error) { this.notice = error; return false }
      if (this.readOnly || this.saving) return false
      const snapshot = { ...this.draft }
      this.saving = true
      try { await port.save(snapshot) } finally { this.saving = false }
      this.saved = snapshot
      this.draft = null
      this.notice = ''
      return true
    },
    // 保存期间不能创建过期副本。
    open() { if (!this.saving && this.draft === null) this.draft = { ...this.saved } },
    // 保存完成前保持模态。
    cancel() { if (this.saving) return; this.draft = null; this.notice = '' },
    // 恢复偏好不删除用户创建的命令集合。
    reset() {
      if (this.draft !== null) {
        this.draft = {}
        for (const key of ['quickGroups', 'profiles', 'sessionFolders', 'sessionDefaults', 'highlightSets', 'customStyle', 'aiPermissions']) if (key in this.saved) this.draft[key] = this.saved[key]
        this.draft = preserveShortcuts(this.draft)
      }
    },
  },
})
