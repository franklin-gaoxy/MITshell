import { computed, nextTick, reactive, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue'
import { readStyle, preset, type StyleId, type CustomStyle } from '../core/style'
import type { HighlightSet } from '../core/highlights'
import { displayError, type Display } from '../core/display'
import type { Terminal } from '@xterm/xterm'
import { createHost } from '../adapters/host'
import { actions, type Action } from '../core/actions'
import { effectiveTable, formatChord, menuMnemonic, parseChord, resolveKey, type KeyContext } from '../core/keys'
import { sendPrompts, type Prompt } from '../core/prompts'
import type { Intent } from '../core/send'
import { createIdleSender } from '../core/keepAlive'
import { createDelivery } from '../core/delivery'
import { resolveCommand, type Command } from '../core/commands'
import { useCommands } from './useCommands'
import { usePreferences } from '../core/settings'
import { useWorkspace, type Id } from '../core/workspace'
import type ComposePane from '../components/command/ComposePane.vue'
import { useLogs } from './useLogs'
import type { Profile } from '../core/ssh'
import { useAI } from './useAI'
import { useSSH } from './useSSH'
import { useMenus } from './useMenus'

// 每个窗口创建一套宿主、动作和焦点协调器。
export function useShell() {
  const ws = useWorkspace()
  const prefs = usePreferences()
  const host = createHost()
  const fileTarget = ref<Id>()
  const composer = ref<InstanceType<typeof ComposePane>>()
  const bars = reactive({ toolbar: true, address: true, status: true, sidebar: false, quick: true, compose: false })
  // 顶部开关复用全局偏好持久化，固定模式不覆盖原来的记忆值。
  async function toggleHeader() {
    if (modal() || prefs.saving || prefs.headerMode !== 'remember') return
    try { await prefs.update(host.preferences, { headerExpanded: !prefs.headerExpanded }) }
    catch (e) { notice(e) }
  }
  const appearance = ref<{ id: Id; draft: Display }>()
  const highlights = shallowRef<{ draft?: Display; id: Id }>()
  const highlightError = ref('')
  // 属性页“浏览”只回填编辑副本，工具入口固定打开时的标签。
  function browseHighlights(draft?: Display) {
    highlightError.value = ''
    highlights.value = { draft, id: ws.active }
  }
  // 共享定义独立保存，“设置为当前组”只切换发起者的选择。
  async function saveHighlights(sets: HighlightSet[], group?: string) {
    const target = highlights.value
    if (!target || prefs.saving) return
    try {
      await prefs.update(host.preferences, { highlightSets: sets })
      if (target.draft) {
        if (group) target.draft.highlightId = group
        else if (!sets.some(/* 删除后清空选择 */ set => set.id === target.draft!.highlightId)) delete target.draft.highlightId
      } else if (group) {
        const session = ws.session(target.id)
        if (session) session.display = { ...session.display, highlightId: group }
      }
      highlights.value = undefined
      if (!target.draft) activate(target.id)
    } catch (err) { highlightError.value = String(err) }
  }
  function applyDisplay() {
    if (!appearance.value || displayError(appearance.value.draft)) return
    const { id, draft } = appearance.value
    const session = ws.session(id)
    if (session) session.display = { ...draft }
    appearance.value = undefined
    activate(id)
  }
  const status = ref('')
  const activeTerm = shallowRef<Terminal>()
  const settingsPage = ref(0)
  const locks = reactive({ caps: false, num: false })
  const selected = ref(false)
  const terms = new Map<Id, Terminal>()
  const logs = useLogs(host, notice)
  const idle = createIdleSender(async (intent): Promise<void> => { await dispatch(intent) }, id => {
    const s = ws.session(id)
    return !!s?.connected && !s.ai && !modal() && terms.has(id)
  })
  const ssh = useSSH(host, terms, activate, notice, idle, (id, data) => ai.output(id, data))
  const table = computed(/* 合并用户主键位 */ () => effectiveTable(prefs.preview.keyBindings))
  const keyManager = ref(false)
  const about = ref(false)
  const message = ref<{ title: string; body: string; preview?: string; keys: Prompt[]; remember?: boolean; resolve?: (ok: boolean) => void }>()
  const menus = useMenus(run)
  watch(() => prefs.ready ? prefs.activeStyle?.base ?? 'light' : undefined, base => host.titleTheme(base))
  const stylePicker = ref<HTMLInputElement>()
  const styleDraft = ref<CustomStyle>()
  const styleIssue = ref('')
  const refreshing = ref(false)
  const readingStyle = ref(false)
  async function loadStyle() {
    const input = stylePicker.value
    const file = input?.files?.[0]
    if (!input || !file || modal()) return
    input.value = ''
    readingStyle.value = true
    styleIssue.value = ''
    try { styleDraft.value = await readStyle(file) }
    catch (err) { inform(String(err), 'showStyleError', '导入风格失败') }
    finally { readingStyle.value = false }
  }
  async function applyStyle(id: StyleId, custom?: CustomStyle) {
    if (prefs.saving || (id === prefs.uiStyle && !custom)) return
    styleIssue.value = ''
    try {
      await prefs.update(host.preferences, custom ? { uiStyle: id, customStyle: custom } : { uiStyle: id })
      styleDraft.value = undefined
    } catch (err) {
      if (styleDraft.value) styleIssue.value = String(err)
      else status.value = String(err)
    }
  }
  // 只由撰写框的“全部 MITshell”操作读取其他进程，确认时使用这次发现的名称。
  const peerLabels = new Map<Id, string>()
  async function otherWindows() {
    const peers = await host.composePeers()
    if (modal()) throw new Error('已取消发送')
    peerLabels.clear()
    for (const peer of peers) peerLabels.set(peer.id, peer.label)
    return [...peerLabels.keys()]
  }
  const commands = useCommands(host.preferences, composer, deliver,
    /* 填入时显示撰写窗格 */ () => { bars.compose = true }, notice, otherWindows)
  // 所有模态入口都要阻断业务按键和异步抢焦点。
  function modal() {
    return !!(ai.approval || refreshing.value || highlights.value || keyManager.value || about.value || styleDraft.value || readingStyle.value || fileTarget.value || logs.target || appearance.value || ssh.panel || ssh.connecting || message.value || prefs.editing || commands.panel || commands.target)
  }

  // 使用实际生效的键位生成提示。
  function hint(action: Action) {
    if (action === 'style-custom') return prefs.customStyle?.name ?? '尚未创建'
    const raw = prefs.preview.keyBindings[action]
    if (raw === undefined) return actions[action].hint
    const chord = parseChord(raw)
    return chord ? formatChord(chord) : '未绑定'
  }
  function canCompose() {
    return !commands.discovering && ws.canCompose
  }
  // 菜单和工具按钮共用可用性条件。
  function disabled(action: Action, id = menus.popup.value?.id ?? ws.active) {
    if (action.startsWith('style-')) return prefs.readOnly || prefs.saving || (action === 'style-custom' && !prefs.customStyle)
    switch (action) {
      case 'logs': case 'display': case 'find': case 'dup-tab': case 'close-tab':
      case 'compose-pane': case 'fullscreen': case 'history': return !ws.session(id)
      case 'paste': return !ws.session(id)?.connected || (!!menus.popup.value?.terminal && !pasteAvailable.value)
      case 'files': return !ws.session(id)?.connected
      case 'log-start': return logs.busy || !ws.session(id)?.connected || !!ws.session(id)?.log
      case 'log-stop': return logs.busy || !ws.session(id)?.log
      case 'log-pause': return logs.busy || !ws.session(id)?.log || !!ws.session(id)?.log?.paused
      case 'log-resume': return logs.busy || !ws.session(id)?.log?.paused
      case 'log-dir': return logs.busy
      case 'log-file': return logs.busy || !ws.session(id)?.connected || !ws.session(id)?.hasLog
      case 'disconnect': return !ws.session(id)?.connected
      case 'reconnect': return ws.session(id)?.connected !== false || !!ws.session(id)?.pending
      case 'session-properties': return prefs.saving || !ws.session(id) || !!ws.session(id)?.pending
      case 'default-properties': return prefs.saving
      case 'session-sidebar': return !bars.sidebar && prefs.saving
      case 'new-tab': case 'ssh': return prefs.saving
      case 'copy': return !selected.value || !terms.get(id)?.hasSelection()
      case 'submit': return !canCompose() || !bars.compose || !ws.draftText
      case 'send-to': return !bars.compose || !ws.draftText
      case 'send-selection': return !canCompose() || !bars.compose || !composer.value?.selected
      case 'settings': case 'keys': case 'mouse': case 'highlights': case 'manage-commands': return prefs.saving
      case 'split-right': return !ws.canArrange('right')
      case 'split-down': return !ws.canArrange('down')
      case 'split': return ws.sessions.length < 2
      case 'merge': return ws.panes.length < 2
      default: return false
    }
  }
  // 显示当前窗口的面板勾选状态。
  function pressed(action: Action) {
    if (action.startsWith('style-')) return action === 'style-' + prefs.uiStyle
    if (action === 'toolbar' || action === 'address' || action === 'status') return bars[action]
    if (action === 'session-sidebar') return bars.sidebar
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
    if (term) { terms.set(id, term); ssh.mount(id, term) }
    else terms.delete(id)
    sync(id)
  }
  watch(() => ws.active, id => { ws.finding = ''; status.value = ''; sync(id) })
  // 按稳定 ID 切换焦点和对应草稿。
  function activate(id: Id) {
    ws.focus(id)
    void nextTick(/* 待可见性更新后再聚焦，避免抢走弹窗焦点 */ () => {
      if (id === ws.active && !modal()) terms.get(id)?.focus()
    })
  }
  // 将宿主或剪贴板错误报告到状态区。
  function notice(err: unknown) {
    status.value = err instanceof Error ? err.message : '操作失败，请检查窗口权限'
  }
  function inform(body: string, key: Prompt = 'showShortcutConflict', title = '快捷键') {
    if ((prefs.draft ?? prefs.saved)[key] === false) {
      status.value = body
      return
    }
    if (!message.value) message.value = { title, body, keys: [key] }
  }
  function silence(...keys: Prompt[]) {
    const patch = Object.fromEntries(keys.map(key => [key, false]))
    if (prefs.draft) Object.assign(prefs.draft, patch)
    else void prefs.update(host.preferences, patch).catch(() => {
      status.value = '未能保存提示框设置，下次仍会提示'
    })
  }
  // 取消、关闭、Esc 均不记忆。偏好写入结果不影响本次发送，也不重试命令。
  function answer(ok: boolean) {
    const pending = message.value
    message.value = undefined
    pending?.resolve?.(ok)
    if (ok && pending?.remember) silence(...pending.keys)
  }
  function targetLabel(id: Id) {
    return peerLabels.get(id) ?? ((ws.name(id) || '已关闭') + ' (' + (ws.address(id) || id) + ')')
  }
  const ai = useAI(host, terms, modal, profile => ssh.open(ws.active, profile),
    async intent => (await dispatch(intent)).ok, notice, async id => { await run('close-tab', id) })
  const dispatch = createDelivery({
    send(input) {
      if (input.source !== 'keepalive') {
        idle.touch(input.sessionId)
        if (input.source !== 'ai') ai.human(input.sessionId)
      }
      return host.transport.send(input)
    },
  }, (ids, multiline, text, execute, source) => new Promise(resolve => {
    if (modal()) return resolve(false)
    const keys = sendPrompts(source, multiline, ids.length).filter(key => prefs.prompt(key))
    if (!keys.length) return resolve(true)
    message.value = {
      keys, title: '确认发送', body: (multiline ? '内容包含换行。' : '') + (execute ? '发送并回车' : '仅发送原文') +
        '，共 ' + ids.length + ' 个会话：\n' + ids.map(targetLabel).join('\n'),
      preview: text, resolve,
    }
  }), id => id.startsWith('peer:') || (terms.has(id) && !!ws.session(id)?.connected))
  // 一次发送收齐逐目标结果，失败不重试。
  async function deliver(intent: Intent) {
    try {
      const result = await dispatch(intent)
      if (result.failures.length) {
        const summary = '成功 ' + (result.count - result.failures.length) + '，失败 ' + result.failures.length + '。未自动重试。'
        const details = result.failures.map(/* 同名标签用稳定地址区分 */ f =>
          targetLabel(f.id) + '：' + f.reason).join('\n')
        status.value = summary + ' ' + details
        if (!modal() && intent.source !== 'terminal') inform(summary + '\n' + details, 'showSendFailure', '发送结果')
      }
      return result.ok
    } catch (err) { notice(err); return false }
  }
  // 键入与粘贴只允许单目标。断开后按 Enter 触发重新连接，连接提示由连接流程写入终端。
  function send(id: Id, intent: Omit<Intent, 'targets'>) {
    if (!terms.has(id)) return false
    const session = ws.session(id)
    if (!session?.connected) {
      if (session?.profile && !session.pending && (intent.text === '\r' || intent.text === '\n')) void run('reconnect', id)
      return false
    }
    if (intent.source === 'terminal' && intent.text) ai.human(id)
    return deliver({ ...intent, targets: [id] })
  }
  // 单击立即发送后归还原终端焦点，填入和选目标时不抢焦点。
  function quick(command: Command, choose = false, shortcut = false) {
    if (modal() || !ws.active) return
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
  const pasteAvailable = ref(false)
  // 依据右键设置决定菜单或粘贴行为。
  function context(e: MouseEvent, id: Id) {
    const mode = prefs.preview.rightClick
    if (mode === 'none') return
    activate(id)
    if (mode === 'paste' && !e.shiftKey) void run('paste', id)
    else {
      sync(id)
      pasteAvailable.value = false
      menus.openContext(e, id, ['logs', null, 'disconnect', 'reconnect', null, 'copy', 'paste', 'screen-select', null, 'clear-screen'], true)
      const popup = menus.popup.value
      // 探测结果仅用来决定可用性，粘贴仍走原有读取和确认流程。
      void navigator.clipboard?.readText?.().then(text => {
        if (menus.popup.value === popup) pasteAvailable.value = text.length > 0
      }).catch(() => { /* 不可读时保留禁用态 */ })
    }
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
  async function run(action: Action, id: Id = ws.active, profile?: Profile) {
    const blocked = action === 'session-properties' && profile ? prefs.saving : disabled(action, id)
    if (blocked || (id && !ws.session(id)) || modal()) return
    status.value = ''
    try {
      // 标签编号按当前窗格计算。找不到对应编号时保持原焦点，不把按键发给远端。
      const tabIndex = actions[action].tabIndex
      if (tabIndex !== undefined) {
        const session = ws.session(id)
        const target = session && ws.groups[session.pane]?.[tabIndex]
        if (target) activate(target.id)
        return
      }
      // 管理器重新打开时同步其他窗口和 MCP 的更新，不覆盖正在编辑的副本。
      if ((action === 'session-sidebar' && !bars.sidebar) || ['ssh', 'new-tab', 'session-properties', 'default-properties', 'highlights', 'settings', 'mouse', 'keys'].includes(action)) {
        refreshing.value = true
        let loaded: boolean
        try { loaded = await prefs.load(host.preferences) }
        finally { refreshing.value = false }
        status.value = prefs.notice
        if (!loaded && profile) return
        if (modal() || (id && !ws.session(id))) return
      }
      switch (action) {
        case 'display':
          appearance.value = { id, draft: { ...ws.session(id)?.display } }
          return
        case 'find':
          ws.finding = id
          await nextTick()
          terms.get(id)?.element?.closest('article')?.querySelector<HTMLInputElement>('.terminal-find input')?.select()
          return
        case 'new-tab': return ssh.open(id, undefined, false, true)
        case 'session-properties': return ssh.properties(id, false, profile)
        case 'default-properties': return ssh.properties(id, true)
        case 'toolbar': case 'address': case 'status': bars[action] = !bars[action]; return
        case 'files': fileTarget.value = id; return
        case 'log-start': case 'log-stop': case 'log-pause': case 'log-resume': case 'log-dir': case 'log-file':
          return await logs.quick(id, action)
        case 'screen-select': {
          const term = terms.get(id)
          if (term) {
            const top = term.buffer.active.viewportY
            term.selectLines(top, top + term.rows - 1)
            sync(id)
          }
          return
        }
        // xterm 本地显示操作，不向 SSH 输入流发送控制序列。
        case 'clear-screen': case 'clear-history': case 'clear-all': {
          const term = terms.get(id)
          term?.clearSelection()
          term?.write((action === 'clear-screen' ? '' : '\x1b[3J') + (action === 'clear-history' ? '' : '\x1b[2J\x1b[H'))
          return
        }
        case 'logs': return logs.open(id)
        case 'session-sidebar':
          bars.sidebar = !bars.sidebar
          if (!bars.sidebar) activate(ws.active)
          return
        case 'ssh': return profile ? ssh.openSaved(id, profile) : ssh.open(id)
        case 'disconnect': return ssh.disconnect(id)
        case 'reconnect': return ssh.open(id, ws.session(id)?.profile, true)
        case 'dup-tab': {
          const p = ws.session(id)?.profile
          if (p) return ssh.open(id, { ...p, display: ws.session(id)?.display })
          return
        }
        case 'close-tab': ssh.disconnect(id); ws.close(id); return activate(ws.active)
        case 'new-window': return await host.newWindow()
        case 'quit': return await host.quit()
        case 'split': ws.toggleSplit(); break
        case 'merge': ws.merge(); break
        case 'split-right': ws.arrange('right'); break
        case 'split-down': ws.arrange('down'); break
        case 'fullscreen': return await fullscreen()
        case 'submit': case 'send-selection': case 'send-to': return commands.compose(action)
        case 'manage-keys': keyManager.value = true; return
        case 'highlights': return browseHighlights()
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
        case 'style-default': return applyStyle('default')
        case 'style-light': return applyStyle('light')
        case 'style-dark': return applyStyle('dark')
        case 'style-xshell': return applyStyle('xshell')
        case 'style-custom': return applyStyle('custom')
        case 'style-import': return stylePicker.value?.click()
        case 'style-edit':
          styleIssue.value = ''
          styleDraft.value = prefs.customStyle ?? prefs.activeStyle ?? preset('light')
          return
        case 'about':
          about.value = true
          return
      }
      activate(ws.active)
    } catch (err) { notice(err) }
  }
  // 保存失败时保留可编辑的设置副本。
  async function savePreferences(dest?: string, reuse = false) {
    try {
      // 仅用户确认改动目录时登记，普通保存保留原流程。
      const port = dest === undefined ? host.preferences : {
        ...host.preferences, save: (value: Record<string, unknown>) => host.directory.SavePreferencesAt(value, dest, reuse),
      }
      if (await prefs.save(port) && dest !== undefined) status.value = dest ? '数据目录将在所有窗口和 MCP 退出后，下次启动时切换' : '已取消数据目录切换'
    }
    catch (err) { notice(err); prefs.notice = status.value }
  }
  // 窗口唯一业务快捷键入口，组合输入与编辑器按作用域分流。
  function keydown(e: KeyboardEvent) {
    locks.caps = e.getModifierState('CapsLock')
    locks.num = e.getModifierState('NumLock')
    if (modal()) return
    const target = e.target as HTMLElement
    if (target.closest('.terminal-find')) return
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
    if (prefs.saved.showSessionsOnStartup !== false) ssh.open(ws.active)
  })
  // 销毁窗口时清理监听与未决确认。
  onBeforeUnmount(() => {
    idle.dispose()
    answer(false)
    window.removeEventListener('keydown', keydown, true)
    document.removeEventListener('fullscreenchange', syncScreen)
  })
  return { ai, toggleHeader, fileTarget, keyManager, highlights, highlightError, browseHighlights, saveHighlights, about, stylePicker, styleDraft, styleIssue, loadStyle, applyStyle, logs, appearance, applyDisplay, ssh, ws, prefs, commands, composer, bars, status, activeTerm, locks, settingsPage,
    message, answer, silence, inform, register, sync, activate, notice, send, quick, run, savePreferences,
    controls: { disabled, pressed, hint }, ...menus, context }
}
