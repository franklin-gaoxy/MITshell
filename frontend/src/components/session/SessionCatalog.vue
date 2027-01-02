<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
import { columns, listRows, localTime, parentFolder, type Row } from '../../core/catalog'
import type { Profile } from '../../core/ssh'
import { useCatalogSelection } from '../../composables/useCatalogSelection'
import CatalogMenu from './CatalogMenu.vue'
import DialogFrame from '../common/DialogFrame.vue'
import Icon from '../common/Icon.vue'
import logo from '../../../../logo.svg'

const props = defineProps<{ profiles: Profile[]; folders: string[]; copied?: string; startup: boolean; busy: boolean; error: string; readonly: boolean }>()
const emit = defineEmits<{
  cancel: []; create: [folder: string]; batch: [folder: string]; edit: [indices: number[]]; duplicate: [index: number]
  remove: [indices: number[]]; mkdir: [parent: string]; rmdir: [path: string]
  copy: [profiles: Profile[]]; paste: [group: string]
  login: [profiles: Profile[]]; startup: [value: boolean]
}>()
function changeStartup(e: Event) {
  const checkbox = e.target as HTMLInputElement
  emit('startup', checkbox.checked)
  checkbox.checked = props.startup
}
const folder = ref('')
const query = ref('')
const popup = ref<{ x: number; y: number }>()
const sort = ref(0)
const reverse = ref(false)
const list = ref<HTMLElement>()
const rows = computed(() => listRows(props.profiles, folder.value, query.value, sort.value, reverse.value, props.folders))
const { current, selected, picked, choice, multiple, reset, selectAll, select } = useCatalogSelection(rows)
const path = computed(() => '所有会话' + (folder.value ? '\\' + folder.value : ''))
watch(query, () => { reset() }, { flush: 'sync' })

// 右键点选区内的行保留整组选区，点空白则清空。
function context(e: MouseEvent, row?: Row) {
  if (props.busy) return
  if (!row || !selected.value.has(row.key)) reset(row ? [row.key] : [])
  list.value?.focus({ preventScroll: true })
  popup.value = { x: e.clientX, y: e.clientY }
}
// 收起菜单后，后续按键仍发给会话列表。
function dismiss() {
  popup.value = undefined
  list.value?.focus({ preventScroll: true })
}
// 局部动作共用同一选中项和禁用条件，不触发终端剪贴板动作。
function act(action: 'open' | 'mkdir' | 'create' | 'batch' | 'copy' | 'paste' | 'duplicate' | 'edit' | 'remove') {
  if (props.busy) return
  const row = choice.value
  // 在搜索结果中跟随该会话所在组，直接选中文件夹时粘贴到该文件夹。
  const target = row ? row.profile?.group ?? row.path! : folder.value
  dismiss()
  if (action === 'open') open(row) // 不使用上次选中的索引
  else if (action === 'mkdir') emit('mkdir', row?.path ?? folder.value)
  else if (action === 'remove' && row?.path && !props.readonly) emit('rmdir', row.path)
  else if (action === 'create') emit('create', target)
  else if (action === 'batch') {
    if (!props.readonly) emit('batch', target)
  } else if (action === 'paste') {
    if (props.copied && !props.readonly) emit('paste', target)
  } else if (row?.profile) {
    const indices = picked.value.map(item => item.index)
    if (action === 'copy') emit('copy', picked.value.map(item => item.profile!))
    else if (action === 'edit') emit('edit', indices)
    else if (action === 'duplicate') emit('duplicate', row.index)
    else if (!props.readonly) emit('remove', indices)
  }
}
// 仅在会话窗口处理 Ctrl+A/C/V，搜索框和其他编辑控件保留原生文本操作。
function shortcut(e: KeyboardEvent) {
  if (e.defaultPrevented || e.isComposing || e.keyCode === 229 || props.busy ||
    (e.target as HTMLElement).closest('input, textarea, select, [contenteditable]')) return
  if (!e.ctrlKey || e.altKey || e.shiftKey || e.metaKey) return
  const key = e.key.toLowerCase()
  if (key !== 'a' && key !== 'c' && key !== 'v') return
  e.preventDefault()
  e.stopPropagation()
  if (e.repeat) return
  if (key === 'a') { dismiss(); selectAll() }
  else act(key === 'c' ? 'copy' : 'paste')
}

