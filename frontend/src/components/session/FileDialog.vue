<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { usePreferences } from '../../core/settings'
import DialogFrame from '../common/DialogFrame.vue'
import Icon from '../common/Icon.vue'
import CatalogMenu from './CatalogMenu.vue'
import FileEditDialog from './FileEditDialog.vue'
import { useFileSelection } from '../../composables/useFileSelection'
import { childPath, fileSize, type BatchItem, type FileBatch, type FileAction, type FilePort, type ProgressListener, type RemoteEntry } from '../../core/files'

const props = defineProps<{
  id: string
  address: string
  port: FilePort
  subscribe: (fn: ProgressListener) => (() => void) | undefined
}>()
const emit = defineEmits<{ close: []; silence: [] }>()
const prefs = usePreferences()
const skipNext = ref(false)
const { id, port } = props
const dir = ref('')
const input = ref('')
const entries = ref<RemoteEntry[]>([])
const { selected, picked, marked, reset, select, selectAll, contextSelect, snapshot } = useFileSelection(entries)
const deleting = ref<FileBatch>()
const multiple = computed(/* 多项菜单的文字与可用性 */ () => picked.value.length > 1)
const menu = ref<{ x: number; y: number }>()
const edit = ref<{ action: FileAction; name: string; items: BatchItem[] }>()
const busy = ref('')
const stopping = ref(false)
const note = ref('')
const error = ref('')
const progress = ref<{ done: number; total: number }>()
// 路径编辑后必须先浏览成功，防止仍向上次目录传输。
const ready = computed(() => !!dir.value && dir.value === input.value && !busy.value && !edit.value && !deleting.value)
// 目录和普通文件均支持下载、改名和移动，不能操作设备和链接。
const operable = computed(() => ready.value && picked.value.length > 0)
const unsubscribe = props.subscribe(/* 只显示当前会话的传输进度 */ (target, done, total) => {
  if (id === target && busy.value && !stopping.value) progress.value = { done, total }
})

// 用户输入新路径、刷新及上传完成后都重新读取服务端的规范目录。
async function browse(path: string, result = '') {
  if (busy.value || edit.value || deleting.value) return
  menu.value = undefined
  busy.value = '正在读取目录…'
  error.value = ''
  note.value = result
  reset()
  input.value = path
  try {
    const files = await port.ListRemote(id, path)
    entries.value = files.entries
    dir.value = input.value = files.path
  } catch (e) {
    dir.value = ''
    entries.value = []
    error.value = stopping.value ? '已取消读取目录' : String(e)
  } finally {
    busy.value = ''
    stopping.value = false
  }
}

// 以已加载的路径和选中行生成远端地址。本地选择器取消时不报告成功。
async function transfer(upload: boolean, folder = false) {
  menu.value = undefined
  const file = selected.value
  if (!ready.value || (!upload && !operable.value)) return
  if (!upload && multiple.value) return batch({ action: 'download', dir: dir.value, items: snapshot() })
  const remote = upload ? dir.value : childPath(dir.value, file!.name)
  const recursive = upload ? folder : file?.directory
  busy.value = upload ? '正在上传…' : '正在下载…'
  note.value = error.value = ''
  let saved = ''
  try {
    let skipped = 0
    if (recursive) {
      const result = await port.TransferFolder(id, remote, upload)
      saved = result.name
      skipped = result.skipped
    } else saved = await port.TransferFile(id, remote, upload)
    if (saved) note.value = (upload ? '已上传 ' : '已下载 ') + saved +
      (skipped ? '，已跳过 ' + skipped + ' 个链接或特殊文件' : '')
  } catch (e) {
    error.value = (stopping.value ? '传输已取消' : String(e)) + '。中断时可能留下 .part 临时项。'
  } finally {
    progress.value = undefined
    busy.value = ''
    stopping.value = false
  }
  if (upload && saved) await browse(dir.value, note.value)
}

