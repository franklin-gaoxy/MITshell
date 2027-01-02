<script setup lang="ts">
import { nextTick, ref, watch } from 'vue'
import Icon from '../common/Icon.vue'
import type { FilePort, LocalPlace } from './files'

const props = defineProps<{ current: string; disabled: boolean; port: FilePort }>()
const path = defineModel<string>({ required: true })
const emit = defineEmits<{ go: [path: string]; computer: [places: LocalPlace[]] }>()
const field = ref<HTMLInputElement>()
const list = ref<HTMLElement>()
const expanded = ref(false)
const places = ref<LocalPlace[]>([])
const active = ref(-1)
const status = ref('')
let request = 0

function close() {
  expanded.value = false
  request++
}
watch(() => props.disabled, close)

function highlight(index: number) {
  active.value = index
  void nextTick(() => list.value?.children[index]?.scrollIntoView({ block: 'nearest' }))
}

// 每次展开重新获取盘符。收起后忽略旧请求，避免覆盖下一次展开的列表。
async function toggle() {
  if (expanded.value) return close()
  field.value?.focus()
  const key = ++request
  expanded.value = true
  places.value = []
  active.value = -1
  status.value = '正在读取本地位置…'
  try {
    const items = await props.port.ListLocalPlaces()
    if (key !== request) return
    places.value = items
    status.value = items.length ? '' : '没有可用的本地位置'
    const current = props.current.toLowerCase()
    const index = items.findIndex(p => (p.path || p.name).toLowerCase() === current)
    if (items.length) highlight(Math.max(0, index))
  } catch (e) {
    if (key === request) status.value = String(e)
  }
}

function choose(place: LocalPlace) {
  close()
  if (place.kind === 'computer') emit('computer', places.value)
  else emit('go', place.path)
}

function keydown(event: KeyboardEvent) {
  if (event.isComposing || event.keyCode === 229) return
  const key = event.key
  const last = places.value.length - 1
  if (key === 'Escape') {
    if (expanded.value) close()
    else path.value = props.current
  } else if (key === 'Enter') {
    // 输入后立即按 Enter 时，父组件可能还未回传最新的 v-model。
    if (!expanded.value) emit('go', (event.currentTarget as HTMLInputElement).value)
    else if (active.value >= 0) choose(places.value[active.value])
  } else if (!expanded.value && (key === 'ArrowDown' || key === 'F4')) {
    void toggle()
  } else if (expanded.value && (key === 'F4' || (key === 'ArrowUp' && event.altKey))) {
    close()
  } else if (expanded.value && last >= 0 && ['ArrowUp', 'ArrowDown', 'Home', 'End'].includes(key)) {
    if (key === 'Home' || key === 'End') highlight(key === 'Home' ? 0 : last)
    else highlight(Math.max(0, Math.min(last, active.value + (key === 'ArrowDown' ? 1 : -1))))
  } else return
  event.preventDefault()
  event.stopPropagation()
}
</script>

<template>
  <div class="local-address">
    <input ref="field" v-model="path" :disabled="disabled" :title="path" autocomplete="off" spellcheck="false"
      role="combobox" aria-label="本地目录" aria-haspopup="listbox" :aria-expanded="expanded"
      :aria-controls="expanded ? 'local-places' : undefined"
      :aria-activedescendant="expanded && active >= 0 ? 'place-' + active : undefined"
      placeholder="选择本地目录" @keydown="keydown" @blur="close" @input="close" @pointerdown="close">
    <button type="button" :disabled="disabled" aria-label="本地常用位置" title="本地常用位置 (Alt+↓)"
      :aria-expanded="expanded" aria-haspopup="listbox" @mousedown.prevent @click="toggle"><Icon name="expand" /></button>
    <div v-if="expanded" id="local-places" ref="list" role="listbox" aria-label="本地常用位置" @mousedown.prevent>
      <div v-if="status" class="status" role="status">{{ status }}</div>
      <div v-for="(place, i) in places" :key="i" :id="'place-' + i" role="option"
        :aria-selected="i === active" :class="place.kind" :title="place.path || place.name"
        @mousemove="active = i" @click="choose(place)">
        <Icon :name="place.kind === 'folder' ? 'ssh' : place.kind === 'desktop' ? 'computer' : place.kind" />
        <span>{{ place.name }}</span>
      </div>
    </div>
  </div>
</template>

<style scoped>
.local-address { position: relative; box-sizing: border-box; display: flex; flex: 1; min-width: 0; align-items: center; height: var(--button); border: 1px solid var(--edge); background: var(--paper) }
.local-address:focus-within { border-color: var(--accent) }
.local-address input[role=combobox] { min-width: 0; flex: 1; height: 100%; border: 0; outline: 0; padding: 0 var(--gap) }
.local-address button { width: 21px; height: 100%; padding: 0; border-left: 1px solid transparent }
.local-address button[aria-expanded=true], .local-address button:enabled:hover { background: var(--selected); border-color: var(--highlight) }
button .icon { width: 12px; height: 12px }
[role=listbox] {
  position: absolute; top: 100%; left: -1px; right: -1px; z-index: 5; min-width: 162px;
  max-height: min(48vh, calc(13 * var(--item-h))); overflow: auto; overscroll-behavior: contain;
  border: 1px solid var(--accent); background: var(--paper); box-shadow: 0 2px 5px #0002;
}
.status { padding: 5px; overflow-wrap: anywhere }
[role=option] { display: flex; align-items: center; height: var(--item-h); padding: 0 5px 0 14px; gap: 5px; cursor: default }
[role=option] span { white-space: nowrap; overflow: hidden; text-overflow: ellipsis }
.desktop { padding-left: 4px }
.drive { padding-left: 28px }
[role=option] .icon { width: 15px; height: 15px; flex: none; color: var(--accent) }
.folder .icon { color: #b47a12; fill: #ffcf64 }
.drive .icon { color: var(--muted) }
[aria-selected=true] { background: var(--accent); color: var(--on-accent, white) }
[aria-selected=true] .icon { color: inherit }
</style>
