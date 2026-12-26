<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref } from 'vue'
import { useWorkspace, type Id, type Session } from '../../core/workspace'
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
onBeforeUnmount(() => observer.disconnect())
// 组内切换不改变相邻窗格。
function step(offset: number) {
  const i = props.group.findIndex(/* 找到本格选中项 */ s => s.id === props.current)
  emit('activate', props.group[(i + offset + props.group.length) % props.group.length].id)
}
// 滚轮仅横移标签，不切换发送目标。
function scroll(e: WheelEvent) {
  if (row.value) row.value.scrollLeft += e.deltaY
}
</script>

<template>
  <div class="tabbar" @mousedown.prevent>
    <div class="tabs" ref="row" @wheel="scroll">
      <div v-for="(s, i) in group" :key="s.id" class="tab" :class="{ current: current === s.id }"
        @contextmenu.prevent="emit('context', $event, s.id)">
        <button class="tab-title" :title="s.name + '  ' + ws.address(s.id)" :aria-current="current === s.id"
          @click="emit('activate', s.id)">
          <i class="connection-dot" :title="ws.connection(s.id)" :class="{ connected: s.connected }"></i><u>{{ i + 1 }}</u><span>{{ s.log ? '● ' : '' }}{{ s.name }}</span>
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
