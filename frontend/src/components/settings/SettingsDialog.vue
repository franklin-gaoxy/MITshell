<script setup lang="ts">
import { computed, ref } from 'vue'
import { actionTable, actions, type Action } from '../../core/actions'
import { chordConflicts, defaultChord, formatChord, parseChord } from '../../core/keys'
import { defaults, rightClickModes, settingsError, usePreferences } from '../../core/settings'
import DialogFrame from '../common/DialogFrame.vue'

const emit = defineEmits<{ save: [] }>()
const prefs = usePreferences()
const pages = ['终端', '键盘和鼠标', '快捷键']
const page = ref(0)
const recording = ref<Action | null>(null)
const keyError = ref('')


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
  if (['Control', 'Shift', 'Alt', 'Meta'].includes(e.key)) return
  const action = recording.value
  recording.value = null
  keyError.value = ''
  if (e.key === 'Escape' || e.isComposing || e.altKey || e.metaKey) return // Esc 取消录制，不改动键位
  const chord = parseChord([e.ctrlKey && 'ctrl', e.shiftKey && 'shift', e.key].filter(Boolean).join('+'))
  if (!chord) { keyError.value = '仅支持 Ctrl、Shift 加单个字符或 F1～F12'; return }
  setKey(action, formatChord(chord))
}


</script>

<template>
  <DialogFrame title="设置" class="settings" @cancel="prefs.cancel()" @keydown.capture="recordKey">
    <div class="settings-body">
      <nav aria-label="类别">
        <button v-for="(name, i) in pages" :key="name" :aria-pressed="page === i"
          @click="page = i; recording = null; keyError = ''">{{ name }}</button>
      </nav>
      <div class="settings-page">
        <template v-if="page === 0">
          <fieldset>
            <legend>终端显示</legend>
            <label class="row">
              <span class="label">字号</span>
              <input autofocus type="number" min="8" max="48" step="1" :value="sizeValue" @input="setSize">
              <small>8 ～ 48 像素，即时预览</small>
            </label>
            <div class="row">
              <span class="label">配色方案</span>
              <label><input type="radio" name="theme" :checked="prefs.preview.theme === 'night'" @change="setTheme('night')">夜间</label>
              <label><input type="radio" name="theme" :checked="prefs.preview.theme === 'paper'" @change="setTheme('paper')">纸面</label>
            </div>
          </fieldset>
          <fieldset>
            <legend>撰写窗格</legend>
            <label class="row"><input type="checkbox" :checked="prefs.preview.clearAfterSend" @change="setClear">
              发送成功后清空未改动的草稿</label>
          </fieldset>
        </template>
        <template v-else-if="page === 1">
          <fieldset>
            <legend>复制与粘贴</legend>
            <label class="row"><input type="checkbox" :checked="prefs.preview.copyOnSelect" @change="setCopyOnSelect">
              选中终端文字后自动复制</label>
            <label class="row">
              <span class="label">右键按钮</span>
              <select :value="prefs.preview.rightClick" @change="setRightClick">
                <option v-for="(name, mode) in rightClickModes" :key="mode" :value="mode">{{ name }}</option>
              </select>
            </label>
            <small>选择粘贴时，Shift + 右键打开菜单。</small>
          </fieldset>
          <fieldset>
            <legend>双击选词</legend>
            <label class="row">
              分隔符<input type="text" spellcheck="false" :value="prefs.preview.wordSeparator" @input="setSeparator">
              <button @click.prevent="resetSeparator">重置</button>
            </label>
          </fieldset>
        </template>
        <fieldset v-else>
          <legend>快捷键</legend>

          <div v-for="def in actionTable.filter(d => d.bindings.length)" :key="def.id" class="row keys">
            <span class="label">{{ def.label }}</span>
            <button type="button" class="key" :class="{recording: recording === def.id}"
              @click="recording = def.id; keyError = ''">{{ recording === def.id ? '请按下组合键…' : keyLabel(def.id) }}</button>
            <button type="button" @click="setKey(def.id, '')">清除</button>
            <button type="button" @click="resetKey(def.id)">默认</button>
          </div>
          <small>点击键位后按下组合键，Esc 取消录制。同一作用域内相同键位会提示冲突。</small>
        </fieldset>
      </div>
    </div>
    <div class="warn" role="alert">{{ error || keyError || readOnlyNote || prefs.notice }}</div>
    <footer>
      <button @click="prefs.reset(); recording = null; keyError = ''">全部恢复默认</button>
      <span class="spacer"></span>
      <button class="primary" :disabled="!!error || prefs.readOnly" @click="emit('save')">确定</button>
      <button @click="prefs.cancel()">取消</button>
    </footer>
  </DialogFrame>
</template>
