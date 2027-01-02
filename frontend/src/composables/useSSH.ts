import { nextTick, reactive, ref } from 'vue'
import type { Terminal } from '@xterm/xterm'
import type { createHost } from '../adapters/host'
import { keepAliveDefaults, type createIdleSender } from '../core/keepAlive'
import { useWorkspace } from '../core/workspace'
import { usePreferences } from '../core/settings'
import { endpoint, newProfile, profileError, profilesError, type Profile, type SessionDefaults } from '../core/ssh'
import { credentialKey, normalizeSecret, rejected, rejectedKeyMessage, rejectedMessage, secretError, type KeyChange, type Secret } from '../core/secrets'

// prompt 表示对话框恢复后直接显示登录框，不再自动重连。
type PropertyEditor = { index: number; profile: Profile; mode: 'current' | 'default' | 'saved' }
type Panel = { saved?: boolean; multiple?: boolean; editor?: PropertyEditor; anchor: string; fresh: boolean; initial?: Profile; reconnect: boolean; prompt?: { method: Secret['method']; secret?: Secret } }

export function useSSH(host: ReturnType<typeof createHost>, terms: Map<string, Terminal>,
  activate: (id: string) => void, notice: (err: unknown) => void, idle: ReturnType<typeof createIdleSender>,
  output?: (id: string, data: Uint8Array) => void) {
  const ws = useWorkspace()
  const prefs = usePreferences()
  const port = host.ssh
  const logs = host.logs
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
  // 其他窗口或 MCP 可能已更新目录。按分组、名称和端点重新定位，禁止按旧下标连接。
  function savedIndex(profiles: Profile[], target: Profile) {
    return profiles.findIndex(p => p.group === target.group && p.name === target.name && endpoint(p) === endpoint(target))
  }
  function openSaved(anchor: string, selected: Profile) {
    const profiles = profilesError(prefs.saved.profiles) ? [] : prefs.saved.profiles as Profile[]
    const profile = profiles[savedIndex(profiles, selected)]
    if (!profile) return notice(new Error('会话已变更，请重新选择'))
    open(anchor, profile)
    panel.value!.saved = true
  }
  // 属性入口不设置 initial，避免管理器自动登录。
  function properties(anchor: string, defaults: boolean, selected?: Profile) {
    const active = ws.session(anchor)
    const target = selected ?? active?.profile
    const profiles = profilesError(prefs.saved.profiles) ? [] : prefs.saved.profiles as Profile[]
    const index = !defaults && target ? savedIndex(profiles, target) : -1
    if (selected && index < 0) return notice(new Error('会话已变更，请重新选择'))
    if (!defaults && !target) return
    const profile = defaults ? newProfile(prefs.saved.sessionDefaults, !!prefs.saved.theme) : profiles[index] ?? target!
    open(anchor, undefined, false, true)
    panel.value!.editor = {
      index, mode: defaults ? 'default' : selected ? 'saved' : 'current',
      profile: !defaults && !selected ? { ...profile, display: { ...active?.display } } : profile,
    }
  }
  // 应用外观和下次记录设置，保留正在使用的连接端点与日志文件。
  function applyAppearance(profile: Profile) {
    const current = panel.value
    if (current?.editor?.mode !== 'current') return
    const session = ws.session(current.anchor)
    if (!session) return
    session.display = { ...profile.display }
    if (endpoint(session.profile) === endpoint(profile)) {
      session.profile.logging = profile.logging && { ...profile.logging }
      session.profile.keepAlive = profile.keepAlive && { ...profile.keepAlive }
      session.profile.keyId = profile.keyId
    }
  }
  function cancel() {
    if (busy.value) return
    const last = panel.value?.multiple && panel.value.anchor
    panel.value = undefined
    if (last) void nextTick(() => activate(last))
  }
  async function save(update: { sessionDefaults: SessionDefaults } | { profiles: Profile[]; sessionFolders?: string[] } | { sessionFolders: string[] } | { showSessionsOnStartup: boolean },
    batch?: { index: number; previous: string; password: string } | { count: number; password: string } | { changes: KeyChange[] }) {
    if (busy.value) return false
    busy.value = true
    error.value = ''
    try {
      // 批量创建也走原有校验、只读与并发检查，密码不进入设置快照。
      const port = batch ? {
        ...host.preferences,
        save: (global: Record<string, unknown>) => 'changes' in batch
          ? host.saveCatalog(global, batch.changes)
          : 'index' in batch ? host.saveSessionPassword(global, batch.index, batch.previous, batch.password)
            : host.saveBatch(global, batch.count, batch.password),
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
  async function dial(profile: Profile, password: string, keyFile: string, hide = false, persist?: boolean): Promise<Outcome> {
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
      const keep = profile.keepAlive ?? keepAliveDefaults()
      const result = await port.ConnectSSH({ name: profile.name, group: profile.group, host, port: sshPort, user, encoding: profile.encoding ?? 'UTF-8', password, keyFile,
        keepAliveSeconds: keep.ssh ? keep.interval : 0, tcpKeepAlive: keep.tcp,
        trust: fingerprint.value, // 首个标签在 SSH 建立后才挂载，挂载时立即同步实测行列。
        cols: term?.cols ?? 80, rows: term?.rows ?? 24 })
      if (result.fingerprint) {
        fingerprint.value = result.fingerprint
        // 需要核对指纹时恢复登录框，并沿用本次凭据。
        if (hide) panel.value = { ...current, anchor, initial: profile, prompt: { method: keyFile ? 'key' : 'password', secret: { method: keyFile ? 'key' : 'password', password, keyFile } } }
        return 'trust'
      }
      // 先启动记录器再挂载终端，避免漏掉第一段服务器输出。
      const options = profile.logging
      let log
      if (options?.autoStart) {
        try {
          const path = await logs.StartLog(result.id, options)
          log = { path, options: { ...options } }
        } catch (err) { notice(new Error('SSH 已连接，但未能开始记录日志：' + String(err))) }
      }
      // 手动登录新建/复制时插入独立标签。重连或从自动连接提示恢复时才原位替换。
      if (!ws.attach(result.id, profile, anchor, reconnect || !!current.prompt)) {
        await port.CloseSSH(result.id)
        throw new Error('原标签已失效')
      }
      idle.start(result.id, keep)
      if (log) {
        const attached = ws.session(result.id)!
        attached.log = log
        attached.hasLog = true
      }
      // 在解除弹窗锁之前完成保存，立即复制或重连也能读到最新的成功记录。
      if (persist !== undefined) await saveLogin(profile, result.id, { method: keyFile ? 'key' : 'password', password, keyFile }, persist)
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
      if (hide && !(placeholder && outcome === 'failed' && !current.initial)) {
        panel.value = { ...current, anchor, initial: profile, prompt: { method: keyFile ? 'key' : 'password' } }
      }
      return outcome
    } finally { busy.value = false; connecting.value = '' }
  }
  // 未传 persist 表示复用已保存的凭据，只核对指纹。
  async function connect(profile: Profile, password: string, keyFile: string, persist?: boolean) {
    return dial(profile, password, keyFile, false, persist)
  }

  // autoConnect 双击会话时用记住的凭据直连，不再弹登录框。
  // 密码被拒绝时清除错误值；私钥暂不可用时保留引用，允许原文件恢复后重试。
  async function autoConnect(profile: Profile, value: unknown) {
    const secret = normalizeSecret(value)
    if (!secret) { error.value = '凭据格式无效'; return 'failed' as const }
    const outcome = await dial(profile, secret.password, secret.keyFile, true)
    if (outcome === 'rejected') {
      // 托管密钥与旧的密码记录独立，拒绝时都保留供用户检查。
      if (!profile.keyId && secret.method === 'password') await forget(profile)
      error.value = secret.method === 'key' ? rejectedKeyMessage : rejectedMessage
    }
    return outcome
  }
  // 只为同名且端点一致的已保存会话记住凭据，防止临时编辑主机时覆盖原记录。
  async function saveLogin(profile: Profile, id: string, secret: Secret, persist: boolean) {
    const list = prefs.saved.profiles
    if (prefs.readOnly || profilesError(list) || !Array.isArray(list)) return
    const index = (list as Profile[]).findIndex(p => credentialKey(p) === credentialKey(profile) && endpoint(p) === endpoint(profile))
    if (index < 0) return
    if (!persist) return
    // 手动选中的密钥只保存公钥标识。密码仍写入独立的加密凭据库。
    const keyId = /^managed:([a-f0-9]{64})$/.exec(secret.keyFile)?.[1]
    if (secret.method === 'key' && !keyId) return
    if (secret.method === 'password' && !await remember(profile, secret)) return
    if (list[index].keyId === keyId) return
    try {
      const profiles = list.slice()
      profiles[index] = { ...profiles[index], modifiedAt: Date.now() }
      if (keyId) profiles[index].keyId = keyId
      else delete profiles[index].keyId
      await prefs.update(host.preferences, { profiles })
      const active = ws.session(id)
      if (active) active.profile.keyId = keyId
    } catch (err) { notice(new Error('已连接，但会话密钥关联未更新：' + String(err))) }
  }
  // 记住本次实际使用的认证方式，不在设置中保存密码或私钥内容。
  async function remember(profile: Profile, secret: Secret) {
    try {
      const invalid = secretError(secret)
      if (invalid) throw new Error(invalid)
      await host.secrets.SaveSecret(credentialKey(profile), secret)
      return true
    } catch (e) { notice(new Error('登录凭据未能保存：' + String(e))); return false }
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
    idle.stop(id)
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
        idle.touch(id)
        output?.(id, bytes)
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
  return reactive({ panel, copiedProfiles, busy, error, fingerprint, connecting, host, open, openSaved, properties, applyAppearance, cancel, save, connect, autoConnect, remember, forget, renameCredential, disconnect, mount })
}
