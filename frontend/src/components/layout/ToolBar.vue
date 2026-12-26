<script setup lang="ts">
import Icon from '../common/Icon.vue'
import { actions, type Action } from '../../core/actions'
defineProps<{
  open?: string
  hint: (action: Action) => string
  disabled: (action: Action) => boolean
  pressed: (action: Action) => boolean | undefined
}>()
const emit = defineEmits<{
  run: [action: Action]
  show: [title: string, anchor: HTMLElement, items: (Action | null)[]]
}>()
const groups: Action[][] = [
  ['new-tab', 'ssh', 'sessions'], ['dup-tab', 'new-window'], ['settings'],
  ['copy', 'paste'], ['fullscreen'], ['keys', 'mouse', 'compose-pane', 'quick-bar'],
  ['split-right', 'split-down', 'merge'],
]
// 分组箭头只列出已有动作，沿用主菜单的可用条件和焦点恢复。
const more: Partial<Record<Action, { title: string; items: (Action | null)[] }>> = {
  sessions: { title: '会话操作', items: ['new-tab', 'dup-tab', 'sessions', 'disconnect', 'reconnect', null, 'close-tab'] },
  settings: { title: '设置类别', items: ['settings', 'mouse', 'keys'] },
  'quick-bar': { title: '显示与隐藏', items: ['address', 'session-strip', 'status', null, 'compose-pane', 'quick-bar'] },
  merge: { title: '窗格布局', items: ['split', null, 'split-right', 'split-down', 'merge'] },
}
// 以下拉按钮左下角为基准定位菜单。
function show(action: Action, event: MouseEvent) {
  const menu = more[action]
  if (menu) emit('show', menu.title, event.currentTarget as HTMLElement, menu.items)
}
</script>

<template>
  <nav class="toolbar strip" aria-label="工具栏" @mousedown.prevent>
    <template v-for="(group, index) in groups" :key="index">
      <span v-if="index" class="separator"></span>
      <template v-for="action in group" :key="action">
        <button :aria-label="actions[action].label"
          :title="[actions[action].label, hint(action)].filter(Boolean).join('　')"
          :disabled="disabled(action)" :aria-pressed="pressed(action)" @click="emit('run', action)">
          <Icon :name="action" />
        </button>
        <button v-if="more[action]" class="tool-arrow" :title="more[action]?.title"
          aria-haspopup="menu" :aria-expanded="open === more[action]?.title" @click="show(action, $event)">
          <Icon name="drop" />
        </button>
      </template>
    </template>
  </nav>
</template>
