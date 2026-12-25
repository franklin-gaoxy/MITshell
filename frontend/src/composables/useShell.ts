import { computed, nextTick, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue'
import type { Terminal } from '@xterm/xterm'
import { createHost } from '../adapters/host'
import { actions, type Action } from '../core/actions'
import { effectiveTable, formatChord, parseChord, resolveKey } from '../core/keys'
import { createDispatcher, type Intent } from '../core/send'
import { usePreferences } from '../core/settings'
import { useWorkspace, type Id } from '../core/workspace'
import type ComposePane from '../components/command/ComposePane.vue'
import { useMenus } from './useMenus'

export function useShell() {
  const ws = useWorkspace()
  const prefs = usePreferences()
  const host = createHost()
  const composer = ref<InstanceType<typeof ComposePane>>()
  const showQuick = ref(true)
  const showCompose = ref(true)
  const status = ref('')
  const size = ref('')
  const selected = ref(false)
  const terms = new Map<Id, Terminal>()
  const table = computed(() => effectiveTable(prefs.preview.keyBindings))
  const message = shallowRef<{ title: string; body: string; preview?: string; resolve?: (ok: boolean) => void }>()
  const menus = useMenus(run)

  function hint(action: Action) {
    const raw = prefs.preview.keyBindings[action]
    if (raw === undefined) return actions[action].hint
    const chord = parseChord(raw)
    return chord ? formatChord(chord) : '未绑定'
  }
  function disabled(action: Action) {
    switch (action) {
      case 'copy': return !selected.value
      case 'submit': return !ws.drafts[ws.active]
      case 'close-tab': return ws.sessions.length < 2
      case 'split-right': return !ws.canArrange('right')
      case 'split-down': return !ws.canArrange('down')
      case 'split': return ws.sessions.length < 2
      case 'merge': return ws.panes.length < 2
      case 'new-window': case 'quit': return host.name === 'Web'
      default: return false
    }
  }
  function pressed(action: Action) {
    if (action === 'quick-bar') return showQuick.value
    if (action === 'compose-pane') return showCompose.value
  }
  function sync(id: Id) {
    if (id !== ws.active) return
    const term = terms.get(id)
    size.value = term ? term.cols + ' × ' + term.rows : ''
    selected.value = !!term?.hasSelection()
  }
  function register(id: Id, term?: Terminal) {
    if (term) terms.set(id, term)
    else terms.delete(id)
    sync(id)
  }
  watch(() => ws.active, sync)
  function activate(id: Id) {
    ws.focus(id)
    void nextTick(() => { if (id === ws.active) terms.get(id)?.focus() })
  }
  function notice(err: unknown) {
    status.value = err instanceof Error ? err.message : '操作失败，请检查窗口权限'
  }
  function answer(ok: boolean) {
    message.value?.resolve?.(ok)
    message.value = undefined
  }
  const dispatch = createDispatcher(host.transport, (ids, multiline, text) => new Promise(resolve => {
    if (message.value || prefs.editing) return resolve(false)
    message.value = {
      title: '确认发送', body: (multiline ? '内容包含换行。' : '') + '确认发送至 ' +
        ids.map(id => ws.name(id) + ' (local://' + id + ')').join('、') + '？',
      preview: text.length > 300 ? text.slice(0, 300) + '…（共 ' + text.length + ' 字符）' : text,
      resolve,
    }
  }))
  async function send(id: Id, intent: Omit<Intent, 'targets'>) {
    if (!terms.has(id)) return false
    try {
      const responses = await dispatch({ ...intent, targets: [id] })
      for (const { result } of responses) {
        if (result.status === 'rejected') throw result.reason
        terms.get(id)?.write(result.value.output)
      }
      return !!responses.length
    } catch (err) { notice(err); return false }
  }
  async function submit(id: Id) {
    const text = ws.drafts[id]
    const ok = await send(id, { source: 'composer', text, execute: true })
    if (ok && prefs.preview.clearAfterSend && ws.active === id && text === ws.drafts[id])
      composer.value?.clear()
  }
  function quick(text: string) {
    const id = ws.active
    void send(id, { source: 'quick', text, execute: true })
    activate(id)
  }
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
  function context(e: MouseEvent, id: Id) {
    const mode = prefs.preview.rightClick
    if (mode === 'none') return
    activate(id)
    if (mode === 'paste' && !e.shiftKey) void run('paste', id)
    else menus.openContext(e, id, ['copy', 'paste'])
  }

  let switching = false
  let beforeFull: { id: Id; editor: boolean } | undefined
  function setFullscreen(enabled: boolean) {
    if (enabled === ws.fullscreen) return
    ws.fullscreen = enabled
    if (enabled) activate(ws.active)
    else if (beforeFull) {
      ws.focus(beforeFull.id)
      if (beforeFull.editor && showCompose.value) void nextTick(() => composer.value?.focus())
      else activate(ws.active)
      beforeFull = undefined
    }
  }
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
  const syncScreen = () => setFullscreen(!!document.fullscreenElement)

  async function run(action: Action, id: Id = ws.active) {
    if (disabled(action) || ws.indexOf(id) < 0 || prefs.editing || message.value) return
    status.value = ''
    try {
      switch (action) {
        case 'new-tab': return activate(ws.open())
        case 'dup-tab': return activate(ws.duplicate(id))
        case 'close-tab': ws.close(id); return activate(ws.active)
        case 'new-window': return await host.newWindow()
        case 'quit': return await host.quit()
        case 'split': ws.toggleSplit(); break
        case 'merge': ws.merge(); break
        case 'split-right': ws.arrange('right'); break
        case 'split-down': ws.arrange('down'); break
        case 'fullscreen': return await fullscreen()
        case 'submit': return await submit(id)
        case 'settings': prefs.open(); return
        case 'copy': case 'paste': return await clipboard(action, id)
        case 'quick-bar': showQuick.value = !showQuick.value; return
        case 'compose-pane':
          showCompose.value = !showCompose.value
          if (showCompose.value) void nextTick(() => composer.value?.focus())
          else activate(ws.active)
          return
        case 'about':
          message.value = { title: '关于 MITshell', body: 'MITshell　·　本地交互预览\n当前终端仅回显输入，不连接服务器或执行命令。' }
          return
      }
      activate(ws.active)
    } catch (err) { notice(err) }
  }
  async function savePreferences() {
    try { await prefs.save(host.preferences) }
    catch (err) { notice(err); prefs.notice = status.value }
  }
  function keydown(e: KeyboardEvent) {
    if (prefs.editing || message.value || menus.handleKey(e)) return
    const target = e.target as HTMLElement
    const pane = target.closest<HTMLElement>('[data-session]')
    const id = pane?.dataset.session ?? ws.active
    const action = resolveKey({
      key: e.key, ctrl: e.ctrlKey, shift: e.shiftKey, alt: e.altKey, meta: e.metaKey,
      composing: e.isComposing || e.keyCode === 229 || composer.value?.composing(),
      focus: pane ? 'terminal' : target.closest('.editor') ? 'composer' : 'field',
      selected: terms.get(id)?.hasSelection(), fullscreen: ws.fullscreen,
    }, table.value)
    if (!action) return
    e.preventDefault()
    e.stopPropagation()
    if (!e.repeat) void run(action, id)
  }
  onMounted(async () => {
    window.addEventListener('keydown', keydown, true)
    document.addEventListener('fullscreenchange', syncScreen)
    await prefs.load(host.preferences)
    status.value = prefs.notice
    activate(ws.active)
  })
  onBeforeUnmount(() => {
    answer(false)
    window.removeEventListener('keydown', keydown, true)
    document.removeEventListener('fullscreenchange', syncScreen)
  })
  return { ws, prefs, composer, showQuick, showCompose, status, size, hostName: host.name,
    message, answer, register, sync, activate, notice, send, quick, run, savePreferences,
    controls: { disabled, pressed, hint }, ...menus, context }
}
