<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { Terminal, type ITheme } from '@xterm/xterm'
import { bindTerminalIme } from './terminalIme'
import { palette, resolveDisplay } from '../../core/display'
import { useHighlights } from '../../composables/useHighlights'
import FindBar from './FindBar.vue'
import Icon from '../common/Icon.vue'
import { FitAddon } from '@xterm/addon-fit'
import { extendedAnsi, themes, usePreferences } from '../../core/settings'
import { useWorkspace, type Id } from '../../core/workspace'
import type { Intent } from '../../core/send'

const { id } = defineProps<{ id: Id }>()
const emit = defineEmits<{
  register: [id: Id, term?: Terminal]
  change: [id: Id]
  send: [id: Id, intent: Omit<Intent, 'targets'>]
  context: [event: MouseEvent, id: Id]
  ime: [id: Id, active: boolean]
  error: [err: unknown]
}>()
const ws = useWorkspace()
const prefs = usePreferences()
const mount = ref<HTMLElement>()
const fit = new FitAddon()
const appearance = computed(/* 会话显示配置 */ () => ws.session(id)?.display)
const display = computed(/* 继承全局字体与配色 */ () => resolveDisplay(appearance.value, prefs.preview))
const colors = computed<ITheme>(/* 单个终端的独立配色 */ () => ({
  ...palette(themes[display.value.theme], appearance.value), extendedAnsi: extendedAnsi(display.value.theme),
}))
const highlights = computed(/* 按稳定 ID 查找共享规则 */ () => {
  const group = appearance.value?.highlightId
  return group ? prefs.highlightSets.find(/* 匹配当前集 */ set => set.id === group)?.rules ?? [] : []
})
const term = new Terminal({
  allowProposedApi: true, fontFamily: display.value.fontFamily, fontSize: display.value.fontSize,
  lineHeight: display.value.lineHeight, minimumContrastRatio: display.value.theme === 'white' ? 4.5 : 1,
  scrollback: prefs.preview.scrollback, cursorBlink: display.value.cursorBlink, cursorStyle: display.value.cursorStyle, cursorInactiveStyle: 'outline',
  wordSeparator: prefs.preview.wordSeparator, theme: colors.value,
})
// 隐藏窗格不参与测量，重新显示后由 ResizeObserver 恢复行列数。
function refit() {
  const el = mount.value
  if (el && el.clientWidth && el.clientHeight) fit.fit()
}
// 滚动键与拖动条共用 xterm 的缓冲区，点击非活动格时同步键盘焦点。
function scrollLine(lines: number) {
  term.focus()
  term.scrollLines(lines)
}
const observer = new ResizeObserver(refit)
useHighlights(term, () => highlights.value, () => display.value.keywords, error => emit('error', error))
watch(() => display.value.fontFamily, font => { term.options.fontFamily = font; refit() })
watch(() => display.value.fontSize, size => { term.options.fontSize = size; refit() })
watch(() => display.value.lineHeight, height => { term.options.lineHeight = height; refit() })
// 只修改当前实例的可变选项，不因外观变化重建终端。
watch(colors, value => {
  term.options.theme = value
  term.options.minimumContrastRatio = display.value.theme === 'white' ? 4.5 : 1
})
watch(() => display.value.cursorStyle, value => { term.options.cursorStyle = value })
watch(() => display.value.cursorBlink, value => { term.options.cursorBlink = value })
watch(() => prefs.preview.wordSeparator, value => { term.options.wordSeparator = value })

let ime: ReturnType<typeof bindTerminalIme> | undefined
// 即使快速切走后又切回，也不能保留上一次的临时输入。
const current = computed(/* 当前活动连接 */ () => ws.active === id && !!ws.session(id)?.connected)
watch(current, /* 连接或活动会话变化时丢弃未决补偿 */ () => ime?.reset(), { flush: 'sync' })

// 粘贴由原有统一通道处理。
function paste(event: ClipboardEvent) {
  if ((event.target as HTMLElement).closest('.terminal-find')) return
  ime?.reset()
  event.preventDefault()
  event.stopPropagation()
  emit('send', id, { source: 'paste', text: event.clipboardData?.getData('text/plain') ?? '' })
}
// xterm 挂载后才有输入区；兼容处理与实例一同创建和释放。
onMounted(() => {
  term.loadAddon(fit)
  term.open(mount.value!)
  observer.observe(mount.value!)
  refit()
  emit('register', id, term)
  ime = bindTerminalIme(term, /* 仅向当前活动连接恢复输入 */ () => current.value)
  term.onData(/* 原生输入与恢复的字母均只走此入口 */ text => emit('send', id, { source: 'terminal', text }))
  term.onResize(/* 更新状态栏 */ () => emit('change', id))
  term.onSelectionChange(/* 仅复制真实终端选区 */ () => {
    emit('change', id)
    if (ws.finding === id || !prefs.preview.copyOnSelect) return
    const text = term.getSelection()
    if (text) void navigator.clipboard?.writeText(text).catch(/* 提示剪贴板失败 */ err => emit('error', err))
  })
})
// 先取消待处理输入，再注销会话并释放终端。
onBeforeUnmount(() => {
  ime?.dispose()
  observer.disconnect()
  emit('register', id)
  term.dispose()
})
</script>

<template>
  <article class="terminal-pane" :class="{ history: prefs.preview.scrollback > 0 }"
    :data-session="id" :aria-label="ws.name(id)" @pointerdown="ws.focus(id)" @focusin="ws.focus(id)"
    @compositionstart.capture="emit('ime', id, true)" @compositionend.capture="emit('ime', id, false)"
    @paste.capture="paste" :style="{ '--terminal-bg': colors.background, '--terminal-fg': colors.foreground, '--blink-period': display.blinkMs * 2 + 'ms' }"
    @contextmenu.prevent="emit('context', $event, id)">
    <FindBar v-if="ws.finding === id" :term="term" @close="ws.finding = ''" />
    <div ref="mount" class="term"></div>
    <div v-if="!ws.fullscreen && prefs.preview.scrollback" class="scroll-buttons" @mousedown.prevent>
      <button tabindex="-1" aria-label="向上滚动一行" @click="scrollLine(-1)"><Icon name="expand" /></button>
      <button tabindex="-1" aria-label="向下滚动一行" @click="scrollLine(1)"><Icon name="expand" /></button>
    </div>
  </article>
</template>

<style scoped>
/* xterm 的一个闪烁动画周期包括亮、暗两个间隔。 */
.term :deep(.xterm-cursor-blink) { animation-duration: var(--blink-period) !important }
</style>
