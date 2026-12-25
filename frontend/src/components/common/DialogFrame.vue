<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref } from 'vue'
import logo from '../../assets/logo.svg'
import Icon from './Icon.vue'
defineProps<{ title: string }>()
const emit = defineEmits<{ cancel: [] }>()
const root = ref<HTMLDialogElement>()

function trapTab(e: KeyboardEvent) {
  if (e.key !== 'Tab' || !root.value) return
  const items = [...root.value.querySelectorAll<HTMLElement>('button:enabled, input:enabled, select:enabled')]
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
  <dialog ref="root" :aria-label="title" @cancel.prevent="emit('cancel')" @keydown="trapTab">
    <div class="caption">
      <img :src="logo" alt="" />{{ title }}<span class="spacer"></span>
      <button title="关闭" @click="emit('cancel')"><Icon name="close" /></button>
    </div>
    <slot />
  </dialog>
</template>
