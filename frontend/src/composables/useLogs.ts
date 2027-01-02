import { onBeforeUnmount, reactive, ref } from 'vue'
import { logDefaults, logError, type LogOptions } from '../core/logging'
import { usePreferences } from '../core/settings'
import { useWorkspace } from '../core/workspace'
import type { createHost } from '../adapters/host'

export function useLogs(host: ReturnType<typeof createHost>, notice: (error: Error) => void) {
  const ws = useWorkspace()
  const prefs = usePreferences()
  const target = ref('')
  const options = ref(logDefaults())
  const busy = ref(false)
  const error = ref('')
  const release = host.onLogFailure(id => {
    const s = ws.session(id)
    if (s) s.log = undefined
    const text = (s?.name || '已关闭会话') + ' 日志写入失败，记录已停止。请检查磁盘空间和日志文件。'
    if (target.value === id) error.value = text
    notice(new Error(text))
  })
  onBeforeUnmount(() => release?.())
  function open(id: string) {
    target.value = id
    error.value = ''
    const current = ws.session(id)?.log?.options
    options.value = current && 'folder' in current ? current : (logError(prefs.saved.logging)
      ? logDefaults() : { ...prefs.saved.logging as LogOptions })
  }
  async function run(action: 'start' | 'stop' | 'folder' | 'save') {
    const id = target.value
    const s = ws.session(id)
    const port = host.logs
    if (busy.value || !port || !s) return
    error.value = ''
    busy.value = true
    try {
      if (action === 'folder') return await port.OpenLogs(id, s.profile.logging?.directory ?? '')
      if (action === 'stop') {
        try { await port.StopLog(id) }
        finally { s.log = undefined }
      } else {
        const opts = { ...options.value }
        if (logError(opts)) throw new Error(logError(opts))
        if (action === 'save') {
          await prefs.update(host.preferences, { logging: opts })
        } else {
          if (!s.connected) throw new Error('请选择已连接的 SSH 标签')
          const recording = { ...(s.profile.logging ?? opts) }
          const path = await port.StartLog(id, recording)
          if (!s.connected || error.value) return
          s.log = { path, options: recording }
          s.hasLog = true
        }
      }
      target.value = ''
    } catch (e) { error.value = String(e) }
    finally { busy.value = false }
  }
  // 右键动作始终绑定原会话。开始记录使用用户保存的日志选项。
  async function quick(id: string, action: string) {
    const s = ws.session(id)
    const port = host.logs
    if (!s || !port || busy.value) return
    if (action === 'log-start' || action === 'log-stop') {
      open(id)
      return run(action === 'log-start' ? 'start' : 'stop')
    }
    busy.value = true
    try {
      if (action === 'log-dir') return await port.OpenLogs(id, s.profile.logging?.directory ?? '')
      if (action === 'log-file') return await port.OpenLog(id)
      const log = s.log
      if (!log) return
      const pause = action === 'log-pause'
      await port.PauseLog(id, pause)
      if (s.log === log) log.paused = pause
    } finally { busy.value = false }
  }
  return reactive({ target, options, busy, error, open, run, quick })
}
