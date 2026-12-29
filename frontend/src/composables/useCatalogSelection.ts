import { computed, ref, type ComputedRef } from 'vue'
import type { Row } from '../core/catalog'

// 选区用原始行键保存，Shift 范围按当前排序计算。文件夹只能单选。
export function useCatalogSelection(rows: ComputedRef<Row[]>) {
  const selected = ref(new Set<string>())
  const current = ref('')
  let anchor = ''
  const picked = computed(() => rows.value.filter(row => selected.value.has(row.key)))
  const choice = computed(() => picked.value.find(row => row.key === current.value) ?? picked.value[0])
  const multiple = computed(() => picked.value.length > 1)

  // 导航、粘贴和全选时重设锚点。
  function reset(keys: string[] = []) {
    selected.value = new Set(keys)
    current.value = anchor = keys[0] ?? ''
  }
  function selectAll() {
    reset(rows.value.filter(row => row.profile).map(row => row.key))
  }
  // 锚点与键盘焦点分开，连续按 Shift 可伸缩选区。
  function select(row: Row, e: MouseEvent | KeyboardEvent) {
    const key = row.key
    if (!row.profile || (!e.ctrlKey && !e.shiftKey)) return reset([key])
    const sessions = rows.value.filter(item => item.profile)
    const start = sessions.findIndex(item => item.key === anchor)
    const end = sessions.indexOf(row)
    const next = e.ctrlKey && choice.value?.profile ? new Set(selected.value) : new Set<string>()
    if (e.shiftKey && start >= 0) {
      for (const item of sessions.slice(Math.min(start, end), Math.max(start, end) + 1)) next.add(item.key)
    } else {
      anchor = key
      if (next.has(key)) next.delete(key)
      else next.add(key)
    }
    current.value = key
    selected.value = next
  }
  return { current, selected, picked, choice, multiple, reset, selectAll, select }
}
