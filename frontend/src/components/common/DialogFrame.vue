<script setup lang="ts">
import { nextTick, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue'
import { dialogWindow } from '../../adapters/dialogWindow'
import logo from '../../../../logo.svg'
import Icon from './Icon.vue'
defineOptions({ inheritAttrs: false })
const props = defineProps<{ title: string }>()
const emit = defineEmits<{ cancel: [] }>()
const root = ref<HTMLDialogElement>()
const destination = shallowRef<HTMLElement>()
const cancel = () => emit('cancel')
const native = dialogWindow(cancel)
const preparing = ref(!!native)
let disposed = false
const position = ref<{ left: string; top: string }>()
let drag: { id: number; x: number; y: number } | undefined
let observer: ResizeObserver | undefined

// 用视口坐标移动原生 dialog，避免 transform 改变内部右键菜单的定位参照。
function place(x: number, y: number, rect: DOMRect) {
  const left = Math.max(0, Math.min(x, window.innerWidth - rect.width))
  const top = Math.max(0, Math.min(y, window.innerHeight - rect.height))
  position.value = { left: left + 'px', top: top + 'px' }
}

function start(e: PointerEvent) {
  if (!root.value || drag || e.button !== 0 || !e.isPrimary || (e.target as Element).closest('button')) return
  e.preventDefault()
  const rect = root.value.getBoundingClientRect()
  const caption = e.currentTarget as HTMLElement
  caption.setPointerCapture(e.pointerId)
  drag = { id: e.pointerId, x: e.clientX - rect.left, y: e.clientY - rect.top }
}

function move(e: PointerEvent) {
  if (!root.value || !drag || e.pointerId !== drag.id) return
  place(e.clientX - drag.x, e.clientY - drag.y, root.value.getBoundingClientRect())
}

function finish(e: PointerEvent) {
  if (drag?.id === e.pointerId) drag = undefined
}

// 未拖动时保留浏览器居中行为。主窗口缩放或内容增高后重新收边。
function constrain() {
  if (!root.value || !position.value) return
  const rect = root.value.getBoundingClientRect()
  place(rect.left, rect.top, rect)
}

// 仅在当前模态框内查找标注的 Windows 访问键，避免触发下层窗口。
function accessKey(e: KeyboardEvent) {
  if (e.isComposing || e.keyCode === 229 || !e.altKey || e.ctrlKey || e.shiftKey || e.metaKey || !/^[a-z]$/i.test(e.key)) return
  const control = root.value?.querySelector<HTMLElement>('[aria-keyshortcuts="Alt+' + e.key.toUpperCase() + '"]')
  if (!control || control.closest('[inert], :disabled')) return
  e.preventDefault()
  if (e.repeat) return
  control.focus()
  if (control.matches('button, input[type=checkbox]')) control.click()
}

// 对话框内循环焦点，包含命令内容编辑框。
function trapTab(e: KeyboardEvent) {
  if (e.key !== 'Tab' || !root.value) return
  const items = [...root.value.querySelectorAll<HTMLElement>('button:enabled, input:enabled, select:enabled, textarea:enabled')]
    .filter(el => el.getClientRects().length)
  const first = items[0], last = items[items.length - 1]
  if (root.value.ownerDocument.activeElement !== (e.shiftKey ? first : last)) return
  e.preventDefault()
  const next = e.shiftKey ? last : first
  next?.focus()
}
watch(() => props.title, title => {
  if (destination.value) void native?.show(title).catch(() => {})
})

onMounted(async () => {
  const dialog = root.value!
  dialog.showModal()
  if (native) {
    try {
      const main = await native.prepare(dialog, props.title)
      if (disposed) return
      if (main) {
        const focused = dialog.ownerDocument.activeElement as HTMLElement | null
        dialog.close()
        destination.value = main
        await nextTick()
        if (disposed) return
        dialog.showModal()
        if (dialog.contains(focused)) focused?.focus()
        if (await native.show(props.title)) return
      }
    } catch {
      // 系统未提供可用的 WebView2 子窗口时，保留当前表单和原取消逻辑。
    }
    if (disposed) return
    if (destination.value) {
      dialog.close()
      destination.value = undefined
      await nextTick()
      if (disposed) return
      dialog.showModal()
    }
    native.dispose()
    preparing.value = false
  }
  observer = new ResizeObserver(constrain)
  observer.observe(root.value!)
  window.addEventListener('resize', constrain)
})
onBeforeUnmount(() => {
  disposed = true
  window.removeEventListener('resize', constrain)
  observer?.disconnect()
  root.value?.close()
  native?.dispose()
})
</script>

<template>
  <Teleport :to="destination ?? 'body'" :disabled="!destination">
    <dialog ref="root" v-bind="$attrs" :aria-label="title"
      :class="{ moved: !!position, detached: !!destination, preparing: preparing && !destination }" :style="position"
      @cancel.prevent="emit('cancel')" @keydown.capture="accessKey" @keydown="trapTab">
      <div class="caption" @pointerdown="start" @pointermove="move" @pointerup="finish"
        @pointercancel="finish" @lostpointercapture="finish">
        <img :src="logo" alt="" draggable="false" />{{ title }}<span class="spacer"></span>
        <button title="关闭" @click="emit('cancel')"><Icon name="close" /></button>
      </div>
      <slot />
    </dialog>
  </Teleport>
</template>
