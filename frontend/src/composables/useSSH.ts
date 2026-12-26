import { nextTick, reactive, ref } from 'vue'
import type { Terminal } from '@xterm/xterm'
import type { createHost } from '../adapters/host'
import { useWorkspace } from '../core/workspace'
import { usePreferences } from '../core/settings'
import { profileError, type Profile } from '../core/ssh'

type Panel = { anchor: string; fresh: boolean; initial?: Profile; reconnect: boolean }

export function useSSH(host: ReturnType<typeof createHost>, terms: Map<string, Terminal>,
  activate: (id: string) => void, notice: (err: unknown) => void) {
  const ws = useWorkspace()
  const prefs = usePreferences()
  const port = host.ssh
  const panel = ref<Panel>()
  const busy = ref(false)
  const error = ref('')
  const fingerprint = ref('')
  function open(anchor: string, initial?: Profile, reconnect = false, fresh = false) {
    error.value = ''
    fingerprint.value = ''
    panel.value = { anchor, initial, reconnect, fresh }
  }
  function cancel() {
    if (!busy.value) panel.value = undefined
  }
  async function save(update: { profiles: Profile[] } | { showSessionsOnStartup: boolean }) {
    if (busy.value) return false
    busy.value = true
    error.value = ''
    try {
      await prefs.update(host.preferences, update)
      return true
    } catch (e) {
      error.value = String(e)
      return false
    } finally { busy.value = false }
  }

  async function connect(profile: Profile, password: string) {
    if (!panel.value || busy.value) return
    const { anchor, reconnect } = panel.value
    const term = terms.get(anchor)
    error.value = profileError(profile)
    if (error.value) return
    if (anchor && !term) { error.value = '原标签已关闭，请重新打开会话管理器'; return }
    busy.value = true
    try {
      const { host, port: sshPort, user } = profile
      const result = await port.ConnectSSH({ name: profile.name, group: profile.group, host, port: sshPort, user, encoding: profile.encoding ?? 'UTF-8', password,
        trust: fingerprint.value, // 首个标签在 SSH 建立后才挂载，挂载时立即同步实测行列。
        cols: term?.cols ?? 80, rows: term?.rows ?? 24 })
      if (result.fingerprint) {
        fingerprint.value = result.fingerprint
        return
      }
      if (!ws.attach(result.id, profile, anchor, reconnect)) {
        await port.CloseSSH(result.id)
        throw new Error('原标签已失效')
      }
      panel.value = undefined
      await nextTick()
      activate(result.id)
    } catch (e) {
      fingerprint.value = ''
      error.value = String(e)
    } finally { busy.value = false }
  }

  function disconnect(id: string) {
    const s = ws.session(id)
    if (!s?.connected) return
    s.connected = false
    s.log = undefined
    terms.get(id)?.writeln('\r\n[SSH 已断开，可通过“文件 → 重新连接”恢复连接]')
    void port.CloseSSH(id).catch(notice)
  }

  // 等待 xterm 处理当前块再读取下一块，关闭后丢弃迟到输出。
  async function stream(id: string, term: Terminal) {
    try {
      while (ws.session(id)?.connected) {
        const data = await port.ReadSSH(id)
        if (!data || !ws.session(id)?.connected || terms.get(id) !== term) break
        const bytes = Uint8Array.from(atob(data), c => c.charCodeAt(0))
        await new Promise<void>(done => term.write(bytes, done))
      }
    } catch { notice(new Error('SSH 输出流中断')) }
    finally { disconnect(id) }
  }

  function mount(id: string, term: Terminal) {
    if (!ws.session(id)?.connected) return
    let resizing = false
    let pending = false
    async function resize() {
      pending = true
      if (resizing) return
      resizing = true
      try {
        while (pending && ws.session(id)?.connected) {
          pending = false
          await port.ResizeSSH(id, term.cols, term.rows)
        }
      } catch { disconnect(id) }
      finally { resizing = false }
    }
    term.onResize(resize)
    void resize()
    void stream(id, term)
  }
  return reactive({ panel, busy, error, fingerprint, open, cancel, save, connect, disconnect, mount })
}
