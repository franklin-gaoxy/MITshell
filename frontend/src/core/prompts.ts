import type { Source } from './send'

export const scopes = { current: '仅当前', window: '全部窗口', all: '全部 MITshell' } as const
export type Scope = keyof typeof scopes
export function isScope(value: unknown): value is Scope {
  return typeof value === 'string' && Object.hasOwn(scopes, value)
}

export const prompts = {
  confirmMultilinePaste: '向终端粘贴多行内容',
  confirmMultilineSend: '撰写、快速命令或历史发送多行内容',
  confirmBroadcast: '同时发送到多个会话',
  confirmDeleteSession: '删除会话及其已保存的凭据',
  confirmDeleteFolder: '删除空会话文件夹',
  confirmDeleteHighlight: '删除突出显示集',
  confirmDeleteRemote: '永久删除远端文件或文件夹（含所有子项）',
  showSendFailure: '发送失败详情',
  showShortcutConflict: '快捷键被重新分配',
  showStyleError: '导入风格失败',
} as const
export type Prompt = keyof typeof prompts
export const promptKeys = Object.keys(prompts) as Prompt[]
export const promptSections = [
  { title: '发送', keys: promptKeys.slice(0, 3) },
  { title: '删除', keys: promptKeys.slice(3, 7) },
  { title: '操作提示', keys: promptKeys.slice(7) },
]

// 确认一次只记住本次触发的项目。普通多行发送不能替用户关闭群发或粘贴确认。
export function sendPrompts(source: Source, multiline: boolean, count: number): Prompt[] {
  const result: Prompt[] = []
  if (multiline) result.push(source === 'paste' ? 'confirmMultilinePaste' : 'confirmMultilineSend')
  if (count > 1) result.push('confirmBroadcast')
  return result
}