// 右键先锁定点击行；右键空白处不继承上次选中的对象。
function context(event: MouseEvent, entry?: RemoteEntry) {
  if (!ready.value) return
  contextSelect(entry)
  menu.value = { x: event.clientX, y: event.clientY }
}

// 编辑器只接收打开时的名称，避免后续选区变化影响操作。
function startEdit(action: FileAction, entry = selected.value) {
  menu.value = undefined
  if (!ready.value || (action === 'rename' && (!entry || entry !== selected.value))) return
  const items = action === 'mkdir' ? [] : snapshot()
  if (action !== 'mkdir' && !items.length) return
  edit.value = { action, name: items[0]?.name ?? '', items }
}

// 目录输入框保留文本全选。
function listKey(e: KeyboardEvent) {
  if (!ready.value || menu.value || e.isComposing || (e.target as Element).closest('input, textarea, [contenteditable]')) return
  if (e.ctrlKey && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'a') {
    e.preventDefault()
    selectAll()
  }
}

// 批量操作共用进度与取消入口。完成后报告失败项，不自动重试。
async function batch(request: FileBatch) {
  if (!ready.value || !request.items.length || request.dir !== dir.value) return
  const label = { download: '下载', move: '移动', delete: '删除' }[request.action]
  busy.value = '正在' + label + ' ' + request.items.length + ' 项…'
  note.value = error.value = ''
  try {
    const result = await port.BatchRemote(id, request)
    const errors = result.errors ?? []
    note.value = (result.canceled ? '已取消，' : '') + label + '完成 ' + result.done + '/' + request.items.length +
      (result.skipped ? '，跳过 ' + result.skipped + ' 个链接或特殊文件' : '') +
      (errors.length ? '。失败 ' + errors.length + ' 项：' + errors.join('；') : '')
  } catch (e) {
    note.value = String(e)
  } finally {
    progress.value = undefined
    busy.value = ''
    stopping.value = false
  }
  if (request.action !== 'download') await browse(request.dir, note.value)
}

// 移动时保留打开目录选择器时的目标。
function moveMany(target: string) {
  const items = edit.value?.items
  edit.value = undefined
  if (items) void batch({ action: 'move', dir: dir.value, items, target })
}

// 根据独立的远端删除偏好决定是否展示清单。两条路径都只操作点击时的快照。
function askDelete() {
  menu.value = undefined
  if (!operable.value) return
  skipNext.value = false
  const request: FileBatch = { action: 'delete', dir: dir.value, items: snapshot() }
  if (prefs.prompt('confirmDeleteRemote')) deleting.value = request
  else void batch({ ...request, confirmed: true })
}

// 先清除确认状态，重复点击不会二次提交。
function confirmDelete() {
  const request = deleting.value
  deleting.value = undefined
  if (!request) return
  if (skipNext.value) emit('silence')
  void batch({ ...request, confirmed: true })
}

// 成功后重新获取目录，不根据旧行号修改本地列表。
function edited(message: string) {
  edit.value = undefined
  void browse(dir.value, message)
}

// 文件操作完成前保留模态窗口，防止误把进行中的任务当作已结束。
async function cancel() {
  if (menu.value) { menu.value = undefined; return }
  if (!busy.value) return emit('close')
  if (stopping.value) return
  stopping.value = true
  try { await port.CancelTransfer(id) }
  catch (e) { stopping.value = false; error.value = String(e) }
}

// 双击文件夹进入，双击普通文件由本机另存为对话框确认下载。
function open(entry: RemoteEntry) {
  if (!ready.value) return
  menu.value = undefined
  reset(entry)
  if (entry.directory) void browse(childPath(dir.value, entry.name))
  else if (entry.regular) void transfer(false)
}

onMounted(/* 首次打开从登录目录开始 */ () => browse(''))
onBeforeUnmount(/* 解绑窗口级进度订阅 */ () => unsubscribe?.())
</script>

