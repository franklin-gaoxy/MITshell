import type { AIState, AIEvent } from '../core/aiPolicy'
import type { Transport, Input, Receipt } from '../core/send'
import type { PreferencesPort } from '../core/settings'
import type { SSHPort } from '../core/ssh'
import type { FilePort, ProgressListener } from '../components/transfer/files'
import type { LogPort } from '../core/logging'
import type { KeyChange, SecretPort } from '../core/secrets'

// 密钥管理仅交换公钥信息、用户选择的路径及一次性导入口令。
export interface KeyInfo {
  id: string; name: string; algorithm: string; fingerprint: string; public: string
}
export interface KeyPort {
  ListKeys(): Promise<KeyInfo[]>
  CreateKey(name: string): Promise<KeyInfo>
  ImportKey(name: string, path: string, passphrase: string): Promise<KeyInfo>
  ExportKey(id: string, passphrase: string): Promise<string>
  PickPrivateKey(): Promise<string>
}
export interface DirectoryPort {
  DataDirectory(): Promise<{ root: string; pending: string; reuse: boolean }>
  PickDataDirectory(): Promise<string>
  SavePreferencesAt(global: Record<string, unknown>, dest: string, reuse: boolean): Promise<void>
}
export type Bridge = FilePort & KeyPort & DirectoryPort & SSHPort & LogPort & SecretPort & {
  PrepareDialog(id: string, title: string, width: number, height: number): Promise<boolean>
  ShowDialog(id: string, title: string): Promise<boolean>
  DisposeDialog(id: string): Promise<void>
  AIState(): Promise<AIState>
  RecentAI(): Promise<AIEvent[]>
  RecordAI(owner: string, terminal: string, action: string, result: string): Promise<void>
  AIReply(id: string, response: Record<string, unknown>): Promise<void>
  ComposePeers(): Promise<{ id: string; label: string }[]>
  Send(input: Input): Promise<Receipt>
  Fullscreen(enabled: boolean): Promise<void>
  Quit(): Promise<void>
  NewWindow(): Promise<void>
  LoadPreferences(): Promise<{ global: Record<string, unknown> | null; notice: string; readOnly: boolean }>
  SavePreferences(global: Record<string, unknown>): Promise<void>
  SaveCatalogPreferences(global: Record<string, unknown>, changes: KeyChange[]): Promise<void>
  SaveSessionPassword(global: Record<string, unknown>, index: number, previous: string, password: string): Promise<void>
  SaveBatchPreferences(global: Record<string, unknown>, count: number, password: string): Promise<void>
}
export function desktopBridge() {
  return (window as Window & { go?: { main?: { Bridge?: Bridge } } }).go?.main?.Bridge
}

export function createHost() {
  const bridge = desktopBridge()
  if (!bridge) throw new Error('桌面服务未就绪')
  const runtime = (window as Window & { runtime?: {
    WindowSetDarkTheme?(): void
    WindowSetLightTheme?(): void
    WindowSetSystemDefaultTheme?(): void
    EventsOn(name: 'ai-request', fn: (id: string, data: string) => void): () => void
    EventsOn(name: 'sftp-progress', fn: ProgressListener): () => void
    EventsOn(name: string, fn: (id: string) => void): () => void
  } }).runtime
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
      if (base === 'dark') runtime?.WindowSetDarkTheme?.()
      else if (base === 'light') runtime?.WindowSetLightTheme?.()
      else runtime?.WindowSetSystemDefaultTheme?.()
    },
    onAI(request: (id: string, data: string) => void, expired: (id: string) => void) {
      const stop = runtime?.EventsOn('ai-request', request)
      const cancel = runtime?.EventsOn('ai-expired', expired)
      return () => { stop?.(); cancel?.() }
    },
    aiState: () => bridge.AIState(),
    recentAI: () => bridge.RecentAI(),
    recordAI: (owner: string, id: string, action: string, result: string) => bridge.RecordAI(owner, id, action, result),
    replyAI: (id: string, response: Record<string, unknown>) => bridge.AIReply(id, response),
    composePeers: () => bridge.ComposePeers(),
    files: bridge as FilePort,
    // 文件窗口关闭后解除事件订阅。
    onFileProgress(fn: ProgressListener) { return runtime?.EventsOn('sftp-progress', fn) },
    logs: bridge as LogPort,
    onLogFailure(fn: (id: string) => void) {
      return runtime?.EventsOn('log-failed', fn)
    },
    keys: bridge as KeyPort,
    directory: bridge as DirectoryPort,
    ssh: bridge as SSHPort,
    secrets: bridge as SecretPort,
    transport,
    preferences,
    // 批量创建时密码仅作为独立宿主参数，不合并进 global。
    saveCatalog: (global: Record<string, unknown>, changes: KeyChange[]) =>
      bridge.SaveCatalogPreferences(global, changes),
    saveSessionPassword: (global: Record<string, unknown>, index: number, previous: string, password: string) =>
      bridge.SaveSessionPassword(global, index, previous, password),
    saveBatch: (global: Record<string, unknown>, count: number, password: string) =>
      bridge.SaveBatchPreferences(global, count, password),
    fullscreen: (enabled: boolean) => bridge.Fullscreen(enabled),
    quit: () => bridge.Quit(),
    newWindow: () => bridge.NewWindow(),
  }
}
