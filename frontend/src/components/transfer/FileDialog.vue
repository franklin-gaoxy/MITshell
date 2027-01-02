<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { usePreferences } from '../../core/settings'
import DialogFrame from '../common/DialogFrame.vue'
import Icon from '../common/Icon.vue'
import CatalogMenu from '../session/CatalogMenu.vue'
import LocalAddress from './LocalAddress.vue'
import FileList from './FileList.vue'
import RemoteEditor from './RemoteEditor.vue'
import type { QueueAction, TransferRow } from './useTransferQueue'
import TransferQueue from './TransferQueue.vue'
import { useDualTransfer } from './useDualTransfer'
import FileEditDialog from './FileEditDialog.vue'
import { useFileSelection } from './useFileSelection'
import { childPath, type BatchItem, type FileBatch, type FileAction, type FilePort, type ProgressListener, type RemoteEntry } from './files'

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
const menu = ref<{ x: number; y: number; local?: boolean }>()
const edit = ref<{ action: FileAction; name: string; items: BatchItem[] }>()
const busy = ref('')
const stopping = ref(false)
const note = ref('')
const error = ref('')
const editor = ref<string>()
const activeLocal = ref(false)
const { local, localPath, currentPath, drives, showComputer, control, controlling, wakeQueue, localError, selection, queue, run, listLocal } = useDualTransfer(id, port, props.subscribe, dir, busy, stopping, note, error)
const { marked: localMarked, picked: localPicked } = selection
const { rows } = queue
// 路径编辑后必须先浏览成功，防止仍向上次目录传输。
const localDirty = computed(() => localPath.value !== currentPath.value)
const ready = computed(() => !localDirty.value && editor.value === undefined && !!dir.value && dir.value === input.value && !busy.value && !edit.value && !deleting.value)
// 目录和普通文件均支持下载、改名和移动，不能操作设备和链接。
const operable = computed(() => ready.value && picked.value.length > 0)
// 本地主目录与远端登录目录分别读取，避免争用同一传输槽。
async function initialize() {
  await browse('')
  await listLocal('home')
}

// 快照目录和当前选区，只有双栏传输才使用已浏览的本机目录。
async function direct(upload: boolean, single?: RemoteEntry) {
  menu.value = undefined
  if (!ready.value || !local.value) return
  const source = single ? [single] : [...(upload ? localPicked.value : picked.value)]
  if (await run(upload, source)) await browse(dir.value, note.value)
}

// 本地双击只进入文件夹或上传普通文件，绝不执行本地文件。
function openLocal(entry: RemoteEntry) {
  menu.value = undefined
  if (busy.value) return
  selection.reset(entry)
  if (entry.directory) void listLocal('enter', entry.name)
  else if (entry.regular) void direct(true, entry)
}

// 在左侧打开菜单时不改变远端选区。
function localContext(event: MouseEvent, entry?: RemoteEntry) {
  if (busy.value || !local.value) return
  selection.contextSelect(entry)
  menu.value = { x: event.clientX, y: event.clientY, local: true }
}

// 重试必须仍在原目录中，不按行号查找，也不在切换目录后悄悄换目标。
async function operate(action: QueueAction, task: TransferRow) {
  if (action !== 'retry') return control(action, task)
  if (!ready.value) return
  if (dir.value !== task.remote || (task.local && task.local !== local.value?.path)) {
    error.value = '请先返回任务原来的本地和远程目录再重试'
    return
  }
  if (task.items) return batch({ action: 'download', dir: task.remote, items: task.items })
  if (!task.local && task.upload) return transfer(true, task.folder)
  const source = task.upload ? local.value?.entries : entries.value
  const entry = source?.find(item => item.name === task.name && item.directory === task.folder && (item.directory || item.regular))
  if (!entry) { error.value = '找不到原文件或文件夹，请刷新目录后重试'; return }
  if (task.local) return direct(task.upload, entry)
  reset(entry)
  return transfer(false)
}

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

