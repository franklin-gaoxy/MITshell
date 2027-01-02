// Package dialogwindow 在主窗口的 WebView2 环境中创建有所有者的 Win32 顶层窗口。
package dialogwindow

import (
	"encoding/hex"
	"unsafe"

	"github.com/wailsapp/go-webview2/pkg/edge"
)

// 所有方法和回调都在 Wails UI 线程上运行。持有 COM 回调直到对应控制器关闭。
type Host struct {
	*edge.Chromium
	root       uintptr
	cancel     func(string)
	open       *handler
	navigation *handler
	dialogs    map[string]*child
	stack      []*child
}
type child struct {
	*Host
	id                        string
	hwnd                      uintptr
	controller                *edge.ICoreWebView2Controller
	view                      *edge.ICoreWebView2
	created                   *handler
	ready                     func(bool)
	attached, shown, disposed bool
	minWidth, minHeight       int
}

func New(root uintptr, chrome *edge.Chromium, cancel func(string)) *Host {
	if root == 0 || chrome.GetController() == nil || chrome.Environment() == nil || !registerClass() {
		return nil
	}
	main, err := chrome.GetController().GetCoreWebView2()
	if err != nil {
		return nil
	}
	defer main.Release()
	h := &Host{Chromium: chrome, root: root, cancel: cancel, dialogs: map[string]*child{}}
	h.open = &handler{table: &openTable, host: h}
	h.navigation = &handler{table: &navigationTable, host: h}
	if !subscribe(main, addNewWindowRequested, h.open) {
		return nil
	}
	return h
}

func (h *Host) top() uintptr {
	if len(h.stack) == 0 {
		return h.root
	}
	return h.stack[len(h.stack)-1].hwnd
}

func (h *Host) Prepare(id, title string, width, height int, ready func(bool)) {
	if len(id) != 32 || len(h.dialogs) >= 16 || h.dialogs[id] != nil {
		ready(false)
		return
	}
	if _, err := hex.DecodeString(id); err != nil {
		ready(false)
		return
	}
	c := &child{Host: h, id: id, ready: ready}
	if !c.create(title, width, height) {
		ready(false)
		return
	}
	h.dialogs[id] = c
	c.created = &handler{table: &createdTable, child: c}
	env := unsafe.Pointer(h.Environment())
	hr, _, _ := method(env, createController).Call(uintptr(env), c.hwnd, uintptr(unsafe.Pointer(c.created)))
	if hr != 0 {
		c.complete(false)
	}
}

func (c *child) complete(ok bool) {
	ready := c.ready
	c.ready = nil
	if !ok {
		c.Dispose(c.id)
	}
	ready(ok)
}

func (c *child) CreateCoreWebView2ControllerCompleted(code uintptr, controller *edge.ICoreWebView2Controller) uintptr {
	if code != 0 || controller == nil || c.disposed {
		if controller != nil {
			closeController(controller)
		}
		c.complete(false)
		return 0
	}
	controller.AddRef()
	c.controller = controller
	view, err := controller.GetCoreWebView2()
	if err != nil {
		c.complete(false)
		return 0
	}
	c.view = view
	c.resize()
	c.complete(true)
	return 0
}

// 只接受主视图预先登记、一次性的空白窗口。子视图不注入 Wails 绑定。
func (h *Host) openRequested(sender *edge.ICoreWebView2, a unsafe.Pointer) {
	method(a, putHandled).Call(uintptr(a), 1)
	if comString(a, 3) != "about:blank" {
		return
	}
	c := h.dialogs[requestedName(a)]
	if c == nil || c.attached || c.disposed || c.view == nil {
		return
	}
	for _, other := range h.dialogs {
		if other.view == sender {
			return
		}
	}
	hr, _, _ := method(a, putNewWindow).Call(uintptr(a), uintptr(unsafe.Pointer(c.view)))
	if hr != 0 || !subscribe(c.view, addNavigationStarting, h.navigation) || !subscribe(c.view, addNewWindowRequested, h.open) {
		return
	}
	settings, err := c.view.GetSettings()
	if err != nil {
		return
	}
	defer settings.Release()
	settings.PutIsStatusBarEnabled(false)
	settings.PutAreDevToolsEnabled(false)
	settings.PutAreDefaultContextMenusEnabled(false)
	settings.PutIsZoomControlEnabled(false)
	settings.PutAreHostObjectsAllowed(false)
	settings.PutIsWebMessageEnabled(false)
	settings.PutAreBrowserAcceleratorKeysEnabled(false)
	c.attached = true
}

func (h *Host) Show(id, title string) bool {
	c := h.dialogs[id]
	if c == nil || c.disposed || !c.attached {
		return false
	}
	c.title(title)
	if c.shown {
		return true
	}
	if err := c.controller.PutIsVisible(true); err != nil {
		return false
	}
	c.shown = true
	enableWindow.Call(h.top(), 0)
	h.stack = append(h.stack, c)
	showWindow.Call(c.hwnd, 5)
	setActiveWindow.Call(c.hwnd)
	c.focus()
	return true
}

func (h *Host) Dispose(id string) {
	c := h.dialogs[id]
	if c == nil {
		return
	}
	c.disposed = true
	// 创建完成回调负责销毁尚未就绪的控制器。
	if c.ready != nil {
		return
	}
	delete(h.dialogs, id)
	top := h.top() == c.hwnd
	for i, d := range h.stack {
		if c == d {
			h.stack = append(h.stack[:i], h.stack[i+1:]...)
			break
		}
	}
	if top {
		enableWindow.Call(h.top(), 1)
	}
	if c.controller != nil {
		closeController(c.controller)
		if c.view != nil {
			c.view.Release()
		}
		c.controller.Release()
		c.controller = nil
	}
	delete(children, c.hwnd)
	destroyWindow.Call(c.hwnd)
	if top {
		setActiveWindow.Call(h.top())
	}
}
