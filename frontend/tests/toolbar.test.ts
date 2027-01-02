// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { createPinia } from 'pinia'
import { EditorView } from '@codemirror/view'
import { createApp, nextTick } from 'vue'
import App from '../src/App.vue'
import { readFileSync } from 'node:fs'
import { useWorkspace } from '../src/core/workspace'
import { settingsError, usePreferences } from '../src/core/settings'
import { baseline, blocked, disabled, rights, setRule } from '../src/core/aiPolicy'
import { newProfile, sessionDefaults } from '../src/core/ssh'

// 使用内存偏好与模拟宿主，不加载桌面绑定或真实终端。
const host = vi.hoisted(() => ({
  keys: { ListKeys: vi.fn(), CreateKey: vi.fn(), PickPrivateKey: vi.fn(), ImportKey: vi.fn(), ExportKey: vi.fn() },
  directory: { DataDirectory: vi.fn(), PickDataDirectory: vi.fn(), SavePreferencesAt: vi.fn() },
  saveSessionPassword: vi.fn(), saveCatalog: vi.fn(), saveBatch: vi.fn(), titleTheme: vi.fn(), onLogFailure: () => vi.fn(),
  onAI: vi.fn(), replyAI: vi.fn(),
  logs: { PickLogDirectory: vi.fn(), StartLog: vi.fn(), PauseLog: vi.fn(), StopLog: vi.fn() },
  transport: { send: vi.fn() },
  files: { PauseTransfer: vi.fn(), EditRemote: vi.fn(), ListRemoteEdits: vi.fn(), StopRemoteEdit: vi.fn(), PickEditor: vi.fn(), ListLocalPlaces: vi.fn(), ListLocal: vi.fn(), TransferItem: vi.fn(), BatchRemote: vi.fn(), ListRemote: vi.fn(), TransferFile: vi.fn(), TransferFolder: vi.fn(), ChangeRemote: vi.fn(), CancelTransfer: vi.fn() },
  onFileProgress: vi.fn(),
  preferences: { load: vi.fn(), save: vi.fn() },
  secrets: { LoadSecret: vi.fn(), SaveSecret: vi.fn(), DeleteSecret: vi.fn() },
  ssh: { ReadSSH: vi.fn(), ResizeSSH: vi.fn(), CloseSSH: vi.fn(), ConnectSSH: vi.fn() },
}))
vi.mock('../src/adapters/host', () => ({ createHost: () => host, desktopBridge: () => undefined }))
// 记录终端组件的事件入口，按需模拟输入，避免连接真实服务器。
const terminalEvents = vi.hoisted(() => vi.fn())
vi.mock('../src/components/terminal/TerminalView.vue', () => ({ default: {
  template: '<article />', props: ['onRegister', 'onSend', 'onContext'],
  setup(props: unknown) { terminalEvents(props) },
} }))
const first = { name: '样例', host: 'one.invalid', user: 'test', port: 22, group: '' }
const other = { ...first, host: 'two.invalid', group: '分组' }
const root = document.createElement('div')
let app: ReturnType<typeof createApp>
let saved: Record<string, unknown>

// 等待动作派发、偏好加载与 Vue 更新完成。
async function settle() {
  await new Promise(resolve => setTimeout(resolve, 0))
  await nextTick()
}
// 获取工具栏或菜单中的一个按钮。
function button(selector: string) {
  return root.querySelector<HTMLButtonElement>(selector)!
}
// 每个用例独立挂载主窗口，模拟不同会话同名的情况。
beforeEach(async () => {
  vi.clearAllMocks()
  host.files.ListLocal.mockReset()
  saved = { showSessionsOnStartup: false, profiles: [first, other] }
  host.keys.ListKeys.mockResolvedValue([])
  host.saveSessionPassword.mockImplementation(async value => { saved = value })
  host.saveCatalog.mockImplementation(/* 模拟凭据和设置共同提交 */ async value => { saved = value })
  host.saveBatch.mockImplementation(/* 模拟桌面批量提交 */ async value => { saved = value })
  host.preferences.load.mockImplementation(async () => ({ global: saved }))
  host.preferences.save.mockImplementation(async value => { saved = value })
  host.ssh.CloseSSH.mockResolvedValue(undefined)
  host.secrets.LoadSecret.mockResolvedValue({ found: false })
  document.body.appendChild(root)
  app = createApp(App).use(createPinia())
  app.mount(root)
  await settle()
})
// 避免窗口按键监听和悬停计时器污染后续用例。
afterEach(() => {
  app.unmount()
  root.remove()
  vi.useRealTimers()
  vi.restoreAllMocks()
})

it('工具栏顺序、禁用提示和连接状态与当前终端同步', async () => {
  const tools = [...root.querySelectorAll<HTMLButtonElement>('.tool-item button')].slice(0, 6)
  expect(tools.map(b => b.getAttribute('aria-label'))).toEqual(['新建会话', '打开会话管理器', '断开连接', '连接（重新连接当前会话）', '当前会话属性', '搜索终端文本'])
  expect(tools[2].disabled).toBe(true)
  const wrapper = tools[2].parentElement!
  vi.spyOn(wrapper, 'getBoundingClientRect').mockReturnValue(new DOMRect(10, 20, 24, 24))
  vi.useFakeTimers()
  wrapper.dispatchEvent(new PointerEvent('pointerenter'))
  await vi.advanceTimersByTimeAsync(400)
  expect(root.querySelector('[role=tooltip]')?.textContent).toBe('断开连接')
  wrapper.dispatchEvent(new PointerEvent('pointerleave'))
  vi.useRealTimers()
  const ws = useWorkspace()
  ws.attach('ssh-test', first, '', false)
  await nextTick()
  expect(root.querySelector('[role=tooltip]')).toBeNull()
  expect(tools[3].disabled).toBe(true)
  tools[5].click()
  expect(ws.finding).toBe('ssh-test')
  tools[2].click()
  await nextTick()
  expect(host.ssh.CloseSSH).toHaveBeenCalledWith('ssh-test')
  expect(tools[3].disabled).toBe(false)
  tools[3].click()
  await settle()
  expect(root.querySelector('.ssh-login')?.textContent).toContain('重新连接')
})

// 后台命令只能绑定单个目标，目录写入需要重新明确授权。
it('AI 权限兼容旧设置，逐会话保存后台命令并禁止默认命令', async () => {
  const prefs = usePreferences()
  const previous = { ...baseline, catalog: 'write' }
  await prefs.update(host.preferences, { profiles: [first, other], aiPermissions: previous })
  prefs.open()
  await nextTick()
  clickText('.categories', 'AI 与自动化')
  await nextTick()
  const catalog = root.querySelector<HTMLSelectElement>('[aria-label="会话目录与偏好"]')!
  expect(catalog.value).toBe('read')
  catalog.value = 'ask'
  catalog.dispatchEvent(new Event('change'))
  await nextTick()
  expect(root.querySelector('#ssh-commands')).toBeNull()
  const target = root.querySelector<HTMLSelectElement>('[aria-label="选择授权会话"]')!
  target.selectedIndex = 1
  target.dispatchEvent(new Event('change'))
  await nextTick()
  const box = root.querySelector<HTMLTextAreaElement>('#ssh-commands')!
  box.value = 'uptime\nwhoami'
  box.dispatchEvent(new Event('input'))
  await nextTick()
  clickText('.settings footer', '确定')
  await settle()
  expect(saved.aiPermissions).toMatchObject({ catalog: 'ask', rules: [{ rights: { commands: box.value } }] })
  expect(rights(prefs.saved.aiPermissions as typeof baseline, other).commands).toBeUndefined()
  expect(settingsError({ aiPermissions: { ...baseline, defaults: { ...baseline.defaults, commands: 'uptime' } } })).toContain('AI')
})

// 空剪贴板和无选区禁止粘贴、复制，子菜单动作不能发送远程指令。
it('终端右键按会话控制日志和清屏', async () => {
  const id = 'ssh-context'
  useWorkspace().attach(id, first, '', false)
  await nextTick()
  const events = terminalEvents.mock.calls.at(-1)![0]
  host.ssh.ReadSSH.mockReturnValueOnce(new Promise(() => {}))
  const subscribe = () => ({ dispose: vi.fn() })
  const term = { buffer: { active: { cursorX: 0, cursorY: 0, viewportY: 0 } }, cols: 80, rows: 24,
    onResize: subscribe, onCursorMove: subscribe, focus: vi.fn(), hasSelection: () => false, write: vi.fn(), clearSelection: vi.fn() }
  events.onRegister(id, term)
  vi.spyOn(navigator.clipboard, 'readText').mockResolvedValue('')
  host.logs.StartLog.mockResolvedValue('file')
  async function open() {
    events.onContext(new MouseEvent('contextmenu'), id)
    await settle()
  }
  await open()
  for (const label of ['复制', '粘贴']) {
    const action = [...root.querySelectorAll<HTMLButtonElement>('.dropdown button')].find(b => b.textContent?.trim().startsWith(label))
    expect(action?.disabled).toBe(true)
  }
  for (const label of ['开始记录', '暂停', '继续', '停止记录']) {
    button('[data-folder="logs"]').click()
    await settle()
    clickText('.dropdown', label)
    await settle()
    await open()
  }
  expect(host.logs.PauseLog.mock.calls).toEqual([[id, true], [id, false]])
  expect(host.logs.StopLog).toHaveBeenCalledWith(id)
  button('[data-folder="clear-screen"]').click()
  await settle()
  clickText('.dropdown', '清除屏幕和滚动缓冲区')
  expect(term.write).toHaveBeenCalledWith('\x1b[3J\x1b[2J\x1b[H')
  expect(host.transport.send).not.toHaveBeenCalled()
})

it('本地地址栏可切换常用目录和磁盘，此电脑不沿用原传输目标', async () => {
  useWorkspace().attach('ssh-places', first, '', false)
  const entry = { name: 'test.txt', regular: true, directory: false, size: 2, modified: 0 }
  host.files.ListRemote.mockResolvedValue({ path: '/home', entries: [entry] })
  host.files.ListLocal.mockImplementation(async (_id: string, _token: string, _action: string, name: string) => ({
    token: 'local', path: name || 'C:\\home', entries: [entry], parent: name !== 'D:\\',
  }))
  host.files.ListLocalPlaces.mockResolvedValue([
    { name: '桌面', kind: 'desktop', path: 'D:\\Desktop' },
    { name: '此电脑', kind: 'computer', path: '' },
    { name: '系统 (C:)', kind: 'drive', path: 'C:\\' },
    { name: '数据 (D:)', kind: 'drive', path: 'D:\\' },
    { name: '下载', kind: 'download', path: 'H:\\Downloads' },
  ])
  await nextTick()
  button('[aria-label="文件上传与下载（SFTP）"]').click()
  await settle()
  const input = root.querySelector<HTMLInputElement>('.local-path input')!
  const key = (key: string) => input.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }))
  const arrow = button('[aria-label="本地常用位置"]')
  arrow.click()
  await settle()
  expect(root.querySelectorAll('.local-path [role=option]')).toHaveLength(5)
  key('Escape')
  await nextTick()
  expect(root.querySelector('.local-path [role=listbox]')).toBeNull()
  expect(input.value).toBe('C:\\home')
  key('ArrowDown')
  await settle()
  key('End')
  key('Enter')
  await settle()
  expect(input.value).toBe('H:\\Downloads')
  expect(host.files.ListLocal).toHaveBeenLastCalledWith('ssh-places', 'local', 'path', 'H:\\Downloads')
  button('.local-list button').click()
  button('.file-list button[aria-pressed]').click()
  await nextTick()
  expect(button('.remote .pane-name button').disabled).toBe(false)
  arrow.click()
  await settle()
  button('.local-path .computer').click()
  await settle()
  expect(input.value).toBe('此电脑')
  expect(root.querySelectorAll('.drive-list button')).toHaveLength(2)
  expect(button('.remote .pane-name button').disabled).toBe(true)
  expect(button('.local .pane-name button').disabled).toBe(true)
  button('.drive-list button:last-child').click()
  await settle()
  expect(host.files.ListLocal).toHaveBeenLastCalledWith('ssh-places', '', 'path', 'D:\\')
  expect(input.value).toBe('D:\\')
  arrow.click()
  await settle()
  host.files.ListLocal.mockRejectedValueOnce(new Error('无法访问'))
  button('.local-path .download').click()
  await settle()
  expect(root.querySelector('.list-error')?.textContent).toContain('无法访问')
  expect(button('.remote .pane-name button').disabled).toBe(true)
  key('Escape')
  await nextTick()
  expect(input.value).toBe('D:\\')
  button('[aria-label="本地上一级目录"]').click()
  await settle()
  expect(input.value).toBe('此电脑')
  expect(host.files.TransferItem).not.toHaveBeenCalled()
  expect(host.files.ListRemote).toHaveBeenCalledTimes(1)
})