// 路径栏和列表首行都以当前已加载的远程目录为准。
function up() {
  if (ready.value && dir.value !== '/') void browse(childPath(dir.value, '..'))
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
  const [task] = queue.enqueue([upload ? { name: folder ? '上传文件夹' : '上传文件', size: 0, directory: folder } : file!], upload, '', dir.value)
  queue.begin(task, true)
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
    error.value = (stopping.value || task.state === '已取消' ? '传输已取消' : String(e)) + '。中断时可能留下 .part 临时项。'
  } finally {
    if (saved) task.name = saved
    queue.finish(saved ? '已完成' : stopping.value || !error.value ? '已取消' : '失败', error.value || note.value)
    busy.value = ''
    stopping.value = false
  }
  if (upload && saved) await browse(dir.value, note.value)
  if (!upload && saved && local.value) await listLocal('refresh')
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
    if ((e.target as Element).closest('.local') || (activeLocal.value && !(e.target as Element).closest('.remote'))) selection.selectAll()
    else selectAll()
  }
}

// 批量操作共用进度与取消入口。完成后报告失败项，不自动重试。
async function batch(request: FileBatch) {
  if (!ready.value || !request.items.length || request.dir !== dir.value) return
  const label = { download: '下载', move: '移动', delete: '删除' }[request.action]
  busy.value = '正在' + label + ' ' + request.items.length + ' 项…'
  note.value = error.value = ''
  if (request.action === 'download') {
    const [task] = queue.enqueue([{ name: '批量下载 ' + request.items.length + ' 项（当前项进度）', size: 0, directory: true }], false, '', request.dir)
    task.items = request.items
    queue.begin(task, true)
  }
  try {
    const result = await port.BatchRemote(id, request)
    const errors = result.errors ?? []
    note.value = (result.canceled ? '已取消，' : '') + label + '完成 ' + result.done + '/' + request.items.length +
      (result.skipped ? '，跳过 ' + result.skipped + ' 个链接或特殊文件' : '') +
      (errors.length ? '。失败 ' + errors.length + ' 项：' + errors.join('；') : '')
    if (request.action === 'download') queue.finish(result.canceled ? '已取消' : errors.length ? '部分完成' : '已完成', note.value)
  } catch (e) {
    if (request.action === 'download') queue.finish(stopping.value ? '已取消' : '失败', String(e))
    note.value = String(e)
  } finally {
    busy.value = ''
    stopping.value = false
  }
  if (request.action !== 'download') await browse(request.dir, note.value)
  else if (local.value) await listLocal('refresh')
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
  if (stopping.value || controlling.value) return
  stopping.value = true
  try { await port.CancelTransfer(id); wakeQueue() }
  catch (e) { stopping.value = false; error.value = String(e) }
}

// 双击文件夹进入，双击普通文件下载至左侧，无法浏览本地目录时使用另存为。
function open(entry: RemoteEntry) {
  if (!ready.value) return
  menu.value = undefined
  reset(entry)
  if (entry.directory) void browse(childPath(dir.value, entry.name))
  else if (entry.regular) {
    if (local.value) void direct(false, entry)
    else void transfer(false)
  }
}

onMounted(initialize)
</script>

