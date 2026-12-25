<script setup lang="ts">
import { computed, ref } from 'vue'
import { examples, copyGroups, groupError, validCommandChord, modes, move, newCommand, type Group } from '../../core/commands'
import { formatChord, parseChord } from '../../core/keys'
import { usePreferences } from '../../core/settings'
import DialogFrame from '../common/DialogFrame.vue'

const props = defineProps<{ initial: number; error: string }>()
const emit = defineEmits<{ save: [groups: Group[], index: number]; cancel: [] }>()
const prefs = usePreferences()
const groups = ref(prefs.groups.length ? copyGroups(prefs.groups) : examples())
const gi = ref(groups.value[props.initial] ? props.initial : 0)
const ci = ref(0)
const drag = ref(-1)
const recordingError = ref('')
// 选中项仅指向本次编辑副本。
const current = computed(() => groups.value[gi.value])
// 允许保留空分组。
const item = computed(() => current.value.items[ci.value])
// 跨分组检查快捷键与设置层冲突。
const error = computed(() => groupError(groups.value, prefs.effective.keyBindings))
// 切换分组后只操作新组的当前按钮。
function selectGroup(i: number) {
  gi.value = i
  ci.value = 0
  recordingError.value = ''
}
// 新建分组后可以直接改名。
function addGroup() {
  groups.value.push({ name: '分组 ' + (groups.value.length + 1), items: [] })
  selectGroup(groups.value.length - 1)
}
// 删除仅修改副本，整个编辑可取消。
function removeGroup() {
  if (groups.value.length < 2) return
  groups.value.splice(gi.value, 1)
  selectGroup(Math.min(gi.value, groups.value.length - 1))
}
// 调整组的显示顺序。
function shiftGroup(offset: number) {
  move(groups.value, gi.value, gi.value + offset)
  gi.value += offset
}
// 新按钮默认不会向终端发送。
function addItem() {
  ci.value = current.value.items.push(newCommand()) - 1
  recordingError.value = ''
}
// 删除后选择相邻按钮。
function removeItem() {
  current.value.items.splice(ci.value, 1)
  ci.value = Math.max(0, Math.min(ci.value, current.value.items.length - 1))
  recordingError.value = ''
}
// 处理组内拖放和上下移按钮。
function reorder(from: number, to: number) {
  if (from < 0 || from >= current.value.items.length) return
  move(current.value.items, from, to)
  ci.value = to
  drag.value = -1
}
// 将命令移至目标分组。
function transfer(event: Event) {
  const index = Number((event.target as HTMLSelectElement).value)
  if (index === gi.value || !item.value) return
  const [cmd] = current.value.items.splice(ci.value, 1)
  selectGroup(index)
  ci.value = current.value.items.push(cmd) - 1
}
// 录制仅限当前输入框，Tab 和 Esc 保留对话框行为。
function record(e: KeyboardEvent) {
  if (!item.value || ['Tab', 'Escape'].includes(e.key) || e.isComposing || e.keyCode === 229) return
  e.preventDefault()
  if (['Control', 'Shift', 'Alt', 'Meta'].includes(e.key)) return
  recordingError.value = ''
  if (e.key === 'Delete' || e.key === 'Backspace') { item.value.shortcut = ''; return }
  const chord = parseChord([e.ctrlKey && 'Ctrl', e.shiftKey && 'Shift', e.key].filter(Boolean).join('+'))
  if (!validCommandChord(chord) || e.altKey || e.metaKey) {
    recordingError.value = '请按 Ctrl+Shift 加 A～Y或 F1～F12，Delete 清除'
    return
  }
  item.value.shortcut = formatChord(chord)
}
// 用示例替换副本，确认保存前可取消。
function restore() {
  groups.value = examples()
  selectGroup(0)
}
</script>
<template>
  <DialogFrame title="快速命令管理器" class="command-dialog manager" @cancel="!prefs.saving && emit('cancel')">
    <div class="command-body" :inert="prefs.saving">
      <div class="command-row">
        <select aria-label="编辑分组" :value="gi" @change="selectGroup(Number(($event.target as HTMLSelectElement).value))">
          <option v-for="(g, i) in groups" :key="i" :value="i">{{ g.name || '未命名' }}</option>
        </select>
        <input type="text" aria-label="分组名称" v-model="current.name" placeholder="分组名称">
        <button @click="addGroup">新建组</button>
        <button :disabled="groups.length === 1" @click="removeGroup">删除组</button>
        <button :disabled="!gi" @click="shiftGroup(-1)">前移</button>
        <button :disabled="gi === groups.length - 1" @click="shiftGroup(1)">后移</button>
      </div>
      <div class="manager-grid">
        <div class="manager-left">
          <div class="command-list">
            <button v-for="(c, i) in current.items" :key="i" :aria-pressed="ci === i" draggable="true"
              @dragstart="drag = i" @dragend="drag = -1" @dragover.prevent @drop.prevent="reorder(drag, i)"
              @click="ci = i; recordingError = ''">
              <span :style="{ color: c.color }">{{ c.label || '未命名' }}</span><small>{{ c.shortcut }}</small>
            </button>
          </div>
          <div class="command-row">
            <button @click="addItem">新建</button><button :disabled="!item" @click="removeItem">删除</button>
            <button :disabled="ci === 0" @click="reorder(ci, ci - 1)">上移</button>
            <button :disabled="ci >= current.items.length - 1" @click="reorder(ci, ci + 1)">下移</button>
          </div>
        </div>
        <div v-if="item" class="command-edit">
          <div class="command-row">按钮名<input v-model="item.label" aria-label="按钮名" type="text">
            <input type="color" aria-label="文字颜色" v-model="item.color"></div>
          <label class="command-row">所属组<select aria-label="所属组" :value="gi" @change="transfer">
            <option v-for="(g, i) in groups" :key="i" :value="i">{{ g.name }}</option>
          </select></label>
          <label class="command-row">动作<select v-model="item.mode" aria-label="命令动作">
            <option v-for="(name, mode) in modes" :key="mode" :value="mode">{{ name }}</option>
          </select></label>
          <div class="command-row">快捷键<input aria-label="命令快捷键" type="text" readonly :value="item.shortcut"
            placeholder="按 Ctrl+Shift 加 A～Y或 F1～F12" @keydown="record">
            <button @click="item.shortcut = ''; recordingError = ''">清除</button></div>
          <textarea aria-label="命令内容" placeholder="命令内容，可多行" v-model="item.text" spellcheck="false" />
        </div>
        <p v-else>点击“新建”添加命令，或将其他组的命令移入此组。</p>
      </div>
      <small>可拖动命令排序。命令按明文保存到本机设置，请勿填写密码、密钥或令牌。</small>
      <div class="warn" role="alert">{{ recordingError || error || props.error || (prefs.readOnly ? '设置只读' : '') }}</div>
    </div>
    <footer>
      <button :disabled="prefs.saving" @click="restore">恢复示例</button><span class="spacer" />
      <button class="primary" :disabled="!!error || !!recordingError || prefs.saving || prefs.readOnly"
        @click="emit('save', groups, gi)">保存</button>
      <button :disabled="prefs.saving" @click="emit('cancel')">取消</button>
    </footer>
  </DialogFrame>
</template>