// 地址栏确认新目录后才能传输，编辑始终绑定初始连接。
it('输入本地路径，使用 VS Code 自动回传并在任务中停止', async () => {
  useWorkspace().attach('ssh-edit', first, '', false)
  const file = { name: 'demo.txt', directory: false, regular: true, size: 10, modified: 0 }
  const job = { remote: '/work/demo.txt', local: 'demo.txt', auto: true, status: '等待保存' }
  host.files.ListRemote.mockResolvedValue({ path: '/work', entries: [file] })
  host.files.ListLocal.mockResolvedValue({ path: 'C:/work', token: 'v', parent: true, entries: [file] })
  host.files.EditRemote.mockResolvedValue(job)
  host.files.ListRemoteEdits.mockResolvedValueOnce([]).mockResolvedValue([job])
  await nextTick()
  button('[aria-label="文件上传与下载（SFTP）"]').click()
  await settle()
  const input = root.querySelector<HTMLInputElement>('.local-path input')!
  input.value = 'D:/work'
  input.dispatchEvent(new Event('input'))
  input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }))
  await settle()
  expect(host.files.ListLocal).toHaveBeenLastCalledWith('ssh-edit', 'v', 'path', 'D:/work')
  await rightClick(button('.file-list button[aria-pressed]'))
  clickText('.files .catalog-menu', '使用本地编辑器打开…')
  await settle()
  for (const choice of root.querySelectorAll<HTMLSelectElement>('.remote-editor select')) {
    choice.selectedIndex = 1
    choice.dispatchEvent(new Event('change'))
  }
  clickText('.remote-editor footer', '打开')
  await settle()
  expect(host.files.EditRemote).toHaveBeenCalledWith('ssh-edit', '/work', 'demo.txt', 'code', true)
  clickText('.file-tools', '编辑任务…')
  await settle()
  clickText('.remote-editor', '停止同步')
  await settle()
  expect(host.files.StopRemoteEdit).toHaveBeenCalledWith('ssh-edit', job.remote)
  expect(host.transport.send).not.toHaveBeenCalled()
})

it('远程列表置顶的上级目录只导航，空目录可返回，根目录和本地列表不显示', async () => {
  useWorkspace().attach('ssh-up', first, '', false)
  const file = { name: 'demo.txt', directory: false, regular: true, size: 20, modified: 0 }
  host.files.ListRemote.mockImplementation(async (_id: string, path: string) => {
    if (!path) return { path: '/work/src', entries: [file] }
    return { path: path === '/work/src/..' ? '/work' : '/', entries: [] }
  })
  host.files.ListLocal.mockResolvedValue({ path: 'H:/work', token: 'v', parent: true, entries: [] })
  await nextTick()
  button('[aria-label="文件上传与下载（SFTP）"]').click()
  await settle()
  expect(root.querySelector('.local-list .parent-row')).toBeNull()
  const up = button('.file-list button')
  expect(up.textContent?.trim()).toBe('..')
  up.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, ctrlKey: true, key: 'a' }))
  await nextTick()
  expect(root.querySelectorAll('.file-list [aria-pressed=true]')).toHaveLength(1)
  expect(up.hasAttribute('aria-pressed')).toBe(false)
  up.click()
  await nextTick()
  expect(root.querySelector('.file-list [aria-pressed=true]')).toBeNull()
  expect(host.files.ListRemote).toHaveBeenCalledTimes(1)
  up.dispatchEvent(new MouseEvent('dblclick'))
  await settle()
  expect(host.files.ListRemote).toHaveBeenLastCalledWith('ssh-up', '/work/src/..')
  expect(root.querySelector('.file-list')?.textContent).toContain('此目录为空')
  const key = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true, repeat: false })
  const next = button('.file-list .parent-row')
  expect(next.disabled).toBe(false)
  // 新目录重新挂载了列表，按键时间须晚于 Vue 注册事件的时间。
  const clock = vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 20)
  expect(next.dispatchEvent(key)).toBe(false)
  clock.mockRestore()
  await settle()
  expect(host.files.ListRemote).toHaveBeenLastCalledWith('ssh-up', '/work/..')
  expect(root.querySelector('.file-list .parent-row')).toBeNull()
  expect(button('.file-path [aria-label="上一级目录"]').disabled).toBe(true)
  expect(host.files.TransferItem).not.toHaveBeenCalled()
  expect(host.files.BatchRemote).not.toHaveBeenCalled()
})

it('文件列表仍在加载时，传输窗口已经使用双栏尺寸', async () => {
  const style = document.createElement('style')
  // happy-dom 不解析 dvh，固定视口测试中使用等高的 vh。
  style.textContent = readFileSync('src/styles/dialogs.css', 'utf8').replaceAll('dvh', 'vh')
  document.head.append(style)
  try {
    useWorkspace().attach('ssh-sizing', first, '', false)
    host.files.ListRemote.mockImplementationOnce(() => new Promise(() => {}))
    await nextTick()
    button('[aria-label="文件上传与下载（SFTP）"]').click()
    await settle()
    const dialog = root.querySelector<HTMLDialogElement>('dialog.files')!
    const css = getComputedStyle(dialog)
    expect(parseFloat(css.width)).toBeCloseTo(window.innerWidth * 0.96)
    expect(parseFloat(css.height)).toBeCloseTo(window.innerHeight * 0.94)
  } finally { style.remove() }
})

// 双栏按目录快照传输，进度必须同时匹配会话和当前行，取消后不能继续下一项。
it('双栏传输显示真实进度并隔离本地多选、会话和取消操作', async () => {
  const ws = useWorkspace()
  ws.attach('ssh-dual', first, '', false)
  const file = { name: '说明.txt', directory: false, regular: true, size: 2048, modified: 0 }
  const folder = { ...file, name: '文档', directory: true, regular: false }
  const local = { path: 'C:\\Demo', token: 'view-1', parent: true, entries: [folder, file] }
  host.files.ListRemote.mockResolvedValue({ path: '/work', entries: [file] })
  host.files.ListLocal.mockResolvedValue(local)
  let rejectUpload!: (reason: Error) => void
  host.files.TransferItem.mockImplementationOnce(/* 让第一项持续运行以验证取消 */ () =>
    new Promise((_, reject) => { rejectUpload = reject }))
  await nextTick()
  button('[aria-label="文件上传与下载（SFTP）"]').click()
  await settle()
  expect(host.files.ListLocal).toHaveBeenCalledWith('ssh-dual', '', 'home', '')
  const row = button('.local-list button')
  row.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'a', ctrlKey: true }))
  await nextTick()
  expect(root.querySelectorAll('.local-list [aria-pressed=true]')).toHaveLength(2)
  expect(root.querySelectorAll('.file-list [aria-pressed=true]')).toHaveLength(0)
  ws.attach('ssh-switch', other, 'ssh-dual', false)
  clickText('.pane.local', '上传到远程 →')
  await settle()
  const job = host.files.TransferItem.mock.calls[0][1].job
  expect(host.files.TransferItem).toHaveBeenCalledWith('ssh-dual', {
    token: 'view-1', remote: '/work', name: '文档', folder: true, upload: true, job,
  })
  const progress = host.onFileProgress.mock.calls[0][0]
  progress('ssh-dual', 512, 2048, job)
  progress('ssh-switch', 1024, 2048, job)
  progress('ssh-dual', 1536, 2048, 'stale')
  await nextTick()
  expect(root.querySelector('.queue tbody')?.textContent).toContain('等待中')
  expect(root.querySelector('.meter span')?.textContent).toBe('25%')
  await rightClick(button('.queue tbody tr'))
  clickText('.queue .catalog-menu', '全部暂停')
  await settle()
  expect(host.files.PauseTransfer).toHaveBeenCalledWith('ssh-dual', true)
  expect(root.querySelector('.queue tbody')?.textContent?.match(/已暂停/g)).toHaveLength(2)
  await rightClick(button('.queue tbody tr'))
  clickText('.queue .catalog-menu', '全部恢复')
  await settle()
  expect(host.files.PauseTransfer).toHaveBeenLastCalledWith('ssh-dual', false)
  clickText('.files footer', '取消操作')
  expect(host.files.CancelTransfer).toHaveBeenCalledWith('ssh-dual')
  rejectUpload(new Error('已取消'))
  await settle()
  expect(host.files.TransferItem).toHaveBeenCalledTimes(1)
  expect(root.querySelectorAll('.queue tbody tr')).toHaveLength(2)
  expect(root.querySelector('.queue tbody')?.textContent).not.toContain('等待中')
  host.files.TransferItem.mockResolvedValueOnce({ name: file.name, skipped: 0 })
  button('.file-list button[aria-pressed]').dispatchEvent(new MouseEvent('dblclick'))
  await settle()
  expect(host.files.TransferItem).toHaveBeenLastCalledWith('ssh-dual', expect.objectContaining({
    token: 'view-1', remote: '/work', name: file.name, folder: false, upload: false,
  }))
  expect(host.files.ListLocal).toHaveBeenLastCalledWith('ssh-dual', 'view-1', 'refresh', '')
  expect(root.querySelector('.queue tbody tr:last-child')?.textContent).toContain('已完成')
  host.files.TransferItem.mockResolvedValueOnce({ name: folder.name, skipped: 0 })
  await rightClick(button('.queue tbody tr'))
  clickText('.queue .catalog-menu', '重试')
  await settle()
  expect(host.files.TransferItem).toHaveBeenLastCalledWith('ssh-dual', expect.objectContaining({
    name: folder.name, folder: true, upload: true, remote: '/work',
  }))
  await rightClick(button('.queue tbody tr'))
  clickText('.queue .catalog-menu', '全部删除')
  await settle()
  expect(root.querySelectorAll('.queue tbody tr')).toHaveLength(0)
  expect(host.files.BatchRemote).not.toHaveBeenCalled()
  expect(host.transport.send).not.toHaveBeenCalled()
})


// 模拟文件选择器和远端目录，验证工具栏、目标锁定及路径编辑的保护。
it('文件传输始终绑定打开窗口时的会话和已浏览的目录', async () => {
  const files = button('[aria-label="文件上传与下载（SFTP）"]')
  expect(files.disabled).toBe(true)
  const ws = useWorkspace()
  ws.attach('ssh-files', first, '', false)
  const dir = { name: '资料', directory: true, regular: false, size: 0, modified: 0 }
  const file = { ...dir, name: '我的文件.zip', directory: false, regular: true, size: 4096 }
  host.files.ListRemote.mockResolvedValueOnce({ path: '/', entries: [dir] })
    .mockResolvedValue({ path: '/资料', entries: [file] })
  host.files.TransferFile.mockResolvedValue(file.name)
  const unsubscribe = vi.fn()
  host.onFileProgress.mockReturnValue(unsubscribe)
  await nextTick()
  files.click()
  await settle()
  expect(host.files.ListRemote).toHaveBeenCalledWith('ssh-files', '')
  button('.file-list button[aria-pressed]').dispatchEvent(new MouseEvent('dblclick'))
  await settle()
  expect(host.files.ListRemote).toHaveBeenLastCalledWith('ssh-files', '/资料')
  // 图标与文件名独立排在名称列内，长名称截断时仍能悬停查看原文。
  const row = button('.file-list button[aria-pressed]')
  expect(row.children).toHaveLength(3)
  expect(row.querySelector('.file-label > svg + .file-name')?.textContent).toBe(file.name)
  expect(row.title).toBe(file.name)
  ws.attach('ssh-other', other, 'ssh-files', false)
  await nextTick()
  clickText('.file-tools', '上传文件…')
  await settle()
  expect(host.files.TransferFile).toHaveBeenLastCalledWith('ssh-files', '/资料', true)
  expect(root.querySelector('.feedback')?.textContent).toContain('已上传')
  button('.file-list button[aria-pressed]').click()
  await nextTick()
  clickText('.file-tools', '下载…')
  await settle()
  expect(host.files.TransferFile).toHaveBeenLastCalledWith('ssh-files', '/资料/我的文件.zip', false)
  const path = root.querySelector<HTMLInputElement>('.file-path input')!
  path.value = '/other'
  path.dispatchEvent(new Event('input'))
  await nextTick()
  expect(button('.file-tools button').disabled).toBe(true)
  expect(host.transport.send).not.toHaveBeenCalled()
  clickText('.files footer', '关闭')
  await nextTick()
  expect(unsubscribe).toHaveBeenCalledOnce()
})

