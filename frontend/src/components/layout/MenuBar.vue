<script setup lang="ts">
import logo from '../../assets/logo.svg'
import type { Action } from '../../core/actions'

defineProps<{ open?: string }>()
const emit = defineEmits<{ show: [title: string, anchor: HTMLElement, items: (Action | null)[]] }>()
const menus: { title: string; items: (Action | null)[] }[] = [
  { title: '文件(F)', items: ['new-tab', 'dup-tab', 'close-tab', null, 'quit'] },
  { title: '编辑(E)', items: ['copy', 'paste', null, 'submit'] },
  { title: '查看(V)', items: ['quick-bar', 'compose-pane', null, 'fullscreen'] },
  { title: '工具(T)', items: ['settings'] },
  { title: '窗口(W)', items: ['new-window', null, 'split-right', 'split-down', 'merge', null, 'split'] },
  { title: '帮助(H)', items: ['about'] },
]
</script>

<template>
  <nav class="menubar" aria-label="主菜单" @mousedown.prevent>
    <img :src="logo" alt="MITshell" />
    <button v-for="m in menus" :key="m.title" aria-haspopup="menu" :aria-expanded="m.title === open"
      @mouseenter="open && open !== m.title && emit('show', m.title, $event.currentTarget as HTMLElement, m.items)"
      @click="emit('show', m.title, $event.currentTarget as HTMLElement, m.items)">{{ m.title }}</button>
  </nav>
</template>