<template>
  <DialogFrame class="files" title="文件传输（SFTP）" @keydown="listKey" @cancel="cancel">
    <div class="file-tools">
      <button :disabled="!ready" @click="transfer(true)"><Icon name="upload" />上传文件…</button>
      <button :disabled="!ready" @click="transfer(true, true)"><Icon name="folders" />上传文件夹…</button>
      <button :disabled="!operable" @click="transfer(false)"><Icon name="download" />下载…</button>
      <button :disabled="!ready" @click="startEdit('mkdir')"><Icon name="new-folder" />新建文件夹</button>
      <span class="file-address" :title="address">{{ address }}</span>
    </div>
    <form class="file-path" @submit.prevent="browse(input)">
      <button type="button" :disabled="!!busy" @click="browse('')">主目录</button>
      <button type="button" title="上一级目录" aria-label="上一级目录" :disabled="!ready || dir === '/'" @click="browse(childPath(dir, '..'))"><Icon name="up" /></button>
      <input v-model="input" aria-label="远端目录" autocomplete="off" :disabled="!!busy" placeholder="输入远端目录后按 Enter">
      <button :disabled="!!busy" type="submit">{{ dir && input === dir ? '刷新' : '转到' }}</button>
    </form>
    <div class="file-list" @click.self="reset()" @contextmenu.prevent="context($event)" @scroll="menu = undefined">
      <div class="columns headings"><span>名称</span><span>大小</span><span>修改时间</span></div>
      <button v-for="entry in entries" :key="entry.name" class="columns" :title="entry.name"
        :disabled="!ready || (!entry.directory && !entry.regular)" :aria-pressed="marked.has(entry.name)"
        @contextmenu.stop.prevent="context($event, entry)" @keydown.f2.prevent="startEdit('rename', entry)"
        @click="select(entry, $event)" @dblclick="!$event.ctrlKey && !$event.shiftKey && open(entry)" @keydown.enter.prevent="open(entry)">
        <span class="file-label">
          <Icon :name="entry.directory ? 'ssh' : 'logs'" />
          <span class="file-name">{{ entry.name }}</span>
        </span>
        <span>{{ entry.directory ? '文件夹' : entry.regular ? fileSize(entry.size) : '特殊文件' }}</span>
        <span>{{ entry.modified ? new Date(entry.modified).toLocaleString() : '' }}</span>
      </button>
      <p v-if="!entries.length && ready">此目录为空</p>
    </div>
    <CatalogMenu v-if="menu" :x="menu.x" :y="menu.y" aria-label="文件操作" @close="menu = undefined">
      <template v-if="picked.length">
        <button v-if="selected?.directory" @click="open(selected)"><i><Icon name="ssh" /></i>打开</button>
        <button :disabled="!operable" @click="transfer(false)"><i><Icon name="download" /></i>{{ multiple ? '批量下载…' : '下载…' }}</button>
        <hr>
        <button :disabled="!operable" @click="startEdit('move')"><i><Icon name="folders" /></i>{{ multiple ? '批量移动到…' : '移动到…' }}</button>
        <button v-if="!multiple" :disabled="!operable" @click="startEdit('rename')"><i><Icon name="style-edit" /></i>重命名<span>F2</span></button>
        <button :disabled="!operable" @click="askDelete"><i />{{ multiple ? '批量删除…' : '删除…' }}</button>
        <hr>
      </template>
      <button @click="startEdit('mkdir')"><i><Icon name="new-folder" /></i>新建文件夹…</button>
      <button @click="transfer(true)"><i><Icon name="upload" /></i>上传文件…</button>
      <button @click="transfer(true, true)"><i><Icon name="folders" /></i>上传文件夹…</button>
      <hr>
      <button @click="browse(dir)"><i />刷新</button>
    </CatalogMenu>
    <footer>
      <span v-if="picked.length">已选 {{ picked.length }} 项</span>
      <div class="feedback" role="status">
        <span v-if="error" role="alert">{{ note }} {{ error }}</span>
        <template v-else-if="progress">
          <progress :value="progress.done" :max="progress.total" />
          {{ stopping ? '正在取消…' : busy }} {{ fileSize(progress.done) }} / {{ fileSize(progress.total) }}
        </template>
        <template v-else>{{ stopping ? '正在取消…' : busy || note || 'Ctrl 多选，Shift 连选，Ctrl+A 全选，右键操作。' }}</template>
      </div>
      <button :disabled="stopping" @click="cancel">{{ busy ? '取消操作' : '关闭' }}</button>
    </footer>
  </DialogFrame>
  <FileEditDialog v-if="edit" :id="id" :port="port" :dir="dir" v-bind="edit" @done="edited" @move-many="moveMany" @close="edit = undefined" />
  <DialogFrame v-if="deleting" class="delete-files" title="确认删除远端项目" @cancel="deleting = undefined">
    <div class="message">
      <div>{{ address }}</div>
      <div>目录 {{ deleting.dir }}</div>
      <p>确定永久删除以下 {{ deleting.items.length }} 项吗？文件夹内的全部内容也会删除，无法撤销。</p>
      <ul><li v-for="item in deleting.items" :key="item.name">{{ item.name }}{{ item.directory ? '/' : '' }}</li></ul>
    </div>
    <footer>
      <label class="remember-paste"><input type="checkbox" v-model="skipNext" :disabled="prefs.saving || prefs.readOnly">不再确认永久删除远端项目</label>
      <button class="remove" @click="confirmDelete">确认删除</button>
      <button class="primary" autofocus @click="deleting = undefined">取消</button>
    </footer>
  </DialogFrame>
