<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, watchPostEffect } from 'vue'

const props = defineProps<{ x: number; y: number }>()
const emit = defineEmits<{ close: [] }>()
const root = ref<HTMLElement>()
let view: Window

// 菜单必须位于原生模态对话框内，在窗口边缘按实际尺寸收边。
watchPostEffect(() => {
  const el = root.value
  if (!el) return
  el.style.left = Math.max(0, Math.min(props.x, el.ownerDocument.defaultView!.innerWidth - el.offsetWidth)) + 'px'
  el.style.top = Math.max(0, Math.min(props.y, el.ownerDocument.defaultView!.innerHeight - el.offsetHeight)) + 'px'
})
// 右键改选另一行或点到菜单外时，先撤销旧菜单。
function outside(e: PointerEvent) {
  if (!root.value?.contains(e.target as Node)) emit('close')
}
// 窗口失焦或缩放时不保留浮动菜单。
function close() { emit('close') }
// 上下键绕过禁用项，Esc 只收起菜单，不关闭管理器。
function keydown(e: KeyboardEvent) {
  if (e.key === 'Escape' || e.key === 'Tab') {
    e.preventDefault()
    e.stopPropagation()
    close()
    return
  }
  if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return
  e.preventDefault()
  const buttons = [...root.value!.querySelectorAll<HTMLButtonElement>('button:enabled')]
  const index = buttons.indexOf(root.value!.ownerDocument.activeElement as HTMLButtonElement)
  buttons[(index + (e.key === 'ArrowDown' ? 1 : -1) + buttons.length) % buttons.length]?.focus()
}
// 焦点限制在当前菜单中，Enter/空格沿用原生按钮行为。
onMounted(() => {
  view = root.value!.ownerDocument.defaultView!
  root.value?.querySelector<HTMLButtonElement>('button:enabled')?.focus({ preventScroll: true })
  view.addEventListener('pointerdown', outside, true)
  view.addEventListener('resize', close)
  view.addEventListener('blur', close)
})
// 管理器关闭时一起释放窗口监听。
onBeforeUnmount(() => {
  view.removeEventListener('pointerdown', outside, true)
  view.removeEventListener('resize', close)
  view.removeEventListener('blur', close)
})
</script>

<template>
  <div ref="root" class="dropdown catalog-menu" role="menu" aria-label="会话操作"
    @keydown="keydown" @contextmenu.prevent @mousedown.prevent>
    <slot />
  </div>
</template>
