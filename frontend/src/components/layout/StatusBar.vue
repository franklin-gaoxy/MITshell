<script setup lang="ts">
import { useWorkspace } from '../../core/workspace'
defineProps<{ host: string; size: string; status: string }>()
const ws = useWorkspace()
</script>

<template>
  <footer class="statusbar">
    <span class="status-text" role="status" :class="{ warn: status }" :title="status">
      {{ status || 'local://' + ws.active + '　·　未连接服务器' }}
    </span>
    <span>{{ host }} 本地回显</span>
    <span>{{ size }}</span>
    <span>UTF-8</span>
    <span>{{ ws.sessions.length }} 个会话</span>
  </footer>
</template>
