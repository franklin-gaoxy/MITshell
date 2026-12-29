import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { defineComponent, nextTick, ref } from 'vue'
import { createApp } from 'vue'
import { Terminal } from '@xterm/xterm'
import { useShell } from '../src/composables/useShell'
import { useWorkspace } from '../src/core/workspace'
import type { Bridge } from '../src/adapters/host'

// @vitest-environment happy-dom

describe('断开后 Enter 重连', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    const bridge: Partial<Bridge> = {
      Send: vi.fn(async () => ({ sessionId: '', output: '' })),
      LoadPreferences: vi.fn(async () => ({ global: { showSessionsOnStartup: false }, notice: '', readOnly: false })),
      SavePreferences: vi.fn(),
      Fullscreen: vi.fn(),
      Quit: vi.fn(),
      NewWindow: vi.fn(),
      ConnectSSH: vi.fn(),
      ReadSSH: vi.fn(),
      CloseSSH: vi.fn(),
      ResizeSSH: vi.fn(),
      StartLog: vi.fn(),
      StopLog: vi.fn(),
      OpenLogs: vi.fn(),
    }
    Object.defineProperty(window, 'go', {
      value: { main: { Bridge: bridge } },
      configurable: true,
    })
    Object.defineProperty(window, 'runtime', {
      value: {
        EventsOn: vi.fn(() => () => {}),
        WindowSetDarkTheme: vi.fn(),
        WindowSetLightTheme: vi.fn(),
        WindowSetSystemDefaultTheme: vi.fn(),
      },
      configurable: true,
    })
  })

  it('断开时按 Enter 打开重新连接面板，普通字符不触发', async () => {
    const shell = ref<ReturnType<typeof useShell>>()
    const app = createApp(defineComponent({
      setup() {
        shell.value = useShell()
        return () => null
      },
    }))
    app.mount(document.createElement('div'))
    await nextTick()
    await new Promise(r => setTimeout(r, 0))

    const ws = useWorkspace()
    const profile = { name: '测试', host: 't.invalid', port: 22, user: 'u', group: '' }
    ws.attach('ssh-1', profile, '', false)
    ws.session('ssh-1')!.connected = false
    const term = { onResize: vi.fn(), cols: 80, rows: 24, hasSelection: vi.fn(() => false), writeln: vi.fn() } as unknown as Terminal
    shell.value!.register('ssh-1', term)

    expect(shell.value!.ssh.panel).toBeUndefined()
    shell.value!.send('ssh-1', { source: 'terminal', text: 'a' })
    expect(shell.value!.ssh.panel).toBeUndefined()
    expect(term.writeln).not.toHaveBeenCalled()
    shell.value!.send('ssh-1', { source: 'terminal', text: '\r' })
    expect(shell.value!.ssh.panel?.reconnect).toBe(true)
    expect(shell.value!.ssh.panel?.anchor).toBe('ssh-1')
    // 提示由连接流程写入终端：未记住密码时只弹登录框，不在终端里留一行提示
    expect(term.writeln).not.toHaveBeenCalled()

    app.unmount()
  })
})
