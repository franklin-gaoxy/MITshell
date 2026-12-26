<script setup lang="ts">
import { computed, ref } from 'vue'
import { actionTable, actions, type Action } from '../../core/actions'
import { chordConflicts, defaultChord, formatChord, parseChord } from '../../core/keys'
import { fonts, terminalThemes } from '../../core/display'
import DisplayPreview from '../terminal/DisplayPreview.vue'
import { defaults, rightClickModes, settingsError, usePreferences } from '../../core/settings'
import DialogFrame from '../common/DialogFrame.vue'

const emit = defineEmits<{ save: [] }>()
const prefs = usePreferences()
// 只展示支持用户改键的动作。
const editable = actionTable.filter(def => def.bindings.length)
// 只修改设置副本，不在预览时切换撰写文档。
function toggleShared(e: Event) {
  if (prefs.draft) prefs.draft.sharedDraft = (e.target as HTMLInputElement).checked
}
const pages = ['终端', '键盘和鼠标', '快捷键']
const props = defineProps<{ initialPage: number }>()
const page = ref(props.initialPage)
const recording = ref<Action | null>(null)
const keyError = ref('')


// 保存前校验整个编辑副本。
const error = computed(() => prefs.draft === null ? '' : settingsError(prefs.draft))
// 说明高版本设置不可覆盖。
const readOnlyNote = computed(() => prefs.readOnly ? '设置来自更新版本的程序，仅读取，保存已禁用。' : '')
// 读取草稿中的用户键位覆盖。
const keysOf = computed<Record<string, string>>(() => (prefs.draft?.keyBindings ?? {}) as Record<string, string>)

// 保留无效数值交由校验提示。
const clearedNumber = ref('')
function setNumber(key: 'fontSize' | 'lineHeight', e: Event) {
  if (!prefs.draft) return
  const v = (e.target as HTMLInputElement).valueAsNumber
  clearedNumber.value = Number.isNaN(v) ? key : ''
  if (Number.isNaN(v)) delete prefs.draft[key]
  else prefs.draft[key] = v
}
function setChoice(key: 'fontFamily' | 'theme', e: Event) {
  if (!prefs.draft) return
  const value = (e.target as HTMLSelectElement).value
  if (value) prefs.draft[key] = value
  else delete prefs.draft[key]
}
// 更新发送成功后的清空偏好。
function setClear(e: Event) {
  if (prefs.draft !== null) prefs.draft.clearAfterSend = (e.target as HTMLInputElement).checked
}
// 更新选中自动复制偏好。
function setCopyOnSelect(e: Event) {
  if (prefs.draft !== null) prefs.draft.copyOnSelect = (e.target as HTMLInputElement).checked
}
// 切换右键行为。
function setRightClick(e: Event) {
  if (prefs.draft !== null) prefs.draft.rightClick = (e.target as HTMLSelectElement).value
}
// 在编辑副本中更新分隔符。
function setSeparator(e: Event) {
  if (prefs.draft !== null) prefs.draft.wordSeparator = (e.target as HTMLInputElement).value
}
// 恢复默认分隔符。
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
// 检查冲突后更新快捷键。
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
// 去掉用户覆盖并清除旧提示。
function resetKey(action: Action) {
  if (prefs.draft === null) return
  keyError.value = ''
  const next = { ...keysOf.value }
  delete next[action]
  prefs.draft.keyBindings = next
}
// 截获录制按键，组合态不录入。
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
      <div class="categories">类别(C)
        <nav aria-label="类别">
          <button v-for="(name, i) in pages" :key="name" :aria-pressed="page === i"
            @click="page = i; recording = null; keyError = ''"><span>{{ name }}</span></button>
        </nav>
      </div>
      <div class="settings-page">
        <div class="page-title">{{ pages[page] }}</div>
        <template v-if="page === 0">
          <fieldset>
            <legend>终端显示</legend>
            <label class="row">
              <span class="label">等宽字体</span>
              <select aria-label="等宽字体" :value="prefs.preview.fontFamily" @change="setChoice('fontFamily', $event)">
                <option v-for="name in fonts" :key="name">{{ name }}</option>
              </select>
              <small>需在本机安装</small>
            </label>
            <label class="row">
              <span class="label">字号</span>
              <input autofocus aria-label="字号" type="number" min="8" max="48" step="1"
                :value="clearedNumber === 'fontSize' ? '' : prefs.draft?.fontSize ?? defaults.fontSize" @blur="clearedNumber = ''" @input="setNumber('fontSize', $event)">
              <small>8 ～ 48 像素</small>
            </label>
            <label class="row">
              <span class="label">行间距</span>
              <input aria-label="行间距" type="number" min="1" max="3" step="0.01"
                :value="clearedNumber === 'lineHeight' ? '' : prefs.draft?.lineHeight ?? defaults.lineHeight" @blur="clearedNumber = ''" @input="setNumber('lineHeight', $event)">
              <small>1 ～ 3 倍，默认 1.04</small>
            </label>
            <label class="row">
              <span class="label">配色方案</span>
              <select aria-label="配色方案" :value="prefs.draft?.theme ?? ''" @change="setChoice('theme', $event)">
                <option value="">跟随风格</option>
                <option v-for="(label, id) in terminalThemes" :key="id" :value="id">{{ label }}</option>
              </select>
            </label>
          </fieldset>
          <fieldset class="sample-group">
            <legend>预览</legend>
            <DisplayPreview />
          </fieldset>
          <fieldset>
            <legend>撰写窗格</legend>
            <label class="row"><input type="checkbox" :checked="prefs.preview.clearAfterSend" @change="setClear">
              全文发送全部成功后清空未改动的草稿</label>
            <label class="row"><input type="checkbox" :checked="prefs.draft?.sharedDraft === true"
              @change="toggleShared">本窗口各标签使用共享草稿</label>
            <small>切换模式保留各自的文档与撤销记录，关闭窗口后丢弃。</small>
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

          <div v-for="def in editable" :key="def.id" class="row keys">
            <span class="label">{{ def.label }}</span>
            <button type="button" class="key" :class="{recording: recording === def.id}"
              @click="recording = def.id; keyError = ''">{{ recording === def.id ? '请按下组合键…' : keyLabel(def.id) }}</button>
            <button type="button" @click="setKey(def.id, '')">清除</button>
            <button type="button" @click="resetKey(def.id)">默认</button>
          </div>
          <small>点击键位后按下组合键，Esc 取消录制。同一作用域内相同键位会提示冲突。</small>
        </fieldset>
        <div class="warn" role="alert">{{ error || keyError || readOnlyNote || prefs.notice }}</div>
      </div>
      <footer>
        <button class="primary" :disabled="!!error || prefs.readOnly || !!recording || prefs.saving" @click="emit('save')">确定</button>
        <button @click="prefs.cancel()">取消</button>
        <span class="spacer"></span>
        <button @click="prefs.reset(); recording = null; keyError = ''">全部恢复默认</button>
      </footer>
    </div>
  </DialogFrame>
</template>
