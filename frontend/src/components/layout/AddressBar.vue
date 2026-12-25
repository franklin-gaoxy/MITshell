<script setup lang="ts">
import { useWorkspace, type Id } from '../../core/workspace'
import Icon from '../common/Icon.vue'
const ws = useWorkspace()
const emit = defineEmits<{ activate: [id: Id] }>()
</script>

<template>
  <label class="address strip" title="切换已打开的本地会话">
    <Icon name="terminal" />
    <select aria-label="会话地址" :value="ws.active" @change="emit('activate', ($event.target as HTMLSelectElement).value)">
      <option v-for="s in ws.sessions" :key="s.id" :value="s.id">local://{{ s.id }}　{{ s.name }}</option>
    </select>
  </label>
</template>
