import { computed, ref, type Ref } from 'vue'
import type { BatchItem, RemoteEntry } from '../core/files'

// SFTP 文件和目录都可多选，范围以当前列表顺序计算。特殊文件不加入批次。
export function useFileSelection(entries: Ref<RemoteEntry[]>) {
  const marked = ref(new Set<string>())
  let anchor = ''
  const available = computed(/* 可操作项 */ () => entries.value.filter(/* 排除链接和设备 */ item => item.regular || item.directory))
  const picked = computed(/* 统一按界面顺序发送 */ () => available.value.filter(/* 按名称定位 */ item => marked.value.has(item.name)))
  const selected = computed(/* 单项操作仅取唯一目标 */ () => picked.value.length === 1 ? picked.value[0] : undefined)

  // 目录切换或普通单击时替换选区和锚点。
  function reset(entry?: RemoteEntry) {
    anchor = entry?.name ?? ''
    marked.value = new Set(anchor ? [anchor] : [])
  }
  // 右键在选区内时保留整组，点其他行时改选。
  function contextSelect(entry?: RemoteEntry) {
    if (!entry || !marked.value.has(entry.name)) reset(entry)
  }
  // Ctrl 切换单项，Shift 使用固定锚点，Ctrl+Shift 追加范围。
  function select(entry: RemoteEntry, e: MouseEvent) {
    if (!e.ctrlKey && !e.shiftKey) return reset(entry)
    const rows = available.value
    const start = rows.findIndex(/* 范围起点 */ row => row.name === anchor)
    const end = rows.indexOf(entry)
    if (e.shiftKey && start >= 0 && end >= 0) {
      const keys = e.ctrlKey ? new Set(marked.value) : new Set<string>()
      for (const row of rows.slice(Math.min(start, end), Math.max(start, end) + 1)) keys.add(row.name)
      marked.value = keys
    } else {
      anchor = entry.name
      if (!marked.value.delete(anchor)) marked.value.add(anchor)
    }
  }
  // 全选只针对当前已加载目录。
  function selectAll() {
    marked.value = new Set(available.value.map(/* 文件名作为目录内唯一键 */ item => item.name))
    anchor = available.value[0]?.name ?? ''
  }
  // 确认窗口及异步操作不再读取实时选区。
  function snapshot(): BatchItem[] {
    return picked.value.map(/* 只发名称与类型 */ ({ name, directory }) => ({ name, directory }))
  }
  return { selected, picked, marked, reset, select, selectAll, contextSelect, snapshot }
}
