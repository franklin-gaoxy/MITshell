<script setup lang="ts">
import { computed } from 'vue'
import { useWorkspace } from '../../core/workspace'
import type { useAI } from '../../composables/useAI'

const props = defineProps<{ ai: ReturnType<typeof useAI> }>()
const ws = useWorkspace()
const current = computed(() => ws.session(ws.active))
const cap = computed(() => current.value && props.ai.allowed(current.value.profile).share)
const label = { running: 'AI 正在操作', stopping: 'AI 正在停止', read: 'AI 只读', write: 'AI 可操作', paused: 'AI 已暂停' }
function change(e: Event) {
  const el = e.target as HTMLSelectElement
  const mode = el.value
  if (mode === 'read' || mode === 'write' || mode === 'off') props.ai.share(ws.active, mode)
  el.value = current.value?.ai ?? 'off'
}
</script>

<template>
  <div v-if="current?.connected" class="ai-share">
    <b v-if="current.ai === 'running' || current.ai === 'stopping'">{{ label[current.ai] }}</b>
    <select v-else :value="current.ai ?? 'off'" aria-label="AI 共享"
      title="只在当前终端空闲、没有未提交输入时授权读写。人工输入会暂停 AI 写入。" @change="change">
      <option value="off">AI 共享 · 关闭</option>
      <option value="read" :disabled="cap === 'off'">AI 只读</option>
      <option value="write" :disabled="cap !== 'write'">允许 AI 操作空闲 Shell</option>
      <option v-if="current.ai === 'paused'" value="paused" disabled>AI 已暂停</option>
    </select>
    <button v-if="current.ai" @click="ai.takeOver(ws.active)">{{ current.ai === 'running' || current.ai === 'stopping' ? '停止并接管' : '结束共享' }}</button>
  </div>
</template>

<style scoped>
.ai-share { display: flex; align-items: center; gap: 5px; color: var(--text); background: var(--face); height: 100% }
.ai-share b { color: var(--accent) }
.ai-share select { height: 100%; max-width: 168px; background: var(--paper); color: var(--text); font: inherit; border: 1px solid var(--edge) }
.ai-share button { margin: 0; border: 1px solid var(--accent); color: var(--text) }
.ai-floating { position: fixed; bottom: 4px; right: 4px; height: 24px; z-index: 6 }
</style>
