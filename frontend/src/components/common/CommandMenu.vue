<script setup lang="ts">
import { ref, watchPostEffect } from 'vue'
import { actions, type Action } from '../../core/actions'
import Icon from './Icon.vue'
const props = defineProps<{
  x: number; y: number; items: (Action | null)[]
  hint: (action: Action) => string
  disabled: (action: Action) => boolean
  pressed: (action: Action) => boolean | undefined
}>()
const emit = defineEmits<{ select: [action: Action] }>()
const root = ref<HTMLElement>()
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
  const options = [...root.value!.querySelectorAll('button:enabled')] as HTMLButtonElement[]
  if (!options.length) return
  const index = options.indexOf(document.activeElement as HTMLButtonElement)
  const step = e.key === 'ArrowUp' ? -1 : 1
  options[index < 0 && step < 0 ? options.length - 1 : (index + step + options.length) % options.length].focus()
}
defineExpose({ navigate })
</script>

<template>
  <div class="dropdown" role="menu" ref="root" @mousedown.prevent @contextmenu.prevent>
    <template v-for="(action, i) in items" :key="i">
      <hr v-if="!action" />
      <button v-else role="menuitem" :disabled="disabled(action)" @click="emit('select', action)">
        <i :class="{ checked: pressed(action) }"><Icon :name="pressed(action) ? 'check' : action" /></i>
        {{ actions[action].label }}
        <span>{{ hint(action) }}</span>
      </button>
    </template>
  </div>
</template>
