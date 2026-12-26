import type { Transport } from '../src/core/send'
import type { PreferencesPort } from '../src/core/settings'
import { newCommand, type Group } from '../src/core/commands'
import { useWorkspace } from '../src/core/workspace'

export function examples(): Group[] {
  return [{ name: '常用', items: ['pwd', 'ls -la', 'df -h', 'whoami'].map(label => ({
    ...newCommand(), label, text: label, mode: 'run' as const,
  })) }]
}

const profile = { name: '测试', host: 'test.invalid', user: 'tester', port: 22, group: '' }
export function splitWorkspace() {
  const ws = useWorkspace()
  ws.attach('ssh-a', { ...profile, name: '开发' }, '', false)
  ws.attach('ssh-b', { ...profile, name: '生产' }, 'ssh-a', false)
  ws.focus('ssh-a')
  ws.split('right', 'ssh-b')
  return ws
}

let serial = 0
export function attach(ws: ReturnType<typeof useWorkspace>, anchor = ws.active, name = '运维') {
  const id = 'ssh-new-' + (++serial)
  if (!ws.attach(id, { ...profile, name }, anchor, false)) throw new Error('attach failed')
  return id
}

export const preview: Transport = {
  async send(input) {
    if (input.version !== 1 || !/^[a-z0-9][a-z0-9-]{0,63}$/.test(input.sessionId)
      || !['terminal','paste','composer','quick','history','shortcut'].includes(input.source))
      throw new Error('无效的回显请求')
    return { sessionId: input.sessionId, output: input.text.replace(/\r\n?|\n/g, '\r\n') }
  },
}

// 测试专用内存配置。
export function memoryPreferences(): PreferencesPort {
  let saved: Record<string, unknown> | null = null
  return {
    async load() { return { global: saved && { ...saved } } },
    async save(global) { saved = { ...global } },
  }
}
