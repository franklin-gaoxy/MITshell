<script setup lang="ts">
import type { Action } from '../../core/actions'

defineProps<{ open?: string }>()
const emit = defineEmits<{ show: [title: string, anchor: HTMLElement, items: (Action | null)[]] }>()
const menus: { title: string; items: (Action | null)[] }[] = [
  { title: '文件(F)', items: ['new-tab', 'ssh', 'files', 'logs', null, 'disconnect', 'reconnect', null, 'session-properties', 'default-properties', null, 'dup-tab', 'close-tab', null, 'quit'] },
  { title: '编辑(E)', items: ['copy', 'paste', 'find', null, 'submit', 'send-selection', 'send-to', null, 'history'] },
  { title: '查看(V)', items: ['display', null, 'toolbar', 'address', 'status', null, 'session-sidebar', 'compose-pane', 'quick-bar', null, 'fullscreen'] },
  { title: '工具(T)', items: ['mouse', 'keys', null, 'manage-keys', 'highlights', 'manage-commands', 'history', null, 'settings'] },
  { title: '选项卡(B)', items: ['new-tab', 'dup-tab', null, 'close-tab'] },
  { title: '窗口(W)', items: ['new-window', null, 'split-right', 'split-down', 'merge', null, 'split'] },
  { title: '帮助(H)', items: ['about'] },
  { title: '风格(S)', items: ['style-default', 'style-light', 'style-dark', 'style-xshell', 'style-custom', null, 'style-edit', 'style-import'] },
]
</script>

<template>
  <nav class="menubar" aria-label="主菜单" @mousedown.prevent>
    <button v-for="m in menus" :key="m.title" :data-key="m.title.at(-2)" aria-haspopup="menu" :aria-expanded="m.title === open"
      @mouseenter="open && open !== m.title && emit('show', m.title, $event.currentTarget as HTMLElement, m.items)"
      @click="emit('show', m.title, $event.currentTarget as HTMLElement, m.items)">{{ m.title }}</button>
  </nav>
</template>
