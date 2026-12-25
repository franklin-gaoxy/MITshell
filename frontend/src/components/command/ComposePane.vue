<script setup lang="ts">
import { onMounted, onBeforeUnmount, ref, watch } from 'vue'
import { EditorView, keymap } from '@codemirror/view'
import { EditorState } from '@codemirror/state'
import { defaultKeymap, history, historyKeymap } from '@codemirror/commands'
import { useWorkspace, type Id } from '../../core/workspace'
import Icon from '../common/Icon.vue'

defineProps<{ hint: string }>()
const emit = defineEmits<{ submit: []; close: [] }>()
const ws = useWorkspace()
const mount = ref<HTMLElement>()
const height = ref<number>()
const states = new Map<Id, EditorState>()
let editor: EditorView | undefined
// 监听器绑定对应草稿的所有者，不从异步回调读取当前目标。
function stateFor(id: Id) {
  return states.get(id) ?? EditorState.create({
    doc: ws.drafts[id],
    extensions: [
      history(), keymap.of([...defaultKeymap, ...historyKeymap]), EditorView.lineWrapping,
      EditorView.contentAttributes.of({ 'aria-label': '撰写命令' }),
      EditorView.updateListener.of(update => {
        if (update.docChanged && id in ws.drafts) ws.drafts[id] = update.state.doc.toString()
      }),
    ],
  })
}
watch(() => ws.active, (id, old) => {
  if (!editor) return
  if (old in ws.drafts) states.set(old, editor.state)
  editor.setState(stateFor(id))
}, { flush: 'sync' })
watch(() => ws.sessions.map(s => s.id), ids => {
  for (const id of states.keys()) if (!ids.includes(id)) states.delete(id)
})
onMounted(() => { editor = new EditorView({ state: stateFor(ws.active), parent: mount.value }) })
onBeforeUnmount(() => editor?.destroy())
defineExpose({
  focus: () => editor?.focus(),
  focused: () => !!editor?.hasFocus,
  composing: () => !!editor?.composing,
  clear() {
    if (editor) editor.dispatch({ changes: { from: 0, to: editor.state.doc.length } })
  },
})

let origin = 0
function start(e: PointerEvent) {
  const bar = e.currentTarget as HTMLElement
  bar.setPointerCapture(e.pointerId)
  origin = e.clientY + bar.parentElement!.offsetHeight
}
function resize(e: PointerEvent) {
  if ((e.currentTarget as HTMLElement).hasPointerCapture(e.pointerId))
    height.value = Math.max(48, Math.min(window.innerHeight * 0.4, origin - e.clientY))
}
</script>

<template>
  <section class="compose" aria-label="撰写窗格" :style="{ height: height && height + 'px' }">
    <div class="grip" role="separator" @pointerdown.prevent="start" @pointermove="resize" />
    <div class="compose-title">
      <span>撰写窗格</span>
      <span class="spacer"></span>
      <span class="target" :title="ws.name(ws.active)">发送至　[{{ ws.indexOf(ws.active) + 1 }}] {{ ws.name(ws.active) }}</span>
      <button :title="'发送撰写内容　' + hint" :disabled="!ws.drafts[ws.active]" @mousedown.prevent @click="emit('submit')">
        <Icon name="submit" />发送
      </button>
      <button title="隐藏撰写窗格" @mousedown.prevent @click="emit('close')"><Icon name="close" /></button>
    </div>
    <div class="editor" ref="mount"></div>
  </section>
</template>
