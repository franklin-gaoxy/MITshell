import { nextTick, reactive, ref } from 'vue'
import type { Terminal } from '@xterm/xterm'
import type { createHost } from '../adapters/host'
import { useWorkspace } from '../core/workspace'
import { usePreferences } from '../core/settings'
import { endpoint, newProfile, profileError, profilesError, type Profile, type SessionDefaults } from '../core/ssh'
import { credentialKey, normalizeSecret, rejected, rejectedKeyMessage, rejectedMessage, secretError, type KeyChange, type Secret } from '../core/secrets'

// prompt 表示对话框恢复后直接显示登录框，不再自动重连。
type PropertyEditor = { index: number; profile: Profile; mode: 'current' | 'default' | 'saved' }
type Panel = { multiple?: boolean; editor?: PropertyEditor; anchor: string; fresh: boolean; initial?: Profile; reconnect: boolean; prompt?: { method: Secret['method']; secret?: Secret } }

export function useSSH(host: ReturnType<typeof createHost>, terms: Map<string, Terminal>,
  activate: (id: string) => void, notice: (err: unknown) => void) {
  const ws = useWorkspace()
  const prefs = usePreferences()
  const port = host.ssh
  const panel = ref<Panel>()
  // 每个窗口保存一份内存副本，关闭再打开管理器仍可粘贴。
  const copiedProfiles = ref<Profile[]>([])
  const busy = ref(false)
  const error = ref('')
  const fingerprint = ref('')
  const connecting = ref('') // 正在连接的会话名称，非空时阻止其他操作
  function open(anchor: string, initial?: Profile, reconnect = false, fresh = false) {
    error.value = ''
    fingerprint.value = ''
    panel.value = { anchor, initial, reconnect, fresh }
  }
  // 属性入口不设置 initial，避免管理器自动登录。刷新后按名称和端点定位，不能沿用旧下标。
  function properties(anchor: string, defaults: boolean, selected?: Profile) {
    const active = ws.session(anchor)
    const target = selected ?? active?.profile
    const profiles = profilesError(prefs.saved.profiles) ? [] : prefs.saved.profiles as Profile[]
    const index = !defaults && target ? profiles.findIndex(/* 同名不同主机不能覆盖 */ p =>
      p.group === target.group && p.name === target.name && endpoint(p) === endpoint(target)) : -1
    if (selected && index < 0) return notice(new Error('会话已变更，请重新选择'))
    if (!defaults && !target) return
    const profile = defaults ? newProfile(prefs.saved.sessionDefaults, !!prefs.saved.theme) : profiles[index] ?? target!
    open(anchor, undefined, false, true)
    panel.value!.editor = {
      index, mode: defaults ? 'default' : selected ? 'saved' : 'current',
      profile: !defaults && !selected ? { ...profile, display: { ...active?.display } } : profile,
    }
  }
  // 仅把已确认的外观应用到原标签，保留正在使用的连接端点。
  function applyAppearance(profile: Profile) {
    const current = panel.value
    if (current?.editor?.mode !== 'current') return
    const session = ws.session(current.anchor)
    if (session) session.display = { ...profile.display }
  }
  function cancel() {
    if (busy.value) return
    const last = panel.value?.multiple && panel.value.anchor
    panel.value = undefined
    if (last) void nextTick(() => activate(last))
  }
  async function save(update: { sessionDefaults: SessionDefaults } | { profiles: Profile[]; sessionFolders?: string[] } | { sessionFolders: string[] } | { showSessionsOnStartup: boolean },
    batch?: { count: number; password: string } | { changes: KeyChange[] }) {
    if (busy.value) return false
    busy.value = true
    error.value = ''
    try {
      // 批量创建也走原有校验、只读与并发检查，密码不进入设置快照。
      const port = batch ? {
        ...host.preferences,
        save: (global: Record<string, unknown>) => 'changes' in batch
          ? host.saveCatalog(global, batch.changes) : host.saveBatch(global, batch.count, batch.password),
      } : host.preferences
      await prefs.update(port, update)
      return true
    } catch (e) {
      error.value = String(e)
      return false
    } finally { busy.value = false }
  }

  // dial 发起一次连接。connected 表示已进入终端；trust 表示等待用户核对指纹；
  // rejected 表示服务器拒绝了凭据；failed 为网络、主机密钥等其他原因，原因写入 error。
  // hide 为真时立即关闭对话框，连接提示直接写入终端；未能连上则恢复对话框说明原因。
  type Outcome = 'connected' | 'trust' | 'rejected' | 'failed'
  async function dial(profile: Profile, password: string, keyFile: string, hide = false): Promise<Outcome> {
    const current = panel.value
    if (!current || busy.value) return 'failed'
    // 批量连接期间保留管理器和登录队列，逐台核对指纹。
    if (current.multiple) hide = false
    let { anchor, reconnect } = current
    error.value = profileError(profile)
    if (error.value) return 'failed'
    if (anchor && !ws.session(anchor)) { error.value = '原标签已关闭，请重新打开会话管理器'; return 'failed' }
    busy.value = true
    // 新开标签时先建“连接中”的占位标签，让提示显示在新标签的终端里；重连则在原标签内提示。
    let placeholder = false
    if (hide) {
      panel.value = undefined
      connecting.value = profile.name
      if (!reconnect) { anchor = ws.open(profile, anchor); reconnect = true; placeholder = true }
    }
    try {
      if (hide) {
        await nextTick() // 等占位标签的终端挂载后再写入
        terms.get(anchor)?.writeln('\r\n[正在连接到 ' + endpoint(profile) + '…]')
      }
      const term = terms.get(anchor)
      const { host, port: sshPort, user } = profile
      const result = await port.ConnectSSH({ name: profile.name, group: profile.group, host, port: sshPort, user, encoding: profile.encoding ?? 'UTF-8', password, keyFile,
        trust: fingerprint.value, // 首个标签在 SSH 建立后才挂载，挂载时立即同步实测行列。
        cols: term?.cols ?? 80, rows: term?.rows ?? 24 })
      if (result.fingerprint) {
        fingerprint.value = result.fingerprint
        // 需要核对指纹时恢复登录框，并沿用本次凭据。
        if (hide) panel.value = { ...current, anchor, initial: profile, prompt: { method: keyFile ? 'key' : 'password', secret: { method: keyFile ? 'key' : 'password', password, keyFile } } }
        return 'trust'
      }
      // 手动登录新建/复制时插入独立标签。重连或从自动连接提示恢复时才原位替换。
      if (!ws.attach(result.id, profile, anchor, reconnect || !!current.prompt)) {
        await port.CloseSSH(result.id)
        throw new Error('原标签已失效')
      }
      if (current.multiple) current.anchor = result.id
      else panel.value = undefined
      await nextTick()
      activate(result.id)
      return 'connected'
    } catch (e) {
      fingerprint.value = ''
      error.value = String(e)
      const outcome = rejected(error.value) ? 'rejected' : 'failed'
      // 占位标签连不上时转为普通断开标签，失败原因写在终端里，按 Enter 可重试；
      // 从会话列表发起的连接就此关闭对话框，其余情况恢复对话框（核对指纹时沿用本次凭据，被拒绝时要求重新输入）。
      const target = ws.session(anchor)
      if (target) target.pending = false
      if (hide && placeholder && outcome === 'failed') terms.get(anchor)?.writeln('\r\n[' + error.value.replace(/^Error: /, '') + ']')
      // 其余情况恢复登录框要求输入，随后输入的凭据连接到同一标签。
      if (hide && !(placeholder && outcome === 'failed' && !current.initial)) panel.value = { ...current, anchor, initial: profile, prompt: { method: 'password' } }
      return outcome
    } finally { busy.value = false; connecting.value = '' }
  }
  async function connect(profile: Profile, password: string, keyFile: string) {
    return dial(profile, password, keyFile)
  }

  // autoConnect 双击会话时用记住的凭据直连，不再弹登录框。
  // 凭据被服务器拒绝时清除并提示重新输入，与 Xshell 一致；其他失败保留凭据。
  async function autoConnect(profile: Profile, value: unknown) {
    const secret = normalizeSecret(value)
    if (!secret) { error.value = '凭据格式无效'; return 'failed' as const }
    const outcome = await dial(profile, secret.password, secret.keyFile, true)
    if (outcome === 'rejected') {
      // 托管密钥与旧的密码记录独立，拒绝时都保留供用户检查。
      if (!profile.keyId) await forget(profile)
      error.value = secret.method === 'key' ? rejectedKeyMessage : rejectedMessage
    }
    return outcome
  }
  async function remember(profile: Profile, secret: Secret) {
    try {
      const invalid = secretError(secret)
      if (invalid) throw new Error(invalid)
      await host.secrets.SaveSecret(credentialKey(profile), secret)
    } catch (e) { notice(new Error('密码未能记住：' + String(e))) }
  }
  async function forget(profile: Pick<Profile, 'group' | 'name'>) {
    try { await host.secrets.DeleteSecret(credentialKey(profile)) }
    catch (e) { notice(new Error('未能清除记住的密码：' + String(e))) }
  }
  // 会话改名或改组后凭据随之迁移，保持“记住”状态。
  async function renameCredential(from: Profile, to: Profile) {
    if (credentialKey(from) === credentialKey(to)) return
    const key = credentialKey(from)
    try {
      const { value, found } = await host.secrets.LoadSecret(key)
      if (!found) return
      const invalid = secretError(value)
      if (invalid) throw new Error(invalid)
      await host.secrets.SaveSecret(credentialKey(to), value)
      await host.secrets.DeleteSecret(key)
    } catch (e) { notice(new Error('记住的密码未能随会话迁移：' + String(e))) }
  }

  function disconnect(id: string) {
    const s = ws.session(id)
    if (!s?.connected) return
    s.connected = false
    s.log = undefined
    terms.get(id)?.writeln('\r\n[SSH 已断开，按 Enter 或选择“文件 → 重新连接”恢复连接]')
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
  return reactive({ panel, copiedProfiles, busy, error, fingerprint, connecting, host, open, properties, applyAppearance, cancel, save, connect, autoConnect, remember, forget, renameCredential, disconnect, mount })
}
