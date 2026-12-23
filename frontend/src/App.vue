<script setup lang="ts">
import { onMounted, onBeforeUnmount, ref, watch, nextTick, computed } from 'vue'
import { Terminal } from '@xterm/xterm'
import { FitAddon } from '@xterm/addon-fit'
import { EditorView, keymap } from '@codemirror/view'
import { EditorState } from '@codemirror/state'
import { defaultKeymap, history, historyKeymap } from '@codemirror/commands'
import logoUrl from './assets/logo.svg'
import { createHost } from './adapters/host'
import { createDispatcher, type Intent } from './core/send'
import { resolveKey, effectiveTable, parseChord, formatChord, type Action, type Focus } from './core/keys'
import { actions } from './core/actions'
import { themes, usePreferences } from './core/settings'
import { useWorkspace, type Id } from './core/workspace'
import MenuBar from './components/MenuBar.vue'
import Icon from './components/Icon.vue'
import SettingsDialog from './components/SettingsDialog.vue'

const ws = useWorkspace()
const prefs = usePreferences()
const host = createHost()
const config = computed(() => prefs.preview)
// 有效动作表由用户键位层生成；键盘、工具栏提示与菜单提示都从这里取。
const table = computed(() => effectiveTable(config.value.keyBindings))
function hintOf(action: Action): string {
  const raw = config.value.keyBindings[action]
  if (raw === undefined) return actions[action].hint
  const chord = raw ? parseChord(raw) : null
  return chord ? formatChord(chord) : '未绑定'
}
const dispatch = createDispatcher(host.transport, async (ids, mult, text) => {
  const target = '发送至 ' + ids.join(', ') + ' ？'
  if (!mult) return window.confirm(target)
  const preview = text.length > 300 ? text.slice(0, 300) + '…（共 ' + text.length + ' 字符）' : text
  return window.confirm(target + '\n内容包含换行，预览：\n' + preview)
})
const terms = new Map<Id, Terminal>()
const mounts = new Map<Id, HTMLElement>()
const fits = new Map<Element, FitAddon>()
const states = new Map<Id, EditorState>()
const composer = ref<HTMLElement>()
const paneArea = ref<HTMLElement>()
const status = ref('')
const termSize = ref('')
const openMenu = ref<string | null>(null)
let editor: EditorView
let observer: ResizeObserver
const label = (id: Id) => ws.name(id)
// 所有会话的终端始终留在页面中（避免重新挂载导致终端空白）：窗格内的排在前面，其余隐藏。
const paneIndex = (id: Id) => ws.panes.indexOf(id)
const ordered = computed(() => [...ws.panes, ...ws.sessions.map(s => s.id).filter(id => !ws.panes.includes(id))])
// 撰写窗格为每个会话保留独立编辑状态，切换到新会话时按需创建。
const extensions = [history(), keymap.of([...defaultKeymap,...historyKeymap]), EditorView.lineWrapping,
  EditorView.contentAttributes.of({ 'aria-label':'撰写命令' }),
  EditorView.updateListener.of(update => {
    if (update.docChanged) ws.drafts[ws.active] = update.state.doc.toString()
  })]

