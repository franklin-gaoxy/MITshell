<script setup lang="ts">
import Icon from '../common/Icon.vue'
import { actions, type Action } from '../../core/actions'
defineProps<{
  hint: (action: Action) => string
  disabled: (action: Action) => boolean
  pressed: (action: Action) => boolean | undefined
}>()
const emit = defineEmits<{ run: [action: Action] }>()
const groups: Action[][] = [
  ['new-tab', 'dup-tab', 'new-window'], ['copy', 'paste'], ['settings'],
  ['split-right', 'split-down', 'merge'], ['fullscreen'], ['quick-bar', 'compose-pane'],
]
</script>

<template>
  <nav class="toolbar strip" aria-label="工具栏" @mousedown.prevent>
    <template v-for="(group, index) in groups" :key="index">
      <span v-if="index" class="separator"></span>
      <button v-for="action in group" :key="action" :aria-label="actions[action].label"
        :title="[actions[action].label, hint(action)].filter(Boolean).join('　')"
        :disabled="disabled(action)" :aria-pressed="pressed(action)" @click="emit('run', action)">
        <Icon :name="action" />
      </button>
    </template>
  </nav>
</template>
