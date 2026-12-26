<script setup lang="ts">
import { computed, ref, watchPostEffect } from 'vue'
import { useWorkspace, type Id } from '../../core/workspace'
import DialogFrame from '../common/DialogFrame.vue'
import Icon from '../common/Icon.vue'
import logo from '../../../../logo.svg'

const emit = defineEmits<{ cancel: []; choose: [id: Id] }>()
const ws = useWorkspace()
const query = ref('')
const selected = ref(ws.active)
// 仅检索当前窗口中已经存在的运行会话。
const rows = computed(() => {
  const key = query.value.trim().toLowerCase()
  return ws.sessions.filter(/* 名称与地址均可匹配 */ s => (s.name + ' ' + ws.address(s.id)).toLowerCase().includes(key))
})
// 过滤后不允许激活隐藏的旧选中项。
const choice = computed(() => rows.value.find(/* 保留仍可见的选中项 */ s => s.id === selected.value) ?? rows.value[0])
// 长列表中跟随键盘选择滚动，不把焦点移出搜索框。
watchPostEffect(() => {
  if (choice.value) document.querySelector('.session-table [aria-selected=true]')?.scrollIntoView({ block: 'nearest' })
})
// 上下键只移动选择，确认后才切换目标。
function step(e: KeyboardEvent, delta: number) {
  if (e.isComposing || e.keyCode === 229) return
  e.preventDefault()
  const index = rows.value.indexOf(choice.value)
  selected.value = rows.value[index + delta]?.id ?? selected.value
}
// 组合输入或按键自动重复期间不切换。
function confirm(e: KeyboardEvent) {
  if (choice.value && !e.isComposing && e.keyCode !== 229 && !e.repeat) {
    e.preventDefault()
    emit('choose', choice.value.id)
  }
}
</script>

<template>
  <DialogFrame title="已打开的会话" class="session-list" @cancel="emit('cancel')">
    <label class="session-search">
      当前窗口（{{ rows.length }}）
      <input v-model="query" autofocus type="search" placeholder="搜索名称或地址" aria-label="搜索会话"
        @keydown.enter="confirm" @keydown.up="step($event, -1)" @keydown.down="step($event, 1)">
      <Icon name="search" />
    </label>
    <div class="session-table">
      <table>
        <thead><tr><th>名称</th><th>地址</th><th>类型</th><th>窗格</th></tr></thead>
        <tbody>
          <tr v-for="s in rows" :key="s.id" :aria-selected="s.id === choice?.id"
            @click="selected = s.id" @dblclick="emit('choose', s.id)">
            <td><img :src="logo" alt="">{{ s.name }}</td><td>{{ ws.address(s.id) }}</td><td>{{ ws.connection(s.id) }}</td><td>{{ s.pane + 1 }}</td>
          </tr>
        </tbody>
      </table>
      <div v-if="!rows.length" class="message">没有匹配的会话</div>
    </div>
    <footer>
      <button class="primary" :disabled="!choice" @click="emit('choose', choice.id)">切换</button>
      <button @click="emit('cancel')">关闭</button>
    </footer>
  </DialogFrame>
</template>
