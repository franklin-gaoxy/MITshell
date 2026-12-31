<script setup lang="ts">
import { ref, computed, watch } from 'vue'
import CatalogMenu from '../session/CatalogMenu.vue'
import type { QueueAction, TransferRow } from './useTransferQueue'
import { fileSize } from './files'

const props = defineProps<{ rows: TransferRow[]; disabled: boolean; retryReady: boolean }>()
const emit = defineEmits<{ operate: [action: QueueAction, row: TransferRow] }>()
const menu = ref<{ x: number; y: number; row: TransferRow }>()

// 删除只移除任务记录，系统上的文件另行管理。
function operate(action: QueueAction) {
  const row = menu.value?.row
  menu.value = undefined
  if (row && !props.disabled) emit('operate', action, row)
}
const log = ref(false)
const list = ref<HTMLElement>()
const active = computed(/* 当前传输进度需要保持可见 */ () => props.rows.find(r => r.state === '传输中')?.key)
watch(active, /* 队列切换到下一项时自动定位 */ () => {
  list.value?.querySelector('.running')?.scrollIntoView?.({ block: 'nearest' })
}, { flush: 'post' })

// 只有文件发布成功后才显示完成百分比。
function percent(row: TransferRow) {
  if (row.state === '已完成') return 100
  return row.total ? Math.min(99, Math.floor(row.done * 100 / row.total)) : 0
}

// 小时不按天回绕，大文件跨天传输时保留真实时长。
function clock(value: number) {
  const seconds = Math.floor(value)
  return [Math.floor(seconds / 3600), Math.floor(seconds / 60) % 60, seconds % 60]
    .map(/* 两位补零 */ n => String(n).padStart(2, '0')).join(':')
}
</script>
<template>
  <section class="queue" aria-label="传输信息">
    <div class="switch">
      <button :aria-pressed="!log" @click="log = false">传输{{ rows.length ? ' (' + rows.length + ')' : '' }}</button>
      <button :aria-pressed="log" @click="log = true">日志</button>
    </div>
    <div ref="list" class="records">
      <table v-if="!log">
        <thead><tr><th>名称</th><th>状态</th><th>进度</th><th>已传输 / 大小</th><th>本地路径</th><th>方向</th><th>远程路径</th><th>平均速度</th><th>预计剩余</th><th>已用时间</th></tr></thead>
        <tbody>
          <tr v-for="row in rows" :key="row.key" @contextmenu.prevent="menu = { x: $event.clientX, y: $event.clientY, row }" :class="{ chosen: menu?.row === row, running: row.state === '传输中', failed: row.state === '失败' }" :title="row.detail || row.name">
            <td>{{ row.name }}</td><td>{{ row.state }}</td>
            <td><div class="meter"><span>{{ percent(row) }}%</span><i aria-hidden="true" :style="{clipPath: 'inset(0 ' + (100 - percent(row)) + '% 0 0)'}">{{ percent(row) }}%</i></div></td>
            <td>{{ fileSize(row.done) }} / {{ row.total || row.state === '已完成' ? fileSize(row.total) : '—' }}</td>
            <td :title="row.local">{{ row.local || '系统选择器' }}</td>
            <td>{{ row.upload ? '上传 →' : '← 下载' }}</td>
            <td :title="row.remote">{{ row.remote }}</td>
            <td>{{ row.speed ? fileSize(row.speed) + '/s' : '—' }}</td>
            <td>{{ row.state === '传输中' && row.speed && row.total ? clock(Math.ceil((row.total - row.done) / row.speed)) : '—' }}</td>
            <td>{{ clock(row.elapsed) }}</td>
          </tr>
        </tbody>
      </table>
      <template v-else>
        <div v-for="row in rows" :key="row.key" class="entry" :class="{failed: row.state === '失败'}">
          {{ row.upload ? '上传' : '下载' }} · {{ row.name }} · {{ row.state }} {{ row.detail }}
        </div>
      </template>
    </div>
    <CatalogMenu v-if="menu && !disabled" :x="menu.x" :y="menu.y" aria-label="传输任务" @close="menu = undefined">
      <button :disabled="!['等待中','传输中'].includes(menu.row.state)" @click="operate('pause')"><i/>暂停</button>
      <button :disabled="menu.row.state !== '已暂停'" @click="operate('resume')"><i/>恢复</button>
      <button :disabled="!['等待中','传输中','已暂停'].includes(menu.row.state)" @click="operate('cancel')"><i/>取消</button>
      <button :disabled="!retryReady || !['失败','部分完成','已取消'].includes(menu.row.state)" @click="operate('retry')"><i/>重试</button>
      <button title="取消传输并移除记录，保留已完成的文件" @click="operate('delete')"><i/>删除</button>
      <hr>
      <button :disabled="!rows.some(t => ['等待中','传输中'].includes(t.state))" @click="operate('allPause')"><i/>全部暂停</button>
      <button :disabled="!rows.some(t => t.state === '已暂停')" @click="operate('allResume')"><i/>全部恢复</button>
      <button title="取消所有传输并清空记录" @click="operate('allDelete')"><i/>全部删除</button>
    </CatalogMenu>
  </section>
</template>
<style scoped>
.queue { flex: 0 0 clamp(110px, 21%, 230px); min-height: 0; display: flex; flex-direction: column; border-top: 1px solid var(--edge) }
.switch { display: flex; background: color-mix(in srgb,var(--face) 90%,var(--text)) }
.switch button { height: var(--button); padding: 0 10px }
.switch button[aria-pressed=true] { background: var(--muted); color: var(--paper); border-color: transparent }
.records { overflow: auto; background: var(--paper); flex: 1; min-height: 0; font-variant-numeric: tabular-nums }
table { border-spacing: 0; width: 100%; text-align: left; table-layout: fixed; min-width: 995px }
td, th { padding: 0 5px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; height: 22px }
th { position: sticky; top: 0; background: color-mix(in srgb,var(--paper) 92%,var(--accent)); border-right: 1px solid var(--line); font-weight: 400; z-index: 1 }
th:nth-child(2),th:nth-child(6) { width: 58px }
th:nth-child(3) { width: 94px }
th:nth-child(4) { width: 145px }
th:nth-child(8) { width: 85px }
th:nth-child(n+9) { width: 67px }
td:nth-child(6) { color: var(--accent) }
.chosen, tbody tr:hover { background: color-mix(in srgb,var(--accent) 16%,var(--paper)) }
.failed { color: var(--danger) }
.entry { padding: 3px 7px; overflow-wrap: anywhere }
.meter { position: relative; text-align: center; background: color-mix(in srgb,var(--paper) 88%,var(--text)) }
.meter i { position: absolute; inset: 0; color: white; font-style: normal; background: var(--accent) }

</style>
