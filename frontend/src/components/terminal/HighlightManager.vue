<script setup lang="ts">
import { computed, ref } from 'vue'
import { usePreferences } from '../../core/settings'
import { blankRule, setsError, textStyle, type HighlightRule, type HighlightSet } from '../../core/highlights'
import Icon from '../common/Icon.vue'
import DialogFrame from '../common/DialogFrame.vue'
import HighlightRuleDialog from './HighlightRuleDialog.vue'

const props = defineProps<{ current?: string; canApply: boolean; error: string }>()
const emit = defineEmits<{ save: [sets: HighlightSet[], group?: string]; cancel: []; silence: [] }>()
const prefs = usePreferences()
// 独立副本允许取消整轮操作，包括改名、删除、调整优先级。
const sets = ref<HighlightSet[]>(JSON.parse(JSON.stringify(prefs.highlightSets)))
const selected = ref(props.current ?? '')
const group = computed(/* 初次打开时定位当前集 */ () => sets.value.find(set => set.id === selected.value) ?? sets.value[0])
const index = ref(0)
const rule = computed(/* 当前表格行 */ () => group.value?.rules[index.value])
const editor = ref<{ rule: HighlightRule; index: number }>()
const naming = ref<{ title: string; name: string }>()
const removing = ref(false)
const skipNext = ref(false)
function askRemove() {
  skipNext.value = false
  if (prefs.prompt('confirmDeleteHighlight')) removing.value = true
  else removeSet()
}
const error = computed(() => setsError(sets.value) || props.error)
const invalidName = computed(() => {
  if (!naming.value) return ''
  const name = naming.value.name.trim()
  if (!name || /[\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]/.test(name)) return '请填写有效的集名称'
  return sets.value.some(s => s.name === name && (naming.value?.title !== '重命名' || s !== group.value)) ? '集名称已存在' : ''
})
// 新建、另存为和改名共用同一名称校验，另存为分配独立 ID。
function nameSet() {
  if (invalidName.value || !naming.value) return
  const { title, name } = naming.value
  if (title === '重命名' && group.value) group.value.name = name.trim()
  else {
    const rules = title === '另存为' ? group.value!.rules.map(/* 克隆规则 */ item => ({ ...item })) : []
    selected.value = Array.from(crypto.getRandomValues(new Uint32Array(4))).join('-')
    sets.value.push({ id: selected.value, name: name.trim(), rules })
    index.value = 0
  }
  naming.value = undefined
}
// 删除后引用旧 ID 的会话自动回退到无，不会因同名集合而误用。
function removeSet() {
  if (skipNext.value) emit('silence')
  sets.value = sets.value.filter(item => item !== group.value)
  index.value = 0
  removing.value = false
}
// 添加或替换编辑行。
function storeRule(value: HighlightRule) {
  if (!group.value || !editor.value) return
  index.value = editor.value.index
  group.value.rules[index.value] = { ...value }
  editor.value = undefined
}
// 规则自上而下优先。删除时选中相邻项。
function move(offset: number) {
  if (!rule.value || !group.value) return
  const list = group.value.rules
  const [item] = list.splice(index.value, 1)
  if (offset) list.splice(index.value + offset, 0, item)
  index.value = Math.max(0, Math.min(index.value + offset, list.length - 1))
}
// 保存时不允许重复提交或关闭窗口。
function cancel() {
  if (!prefs.saving) emit('cancel')
}
</script>

