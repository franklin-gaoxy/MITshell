// 统一动作表：动作 ID、作用域、键位、可用条件的唯一事实来源。
// 工具栏按钮与键盘解析都从这里取定义，禁止各写一套。
export type Focus = 'terminal' | 'composer' | 'field' | 'dialog'
export type Action = `tab-${1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 | 10}` | 'copy' | 'paste' | 'submit' | 'fullscreen' | 'split' | 'settings'
  | 'new-tab' | 'dup-tab' | 'close-tab' | 'split-down' | 'merge' | 'new-window'
  | 'split-right' | 'session-sidebar' | 'quick-bar' | 'compose-pane' | 'about' | 'quit'
  | 'log-start' | 'log-stop' | 'log-pause' | 'log-resume' | 'log-dir' | 'log-file'
  | 'screen-select' | 'clear-screen' | 'clear-history' | 'clear-all'
  | 'files' | 'logs' | 'find' | 'display' | 'ssh' | 'disconnect' | 'reconnect' | 'session-properties' | 'default-properties' | 'toolbar' | 'address' | 'status' | 'mouse' | 'keys'
  | 'style-default' | 'style-light' | 'style-dark' | 'style-xshell' | 'style-custom' | 'style-edit' | 'style-import'
  | 'manage-keys' | 'highlights' | 'manage-commands' | 'history' | 'send-selection' | 'send-to'

// selected：终端有选区才可用；fullscreen-only：仅在纯终端全屏中生效。
export type Condition = 'selected' | 'fullscreen-only'

export interface Binding {
  key: string // 小写后的 e.key
  ctrl: boolean
  shift: boolean
  alt?: boolean
  scopes?: readonly Focus[] // 缺省表示所有非弹窗焦点
  when?: Condition
}

export interface ActionDef {
  id: Action
  tabIndex?: number // 当前窗格内的显示顺序，从 0 开始
  label: string
  hint: string // 界面显示的按键提示
  bindings: readonly Binding[]
}

// 数字键和普通动作走同一配置、冲突检测与键盘分发入口。
export const tabActions: ActionDef[] = ([1, 2, 3, 4, 5, 6, 7, 8, 9, 10] as const).map(n => ({
  id: `tab-${n}`, tabIndex: n - 1, label: `切换到第 ${n} 个标签页`, hint: 'Alt+' + n % 10,
  bindings: [{ key: String(n % 10), alt: true, ctrl: false, shift: false }],
}))

