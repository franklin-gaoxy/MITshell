<script setup lang="ts">
import { computed, ref } from 'vue'
import { themes, usePreferences } from '../../core/settings'
import TerminalTabs from './TerminalTabs.vue'
import type { Action } from '../../core/actions'
import { useWorkspace, type Id } from '../../core/workspace'

const emit = defineEmits<{ activate: [id: Id]; run: [action: Action, id: Id]; context: [e: MouseEvent, id: Id] }>()
const ws = useWorkspace()
const prefs = usePreferences()
const area = ref<HTMLElement>()
// 左右分屏用横向坐标。
const horizontal = computed(() => ws.dir === 'right')
let drag: { index: number; start: number; initial: number; scale: number } | undefined
// 沿当前轴读取指针位置。
const position = (e: PointerEvent) => horizontal.value ? e.clientX : e.clientY

// 捕获拖动并扣除分隔条宽度。
function start(e: PointerEvent, index: number) {
  if (e.button !== 0 || !area.value) return
  const bar = e.currentTarget as HTMLElement
  bar.setPointerCapture(e.pointerId)
  const size = horizontal.value ? area.value.clientWidth : area.value.clientHeight
  const gap = horizontal.value ? bar.offsetWidth : bar.offsetHeight
  const available = size - gap * (ws.panes.length - 1)
  drag = {
    index, start: position(e), initial: ws.weights[index],
    scale: ws.weights.reduce(/* 累加权重 */ (a, b) => a + b, 0) / Math.max(1, available),
  }
}
// 将拖动距离换算成权重变化。
function move(e: PointerEvent) {
  if (!drag || !(e.currentTarget as HTMLElement).hasPointerCapture(e.pointerId)) return
  const { index, start, initial, scale } = drag
  ws.resize(index, initial + (position(e) - start) * scale - ws.weights[index])
}
// 显式传递所点窗格，避免非活动窗格的加号误用活动会话。
function forwardAction(action: Action, id: Id) { emit('run', action, id) }
// 右键菜单以被点击的标签为目标。
function forwardContext(e: MouseEvent, id: Id) { emit('context', e, id) }
</script>

<template>
  <section ref="area" class="panes" :class="[ws.dir, { multiple: ws.panes.length > 1 }]"
    :style="{ '--terminal-bg': themes[prefs.preview.theme].background }">
    <!-- 终端按会话挂载，布局只改变 CSS 顺序和比例。 -->
    <div v-for="s in ws.sessions" :key="s.id" v-show="ws.visible(s.id)" class="pane" :data-pane="s.pane"
      :class="{ active: s.id === ws.active }" :style="{ order: s.pane * 2, flexGrow: ws.weights[s.pane] }">
      <TerminalTabs v-if="ws.visible(s.id) && !ws.fullscreen" :current="s.id" :group="ws.groups[s.pane]"
        @activate="emit('activate', $event)" @run="forwardAction" @context="forwardContext" />
      <slot :id="s.id" />
      <!-- 拖动标签时标出落点所在的半边。 -->
      <div v-if="ws.dropTarget?.pane === s.pane" class="drop-zone" :class="ws.dropTarget.side"></div>
    </div>
    <div v-for="i in ws.panes.length - 1" :key="i" role="separator" class="divider"
      :aria-orientation="horizontal ? 'vertical' : 'horizontal'" :style="{ order: i * 2 - 1 }"
      @pointerdown.prevent="start($event, i - 1)" @pointermove="move" @lostpointercapture="drag = undefined" />
  </section>
</template>
