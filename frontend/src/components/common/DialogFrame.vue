<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref } from 'vue'
import logo from '../../../../logo.svg'
import Icon from './Icon.vue'
defineProps<{ title: string }>()
const emit = defineEmits<{ cancel: [] }>()
const root = ref<HTMLDialogElement>()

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
  if (document.activeElement !== (e.shiftKey ? first : last)) return
  e.preventDefault()
  const next = e.shiftKey ? last : first
  next?.focus()
}
onMounted(() => root.value?.showModal())
onBeforeUnmount(() => root.value?.close())
</script>

<template>
  <dialog ref="root" :aria-label="title" @cancel.prevent="emit('cancel')" @keydown.capture="accessKey" @keydown="trapTab">
    <div class="caption">
      <img :src="logo" alt="" />{{ title }}<span class="spacer"></span>
      <button title="关闭" @click="emit('cancel')"><Icon name="close" /></button>
    </div>
    <slot />
  </dialog>
</template>
