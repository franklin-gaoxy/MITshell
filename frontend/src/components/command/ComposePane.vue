<script setup lang="ts">
import { computed, onMounted, onBeforeUnmount, ref, watch } from 'vue'
import { EditorView, keymap, placeholder } from '@codemirror/view'
import { Compartment, EditorState } from '@codemirror/state'
import { defaultKeymap, history, historyKeymap, insertNewlineAndIndent } from '@codemirror/commands'
import { useWorkspace, type Id } from '../../core/workspace'
import { usePreferences } from '../../core/settings'
import { scopes, isScope, type Scope } from '../../core/prompts'
import type { Action } from '../../core/actions'
import Icon from '../common/Icon.vue'

const props = defineProps<{ hint: string; privateMode: boolean }>()
// 提示属于 CodeMirror 的视图装饰，不进入草稿、撤销记录或发送正文。
const hintSlot = new Compartment()
const shortcutText = computed(/* 未绑定时改为提示点击按钮 */ () =>
  (props.hint === '未绑定' ? '点击左侧按钮发送' : props.hint + ' 发送') + '，Ctrl+Enter 换行')
const emptyHint = computed(/* 按当前键位生成占位文字 */ () => placeholder(shortcutText.value))
const emit = defineEmits<{ run: [action: Action]; height: [value: number]; scope: [scope: Scope]; privacy: [] }>()
const ws = useWorkspace()
const prefs = usePreferences()
let editor: EditorView | undefined
const mount = ref<HTMLElement>()
const height = ref<number>()
const selected = ref(false)
const states = new Map<Id, EditorState>()
const shared = '@window'
function chooseScope(e: Event) {
  const input = e.target as HTMLSelectElement
  if (isScope(input.value)) emit('scope', input.value)
  input.value = prefs.composeScope
  editor?.focus()
}
// 切换范围不会改变当前草稿的所有者。
const owner = computed(() => prefs.sharedDraft ? shared : ws.active)
// 拖动时只预览，松开后才持久化。
const paneHeight = computed(() => height.value ?? prefs.composeHeight)
// 字符、选区和撤销栈均按文档所有者隔离。
function stateFor(id: Id) {
  const cached = states.get(id)
  if (cached) {
    // 重新显示独立草稿时同步在其他会话修改的发送键。
    if (hintSlot.get(cached) === emptyHint.value) return cached
    return cached.update({ effects: hintSlot.reconfigure(emptyHint.value) }).state
  }
  return EditorState.create({
    doc: id === shared ? ws.sharedText : ws.drafts[id],
    extensions: [
      hintSlot.of(emptyHint.value),
      history(), keymap.of([{ key: 'Ctrl-Enter', run: insertNewlineAndIndent }, ...defaultKeymap, ...historyKeymap]), EditorView.lineWrapping,
      EditorView.contentAttributes.of({ 'aria-label': '撰写命令' }),
      // 不将延迟的编辑写回新会话。
      EditorView.updateListener.of(update => {
        selected.value = !update.state.selection.main.empty
        if (!update.docChanged) return
        if (id === shared) ws.sharedText = update.state.doc.toString()
        else if (id in ws.drafts) ws.drafts[id] = update.state.doc.toString()
      }),
    ],
  })
}
// 改键只替换提示，保留正文、选区和撤销栈。
watch(emptyHint, extension => editor?.dispatch({ effects: hintSlot.reconfigure(extension) }))
// 切换文档前保存旧状态。共享模式下切换终端无需重建编辑状态。
watch(owner, (id, old) => {
  if (!editor) return
  if (old === shared || old in ws.drafts) states.set(old, editor.state)
  editor.setState(stateFor(id))
  selected.value = !editor.state.selection.main.empty
}, { flush: 'sync' })
// 关闭会话时释放独立编辑历史。
watch(/* 跟踪存活集合 */ () => ws.sessions.map(/* 提取 ID */ s => s.id), ids => {
  for (const id of states.keys()) if (id !== shared && !ids.includes(id)) states.delete(id)
})
// 只在挂载时创建编辑器。
onMounted(() => { editor = new EditorView({ state: stateFor(owner.value), parent: mount.value }) })
// 窗口销毁时释放。
onBeforeUnmount(() => {
  editor?.destroy()
  editor = undefined
})