// 验证右键改选和目录传输，空白处不遗留上一行的操作。
it('SFTP 右键可以下载文件夹、上传目录和改名，空白菜单支持新建目录', async () => {
  const ws = useWorkspace()
  ws.attach('ssh-folder', first, '', false)
  const folder = { name: '资料', directory: true, regular: false, size: 0, modified: 0 }
  const file = { ...folder, name: '项目.txt', regular: true, directory: false }
  host.files.ListRemote.mockResolvedValue({ path: '/work', entries: [folder, file] })
  host.files.TransferFolder.mockResolvedValue({ name: '资料', skipped: 1 })
  host.files.TransferFile.mockResolvedValue(file.name)
  await nextTick()
  button('[aria-label="文件上传与下载（SFTP）"]').click()
  await settle()
  // 模拟在指定行或列表空白处打开菜单。
  async function menu(selector: string) {
    button(selector).dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }))
    await nextTick()
  }
  button('.file-list button[aria-pressed]:last-child').click()
  await menu('.file-list button[aria-pressed]')
  clickText('.files [role=menu]', '下载…')
  await settle()
  expect(host.files.TransferFolder).toHaveBeenCalledWith('ssh-folder', '/work/资料', false)
  expect(root.querySelector('.feedback')?.textContent).toContain('已跳过 1')
  clickText('.file-tools', '上传文件夹…')
  await settle()
  expect(host.files.TransferFolder).toHaveBeenLastCalledWith('ssh-folder', '/work', true)
  await menu('.file-list button[aria-pressed]:last-child')
  clickText('.files [role=menu]', '下载…')
  await settle()
  expect(host.files.TransferFile).toHaveBeenCalledWith('ssh-folder', '/work/项目.txt', false)
  await menu('.file-list button[aria-pressed]:last-child')
  clickText('.files [role=menu]', '重命名F2')
  await nextTick()
  // 向编辑框提交新名称。
  async function enterName(value: string) {
    const input = root.querySelector<HTMLInputElement>('.file-edit input')!
    input.value = value
    input.dispatchEvent(new Event('input'))
    await nextTick()
    clickText('.file-edit footer', '确定')
    await settle()
  }
  await enterName('说明.txt')
  expect(host.files.ChangeRemote).toHaveBeenCalledWith('ssh-folder', 'rename', '/work', '项目.txt', '说明.txt')
  await menu('.file-list')
  expect(root.querySelector('.files [role=menu]')?.textContent).not.toContain('下载')
  clickText('.files [role=menu]', '新建文件夹…')
  await nextTick()
  await enterName('子目录')
  expect(host.files.ChangeRemote).toHaveBeenLastCalledWith('ssh-folder', 'mkdir', '/work', '', '子目录')
})

// 选择移动目标时必须锁住原始名称和原始会话，失败保留对话框。
it('SFTP 选择移动目标后同名冲突可以取消', async () => {
  const ws = useWorkspace()
  ws.attach('ssh-move', first, '', false)
  const folder = { name: '目录A', directory: true, regular: false, size: 0, modified: 0 }
  const list = { path: '/', entries: [folder, { ...folder, name: '目录B' }] }
  host.files.ListRemote.mockResolvedValueOnce(list).mockResolvedValueOnce(list)
    .mockResolvedValueOnce({ path: '/目录B', entries: [] })
  host.files.ChangeRemote.mockRejectedValueOnce('远端已存在同名文件夹')
  await nextTick()
  button('[aria-label="文件上传与下载（SFTP）"]').click()
  await settle()
  button('.file-list button[aria-pressed]').dispatchEvent(new MouseEvent('contextmenu', { bubbles: true }))
  await nextTick()
  clickText('.files [role=menu]', '移动到…')
  await settle()
  expect(button('.file-edit .primary').disabled).toBe(true)
  expect(root.querySelector('.destinations')?.textContent).not.toContain('目录A')
  clickText('.destinations', '目录B')
  await settle()
  clickText('.file-edit footer', '移动到此处')
  await settle()
  expect(host.files.ChangeRemote).toHaveBeenCalledWith('ssh-move', 'move', '/', '目录A', '/目录B')
  expect(root.querySelector('.file-edit [role=alert]')?.textContent).toContain('同名')
  clickText('.file-edit footer', '取消')
  await nextTick()
  expect(root.querySelector('.file-list')?.textContent).toContain('目录A')
  expect(host.transport.send).not.toHaveBeenCalled()
})

// 在真实窗口组件里验证选区、输入框和右键操作，不接触用户文件。
it('SFTP 混选文件夹及文件，支持范围、全选、批量下载和移动，删除默认确认且可记住选择', async () => {
  useWorkspace().attach('ssh-batch', first, '', false)
  const folder = { name: '资料', directory: true, regular: false, size: 0, modified: 0 }
  const file = { ...folder, name: 'a.txt', directory: false, regular: true }
  const entries = [folder, { ...folder, name: '目标' }, file, { ...file, name: 'b.txt' }, { ...file, name: '链接', regular: false }]
  host.files.ListRemote.mockResolvedValue({ path: '/work', entries })
  host.files.BatchRemote.mockResolvedValue({ done: 2, skipped: 0, errors: [], canceled: false })
  await nextTick()
  button('[aria-label="文件上传与下载（SFTP）"]').click()
  await settle()
  const rows = [...root.querySelectorAll<HTMLButtonElement>('.file-list button[aria-pressed]')]
  // 从选区内打开右键菜单，操作必须针对整组。
  async function choose(action: string) {
    rows[0].dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }))
    await nextTick()
    clickText('.files [role=menu]', action)
    await settle()
  }
  rows[0].click()
  rows[2].dispatchEvent(new MouseEvent('click', { bubbles: true, ctrlKey: true }))
  await nextTick()
  const items = [{ name: '资料', directory: true }, { name: 'a.txt', directory: false }]
  await choose('批量下载…')
  expect(host.files.BatchRemote).toHaveBeenCalledWith('ssh-batch', { action: 'download', dir: '/work', items })
  await choose('批量移动到…')
  expect(root.querySelector('.destinations')?.textContent).not.toContain('资料')
  host.files.ListRemote.mockResolvedValueOnce({ path: '/work/目标', entries: [] })
  clickText('.destinations', '目标')
  await settle()
  clickText('.file-edit footer', '移动到此处')
  await settle()
  expect(host.files.BatchRemote).toHaveBeenLastCalledWith('ssh-batch', { action: 'move', dir: '/work', items, target: '/work/目标' })
  rows[0].click()
  rows[2].dispatchEvent(new MouseEvent('click', { bubbles: true, shiftKey: true }))
  await nextTick()
  expect(root.querySelectorAll('.file-list [aria-pressed=true]')).toHaveLength(3)
  const key = { bubbles: true, cancelable: true, key: 'a', ctrlKey: true }
  expect(root.querySelector('.file-path input')!.dispatchEvent(new KeyboardEvent('keydown', key))).toBe(true)
  expect(rows[2].dispatchEvent(new KeyboardEvent('keydown', key))).toBe(false)
  await nextTick()
  expect(root.querySelectorAll('.file-list [aria-pressed=true]')).toHaveLength(4)
  await choose('批量删除…')
  expect(root.querySelectorAll('.delete-files li')).toHaveLength(4)
  button('.delete-files .remember-paste input').click()
  clickText('.delete-files footer', '取消')
  await nextTick()
  expect(saved.confirmDeleteRemote).toBeUndefined()
  await choose('批量删除…')
  button('.delete-files .remember-paste input').click()
  expect(host.files.BatchRemote).toHaveBeenCalledTimes(2)
  clickText('.delete-files footer', '确认删除')
  await settle()
  expect(host.files.BatchRemote).toHaveBeenCalledTimes(3)
  expect(host.files.BatchRemote).toHaveBeenLastCalledWith('ssh-batch', { action: 'delete', dir: '/work', confirmed: true,
    items: [items[0], { name: '目标', directory: true }, items[1], { name: 'b.txt', directory: false }] })
  expect(saved.confirmDeleteRemote).toBe(false)
  expect(usePreferences().prompt('confirmDeleteSession')).toBe(true)
  await choose('删除…')
  expect(root.querySelector('.delete-files')).toBeNull()
  expect(host.files.BatchRemote).toHaveBeenLastCalledWith('ssh-batch', { action: 'delete', dir: '/work', confirmed: true, items: [items[0]] })
})

// 默认收起，手动选择持久化；固定策略优先，解除固定后恢复原选择。
it('菜单栏和地址栏可记忆、固定收起或固定展开', async () => {
  const prefs = usePreferences()
  const toggle = button('.header-toggle')
  expect(root.querySelector('header.folded')).toBeTruthy()
  toggle.click()
  await settle()
  expect(saved.headerExpanded).toBe(true)
  await prefs.load(host.preferences)
  expect(root.querySelector('header.folded')).toBeNull()
  for (const mode of ['closed', 'open', 'remember']) {
    prefs.open()
    await nextTick()
    const select = root.querySelector<HTMLSelectElement>('[aria-label="菜单栏和地址栏"]')!
    select.value = mode
    select.dispatchEvent(new Event('change'))
    await nextTick()
    clickText('.settings footer', '确定')
    await settle()
    expect(saved.headerMode).toBe(mode)
    expect(toggle.disabled).toBe(mode !== 'remember')
    expect(toggle.getAttribute('aria-expanded')).toBe(String(mode !== 'closed'))
  }
  toggle.click()
  await settle()
  expect(saved.headerExpanded).toBe(false)
})

// SFTP 不可用时明确报告错误，不发起传输，也不切断原终端。
it('文件传输目录失败时允许重试和关闭', async () => {
  const ws = useWorkspace()
  ws.attach('ssh-error', first, '', false)
  host.files.ListRemote.mockRejectedValueOnce('服务器未启用 SFTP')
  await nextTick()
  button('[aria-label="文件上传与下载（SFTP）"]').click()
  await settle()
  expect(root.querySelector('.files [role=alert]')?.textContent).toContain('未启用 SFTP')
  expect(button('.file-tools button').disabled).toBe(true)
  expect(host.files.TransferFile).not.toHaveBeenCalled()
  clickText('.files footer', '关闭')
  expect(ws.session('ssh-error')?.connected).toBe(true)
})

it('属性箭头可选择分组内的同名会话，不会触发登录', async () => {
  button('[aria-label="选择会话属性"]').click()
  await nextTick()
  button('[data-folder]').click()
  await nextTick()
  button('.property-menu + .property-menu button').click()
  await settle()
  expect(root.querySelector<HTMLInputElement>('[aria-label="主机"]')?.value).toBe(other.host)
  expect(host.secrets.LoadSecret).not.toHaveBeenCalled()
  expect(host.ssh.ConnectSSH).not.toHaveBeenCalled()
})

it('默认属性只预填新建表单，拒绝模板中的主机或凭据', async () => {
  button('[aria-label="选择会话属性"]').click()
  await nextTick()
  button('.property-menu button:nth-child(2)').click()
  await settle()
  expect(root.querySelector('[aria-label="主机"]')).toBeNull()
  const port = root.querySelector<HTMLInputElement>('[aria-label="端口号"]')!
  port.value = '2222'
  port.dispatchEvent(new Event('input', { bubbles: true }))
  button('.ssh-properties .primary').click()
  await settle()
  expect(saved.sessionDefaults).toMatchObject({ port: 2222, user: '' })
  expect(saved.profiles).toEqual([first, other])
  const defaults = sessionDefaults(first)
  expect(settingsError({ sessionDefaults: { ...defaults, host: first.host } })).toBeTruthy()
  expect(settingsError({ sessionDefaults: { ...defaults, password: 'invalid' } })).toBeTruthy()
  expect(newProfile({ ...defaults, port: 0 }).port).toBe(22)
  const prefs = usePreferences()
  prefs.open()
  prefs.reset()
  expect(prefs.draft?.sessionDefaults).toEqual(saved.sessionDefaults)
  prefs.cancel()
  button('[aria-label="新建会话"]').click()
  await settle()
  expect(root.querySelector<HTMLInputElement>('[aria-label="端口号"]')?.value).toBe('2222')
  expect(root.querySelector<HTMLInputElement>('[aria-label="主机"]')?.value).toBe('')
})

