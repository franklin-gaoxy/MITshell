<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { Terminal } from '@xterm/xterm'
import { resolveDisplay } from '../../core/display'
import { useHighlights } from '../../composables/useHighlights'
import FindBar from './FindBar.vue'
import Icon from '../common/Icon.vue'
import { FitAddon } from '@xterm/addon-fit'
import { themes, usePreferences } from '../../core/settings'
import { useWorkspace, type Id } from '../../core/workspace'
import type { Intent } from '../../core/send'

const { id } = defineProps<{ id: Id }>()
const emit = defineEmits<{
  register: [id: Id, term?: Terminal]
  change: [id: Id]
  send: [id: Id, intent: Omit<Intent, 'targets'>]
  context: [event: MouseEvent, id: Id]
  error: [err: unknown]
}>()
const ws = useWorkspace()
const prefs = usePreferences()
const mount = ref<HTMLElement>()
const fit = new FitAddon()
const display = computed(() => resolveDisplay(ws.session(id)?.display, prefs.preview))
const term = new Terminal({
  allowProposedApi: true, fontFamily: display.value.fontFamily, fontSize: display.value.fontSize,
  lineHeight: display.value.lineHeight, minimumContrastRatio: display.value.theme === 'white' ? 4.5 : 1,
  scrollback: prefs.preview.scrollback, cursorBlink: true, cursorStyle: 'block', cursorInactiveStyle: 'outline',
  wordSeparator: prefs.preview.wordSeparator, theme: { ...themes[display.value.theme] },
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
useHighlights(term, () => display.value.keywords)
watch(() => display.value.fontFamily, font => { term.options.fontFamily = font; refit() })
watch(() => display.value.fontSize, size => { term.options.fontSize = size; refit() })
watch(() => display.value.lineHeight, height => { term.options.lineHeight = height; refit() })
watch(() => display.value.theme, theme => {
  term.options.theme = { ...themes[theme] }
  term.options.minimumContrastRatio = theme === 'white' ? 4.5 : 1
})
watch(() => prefs.preview.wordSeparator, value => { term.options.wordSeparator = value })

function paste(event: ClipboardEvent) {
  if ((event.target as HTMLElement).closest('.terminal-find')) return
  event.preventDefault()
  event.stopPropagation()
  emit('send', id, { source: 'paste', text: event.clipboardData?.getData('text/plain') ?? '' })
}
onMounted(() => {
  term.loadAddon(fit)
  term.open(mount.value!)
  observer.observe(mount.value!)
  refit()
  emit('register', id, term)
  term.onData(text => emit('send', id, { source: 'terminal', text }))
  term.onResize(() => emit('change', id))
  term.onSelectionChange(() => {
    emit('change', id)
    if (ws.finding === id || !prefs.preview.copyOnSelect) return
    const text = term.getSelection()
    if (text) void navigator.clipboard?.writeText(text).catch(err => emit('error', err))
  })
})
onBeforeUnmount(() => {
  observer.disconnect()
  emit('register', id)
  term.dispose()
})
</script>

<template>
  <article class="terminal-pane" :class="{ history: prefs.preview.scrollback > 0 }"
    :data-session="id" :aria-label="ws.name(id)" @pointerdown="ws.focus(id)" @focusin="ws.focus(id)"
    @paste.capture="paste" :style="{ '--terminal-bg': themes[display.theme].background, '--terminal-fg': themes[display.theme].foreground }"
    @contextmenu.prevent="emit('context', $event, id)">
    <FindBar v-if="ws.finding === id" :term="term" @close="ws.finding = ''" />
    <div ref="mount" class="term"></div>
    <div v-if="!ws.fullscreen && prefs.preview.scrollback" class="scroll-buttons" @mousedown.prevent>
      <button tabindex="-1" aria-label="向上滚动一行" @click="scrollLine(-1)"><Icon name="expand" /></button>
      <button tabindex="-1" aria-label="向下滚动一行" @click="scrollLine(1)"><Icon name="expand" /></button>
    </div>
  </article>
</template>
