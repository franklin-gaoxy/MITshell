<script setup lang="ts">
import { computed, ref } from 'vue'
import { themes, usePreferences } from '../../core/settings'
import { useWorkspace } from '../../core/workspace'

const ws = useWorkspace()
const prefs = usePreferences()
const area = ref<HTMLElement>()
const horizontal = computed(() => ws.dir === 'right')
let drag: { index: number; start: number; initial: number; scale: number } | undefined
const position = (e: PointerEvent) => horizontal.value ? e.clientX : e.clientY

function start(e: PointerEvent, index: number) {
  if (e.button !== 0 || !area.value) return
  const bar = e.currentTarget as HTMLElement
  bar.setPointerCapture(e.pointerId)
  const size = horizontal.value ? area.value.clientWidth : area.value.clientHeight
  const gap = horizontal.value ? bar.offsetWidth : bar.offsetHeight
  const available = size - gap * (ws.panes.length - 1)
  drag = {
    index, start: position(e), initial: ws.weights[index],
    scale: ws.weights.reduce((a, b) => a + b, 0) / Math.max(1, available),
  }
}
function move(e: PointerEvent) {
  if (!drag || !(e.currentTarget as HTMLElement).hasPointerCapture(e.pointerId)) return
  const { index, start, initial, scale } = drag
  ws.resize(index, initial + (position(e) - start) * scale - ws.weights[index])
}
</script>

<template>
  <section ref="area" class="panes" :class="[ws.dir, { multiple: ws.panes.length > 1 }]"
    :style="{ '--terminal-bg': themes[prefs.preview.theme].background }">
    <!-- 终端按会话挂载，布局只改变 CSS 顺序和比例。 -->
    <slot />
    <div v-for="i in ws.panes.length - 1" :key="i" role="separator" class="divider"
      :aria-orientation="horizontal ? 'vertical' : 'horizontal'" :style="{ order: i * 2 - 1 }"
      @pointerdown.prevent="start($event, i - 1)" @pointermove="move" @lostpointercapture="drag = undefined" />
  </section>
</template>