it('当前属性不启动连接，双击活动标签只走一次复制连接', async () => {
  const ws = useWorkspace()
  ws.attach('ssh-test', first, '', false)
  await nextTick()
  button('[aria-label="当前会话属性"]').click()
  await settle()
  expect(root.querySelector<HTMLInputElement>('[aria-label="主机"]')?.value).toBe(first.host)
  expect(host.secrets.LoadSecret).not.toHaveBeenCalled()
  button('.ssh-properties footer button:last-child').click()
  await settle()
  ws.drafts['ssh-test'] = 'draft'
  const title = button('.tab.current .tab-title')
  title.click()
  expect(host.secrets.LoadSecret).not.toHaveBeenCalled()
  title.dispatchEvent(new MouseEvent('dblclick', { bubbles: true, button: 0 }))
  await settle()
  expect(host.secrets.LoadSecret).toHaveBeenCalledTimes(1)
  expect(root.querySelector('.ssh-login')?.textContent).toContain('复制 SSH 连接')
  expect(ws.sessions).toHaveLength(1)
  host.ssh.ConnectSSH.mockResolvedValueOnce({ id: 'ssh-copy', fingerprint: '' })
  button('.ssh-login .primary').click()
  await settle()
  expect(host.ssh.ConnectSSH).toHaveBeenCalledTimes(1)
  expect(ws.sessions.map(s => s.id)).toEqual(['ssh-test', 'ssh-copy'])
  expect(ws.active).toBe('ssh-copy')
  expect(ws.drafts).toEqual({ 'ssh-test': 'draft', 'ssh-copy': '' })
  expect(host.ssh.CloseSSH).not.toHaveBeenCalled()
})

it('已记住凭据时复制并核对指纹，复用占位标签，原连接不变', async () => {
  const ws = useWorkspace()
  ws.attach('ssh-test', first, '', false)
  await nextTick()
  host.secrets.LoadSecret.mockResolvedValueOnce({ found: true, value: { method: 'password', password: '', keyFile: '' } })
  host.ssh.ConnectSSH.mockResolvedValueOnce({ fingerprint: 'sample' }).mockResolvedValueOnce({ id: 'ssh-copy', fingerprint: '' })
  button('.tab.current .tab-title').dispatchEvent(new MouseEvent('dblclick', { button: 0 }))
  await settle()
  expect(ws.sessions).toHaveLength(2)
  expect(ws.session(ws.active)?.pending).toBe(true)
  button('.ssh-login .primary').click()
  await settle()
  expect(ws.sessions.map(s => s.id)).toEqual(['ssh-test', 'ssh-copy'])
  expect(ws.session('ssh-test')?.connected).toBe(true)
  expect(host.ssh.CloseSSH).not.toHaveBeenCalled()
})

// 按界面文字操作，验证菜单、属性页与集合管理器的完整接线。
function clickText(scope: string, label: string) {
  const item = [...root.querySelectorAll<HTMLButtonElement>(scope + ' button')].find(b => b.textContent?.trim() === label)
  expect(item, label).toBeTruthy()
  item!.click()
}

it('默认日志选择目录和取消选择，新建时继承，指纹通过后自动开始，当前属性可单独关闭', async () => {
  host.directory.DataDirectory.mockResolvedValueOnce({ root: 'H:\\data' })
  host.logs.PickLogDirectory.mockResolvedValueOnce('H:\\test-logs').mockResolvedValueOnce('')
  button('[aria-label="选择会话属性"]').click()
  await nextTick()
  button('.property-menu button:nth-child(2)').click()
  await settle()
  clickText('.ssh-properties', '日志记录')
  await settle()
  const directory = root.querySelector<HTMLInputElement>('#log-folder')!
  expect(directory.placeholder).toBe('H:\\data\\logs')
  for (let i = 0; i < 2; i++) {
    button('[aria-label="选择日志保存目录"]').click()
    await settle()
    expect(directory.value).toBe('H:\\test-logs')
  }
  button('.log-fields input[type=checkbox]').click()
  await nextTick()
  clickText('.ssh-properties footer', '确定')
  await settle()
  expect(saved.sessionDefaults).toMatchObject({ logging: { autoStart: true, directory: 'H:\\test-logs' } })
  expect(saved.profiles).toEqual([first, other])
  const ws = useWorkspace()
  const profile = { ...newProfile(saved.sessionDefaults), ...first, name: '日志样例' }
  ws.attach('ssh-test', profile, '', false)
  await nextTick()
  host.secrets.LoadSecret.mockResolvedValueOnce({ found: true, value: { method: 'password', password: '', keyFile: '' } })
  host.ssh.ConnectSSH.mockResolvedValueOnce({ fingerprint: 'sample' }).mockResolvedValueOnce({ id: 'ssh-copy', fingerprint: '' })
  host.logs.StartLog.mockResolvedValueOnce('sample.log')
  button('.tab.current .tab-title').dispatchEvent(new MouseEvent('dblclick', { button: 0 }))
  await settle()
  expect(host.logs.StartLog).not.toHaveBeenCalled()
  button('.ssh-login .primary').click()
  await settle()
  expect(host.logs.StartLog).toHaveBeenCalledWith('ssh-copy', profile.logging)
  expect(ws.session('ssh-copy')?.log?.path).toBe('sample.log')
  button('[aria-label="当前会话属性"]').click()
  await settle()
  clickText('.ssh-properties', '日志记录')
  await settle()
  button('.log-fields input[type=checkbox]').click()
  await nextTick()
  clickText('.ssh-properties footer', '确定')
  await settle()
  expect(ws.session('ssh-copy')?.profile.logging?.autoStart).toBe(false)
  expect(ws.session('ssh-copy')?.log?.path).toBe('sample.log')
  expect(newProfile(saved.sessionDefaults).logging?.autoStart).toBe(true)
})

it('默认属性可预览光标，浏览共享集后写入新建模板', async () => {
  button('[aria-label="选择会话属性"]').click()
  await nextTick()
  button('.property-menu button:nth-child(2)').click()
  await settle()
  clickText('.ssh-properties', '外观')
  await nextTick()
  expect(root.querySelector('.display-preview')?.textContent).toContain('Reversed')
  button('.ssh-properties input[value=bar]').click()
  button('.ssh-properties [aria-label="使用闪烁的光标"]').click()
  await nextTick()
  expect(root.querySelector('.display-preview .bar')).toBeTruthy()
  clickText('.ssh-properties', '突出')
  await nextTick()
  clickText('.ssh-properties', '浏览(B)…')
  await nextTick()
  clickText('.highlight-manager', '设置为当前组(C)')
  await settle()
  button('.ssh-properties .primary').click()
  await settle()
  expect(saved.sessionDefaults).toMatchObject({ display: { cursorStyle: 'bar', cursorBlink: false, highlightId: 'sample' } })
  expect(saved.profiles).toEqual([first, other])
})

it('工具菜单维护规则，应用到当前标签不改另一个会话', async () => {
  const ws = useWorkspace()
  ws.attach('ssh-one', first, '', false)
  ws.attach('ssh-two', other, 'ssh-one', false)
  await nextTick()
  button('[data-key=T]').click()
  await nextTick()
  clickText('.dropdown', '突出显示集…')
  await settle()
  clickText('.highlight-manager', '添加(A)')
  await nextTick()
  const input = root.querySelector<HTMLInputElement>('[aria-label="要强调的关键字"]')!
  input.value = '消息'
  input.dispatchEvent(new Event('input', { bubbles: true }))
  await nextTick()
  button('.rule-editor .primary').click()
  await nextTick()
  clickText('.highlight-manager', '上移(U)')
  await nextTick()
  clickText('.highlight-manager', '设置为当前组(C)')
  await settle()
  expect(ws.session('ssh-one')?.display?.highlightId).toBeUndefined()
  expect(ws.session('ssh-two')?.display?.highlightId).toBe('sample')
  expect(usePreferences().highlightSets[0].rules[2].text).toBe('消息')
  expect(host.ssh.ConnectSSH).not.toHaveBeenCalled()
})

it('编辑配色后取消属性页不改变原配置，取消集合编辑不写盘', async () => {
  const ws = useWorkspace()
  ws.attach('ssh-one', first, '', false)
  await nextTick()
  button('[aria-label="当前会话属性"]').click()
  await settle()
  clickText('.ssh-properties', '外观')
  await nextTick()
  clickText('.ssh-properties', '编辑(E)…')
  await nextTick()
  const color = root.querySelector<HTMLInputElement>('.palette-editor input[type=color]')!
  color.value = '#f12345'
  color.dispatchEvent(new Event('input', { bubbles: true }))
  button('.palette-editor .primary').click()
  await nextTick()
  clickText('.ssh-properties', '突出')
  await nextTick()
  clickText('.ssh-properties', '浏览(B)…')
  await nextTick()
  clickText('.highlight-manager', '删除(L)')
  await nextTick()
  clickText('.highlight-manager', '取消')
  await nextTick()
  clickText('.ssh-properties', '取消')
  await settle()
  expect(usePreferences().highlightSets[0].rules).toHaveLength(3)
  expect(ws.session('ssh-one')?.display).toEqual({})
  expect(host.preferences.save).not.toHaveBeenCalled()
})

// 只在列表焦点内派发快捷键，检测是否拦截原生文本操作。
function catalogKey(target: Element, key: string, options: KeyboardEventInit = {}) {
  const e = new KeyboardEvent('keydown', { key, ctrlKey: true, bubbles: true, cancelable: true, ...options })
  target.dispatchEvent(e)
  return e.defaultPrevented
}
// 右键操作不依赖先点左键。
async function rightClick(el: Element) {
  el.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, button: 2, clientX: 30, clientY: 55 }))
  await nextTick()
}

it('列表右键自动选中实际会话，Esc 只关闭菜单，属性不会连接', async () => {
  button('[aria-label="打开会话管理器"]').click()
  await settle()
  button('.catalog-grid tr[aria-selected]').click()
  const row = button('.catalog-grid tbody tr:nth-child(2)')
  await rightClick(row)
  expect(row.getAttribute('aria-selected')).toBe('true')
  expect(button('.catalog-menu button:first-child').textContent).toContain('连接')
  expect(catalogKey(button('.catalog-menu button'), 'Escape', { ctrlKey: false })).toBe(true)
  await nextTick()
  expect(root.querySelector('.catalog-menu')).toBeNull()
  expect(root.querySelector('.ssh-catalog')).toBeTruthy()
  await rightClick(row)
  clickText('.catalog-menu', '属性…')
  await nextTick()
  expect(root.querySelector<HTMLInputElement>('[aria-label="主机"]')?.value).toBe(first.host)
  expect(host.secrets.LoadSecret).not.toHaveBeenCalled()
})

it('Ctrl+C/V 可连续粘贴并选中新副本，搜索、输入法和重复按键不触发保存', async () => {
  button('[aria-label="打开会话管理器"]').click()
  await settle()
  const list = button('.catalog-grid')
  button('.catalog-grid tbody tr:nth-child(2)').click()
  await nextTick()
  expect(catalogKey(list, 'c')).toBe(true)
  await nextTick()
  expect(button('[aria-label="粘贴会话"]').disabled).toBe(false)
  const search = button('[aria-label="搜索会话"]')
  expect(catalogKey(search, 'c')).toBe(false)
  expect(catalogKey(search, 'v')).toBe(false)
  expect(catalogKey(list, 'v', { isComposing: true })).toBe(false)
  expect(catalogKey(list, 'v', { shiftKey: true })).toBe(false)
  catalogKey(list, 'v', { repeat: true })
  expect(host.preferences.save).not.toHaveBeenCalled()
  expect(catalogKey(list, 'v')).toBe(true)
  await settle()
  expect(button('.catalog-grid [aria-selected=true]').textContent).toContain('样例 - 副本')
  expect(catalogKey(list, 'V')).toBe(true)
  await settle()
  expect(saved.profiles).toMatchObject([first, other, { ...first, name: '样例 - 副本' }, { ...first, name: '样例 - 副本 (2)' }])
  expect(host.preferences.save).toHaveBeenCalledTimes(2)
  expect(host.secrets.LoadSecret).not.toHaveBeenCalled()
  expect(host.ssh.ConnectSSH).not.toHaveBeenCalled()
})

