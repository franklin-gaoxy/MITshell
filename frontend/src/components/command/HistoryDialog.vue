<script setup lang="ts">
import { computed, ref } from 'vue'
import type { HistoryEntry } from '../../core/commands'
import DialogFrame from '../common/DialogFrame.vue'
const props = defineProps<{ entries: HistoryEntry[]; privateMode: boolean }>()
const emit = defineEmits<{
  cancel: []; clear: []; remove: [entry: HistoryEntry]; privacy: []
  reuse: [entry: HistoryEntry, mode: 'fill' | 'current' | 'choose']
}>()
const query = ref('')
const selected = ref<HistoryEntry>()
// 搜索只在本窗口的内存记录中进行。
const rows = computed(() => props.entries.filter(/* 文本包含匹配 */ e => e.text.toLowerCase().includes(query.value.toLowerCase())))
// 过滤后不能操作已隐藏的条目。
const choice = computed(() => selected.value && rows.value.includes(selected.value) ? selected.value : rows.value[0])
</script>
<template>
  <DialogFrame title="命令历史" class="command-dialog history-dialog" @cancel="emit('cancel')">
    <div class="command-body">
      <div class="command-row">
        <input autofocus type="search" v-model="query" placeholder="搜索历史命令" aria-label="搜索历史命令">
        <button :disabled="!choice" @click="emit('remove', choice)">删除</button>
        <button :disabled="!entries.length" @click="emit('clear')">清空历史</button>
      </div>
      <div class="command-list">
        <button v-for="(e, i) in rows" :key="i" :aria-pressed="choice === e" @click="selected = e"
          @dblclick="emit('reuse', e, 'fill')">
          <small>{{ new Date(e.time).toLocaleTimeString() }}</small>
          <span>{{ e.text }}</span><small>{{ e.execute ? '并回车' : '仅文本' }}</small>
        </button>
        <p v-if="!rows.length">{{ query ? '没有匹配的命令' : '暂无记录' }}</p>
      </div>
      <pre class="command-preview">{{ choice?.text }}</pre>
      <div class="command-row">
        <label><input type="checkbox" :checked="privateMode" @change="emit('privacy')">暂停记录</label>
        <small>仅保留本窗口最近 100 条，关闭窗口即清空。</small>
      </div>
    </div>
    <footer>
      <button class="primary" :disabled="!choice" @click="emit('reuse', choice, 'fill')">填入撰写</button>
      <button :disabled="!choice" @click="emit('reuse', choice, 'current')">发送至当前</button>
      <button :disabled="!choice" @click="emit('reuse', choice, 'choose')">发送到…</button>
      <button @click="emit('cancel')">关闭</button>
    </footer>
  </DialogFrame>
</template>
