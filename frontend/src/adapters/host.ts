import type { Transport, Input, Receipt } from '../core/send'
import type { PreferencesPort } from '../core/settings'
import type { SSHPort } from '../core/ssh'
import type { LogPort } from '../core/logging'

type Bridge = SSHPort & LogPort & {
  Send(input: Input): Promise<Receipt>
  Fullscreen(enabled: boolean): Promise<void>
  Quit(): Promise<void>
  NewWindow(): Promise<void>
  LoadPreferences(): Promise<{ global: Record<string, unknown> | null; notice: string; readOnly: boolean }>
  SavePreferences(global: Record<string, unknown>): Promise<void>
}
export function desktopBridge() {
  return (window as Window & { go?: { main?: { Bridge?: Bridge } } }).go?.main?.Bridge
}

export function createHost() {
  const bridge = desktopBridge()
  if (!bridge) throw new Error('桌面服务未就绪')
  const transport: Transport = {
    async send(input) {
      try { return await bridge.Send(input) }
      catch (e) { throw e instanceof Error ? e : new Error(String(e)) }
    },
  }
  const preferences: PreferencesPort = {
    async load() {
      const { global, notice, readOnly } = await bridge.LoadPreferences()
      return { global, notice: notice || undefined, readOnly: readOnly || undefined }
    },
    save: global => bridge.SavePreferences(global),
  }
  return {
    titleTheme(base?: 'light' | 'dark') {
      const runtime = (window as Window & { runtime?: {
        WindowSetDarkTheme?(): void
        WindowSetLightTheme?(): void
        WindowSetSystemDefaultTheme?(): void
      } }).runtime
      if (base === 'dark') runtime?.WindowSetDarkTheme?.()
      else if (base === 'light') runtime?.WindowSetLightTheme?.()
      else runtime?.WindowSetSystemDefaultTheme?.()
    },
    logs: bridge as LogPort,
    onLogFailure(fn: (id: string) => void) {
      const runtime = (window as Window & { runtime?: { EventsOn(name: string, fn: (id: string) => void): () => void } }).runtime
      return runtime?.EventsOn('log-failed', fn)
    },
    ssh: bridge as SSHPort,
    transport,
    preferences,
    fullscreen: (enabled: boolean) => bridge.Fullscreen(enabled),
    quit: () => bridge.Quit(),
    newWindow: () => bridge.NewWindow(),
  }
}
