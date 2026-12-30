<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref } from 'vue'
import { useWorkspace, type Id, type Session, type Side } from '../../core/workspace'
import type { Action } from '../../core/actions'
import Icon from '../common/Icon.vue'

const ws = useWorkspace()
const props = defineProps<{ current: Id; group: Session[] }>()
const emit = defineEmits<{ activate: [id: Id]; run: [action: Action, id: Id]; context: [e: MouseEvent, id: Id] }>()
const row = ref<HTMLElement>()
// 拆分、换向和缩窗后保证当前标签仍在可视区。
function reveal() {
  row.value?.querySelector('.current')?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
}
const observer = new ResizeObserver(reveal)
// 每个可见标签栏独立观察宽度。
onMounted(() => observer.observe(row.value!))
// 隐藏标签栏时释放观察器，终端仍由外层持有。
onBeforeUnmount(() => { observer.disconnect(); endDrag() })
// 组内切换不改变相邻窗格。
function step(offset: number) {
  const i = props.group.findIndex(/* 找到本格选中项 */ s => s.id === props.current)
  emit('activate', props.group[(i + offset + props.group.length) % props.group.length].id)
}
// 滚轮仅横移标签，不切换发送目标。
function scroll(e: WheelEvent) {
  if (row.value) row.value.scrollLeft += e.deltaY
}

// 按住标签移动超过 6 像素开始拖动。拖到某个窗格边缘三分之一以内时显示落点，松开即在该侧拆分出新窗格。
let dragged = false
let press: { id: Id; x: number; y: number } | undefined
function pressTab(e: PointerEvent, id: Id) {
  if (e.button !== 0) return
  endDrag()
  dragged = false
  press = { id, x: e.clientX, y: e.clientY }
  window.addEventListener('pointermove', dragMove)
  window.addEventListener('pointerup', dragEnd)
  window.addEventListener('pointercancel', dragEnd)
}
// 只复制当前蓝色标签，避免拖动、待连接标签或关闭按钮触发复制。
function duplicate(s: Session) {
  if (dragged || ws.dragging || s.pending || ws.active !== s.id || props.current !== s.id) return
  emit('run', 'dup-tab', s.id)
}
function zone(x: number, y: number) {
  if (ws.panes.length >= 4) return null
  const el = document.elementsFromPoint(x, y).find(n => n.classList.contains('pane')) as HTMLElement | undefined
  const pane = el ? Number(el.dataset.pane) : NaN
  if (!el || !Number.isInteger(pane)) return null
  const r = el.getBoundingClientRect()
  const edges: [Side, number][] = [['left', (x - r.left) / r.width], ['right', (r.right - x) / r.width], ['top', (y - r.top) / r.height], ['bottom', (r.bottom - y) / r.height]]
  const near = edges.reduce((a, b) => b[1] < a[1] ? b : a)
  return near[1] <= 1 / 3 ? { pane, side: near[0] } : null
}
function dragMove(e: PointerEvent) {
  if (!press) return
  if (!ws.dragging) {
    if (Math.hypot(e.clientX - press.x, e.clientY - press.y) < 6) return
    dragged = true
    ws.dragging = press.id
  }
  ws.dropTarget = zone(e.clientX, e.clientY)
}
function dragEnd(e: Event) {
  const target = ws.dropTarget
  if (e.type === 'pointerup' && ws.dragging && target) ws.drop(ws.dragging, ws.panes[target.pane], target.side)
  endDrag()
}
function endDrag() {
  window.removeEventListener('pointermove', dragMove)
  window.removeEventListener('pointerup', dragEnd)
  window.removeEventListener('pointercancel', dragEnd)
  press = undefined
  ws.dragging = ''
  ws.dropTarget = null
}
</script>

<template>
  <div class="tabbar" @mousedown.prevent>
    <div class="tabs" ref="row" @wheel="scroll">
      <div v-for="(s, i) in group" :key="s.id" class="tab" :class="{ current: current === s.id, dragging: ws.dragging === s.id }"
        @contextmenu.prevent="emit('context', $event, s.id)">
        <button class="tab-title" :title="s.name + '  ' + ws.address(s.id) + (ws.active === s.id ? '　双击复制会话' : '')" :aria-current="current === s.id"
          @pointerdown="pressTab($event, s.id)" @click="emit('activate', s.id)" @dblclick.left.stop="duplicate(s)">
          <i class="connection-dot" :title="ws.connection(s.id)" :class="{ connected: s.connected }"></i><u>{{ i + 1 }}</u><span><b v-if="s.ai" class="ai-marker">{{ s.ai === 'running' ? 'AI ▶' : s.ai === 'paused' ? 'AI Ⅱ' : 'AI' }} </b>{{ s.log ? '● ' : '' }}{{ s.name }}</span>
        </button>
        <button class="tab-close" title="关闭标签" @click="emit('run', 'close-tab', s.id)">
          <Icon name="close" />
        </button>
      </div>
    </div>
    <button title="在本窗格打开 SSH 会话" aria-label="打开 SSH 会话" @click="emit('run', 'ssh', current)"><Icon name="plus" /></button>
    <span class="spacer"></span>
    <button class="step" title="上一标签" :disabled="group.length < 2" @click="step(-1)"><Icon name="prev" /></button>
    <button class="step" title="下一标签" :disabled="group.length < 2" @click="step(1)"><Icon name="next" /></button>
    <label class="tab-picker" title="本窗格的标签">
      <Icon name="expand" />
      <select aria-label="本窗格的标签" :value="current" @change="emit('activate', ($event.target as HTMLSelectElement).value)">
        <option v-for="s in group" :key="s.id" :value="s.id">{{ s.name }}　{{ ws.address(s.id) }}</option>
      </select>
    </label>
  </div>
</template>
