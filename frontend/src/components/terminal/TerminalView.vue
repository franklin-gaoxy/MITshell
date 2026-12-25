<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { Terminal } from '@xterm/xterm'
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
  lineHeight: 1.14, scrollback: prefs.preview.scrollback, cursorBlink: true,
  wordSeparator: prefs.preview.wordSeparator, theme: { ...themes[prefs.preview.theme] },
})
function refit() {
  const el = mount.value
  if (el && el.clientWidth && el.clientHeight) fit.fit()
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
  <article v-show="ws.visible(id)" class="terminal-pane" :class="{ active: id === ws.active }"
    :data-session="id" :aria-label="ws.name(id)" @pointerdown="ws.focus(id)" @focusin="ws.focus(id)"
    @paste.capture.stop.prevent="emit('send', id, { source: 'paste', text: $event.clipboardData?.getData('text/plain') ?? '' })"
    @contextmenu.prevent="emit('context', $event, id)">
    <div ref="mount" class="term"></div>
  </article>
</template>