it('右键复制后可向分组粘贴，写入失败不新增，重试仍使用原副本', async () => {
  button('[aria-label="打开会话管理器"]').click()
  await settle()
  await rightClick(button('.catalog-grid tbody tr:nth-child(2)'))
  clickText('.catalog-menu', '复制Ctrl+C')
  await nextTick()
  const folder = button('.catalog-grid tbody tr:first-child')
  await rightClick(folder)
  host.preferences.save.mockRejectedValueOnce(new Error('写入失败'))
  clickText('.catalog-menu', '粘贴Ctrl+V')
  await settle()
  expect(saved.profiles).toEqual([first, other])
  expect(root.querySelector('.catalog-error')?.textContent).toContain('写入失败')
  await rightClick(folder)
  clickText('.catalog-menu', '粘贴Ctrl+V')
  await settle()
  expect(saved.profiles).toMatchObject([first, other, { ...first, group: '分组', name: '样例 - 副本' }])
  expect(button('.catalog-grid [aria-selected=true]').textContent).toContain(first.host)
  expect(host.secrets.LoadSecret).not.toHaveBeenCalled()
})

// 按实际输入事件更新批量表单，不调用桌面服务。
function fillBatch(name: string, value: string) {
  const field = root.querySelector<HTMLInputElement>('.ssh-batch input[aria-label="' + name + '"]')!
  field.value = value
  field.dispatchEvent(new Event('input', { bubbles: true }))
}

it('新建右侧的批量入口预览 11 台，密码独立传参并且只提交一次', async () => {
  button('[aria-label="打开会话管理器"]').click()
  await settle()
  const trigger = button('.catalog-tools button:nth-child(2)')
  expect(trigger.textContent).toContain('批量新建')
  trigger.click()
  await nextTick()
  fillBatch('IP 范围', '192.0.2.100到192.0.2.110')
  fillBatch('用户名', 'tester')
  fillBatch('密码', 'sample-password')
  await nextTick()
  expect(root.querySelectorAll('.ssh-batch tbody tr')).toHaveLength(11)
  expect(host.saveBatch).not.toHaveBeenCalled()
  button('.ssh-batch .primary').click()
  await settle()
  expect(host.saveBatch).toHaveBeenCalledTimes(1)
  expect(host.saveBatch).toHaveBeenCalledWith(saved, 11, 'sample-password')
  expect(JSON.stringify(saved)).not.toContain('sample-password')
  expect(saved.profiles).toHaveLength(13)
  expect((saved.profiles as unknown[])[2]).toMatchObject({ host: '192.0.2.100', name: '192.0.2.100', user: 'tester', port: 22 })
  expect(button('.catalog-grid [aria-selected=true]').textContent).toContain('192.0.2.100')
  expect(root.querySelector('.ssh-batch')).toBeNull()
  expect(host.ssh.ConnectSSH).not.toHaveBeenCalled()
  expect(host.secrets.LoadSecret).not.toHaveBeenCalled()
  expect(host.preferences.save).not.toHaveBeenCalled()
})

it('批量新建继承目录和模板，失败保留表单，取消不写入会话', async () => {
  saved.sessionDefaults = { port: 2222, user: 'tester', encoding: 'GBK', display: { theme: 'paper' } }
  button('[aria-label="打开会话管理器"]').click()
  await settle()
  button('.catalog-grid tbody tr:first-child').click()
  await nextTick()
  button('.catalog-tools button:nth-child(2)').click()
  await nextTick()
  fillBatch('IP 范围', '192.0.2.1-2')
  await nextTick()
  expect(button('.ssh-batch .primary').disabled).toBe(true)
  fillBatch('密码', 'sample-password')
  await nextTick()
  host.saveBatch.mockRejectedValueOnce(new Error('版本冲突'))
  button('.ssh-batch .primary').click()
  await settle()
  expect(root.querySelector('.ssh-batch [role=alert]')?.textContent).toContain('版本冲突')
  expect(host.saveBatch.mock.calls[0][0].profiles[2]).toMatchObject({
    group: '分组', user: 'tester', encoding: 'GBK', port: 2222, display: { theme: 'paper' },
  })
  expect(usePreferences().saved.profiles).toEqual([first, other])
  clickText('.ssh-batch', '取消')
  await settle()
  expect(root.querySelector('.ssh-batch')).toBeNull()
  expect(saved.profiles).toEqual([first, other])
  expect(host.ssh.ConnectSSH).not.toHaveBeenCalled()
})

// 用内存中的三条会话和一个文件夹验证实际管理器的事件接线。
async function openList() {
  saved.profiles = [first, other, { ...first, name: '样例2', host: 'second.invalid', port: 2222 },
    { ...first, name: '样例3', host: 'third.invalid', description: '保留' }]
  button('[aria-label="打开会话管理器"]').click()
  await settle()
  return [...root.querySelectorAll<HTMLElement>('.catalog-grid tr[aria-selected]')]
}

it('Ctrl 点选和反选、Shift 连选，右键保留选区并一次复制粘贴多条', async () => {
  const [folder, a, b, c] = await openList()
  const count = () => root.querySelectorAll('.catalog-grid [aria-selected=true]').length
  a.click()
  c.dispatchEvent(new MouseEvent('click', { ctrlKey: true }))
  await nextTick()
  expect(count()).toBe(2)
  c.dispatchEvent(new MouseEvent('click', { ctrlKey: true }))
  await nextTick()
  expect(count()).toBe(1)
  a.click()
  c.dispatchEvent(new MouseEvent('click', { shiftKey: true }))
  await nextTick()
  expect(count()).toBe(3)
  await rightClick(b)
  clickText('.catalog-menu', '批量复制Ctrl+C')
  await nextTick()
  await rightClick(folder)
  clickText('.catalog-menu', '粘贴Ctrl+V')
  await settle()
  expect(count()).toBe(3)
  expect(host.preferences.save).toHaveBeenCalledTimes(1)
  expect(saved.profiles).toHaveLength(7)
  expect(host.secrets.LoadSecret).not.toHaveBeenCalled()
})

it('Ctrl+A 排除目录和编辑框，批量修改保留其余字段，删除失败不改变列表', async () => {
  const [folder, a] = await openList()
  const grid = button('.catalog-grid')
  expect(catalogKey(button('[aria-label="搜索会话"]'), 'a')).toBe(false)
  expect(catalogKey(grid, 'a')).toBe(true)
  await rightClick(a)
  expect(folder.getAttribute('aria-selected')).toBe('false')
  clickText('.catalog-menu', '批量修改属性…')
  await nextTick()
  button('.batch-edit [value="user"]').click()
  const user = root.querySelector<HTMLInputElement>('.batch-edit [aria-label="用户名"]')!
  user.value = 'edited'
  user.dispatchEvent(new Event('input', { bubbles: true }))
  await nextTick()
  clickText('.batch-edit', '确定')
  await settle()
  expect(saved.profiles).toMatchObject([{ ...first, user: 'edited' }, other,
    { host: 'second.invalid', user: 'edited', port: 2222 }, { user: 'edited', description: '保留' }])
  expect(host.preferences.save).toHaveBeenCalledTimes(1)
  await rightClick(a)
  host.saveCatalog.mockRejectedValueOnce(new Error('配置冲突'))
  clickText('.catalog-menu', '批量删除Delete')
  await nextTick()
  expect(root.querySelector('.ssh-confirm')?.textContent).toContain('3 个会话')
  button('.ssh-confirm .remember-paste input').click()
  clickText('.ssh-confirm', '确认删除')
  await settle()
  expect(saved.profiles).toHaveLength(4)
  expect(saved.confirmDeleteSession).toBeUndefined()
  expect(root.querySelector('.ssh-confirm')?.textContent).toContain('配置冲突')
  clickText('.ssh-confirm', '确认删除')
  await settle()
  expect(saved.profiles).toEqual([other])
  expect(host.saveCatalog.mock.calls[1][1]).toHaveLength(3)
  expect(saved.confirmDeleteSession).toBe(false)
  expect(host.ssh.CloseSSH).not.toHaveBeenCalled()
})

it('新建多级空文件夹，逐级返回，移动两条会话到目标目录并迁移凭据', async () => {
  await openList()
  for (const name of ['机房', '生产']) {
    button('[aria-label="新建文件夹"]').click()
    await nextTick()
    const field = root.querySelector<HTMLInputElement>('[aria-label="文件夹名称"]')!
    field.value = name
    field.dispatchEvent(new Event('input', { bubbles: true }))
    await nextTick()
    clickText('.folder-dialog', '确定')
    await settle()
  }
  expect(saved.sessionFolders).toContain('机房\\生产')
  button('[aria-label="上一级"]').click()
  await nextTick()
  expect(button('.catalog-path span').textContent).toBe('所有会话\\机房')
  button('[aria-label="返回所有会话"]').click()
  await nextTick()
  const rows = [...root.querySelectorAll<HTMLElement>('.catalog-grid tr[aria-selected]')].slice(-2)
  rows[0].click()
  rows[1].dispatchEvent(new MouseEvent('click', { ctrlKey: true }))
  await rightClick(rows[0])
  clickText('.catalog-menu', '批量修改属性…')
  await nextTick()
  button('.batch-edit [value="group"]').click()
  const select = root.querySelector<HTMLSelectElement>('.batch-edit select[aria-label="文件夹"]')!
  select.value = '机房\\生产'
  select.dispatchEvent(new Event('change', { bubbles: true }))
  await nextTick()
  clickText('.batch-edit', '确定')
  await settle()
  expect(host.saveCatalog).toHaveBeenCalledWith(saved, [
    { from: '/样例2', to: '机房\\生产/样例2' }, { from: '/样例3', to: '机房\\生产/样例3' }])
  expect(button('.catalog-path span').textContent).toBe('所有会话\\机房\\生产')
})

it('批量连接逐个核对指纹，跳过缺凭据项，成功后保留独立标签', async () => {
  const ws = useWorkspace()
  const [, a] = await openList()
  const secret = (password: string) => ({ found: true, value: { method: 'password', password, keyFile: '' } })
  host.secrets.LoadSecret.mockResolvedValueOnce(secret('one')).mockResolvedValueOnce({ found: false })
    .mockResolvedValueOnce(secret('three'))
  host.ssh.ConnectSSH.mockResolvedValueOnce({ fingerprint: 'trust-one' })
    .mockResolvedValueOnce({ id: 'ssh-first' }).mockResolvedValueOnce({ id: 'ssh-third' })
  catalogKey(button('.catalog-grid'), 'a')
  await rightClick(a)
  clickText('.catalog-menu', '批量连接Enter')
  await settle()
  expect(root.querySelector('.ssh-login')?.textContent).toContain('trust-one')
  clickText('.ssh-login', '信任并连接')
  await settle()
  expect(root.querySelector('.ssh-login')?.textContent).toContain('样例2')
  clickText('.ssh-login', '跳过')
  await settle()
  expect(host.ssh.ConnectSSH.mock.calls.map(([p]) => [p.host, p.password, p.trust])).toEqual([
    [first.host, 'one', ''], [first.host, 'one', 'trust-one'], ['third.invalid', 'three', '']])
  expect(ws.sessions.map(s => s.id)).toEqual(['ssh-first', 'ssh-third'])
  expect(root.querySelector('.catalog-error')?.textContent).toContain('已跳过')
})

const sampleKey = { id: 'a'.repeat(64), name: '工作密钥', public: 'test-public', algorithm: 'ssh-ed25519', fingerprint: 'test-fingerprint' }

// 模拟选取托管密钥，Vue 选择器更新会话草稿。
async function chooseKey(scope: string) {
  const select = root.querySelector<HTMLSelectElement>(scope + ' [aria-label="用户密钥"]')!
  select.value = sampleKey.id
  select.dispatchEvent(new Event('change', { bubbles: true }))
  await nextTick()
}

it('批量新建切到密钥后不保存密码，连接使用稳定引用', async () => {
  host.keys.ListKeys.mockResolvedValue([sampleKey])
  button('[aria-label="打开会话管理器"]').click()
  await settle()
  button('.catalog-tools button:nth-child(2)').click()
  await settle()
  fillBatch('IP 范围', '192.0.2.1-2')
  fillBatch('用户名', 'demo')
  fillBatch('密码', 'discard')
  await chooseKey('.ssh-batch')
  expect(root.querySelector('.ssh-batch input[type=password]')).toBeNull()
  button('.ssh-batch .primary').click()
  await settle()
  expect(host.saveBatch).not.toHaveBeenCalled()
  expect(JSON.stringify(saved)).not.toContain('discard')
  expect(saved.profiles).toMatchObject([first, other, { keyId: sampleKey.id }, { keyId: sampleKey.id }])
  host.ssh.ConnectSSH.mockResolvedValueOnce({ id: 'ssh-key', fingerprint: '' })
  button('.catalog-grid tr[aria-selected=true]').dispatchEvent(new MouseEvent('dblclick'))
  await settle()
  expect(host.secrets.LoadSecret).not.toHaveBeenCalled()
  expect(host.ssh.ConnectSSH).toHaveBeenCalledWith(expect.objectContaining({ password: '', keyFile: 'managed:' + sampleKey.id }))
})

