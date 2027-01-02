// @vitest-environment happy-dom
import { afterEach, expect, it, vi } from 'vitest'
import { createApp, nextTick } from 'vue'
import DialogFrame from '../src/components/common/DialogFrame.vue'

const cleanups: (() => void)[] = []
afterEach(() => {
  for (const cleanup of cleanups.splice(0).reverse()) cleanup()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

function mountDialog() {
  const host = document.createElement('main')
  document.body.append(host)
  const cancel = vi.fn()
  const app = createApp(DialogFrame, { title: '测试窗口', onCancel: cancel })
  app.mount(host)
  cleanups.push(() => { app.unmount(); host.remove() })
  const dialog = host.querySelector('dialog')!
  const bar = dialog.querySelector<HTMLElement>('.caption')!
  const capture = vi.fn()
  bar.setPointerCapture = capture
  vi.spyOn(dialog, 'getBoundingClientRect').mockImplementation(() =>
    new DOMRect(parseFloat(dialog.style.left || '100'), parseFloat(dialog.style.top || '80'), 300, 200))
  function pointer(type: string, x: number, y: number, options: PointerEventInit = {}, target: Element = bar) {
    return target.dispatchEvent(new PointerEvent(type, {
      bubbles: true, cancelable: true, pointerId: 4, isPrimary: true, button: 0, clientX: x, clientY: y, ...options,
    }))
  }
  return { dialog, bar, pointer, cancel, capture }
}

it('拖动保持抓取偏移，各窗口独立，松开或失去捕获后停止', async () => {
  const parent = mountDialog()
  const { dialog, pointer, capture } = mountDialog()
  expect(pointer('pointerdown', 150, 95)).toBe(false)
  expect(capture).toHaveBeenCalledWith(4)
  pointer('pointermove', 260, 165)
  await nextTick()
  expect([dialog.style.left, dialog.style.top]).toEqual(['210px', '150px'])
  expect(parent.dialog.style.left).toBe('')
  pointer('pointermove', 5, 5, { pointerId: 5 })
  pointer('pointerup', 260, 165)
  pointer('pointermove', 10, 10)
  await nextTick()
  expect(dialog.style.left).toBe('210px')
  pointer('pointerdown', 260, 165)
  pointer('lostpointercapture', 260, 165)
  pointer('pointermove', 500, 500)
  await nextTick()
  expect(dialog.style.top).toBe('150px')
})

it('四边收在可视区域内，主窗口缩小后重新收边', async () => {
  const { dialog, pointer } = mountDialog()
  pointer('pointerdown', 150, 95)
  pointer('pointermove', -10, -50)
  await nextTick()
  expect([dialog.style.left, dialog.style.top]).toEqual(['0px', '0px'])
  pointer('pointermove', 5000, 5000)
  pointer('pointerup', 5000, 5000)
  await nextTick()
  expect([dialog.style.left, dialog.style.top]).toEqual([window.innerWidth - 300 + 'px', window.innerHeight - 200 + 'px'])
  vi.stubGlobal('innerWidth', 480)
  vi.stubGlobal('innerHeight', 320)
  window.dispatchEvent(new Event('resize'))
  await nextTick()
  expect([dialog.style.left, dialog.style.top]).toEqual(['180px', '120px'])
})

it('关闭按钮和右键不触发拖动，关闭操作保留', () => {
  const { bar, pointer, capture, cancel } = mountDialog()
  const close = bar.querySelector('button')!
  pointer('pointerdown', 120, 90, { button: 2 })
  pointer('pointerdown', 120, 90, {}, close.querySelector('svg') ?? close)
  expect(capture).not.toHaveBeenCalled()
  close.click()
  expect(cancel).toHaveBeenCalledOnce()
})

function nativeHost(shown = true) {
  const bridge = {
    PrepareDialog: vi.fn(async (_id: string, _title: string, _w: number, _h: number) => true),
    ShowDialog: vi.fn(async () => shown),
    DisposeDialog: vi.fn(async () => {}),
  }
  let close!: (id: string) => void
  const off = vi.fn()
  vi.stubGlobal('go', { main: { Bridge: bridge } })
  vi.stubGlobal('runtime', { EventsOn: (_event: string, cb: typeof close) => { close = cb; return off } })
  const popup = document.implementation.createHTMLDocument()
  const open = vi.spyOn(window, 'open').mockReturnValue({ document: popup } as Window)
  return { bridge, open, popup, off, close: (id: string) => close(id) }
}

it('桌面弹窗迁移原有节点，系统关闭按窗口标识路由，卸载释放宿主', async () => {
  const { bridge, open, popup, off, close } = nativeHost()
  const { dialog, cancel } = mountDialog()
  await vi.waitFor(() => expect(bridge.ShowDialog).toHaveBeenCalledOnce())
  const id = bridge.PrepareDialog.mock.calls[0][0]
  expect(open).toHaveBeenCalledWith('about:blank', id, 'popup')
  expect(popup.querySelector('dialog')).toBe(dialog)
  expect(dialog.classList.contains('detached')).toBe(true)
  close('other')
  expect(cancel).not.toHaveBeenCalled()
  close(id)
  expect(cancel).toHaveBeenCalledOnce()
  expect(bridge.DisposeDialog).not.toHaveBeenCalled()
  cleanups.pop()!()
  expect(bridge.DisposeDialog).toHaveBeenCalledWith(id)
  expect(off).toHaveBeenCalledOnce()
})

it('兼容模式的空白子窗口在迁移组件前写入标准文档声明', async () => {
  const { bridge, popup } = nativeHost()
  Object.defineProperty(popup, 'compatMode', { value: 'BackCompat' })
  const write = vi.spyOn(popup, 'write')
  const { dialog } = mountDialog()
  await vi.waitFor(() => expect(bridge.ShowDialog).toHaveBeenCalledOnce())
  expect(write).toHaveBeenCalledWith(expect.stringMatching(/^<!doctype html>/i))
  expect(popup.querySelector('dialog')).toBe(dialog)
})

it('显示独立窗口失败后同一表单退回主窗口', async () => {
  const { bridge, popup } = nativeHost(false)
  const { dialog } = mountDialog()
  await vi.waitFor(() => expect(bridge.DisposeDialog).toHaveBeenCalledOnce())
  expect(popup.querySelector('dialog')).toBeNull()
  expect(document.querySelector('main dialog')).toBe(dialog)
  expect(dialog.matches('[open]:not(.detached):not(.preparing)')).toBe(true)
})

it('创建期间关闭窗口，不再打开或显示页面', async () => {
  const { bridge, open } = nativeHost()
  mountDialog()
  cleanups.pop()!()
  await nextTick()
  expect(bridge.DisposeDialog).toHaveBeenCalledOnce()
  expect(open).not.toHaveBeenCalled()
  expect(bridge.ShowDialog).not.toHaveBeenCalled()
})
