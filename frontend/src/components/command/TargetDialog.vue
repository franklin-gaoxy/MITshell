<script setup lang="ts">
import { computed, ref } from 'vue'
import { useWorkspace, type Id } from '../../core/workspace'
import type { Request } from '../../composables/useCommands'
import DialogFrame from '../common/DialogFrame.vue'

const props = defineProps<{ request: Request }>()
const emit = defineEmits<{ cancel: []; send: [ids: Id[], selected: boolean, enter: boolean] }>()
const ws = useWorkspace()
// 只列打开对话框时本窗口已存在的会话。新增标签不会悄悄加入。
const choices = ws.sessions.map(/* 保存目标名称与 ID */ s => ({ id: s.id, name: s.name }))
const live = (id: Id) => !!ws.session(id)?.connected
const current = ws.active
const ids = ref<Id[]>(live(current) ? [current] : [])
const selected = ref(!!props.request.selection)
const enter = ref(props.request.execute)
// 保留勾选顺序，失效项需用户明确处理。
const invalid = computed(() => !ids.value.length || ids.value.some(/* 确认仍存在 */ id => !live(id)))
// 全选只包含仍存活的原窗口会话。
function all() {
  ids.value = choices.filter(/* 剔除已关闭项 */ s => live(s.id)).map(/* 记录运行 ID */ s => s.id)
}
</script>

<template>
  <DialogFrame class="command-dialog targets" title="发送到" @cancel="emit('cancel')">
    <div class="command-body">
      <div class="command-row">
        <b>本窗口 · 已选 {{ ids.length }} / {{ choices.length }}</b><span class="spacer" />
        <button :disabled="!live(current)" @click="ids = [current]">仅当前</button><button @click="all">全部</button>
        <button @click="ids = []">清空选择</button>
      </div>
      <div class="command-list">
        <label v-for="s in choices" :key="s.id" :class="{ picked: ids.includes(s.id) }">
          <input type="checkbox" v-model="ids" :value="s.id" :disabled="!live(s.id)">
          {{ s.name }}{{ current === s.id ? '（当前）' : '' }}
          <small>{{ ws.connection(s.id) }}　{{ ws.address(s.id) }}</small>
        </label>
      </div>
      <div class="command-row">
        <template v-if="request.source === 'composer'">
          <label><input type="radio" v-model="selected" :value="false">全文</label>
          <label><input type="radio" v-model="selected" :value="true" :disabled="!request.selection">选区</label>
        </template>
        <span class="spacer" />
        <label><input type="checkbox" v-model="enter">发送并回车</label>
      </div>
      <pre class="command-preview">{{ selected ? request.selection : request.text }}</pre>
      <small>仅本次发送有效。多行或多目标会再确认一次。</small>
    </div>
    <footer>
      <button :disabled="invalid" @click="emit('send', [...ids], selected, enter)">发送</button>
      <button class="primary" autofocus @click="emit('cancel')">取消</button>
    </footer>
  </DialogFrame>
</template>
