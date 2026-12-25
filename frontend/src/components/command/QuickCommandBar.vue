<script setup lang="ts">
import Icon from '../common/Icon.vue'
const emit = defineEmits<{ quick: [command: string] }>()
</script>

<template>
  <nav class="quick strip" aria-label="快速命令" @mousedown.prevent>
    <Icon name="quick-bar" /><span class="separator"></span>
    <button v-for="cmd in ['pwd', 'ls -la', 'df -h', 'whoami']" :key="cmd"
      :title="'快速命令 · ' + cmd" @click="emit('quick', cmd)">{{ cmd }}</button>
  </nav>
</template>
