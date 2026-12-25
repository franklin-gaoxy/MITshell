<script setup lang="ts">
import { useWorkspace, type Id } from '../../core/workspace'
import Icon from '../common/Icon.vue'
defineProps<{ address: boolean; sessionStrip: boolean }>()
const ws = useWorkspace()
const emit = defineEmits<{ activate: [id: Id]; create: [] }>()
</script>

<template>
  <div v-show="address" class="address strip" :class="{ compact: !sessionStrip }">
    <label class="address-field" title="切换已打开的本地会话">
      <Icon name="local" />
      <select aria-label="会话地址" :value="ws.active" @change="emit('activate', ($event.target as HTMLSelectElement).value)">
        <option v-for="s in ws.sessions" :key="s.id" :value="s.id">local://{{ s.id }}　{{ s.name }}</option>
      </select>
      <Icon name="drop" />
    </label>
  </div>
  <div v-show="sessionStrip" class="session-strip strip" @mousedown.prevent>
    <button title="新建本地会话" aria-label="新建本地会话" @click="emit('create')"><Icon name="add-session" /></button>
    <span>要新建本地会话，请点击左侧按钮。当前仅回显输入。</span>
  </div>
</template>
