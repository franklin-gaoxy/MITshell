import { desktopBridge } from './host'

// 子窗口只接收样式和 Vue 迁移的节点，状态、事件处理器和桌面调用仍属于主应用。
function preparePage(popup: Window, source: HTMLElement) {
  const doc = popup.document
  // WebView2 的 about:blank 可能处于兼容模式，表格会忽略正文的字号。
  // 在挂载任何界面节点之前用固定的空文档启用和主窗口相同的标准模式。
  if (doc.compatMode === 'BackCompat') {
    doc.open()
    doc.write('<!doctype html><html><head></head><body></body></html>')
    doc.close()
  }
  doc.documentElement.lang = document.documentElement.lang
  const style = doc.createElement('style')
  style.textContent = Array.from(document.styleSheets, sheet =>
    Array.from(sheet.cssRules, rule => rule.cssText).join('\n')).join('\n')
  doc.head.append(style)
  const main = doc.createElement('main')
  doc.body.append(main)
  const attributes = ['style', 'data-style', 'data-palette']
  function sync() {
    for (const name of attributes) {
      const value = source.getAttribute(name)
      if (value === null) main.removeAttribute(name)
      else main.setAttribute(name, value)
    }
  }
  sync()
  const observer = new MutationObserver(sync)
  observer.observe(source, { attributes: true, attributeFilter: attributes })
  return { main, observer }
}

export function dialogWindow(cancel: () => void) {
  const bridge = desktopBridge()
  const runtime = (window as Window & { runtime?: {
    EventsOn(name: string, fn: (id: string) => void): () => void
  } }).runtime
  if (!bridge?.PrepareDialog || !runtime?.EventsOn) return
  const id = Array.from(crypto.getRandomValues(new Uint8Array(16)), b => b.toString(16).padStart(2, '0')).join('')
  let disposed = false
  let page: ReturnType<typeof preparePage> | undefined
  const off = runtime.EventsOn('dialog-cancel', key => { if (key === id && !disposed) cancel() })

  return {
    async prepare(dialog: HTMLDialogElement, title: string) {
      const source = document.querySelector('main')
      if (!source) return
      const caption = dialog.querySelector<HTMLElement>('.caption')!
      const ok = await bridge.PrepareDialog(id, title, dialog.offsetWidth, dialog.offsetHeight - caption.offsetHeight)
      if (!ok || disposed) return
      const popup = window.open('about:blank', id, 'popup')
      if (!popup || popup.closed) return
      page = preparePage(popup, source)
      popup.document.title = title
      return page.main
    },
    show(title: string) {
      if (page) page.main.ownerDocument.title = title
      return bridge.ShowDialog(id, title)
    },
    dispose() {
      if (disposed) return
      disposed = true
      off()
      page?.observer.disconnect()
      void bridge.DisposeDialog(id).catch(() => {})
    },
  }
}
