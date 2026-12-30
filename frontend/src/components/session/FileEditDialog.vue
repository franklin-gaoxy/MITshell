<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import DialogFrame from '../common/DialogFrame.vue'
import Icon from '../common/Icon.vue'
import { childPath, type BatchItem, type FileAction, type FilePort, type RemoteEntry } from '../../core/files'

const props = defineProps<{ id: string; port: FilePort; dir: string; action: FileAction; name: string; items: BatchItem[] }>()
const emit = defineEmits<{ close: []; done: [message: string]; moveMany: [target: string] }>()
const titles = { mkdir: '新建文件夹', rename: '重命名', move: '移动到' }
const moving = props.action === 'move'
const field = ref<HTMLInputElement>()
const input = ref(moving ? props.dir : props.name)
const current = ref('')
const folders = ref<RemoteEntry[]>([])
const busy = ref(false)
const error = ref('')
// 移动到已浏览的目录，输入路径后先确认其真实位置。
const invalid = computed(() => {
  const value = input.value
  if (busy.value || !value.trim()) return true
  if (!moving) return value === props.name || value === '.' || value === '..' || value.includes('/')
  return current.value !== value || value === props.dir || props.items.some(/* 禁止移入自己 */ item => {
    const src = childPath(props.dir, item.name)
    return item.directory && (value === src || value.startsWith(src + '/'))
  })
})

// 目标浏览与主列表相互独立，只有成功移动后才刷新原目录。
async function browse(path: string) {
  if (busy.value) return
  busy.value = true
  error.value = ''
  try {
    const list = await props.port.ListRemote(props.id, path)
    current.value = input.value = list.path
    folders.value = list.entries.filter(/* 排除文件与被移动的目录 */ entry =>
      entry.directory && !(list.path === props.dir && props.items.some(/* 排除所有源文件夹 */ item => item.name === entry.name)))
  } catch (e) { error.value = String(e) }
  finally { busy.value = false }
}

// 操作失败保留输入与原目录，允许更正重名或权限错误。
async function submit() {
  if (invalid.value) return
  if (moving && props.items.length > 1) return emit('moveMany', input.value)
  busy.value = true
  error.value = ''
  try {
    await props.port.ChangeRemote(props.id, props.action, props.dir, props.name, input.value)
    emit('done', moving ? '已移动到 ' + input.value : (props.action === 'mkdir' ? '已新建 ' : '已重命名为 ') + input.value)
  } catch (e) { error.value = String(e) }
  finally { busy.value = false }
}

onMounted(/* 改名时直接选中原名，移动时列出可选目录 */ () => {
  if (moving) void browse(props.dir)
  else field.value?.select()
})
</script>

<template>
  <DialogFrame class="file-edit" :title="titles[action]" @cancel="!busy && emit('close')">
    <div class="edit-body">
      <div class="source" :title="name ? childPath(dir, name) : dir">{{ items.length > 1 ? dir + '（已选 ' + items.length + ' 项）' : name ? childPath(dir, name) : dir }}</div>
      <form class="path" @submit.prevent="moving ? browse(input) : submit()">
        <button v-if="moving" type="button" :disabled="busy || !current || current === '/'" @click="browse(childPath(current, '..'))">上一级</button>
        <input ref="field" v-model="input" autofocus autocomplete="off" :disabled="busy"
          :aria-label="moving ? '目标目录' : '新名称'" :placeholder="moving ? '输入远端路径后按 Enter' : '请输入名称'">
        <button v-if="moving" type="submit" :disabled="busy">转到</button>
      </form>
      <div v-if="moving" class="destinations">
        <button v-for="entry in folders" :key="entry.name" :disabled="busy" :title="entry.name"
          @click="browse(childPath(current, entry.name))"><Icon name="ssh" /><span>{{ entry.name }}</span></button>
        <p v-if="!busy && current && !folders.length">无可进入的子目录</p>
      </div>
      <div v-if="error" role="alert">{{ error }}</div>
    </div>
    <footer>
      <button class="primary" :disabled="invalid" @click="submit">{{ moving ? '移动到此处' : '确定' }}</button>
      <button :disabled="busy" @click="emit('close')">取消</button>
    </footer>
  </DialogFrame>
</template>

<style scoped>
.edit-body { padding: var(--inset); overflow: auto }
.source { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; margin-bottom: var(--inset) }
.path { display: flex; align-items: center; gap: var(--gap) }
.path input { flex: 1; min-width: 0 }
.path button { height: var(--button); padding: 0 6px; border-color: var(--edge) }
.destinations { height: min(32vh, 216px); overflow: auto; background: var(--paper); border: 1px solid var(--edge); margin-top: var(--inset) }
.destinations button { width: 100%; height: var(--button); justify-content: flex-start; padding: 0 var(--gap) }
.destinations span { overflow: hidden; text-overflow: ellipsis }
.destinations p { text-align: center; color: var(--muted) }
[role=alert] { color: var(--danger); overflow-wrap: anywhere; margin-top: var(--inset) }
</style>
