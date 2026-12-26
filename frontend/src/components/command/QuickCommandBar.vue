<script setup lang="ts">
import { computed, ref } from 'vue'
import { commandColor } from '../../core/style'
import { usePreferences } from '../../core/settings'
import { modes, type Command } from '../../core/commands'
import Icon from '../common/Icon.vue'

const group = defineModel<number>('group', { required: true })
const emit = defineEmits<{ quick: [command: Command, choose?: boolean]; manage: [] }>()
const prefs = usePreferences()
const query = ref('')
// 搜索跨越所有组；清空过滤后回到原分组。
const buttons = computed(() => {
  const key = query.value.trim().toLowerCase()
  if (!key) return prefs.groups[group.value]?.items ?? []
  return prefs.groups.flatMap(/* 组名或正文命中 */ g => g.items.filter(/* 同时匹配按钮名 */ c =>
    [g.name, c.label, c.text].join(' ').toLowerCase().includes(key)))
})
// 横向滚动不改变当前终端。
function scroll(event: WheelEvent) {
  const row = event.currentTarget as HTMLElement
  row.scrollLeft += event.deltaY
}
</script>
<template>
  <nav class="quick strip" aria-label="快速命令">
    <button class="manage-quick" aria-label="快速命令管理器" title="快速命令管理器" @mousedown.prevent @click="emit('manage')">
      <Icon name="quick-bar" />
    </button>
    <select aria-label="命令分组" v-model="group" @change="query = ''">
      <option v-for="(g, i) in prefs.groups" :key="i" :value="i">{{ g.name }}</option>
    </select>
    <div class="command-buttons" @wheel="scroll" @mousedown.prevent>
      <button v-for="(cmd, i) in buttons" :key="i" :style="{ color: commandColor(cmd.color, prefs.activeStyle) }"
        :title="[cmd.label, modes[cmd.mode], cmd.shortcut, cmd.mode === 'fill' ? '' : '右键选择发送目标'].filter(Boolean).join('　')"
        @click="emit('quick', cmd)" @contextmenu.prevent="cmd.mode === 'fill' ? emit('manage') : emit('quick', cmd, true)">
        <Icon name="command" /><span>{{ cmd.label }}</span>
      </button>
      <small v-if="!buttons.length">{{ query ? '无匹配命令' : '请从左侧管理器添加命令' }}</small>
    </div>
    <input type="search" v-model="query" aria-label="搜索快速命令" placeholder="搜索快速命令">
  </nav>
</template>
