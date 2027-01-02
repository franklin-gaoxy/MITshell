import { computed, onBeforeUnmount, ref, type Ref } from 'vue'
import { useFileSelection } from './useFileSelection'
import { useTransferQueue, type QueueAction, type TransferRow } from './useTransferQueue'
import type { FilePort, LocalAction, LocalList, LocalPlace, ProgressListener, RemoteEntry } from './files'

// 本地浏览和批次都占用当前窗口的文件操作槽。远端目录和会话由父窗口锁定。
export function useDualTransfer(
  id: string, port: FilePort, subscribe: (fn: ProgressListener) => (() => void) | undefined,
  dir: Ref<string>, busy: Ref<string>, stopping: Ref<boolean>, note: Ref<string>, error: Ref<string>,
) {
  const local = ref<LocalList>()
  const drives = ref<LocalPlace[]>()
  const currentPath = computed(() => drives.value ? '此电脑' : local.value?.path ?? '')
  const localPath = ref('')
  const localError = ref('')
  const localEntries = computed(/* 只展示已验证的目录 */ () => local.value?.entries ?? [])
  const selection = useFileSelection(localEntries)
  const queue = useTransferQueue()
  const unsubscribe = subscribe(/* 进度按原连接过滤，避免影响其他窗口 */ (target, done, total, job) => {
    if (target === id && !stopping.value) queue.update(done, total, job)
  })
  onBeforeUnmount(/* 解绑进度订阅 */ () => unsubscribe?.())

  // 此电脑只导航，不保留上个目录的传输令牌和选区。
  async function showComputer(places?: LocalPlace[]) {
    if (busy.value) return
    busy.value = '正在读取驱动器…'
    localError.value = ''
    try {
      const items = places ?? await port.ListLocalPlaces()
      drives.value = items.filter(p => p.kind === 'drive')
      local.value = undefined
      localPath.value = currentPath.value
      selection.reset()
    } catch (e) { localError.value = String(e) }
    finally { busy.value = ''; stopping.value = false }
  }

  // 只有宿主可解析本地路径。取消系统选择器仍保留原先的目录和选区。
  async function listLocal(action: LocalAction, name = '') {
    if (busy.value || !port.ListLocal) return
    if ((action === 'refresh' && drives.value) || (action === 'up' && local.value && !local.value.parent)
      || (action === 'path' && name === '此电脑')) return showComputer()
    if (action === 'path') localPath.value = name
    busy.value = '正在读取本地目录…'
    localError.value = ''
    try {
      const data = await port.ListLocal(id, local.value?.token ?? '', action, name)
      if (data?.token) {
        drives.value = undefined
        local.value = data
        localPath.value = data.path
        selection.reset()
      }
    } catch (e) { localError.value = String(e) }
    finally { busy.value = ''; stopping.value = false }
  }

  let wake: (() => void) | undefined
  const controlling = ref(false)

  // 多选任务共用一条传输通道。先处理排队项，避免取消当前项时下一项抢先启动。
  async function control(action: QueueAction, row: TransferRow) {
    if (controlling.value || stopping.value) return
    controlling.value = true
    const all = action.startsWith('all')
    const remove = action === 'delete' || action === 'allDelete'
    const hold = action === 'pause' || action === 'allPause'
    const resume = action === 'resume' || action === 'allResume'
    const targets = all ? [...queue.rows.value] : [row]
    try {
      for (const task of targets.sort((a, b) => Number(queue.isCurrent(a)) - Number(queue.isCurrent(b)))) {
        const active = queue.isCurrent(task)
        if (hold || resume) {
          if (hold ? !['等待中', '传输中'].includes(task.state) : task.state !== '已暂停') continue
          if (active) await port.PauseTransfer(id, hold)
          if (!active || queue.isCurrent(task)) queue.pause(task, hold)
        } else {
          const state = task.state
          if (['等待中', '传输中', '已暂停'].includes(state)) task.state = '已取消'
          if (active) {
            try { await port.CancelTransfer(id) }
            catch (e) {
              if (queue.isCurrent(task)) task.state = state
              throw e
            }
          }
          if (remove && !all) queue.rows.value = queue.rows.value.filter(item => item.key !== task.key)
        }
      }
      if (remove && all) queue.rows.value = []
    } catch (e) { error.value = String(e) }
    finally { controlling.value = false; wake?.() }
  }

  // 以当前列表顺序冻结两个目录和全部名称，逐项执行以支持进度、部分失败和停止。
  async function run(upload: boolean, entries: RemoteEntry[]) {
    const source = local.value
    if (!source || !entries.length || busy.value || !dir.value) return
    const remote = dir.value
    const tasks = queue.enqueue(entries, upload, source.path, remote)
    let completed = 0, failed = 0, skipped = 0
    error.value = note.value = ''
    const verb = upload ? '上传' : '下载'
    while (!stopping.value) {
      // 控制命令返回前不要复用宿主槽，防止迟到的暂停或取消落到下一项。
      if (controlling.value) {
        await new Promise<void>(resolve => { wake = resolve })
        wake = undefined
        continue
      }
      const task = tasks.find(t => t.state === '等待中')
      if (!task) {
        if (!tasks.some(t => t.state === '已暂停')) break
        busy.value = '队列已暂停'
        await new Promise<void>(resolve => { wake = resolve })
        wake = undefined
        continue
      }
      busy.value = verb + ' ' + (tasks.indexOf(task) + 1) + '/' + tasks.length + '  ' + task.name
      queue.begin(task)
      try {
        const result = await port.TransferItem(id, { token: source.token, remote, name: task.name,
          folder: task.folder, upload, job: task.key })
        skipped += result.skipped
        completed++
        queue.finish('已完成', result.skipped ? '跳过 ' + result.skipped + ' 个链接或特殊文件' : '')
      } catch (e) {
        queue.finish(stopping.value ? '已取消' : '失败', String(e))
        if (task.state === '失败') failed++
      }
    }
    if (stopping.value) {
      for (const task of tasks) if (['等待中', '已暂停'].includes(task.state)) task.state = '已取消'
    }
    note.value = (stopping.value ? '已取消，' : '') + verb + '完成 ' + completed + '/' + tasks.length +
      (failed ? '，失败 ' + failed + ' 项，请查看日志' : '') + (skipped ? '，跳过 ' + skipped + ' 项' : '')
    busy.value = ''
    stopping.value = false
    if (!upload) await listLocal('refresh')
    return upload
  }

  return { local, localPath, currentPath, drives, showComputer, control, controlling, wakeQueue: () => wake?.(), localError, selection, queue, listLocal, run }
}
