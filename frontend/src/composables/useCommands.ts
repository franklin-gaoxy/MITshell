import { nextTick, reactive, ref, shallowRef, type Ref } from 'vue'
import { sensitive, remember, copyGroups, type Group, type Command, type HistoryEntry } from '../core/commands'
import { useWorkspace, type Id } from '../core/workspace'
import { usePreferences, type PreferencesPort } from '../core/settings'
import type { Scope } from '../core/prompts'
import type { Intent } from '../core/send'
import type ComposePane from '../components/command/ComposePane.vue'

export interface Request {
  text: string
  selection?: string
  source: 'quick' | 'shortcut' | 'composer' | 'history'
  execute: boolean
  clear?: () => void
}

// 命令按钮、历史、撰写只构造意图，传输和结果归属交给同一个发送器。
export function useCommands(port: PreferencesPort, editor: Ref<InstanceType<typeof ComposePane> | undefined>,
  deliver: (intent: Intent) => Promise<boolean>, reveal: () => void, notice: (error: unknown) => void,
  otherWindows?: () => Promise<Id[]>) {
  const ws = useWorkspace()
  const prefs = usePreferences()
  const panel = ref<'manager' | 'history'>()
  const target = shallowRef<Request>()
  const entries = ref<HistoryEntry[]>([])
  const privateMode = ref(false)
  const error = ref('')
  const group = ref(0)
  // 发送完成时列表可能已有变化，按条目引用删除。
  function remove(entry: HistoryEntry) {
    const index = entries.value.indexOf(entry)
    if (index >= 0) entries.value.splice(index, 1)
  }

  // 只保存手工定义的按钮；不将当前草稿、历史和会话写入配置。
  async function saveGroups(groups: Group[], index: number) {
    try {
      error.value = ''
      await prefs.update(port, { quickGroups: copyGroups(groups) })
      group.value = index
      panel.value = undefined
    } catch (err) {
      error.value = err instanceof Error ? err.message : '保存失败'
    }
  }
  // 高度与命令配置共用版本检查和原子保存。
  async function resize(height: number) {
    try { await prefs.update(port, { composeHeight: height }) }
    catch (err) { notice(err) }
  }
  // 先关闭弹窗让浏览器还焦，再恢复编辑器的插入点。
  async function fill(text: string) {
    panel.value = undefined
    reveal()
    await nextTick()
    editor.value?.insert(text)
  }
  // 快照正文和选择，确认、失败和取消都不得误清空其他草稿。
  async function execute(request: Request, ids: readonly Id[], selection: boolean, enter = request.execute) {
    const text = selection ? request.selection : request.text
    if (!text || !ids.length) return
    const record = !privateMode.value && !(selection && sensitive(request.text))
    const ok = await deliver({ source: request.source, targets: ids, text, execute: enter })
    if (!ok) return
    if (record && !privateMode.value) remember(entries.value, text, enter)
    if (!selection && prefs.effective.clearAfterSend) request.clear?.()
  }
  // 对话框提交后立即丢弃目标选择，不保持群发状态。
  function confirmTargets(ids: Id[], selection: boolean, enter: boolean) {
    const request = target.value
    target.value = undefined
    if (request) void execute(request, [...ids], selection, enter)
  }
  async function setScope(scope: Scope) {
    if (scope === prefs.composeScope) return
    try { await prefs.update(port, { composeScope: scope }) }
    catch (err) { notice(new Error('发送范围未更改。' + String(err))) }
  }
  const discovering = ref(false)
  // 先冻结本地目标与原文。跨窗口发现失败时不退回仅发送到本窗口。
  async function submit(request: Request, selection: boolean) {
    const scope = prefs.composeScope
    if (discovering.value) return
    if (scope === 'current') return execute(request, [ws.active], selection)
    const ids = ws.sessions.filter(s => s.connected).map(s => s.id)
    if (scope === 'all') {
      discovering.value = true
      try {
        if (!otherWindows) throw new Error('当前版本不支持跨窗口发送')
        ids.push(...await otherWindows())
      } catch (err) { notice(new Error(String(err))); return }
      finally { discovering.value = false }
    }
    if (!ids.length) return notice(new Error('没有已连接的会话'))
    return execute(request, ids, selection)
  }
  // 手选目标仅覆盖本次，不改变左侧范围开关。
  function compose(action: 'submit' | 'send-selection' | 'send-to') {
    const doc = editor.value?.snapshot()
    if (!doc?.text) return
    const request: Request = { ...doc, source: 'composer', execute: true }
    if (action === 'send-to') target.value = request
    else void submit(request, action === 'send-selection')
  }
  // 填入模式不会因右键或快捷键改为执行。
  function quick(command: Command, choose = false, shortcut = false) {
    if (command.mode === 'fill') return void fill(command.text)
    const request: Request = {
      source: shortcut ? 'shortcut' : 'quick', text: command.text, execute: command.mode === 'run',
    }
    if (choose) target.value = request
    else void execute(request, [ws.active], false)
  }
  // 历史仅保存文本与回车意图，重用时重新确定目标。
  function reuse(entry: HistoryEntry, mode: 'fill' | 'current' | 'choose') {
    panel.value = undefined
    if (mode === 'fill') return void fill(entry.text)
    const request: Request = { source: 'history', text: entry.text, execute: entry.execute }
    if (mode === 'choose') target.value = request
    else void execute(request, [ws.active], false)
  }
  return reactive({ panel, target, entries, privateMode, error, group, remove, saveGroups, resize, setScope, discovering, compose, quick, reuse, confirmTargets })
}