// 菜单命名沿用 Xshell（文件/编辑/查看/工具/帮助），项 id 与动作表 id 对齐；仅列出有真实行为的项。
const menus = computed(() => [
  { title: '文件(F)', entries: [
    { id: 'new-tab', label: '新建标签' },
    { id: 'dup-tab', label: '复制标签' },
    { id: 'close-tab', label: '关闭标签' },
    { id: 'quit', label: '退出' },
  ]},
  { title: '编辑(E)', entries: [
    { id: 'copy', label: '复制', hint: hintOf('copy') },
    { id: 'paste', label: '粘贴', hint: hintOf('paste') },
    { id: 'submit', label: '发送撰写内容', hint: hintOf('submit') },
  ]},
  { title: '查看(V)', entries: [
    { id: 'split', label: '向右拆分 / 取消拆分', hint: hintOf('split') },
    { id: 'split-down', label: '向下拆分', disabled: ws.panes.length >= 4 },
    { id: 'merge', label: '取消拆分', disabled: ws.panes.length < 2 },
    { id: 'fullscreen', label: '纯终端全屏', hint: hintOf('fullscreen') },
  ]},
  { title: '工具(T)', entries: [
    { id: 'settings', label: '设置', hint: hintOf('settings') },
  ]},
  { title: '窗口(W)', entries: [
    { id: 'new-window', label: '新建窗口' },
  ]},
  { title: '帮助(H)', entries: [
    { id: 'about', label: '关于 MITshell' },
  ]},
])
// 工具栏为图标按钮，分组之间显示分隔线；sep 标记该项之前有分隔线。
const toolbar = [
  { icon: 'new', sep: false, action: 'new-tab' },
  { icon: 'copy', sep: true, action: 'copy' },
  { icon: 'paste', sep: false, action: 'paste' },
  { icon: 'send', sep: true, action: 'submit' },
  { icon: 'split', sep: true, action: 'split' },
  { icon: 'fullscreen', sep: false, action: 'fullscreen' },
  { icon: 'settings', sep: true, action: 'settings' },
] as const
function selectMenu(id: string) {
  openMenu.value = null
  if (id === 'quit') { void host.quit().catch(notice); return }
  if (id === 'about') { status.value = 'MITshell · 本地交互预览 · 偏好设置与统一动作表 · 未连接服务器'; return }
  void runAction(id as Action)
}
function dismissMenu(e: MouseEvent) {
  if (openMenu.value && !(e.target as HTMLElement).closest('.menubar')) openMenu.value = null
  if (ctx.value && !(e.target as HTMLElement).closest('.context')) ctx.value = null
  if (tabMenu.value && !(e.target as HTMLElement).closest('.context')) tabMenu.value = null
}
// 标签右键菜单：复制标签、关闭标签。
const tabMenu = ref<{ id: Id; x: number; y: number } | null>(null)
function tabRun(action: 'dup-tab' | 'close-tab') {
  const id = tabMenu.value?.id ?? ws.active
  tabMenu.value = null
  if (action === 'dup-tab') activate(ws.duplicate(id))
  else closeTab(id)
}
// 终端右键菜单：复制、粘贴作用于右键所在的终端。
const ctx = ref<{ id: Id; x: number; y: number } | null>(null)
// 终端右键沿用 Xshell：默认弹菜单；设为粘贴时右键直接粘贴，Shift+右键临时调出菜单。
function onContextMenu(e: MouseEvent, id: Id) {
  const mode = config.value.rightClick
  if (mode === 'paste' && !e.shiftKey) { activate(id); void runAction('paste', id); return }
  if (mode === 'none') return
  ws.focus(id)
  ctx.value = { id, x: e.clientX, y: e.clientY }
}
function ctxRun(action: 'copy' | 'paste') {
  const id = ctx.value?.id ?? ws.active
  ctx.value = null
  activate(id)
  void runAction(action, id)
}