function reveal() {
  void nextTick(() => list.value?.querySelector('[data-current="true"]')?.scrollIntoView({ block: 'nearest' }))
}
// 逐级返回并定位刚离开的目录。
function up() {
  navigate(parentFolder(folder.value), ['g' + folder.value])
}
function navigate(to: string, keys: string[] = []) {
  folder.value = to
  query.value = ''
  reset(keys)
  if (list.value) {
    list.value.scrollTop = 0
    list.value.focus({ preventScroll: true })
  }
  reveal()
}
function saved(index: number, indices = [index]) {
  navigate(props.profiles[index]?.group ?? '', indices.map(i => 'p' + i))
}
function removed() {
  reset()
  list.value?.focus({ preventScroll: true })
}
defineExpose({ saved, removed, navigate })

function order(i: number) {
  reverse.value = i === sort.value && !reverse.value
  sort.value = i
  reveal()
}
function open(row?: Row) {
  if (!row || props.busy) return
  if (row.profile) emit('login', selected.value.has(row.key) ? picked.value.map(item => item.profile!) : [row.profile])
  else navigate(row.path!)
}
function step(e: KeyboardEvent) {
  if (e.isComposing || e.keyCode === 229 || props.busy) return
  const position = rows.value.findIndex(r => r.key === current.value)
  if (e.target === list.value && (e.key === 'ContextMenu' || (e.shiftKey && e.key === 'F10'))) {
    e.preventDefault()
    const rect = (list.value?.querySelector('[aria-selected="true"]') ?? list.value)?.getBoundingClientRect()
    if (rect) popup.value = { x: rect.left + 16, y: rect.bottom }
  } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
    const index = position < 0 ? 0 : position + (e.key === 'ArrowDown' ? 1 : -1)
    if (rows.value[index]) select(rows.value[index], e)
    reveal()
  } else if (e.key === 'Enter' && !e.repeat) open(choice.value ?? rows.value[0])
  else if (e.key === 'Delete' && !e.repeat && e.target === list.value && choice.value && !props.readonly)
    act('remove')
  else if (e.key === 'Backspace' && e.target === list.value && folder.value) up()
  else return
  e.preventDefault()
}
</script>

