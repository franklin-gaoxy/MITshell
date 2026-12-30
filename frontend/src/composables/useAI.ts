import { computed, onBeforeUnmount, onMounted, reactive, shallowRef, watch } from 'vue'
import type { Terminal } from '@xterm/xterm'
import type { createHost } from '../adapters/host'
import { fail, SharedTask, snapshot, Output, type AIReply, type AIRequest, type Access, type Write } from '../core/aiTerminal'
import { useWorkspace } from '../core/workspace'
import { usePreferences } from '../core/settings'
import { endpoint, profileError, type Profile } from '../core/ssh'
import type { Intent } from '../core/send'

type Stream = {
  decoder: TextDecoder; live: Output; access: Access; owner?: string
  inserting?: boolean; active?: SharedTask; tasks: Map<string, SharedTask>; heartbeat: number
}
type Approval = { request: string; profile: Profile; finish: (allow: boolean) => void }
type RequestCache = { signature: string; result: Promise<AIReply> }

function isWritable(stream: Stream) { return stream.access === 'write' }

export function useAI(host: ReturnType<typeof createHost>, terms: Map<string, Terminal>,
  busy: () => boolean, open: (profile: Profile) => void,
  send: (intent: Intent) => Promise<boolean>, notice: (error: Error) => void) {
  const ws = useWorkspace()
  const prefs = usePreferences()
  const enabled = computed(() => prefs.saved.aiEnabled === true)
  const streams = new Map<string, Stream>()
  const manual = new Set<string>()
  const requests = new Map<string, RequestCache>()
  const approval = shallowRef<Approval>()
  const composing = new Set<string>()
  const audit = shallowRef<string[]>([])
  let closing = false
  let opening = false
  let stopListening: (() => void) | undefined
  let timer: ReturnType<typeof setInterval> | undefined

  function log(event: string, id: string) {
    audit.value = [new Date().toLocaleTimeString() + '　' + event + '　' + ws.name(id), ...audit.value].slice(0, 50)
  }

  function refresh(id: string, stream: Stream) {
    const s = ws.session(id)
    if (!s || stream !== streams.get(id)) return
    const task = stream.active
    if (task && !task.active) {
      log('任务 ' + task.status, id)
      if (task.status === 'unknown') manual.add(id)
      stream.active = undefined
      if (stream.access === 'off') {
        revoke(id)
        if (task.status === 'unknown') notice(new Error('已接管，请检查原命令是否仍在运行'))
        return
      }
    }
    s.ai = manual.has(id) && stream.access === 'write' ? 'paused'
      : stream.active ? stream.active.status === 'stopping' ? 'stopping' : 'running'
        : stream.access === 'off' ? undefined : stream.access
  }

  function revoke(id: string) {
    const stream = streams.get(id)
    streams.delete(id)
    stream?.active?.unknown('revoked')
    const s = ws.session(id)
    if (s) s.ai = undefined
    if (stream) log('结束共享', id)
  }

  function share(id: string, access: Access) {
    const s = ws.session(id)
    if (!s?.connected || !enabled.value || streams.get(id)?.active) return
    if (access === 'write' && (composing.has(id) || terms.get(id)?.buffer.active.type === 'alternate')) {
      notice(new Error('请先结束输入或退出全屏终端程序'))
      return
    }
    revoke(id)
    if (access === 'off') return
    // 用户选择读写时明确确认当前 Shell 空闲。此权限不跨断开或重连。
    manual.delete(id)
    const stream: Stream = { access, tasks: new Map(), live: new Output(), decoder: new TextDecoder(), heartbeat: 0 }
    streams.set(id, stream)
    refresh(id, stream)
    log(access === 'read' ? '只读共享' : '授权读写', id)
  }

  function human(id: string) {
    const stream = streams.get(id)
    if (!stream || (stream.access !== 'write' && !stream.active)) return
    manual.add(id)
    stream.active?.unknown('human_input')
    refresh(id, stream)
  }
  function ime(id: string, active: boolean) {
    if (active) { composing.add(id); human(id) }
    else composing.delete(id)
  }

  function takeOver(id: string) {
    const stream = streams.get(id)
    if (!stream) return
    const task = stream.active
    if (!task) { revoke(id); return }
    // 先阻止新的请求，再按原任务的边界决定是否能向前台发送中断。
    stream.access = 'off'
    void task.stop('human')
  }

  function output(id: string, bytes: Uint8Array) {
    const stream = streams.get(id)
    if (!stream) return
    const text = stream.decoder.decode(bytes, { stream: true })
    stream.live.append(text)
    stream.active?.feed(text)
  }

  async function requestOpen(req: AIRequest, request: string) {
    if (busy() || opening || prefs.saving || prefs.readOnly) return fail('BUSY')
    const p = req.args.profile as Profile
    if (!p || profileError(p)) return fail('INVALID_INPUT')
    opening = true
    try {
      const allow = await new Promise<boolean>(resolve => {
        const timeout = setTimeout(() => finish(false), 60000)
        function finish(value: boolean) {
          clearTimeout(timeout)
          approval.value = undefined
          resolve(value)
        }
        approval.value = { request, profile: p, finish }
      })
      if (!allow || closing || !enabled.value || busy() || prefs.saving) return fail('DENIED')
      await prefs.load(host.preferences)
      const list = prefs.saved.profiles
      const saved = Array.isArray(list) && list.find(v => !profileError(v) && v.name === p.name &&
        v.group === p.group && endpoint(v) === endpoint(p))
      if (!saved || prefs.notice || closing || !enabled.value || busy()) return fail('PROFILE_CHANGED')
      open(saved)
      log('请求打开会话', '')
      return { ok: true, status: 'opening', hint: '用 mitshell_list_windows 查看新标签，需在该窗口明确选择共享权限。' }
    } finally { opening = false }
  }

  async function handle(req: AIRequest, request: string): Promise<AIReply> {
    const { args: a, owner, tool } = req
    if (tool === 'mitshell_list_windows') {
      if (!enabled.value) return { ok: true, enabled: false }
      return { ok: true, enabled: true, active: ws.active, panes: [...ws.panes], direction: ws.dir,
        tabs: ws.sessions.map(s => ({ terminalId: s.id, name: s.name, pane: s.pane, connected: s.connected,
          pending: !!s.pending, selected: ws.visible(s.id), access: s.ai ?? 'off' })) }
    }
    if (tool === 'peer_input' && !owner && !closing && a.terminalId) {
      human(a.terminalId)
      return { ok: true }
    }
    if (!enabled.value || closing) return fail('DISABLED')
    if (tool === 'keepalive') {
      let active = false
      for (const stream of streams.values()) if (stream.active?.owner === owner) {
        stream.heartbeat = Date.now()
        active = true
      }
      return { ok: true, active }
    }
    if (tool === 'mitshell_terminal_open') return requestOpen(req, request)
    const id = a.terminalId ?? ''
    const term = terms.get(id)
    const stream = streams.get(id)
    if (!term || !ws.session(id)?.connected) return fail('SESSION_CLOSED')
    if (!stream || stream.access === 'off') return fail('NOT_SHARED')
    if (tool === 'mitshell_terminal_read') {
      if (a.cursor !== undefined) return { ok: true, ...stream.live.read(a.cursor) }
      return { ...snapshot(term, a.lines, a.offset), cursor: stream.live.end }
    }
    if (tool.startsWith('mitshell_task_')) {
      const task = stream.tasks.get(a.taskId ?? '')
      if (!task || task.owner !== owner) return fail('NOT_FOUND')
      if (tool === 'mitshell_task_status') return task.info()
      if (tool === 'mitshell_task_cancel') return task.stop('ai')
      const data = await task.read(a.cursor, a.waitMs)
      return streams.get(id) === stream && isWritable(stream) ? data : fail('DENIED')
    }
    if (stream.access !== 'write') return fail('READ_ONLY')
    if (stream.owner && stream.owner !== owner) return fail('BUSY')
    if (manual.has(id) || composing.has(id)) return fail('HUMAN_INPUT')
    if (busy() || stream.inserting || stream.active || term.buffer.active.type === 'alternate') return fail('BUSY')
    const input = tool === 'mitshell_terminal_input'
    if (!input && tool !== 'mitshell_terminal_exec') return fail('INVALID_INPUT')
    const text = input ? a.text : a.command
    if (!text?.trim() || /[\x00-\x1f\x7f-\x9f\u2028\u2029]/.test(text)) return fail('INVALID_INPUT')
    const write: Write = async (value, valid) => {
      try {
        return await send({ source: 'ai', targets: [id], text: value, valid: () =>
          valid() && streams.get(id) === stream && !manual.has(id) && !!ws.session(id)?.connected &&
          (value === '\x03' || (enabled.value && stream.access === 'write' && !busy())) })
      } catch { return false }
    }
    stream.owner = owner
    if (input) {
      stream.inserting = true
      const sent = await write(text, () => !stream.active)
      stream.inserting = false
      human(id)
      log('填入文本，等待接管', id)
      return sent ? { ok: true, status: 'inserted' } : fail('OUTCOME_UNKNOWN')
    }
    const task = new SharedTask(owner, a.requestId!, write, () => refresh(id, stream))
    stream.active = task
    stream.heartbeat = Date.now()
    if (stream.tasks.size >= 16) stream.tasks.delete(stream.tasks.keys().next().value!)
    stream.tasks.set(task.id, task)
    refresh(id, stream)
    log('开始执行', id)
    return task.start(text, a.continuous ? null : a.timeoutMs ?? prefs.aiTimeout * 1000)
  }

  // 同一客户端的相同请求只执行一次。只保留摘要和响应，不记录命令原文。
  async function process(request: string, raw: string) {
    let result: AIReply
    try {
      const req = JSON.parse(raw) as AIRequest
      const key = req.args.requestId && req.owner + '/' + req.args.requestId
      if (!key) result = await handle(req, request)
      else {
        const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(raw))
        const signature = Array.from(new Uint8Array(bytes)).join('.')
        const old = requests.get(key)
        if (old) result = old.signature === signature ? await old.result : fail('REQUEST_CONFLICT')
        else if (requests.size >= 4096) result = fail('REQUEST_LIMIT')
        else {
          const pending = handle(req, request)
          requests.set(key, { signature, result: pending })
          result = await pending
        }
      }
    } catch { result = fail('OUTCOME_UNKNOWN') }
    await host.replyAI(request, result).catch(() => {})
  }
  function clear() {
    approval.value?.finish(false)
    for (const id of streams.keys()) takeOver(id)
  }
  watch(enabled, value => { if (!value) clear() }, { flush: 'sync' })
  watch(() => ws.sessions.filter(s => s.connected).map(s => s.id), ids => {
    for (const id of streams.keys()) if (!ids.includes(id)) revoke(id)
    for (const id of manual) if (!ids.includes(id)) manual.delete(id)
    for (const id of composing) if (!ids.includes(id)) composing.delete(id)
  }, { flush: 'sync' })
  onMounted(() => {
    stopListening = host.onAI?.(process, request => {
      if (approval.value?.request === request) approval.value.finish(false)
    })
    timer = setInterval(() => {
      for (const stream of streams.values()) {
        if (stream.active && Date.now() - stream.heartbeat > 20000) void stream.active.stop('client_lost')
      }
    }, 4000)
  })
  onBeforeUnmount(() => {
    closing = true
    stopListening?.()
    clearInterval(timer)
    approval.value?.finish(false)
    for (const id of streams.keys()) revoke(id)
  })
  return reactive({ enabled, approval, share, human, ime, output, takeOver, audit })
}
