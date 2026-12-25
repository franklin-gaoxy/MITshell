<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { Terminal } from '@xterm/xterm'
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
const term = new Terminal({
  fontFamily: 'Consolas, "Microsoft YaHei", monospace', fontSize: prefs.preview.fontSize,
  lineHeight: 1.04, scrollback: prefs.preview.scrollback, cursorBlink: true, cursorStyle: 'block', cursorInactiveStyle: 'outline',
  wordSeparator: prefs.preview.wordSeparator, theme: { ...themes[prefs.preview.theme] },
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
watch(() => prefs.preview.fontSize, size => { term.options.fontSize = size; refit() })
watch(() => prefs.preview.theme, theme => { term.options.theme = { ...themes[theme] } })
watch(() => prefs.preview.wordSeparator, value => { term.options.wordSeparator = value })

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
    if (!prefs.preview.copyOnSelect) return
    const text = term.getSelection()
    if (text) void navigator.clipboard?.writeText(text).catch(err => emit('error', err))
  })
  term.writeln('MITshell  ·  ' + ws.name(id) + '  ·  本地回显')
  term.writeln('未连接服务器，输入不会执行。\r\n')
  term.write('[local://' + id + ']$ ')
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
    @paste.capture.stop.prevent="emit('send', id, { source: 'paste', text: $event.clipboardData?.getData('text/plain') ?? '' })"
    @contextmenu.prevent="emit('context', $event, id)">
    <div ref="mount" class="term"></div>
    <div v-if="!ws.fullscreen && prefs.preview.scrollback" class="scroll-buttons" @mousedown.prevent>
      <button tabindex="-1" aria-label="向上滚动一行" @click="scrollLine(-1)"><Icon name="expand" /></button>
      <button tabindex="-1" aria-label="向下滚动一行" @click="scrollLine(1)"><Icon name="expand" /></button>
    </div>
  </article>
</template>