async function preparePassword() {
  button('[aria-label="新建会话"]').click()
  await settle()
  for (const [name, value] of [['名称', '预设登录'], ['主机', 'example.invalid'], ['用户名', 'demo'], ['密码', 'test-only']]) {
    const field = root.querySelector<HTMLInputElement>('.ssh-properties input[aria-label="' + name + '"]')!
    field.value = value
    field.dispatchEvent(new Event('input'))
  }
  await nextTick()
}

it('属性密码单独提交，冲突可重试，确定无需先登录', async () => {
  await preparePassword()
  clickText('.ssh-properties', '用户身份验证')
  await nextTick()
  expect(root.querySelector<HTMLInputElement>('.ssh-properties input[type=password]')?.value).toBe('test-only')
  host.saveSessionPassword.mockRejectedValueOnce(new Error('版本冲突'))
  clickText('.ssh-properties footer', '确定')
  await settle()
  expect(root.querySelector('.ssh-properties .warn')?.textContent).toContain('版本冲突')
  expect(saved.profiles).toHaveLength(2)
  clickText('.ssh-properties footer', '确定')
  await settle()
  expect(host.saveSessionPassword).toHaveBeenLastCalledWith(saved, 2, '', 'test-only')
  expect(saved.profiles).toMatchObject([first, other, { name: '预设登录' }])
  expect(JSON.stringify(saved)).not.toContain('test-only')
  expect(host.ssh.ConnectSSH).not.toHaveBeenCalled()
  expect(host.secrets.LoadSecret).not.toHaveBeenCalled()
})

it('预设密码保存并连接仍核验指纹，按会话传递 SSH 和 TCP 保活', async () => {
  host.ssh.ConnectSSH.mockResolvedValueOnce({ fingerprint: 'check-host' }).mockResolvedValueOnce({ id: 'ssh-verified', fingerprint: '' })
  await preparePassword()
  clickText('.ssh-properties', '保持活动状态')
  await nextTick()
  const interval = root.querySelector<HTMLInputElement>('[aria-label="SSH 保活间隔"]')!
  expect(interval.value).toBe('60')
  interval.value = '15'
  interval.dispatchEvent(new Event('input'))
  button('[aria-label="启用 TCP 保活"]').click()
  await nextTick()
  clickText('.ssh-properties footer', '保存并连接')
  await settle()
  expect(host.saveSessionPassword).toHaveBeenCalledWith(saved, 2, '', 'test-only')
  expect(host.secrets.LoadSecret).not.toHaveBeenCalled()
  expect(root.querySelector('.ssh-login')?.textContent).toContain('check-host')
  expect(root.querySelector('.ssh-login input[type=password]')).toBeNull()
  clickText('.ssh-login footer', '信任并连接')
  await settle()
  expect(host.ssh.ConnectSSH).toHaveBeenLastCalledWith(expect.objectContaining({
    trust: 'check-host', password: 'test-only', keyFile: '', keepAliveSeconds: 15, tcpKeepAlive: true,
  }))
  expect(useWorkspace().session('ssh-verified')?.connected).toBe(true)
  expect(JSON.stringify(saved)).not.toContain('test-only')
  expect(host.secrets.SaveSecret).not.toHaveBeenCalled()
})

it('临时密码连接不落盘，不影响保存的凭据', async () => {
  host.ssh.ConnectSSH.mockResolvedValueOnce({ id: 'ssh-once', fingerprint: '' })
  await preparePassword()
  button('.session-auth input[type=checkbox]').click()
  await nextTick()
  clickText('.ssh-properties footer', '保存并连接')
  await settle()
  expect(host.ssh.ConnectSSH).toHaveBeenCalledWith(expect.objectContaining({ password: 'test-only', keepAliveSeconds: 60 }))
  expect(host.saveSessionPassword).not.toHaveBeenCalled()
  expect(host.secrets.SaveSecret).not.toHaveBeenCalled()
  expect(JSON.stringify(saved)).not.toContain('test-only')
})

it('新建会话由密码切换到密钥后只使用选定密钥', async () => {
  host.keys.ListKeys.mockResolvedValue([sampleKey])
  host.ssh.ConnectSSH.mockResolvedValueOnce({ id: 'ssh-managed', fingerprint: '' })
  await preparePassword()
  await chooseKey('.ssh-properties')
  expect(root.querySelector('.ssh-properties input[type=password]')).toBeNull()
  clickText('.ssh-properties footer', '保存并连接')
  await settle()
  expect(host.saveSessionPassword).not.toHaveBeenCalled()
  expect(host.ssh.ConnectSSH).toHaveBeenCalledWith(expect.objectContaining({ keyFile: 'managed:' + sampleKey.id, password: '' }))
  expect(JSON.stringify(saved)).not.toContain('test-only')
})

it('单个会话可直接添加本地密钥并保存引用', async () => {
  host.keys.PickPrivateKey.mockResolvedValueOnce('C:\\example\\id_test')
  host.keys.ImportKey.mockResolvedValueOnce(sampleKey)
  button('[aria-label="新建会话"]').click()
  await settle()
  for (const [name, value] of [['名称', '本地导入'], ['主机', 'example.invalid'], ['用户名', 'demo']]) {
    const field = root.querySelector<HTMLInputElement>('.ssh-properties input[aria-label="' + name + '"]')!
    field.value = value
    field.dispatchEvent(new Event('input'))
  }
  clickText('.ssh-properties', '导入…')
  await settle()
  document.querySelector<HTMLButtonElement>('.key-manager .primary')!.click()
  await settle()
  expect(host.keys.ImportKey).toHaveBeenCalledWith('id_test', 'C:\\example\\id_test', '')
  clickText('.ssh-properties', '确定')
  await settle()
  expect(saved.profiles).toMatchObject([first, other, { name: '本地导入', keyId: sampleKey.id }])
  expect(JSON.stringify(saved)).not.toContain('id_test')
})

it('工具菜单可创建密钥，界面只返回公钥', async () => {
  host.keys.CreateKey.mockResolvedValueOnce(sampleKey)
  button('[data-key=T]').click()
  await nextTick()
  clickText('.dropdown', '密钥管理…')
  await settle()
  clickText('.key-manager', '创建密钥…')
  await nextTick()
  const name = root.querySelector<HTMLInputElement>('.key-manager [aria-label="密钥名称"]')!
  name.value = sampleKey.name
  name.dispatchEvent(new Event('input'))
  await nextTick()
  clickText('.key-manager', '创建')
  await settle()
  expect(host.keys.CreateKey).toHaveBeenCalledWith(sampleKey.name)
  expect(root.querySelector<HTMLTextAreaElement>('.key-manager textarea')?.value).toBe(sampleKey.public)
})

it('密钥管理导出要求口令一致，取消和完成后清空口令', async () => {
  host.keys.ListKeys.mockResolvedValue([sampleKey])
  host.keys.ExportKey.mockResolvedValueOnce('').mockResolvedValueOnce('D:\\backup.key')
  button('[data-key=T]').click()
  await nextTick()
  clickText('.dropdown', '密钥管理…')
  await settle()
  clickText('.key-manager', '导出私钥…')
  await nextTick()
  const fields = [...root.querySelectorAll<HTMLInputElement>('.key-manager input[type=password]')]
  expect(fields).toHaveLength(2)
  expect(button('.key-manager .primary').disabled).toBe(true)
  async function submit(confirm: string) {
    fields[0].value = 'test-backup'
    fields[1].value = confirm
    for (const field of fields) field.dispatchEvent(new Event('input'))
    await nextTick()
    clickText('.key-manager', '另存为…')
    await settle()
  }
  await submit('mismatch')
  expect(host.keys.ExportKey).not.toHaveBeenCalled()
  expect(root.querySelector('.key-manager [role=alert]')?.textContent).toContain('不一致')
  await submit('test-backup')
  expect(host.keys.ExportKey).toHaveBeenCalledWith(sampleKey.id, 'test-backup')
  expect(fields.map(f => f.value)).toEqual(['', ''])
  expect(root.querySelector('.key-manager [role=status]')).toBeNull()
  await submit('test-backup')
  expect(root.querySelector('.key-manager [role=status]')?.textContent).toContain('D:\\backup.key')
  expect(root.querySelector('.key-manager input[type=password]')).toBeNull()
  expect(JSON.stringify(saved)).not.toContain('test-backup')
})

it('数据目录只在设置确认后登记，下次启动位置不写入普通偏好', async () => {
  host.directory.DataDirectory.mockResolvedValue({ root: 'C:\\original', pending: '' })
  host.directory.PickDataDirectory.mockResolvedValue('D:\\example')
  for (const action of ['取消', '确定']) {
    button('[data-key=T]').click()
    await nextTick()
    button('.dropdown button:last-child').click()
    await settle()
    clickText('.categories', '数据目录')
    await settle()
    clickText('.data-directory', '选择目录…')
    await settle()
    expect(host.directory.SavePreferencesAt).not.toHaveBeenCalled()
    clickText('.settings footer', action)
    await settle()
  }
  expect(host.directory.SavePreferencesAt).toHaveBeenCalledTimes(1)
  expect(host.directory.SavePreferencesAt.mock.calls[0][1]).toBe('D:\\example')
})


// 走窗口捕获入口，验证切换时只定位现有标签，不产生连接或键盘输入。
it('Alt+数字按当前窗格编号定位，可改键、清除和恢复，组合态不触发', async () => {
  const ws = useWorkspace()
  for (let i = 1; i <= 10; i++) ws.attach('ssh-' + i, { ...first, name: String(i) }, ws.active, false)
  await nextTick()
  const target = button('.tab.current .tab-title')
  const alt = (key: string, opts: KeyboardEventInit = {}) => catalogKey(target, key, { ctrlKey: false, altKey: true, ...opts })
  expect(alt('1')).toBe(true)
  expect(ws.active).toBe('ssh-1')
  expect(alt('2', { isComposing: true })).toBe(false)
  expect(ws.active).toBe('ssh-1')
  alt('0')
  expect(ws.active).toBe('ssh-10')
  const prefs = usePreferences()
  await prefs.update(host.preferences, { keyBindings: { 'tab-2': 'Alt+Q', 'tab-1': '' } })
  expect(alt('2')).toBe(false)
  expect(alt('1')).toBe(false)
  expect(alt('q')).toBe(true)
  expect(ws.active).toBe('ssh-2')
  ws.split('right', 'ssh-4')
  ws.focus('ssh-4')
  await prefs.update(host.preferences, { keyBindings: {} })
  await nextTick()
  catalogKey(button('.tab.current .tab-title'), '2', { ctrlKey: false, altKey: true })
  expect(ws.active).toBe('ssh-4')
  expect(ws.sessions).toHaveLength(10)
  expect(host.ssh.ConnectSSH).not.toHaveBeenCalled()
})

// 模拟重启并重新加载同一份内存凭据，不访问用户真实配置。
it.each(['key', 'password'])('手动 %s 登录核对指纹后默认记住，下次启动无需重填', async method => {
  const savedSecrets = new Map()
  host.secrets.SaveSecret.mockImplementation(async (name, value) => { savedSecrets.set(name, value) })
  host.secrets.LoadSecret.mockImplementation(async name => ({ found: savedSecrets.has(name), value: savedSecrets.get(name) }))
  host.ssh.ConnectSSH.mockResolvedValueOnce({ fingerprint: 'test-fingerprint' })
    .mockResolvedValueOnce({ id: 'ssh-first' }).mockResolvedValueOnce({ id: 'ssh-again' })
  // 通过会话管理器双击原会话。
  async function open() {
    button('[aria-label="打开会话管理器"]').click()
    await settle()
    button('.catalog-grid tbody tr:nth-child(2)').dispatchEvent(new MouseEvent('dblclick'))
    await settle()
  }
  host.keys.ListKeys.mockResolvedValue([sampleKey])
  await open()
  if (method === 'key') {
    button('.ssh-login input[value="key"]').click()
    await settle()
    await chooseKey('.ssh-login')
  } else {
    const field = root.querySelector<HTMLInputElement>('.ssh-login input[type=password]')!
    field.value = 'example'
    field.dispatchEvent(new Event('input'))
  }
  const expected = { method, password: method === 'key' ? '' : 'example', keyFile: method === 'key' ? 'managed:' + sampleKey.id : '' }
  button('.ssh-login .primary').click()
  await settle()
  expect(savedSecrets.size).toBe(0)
  clickText('.ssh-login', '信任并连接')
  await settle()
  if (method === 'key') {
    expect(savedSecrets.size).toBe(0)
    expect(saved.profiles).toMatchObject([{ keyId: sampleKey.id }, other])
  } else expect(savedSecrets.get('/样例')).toEqual(expected)
  app.unmount()
  app = createApp(App).use(createPinia())
  app.mount(root)
  await settle()
  await open()
  expect(root.querySelector('.ssh-login')).toBeNull()
  expect(host.ssh.ConnectSSH).toHaveBeenCalledTimes(3)
  expect(host.ssh.ConnectSSH.mock.calls[2][0]).toMatchObject({ password: expected.password, keyFile: expected.keyFile, trust: '' })
  expect(host.secrets.SaveSecret).toHaveBeenCalledTimes(method === 'key' ? 0 : 1)
})

