<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, watch } from 'vue'
import type { Terminal } from '@xterm/xterm'
import { SearchAddon } from '@xterm/addon-search'
import Icon from '../common/Icon.vue'

const { term } = defineProps<{ term: Terminal }>()
const emit = defineEmits<{ close: [] }>()
const search = new SearchAddon({ highlightLimit: 1000 })
const query = ref('')
const field = ref<HTMLInputElement>()
const exact = ref(false)
const status = ref('')

function find(previous = false, incremental = false) {
  if (!query.value) {
    search.clearDecorations()
    term.clearSelection()
    status.value = ''
    return
  }
  const options = {
    incremental, caseSensitive: exact.value,
    decorations: {
      matchBackground: '#76601f', matchOverviewRuler: '#cf9634',
      activeMatchBackground: '#0067ae', activeMatchColorOverviewRuler: '#0078d4',
      activeMatchBorder: '#54b9ff',
    },
  }
  const ok = previous ? search.findPrevious(query.value, options) : search.findNext(query.value, options)
  if (!ok) status.value = '未找到'
}

onMounted(() => {
  term.loadAddon(search)
  search.onDidChangeResults(({ resultIndex, resultCount }) => {
    status.value = resultCount < 0 ? '超过 1000 项' : resultCount ? (resultIndex + 1) + '/' + resultCount : '未找到'
  })
  field.value?.focus()
})
watch([query, exact], () => find(false, true))
onBeforeUnmount(() => {
  search.clearDecorations()
  search.dispose()
})
function close() {
  emit('close')
  term.focus()
}
function key(e: KeyboardEvent) {
  if (e.isComposing || e.keyCode === 229) return
  if (e.key === 'Escape') close()
  else if (e.key === 'Enter') find(e.shiftKey)
  else return
  e.preventDefault()
}
</script>

<template>
  <div class="terminal-find" role="search" @keydown.stop="key" @pointerdown.stop @contextmenu.stop>
    <input ref="field" v-model="query" type="text" maxlength="256" placeholder="查找终端文本" aria-label="查找终端文本">
    <span role="status">{{ status }}</span>
    <button :aria-pressed="exact" title="区分大小写" @click="exact = !exact">Aa</button>
    <button title="上一项（Shift+Enter）" @click="find(true)">上一项</button>
    <button title="下一项（Enter）" @click="find()">下一项</button>
    <button title="关闭查找" @click="close"><Icon name="close" /></button>
  </div>
</template>

<style scoped>
.terminal-find { position: absolute; z-index: 12; top: 3px; right: 18px; max-width: calc(100% - 24px);
  display: flex; align-items: center; gap: 4px; padding: 4px; flex-wrap: wrap;
  color: var(--text); background: var(--face); border: 1px solid var(--edge); box-shadow: 0 2px 4px #0002 }
input { width: 164px; max-width: 100%; min-width: 0; height: 24px; background: var(--paper); border: 1px solid var(--edge); padding: 0 5px }
button { height: 24px; min-width: 24px; padding: 0 4px }
button[aria-pressed=true] { background: var(--selection) }
span { color: var(--subtle) }
</style>
