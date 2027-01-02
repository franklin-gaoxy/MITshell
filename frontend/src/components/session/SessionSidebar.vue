<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
import { sessionTree, treeRows, validFolder, type SessionNode } from '../../core/catalog'
import { profilesError, type Profile } from '../../core/ssh'
import { usePreferences } from '../../core/settings'
import Icon from '../common/Icon.vue'
import logo from '../../../../logo.svg'

const emit = defineEmits<{ close: []; manage: []; connect: [profile: Profile]; edit: [profile: Profile] }>()
const prefs = usePreferences()
const sidebar = ref<HTMLElement>()
const tree = ref<HTMLElement>()
const query = ref('')
const selected = ref('g')
const collapsed = ref(new Set<string>())
const filtered = ref(new Set<string>())
const folding = computed(() => query.value.trim() ? filtered.value : collapsed.value)
const error = computed(() => profilesError(prefs.saved.profiles ?? []))
const root = computed(() => sessionTree(error.value ? [] : (prefs.saved.profiles ?? []) as Profile[],
  Array.isArray(prefs.saved.sessionFolders) ? prefs.saved.sessionFolders.filter(validFolder) : []))
const rows = computed(() => treeRows(root.value, query.value, folding.value))
const index = computed(() => Math.max(0, rows.value.findIndex(row => row.node.key === selected.value)))
const current = computed(() => rows.value[index.value].node)
const details = computed(() => {
  const { name, profile: p, children } = current.value
  return [
    ['名称', name], ['类型', p ? '会话' : '文件夹'], ['子项目', p ? '' : String(children.length)],
    ['主机', p?.host], ['用户名', p?.user], ['协议', p ? 'SSH' : ''], ['端口', p?.port], ['说明', p?.description],
  ]
})
watch(query, () => {
  filtered.value.clear()
  if (tree.value) tree.value.scrollTop = 0
})

