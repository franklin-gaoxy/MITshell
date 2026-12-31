<script setup lang="ts">
import { ref, onMounted, onBeforeUnmount } from 'vue'
import DialogFrame from '../common/DialogFrame.vue'
import type { FilePort, EditInfo } from './files'
import { childPath } from './files'

const props = defineProps<{ id: string; dir: string; name: string; address: string; port: FilePort }>()
const emit = defineEmits<{ close: []; opened: [note: string] }>()
const kind = ref('notepad++')
const auto = ref(false)
const exe = ref('')
const error = ref('')
const busy = ref(false)
const jobs = ref<EditInfo[]>([])
let timer: ReturnType<typeof setInterval>
let version = 0

// 只轮询当前连接的编辑状态，文件变更和回传由宿主负责。
async function refresh() {
  const request = ++version
  try {
    const list = await props.port.ListRemoteEdits(props.id)
    if (request === version) jobs.value = list ?? []
  } catch (e) { error.value = String(e) }
}
onMounted(() => { void refresh(); timer = setInterval(refresh, 2000) })
onBeforeUnmount(() => clearInterval(timer))

// 编辑器由宿主查找或通过原生选择器选定，只以参数形式打开工作副本。
async function act(action: 'open' | 'pick' | 'stop', remote = '') {
  if (busy.value) return
  busy.value = true
  error.value = ''
  try {
    if (action === 'stop') {
      await props.port.StopRemoteEdit(props.id, remote)
      await refresh()
    } else if (action === 'pick') {
      exe.value = await props.port.PickEditor() || exe.value
    } else {
      const info = await props.port.EditRemote(props.id, props.dir, props.name, kind.value, auto.value)
      emit('opened', '正在编辑 ' + info.remote + '，可在“编辑任务”中停止同步')
      emit('close')
    }
  } catch (e) { error.value = String(e) }
  finally { busy.value = false }
}
</script>

<template>
  <DialogFrame class="remote-editor" :title="name ? '使用本地编辑器打开' : '编辑任务'" @cancel="!busy && emit('close')">
    <div class="message">
      <div>{{ address }}</div>
      <fieldset v-if="name" :disabled="busy">
        <legend>{{ childPath(dir, name) }}</legend>
        <label>编辑器
          <select v-model="kind" aria-label="编辑器">
            <option value="notepad++">Notepad++</option>
            <option value="code">Visual Studio Code</option>
            <option value="custom">自定义编辑器</option>
          </select>
        </label>
        <label v-if="kind === 'custom'"><input readonly :value="exe" placeholder="选择编辑器 EXE"><button @click="act('pick')">浏览…</button></label>
        <label>保存时
          <select v-model="auto" aria-label="保存时">
            <option :value="false">询问是否上传</option><option :value="true">自动上传</option>
          </select>
        </label>
        仅支持 32 MiB 以内的普通文件。远程文件发生变化时停止回传，保留本地副本。
      </fieldset>
      <fieldset v-else>
        <legend>当前连接的编辑任务</legend>
        <div v-if="!jobs.length">暂无编辑任务。右键单个远程文件可选择本地编辑器。</div>
        <div v-for="job in jobs" :key="job.remote" class="job">
          <button :disabled="busy" @click="act('stop', job.remote)">停止同步</button>
          <b>{{ job.remote }}</b> · {{ job.auto ? '自动上传' : '上传前询问' }} · {{ job.status }}
          <input readonly :value="job.local" aria-label="本地工作副本" @focus="($event.target as HTMLInputElement).select()">
        </div>
      </fieldset>
      关闭编辑器或文件传输窗口后仍会监听保存。停止同步或断开连接后，工作副本保留在数据目录的 temp/remote-edit 下。
      <div v-if="error" role="alert">{{ error }}</div>
    </div>
    <footer>
      <button v-if="name" class="primary" :disabled="busy || (kind === 'custom' && !exe)" @click="act('open')">{{ busy ? '请稍候…' : '打开' }}</button>
      <button :disabled="busy" @click="emit('close')">{{ name ? '取消' : '关闭' }}</button>
    </footer>
  </DialogFrame>
</template>
<style scoped>
.remote-editor { width: min(540px, 95vw) }
.message { overflow: auto; overflow-wrap: anywhere }
fieldset { min-width: 0; margin: var(--gap) 0; padding: var(--inset); border: 1px solid var(--line) }
label { display: flex; gap: var(--gap); align-items: center; margin-bottom: var(--gap) }
input, select { flex: 1; min-width: 0; height: var(--button) }
.job + .job { margin-top: var(--gap); border-top: 1px solid var(--line); padding-top: var(--gap) }
.job button { float: right }
.job input { width: 100%; margin-top: var(--gap) }
[role=alert] { color: var(--danger) }
</style>
