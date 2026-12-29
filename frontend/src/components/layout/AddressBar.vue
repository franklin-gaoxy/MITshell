<script setup lang="ts">
import { useWorkspace, type Id } from '../../core/workspace'
import Icon from '../common/Icon.vue'
defineProps<{ address: boolean }>()
const ws = useWorkspace()
const emit = defineEmits<{ activate: [id: Id] }>()
</script>

<template>
  <div v-show="address" class="address strip">
    <label class="address-field" title="切换会话标签">
      <Icon name="local" />
      <select aria-label="会话地址" :disabled="!ws.active" :value="ws.active" @change="emit('activate', ($event.target as HTMLSelectElement).value)">
        <option v-if="!ws.active" value="">未连接</option>
        <option v-for="s in ws.sessions" :key="s.id" :value="s.id">{{ ws.address(s.id) }}　{{ s.name }}</option>
      </select>
      <Icon name="drop" />
    </label>
  </div>
</template>
