<script setup lang="ts">
import { useWorkspace, type Id } from '../../core/workspace'
import Icon from '../common/Icon.vue'
defineProps<{ address: boolean; sessionStrip: boolean }>()
const ws = useWorkspace()
const emit = defineEmits<{ activate: [id: Id]; create: []; connect: [] }>()
</script>

<template>
  <div v-show="address" class="address strip" :class="{ compact: !sessionStrip }">
    <label class="address-field" title="切换已打开的会话">
      <Icon name="local" />
      <select aria-label="会话地址" :disabled="!ws.active" :value="ws.active" @change="emit('activate', ($event.target as HTMLSelectElement).value)">
        <option v-if="!ws.active" value="">未连接</option>
        <option v-for="s in ws.sessions" :key="s.id" :value="s.id">{{ ws.address(s.id) }}　{{ s.name }}</option>
      </select>
      <Icon name="drop" />
    </label>
  </div>
  <div v-show="sessionStrip" class="session-strip strip" @mousedown.prevent>
    <button title="新建 SSH 会话" aria-label="新建 SSH 会话" @click="emit('create')"><Icon name="add-session" /></button>
    <button title="SSH 会话管理器" aria-label="SSH 会话管理器" @click="emit('connect')"><Icon name="ssh" /></button>
    <span>{{ ws.connection(ws.active) }}　{{ ws.active ? ws.address(ws.active) : '请选择或新建 SSH 会话。' }}</span>
  </div>
</template>