<template>
  <DialogFrame title="突出显示集" class="highlight-manager" @cancel="cancel">
    <div class="library" :inert="prefs.saving">
      <fieldset>
        <legend>集</legend>
        <div class="list-layout">
          <div class="list" role="listbox" aria-label="突出显示集列表">
            <button v-for="item in sets" :key="item.id" role="option" :aria-selected="group === item"
              @click="selected = item.id; index = 0">
              <Icon name="highlights" />{{ item.name }}{{ current === item.id ? '（当前）' : '' }}
            </button>
          </div>
          <div class="buttons">
            <button aria-keyshortcuts="Alt+N" :disabled="sets.length >= 64" @click="naming = { title: '新建', name: '' }">新建(N)</button>
            <button aria-keyshortcuts="Alt+S" :disabled="!group || sets.length >= 64" @click="naming = { title: '另存为', name: group.name + ' 副本' }">另存为(S)</button>
            <button :disabled="!group" @click="naming = { title: '重命名', name: group.name }">重命名</button>
            <button aria-keyshortcuts="Alt+D" :disabled="!group" @click="askRemove">删除(D)</button>
            <button aria-keyshortcuts="Alt+C" :disabled="!group || !canApply || prefs.readOnly" title="保存全部定义并应用到当前目标"
              @click="emit('save', sets, group.id)">设置为当前组(C)</button>
          </div>
        </div>
      </fieldset>
      <fieldset>
        <legend>关键字</legend>
        <div class="list-layout">
          <div class="list">
            <table aria-label="关键字列表">
              <thead><tr><th>关键字</th><th>预览</th><th>说明</th></tr></thead>
              <tbody>
                <tr v-for="(item, i) in group?.rules" :key="i" :aria-selected="i === index" @click="index = i"
                  @dblclick="editor = { rule: item, index: i }">
                  <td :title="item.text"><input type="checkbox" :aria-label="'启用 ' + item.text" v-model="item.enabled" @dblclick.stop>{{ item.text }}</td>
                  <td :style="{ ...textStyle(item), color: item.foreground, background: item.terminalBackground ? 'var(--paper)' : item.background }">Highlight</td>
                  <td :title="item.description">{{ item.description }}</td>
                </tr>
              </tbody>
            </table>
          </div>
          <div class="buttons">
            <button aria-keyshortcuts="Alt+A" :disabled="!group || group.rules.length >= 64" @click="editor = { rule: blankRule(), index: group.rules.length }">添加(A)</button>
            <button aria-keyshortcuts="Alt+L" :disabled="!rule" @click="move(0)">删除(L)</button>
            <button aria-keyshortcuts="Alt+E" :disabled="!rule" @click="editor = { rule: rule!, index }">编辑(E)</button>
            <button aria-keyshortcuts="Alt+U" :disabled="!rule || !index" @click="move(-1)">上移(U)</button>
            <button aria-keyshortcuts="Alt+O" :disabled="!rule || index === group.rules.length - 1" @click="move(1)">下移(O)</button>
          </div>
        </div>
      </fieldset>
      <div v-if="error" class="warn" role="alert">{{ error }}</div>
    </div>
    <footer>
      <small>{{ prefs.readOnly ? '设置只读' : '规则从上到下优先匹配' }}</small>
      <span class="spacer"></span>
      <button class="primary" :disabled="prefs.readOnly || prefs.saving" @click="emit('save', sets)">保存</button>
      <button :disabled="prefs.saving" @click="cancel">取消</button>
    </footer>
  </DialogFrame>
  <HighlightRuleDialog v-if="editor" :initial="editor.rule" @save="storeRule" @cancel="editor = undefined" />
  <DialogFrame v-if="naming" :title="naming.title + '突出显示集'" @cancel="naming = undefined">
    <div class="message"><label>集名称　<input v-model="naming.name" aria-label="集名称" autofocus maxlength="64"
      @keydown.enter.prevent="!$event.isComposing && !$event.repeat && nameSet()"></label>
      <div v-if="naming.name && invalidName" class="warn">{{ invalidName }}</div>
    </div>
    <footer><button class="primary" :disabled="!!invalidName" @click="nameSet">确定</button>
      <button @click="naming = undefined">取消</button></footer>
  </DialogFrame>
  <DialogFrame v-if="removing" title="删除突出显示集" @cancel="removing = false">
    <div class="message">删除“{{ group.name }}”？保存后，引用此集的会话将不再显示这些规则。</div>
    <footer>
      <label class="remember-paste"><input type="checkbox" v-model="skipNext" :disabled="prefs.saving || prefs.readOnly">不再确认删除突出显示集</label>
      <button @click="removeSet">删除</button><button autofocus @click="removing = false">取消</button></footer>
  </DialogFrame>
</template>

<style scoped>
.highlight-manager { width: min(616px, 96vw) }
.library { padding: 10px 12px 0; overflow: auto }
fieldset { min-width: 0; margin: 0 0 10px; border: 1px solid var(--line); padding: 6px 12px 12px }
.list-layout { display: grid; grid-template-columns: minmax(0, 1fr) 124px; gap: 8px }
.list { height: 180px; background: var(--paper); border: 1px solid var(--edge); overflow: auto }
fieldset + fieldset .list { height: 198px }
.list button { display: flex; justify-content: flex-start; width: 100%; min-width: max-content; height: var(--item-h); padding: 0 4px }
.buttons { display: grid; gap: 8px; grid-template-rows: repeat(3, 28px) 1fr 28px; align-items: end }
.buttons button { width: 100%; height: 28px; border-color: var(--edge); background: var(--skin-button, #e1e1e1) }
table { width: 100%; min-width: 310px; border-spacing: 0; table-layout: fixed; text-align: left }
th, td { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; padding: 0 4px; height: var(--item-h) }
th { position: sticky; top: 0; background: var(--paper); font-weight: 400; border-bottom: 1px solid var(--line) }
th:nth-child(2) { width: 25% }
tr:hover { background: var(--hover) }
.list [aria-selected=true] { background: var(--accent); color: var(--on-accent, white) }
footer { border-top: 0 }
</style>
