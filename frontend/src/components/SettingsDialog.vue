<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref } from 'vue'
import { actionTable, actions, type Action } from '../core/actions'
import { chordConflicts, defaultChord, formatChord, parseChord } from '../core/keys'
import { defaults, rightClickModes, settingsError, usePreferences } from '../core/settings'

const emit = defineEmits<{ save: [] }>()
const prefs = usePreferences()
const root = ref<HTMLElement>()
const sizeInput = ref<HTMLInputElement>()
const recording = ref<Action | null>(null)
const keyError = ref('')
let restoreTo: HTMLElement | null = null

const error = computed(() => prefs.draft === null ? '' : settingsError(prefs.draft))
const sizeValue = computed(() => typeof prefs.draft?.fontSize === 'number' ? prefs.draft.fontSize : defaults.fontSize)
const readOnlyNote = computed(() => prefs.readOnly ? '设置来自更新版本的程序，仅读取，保存已禁用。' : '')
const keysOf = computed<Record<string, string>>(() => (prefs.draft?.keyBindings ?? {}) as Record<string, string>)

function setSize(e: Event) {
  if (prefs.draft === null) return
  const v = (e.target as HTMLInputElement).valueAsNumber
  if (Number.isNaN(v)) delete prefs.draft.fontSize
  else prefs.draft.fontSize = v
}
function setTheme(theme: 'night' | 'paper') {
  if (prefs.draft !== null) prefs.draft.theme = theme
}
function setClear(e: Event) {
  if (prefs.draft !== null) prefs.draft.clearAfterSend = (e.target as HTMLInputElement).checked
}
function setCopyOnSelect(e: Event) {
  if (prefs.draft !== null) prefs.draft.copyOnSelect = (e.target as HTMLInputElement).checked
}
function setRightClick(e: Event) {
  if (prefs.draft !== null) prefs.draft.rightClick = (e.target as HTMLSelectElement).value
}
function setSeparator(e: Event) {
  if (prefs.draft !== null) prefs.draft.wordSeparator = (e.target as HTMLInputElement).value
}
function resetSeparator() {
  if (prefs.draft !== null) prefs.draft.wordSeparator = defaults.wordSeparator
}

// ---- 快捷键：录制、清除、恢复默认；键位层整体替换，避免与已保存对象共享引用 ----
function keyLabel(action: Action): string {
  const raw = keysOf.value[action]
  if (raw === undefined) return actions[action].hint
  const chord = raw ? parseChord(raw) : null
  return chord ? formatChord(chord) : '未绑定'
}
function setKey(action: Action, chord: string) {
  if (prefs.draft === null) return
  keyError.value = ''
  if (chord === defaultChord(action)) { resetKey(action); return }
  if (chord) {
    const hit = chordConflicts(parseChord(chord)!, action, keysOf.value)
    if (hit.length) { keyError.value = `「${actions[action].label}」与「${hit[0]}」键位冲突`; return }
  }
  prefs.draft.keyBindings = { ...keysOf.value, [action]: chord }
}
function resetKey(action: Action) {
  if (prefs.draft === null) return
  const next = { ...keysOf.value }
  delete next[action]
  prefs.draft.keyBindings = next
}
function recordKey(e: KeyboardEvent) {
  if (recording.value === null) return
  e.preventDefault()
  e.stopPropagation()
  const action = recording.value
  recording.value = null
  keyError.value = ''
  if (e.key === 'Escape' || e.isComposing) return // Esc 取消录制，不改动键位
  const chord = parseChord([e.ctrlKey && 'ctrl', e.shiftKey && 'shift', e.key].filter(Boolean).join('+'))
  if (!chord) { keyError.value = '仅支持 Ctrl、Shift 加单个字符或 F1～F12'; return }
  setKey(action, formatChord(chord))
}

// ---- 焦点：Tab 在窗口内循环，关闭后回到打开前的元素 ----
function trapTab(e: KeyboardEvent) {
  if (e.key !== 'Tab' || !root.value) return
  const items = [...root.value.querySelectorAll<HTMLElement>('button, input, select')]
    .filter(el => !(el as HTMLButtonElement).disabled)
  if (!items.length) return
  e.preventDefault()
  const i = items.indexOf(document.activeElement as HTMLElement)
  items[(i + (e.shiftKey ? -1 : 1) + items.length) % items.length].focus()
}
onMounted(() => {
  restoreTo = document.activeElement as HTMLElement | null
  void nextTick(() => sizeInput.value?.focus())
})
onBeforeUnmount(() => { if (restoreTo?.isConnected) restoreTo.focus() })
</script>

<template>
  <div class="overlay" @keydown.capture="recordKey" @keydown.esc="prefs.cancel()" @keydown="trapTab">
    <div ref="root" class="dialog" role="dialog" aria-modal="true" aria-label="设置">
      <h2>设置</h2>
      <label class="row">
        <span class="label">字号</span>
        <input ref="sizeInput" type="number" min="8" max="48" step="1" :value="sizeValue" @input="setSize">
        <small>整数 8～48，修改即时预览</small>
      </label>
      <div class="row">
        <span class="label">终端配色</span>
        <button type="button" :class="{sel: prefs.preview.theme === 'night'}" @click="setTheme('night')">夜间</button>
        <button type="button" :class="{sel: prefs.preview.theme === 'paper'}" @click="setTheme('paper')">纸面</button>
      </div>
      <label class="row">
        <input type="checkbox" :checked="prefs.preview.clearAfterSend" @change="setClear">
        <span>发送后清空撰写窗格（仅成功且草稿未变时）</span>
      </label>
      <label class="row">
        <input type="checkbox" :checked="prefs.preview.copyOnSelect" @change="setCopyOnSelect">
        <span>选中终端文字后自动复制</span>
      </label>
      <div class="row">
        <span class="label">右键按钮</span>
        <select :value="prefs.preview.rightClick" @change="setRightClick">
          <option v-for="(name, mode) in rightClickModes" :key="mode" :value="mode">{{ name }}</option>
        </select>
        <small>选择粘贴时，Shift+右键打开菜单</small>
      </div>
      <div class="row">
        <span class="label">分隔符</span>
        <input class="sep" type="text" spellcheck="false" :value="prefs.preview.wordSeparator" @input="setSeparator">
        <button type="button" @click="resetSeparator">重置</button>
        <small>双击选词时作为单词边界</small>
      </div>
      <h2>快捷键</h2>
      <div v-for="def in actionTable.filter(d => d.bindings.length)" :key="def.id" class="row keys">
        <span class="label">{{ def.label }}</span>
        <button type="button" class="key" :class="{recording: recording === def.id}"
          @click="recording = def.id; keyError = ''">{{ recording === def.id ? '请按下组合键…' : keyLabel(def.id) }}</button>
        <button type="button" @click="setKey(def.id, '')">清除</button>
        <button type="button" @click="resetKey(def.id)">默认</button>
      </div>
      <small>点击键位后按下组合键，Esc 取消录制。同一作用域内相同键位会提示冲突。</small>
      <p class="warn" role="alert">{{ error || keyError || readOnlyNote }}</p>
      <footer>
        <button type="button" @click="prefs.reset()">恢复默认值</button>
        <span class="spacer"></span>
        <button type="button" @click="prefs.cancel()">取消</button>
        <button type="button" class="save" :disabled="!!error || prefs.readOnly" @click="emit('save')">保存</button>
      </footer>
    </div>
  </div>
</template>
