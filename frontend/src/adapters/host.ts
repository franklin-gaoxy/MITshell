import type { Transport, Input, Receipt } from '../core/send'
import type { PreferencesPort } from '../core/settings'

type Bridge = {
  Send(input: Input): Promise<Receipt>
  Fullscreen(enabled: boolean): Promise<void>
  Quit(): Promise<void>
  NewWindow(): Promise<void>
  LoadPreferences(): Promise<{ global: Record<string, unknown> | null; notice: string; readOnly: boolean }>
  SavePreferences(global: Record<string, unknown>): Promise<void>
}
export const preview: Transport = {
  async send(input) {
    if (input.version !== 1 || !/^[a-z0-9][a-z0-9-]{0,63}$/.test(input.sessionId)
      || !['terminal','paste','composer','quick','history','shortcut'].includes(input.source))
      throw new Error('无效的回显请求')
    return { sessionId: input.sessionId, output: input.text.replace(/\r\n?|\n/g, '\r\n') }
  },
}

// 浏览器入口不落盘，仅本轮运行内有效。
export function memoryPreferences(): PreferencesPort {
  let saved: Record<string, unknown> | null = null
  return {
    async load() { return { global: saved && { ...saved } } },
    async save(global) { saved = { ...global } },
  }
}

export function createHost() {
  const bridge = (window as Window & { go?: { main?: { Bridge?: Bridge } } }).go?.main?.Bridge
  const transport: Transport = bridge ? { send: input => bridge.Send(input) } : preview
  const preferences: PreferencesPort = bridge ? {
    async load() {
      const { global, notice, readOnly } = await bridge.LoadPreferences()
      return { global, notice: notice || undefined, readOnly: readOnly || undefined }
    },
    save: global => bridge.SavePreferences(global),
  } : memoryPreferences()
  return {
    transport,
    preferences,
    name: bridge ? 'Go' : 'Web',
    async fullscreen(enabled: boolean) {
      if (bridge) return bridge.Fullscreen(enabled)
      if (enabled) await document.documentElement.requestFullscreen()
      else if (document.fullscreenElement) await document.exitFullscreen()
    },
    async quit() {
      if (bridge) return bridge.Quit()
      throw new Error('浏览器预览不支持退出，请直接关闭标签页')
    },
    async newWindow() {
      if (bridge) return bridge.NewWindow()
      throw new Error('浏览器预览不支持新建窗口，请再打开一个页面')
    },
  }
}
