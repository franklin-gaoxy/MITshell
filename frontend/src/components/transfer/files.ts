// 双栏共享文件元数据。传输请求只携带目录标识，文件字节留在宿主侧。
export interface RemoteEntry {
  name: string
  directory: boolean
  regular: boolean
  size: number
  modified: number
}
export type BatchItem = Pick<RemoteEntry, 'name' | 'directory'>
export type BatchAction = 'download' | 'move' | 'delete'
export interface FileBatch {
  dir: string
  action: BatchAction
  items: BatchItem[]
  target?: string
  confirmed?: boolean
}
export interface BatchResult { done: number; skipped: number; errors: string[] | null; canceled: boolean }
export type FileAction = 'mkdir' | 'rename' | 'move'
export interface LocalPlace {
  name: string
  path: string
  kind: 'desktop' | 'computer' | 'drive' | 'download' | 'folder'
}
export interface LocalList {
  path: string
  token: string
  parent: boolean
  entries: RemoteEntry[]
}
export type LocalAction = 'home' | 'up' | 'refresh' | 'choose' | 'enter' | 'path'
export interface ItemRequest {
  token: string
  remote: string
  name: string
  folder: boolean
  upload: boolean
  job: string
}

export interface EditInfo { remote: string; local: string; auto: boolean; status: string }
export interface FilePort {
  PickEditor(): Promise<string>
  EditRemote(id: string, dir: string, name: string, kind: string, auto: boolean): Promise<EditInfo>
  ListRemoteEdits(id: string): Promise<EditInfo[]>
  StopRemoteEdit(id: string, remote: string): Promise<void>
  PauseTransfer(id: string, paused: boolean): Promise<void>
  ListLocalPlaces(): Promise<LocalPlace[]>
  ListLocal(id: string, token: string, action: LocalAction, name: string): Promise<LocalList>
  TransferItem(id: string, request: ItemRequest): Promise<{ name: string; skipped: number }>
  ListRemote(id: string, dir: string): Promise<{ path: string; entries: RemoteEntry[] }>
  TransferFile(id: string, remote: string, upload: boolean): Promise<string>
  TransferFolder(id: string, remote: string, upload: boolean): Promise<{ name: string; skipped: number }>
  ChangeRemote(id: string, action: FileAction, dir: string, name: string, value: string): Promise<void>
  BatchRemote(id: string, request: FileBatch): Promise<BatchResult>
  CancelTransfer(id: string): Promise<void>
}
export type ProgressListener = (id: string, done: number, total: number, job?: string) => void

// 目录为服务器返回的规范路径，始终使用远端分隔符。
export function childPath(dir: string, name: string) {
  return (dir === '/' ? '' : dir) + '/' + name
}

// 进度和目录列表使用相同的二进制容量单位。
export function fileSize(bytes: number) {
  const units = ['B', 'KiB', 'MiB', 'GiB', 'TiB']
  let index = 0
  while (bytes >= 1024 && index < units.length - 1) { bytes /= 1024; index++ }
  return bytes.toFixed(index ? 1 : 0) + ' ' + units[index]
}