function notice(err: unknown) {
  status.value = err instanceof Error ? err.message : '操作失败，请检查窗口权限'
}
async function send(id: Id, intent: Omit<Intent, 'targets'>) {
  try {
    const responses = await dispatch({ ...intent, targets: [id] })
    for (const { result } of responses) {
      if (result.status === 'rejected') throw result.reason
      terms.get(id)?.write(result.value.output)
    }
    return !!responses.length
  } catch (err) { notice(err); return false }
}
async function submit() {
  const id = ws.active
  const text = ws.drafts[id]
  const ok = await send(id, { source:'composer', text, execute:true })
  if (ok && config.value.clearAfterSend && ws.active === id && text === ws.drafts[id])
    editor.dispatch({ changes:{ from:0, to:editor.state.doc.length } })
}
function activate(id: Id) {
  ws.focus(id)
  void nextTick(() => terms.get(id)?.focus())
}
function quick(text: string) {
  const id = ws.active
  void send(id, { source:'quick', text, execute:true })
  activate(id)
}
let switching = false
let beforeFull: { active: Id; inComposer: boolean } | null = null
// 进入全屏前记录活动终端与焦点位置，退出后原样恢复；终端、编辑器与草稿全程保留。
async function toggleFullscreen() {
  if (switching) return
  switching = true
  try {
    const next = !ws.fullscreen
    if (next) beforeFull = { active: ws.active, inComposer: !!composer.value?.contains(document.activeElement) }
    await host.fullscreen(next)
    ws.fullscreen = next
    if (next) activate(ws.active)
    else if (beforeFull) {
      ws.focus(beforeFull.active)
      if (beforeFull.inComposer) editor.focus()
      else activate(ws.active)
    }
  } catch (err) { notice(err) }
  finally { switching = false }
}
// 拖动分隔条调整相邻两个窗格的比例。
function startDrag(e: PointerEvent, i: number) {
  const area = paneArea.value
  if (!area) return
  const horizontal = ws.dir === 'right'
  const size = horizontal ? area.clientWidth : area.clientHeight
  const origin = horizontal ? e.clientX : e.clientY
  const total = ws.weights[i] + ws.weights[i + 1]
  const move = (ev: PointerEvent) => ws.resize(i, ((horizontal ? ev.clientX : ev.clientY) - origin) / size * total)
  const up = () => {
    window.removeEventListener('pointermove', move)
    window.removeEventListener('pointerup', up)
  }
  window.addEventListener('pointermove', move)
  window.addEventListener('pointerup', up)
}
async function clipboard(action: 'copy' | 'paste', id: Id) {
  if (!navigator.clipboard) { notice(new Error('当前窗口无法访问剪贴板')); return }
  const term = terms.get(id)
  if (action === 'copy') {
    if (!term?.hasSelection()) { notice(new Error('没有选中的文字')); return }
    void navigator.clipboard.writeText(term.getSelection()).catch(notice)
    return
  }
  try { const text = await navigator.clipboard.readText(); void send(id, { source:'paste', text }) }
  catch (err) { notice(err) }
}
// 工具栏、菜单与键盘共用的唯一动作执行入口，动作定义见 core/actions.ts。
async function runAction(action: Action, id: Id = ws.active) {
  if (action === 'split') { ws.toggleSplit(); activate(ws.active); return }
  if (action === 'split-down' || action === 'merge') {
    if (action === 'merge') ws.merge()
    else ws.split('down')
    activate(ws.active)
    return
  }
  if (action === 'fullscreen') { await toggleFullscreen(); return }
  if (action === 'settings') { prefs.open(); return }
  if (action === 'submit') { await submit(); return }
  if (action === 'new-tab' || action === 'dup-tab') { activate(action === 'new-tab' ? ws.open() : ws.duplicate()); return }
  if (action === 'close-tab') { closeTab(id); return }
  if (action === 'new-window') { void host.newWindow().catch(notice); return }
  await clipboard(action, id)
}
function closeTab(id: Id) {
  if (ws.close(id)) activate(ws.active)
  else notice(new Error('至少保留一个标签'))
}
async function savePreferences() {
  try { await prefs.save(host.preferences) }
  catch (err) { notice(err) }
}
function syncScreen() { ws.fullscreen = !!document.fullscreenElement }
function syncSize(id: Id = ws.active) {
  const term = terms.get(id)
  termSize.value = term ? `${term.cols}×${term.rows}` : ''
}
function keydown(e: KeyboardEvent) {
  // 菜单打开期间按弹窗规则屏蔽业务快捷键，Esc 只负责关闭菜单。
  if (openMenu.value) {
    if (e.key === 'Escape') { openMenu.value = null; e.preventDefault(); e.stopPropagation() }
    return
  }
  if (ctx.value || tabMenu.value) {
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation() }
    ctx.value = null
    tabMenu.value = null
    return
  }
  const target = e.target as HTMLElement
  const pane = target.closest<HTMLElement>('[data-session]')
  const id = (pane?.dataset.session as Id) ?? ws.active
  const term = terms.get(id)
  const focus: Focus = prefs.editing ? 'dialog'
    : pane ? 'terminal' : composer.value?.contains(target) ? 'composer' : 'field'
  const action = resolveKey({
    key:e.key, ctrl:e.ctrlKey, shift:e.shiftKey, alt:e.altKey, meta:e.metaKey,
    composing:e.isComposing || e.keyCode === 229 || editor.composing,
    focus, selected:term?.hasSelection(), fullscreen:ws.fullscreen,
  }, table.value)
  if (!action) return
  e.preventDefault()
  e.stopPropagation()
  if (e.repeat) return
  void runAction(action, id)
}
function handlePaste(e: ClipboardEvent, id: Id) {
  e.preventDefault()
  e.stopPropagation()
  void send(id, { source:'paste', text:e.clipboardData?.getData('text/plain') ?? '' })
}
watch(() => ws.active, (id, old) => {
  if (editor) states.set(old, editor.state)
  if (!states.has(id)) states.set(id, EditorState.create({ extensions }))
  if (editor) editor.setState(states.get(id)!)
  syncSize(id)
}, { flush:'sync' })
watch(() => config.value.fontSize, v => {
  for (const term of terms.values()) term.options.fontSize = v
  fits.forEach(fit => fit.fit())
})
watch(() => config.value.theme, v => {
  for (const term of terms.values()) term.options.theme = { ...themes[v] }
})
watch(() => config.value.wordSeparator, v => {
  for (const term of terms.values()) term.options.wordSeparator = v
})
// 设置窗口关闭后若焦点落空（例如从菜单打开），回到当前终端。
watch(() => prefs.editing, editing => {
  if (!editing) void nextTick(() => { if (document.activeElement === document.body) activate(ws.active) })
})
// 终端随会话创建与销毁；已销毁会话的迟到输出因找不到终端而被丢弃。
function createTerm(id: Id) {
  const el = mounts.get(id)
  if (!el || terms.has(id)) return
  const term = new Terminal({
    fontFamily:'Consolas, "Microsoft YaHei", monospace', fontSize:config.value.fontSize,
    lineHeight:1.24, scrollback:config.value.scrollback, cursorBlink:true,
    wordSeparator:config.value.wordSeparator,
    theme:{ ...themes[config.value.theme] },
  })
  const fit = new FitAddon()
  fits.set(el, fit)
  term.loadAddon(fit)
  terms.set(id, term)
  term.open(el)
  observer.observe(el)
  term.onData(text => void send(id, { source:'terminal', text }))
  term.onResize(() => { if (ws.active === id) syncSize(id) })
  term.onSelectionChange(() => {
    if (!config.value.copyOnSelect) return
    const text = term.getSelection()
    if (text) void navigator.clipboard?.writeText(text).catch(notice)
  })
  term.writeln('\x1b[38;2;93;226;187mMITshell\x1b[0m  /  ' + label(id) + '  ·  本地回显')
  term.writeln('\x1b[90m未连接服务器，输入不会执行。F11 切换全屏。\x1b[0m\r\n')
  term.write('\x1b[38;2;93;226;187m❯ \x1b[0m')
}
function disposeTerm(id: Id) {
  const el = mounts.get(id)
  if (el) { observer.unobserve(el); fits.delete(el); mounts.delete(id) }
  terms.get(id)?.dispose()
  terms.delete(id)
  states.delete(id)
}
watch(() => ws.sessions.map(s => s.id).join(','), () => {
  for (const id of [...terms.keys()]) if (!ws.sessions.some(s => s.id === id)) disposeTerm(id)
  void nextTick(() => ws.sessions.forEach(s => createTerm(s.id)))
})
onMounted(async () => {
  await prefs.load(host.preferences)
  if (prefs.notice) status.value = prefs.notice
  states.set(ws.active, EditorState.create({ extensions }))
  editor = new EditorView({ state:states.get(ws.active)!, parent:composer.value })
  observer = new ResizeObserver(entries => {
    for (const entry of entries) if (entry.contentRect.width > 0) fits.get(entry.target)?.fit()
  })
  ws.sessions.forEach(s => createTerm(s.id))
  syncSize()
  window.addEventListener('keydown', keydown, true)
  window.addEventListener('mousedown', dismissMenu, true)
  document.addEventListener('fullscreenchange', syncScreen)
  activate(ws.active)
})
onBeforeUnmount(() => {
  window.removeEventListener('keydown', keydown, true)
  window.removeEventListener('mousedown', dismissMenu, true)
  document.removeEventListener('fullscreenchange', syncScreen)
  observer.disconnect()
  editor.destroy()
  terms.forEach(term => term.dispose())
})
</script>