<template>
  <DialogFrame title="会话" class="ssh-catalog" @keydown.capture="shortcut" @cancel="popup ? dismiss() : emit('cancel')">
    <div class="catalog-content" :inert="busy">
      <div class="catalog-tools">
        <button title="新建会话" @click="act('create')"><Icon name="new-tab" />新建</button>
        <button title="按 IP 范围批量新建会话" :disabled="readonly" @click="act('batch')"><Icon name="batch" />批量新建</button>
        <button title="在当前目录新建文件夹" aria-label="新建文件夹" :disabled="readonly" @click="emit('mkdir', folder)"><Icon name="new-folder" />新建文件夹</button>
        <i class="separator" />
        <button title="复制会话（Ctrl+C）" aria-label="复制会话" aria-keyshortcuts="Control+C"
          :disabled="!choice?.profile" @click="act('copy')"><Icon name="copy" /></button>
        <button title="粘贴会话（Ctrl+V）" aria-label="粘贴会话" aria-keyshortcuts="Control+V"
          :disabled="readonly || !copied" @click="act('paste')"><Icon name="paste" /></button>
        <button :title="choice?.path ? '删除空文件夹' : '删除会话'" :aria-label="choice?.path ? '删除空文件夹' : '删除会话'" :disabled="readonly || !choice" @click="act('remove')"><Icon name="trash" /></button>
        <i class="separator" />
        <button title="会话属性" :disabled="!choice?.profile || (multiple && readonly)" @click="act('edit')"><Icon name="properties" />属性</button>
        <i class="separator" />
        <button title="返回所有会话" aria-label="返回所有会话" :disabled="!folder && !query" @click="navigate('')"><Icon name="folders" /></button>
        <label>
          <input v-model="query" type="search" aria-label="搜索会话" placeholder="搜索名称、主机、用户名或说明" @keydown="step">
          <Icon name="search" />
        </label>
      </div>
      <div class="catalog-path">
        <span :title="path">{{ path }}</span>
        <small v-if="multiple" role="status">已选 {{ picked.length }} 个会话</small>
        <small v-if="copied" role="status" :title="copied" class="copied">已复制：{{ copied }}</small>
        <button title="上一级" aria-label="上一级" :disabled="!folder" @click="up()"><Icon name="up" /></button>
      </div>
      <div ref="list" class="catalog-grid" tabindex="0" autofocus aria-label="会话列表" @keydown="step" @contextmenu.prevent="context($event)">
        <table role="grid" aria-multiselectable="true">
          <colgroup><col v-for="(w, col) in [23, 15, 11.25, 7.5, 7.5, 15, 20.75]" :key="col" :style="{ width: w + '%' }"></colgroup>
          <thead><tr><th v-for="(name,i) in columns" :key="name" :aria-sort="sort === i ? reverse ? 'descending' : 'ascending' : 'none'">
            <button @keydown.stop @click="order(i)">{{ name }}<i v-if="sort === i" :class="{ reverse }" /></button>
          </th></tr></thead>
          <tbody>
            <tr v-if="folder && !query" @click="reset()" @dblclick="up()">
              <td><i class="folder-icon" />..</td><td v-for="n in 6" :key="n" />
            </tr>
            <tr v-for="row in rows" :key="row.key" :aria-selected="selected.has(row.key)" :data-current="current === row.key"
              @contextmenu.stop.prevent="context($event, row)"
              @click="select(row, $event); list?.focus({ preventScroll: true })" @dblclick="!$event.ctrlKey && !$event.shiftKey && open(row)">
              <td :title="row.profile?.group ? row.profile.group + '\\' + row.name : row.name">
                <img v-if="row.profile" :src="logo" alt=""><i v-else class="folder-icon" />{{ row.name }}
              </td>
              <td :title="row.profile?.host">{{ row.profile?.host }}</td>
              <td :title="row.profile?.user">{{ row.profile?.user }}</td>
              <td>{{ row.profile ? 'SSH' : '' }}</td><td>{{ row.profile?.port }}</td>
              <td :title="row.profile?.description">{{ row.profile?.description }}</td>
              <td>{{ localTime(row.profile?.modifiedAt) }}</td>
            </tr>
            <tr class="filler" aria-hidden="true" @click="reset()"><td v-for="n in 7" :key="n" /></tr>
          </tbody>
        </table>
        <p v-if="!rows.length">{{ query ? '没有匹配的会话' : '暂无已保存的会话，点击“新建”添加。' }}</p>
      </div>
    </div>
    <CatalogMenu v-if="popup && !busy" :x="popup.x" :y="popup.y" @close="dismiss">
      <button v-if="choice" role="menuitem" @click="act('open')">
        <i><Icon :name="choice.profile ? 'reconnect' : 'ssh'" /></i>{{ multiple ? '批量连接' : choice.profile ? '连接' : '打开' }}<span>Enter</span>
      </button>
      <button role="menuitem" @click="act('create')"><i><Icon name="new-tab" /></i>新建会话…</button>
      <button role="menuitem" :disabled="readonly" @click="act('batch')"><i><Icon name="batch" /></i>批量新建…</button>
      <button role="menuitem" :disabled="readonly" @click="act('mkdir')"><i><Icon name="new-folder" /></i>{{ choice?.path ? '新建子文件夹…' : '新建文件夹…' }}</button>
      <button v-if="choice?.path" role="menuitem" :disabled="readonly" @click="act('remove')"><i><Icon name="trash" /></i>删除文件夹</button>
      <hr>
      <button v-if="choice?.profile" role="menuitem" @click="act('copy')"><i><Icon name="copy" /></i>{{ multiple ? '批量复制' : '复制' }}<span>Ctrl+C</span></button>
      <button role="menuitem" :disabled="readonly || !copied" @click="act('paste')"><i><Icon name="paste" /></i>粘贴<span>Ctrl+V</span></button>
      <template v-if="choice?.profile">
        <button v-if="!multiple" role="menuitem" @click="act('duplicate')"><i></i>复制为…</button>
        <button role="menuitem" :disabled="readonly" @click="act('remove')"><i><Icon name="trash" /></i>{{ multiple ? '批量删除' : '删除' }}<span>Delete</span></button>
        <hr>
        <button role="menuitem" :disabled="multiple && readonly" @click="act('edit')"><i><Icon name="properties" /></i>{{ multiple ? '批量修改属性…' : '属性…' }}</button>
      </template>
    </CatalogMenu>
    <div v-if="error || readonly" class="catalog-error warn" role="alert">{{ error || '设置只读，可临时连接。' }}</div>
    <footer>
      <label><input type="checkbox" aria-keyshortcuts="Alt+S" :checked="startup" :disabled="readonly || busy"
        @change="changeStartup">启动时显示此对话框(S)</label>
      <span class="spacer" />
      <button aria-keyshortcuts="Alt+C" :disabled="busy || !choice" @click="open(choice)">{{ multiple ? '批量连接(C)' : choice && !choice.profile ? '打开' : '连接(C)' }}</button>
      <button :disabled="busy" @click="emit('cancel')">关闭</button>
    </footer>
  </DialogFrame>
</template>

<style scoped>
.catalog-grid { user-select: none }
.catalog-grid tbody tr[aria-selected=true]:hover { background: var(--selected) }
.catalog-tools { flex-wrap: wrap }
.catalog-tools label { min-width: 100px }
.catalog-path small { margin-inline: 5px }
.copied { max-width: 42%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap }
</style>