it('快捷键设置可以录制并保存标签动作', async () => {
  button('[data-key=T]').click()
  await nextTick()
  clickText('.dropdown', '快捷键设置…')
  await settle()
  const rows = [...root.querySelectorAll('.keymap-row')]
  const row = rows.find(item => item.textContent?.includes('切换到第 2 个标签页'))!
  expect(row.textContent).toContain('Alt+2')
  row.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }))
  await nextTick()
  catalogKey(row, '2', { ctrlKey: true })
  await nextTick()
  clickText('.settings footer', '确定')
  await settle()
  expect(saved.keyBindings).toMatchObject({ 'tab-2': 'Ctrl+2' })
})

it('新建会话直接保存并连接，认证失败不保存，切换到私钥时不夹带密码', async () => {
  host.ssh.ConnectSSH.mockReset().mockRejectedValueOnce(new Error('SSH 认证未完成'))
    .mockResolvedValueOnce({ id: 'ssh-retry' })
  button('[aria-label="新建会话"]').click()
  await settle()
  for (const [name, value] of [['名称', '新连接'], ['主机', 'example.invalid'], ['用户名', 'demo']]) {
    const field = root.querySelector<HTMLInputElement>('.ssh-properties input[aria-label="' + name + '"]')!
    field.value = value
    field.dispatchEvent(new Event('input'))
  }
  clickText('.ssh-properties', '保存并连接')
  await settle()
  expect(saved.profiles).toMatchObject([first, other, { name: '新连接' }])
  const input = root.querySelector<HTMLInputElement>('.ssh-login input[type=password]')!
  input.value = 'discard'
  input.dispatchEvent(new Event('input'))
  button('.ssh-login .primary').click()
  await settle()
  expect(host.secrets.SaveSecret).not.toHaveBeenCalled()
  input.value = 'discard'
  input.dispatchEvent(new Event('input'))
  button('.ssh-login input[value="key"]').click()
  await nextTick()
  host.keys.PickPrivateKey.mockResolvedValueOnce('C:\\example\\key')
  host.keys.ImportKey.mockResolvedValueOnce(sampleKey)
  button('.ssh-login .primary').click()
  await settle()
  expect(host.ssh.ConnectSSH).toHaveBeenCalledTimes(1)
  clickText('.ssh-login', '导入…')
  await settle()
  clickText('.key-manager', '导入')
  await settle()
  expect(host.keys.ImportKey).toHaveBeenCalledWith('key', 'C:\\example\\key', '')
  button('.ssh-login .primary').click()
  await settle()
  expect(host.ssh.ConnectSSH.mock.calls[1][0]).toMatchObject({ password: '', keyFile: 'managed:' + sampleKey.id })
  expect(host.secrets.SaveSecret).not.toHaveBeenCalled()
  expect(saved.profiles).toMatchObject([first, other, { keyId: sampleKey.id }])
  expect(JSON.stringify(saved)).not.toContain('discard')
  expect(JSON.stringify(saved)).not.toContain('example\\\\key')
})

it.each(['password', 'key'])('取消记住 %s 只登录本次，既不写入也不删除凭据', async method => {
  host.keys.ListKeys.mockResolvedValue([sampleKey])
  host.ssh.ConnectSSH.mockReset().mockResolvedValueOnce({ id: 'ssh-once' })
  button('[aria-label="打开会话管理器"]').click()
  await settle()
  button('.catalog-grid tbody tr:nth-child(2)').dispatchEvent(new MouseEvent('dblclick'))
  await settle()
  if (method === 'key') {
    button('.ssh-login input[value="key"]').click()
    await settle()
    await chooseKey('.ssh-login')
  }
  const remember = root.querySelector<HTMLInputElement>('.ssh-login input[type=checkbox]')!
  expect(remember.checked).toBe(true)
  remember.click()
  button('.ssh-login .primary').click()
  await settle()
  expect(useWorkspace().active).toBe('ssh-once')
  expect(saved.profiles).toEqual([first, other])
  expect(host.preferences.save).not.toHaveBeenCalled()
  expect(host.secrets.SaveSecret).not.toHaveBeenCalled()
  expect(host.secrets.DeleteSecret).not.toHaveBeenCalled()
})

// 在离线状态挂载模拟终端，再启用发送，所有回执只在内存生成。
async function pasteFixture() {
  const ws = useWorkspace()
  const id = 'ssh-paste'
  ws.attach(id, first, '', false)
  ws.session(id)!.connected = false
  await nextTick()
  const events = terminalEvents.mock.lastCall![0]
  // 状态栏订阅模拟光标与尺寸变化。
  const subscribe = () => ({ dispose: vi.fn() })
  events.onRegister(id, { hasSelection: vi.fn().mockReturnValue(false), focus: vi.fn(), cols: 80, rows: 24,
    buffer: { active: { cursorX: 0, cursorY: 0 } }, onCursorMove: subscribe, onResize: subscribe })
  ws.session(id)!.connected = true
  host.transport.send.mockResolvedValue({ sessionId: id, output: '' })
  const text = 'first\r\nsecond\n'
  // 模拟终端组件提交的原文。
  const paste = () => events.onSend(id, { source: 'paste', text })
  return { id, text, paste }
}

// 真实 CodeMirror 与模拟传输联动，区分窗口草稿和按发送时快照确定的目标。
it('撰写默认跨标签共享，发送成功后清空，迟到回执不清除后续编辑', async () => {
  const { id } = await pasteFixture()
  const ws = useWorkspace()
  button('.toolbar [aria-label="撰写窗格"]').click()
  await settle()
  const view = EditorView.findFromDOM(root.querySelector('.editor .cm-content')!)!
  // happy-dom 在焦点内同步派发 selectionchange，先模拟点击标签移出焦点，避免重入编辑器。
  view.contentDOM.blur()
  // 占位字仅显示在空编辑器中，不能进入正文。
  const hint = () => root.querySelector('.editor .cm-placeholder')?.textContent
  expect(hint()).toBe('Enter 发送，Ctrl+Enter 换行')
  expect(ws.draftText).toBe('')
  view.dispatch(view.state.replaceSelection('共享内容'))
  expect(hint()).toBeUndefined()
  ws.attach('ssh-another', other, id, false)
  await nextTick()
  expect(ws.draftText).toBe('共享内容')
  expect(view.state.doc.toString()).toBe('共享内容')
  ws.focus(id)
  // 将发送和回执分开，期间切换到另一个会话。
  let finish!: () => void
  host.transport.send.mockImplementationOnce(/* 延后本次回执 */ () => new Promise(resolve => {
    finish = () => resolve({ sessionId: id, output: '' })
  }))
  view.contentDOM.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }))
  await settle()
  expect(host.transport.send).toHaveBeenCalledOnce()
  expect(host.transport.send).toHaveBeenCalledWith({ version: 1, sessionId: id, source: 'composer', text: '共享内容\r' })
  ws.focus('ssh-another')
  finish()
  await settle()
  expect(ws.draftText).toBe('')
  expect(hint()).toBe('Enter 发送，Ctrl+Enter 换行')
  ws.focus(id)
  await nextTick()
  view.dispatch(view.state.replaceSelection('第一条'))
  await nextTick()
  button('.compose [aria-label="发送全文"]').click()
  view.dispatch(view.state.replaceSelection('新内容'))
  await settle()
  expect(host.transport.send).toHaveBeenCalledTimes(2)
  expect(ws.draftText).toBe('第一条新内容')
  view.dispatch({ changes: { from: 0, to: view.state.doc.length } })
  await usePreferences().update(host.preferences, { keyBindings: { submit: 'ctrl+g' } })
  await settle()
  expect(hint()).toBe('Ctrl+G 发送，Ctrl+Enter 换行')
})

it('多行粘贴仅勾选并发送后记住，重载后直发原文，设置可恢复确认', async () => {
  const { id, text, paste } = await pasteFixture()
  const prefs = usePreferences()
  const before = { ...saved }
  const cancelled = paste()
  await nextTick()
  button('.remember-paste input').click()
  clickText('dialog footer', '取消')
  expect(await cancelled).toBe(false)
  expect(host.preferences.save).not.toHaveBeenCalled()
  expect(host.transport.send).not.toHaveBeenCalled()
  const pending = paste()
  await nextTick()
  const box = root.querySelector<HTMLInputElement>('.remember-paste input')!
  expect(box.checked).toBe(false)
  box.click()
  clickText('dialog footer', '发送')
  expect(await pending).toBe(true)
  expect(saved).toEqual({ ...before, confirmMultilinePaste: false })
  await prefs.load(host.preferences)
  expect(await paste()).toBe(true)
  expect(host.transport.send).toHaveBeenCalledTimes(2)
  expect(host.transport.send).toHaveBeenLastCalledWith({ version: 1, sessionId: id, source: 'paste', text })
  expect(root.querySelector('.message')).toBeNull()

  prefs.open()
  await nextTick()
  clickText('.categories', '提示框')
  await nextTick()
  const restore = [...root.querySelectorAll('label')].find(el => el.textContent?.includes('多行内容'))!.querySelector('input')!
  expect(restore.checked).toBe(false)
  restore.click()
  await nextTick()
  clickText('.settings footer', '确定')
  await settle()
  expect(saved.confirmMultilinePaste).toBe(true)
  const again = paste()
  await nextTick()
  clickText('dialog footer', '发送')
  expect(await again).toBe(true)
  expect(saved.confirmMultilinePaste).toBe(true)
})

it('记忆写入失败不重发，下一次仍确认', async () => {
  const { paste } = await pasteFixture()
  host.preferences.save.mockRejectedValueOnce(new Error('模拟只读'))
  const pending = paste()
  await nextTick()
  button('.remember-paste input').click()
  clickText('dialog footer', '发送')
  expect(await pending).toBe(true)
  const again = paste()
  await nextTick()
  button('dialog .caption button').click()
  expect(await again).toBe(false)
  expect(host.transport.send).toHaveBeenCalledTimes(1)
})

it('粘贴免确认不跳过其他来源的多行确认', async () => {
  const { id, text } = await pasteFixture()
  await usePreferences().update(host.preferences, { confirmMultilinePaste: false })
  for (const source of ['composer', 'quick', 'history', 'shortcut']) {
    const pending = terminalEvents.mock.lastCall![0].onSend(id, { source, text })
    await nextTick()
    expect(root.querySelector('dialog pre')?.textContent).toBe(text)
    expect(root.querySelector('.remember-paste')).not.toBeNull()
    clickText('dialog footer', '取消')
    expect(await pending).toBe(false)
  }
  expect(host.transport.send).not.toHaveBeenCalled()
})

it('撰写多行发出后记住，不抑制粘贴和群发，设置可以重新开启', async () => {
  const { id, text, paste } = await pasteFixture()
  const submit = () => terminalEvents.mock.lastCall![0].onSend(id, { source: 'composer', text, execute: true })
  const first = submit()
  await nextTick()
  button('.remember-paste input').click()
  clickText('dialog footer', '取消')
  expect(await first).toBe(false)
  expect(host.preferences.save).not.toHaveBeenCalled()
  const next = submit()
  await nextTick()
  button('.remember-paste input').click()
  clickText('dialog footer', '发送')
  expect(await next).toBe(true)
  expect(saved.confirmMultilineSend).toBe(false)
  expect(await submit()).toBe(true)
  expect(host.transport.send).toHaveBeenCalledTimes(2)
  expect(usePreferences().prompt('confirmBroadcast')).toBe(true)
  const pending = paste()
  await nextTick()
  clickText('dialog footer', '取消')
  expect(await pending).toBe(false)
  usePreferences().open()
  await nextTick()
  clickText('.categories', '提示框')
  await nextTick()
  expect(root.querySelectorAll('.prompt-options input:checked')).toHaveLength(9)
  clickText('.settings-page', '开启所有提示')
  await nextTick()
  clickText('.settings footer', '确定')
  await settle()
  const again = submit()
  await nextTick()
  clickText('dialog footer', '取消')
  expect(await again).toBe(false)
})