// 用不可变文档引用判断是否被编辑过，选区发送始终保留原文。
function snapshot() {
  if (!editor || editor.composing) return
  const { doc, selection } = editor.state
  const key = owner.value
  const { from, to } = selection.main
  return {
    text: doc.toString(), selection: doc.sliceString(from, to),
    // 共享草稿随窗口保留。回执期间切换标签仍可清空原稿，文档或所有者改变则保留。
    clear() {
      if (editor && owner.value === key && editor.state.doc === doc && !editor.composing)
        editor.dispatch({ changes: { from: 0, to: doc.length } })
    },
  }
}
// 填入只编辑当前光标或选区，绝不写入终端。
function insert(text: string) {
  if (!editor) return
  editor.dispatch(editor.state.replaceSelection(text), { scrollIntoView: true })
  editor.focus()
}
defineExpose({
  snapshot, insert, selected,
  // 恢复编辑焦点。
  focus: () => editor?.focus(),
  // 保存全屏前的焦点。
  focused: () => !!editor?.hasFocus,
  // 组合期间不触发业务快捷键。
  composing: () => !!editor?.composing,
})

let origin = 0
// 捕获拖动起点。
function start(e: PointerEvent) {
  if (e.button !== 0) return
  const bar = e.currentTarget as HTMLElement
  bar.setPointerCapture(e.pointerId)
  origin = e.clientY + bar.parentElement!.offsetHeight
}
// 限制撰写高度，保留终端空间。
function resize(e: PointerEvent) {
  if ((e.currentTarget as HTMLElement).hasPointerCapture(e.pointerId))
    height.value = Math.round(Math.max(60, Math.min(4096, window.innerHeight * 0.4, origin - e.clientY)))
}
// 保存成功后由偏好接管高度，失败恢复原值。
function finish() {
  if (height.value !== undefined && height.value !== prefs.composeHeight) emit('height', height.value)
  height.value = undefined
}
</script>

<template>
  <section class="compose" aria-label="撰写窗格" :style="{ height: paneHeight && paneHeight + 'px' }">
    <div class="grip" role="separator" @pointerdown.prevent="start" @pointermove="resize"
      @pointerup="finish" @pointercancel="height = undefined" />
    <div class="compose-title" @mousedown.prevent>
      <span :title="prefs.sharedDraft ? '本窗口共用草稿' : '当前会话独立草稿'">撰写</span>
      <button :disabled="!selected || !ws.canCompose" @click="emit('run', 'send-selection')">发送选区</button>
      <button :disabled="!ws.draftText" @click="emit('run', 'send-to')">发送到…</button>
      <button @click="emit('run', 'history')">历史</button>
      <button :aria-pressed="privateMode" title="本窗口暂停记录命令历史" @click="emit('privacy')">
        {{ privateMode ? '已暂停记录' : '不记历史' }}
      </button>
      <span class="spacer"></span>
      <span v-if="prefs.composeScope !== 'current'" class="target broadcast">发送至　{{ scopes[prefs.composeScope] }}</span>
      <span v-else class="target" :title="ws.address(ws.active)">发送至　{{ ws.name(ws.active) }}　({{ ws.address(ws.active) }})</span>
      <button title="隐藏撰写窗格" @click="emit('run', 'compose-pane')"><Icon name="close" /></button>
    </div>
    <div class="compose-body">
      <div class="compose-tools" :class="{ broadcast: prefs.composeScope !== 'current' }">
        <button :title="'发送全文　' + shortcutText" aria-label="发送全文" :disabled="!ws.draftText || !ws.canCompose"
          @mousedown.prevent @click="emit('run', 'submit')"><Icon name="send-command" /></button>
        <label class="scope-picker" :title="'发送范围 · ' + scopes[prefs.composeScope]">
          <Icon :name="prefs.composeScope === 'current' ? 'submit' : prefs.composeScope === 'window' ? 'batch' : 'windows'" />
          <select aria-label="撰写发送范围" :value="prefs.composeScope" :disabled="prefs.saving || prefs.readOnly"
            @change="chooseScope">
            <option v-for="(label, id) in scopes" :key="id" :value="id">{{ label }}</option>
          </select>
        </label>
      </div>
      <div class="editor" ref="mount"></div>
    </div>
  </section>
</template>
