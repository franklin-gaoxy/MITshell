package dialogwindow

import (
	"unsafe"

	"github.com/wailsapp/go-webview2/pkg/edge"
	"golang.org/x/sys/windows"
)

var (
	user32            = windows.NewLazySystemDLL("user32.dll")
	register          = user32.NewProc("RegisterClassExW")
	createWindow      = user32.NewProc("CreateWindowExW")
	destroyWindow     = user32.NewProc("DestroyWindow")
	enableWindow      = user32.NewProc("EnableWindow")
	showWindow        = user32.NewProc("ShowWindow")
	setActiveWindow   = user32.NewProc("SetActiveWindow")
	setText           = user32.NewProc("SetWindowTextW")
	defaultProc       = user32.NewProc("DefWindowProcW")
	getWindowRect     = user32.NewProc("GetWindowRect")
	getClientRect     = user32.NewProc("GetClientRect")
	monitorFromWindow = user32.NewProc("MonitorFromWindow")
	getMonitorInfo    = user32.NewProc("GetMonitorInfoW")
	getDpi            = user32.NewProc("GetDpiForWindow")
	adjustRect        = user32.NewProc("AdjustWindowRectExForDpi")
	setWindowPos      = user32.NewProc("SetWindowPos")
	className         = windows.StringToUTF16Ptr("MITshellOwnedDialog")
	children          = map[uintptr]*child{}
)

const (
	windowStyle  = 0x00CD0000 // WS_CAPTION | WS_SYSMENU | WS_THICKFRAME | WS_MAXIMIZEBOX
	wmSize       = 5
	wmMove       = 3
	wmFocus      = 7
	wmClose      = 16
	wmDPIChanged = 0x02e0
	wmMinMax     = 0x0024
)

type windowClass struct {
	Size, Style                        uint32
	Proc                               uintptr
	ClassExtra, WindowExtra            int32
	Instance, Icon, Cursor, Background uintptr
	Menu, Name                         *uint16
	SmallIcon                          uintptr
}
type point struct{ X, Y int32 }
type monitorInfo struct {
	Size         uint32
	Screen, Work edge.Rect
	Flags        uint32
}

var instance uintptr

func registerClass() bool {
	if instance != 0 {
		return true
	}
	module, _, _ := windows.NewLazySystemDLL("kernel32.dll").NewProc("GetModuleHandleW").Call(0)
	cursor, _, _ := user32.NewProc("LoadCursorW").Call(0, 32512)
	icon, _, _ := user32.NewProc("LoadIconW").Call(module, 3)
	wc := windowClass{Instance: module, Proc: windows.NewCallback(windowProc), Name: className, Cursor: cursor, Icon: icon, Background: 6}
	wc.Size = uint32(unsafe.Sizeof(wc))
	if atom, _, _ := register.Call(uintptr(unsafe.Pointer(&wc))); atom == 0 {
		return false
	}
	instance = module
	return true
}

func dpiOf(hwnd uintptr) uintptr {
	if getDpi.Find() == nil {
		if dpi, _, _ := getDpi.Call(hwnd); dpi != 0 {
			return dpi
		}
	}
	return 96
}

func frame(width, height int, dpi uintptr) (int32, int32) {
	r := edge.Rect{Right: int32((width*int(dpi) + 48) / 96), Bottom: int32((height*int(dpi) + 48) / 96)}
	if adjustRect.Find() == nil {
		adjustRect.Call(uintptr(unsafe.Pointer(&r)), windowStyle, 0, 0, dpi)
	} else {
		user32.NewProc("AdjustWindowRectEx").Call(uintptr(unsafe.Pointer(&r)), windowStyle, 0, 0)
	}
	return r.Right - r.Left, r.Bottom - r.Top
}

func (c *child) create(title string, width, height int) bool {
	anchor := c.top()
	m, _, _ := monitorFromWindow.Call(anchor, 2)
	var mi monitorInfo
	mi.Size = uint32(unsafe.Sizeof(mi))
	var owner edge.Rect
	if ok, _, _ := getMonitorInfo.Call(m, uintptr(unsafe.Pointer(&mi))); ok == 0 {
		return false
	}
	if ok, _, _ := getWindowRect.Call(anchor, uintptr(unsafe.Pointer(&owner))); ok == 0 {
		return false
	}
	width = max(300, min(4096, width))
	height = max(96, min(4096, height))
	c.minWidth, c.minHeight = min(width, 620), min(height, 350)
	w, h := frame(width, height, dpiOf(anchor))
	r := mi.Work
	w, h = min(w, r.Right-r.Left), min(h, r.Bottom-r.Top)
	x := max(r.Left, min(r.Right-w, (owner.Left+owner.Right-w)/2))
	y := max(r.Top, min(r.Bottom-h, (owner.Top+owner.Bottom-h)/2))
	// 所有者始终是本进程主窗口。中间一层先关闭时不会意外销毁其他子窗口。
	hwnd, _, _ := createWindow.Call(0, uintptr(unsafe.Pointer(className)), 0, windowStyle, uintptr(x), uintptr(y), uintptr(w), uintptr(h), c.root, 0, instance, 0)
	if hwnd == 0 {
		return false
	}
	c.hwnd = hwnd
	children[hwnd] = c
	c.title(title)
	return true
}

func (c *child) title(title string) {
	if s, err := windows.UTF16PtrFromString(title); err == nil {
		setText.Call(c.hwnd, uintptr(unsafe.Pointer(s)))
	}
}

func (c *child) resize() {
	var r edge.Rect
	getClientRect.Call(c.hwnd, uintptr(unsafe.Pointer(&r)))
	c.controller.PutBounds(r)
}

func (c *child) focus() {
	if c.controller != nil {
		c.controller.MoveFocus(0)
	}
}

func windowProc(hwnd, msg, wparam uintptr, lparam uintptr) uintptr {
	if c := children[hwnd]; c != nil {
		switch msg {
		case wmClose:
			if c.shown && c.top() == hwnd {
				c.cancel(c.id)
			}
			return 0 // 只有 Vue 的原取消逻辑同意关闭时才销毁窗口。
		case wmFocus:
			c.focus()
			return 0
		case wmSize:
			if c.controller != nil && wparam != 1 {
				c.resize()
			}
			return 0
		case wmMove:
			if c.controller != nil {
				c.controller.NotifyParentWindowPositionChanged()
			}
		case wmMinMax:
			info := *(**[5]point)(unsafe.Pointer(&lparam))
			info[3].X, info[3].Y = frame(c.minWidth, c.minHeight, dpiOf(hwnd))
			return 0
		case wmDPIChanged:
			r := *(**edge.Rect)(unsafe.Pointer(&lparam))
			setWindowPos.Call(hwnd, 0, uintptr(r.Left), uintptr(r.Top), uintptr(r.Right-r.Left), uintptr(r.Bottom-r.Top), 0x14)
			return 0
		}
	}
	ret, _, _ := defaultProc.Call(hwnd, msg, wparam, lparam)
	return ret
}