<template>
  <main :class="{ full: ws.fullscreen, paper: config.theme === 'paper' }">
    <MenuBar :menus="menus" :open="openMenu" @toggle="openMenu = $event === openMenu ? null : $event"
      @select="selectMenu">
      <template #lead>
        <img class="logo" :src="logoUrl" alt="MITshell">
      </template>
    </MenuBar>
    <nav class="toolbar" v-show="!ws.fullscreen">
      <template v-for="(t, i) in toolbar" :key="i">
        <span v-if="t.sep" class="sep"></span>
        <button type="button" :title="`${actions[t.action].label}　${hintOf(t.action)}`" @click="runAction(t.action)">
          <Icon :name="t.icon" />
        </button>
      </template>
    </nav>
    <div class="address" v-show="!ws.fullscreen">
      <div class="field">
        <Icon name="lock" />
        <span>local://{{ ws.active }}</span>
      </div>
      <span class="spacer"></span>
      <small>本地回显 · 未连接服务器</small>
    </div>
    <div class="tabs" v-show="!ws.fullscreen">
      <div v-for="s in ws.sessions" :key="s.id" class="tab" :class="{current: ws.active === s.id}"
        @click="activate(s.id)"
        @contextmenu.prevent="tabMenu = { id: s.id, x: $event.clientX, y: $event.clientY }">
        <span class="dot"></span><i>{{ ws.indexOf(s.id) + 1 }}</i><span class="name">{{ s.name }}</span>
        <button type="button" class="close" title="关闭标签" @click.stop="closeTab(s.id)">×</button>
      </div>
      <button type="button" class="add" title="新建标签" @click="runAction('new-tab')">＋</button>
    </div>
    <section ref="paneArea" :class="ws.dir">
      <template v-for="id in ordered" :key="id">
        <div v-if="paneIndex(id) > 0" class="divider" @pointerdown.prevent="startDrag($event, paneIndex(id))"></div>
        <article v-show="ws.visible(id)" :style="paneIndex(id) >= 0 ? { flex: ws.weights[paneIndex(id)] } : undefined"
        :data-session="id" :aria-label="label(id)" :class="{active:ws.active===id}"
        @pointerdown="ws.focus(id)" @focusin="ws.focus(id)" @paste.capture="handlePaste($event,id)"
        @contextmenu.prevent="onContextMenu($event, id)">
        <div class="term" :ref="el => { if (el) mounts.set(id, el as HTMLElement) }"></div>
      </article>
      </template>
    </section>
    <div v-if="tabMenu" class="dropdown context" role="menu" aria-label="标签右键菜单"
      :style="{ left: tabMenu.x + 'px', top: tabMenu.y + 'px' }">
      <button type="button" role="menuitem" @click="tabRun('dup-tab')">复制标签</button>
      <button type="button" role="menuitem" @click="tabRun('close-tab')">关闭标签</button>
    </div>
    <div v-if="ctx" class="dropdown context" role="menu" aria-label="终端右键菜单"
      :style="{ left: ctx.x + 'px', top: ctx.y + 'px' }">
      <button type="button" role="menuitem" @click="ctxRun('copy')">复制<small>{{ hintOf('copy') }}</small></button>
      <button type="button" role="menuitem" @click="ctxRun('paste')">粘贴<small>{{ hintOf('paste') }}</small></button>
    </div>
    <nav class="quick" v-show="!ws.fullscreen">
      <span>快速命令</span>
      <button v-for="cmd in ['pwd', 'ls -la', 'df -h', 'whoami']" :key="cmd" @click="quick(cmd)">{{ cmd }}</button>
    </nav>
    <footer class="composer" v-show="!ws.fullscreen">
      <div class="line">
        <span>撰写窗格　/　{{ label(ws.active) }}</span>
        <span class="spacer"></span>
        <small>Enter 换行 · Ctrl ↵ 发送</small>
      </div>
      <div class="line">
        <div class="editor" ref="composer"></div>
        <button class="send" @click="runAction('submit')">发送　{{ hintOf('submit') }}</button>
      </div>
    </footer>
    <footer class="statusbar" v-show="!ws.fullscreen">
      <span class="item addr"><Icon name="lock" />local://{{ ws.active }}</span>
      <span class="spacer"></span>
      <span class="warn" role="status">{{ status }}</span>
      <span class="item">{{ host.name }} 回显</span>
      <span class="item">{{ termSize }}</span>
      <span class="item">{{ ws.sessions.length }} 会话</span>
      <span class="item">不执行命令</span>
    </footer>
    <SettingsDialog v-if="prefs.editing" @save="savePreferences" />
  </main>
</template>
