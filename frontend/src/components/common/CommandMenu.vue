<script setup lang="ts">
import { computed, nextTick, ref, watchPostEffect } from 'vue'
import { actions, type Action } from '../../core/actions'
import { usePreferences } from '../../core/settings'
import { profilesError, type Profile } from '../../core/ssh'
import Icon from './Icon.vue'
const props = defineProps<{
  properties?: boolean
  terminal?: boolean
  x: number; y: number; items: (Action | null)[]
  hint: (action: Action) => string
  disabled: (action: Action) => boolean
  pressed: (action: Action) => boolean | undefined
}>()
const emit = defineEmits<{ select: [action: Action, profile?: Profile] }>()
const root = ref<HTMLElement>()
const prefs = usePreferences()
const labels: Partial<Record<Action, string>> = {
  'session-properties': '当前会话(C)', 'default-properties': '默认会话(D)',
}
// 仅在属性下拉展开时按原有分组整理，名称相同的会话保留各自身份。
const saved = computed(() => {
  const groups = new Map<string, Profile[]>()
  const loose: Profile[] = []
  if (props.properties && !profilesError(prefs.saved.profiles)) {
    for (const p of prefs.saved.profiles as Profile[]) {
      if (!p.group) loose.push(p)
      else {
        if (!groups.has(p.group)) groups.set(p.group, [])
        groups.get(p.group)!.push(p)
      }
    }
  }
  return { groups, loose }
})
const folder = ref<HTMLButtonElement>()
const submenu = ref<HTMLElement>()
const subActions: Record<string, (Action | null)[]> = {
  logs: ['log-start', 'log-stop', 'log-pause', 'log-resume', null, 'log-dir', 'log-file'],
  'clear-screen': ['clear-screen', 'clear-history', 'clear-all'],
}
const terminalLabels: Partial<Record<Action, string>> = { disconnect: '断开', reconnect: '重连' }
// 子菜单贴合父项，靠近屏幕右侧时向左展开。
async function expand(button: HTMLButtonElement, focus = false) {
  folder.value = button
  await nextTick()
  const el = submenu.value
  if (!el || folder.value !== button) return
  const box = root.value!.getBoundingClientRect()
  const left = box.right + el.offsetWidth <= innerWidth ? box.right - 1 : box.left - el.offsetWidth + 1
  el.style.left = Math.max(0, left) + 'px'
  el.style.top = Math.max(0, Math.min(button.getBoundingClientRect().top, innerHeight - el.offsetHeight)) + 'px'
  if (focus) el.querySelector<HTMLButtonElement>('button:enabled')?.focus()
}
// C / D 选择当前和默认属性；左右键进入、退出分组。
function propertyKey(key: string) {
  const item = document.activeElement as HTMLButtonElement | null
  if (key === 'ArrowRight' && item?.dataset.folder) void expand(item, true)
  else if ((key === 'ArrowLeft' || key === 'Escape') && folder.value) {
    folder.value.focus()
    folder.value = undefined
  } else if (props.properties && (key.toLowerCase() === 'c' || key.toLowerCase() === 'd')) {
    const action = key.toLowerCase() === 'c' ? 'session-properties' : 'default-properties'
    if (!props.disabled(action)) emit('select', action)
  } else return false
  return true
}
// 弹出后根据实际菜单宽高向视口内收边。
watchPostEffect(() => {
  const el = root.value
  if (!el) return
  const { x, y, items } = props
  if (!items.length) return
  el.style.left = Math.max(0, Math.min(x, innerWidth - el.offsetWidth)) + 'px'
  el.style.top = Math.max(0, Math.min(y, innerHeight - el.offsetHeight)) + 'px'
})
// 上下键跳过禁用项与分隔线。
function navigate(e: KeyboardEvent) {
  const parent = submenu.value?.contains(document.activeElement) ? submenu.value : root.value
  const options = [...parent!.querySelectorAll('button:enabled')] as HTMLButtonElement[]
  if (!options.length) return
  const index = options.indexOf(document.activeElement as HTMLButtonElement)
  const step = e.key === 'ArrowUp' ? -1 : 1
  options[index < 0 && step < 0 ? options.length - 1 : (index + step + options.length) % options.length].focus()
}
defineExpose({ navigate, propertyKey })
</script>

<template>
  <div class="dropdown" :class="{ 'property-menu': properties }" role="menu" ref="root" @scroll="folder = undefined" @mousedown.prevent @contextmenu.prevent>
    <template v-for="(action, i) in items" :key="i">
      <hr v-if="!action" />
      <button v-else-if="properties" role="menuitem" :disabled="disabled(action)" @pointerenter="folder = undefined"
        @focus="folder = undefined" @click="emit('select', action)"><i></i>{{ labels[action] }}</button>
      <button v-else-if="terminal && subActions[action]" role="menuitem" aria-haspopup="menu"
        :aria-expanded="folder?.dataset.folder === action" :data-folder="action"
        @pointerenter="expand($event.currentTarget as HTMLButtonElement)" @focus="folder = undefined"
        @click="expand($event.currentTarget as HTMLButtonElement, true)">
        <i><Icon :name="action" /></i>{{ action === 'logs' ? '日志' : '清屏' }}<span><Icon name="next" /></span>
      </button>
      <button v-else @pointerenter="folder = undefined" @focus="folder = undefined" role="menuitem" :disabled="disabled(action)" @click="emit('select', action)">
        <i :class="{ checked: pressed(action) }"><Icon :name="pressed(action) ? 'check' : action" /></i>
        {{ terminal ? terminalLabels[action] ?? actions[action].label : actions[action].label }}
        <span>{{ hint(action) }}</span>
      </button>
    </template>
    <hr v-if="saved.groups.size || saved.loose.length" />
    <button v-for="[group] in saved.groups" :key="group" role="menuitem" aria-haspopup="menu"
      :aria-expanded="folder?.dataset.folder === group" :title="group" :data-folder="group"
      @pointerenter="expand($event.currentTarget as HTMLButtonElement)" @focus="folder = undefined"
      @click="expand($event.currentTarget as HTMLButtonElement, true)">
      <i><Icon name="ssh" /></i><b>{{ group }}</b><Icon name="next" />
    </button>
    <button v-for="p in saved.loose" :key="'loose:' + p.name" role="menuitem" :title="p.name"
      @pointerenter="folder = undefined" @focus="folder = undefined" @click="emit('select', 'session-properties', p)">
      <i></i><b>{{ p.name }}</b>
    </button>
  </div>
  <div v-if="terminal && folder" class="dropdown" role="menu" ref="submenu" @mousedown.prevent @contextmenu.prevent>
    <template v-for="(a, index) in subActions[folder.dataset.folder!]" :key="index">
      <hr v-if="!a" />
      <button v-else role="menuitem" :disabled="disabled(a)" @click="emit('select', a)"><i />{{ actions[a].label }}</button>
    </template>
  </div>
  <div v-if="properties && folder" class="dropdown property-menu" role="menu" ref="submenu" @mousedown.prevent @contextmenu.prevent>
    <button v-for="p in saved.groups.get(folder.dataset.folder!)" :key="p.name" role="menuitem" :title="p.name"
      @click="emit('select', 'session-properties', p)"><i></i><b>{{ p.name }}</b></button>
  </div>
</template>

<style scoped>
.property-menu { min-width: min(172px, 100vw); max-width: min(340px, 100vw) }
.property-menu button { padding-right: 5px }
.property-menu i { flex: none }
.property-menu b { flex: 1; font-weight: normal; text-align: left; overflow: hidden; text-overflow: ellipsis }
.property-menu button > .icon { width: 10px }
</style>