function select(node: SessionNode) {
  selected.value = node.key
  tree.value?.focus({ preventScroll: true })
  void nextTick(() => tree.value?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' }))
}
function open(node: SessionNode) {
  select(node)
  if (node.profile) return emit('connect', node.profile)
  if (node.children.length && !folding.value.delete(node.key)) folding.value.add(node.key)
}
function navigate(e: KeyboardEvent) {
  if (e.defaultPrevented || e.isComposing || e.keyCode === 229 || e.ctrlKey || e.altKey || e.metaKey) return
  const i = index.value
  const list = rows.value
  const { node, depth, expanded } = list[i]
  let target = i
  switch (e.key) {
    case 'Home': target = 0; break
    case 'End': target = list.length - 1; break
    case 'ArrowDown': target = Math.min(i + 1, list.length - 1); break
    case 'ArrowUp': target = Math.max(i - 1, 0); break
    case 'ArrowRight':
      if (expanded === false) folding.value.delete(node.key)
      else if (list[i + 1]?.depth > depth) target++
      break
    case 'ArrowLeft':
      if (expanded) folding.value.add(node.key)
      else while (target && list[target].depth >= depth) target--
      break
    case 'Enter':
      if (!e.repeat) open(node)
      break
    default: return
  }
  e.preventDefault()
  if (target !== i) select(list[target].node)
}

// CSS 也约束可用宽度，缩小主窗口后仍给终端保留空间。
const width = ref(260)
let drag: { id: number; x: number; initial: number } | undefined
function start(e: PointerEvent) {
  if (e.button !== 0 || drag || !sidebar.value) return
  const handle = e.currentTarget as HTMLElement
  handle.setPointerCapture(e.pointerId)
  drag = { id: e.pointerId, x: e.clientX, initial: sidebar.value.offsetWidth }
}
function move(e: PointerEvent) {
  if (drag?.id !== e.pointerId) return
  width.value = Math.round(Math.max(180, Math.min(600, window.innerWidth / 2, drag.initial + e.clientX - drag.x)))
}
function finish(e: PointerEvent) {
  if (e.pointerId === drag?.id) drag = undefined
}
</script>

<template>
  <aside class="session-sidebar" ref="sidebar" aria-label="会话管理器侧边栏" :style="{ width: width + 'px' }">
    <div class="sidebar-title">
      会话管理器<span class="spacer" />
      <button title="打开会话管理器" aria-label="打开会话管理器对话框" @click="emit('manage')"><Icon name="folders" /></button>
      <button title="隐藏会话管理器侧边栏" aria-label="隐藏会话管理器侧边栏" @click="emit('close')"><Icon name="close" /></button>
    </div>
    <label class="sidebar-search">
      <input type="search" aria-label="搜索会话" placeholder="搜索会话" v-model="query"
        @keydown.down.prevent="select(current)">
      <Icon name="search" />
    </label>
    <div class="session-tree" ref="tree" role="tree" tabindex="0" aria-label="会话目录"
      :aria-activedescendant="'session-node-' + index" @keydown="navigate">
      <div v-for="({ node, depth, expanded }, i) in rows" :key="node.key" role="treeitem"
        :id="'session-node-' + i" :aria-level="depth + 1" :aria-selected="index === i" :aria-expanded="expanded"
        :style="{ paddingLeft: (depth * 18 + 4) + 'px' }" :title="node.name"
        @click="select(node)" @dblclick="open(node)">
        <span v-if="expanded !== undefined" class="tree-switch" aria-hidden="true"
          @click.stop="open(node)" @dblclick.stop>{{ expanded ? '−' : '+' }}</span>
        <span v-else class="tree-leaf" />
        <img v-if="node.profile" :src="logo" alt="" draggable="false">
        <i v-else class="folder-icon" />
        <span class="tree-label">{{ node.name }}</span>
      </div>
      <div v-if="error || (query.trim() && rows.length === 1 && rows[0].expanded !== false)" class="tree-note">
        {{ error || '没有匹配的会话或文件夹' }}
      </div>
    </div>
    <div class="sidebar-info">
      <table aria-label="所选会话信息">
        <tbody>
          <tr v-for="([label, value], i) in details" :key="i">
            <th scope="row">{{ label }}</th>
            <td>
              <button v-if="!i && current.profile" title="会话属性" aria-label="会话属性" @click="emit('edit', current.profile)">…</button>
              <span :title="String(value ?? '')">{{ value }}</span>
            </td>
          </tr>
        </tbody>
      </table>
    </div>
    <div role="separator" aria-orientation="vertical" aria-label="调整会话管理器宽度" class="sidebar-grip"
      @pointerdown.prevent="start" @pointermove="move" @pointerup="finish" @pointercancel="finish" @lostpointercapture="finish" />
  </aside>
</template>

<style scoped>
.session-sidebar {
  position: relative; display: flex; flex-direction: column; flex: none; min-height: 0;
  box-sizing: border-box; max-width: 50vw; padding-right: var(--divider);
  background: var(--paper); border-top: 1px solid var(--line);
}
.sidebar-title, .sidebar-search {
  display: flex; align-items: center; padding-inline: var(--gap); flex: none;
  height: var(--button); border-bottom: 1px solid var(--line);
}
.sidebar-title button { width: var(--item-h); height: var(--item-h) }
.sidebar-title button:last-child:hover { color: white; background: var(--danger) }
.sidebar-search { height: var(--tabs-h); gap: var(--gap); padding-right: var(--inset) }
.sidebar-search input { min-width: 0; flex: 1; background: transparent; border: none; outline: none }
.sidebar-search:focus-within { border-color: var(--accent) }
.session-tree { flex: 1; min-height: 0; overflow: auto; outline: none; padding-block: 3px }
.session-tree [role=treeitem] {
  box-sizing: border-box; display: flex; align-items: center; height: var(--item-h);
  white-space: nowrap; min-width: 100%; width: max-content; padding-right: var(--gap);
}
.tree-switch, .tree-leaf { width: 16px; display: grid; place-items: center; margin-right: 2px }
.tree-switch { width: 10px; height: 10px; line-height: 10px; margin-inline: 2px 6px; border: 1px solid var(--edge); cursor: pointer }
.tree-leaf::before { content: ''; width: 10px; border-top: 1px dotted var(--edge) }
.session-tree img { width: var(--icon); height: var(--icon); margin-right: var(--gap) }
.tree-label { padding: 1px 3px }
[role=treeitem]:hover .tree-label { background: var(--hover) }
[role=treeitem][aria-selected=true] .tree-label { background: var(--selected) }
.session-tree:focus-visible [aria-selected=true] .tree-label { outline: 1px dotted var(--accent) }
.tree-note { padding: var(--inset); color: var(--muted) }
.sidebar-info { max-height: 42%; overflow: auto; border-top: 2px solid var(--line); flex: none }
.sidebar-info table { table-layout: fixed; border-collapse: collapse; width: 100%; text-align: left }
.sidebar-info :is(th, td) { padding: 0 var(--gap); height: 19px; border-bottom: 1px solid var(--line) }
.sidebar-info th { font-weight: normal; width: 37%; border-right: 1px solid var(--line) }
.sidebar-info td { user-select: text }
.sidebar-info span { display: block; white-space: nowrap; overflow: hidden; text-overflow: ellipsis }
.sidebar-info tr:last-child span { white-space: pre-wrap; overflow-wrap: anywhere }
.sidebar-info button { float: right; width: var(--item-h); background: var(--face); border-left-color: var(--line) }
.sidebar-grip {
  position: absolute; inset: 0 0 0 auto; width: var(--divider); cursor: col-resize;
  touch-action: none; background: var(--line);
}
.sidebar-grip:is(:hover, :active) { background: var(--accent) }
</style>
