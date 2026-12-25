// 统一动作表：动作 ID、作用域、键位、可用条件的唯一事实来源。
// 工具栏按钮与键盘解析都从这里取定义，禁止各写一套。
export type Focus = 'terminal' | 'composer' | 'field' | 'dialog'
export type Action = 'copy' | 'paste' | 'submit' | 'fullscreen' | 'split' | 'settings'
  | 'new-tab' | 'dup-tab' | 'close-tab' | 'split-down' | 'merge' | 'new-window'
  | 'split-right' | 'quick-bar' | 'compose-pane' | 'about' | 'quit'
  | 'sessions' | 'toolbar' | 'address' | 'status' | 'session-strip' | 'mouse' | 'keys'
  | 'manage-commands' | 'history' | 'send-selection' | 'send-to'

// selected：终端有选区才可用；fullscreen-only：仅在纯终端全屏中生效。
export type Condition = 'selected' | 'fullscreen-only'

export interface Binding {
  key: string // 小写后的 e.key
  ctrl: boolean
  shift: boolean
  scopes?: readonly Focus[] // 缺省表示所有非弹窗焦点
  when?: Condition
}

export interface ActionDef {
  id: Action
  label: string
  hint: string // 界面显示的按键提示
  bindings: readonly Binding[]
}

export const actionTable: readonly ActionDef[] = [
  { id: 'copy', label: '复制', hint: 'Ctrl+C',
    bindings: [{ key: 'c', ctrl: true, shift: false, scopes: ['terminal'], when: 'selected' }] },
  { id: 'paste', label: '粘贴', hint: 'Ctrl+V',
    bindings: [{ key: 'v', ctrl: true, shift: false, scopes: ['terminal'] }] },
  { id: 'submit', label: '发送', hint: 'Ctrl+Enter',
    bindings: [{ key: 'enter', ctrl: true, shift: false, scopes: ['composer'] }] },
  { id: 'split', label: '切换拆分', hint: 'Ctrl+Shift+D',
    bindings: [{ key: 'd', ctrl: true, shift: true, scopes: ['terminal', 'composer'] }] },
  { id: 'fullscreen', label: '全屏', hint: 'F11 / Esc',
    bindings: [{ key: 'f11', ctrl: false, shift: false }, { key: 'escape', ctrl: false, shift: false, when: 'fullscreen-only' }] },
  { id: 'settings', label: '设置', hint: 'Ctrl+,',
    bindings: [{ key: ',', ctrl: true, shift: false, scopes: ['terminal', 'composer'] }] },
  // 以下动作只从工具栏、菜单和标签栏触发，暂无默认键位，也不接受自定义键位。
  { id: 'new-tab', label: '新建标签', hint: '', bindings: [] },
  { id: 'dup-tab', label: '复制标签', hint: '', bindings: [] },
  { id: 'close-tab', label: '关闭标签', hint: '', bindings: [] },
  { id: 'split-down', label: '向下拆分', hint: '', bindings: [] },
  { id: 'merge', label: '取消拆分', hint: '', bindings: [] },
  { id: 'new-window', label: '新建窗口', hint: '', bindings: [] },
  { id: 'split-right', label: '向右拆分', hint: '', bindings: [] },
  { id: 'quick-bar', label: '快速命令栏', hint: '', bindings: [] },
  { id: 'compose-pane', label: '撰写窗格', hint: '', bindings: [] },
  { id: 'about', label: '关于 MITshell', hint: '', bindings: [] },
  { id: 'sessions', label: '已打开的会话…', hint: '', bindings: [] },
  { id: 'toolbar', label: '工具栏', hint: '', bindings: [] },
  { id: 'address', label: '地址栏', hint: '', bindings: [] },
  { id: 'status', label: '状态栏', hint: '', bindings: [] },
  { id: 'session-strip', label: '会话提示栏', hint: '', bindings: [] },
  { id: 'mouse', label: '键盘和鼠标…', hint: '', bindings: [] },
  { id: 'keys', label: '快捷键设置…', hint: '', bindings: [] },
  { id: 'manage-commands', label: '快速命令管理器…', hint: '', bindings: [] },
  { id: 'history', label: '命令历史…', hint: '', bindings: [] },
  { id: 'send-selection', label: '发送选区', hint: '', bindings: [] },
  { id: 'send-to', label: '发送到…', hint: '', bindings: [] },
  { id: 'quit', label: '退出', hint: '', bindings: [] },
]

export const actions: Readonly<Record<Action, ActionDef>> =
  Object.fromEntries(actionTable.map(def => [def.id, def])) as Record<Action, ActionDef>
