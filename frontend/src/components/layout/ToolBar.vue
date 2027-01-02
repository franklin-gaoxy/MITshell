<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, watch } from 'vue'
import Icon from '../common/Icon.vue'
import { actions, type Action } from '../../core/actions'
const props = defineProps<{
  open?: string
  hint: (action: Action) => string
  disabled: (action: Action) => boolean
  pressed: (action: Action) => boolean | undefined
}>()
const emit = defineEmits<{
  run: [action: Action]
  show: [title: string, anchor: HTMLElement, items: (Action | null)[], properties?: boolean]
}>()
const groups: Action[][] = [
  ['new-tab', 'ssh'], ['disconnect', 'reconnect'], ['session-properties'], ['find'], ['files'],
  ['dup-tab', 'new-window'], ['settings'],
  ['copy', 'paste'], ['fullscreen'], ['keys', 'mouse', 'compose-pane', 'quick-bar'],
  ['split-right', 'split-down', 'merge'],
]
// 分组箭头只列出已有动作，沿用主菜单的可用条件和焦点恢复。
const more: Partial<Record<Action, { title: string; items: (Action | null)[] }>> = {
  ssh: { title: '会话操作', items: ['new-tab', 'ssh', null, 'dup-tab', 'close-tab'] },
  'session-properties': { title: '选择会话属性', items: ['session-properties', 'default-properties'] },
  settings: { title: '设置类别', items: ['settings', 'mouse', 'keys'] },
  'quick-bar': { title: '显示与隐藏', items: ['address', 'status', null, 'session-sidebar', 'compose-pane', 'quick-bar'] },
  merge: { title: '窗格布局', items: ['split', null, 'split-right', 'split-down', 'merge'] },
}
// 工具提示使用短名称，菜单保留完整动作名称。
const labels: Partial<Record<Action, string>> = {
  'new-tab': '新建会话', ssh: '打开会话管理器', disconnect: '断开连接',
  reconnect: '连接（重新连接当前会话）', 'session-properties': '当前会话属性', find: '搜索终端文本',
  files: '文件上传与下载（SFTP）',
}
const tip = ref<{ text: string; left: number; top: number }>()
let timer: number | undefined
// 禁用的按钮也由外层接收悬停，不依赖宿主是否显示原生提示。
function hover(event: PointerEvent, text: string) {
  hide()
  if (props.open || event.buttons) return
  const el = event.currentTarget as HTMLElement
  timer = window.setTimeout(/* 在显示时读取位置，适应窗口缩放 */ () => {
    const { left, bottom } = el.getBoundingClientRect()
    if (bottom) tip.value = { text, left, top: bottom + 5 }
  }, 380)
}
// 离开、操作或切换窗口时立即撤销提示。
function hide() {
  window.clearTimeout(timer)
  tip.value = undefined
}
watch(/* 展开菜单后关闭提示 */ () => props.open, hide)
onMounted(/* 切换窗口时清除悬浮层 */ () => window.addEventListener('blur', hide))
onBeforeUnmount(/* 清理延时和窗口监听 */ () => { hide(); window.removeEventListener('blur', hide) })
// 提示中显示用户实际设置的快捷键。
function description(action: Action) {
  return [labels[action] ?? actions[action].label, props.hint(action)].filter(Boolean).join('　')
}
// 分离箭头菜单与主按钮动作。
function show(action: Action, event: MouseEvent) {
  const menu = more[action]
  const arrow = event.currentTarget as HTMLElement
  const properties = action === 'session-properties'
  const anchor = properties ? arrow.previousElementSibling as HTMLElement : arrow
  if (menu) emit('show', menu.title, anchor, menu.items, properties)
}
</script>

<template>
  <nav class="toolbar strip" aria-label="工具栏" @mousedown.prevent @pointerdown="hide" @scroll="hide">
    <template v-for="(group, index) in groups" :key="index">
      <span v-if="index" class="separator"></span>
      <template v-for="action in group" :key="action">
        <span class="tool-item" @pointerenter="hover($event, description(action))" @pointerleave="hide">
          <button :aria-label="labels[action] ?? actions[action].label" :aria-description="description(action)"
            :disabled="disabled(action)" :aria-pressed="pressed(action)" @click="emit('run', action)">
            <Icon :name="action" />
          </button>
        </span>
        <button v-if="more[action]" class="tool-arrow" :aria-label="more[action]?.title"
          @pointerenter="hover($event, more[action]!.title)" @pointerleave="hide"
          aria-haspopup="menu" :aria-expanded="open === more[action]?.title" @click="show(action, $event)">
          <Icon name="drop" />
        </button>
      </template>
    </template>
    <span v-if="tip" role="tooltip" :style="{ '--left': tip.left + 'px', top: tip.top + 'px' }">{{ tip.text }}</span>
  </nav>
</template>

<style scoped>
.tool-item { display: inline-flex; flex: none }
.tool-item button:disabled { pointer-events: none }
[role=tooltip] {
  position: fixed;
  pointer-events: none;
  z-index: 12;
  left: var(--left);
  translate: min(0px, 100vw - 100% - var(--left)) 0;
  background: var(--paper);
  color: var(--text);
  border: 1px solid var(--edge);
  padding: 3px 6px;
  white-space: nowrap;
  box-shadow: 1px 2px 3px #0002;
}
</style>
