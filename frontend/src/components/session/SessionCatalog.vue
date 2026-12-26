<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
import { columns, listRows, localTime, type Row } from '../../core/catalog'
import type { Profile } from '../../core/ssh'
import DialogFrame from '../common/DialogFrame.vue'
import Icon from '../common/Icon.vue'
import logo from '../../../../logo.svg'

const props = defineProps<{ profiles: Profile[]; startup: boolean; busy: boolean; error: string; readonly: boolean }>()
const emit = defineEmits<{
  cancel: []; create: [folder: string]; edit: [index: number]; copy: [index: number]; remove: [index: number]
  login: [profile: Profile]; startup: [value: boolean]
}>()
function changeStartup(e: Event) {
  const checkbox = e.target as HTMLInputElement
  emit('startup', checkbox.checked)
  checkbox.checked = props.startup
}
const folder = ref('')
const query = ref('')
const selected = ref('')
const sort = ref(0)
const reverse = ref(false)
const list = ref<HTMLElement>()
const rows = computed(() => listRows(props.profiles, folder.value, query.value, sort.value, reverse.value))
const choice = computed(() => rows.value.find(row => row.key === selected.value))
const path = computed(() => '所有会话' + (folder.value ? '\\' + folder.value : ''))
watch(query, () => { selected.value = '' }, { flush: 'sync' })

function reveal() {
  void nextTick(() => list.value?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' }))
}
function navigate(to: string, key = '') {
  folder.value = to
  query.value = ''
  selected.value = key
  if (list.value) list.value.scrollTop = 0
  reveal()
}
function saved(index: number) {
  navigate(props.profiles[index]?.group ?? '', 'p' + index)
}
function removed() {
  if (folder.value && !props.profiles.some(p => p.group === folder.value)) navigate('')
  selected.value = ''
}
defineExpose({ saved, removed })

function order(i: number) {
  reverse.value = i === sort.value && !reverse.value
  sort.value = i
  reveal()
}
function open(row?: Row) {
  if (!row || props.busy) return
  if (row.profile) emit('login', row.profile)
  else navigate(row.name)
}
function step(e: KeyboardEvent) {
  if (e.isComposing || e.keyCode === 229 || props.busy) return
  const current = rows.value.findIndex(r => r.key === selected.value)
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
    const index = current < 0 ? 0 : current + (e.key === 'ArrowDown' ? 1 : -1)
    selected.value = rows.value[index]?.key ?? selected.value
    reveal()
  } else if (e.key === 'Enter' && !e.repeat) open(choice.value ?? rows.value[0])
  else if (e.key === 'Delete' && e.target === list.value && choice.value?.profile && !props.readonly)
    emit('remove', choice.value.index)
  else if (e.key === 'Backspace' && e.target === list.value && folder.value) navigate('', 'g' + folder.value)
  else return
  e.preventDefault()
}
</script>

<template>
  <DialogFrame title="会话" class="ssh-catalog" @cancel="emit('cancel')">
    <div class="catalog-content" :inert="busy">
      <div class="catalog-tools">
        <button title="新建会话" @click="emit('create', folder)"><Icon name="new-tab" />新建</button>
        <i class="separator" />
        <button title="复制会话" aria-label="复制会话" :disabled="!choice?.profile" @click="emit('copy', choice!.index)"><Icon name="copy" /></button>
        <button title="删除会话" aria-label="删除会话" :disabled="readonly || !choice?.profile" @click="emit('remove', choice!.index)"><Icon name="trash" /></button>
        <i class="separator" />
        <button title="会话属性" :disabled="!choice?.profile" @click="emit('edit', choice!.index)"><Icon name="properties" />属性</button>
        <i class="separator" />
        <button title="返回所有会话" aria-label="返回所有会话" :disabled="!folder && !query" @click="navigate('')"><Icon name="folders" /></button>
        <label>
          <input v-model="query" type="search" autofocus aria-label="搜索会话" placeholder="搜索名称、主机、用户名或说明" @keydown="step">
          <Icon name="search" />
        </label>
      </div>
      <div class="catalog-path">
        <span :title="path">{{ path }}</span>
        <button title="上一级" aria-label="上一级" :disabled="!folder" @click="navigate('', 'g' + folder)"><Icon name="up" /></button>
      </div>
      <div ref="list" class="catalog-grid" tabindex="0" aria-label="会话列表" @keydown="step">
        <table>
          <colgroup><col v-for="(w, col) in [22, 15, 11, 7, 7, 16, 22]" :key="col" :style="{ width: w + '%' }"></colgroup>
          <thead><tr><th v-for="(name,i) in columns" :key="name" :aria-sort="sort === i ? reverse ? 'descending' : 'ascending' : 'none'">
            <button @keydown.stop @click="order(i)">{{ name }}<i v-if="sort === i" :class="{ reverse }" /></button>
          </th></tr></thead>
          <tbody>
            <tr v-if="folder && !query" @click="selected = ''" @dblclick="navigate('', 'g' + folder)">
              <td><i class="folder-icon" />..</td><td v-for="n in 6" :key="n" />
            </tr>
            <tr v-for="row in rows" :key="row.key" :aria-selected="selected === row.key"
              @click="selected = row.key; list?.focus({ preventScroll: true })" @dblclick="open(row)">
              <td :title="row.profile?.group ? row.profile.group + '\\' + row.name : row.name">
                <img v-if="row.profile" :src="logo" alt=""><i v-else class="folder-icon" />{{ row.name }}
              </td>
              <td :title="row.profile?.host">{{ row.profile?.host }}</td>
              <td :title="row.profile?.user">{{ row.profile?.user }}</td>
              <td>{{ row.profile ? 'SSH' : '' }}</td><td>{{ row.profile?.port }}</td>
              <td :title="row.profile?.description">{{ row.profile?.description }}</td>
              <td>{{ localTime(row.profile?.modifiedAt) }}</td>
            </tr>
            <tr class="filler" aria-hidden="true" @click="selected = ''"><td v-for="n in 7" :key="n" /></tr>
          </tbody>
        </table>
        <p v-if="!rows.length">{{ query ? '没有匹配的会话' : '暂无已保存的会话，点击“新建”添加。' }}</p>
      </div>
    </div>
    <div v-if="error || readonly" class="catalog-error warn" role="alert">{{ error || '设置只读，可临时连接。' }}</div>
    <footer>
      <label><input type="checkbox" aria-keyshortcuts="Alt+S" :checked="startup" :disabled="readonly || busy"
        @change="changeStartup">启动时显示此对话框(S)</label>
      <span class="spacer" />
      <button aria-keyshortcuts="Alt+C" :disabled="busy || !choice" @click="open(choice)">{{ choice && !choice.profile ? '打开' : '连接(C)' }}</button>
      <button :disabled="busy" @click="emit('cancel')">关闭</button>
    </footer>
  </DialogFrame>
</template>
