import { onBeforeUnmount, ref } from 'vue'
import type { BatchItem, RemoteEntry } from './files'

export type QueueAction = 'pause' | 'resume' | 'cancel' | 'delete' | 'allPause' | 'allResume' | 'allDelete' | 'retry'
export interface TransferRow {
  folder: boolean
  items?: BatchItem[]
  key: string
  name: string
  upload: boolean
  local: string
  remote: string
  state: '等待中' | '已暂停' | '传输中' | '已完成' | '失败' | '已取消' | '部分完成'
  detail: string
  done: number
  total: number
  elapsed: number
  speed: number
}

// 仅在本次文件窗口内保留记录。每个顶层选择项有独立进度和耗时。
export function useTransferQueue() {
  const rows = ref<TransferRow[]>([])
  let current: TransferRow | undefined
  let started = 0, pausedAt = 0
  let tick: ReturnType<typeof setInterval> | undefined
  let next = 0
  const scope = Array.from(crypto.getRandomValues(new Uint32Array(3))).join('-')

  // 路径在入队时固定，数字序号在当前窗口内单调递增。
  function enqueue(items: Pick<RemoteEntry, 'name' | 'size' | 'directory'>[], upload: boolean, local: string, remote: string) {
    const index = rows.value.length
    for (const item of items) {
      rows.value.push({ key: scope + '-' + ++next, name: item.name, folder: item.directory, upload, local, remote,
        state: '等待中', detail: '', done: 0, total: item.directory ? 0 : item.size, elapsed: 0, speed: 0 })
    }
    return rows.value.slice(index)
  }

  // 速度为从开始到当前的平均速度，不把等待其他任务的时间计入。
  function sample() {
    if (!current || current.state === '已暂停') return
    current.elapsed = Math.max(0, (performance.now() - started) / 1000)
    current.speed = current.elapsed >= 0.05 ? current.done / current.elapsed : 0
  }

  // 暂停前后使用同一计时基准，等待中的任务不启动计时。
  function pause(row: TransferRow, hold: boolean) {
    if (current === row) {
      if (hold) {
        sample()
        pausedAt = performance.now()
      } else started += performance.now() - pausedAt
    }
    row.state = hold ? '已暂停' : current === row ? '传输中' : '等待中'
  }

  // 原生选择器返回前没有实际传输，在首个进度事件时才开始计速。
  function begin(row: TransferRow, picking = false) {
    current = row
    row.state = '传输中'
    started = performance.now()
    if (!picking) tick = setInterval(sample, 500)
  }

  // 双栏队列按 job 隔离迟到的事件，原生选择器沿用旧版无 job 的事件。
  function update(done: number, total: number, job?: string) {
    if (!current || (job ? job !== current.key : !!current.local)) return
    if (!tick) {
      started = performance.now()
      tick = setInterval(sample, 500)
    }
    current.done = done
    current.total = total
    sample()
  }

  // 最后一块数据写完后还需要等待宿主确认临时项已发布。
  function finish(state: TransferRow['state'], detail = '') {
    if (!current) return
    if (tick) sample()
    clearInterval(tick)
    tick = undefined
    if (current.state !== '已取消' || state === '已完成') current.state = state
    current.detail = detail
    if (state === '已完成') current.done = current.total
    current = undefined
  }

  // 关闭窗口时释放计时器。
  onBeforeUnmount(() => clearInterval(tick))
  return { rows, pause, isCurrent: (row: TransferRow) => row === current, enqueue, begin, update, finish }
}