</template>

<style scoped>
.delete-files li { unicode-bidi: isolate; white-space: break-spaces }
.delete-files ul { margin: 0; padding: var(--gap) var(--inset); list-style: none; max-height: 32vh; overflow: auto; background: var(--paper); border: 1px solid var(--line) }
.delete-files .remove { color: var(--danger) }
dialog.files { width: min(690px, 96vw); height: min(480px, 94dvh) }
.file-tools, .file-path { display: flex; align-items: center; gap: var(--gap); padding: var(--gap) var(--inset) }
.file-tools button, .file-path button { flex: none; height: var(--button); gap: var(--gap); padding: 0 6px }
.file-tools { flex-wrap: wrap; border-bottom: 1px solid var(--line) }
.file-address { flex: 1; text-align: right; min-width: 0; margin-left: auto; color: var(--muted); overflow: hidden; text-overflow: ellipsis; white-space: nowrap }
.file-path input { flex: 1; min-width: 0; height: var(--button); padding: 0 var(--gap); border: 1px solid var(--edge); background: var(--paper) }
.file-list { flex: 1; min-height: 0; overflow: auto; background: var(--paper); border: 1px solid var(--edge); margin: 0 var(--inset) var(--inset) }
/* 表头和按钮使用同一边框及列间距，避免公共按钮间距挤偏数据列。 */
.columns {
  display: grid; grid-template-columns: minmax(140px, 1fr) 92px 160px; grid-template-rows: minmax(0, 1fr);
  align-items: center; gap: 0; box-sizing: border-box; border: 1px solid transparent;
  height: var(--button); min-width: 394px; width: 100%; padding: 0; text-align: left; background: var(--paper);
}
.columns > span { padding: 0 6px }
.columns > span, .file-name { min-width: 0; white-space: nowrap; overflow: hidden; text-overflow: ellipsis }
.file-label { display: flex; align-items: center; gap: var(--gap) }
.columns[aria-pressed=true] { background: var(--selected); color: var(--text) }
.headings { position: sticky; top: 0; border-bottom: 1px solid var(--line) }
.headings span + span { box-shadow: inset 1px 0 var(--line) }
.file-list p { text-align: center; color: var(--muted) }
.feedback { flex: 1; min-width: 0; max-height: 64px; overflow: auto; overflow-wrap: anywhere }
.feedback progress { width: 30%; margin-right: var(--gap); vertical-align: middle }
.feedback [role=alert] { color: var(--danger) }
</style>
