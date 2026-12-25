<script setup lang="ts">
import { ref, watch } from 'vue'
import { useWorkspace, type Id } from '../../core/workspace'
import type { Action } from '../../core/actions'
import Icon from '../common/Icon.vue'

const ws = useWorkspace()
const emit = defineEmits<{ activate: [id: Id]; run: [action: Action, id?: Id]; context: [e: MouseEvent, id: Id] }>()
const row = ref<HTMLElement>()
watch(() => ws.active, () => {
  row.value?.querySelector('.current')?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
}, { flush: 'post' })
function scroll(e: WheelEvent) {
  if (row.value) row.value.scrollLeft += e.deltaY
}
</script>

<template>
  <div class="tabbar" @mousedown.prevent>
    <div class="tabs" ref="row" @wheel="scroll">
      <div v-for="(s, i) in ws.sessions" :key="s.id" class="tab" :class="{ current: ws.active === s.id }"
        @contextmenu.prevent="emit('context', $event, s.id)">
        <button class="tab-title" :title="s.name + '  local://' + s.id" :aria-current="ws.active === s.id"
          @click="emit('activate', s.id)">
          <Icon name="terminal" /><span>[{{ i + 1 }}] {{ s.name }}</span>
        </button>
        <button class="tab-close" title="关闭标签" :disabled="ws.sessions.length < 2" @click="emit('run', 'close-tab', s.id)">
          <Icon name="close" />
        </button>
      </div>
    </div>
    <button title="新建标签" @click="emit('run', 'new-tab')"><Icon name="plus" /></button>
  </div>
</template>