it('关闭会话删除确认后，按住 Delete 不会连续删除', async () => {
  saved.confirmDeleteSession = false
  const [, row] = await openList()
  row.click()
  await nextTick()
  const grid = root.querySelector('.catalog-grid')!
  const press = (repeat: boolean) => grid.dispatchEvent(new KeyboardEvent('keydown', { key: 'Delete', repeat, bubbles: true }))
  press(true)
  await settle()
  expect(host.saveCatalog).not.toHaveBeenCalled()
  press(false)
  await settle()
  expect(root.querySelector('.ssh-confirm')).toBeNull()
  expect(saved.profiles).toHaveLength(3)
  expect(host.saveCatalog).toHaveBeenCalledTimes(1)
})

it('桌面 AI 默认关闭，逐标签授权，命令去重，人工接管后不再写入', async () => {
  const { id } = await pasteFixture()
  const prefs = usePreferences()
  host.replyAI.mockResolvedValue(undefined)
  const receive = host.onAI.mock.calls[0][0]
  async function call(tool: string, extra: Record<string, unknown> = {}) {
    await receive('fixture', JSON.stringify({ windowId: 'test', owner: 'one', tool: 'mitshell_' + tool, args: { terminalId: id, ...extra } }))
    return host.replyAI.mock.lastCall![1]
  }
  expect((await call('list_windows')).enabled).toBe(false)
  await prefs.update(host.preferences, { aiEnabled: true })
  await nextTick()
  expect((await call('list_windows')).tabs[0].terminalId).toBe(id)
  const access = root.querySelector('select[aria-label="AI 共享"]') as HTMLSelectElement
  function share(v: string) {
    access.value = v
    access.dispatchEvent(new Event('change', { bubbles: true }))
  }
  expect((await call('terminal_read')).code).toBe('NOT_SHARED')
  share('read')
  expect((await call('terminal_exec', { requestId: 'a', command: 'test' })).code).toBe('READ_ONLY')
  share('write')
  await receive('peer', JSON.stringify({ owner: '', tool: 'peer_input', args: { terminalId: id } }))
  expect((await call('terminal_exec', { requestId: 'peer', command: 'test' })).code).toBe('HUMAN_INPUT')
  share('write')
  const args = { requestId: 'b', command: 'test' }
  const reply = await call('terminal_exec', args)
  expect(reply.status).toBe('running')
  expect((await call('terminal_exec', args)).taskId).toBe(reply.taskId)
  expect((await call('terminal_exec', { ...args, command: 'changed' })).code).toBe('REQUEST_CONFLICT')
  expect(host.transport.send).toHaveBeenCalledTimes(1)
  expect(root.querySelector('.ai-share')?.textContent).toContain('AI 正在操作')
  await terminalEvents.mock.lastCall![0].onSend(id, { source: 'terminal', text: 'a' })
  expect((await call('terminal_exec', { ...args, requestId: 'c' })).code).toBe('HUMAN_INPUT')
  expect(host.transport.send).toHaveBeenCalledTimes(2)
  clickText('.ai-share', '结束共享')
  await nextTick()
  expect((await call('task_status', { taskId: reply.taskId })).code).toBe('NOT_SHARED')
  useWorkspace().session(id)!.connected = false
  expect((await call('terminal_read')).code).toBe('SESSION_CLOSED')
})

it('AI 权限按完整目标匹配，编辑可取消，全部撤销后恢复普通偏好也不会扩大授权', async () => {
  const prefs = usePreferences()
  const p = setRule(baseline, first, { ...blocked, open: 'allow', saved: true })
  expect(rights(p, first).open).toBe('allow')
  for (const patch of [{ name: 'new' }, { port: 2222 }, { host: 'other.invalid' }, { user: 'other' }, { group: 'other' }]) {
    expect(rights(p, { ...first, ...patch }).open).toBe('ask')
  }
  expect(settingsError({ aiPermissions: { ...p, rules: [...p.rules, ...p.rules] } })).toContain('AI')
  await prefs.update(host.preferences, { profiles: [first], aiEnabled: true, aiPermissions: p })
  prefs.open()
  await nextTick()
  clickText('.categories', 'AI 与自动化')
  await nextTick()
  clickText('.ai-rules', '撤销全部权限')
  expect(prefs.draft!.aiPermissions).toEqual(disabled)
  prefs.cancel()
  expect(prefs.saved.aiPermissions).toEqual(p)
  await prefs.update(host.preferences, { aiPermissions: disabled })
  prefs.open()
  prefs.reset()
  expect(prefs.draft!.aiPermissions).toEqual(disabled)
})

// 模拟第二个桌面窗口写回共享设置，验证长轮询不会在撤权后泄露输出。
it('持续任务默认拒绝，独立授权后可运行，跨窗口撤权同时终止等待和共享', async () => {
  const { id } = await pasteFixture()
  const prefs = usePreferences()
  host.replyAI.mockResolvedValue(undefined)
  const remote = vi.fn().mockResolvedValue({ enabled: true, permissions: baseline, timeout: 30 })
  const audit = vi.fn().mockResolvedValue(undefined)
  Object.assign(host, { aiState: remote, recordAI: audit })
  try {
    const receive = host.onAI.mock.calls[0][0]
    // 以请求号区分并发返回的任务读取和窗口查询。
    async function call(request: string, tool: string, extra: Record<string, unknown> = {}) {
      await receive(request, JSON.stringify({ owner: 'one', tool: 'mitshell_' + tool, args: { terminalId: id, ...extra } }))
      return host.replyAI.mock.calls.find(/* 返回本次结果 */ row => row[0] === request)![1]
    }
    await call('windows', 'list_windows')
    const access = root.querySelector<HTMLSelectElement>('[aria-label="AI 共享"]')!
    access.value = 'write'
    access.dispatchEvent(new Event('change'))
    const args = { command: 'demo', continuous: true }
    expect((await call('deny', 'terminal_exec', { ...args, requestId: 'deny' })).code).toBe('DENIED')
    expect(host.transport.send).not.toHaveBeenCalled()
    const allowed = setRule(baseline, first, { ...baseline.defaults, continuous: true })
    remote.mockResolvedValue({ enabled: true, permissions: allowed, timeout: 30 })
    const { taskId } = await call('start', 'terminal_exec', { ...args, requestId: 'start' })
    expect(taskId).toBeTruthy()
    const pending = call('wait', 'task_read', { taskId, waitMs: 5000 })
    await settle()
    remote.mockResolvedValue({ enabled: true, permissions: baseline, timeout: 30 })
    await call('sync', 'list_windows')
    expect((await pending).code).toBe('DENIED')
    expect((await call('check', 'terminal_read', { cursor: 0 })).code).toBe('NOT_SHARED')
    expect(audit).toHaveBeenCalledWith(expect.any(String), id, 'takeover', 'continuous_revoked')
    expect(host.transport.send).toHaveBeenCalledTimes(1)
    expect(prefs.saved.aiPermissions).toBeUndefined()
  } finally {
    Reflect.deleteProperty(host, 'aiState')
    Reflect.deleteProperty(host, 'recordAI')
  }
})

// 旧权限仍然可用，缺少独立开关时禁止持续运行。
it('持续任务开关支持旧权限、保存和恢复，非法值不能开启权限', async () => {
  const prefs = usePreferences()
  const legacy = { ...baseline.defaults } as Record<string, unknown>
  delete legacy.continuous
  const policy = { ...baseline, defaults: legacy }
  expect(settingsError({ aiPermissions: policy })).toBe('')
  expect(settingsError({ aiPermissions: { ...policy, defaults: { ...legacy, continuous: 'true' } } })).toContain('AI')
  await prefs.update(host.preferences, { aiPermissions: policy })
  prefs.open()
  await nextTick()
  clickText('.categories', 'AI 与自动化')
  await nextTick()
  const check = root.querySelector<HTMLInputElement>('[aria-label="允许持续运行"]')!
  expect(check.checked).toBe(false)
  check.click()
  await nextTick()
  clickText('.settings footer', '确定')
  await settle()
  expect(saved.aiPermissions).toMatchObject({ defaults: { continuous: true } })
  await prefs.load(host.preferences)
  expect(prefs.saved.aiPermissions).toEqual(saved.aiPermissions)
})

it('访问上限收紧会撤销已共享的连接，关闭标签默认被拒绝', async () => {
  const { id } = await pasteFixture()
  const prefs = usePreferences()
  await prefs.update(host.preferences, { aiEnabled: true })
  await nextTick()
  const access = root.querySelector('select[aria-label="AI 共享"]') as HTMLSelectElement
  access.value = 'write'
  access.dispatchEvent(new Event('change', { bubbles: true }))
  host.replyAI.mockResolvedValue(undefined)
  const receive = host.onAI.mock.calls[0][0]
  const call = async (tool: string) => {
    await receive('fixture', JSON.stringify({ windowId: 'test', owner: 'one', tool: 'mitshell_' + tool, args: { terminalId: id, requestId: tool } }))
    return host.replyAI.mock.lastCall![1]
  }
  expect((await call('terminal_close')).code).toBe('DENIED')
  await prefs.update(host.preferences, { aiPermissions: setRule(baseline, first, blocked) })
  expect((await call('terminal_read')).code).toBe('NOT_SHARED')
  expect(useWorkspace().session(id)?.connected).toBe(true)
  expect(access.querySelector('option[value="write"]')?.hasAttribute('disabled')).toBe(true)
})

async function showSidebar() {
  button('.menubar [data-key=V]').click()
  await nextTick()
  clickText('.dropdown', '会话管理器侧边栏')
  await settle()
}

it('查看菜单在空工作区可切换侧边栏，搜索展开路径，选中会话只显示公开信息', async () => {
  saved = { ...saved, profiles: [first, { ...other, description: '部署', port: 2222 }] }
  await showSidebar()
  const items = () => [...root.querySelectorAll<HTMLElement>('.session-tree [role=treeitem]')]
  const values = () => [...root.querySelectorAll('.sidebar-info td span')].map(el => el.textContent)
  expect(values().slice(0, 3)).toEqual(['所有会话', '文件夹', '2'])
  items()[2].click()
  await nextTick()
  expect(values()).toEqual(['样例', '会话', '', 'two.invalid', 'test', 'SSH', '2222', '部署'])
  expect(host.secrets.LoadSecret).not.toHaveBeenCalled()
  items()[1].querySelector<HTMLElement>('.tree-switch')!.click()
  await nextTick()
  expect(items()).toHaveLength(3)
  const input = root.querySelector<HTMLInputElement>('.sidebar-search input')!
  input.value = 'two.invalid'
  input.dispatchEvent(new Event('input'))
  await nextTick()
  expect(items().map(el => el.getAttribute('aria-level'))).toEqual(['1', '2', '3'])
  input.value = ''
  input.dispatchEvent(new Event('input'))
  await nextTick()
  expect(items().map(el => el.getAttribute('aria-level'))).toEqual(['1', '2', '2'])
  button('.sidebar-title button:last-child').click()
  await nextTick()
  expect(root.querySelector('.session-sidebar')).toBeNull()
  await showSidebar()
  expect(items()).toHaveLength(3)
})

it('侧边栏双击按分组和端点连接，目录重排不串会话', async () => {
  await showSidebar()
  saved = { ...saved, profiles: [other, first] }
  root.querySelectorAll('.session-tree [role=treeitem]')[2].dispatchEvent(new MouseEvent('dblclick'))
  await settle()
  expect(host.secrets.LoadSecret).toHaveBeenCalledWith('分组/样例')
  expect(root.querySelector('.ssh-login')?.textContent).toContain('SSH 登录')
  expect(host.ssh.ConnectSSH).not.toHaveBeenCalled()
})

it('侧边栏阻止使用已变更的连接地址或加载失败的旧配置', async () => {
  await showSidebar()
  saved = { ...saved, profiles: [first, { ...other, host: 'changed.invalid' }] }
  const open = () => root.querySelectorAll('.session-tree [role=treeitem]')[2].dispatchEvent(new MouseEvent('dblclick'))
  open()
  await settle()
  expect(root.textContent).toContain('会话已变更')
  host.preferences.load.mockRejectedValueOnce(new Error('目录不可用'))
  open()
  await settle()
  expect(root.textContent).toContain('目录不可用')
  expect(host.secrets.LoadSecret).not.toHaveBeenCalled()
  expect(host.ssh.ConnectSSH).not.toHaveBeenCalled()
})