<template>
  <DialogFrame class="files" title="文件传输（SFTP）" @keydown="listKey" @cancel="cancel">
    <div class="file-tools">
      <button :disabled="!ready" @click="transfer(true)" title="从系统窗口选择文件上传"><Icon name="upload" />上传文件…</button>
      <button :disabled="!ready" @click="transfer(true, true)" title="从系统窗口选择文件夹上传"><Icon name="folders" />上传文件夹…</button>
      <button :disabled="!operable" @click="transfer(false)" title="选择其他下载位置"><Icon name="download" />下载…</button>
      <i class="separator"></i>
      <button :disabled="!ready" @click="startEdit('mkdir')" title="在远程目录中新建文件夹"><Icon name="new-folder" />新建文件夹</button>
      <button :disabled="!!busy" @click="editor = ''" title="查看工作副本或停止同步"><Icon name="style-edit" />编辑任务…</button>
    </div>
    <div class="panes">
      <section class="pane local" aria-label="本地文件" :class="{active: activeLocal}" @focusin="activeLocal = true" @pointerdown="activeLocal = true">
        <div class="pane-name">
          <span><Icon name="local" />本地</span>
          <button :disabled="!ready || !localPicked.length" @click="direct(true)" title="上传选中项到远程目录">上传到远程 →</button>
        </div>
        <div class="local-path">
          <button :disabled="!!busy" @click="listLocal('home')" title="本地用户主目录">主目录</button>
          <button :disabled="!!busy || !local" @click="listLocal('up')" title="本地上一级目录" aria-label="本地上一级目录"><Icon name="up" /></button>
          <LocalAddress v-model="localPath" :current="currentPath" :disabled="!!busy" :port="port"
            @go="listLocal('path', $event)" @computer="showComputer" />
          <button :disabled="!!busy" @click="listLocal('choose')" title="选择本地目录或切换磁盘" aria-label="选择本地目录"><Icon name="ssh" /></button>
          <button :disabled="!!busy || (!local && !drives && !localDirty)" @click="localDirty ? listLocal('path', localPath) : listLocal('refresh')">{{ localDirty ? '转到' : '刷新' }}</button>
        </div>
        <div v-if="localError" class="list-error" role="alert">{{ localError }}</div>
        <div v-if="drives" class="drive-list" aria-label="此电脑">
          <div>设备和驱动器</div>
          <button v-for="drive in drives" :key="drive.path" :title="drive.path" :disabled="!!busy"
            @click="listLocal('path', drive.path)"><Icon name="drive" />{{ drive.name }}</button>
          <p v-if="!drives.length">没有可用的本地驱动器</p>
        </div>
        <FileList v-else local :key="local?.path" :entries="local?.entries ?? []" :marked="localMarked" :ready="!!local && !busy && !localDirty"
          @choose="selection.select" @open="openLocal" @context="localContext" @clear="selection.reset()" @scroll="menu = undefined"/>
      </section>
      <section class="pane remote" aria-label="远程文件" :class="{active: !activeLocal}" @focusin="activeLocal = false" @pointerdown="activeLocal = false">
        <div class="pane-name">
          <span :title="address"><i class="signal" :class="{online: dir}"></i>{{ address }}</span>
          <button :disabled="!operable || !local" @click="direct(false)" title="下载选中项到本地目录">← 下载到本地</button>
        </div>
        <form class="file-path" @submit.prevent="browse(input)">
          <button type="button" :disabled="!!busy" @click="browse('')">主目录</button>
          <button type="button" title="上一级目录" aria-label="上一级目录" :disabled="!ready || dir === '/'" @click="up"><Icon name="up" /></button>
          <input v-model="input" aria-label="远端目录" autocomplete="off" :disabled="!!busy" placeholder="输入远端目录后按 Enter">
          <button :disabled="!!busy" type="submit">{{ dir && input === dir ? '刷新' : '转到' }}</button>
        </form>
        <FileList :key="dir" :show-parent="!!dir && dir !== '/'" @up="up"
          :entries="entries" :marked="marked" :ready="ready" @choose="select" @open="open"
          @context="context" @rename="startEdit('rename', $event)" @clear="reset()" @scroll="menu = undefined"/>
      </section>
    </div>
    <TransferQueue :rows="rows" :disabled="controlling || stopping" :retry-ready="ready" @operate="operate" />
    <CatalogMenu v-if="menu?.local" :x="menu.x" :y="menu.y" aria-label="本地文件操作" @close="menu = undefined">
      <button v-if="selection.selected.value?.directory" @click="openLocal(selection.selected.value)"><i><Icon name="ssh" /></i>打开</button>
      <button v-if="localPicked.length" :disabled="!ready" @click="direct(true)"><i><Icon name="upload" /></i>上传到远程</button>
      <button @click="menu = undefined; listLocal('choose')"><i><Icon name="folders" /></i>选择目录…</button>
      <button @click="menu = undefined; listLocal('refresh')"><i />刷新</button>
    </CatalogMenu>
    <CatalogMenu v-else-if="menu" :x="menu.x" :y="menu.y" aria-label="文件操作" @close="menu = undefined">
      <template v-if="picked.length">
        <button v-if="selected?.directory" @click="open(selected)"><i><Icon name="ssh" /></i>打开</button>
        <button v-if="!multiple && selected?.regular" @click="menu = undefined; editor = selected.name"><i><Icon name="style-edit" /></i>使用本地编辑器打开…</button>
        <button v-if="local" :disabled="!operable" @click="direct(false)"><i><Icon name="download" /></i>下载到本地</button>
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
      <span v-if="localPicked.length">本地已选 {{ localPicked.length }} 项</span>
      <span v-if="picked.length">远程已选 {{ picked.length }} 项</span>
      <div class="feedback" role="status" :title="error || busy || note">
        <span v-if="error" role="alert">{{ note }} {{ error }}</span>
        <template v-else>{{ stopping ? '正在取消…' : busy || note || '双击文件传到另一侧，双击文件夹进入。支持 Ctrl / Shift 多选。' }}</template>
      </div>
      <button :disabled="stopping || controlling" @click="cancel">{{ busy ? '取消操作' : '关闭' }}</button>
    </footer>
  </DialogFrame>
  <RemoteEditor v-if="editor !== undefined" :id="id" :name="editor" :dir="dir" :address="address" :port="port"
    @close="editor = undefined" @opened="error = ''; note = $event" />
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
.file-tools, .local-path, .file-path, .pane-name { flex: none; display: flex; align-items: center; gap: 2px; padding: 3px var(--gap) }
.file-tools { border-top: 1px solid var(--line); overflow-x: auto }
.file-tools button, .local-path button, .file-path button, .pane-name button { padding: 0 6px; height: var(--button); flex: none }
.panes { flex: 1; min-height: 0; display: grid; grid-template-columns: minmax(0,1fr) minmax(0,1fr); gap: 3px; background: var(--line) }
.pane { display: flex; flex-direction: column; min-height: 0; min-width: 0; background: var(--face) }
.pane-name { justify-content: space-between; padding: 0; height: var(--tabs-h); background: color-mix(in srgb,var(--face) 93%,var(--text)); border-bottom: 2px solid var(--tab-passive) }
.pane-name > span { display: block; height: 100%; line-height: calc(var(--tabs-h) - 2px); background: color-mix(in srgb,var(--face) 85%,var(--text)); color: var(--text); font-weight: 600; padding: 0 10px; min-width: 0; text-overflow: ellipsis; white-space: nowrap; overflow: hidden }
.pane-name .icon, .signal { display: inline-block; vertical-align: middle; margin-right: 6px }
.signal { width: 8px; height: 8px; border-radius: 50%; background: var(--disabled) }
.signal.online { background: #08b628; outline: 1px solid white }
.pane.active .pane-name { border-color: #0078d4 }
.pane.active .pane-name > span { background: #0078d4; color: white }
.drive-list { flex: 1; overflow: auto; background: var(--paper); border-top: 1px solid var(--line) }
.drive-list > div { padding: 4px 7px; border-bottom: 1px solid var(--line) }
.drive-list button { display: flex; justify-content: flex-start; width: 100%; gap: 6px; padding: 0 7px; height: var(--button) }
.drive-list button:focus { background: var(--selected) }
.file-path input { flex: 1; min-width: 0; height: var(--button); padding: 0 var(--gap); border: 1px solid var(--edge); background: var(--paper) }
.files footer { flex: none; padding: 3px 6px; height: 32px; font-size: var(--status-size) }
.files footer button { height: var(--button) }
.feedback { flex: 1; min-width: 0; white-space: nowrap; text-overflow: ellipsis; overflow: hidden }
.feedback [role=alert], .list-error { color: var(--danger) }
.list-error { padding: var(--gap); max-height: 44px; overflow: auto; overflow-wrap: anywhere }
@media (max-width: 710px) {
  .local-path button,.file-path button { padding-inline: 2px }
  .pane-name > span { padding: 0 4px }
}
@media (max-height: 520px) {
  .file-tools { padding-block: 0 }
  .files .queue { flex-basis: 84px }
}
</style>
