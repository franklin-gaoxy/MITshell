import { computed, nextTick, reactive, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue'
import type { Terminal } from '@xterm/xterm'
import { createHost } from '../adapters/host'
import { actions, type Action } from '../core/actions'
import { effectiveTable, formatChord, menuMnemonic, parseChord, resolveKey, type KeyContext } from '../core/keys'
import type { Intent } from '../core/send'
import { createDelivery } from '../core/delivery'
import { resolveCommand, type Command } from '../core/commands'
import { useCommands } from './useCommands'
import { usePreferences } from '../core/settings'
import { useWorkspace, type Id } from '../core/workspace'
import type ComposePane from '../components/command/ComposePane.vue'
import { useMenus } from './useMenus'

// 每个窗口创建一套宿主、动作和焦点协调器。
export function useShell() {
  const ws = useWorkspace()
  const prefs = usePreferences()
  const host = createHost()
  const composer = ref<InstanceType<typeof ComposePane>>()
  const bars = reactive({ toolbar: true, address: true, 'session-strip': true, status: true, quick: true, compose: false })
  const listing = ref(false)
  // 默认两标签同窗，用户拆分时再展示每格独立的标签栏。
  ws.merge()
  const status = ref('')
  const activeTerm = shallowRef<Terminal>()
  const settingsPage = ref(0)
  const locks = reactive({ caps: false, num: false })
  const selected = ref(false)
  const terms = new Map<Id, Terminal>()
  const table = computed(/* 合并用户主键位 */ () => effectiveTable(prefs.preview.keyBindings))
  const message = shallowRef<{ title: string; body: string; preview?: string; resolve?: (ok: boolean) => void }>()
  const menus = useMenus(run)
  // 只读同一窗口的已挂载编辑器。
  const commands = useCommands(host.preferences, composer, deliver,
    /* 填入时显示撰写窗格 */ () => { bars.compose = true }, notice)
  // 所有模态入口都要阻断业务按键和异步抢焦点。
  function modal() {
    return !!(message.value || prefs.editing || listing.value || commands.panel || commands.target)
  }

  // 使用实际生效的键位生成提示。
  function hint(action: Action) {
    const raw = prefs.preview.keyBindings[action]
    if (raw === undefined) return actions[action].hint
    const chord = parseChord(raw)
    return chord ? formatChord(chord) : '未绑定'
  }
  // 菜单和工具按钮共用可用性条件。
  function disabled(action: Action) {
    switch (action) {
      case 'copy': return !selected.value
      case 'submit': case 'send-to': return !bars.compose || !ws.draftText
      case 'send-selection': return !bars.compose || !composer.value?.selected
      case 'settings': case 'keys': case 'mouse': case 'manage-commands': return prefs.saving
      case 'close-tab': return ws.sessions.length < 2
      case 'split-right': return !ws.canArrange('right')
      case 'split-down': return !ws.canArrange('down')
      case 'split': return ws.sessions.length < 2
      case 'merge': return ws.panes.length < 2
      case 'new-window': case 'quit': return host.name === 'Web'
      default: return false
    }
  }
  // 显示当前窗口的面板勾选状态。
  function pressed(action: Action) {
    if (action === 'toolbar' || action === 'address' || action === 'session-strip' || action === 'status') return bars[action]
    if (action === 'quick-bar') return bars.quick
    if (action === 'compose-pane') return bars.compose
  }
  // 尺寸和选区状态仅跟随当前会话。
  function sync(id: Id) {
    if (id !== ws.active) return
    const term = terms.get(id)
    activeTerm.value = term
    selected.value = !!term?.hasSelection()
  }
  // 只在终端挂载和销毁时更改引用。
  function register(id: Id, term?: Terminal) {
    if (term) terms.set(id, term)
    else terms.delete(id)
    sync(id)
  }
  watch(/* 始终反映活动会话 */ () => ws.active, sync)
  // 按稳定 ID 切换焦点和对应草稿。
  function activate(id: Id) {
    ws.focus(id)
    void nextTick(/* 待可见性更新后再聚焦，避免抢走弹窗焦点 */ () => {
      if (id === ws.active && !modal()) terms.get(id)?.focus()
    })
  }
  // 原生对话框关闭时会先还焦到旧终端，待其完成后再激活新目标。
  function choose(id: Id) {
    listing.value = false
    void nextTick(/* 从会话列表切换 */ () => activate(id))
  }
  // 将宿主或剪贴板错误报告到状态区。
  function notice(err: unknown) {
    status.value = err instanceof Error ? err.message : '操作失败，请检查窗口权限'
  }
  // 结束确认，取消时不发送。
  function answer(ok: boolean) {
    message.value?.resolve?.(ok)
    message.value = undefined
  }
  // 多行确认固定目标与原文，不允许叠加两个模态窗口。
  const dispatch = createDelivery(host.transport, (ids, multiline, text, execute) => new Promise(/* 等待明确确认 */ resolve => {
    if (modal()) return resolve(false)
    message.value = {
      title: '确认发送', body: (multiline ? '内容包含换行。' : '') + (execute ? '发送并回车' : '仅发送原文') +
        '，共 ' + ids.length + ' 个本地会话：\n' +
        ids.map(/* 展示确认时的原目标 */ id => ws.name(id) + ' (local://' + id + ')').join('\n'),
      preview: text,
      resolve,
    }
  }), /* 在写入及回执时检查存活 */ id => terms.has(id) && ws.indexOf(id) >= 0,
    /* 按原始 ID 回显 */ (id, output) => terms.get(id)?.write(output))
  // 一次发送收齐逐目标结果，失败不重试。
  async function deliver(intent: Intent) {
    try {
      const result = await dispatch(intent)
      if (result.failures.length) {
        const summary = '成功 ' + (result.count - result.failures.length) + '，失败 ' + result.failures.length + '。未自动重试。'
        const details = result.failures.map(/* 同名标签用稳定地址区分 */ f =>
          (ws.name(f.id) || '已关闭') + ' (local://' + f.id + ')：' + f.reason).join('\n')
        status.value = summary + ' ' + details
        if (!modal() && intent.source !== 'terminal') message.value = { title: '发送结果', body: summary + '\n' + details }
      }
      return result.ok
    } catch (err) { notice(err); return false }
  }
  // 键入与粘贴只允许单目标。
  function send(id: Id, intent: Omit<Intent, 'targets'>) {
    if (!terms.has(id)) return false
    return deliver({ ...intent, targets: [id] })
  }
  // 单击立即发送后归还原终端焦点，填入和选目标时不抢焦点。
  function quick(command: Command, choose = false, shortcut = false) {
    if (modal()) return
    const id = ws.active
    commands.quick(command, choose, shortcut)
    if (!choose && !shortcut && command.mode !== 'fill') activate(id)
  }
  // 在等待剪贴板之前固定会话 ID。
  async function clipboard(action: 'copy' | 'paste', id: Id) {
    if (!navigator.clipboard) throw new Error('当前窗口无法访问剪贴板')
    if (action === 'copy') {
      const text = terms.get(id)?.getSelection()
      if (text) await navigator.clipboard.writeText(text)
    } else {
      const text = await navigator.clipboard.readText()
      await send(id, { source: 'paste', text })
    }
  }
  // 依据右键设置决定菜单或粘贴行为。
  function context(e: MouseEvent, id: Id) {
    const mode = prefs.preview.rightClick
    if (mode === 'none') return
    activate(id)
    if (mode === 'paste' && !e.shiftKey) void run('paste', id)
    else menus.openContext(e, id, ['copy', 'paste'])
  }

  let switching = false
  let beforeFull: { id: Id; editor: boolean } | undefined
  // 切换外框可见性并恢复进入前的会话和编辑焦点。
  function setFullscreen(enabled: boolean) {
    if (enabled === ws.fullscreen) return
    ws.fullscreen = enabled
    if (enabled) activate(ws.active)
    else if (beforeFull) {
      ws.focus(beforeFull.id)
      if (beforeFull.editor && bars.compose) void nextTick(/* 显示后再聚焦编辑器 */ () => composer.value?.focus())
      else activate(ws.active)
      beforeFull = undefined
    }
  }
  // 禁止同时发起多次宿主全屏请求。
  async function fullscreen() {
    if (switching) return
    switching = true
    try {
      const next = !ws.fullscreen
      if (next) beforeFull = { id: ws.active, editor: !!composer.value?.focused() }
      await host.fullscreen(next)
      setFullscreen(next)
    } finally { switching = false }
  }
  // 同步浏览器原生退出全屏事件。
  const syncScreen = () => setFullscreen(!!document.fullscreenElement)

  // 所有界面动作在这里统一检查目标和模态锁。
  async function run(action: Action, id: Id = ws.active) {
    if (disabled(action) || ws.indexOf(id) < 0 || modal()) return
    status.value = ''
    try {
      switch (action) {
        case 'new-tab': return activate(ws.open(undefined, id))
        case 'sessions': listing.value = true; return
        case 'toolbar': case 'address': case 'session-strip': case 'status': bars[action] = !bars[action]; return
        case 'dup-tab': return activate(ws.duplicate(id))
        case 'close-tab': ws.close(id); return activate(ws.active)
        case 'new-window': return await host.newWindow()
        case 'quit': return await host.quit()
        case 'split': ws.toggleSplit(); break
        case 'merge': ws.merge(); break
        case 'split-right': ws.arrange('right'); break
        case 'split-down': ws.arrange('down'); break
        case 'fullscreen': return await fullscreen()
        case 'submit': case 'send-selection': case 'send-to': return commands.compose(action)
        case 'manage-commands': commands.error = ''; commands.panel = 'manager'; return
        case 'history': commands.panel = 'history'; return
        case 'settings': case 'mouse': case 'keys':
          settingsPage.value = action === 'mouse' ? 1 : action === 'keys' ? 2 : 0
          prefs.open()
          return
        case 'copy': case 'paste': return await clipboard(action, id)
        case 'quick-bar': bars.quick = !bars.quick; return
        case 'compose-pane':
          bars.compose = !bars.compose
          if (bars.compose) void nextTick(/* 显示后再聚焦编辑器 */ () => composer.value?.focus())
          else activate(ws.active)
          return
        case 'about':
          message.value = { title: '关于 MITshell', body: 'MITshell　·　本地交互预览\n当前终端仅回显输入，不连接服务器或执行命令。' }
          return
      }
      activate(ws.active)
    } catch (err) { notice(err) }
  }
  // 保存失败时保留可编辑的设置副本。
  async function savePreferences() {
    try { await prefs.save(host.preferences) }
    catch (err) { notice(err); prefs.notice = status.value }
  }
  // 窗口唯一业务快捷键入口，组合输入与编辑器按作用域分流。
  function keydown(e: KeyboardEvent) {
    locks.caps = e.getModifierState('CapsLock')
    locks.num = e.getModifierState('NumLock')
    if (modal()) return
    const target = e.target as HTMLElement
    const pane = target.closest<HTMLElement>('[data-session]')
    const id = pane?.dataset.session ?? ws.active
    const context: KeyContext = {
      key: e.key, ctrl: e.ctrlKey, shift: e.shiftKey, alt: e.altKey, meta: e.metaKey,
      composing: e.isComposing || e.keyCode === 229 || composer.value?.composing(),
      focus: pane ? 'terminal' : target.closest('.editor') ? 'composer' : 'field',
      selected: terms.get(id)?.hasSelection(), fullscreen: ws.fullscreen,
    }
    if (context.composing || menus.handleKey(e, menuMnemonic(context))) return
    const action = resolveKey(context, table.value)
    const command = action ? undefined : resolveCommand(context, prefs.groups)
    if (!action && !command) return
    e.preventDefault()
    e.stopPropagation()
    if (e.repeat) return
    if (action) void run(action, id)
    else if (command && !(ws.fullscreen && command.mode === 'fill')) quick(command, false, true)
  }
  // 载入设置后再挂载终端。
  onMounted(async () => {
    window.addEventListener('keydown', keydown, true)
    document.addEventListener('fullscreenchange', syncScreen)
    await prefs.load(host.preferences)
    status.value = prefs.notice
    activate(ws.active)
  })
  // 销毁窗口时清理监听与未决确认。
  onBeforeUnmount(() => {
    answer(false)
    window.removeEventListener('keydown', keydown, true)
    document.removeEventListener('fullscreenchange', syncScreen)
  })
  return { ws, prefs, commands, composer, bars, listing, status, activeTerm, locks, settingsPage, hostName: host.name,
    message, answer, register, sync, activate, choose, notice, send, quick, run, savePreferences,
    controls: { disabled, pressed, hint }, ...menus, context }
}