export const actionTable: readonly ActionDef[] = [
  { id: 'copy', label: '复制', hint: 'Ctrl+C',
    bindings: [{ key: 'c', ctrl: true, shift: false, scopes: ['terminal'], when: 'selected' }] },
  { id: 'paste', label: '粘贴', hint: 'Ctrl+V',
    bindings: [{ key: 'v', ctrl: true, shift: false, scopes: ['terminal'] }] },
  { id: 'find', label: '查找终端文本…', hint: 'Ctrl+Shift+F',
    bindings: [{ key: 'f', ctrl: true, shift: true, scopes: ['terminal'] }] },
  { id: 'submit', label: '发送', hint: 'Enter',
    bindings: [{ key: 'enter', ctrl: false, shift: false, scopes: ['composer'] }] },
  { id: 'split', label: '切换拆分', hint: 'Ctrl+Shift+D',
    bindings: [{ key: 'd', ctrl: true, shift: true, scopes: ['terminal', 'composer'] }] },
  { id: 'fullscreen', label: '全屏', hint: 'F11 / Esc',
    bindings: [{ key: 'f11', ctrl: false, shift: false }, { key: 'escape', ctrl: false, shift: false, when: 'fullscreen-only' }] },
  { id: 'settings', label: '设置', hint: 'Ctrl+,',
    bindings: [{ key: ',', ctrl: true, shift: false, scopes: ['terminal', 'composer'] }] },
  ...tabActions,
  // 以下动作只从工具栏、菜单和标签栏触发，暂无默认键位，也不接受自定义键位。
  { id: 'new-tab', label: '新建 SSH 会话…', hint: '', bindings: [] },
  { id: 'dup-tab', label: '复制 SSH 连接…', hint: '', bindings: [] },
  { id: 'close-tab', label: '关闭标签', hint: '', bindings: [] },
  { id: 'split-down', label: '向下拆分', hint: '', bindings: [] },
  { id: 'merge', label: '取消拆分', hint: '', bindings: [] },
  { id: 'new-window', label: '新建窗口', hint: '', bindings: [] },
  { id: 'split-right', label: '向右拆分', hint: '', bindings: [] },
  { id: 'session-sidebar', label: '会话管理器侧边栏', hint: '', bindings: [] },
  { id: 'quick-bar', label: '快速命令栏', hint: '', bindings: [] },
  { id: 'compose-pane', label: '撰写窗格', hint: '', bindings: [] },
  { id: 'style-default', label: '默认', hint: '', bindings: [] },
  { id: 'style-light', label: '浅色', hint: '', bindings: [] },
  { id: 'style-dark', label: '深色', hint: '', bindings: [] },
  { id: 'style-xshell', label: 'Xshell', hint: '', bindings: [] },
  { id: 'style-custom', label: '自定义', hint: '', bindings: [] },
  { id: 'style-edit', label: '编辑风格…', hint: '', bindings: [] },
  { id: 'style-import', label: '导入风格…', hint: '', bindings: [] },
  { id: 'about', label: '关于 MITshell', hint: '', bindings: [] },
  { id: 'files', label: '文件传输（SFTP）…', hint: '', bindings: [] },
  { id: 'log-start', label: '开始记录', hint: '', bindings: [] },
  { id: 'log-stop', label: '停止记录', hint: '', bindings: [] },
  { id: 'log-pause', label: '暂停', hint: '', bindings: [] },
  { id: 'log-resume', label: '继续', hint: '', bindings: [] },
  { id: 'log-dir', label: '打开日志文件夹', hint: '', bindings: [] },
  { id: 'log-file', label: '打开日志文件', hint: '', bindings: [] },
  { id: 'screen-select', label: '屏幕全选', hint: '', bindings: [] },
  { id: 'clear-screen', label: '清屏', hint: '', bindings: [] },
  { id: 'clear-history', label: '清除滚动缓冲区', hint: '', bindings: [] },
  { id: 'clear-all', label: '清除屏幕和滚动缓冲区', hint: '', bindings: [] },
  { id: 'logs', label: '会话日志…', hint: '', bindings: [] },
  { id: 'display', label: '当前终端显示…', hint: '', bindings: [] },
  { id: 'ssh', label: 'SSH 会话管理器…', hint: '', bindings: [] },
  { id: 'disconnect', label: '断开 SSH 连接', hint: '', bindings: [] },
  { id: 'reconnect', label: '重新连接…', hint: '', bindings: [] },
  { id: 'session-properties', label: '当前会话属性…', hint: '', bindings: [] },
  { id: 'default-properties', label: '默认会话属性…', hint: '', bindings: [] },
  { id: 'toolbar', label: '工具栏', hint: '', bindings: [] },
  { id: 'address', label: '地址栏', hint: '', bindings: [] },
  { id: 'status', label: '状态栏', hint: '', bindings: [] },
  { id: 'mouse', label: '键盘和鼠标…', hint: '', bindings: [] },
  { id: 'keys', label: '快捷键设置…', hint: '', bindings: [] },
  { id: 'manage-keys', label: '密钥管理…', hint: '', bindings: [] },
  { id: 'highlights', label: '突出显示集…', hint: '', bindings: [] },
  { id: 'manage-commands', label: '快速命令管理器…', hint: '', bindings: [] },
  { id: 'history', label: '命令历史…', hint: '', bindings: [] },
  { id: 'send-selection', label: '发送选区', hint: '', bindings: [] },
  { id: 'send-to', label: '发送到…', hint: '', bindings: [] },
  { id: 'quit', label: '退出', hint: '', bindings: [] },
]

export const actions: Readonly<Record<Action, ActionDef>> =
  Object.fromEntries(actionTable.map(def => [def.id, def])) as Record<Action, ActionDef>
