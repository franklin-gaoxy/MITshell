<script setup lang="ts">
import { ref, watch } from 'vue'
import type { Terminal } from '@xterm/xterm'
import { useWorkspace } from '../../core/workspace'
import Icon from '../common/Icon.vue'
const props = defineProps<{ terminal?: Terminal; status: string; locks: { caps: boolean; num: boolean } }>()
const emit = defineEmits<{ logs: []; sessions: [] }>()
const ws = useWorkspace()
const size = ref('')
const position = ref('')
// 只订阅当前终端，光标更新不经过 App 或工作区状态。
watch(/* 使用稳定实例作为订阅边界 */ () => props.terminal, (term, _, cleanup) => {
  if (!term) { size.value = position.value = ''; return }
  const current = term
  // 按行、列显示从 1 开始的真实坐标。
  function cursor() {
    const { cursorX, cursorY } = current.buffer.active
    position.value = (cursorY + 1) + ',' + Math.min(current.cols, cursorX + 1)
  }
  // 切换分屏后同时刷新行列数与光标位置。
  function resize() {
    size.value = current.cols + '×' + current.rows
    cursor()
  }
  resize()
  const moved = term.onCursorMove(cursor)
  const resized = term.onResize(resize)
  // 切换、关闭或卸载时立即解除原终端的监听。
  cleanup(() => { moved.dispose(); resized.dispose() })
}, { immediate: true })
</script>

<template>
  <footer class="statusbar">
    <span class="status-text" role="status" :class="{ warn: status }" :title="status">
      {{ status || ws.address(ws.active) }}
    </span>
    <span><Icon name="ssh" />{{ ws.connection(ws.active) }}</span>
    <button v-if="ws.session(ws.active)?.log" class="warn" title="会话日志" @click="emit('logs')">正在记录</button>

    <span v-if="ws.active" title="终端编码">{{ ws.session(ws.active)?.profile?.encoding ?? 'UTF-8' }}</span>
    <span v-if="ws.active" title="终端尺寸（列 × 行）"><Icon name="size" />{{ size }}</span>
    <span v-if="ws.active" class="detail" title="光标位置（行、列）"><Icon name="position" />{{ position }}</span>
    <button :disabled="!ws.active" title="已打开的会话" @mousedown.prevent @click="emit('sessions')">
      {{ ws.sessions.length }} 会话 <Icon name="drop" />
    </button>
    <span class="lock detail" :class="{ lit: locks.caps }">CAP</span>
    <span class="lock detail" :class="{ lit: locks.num }">NUM</span>
  </footer>
</template>
