package dialogwindow

import (
	"sync"
	"unsafe"

	"github.com/wailsapp/go-webview2/pkg/edge"
	"golang.org/x/sys/windows"
)

// edge 封装没有公开 NewWindowRequested。此处只补齐所需的 WebView2 基础 COM 接口。
// 槽号从 IUnknown 的 QueryInterface 开始，按 SDK 的接口声明顺序计数。
const (
	createController      = 3  // ICoreWebView2Environment
	controllerClose       = 24 // ICoreWebView2Controller
	addNavigationStarting = 7  // ICoreWebView2
	addNewWindowRequested = 44
	getName               = 11 // ICoreWebView2NewWindowRequestedEventArgs2 继承基础接口的 8 个方法
	putNewWindow          = 4  // ICoreWebView2NewWindowRequestedEventArgs
	putHandled            = 6
	putCancel             = 8 // ICoreWebView2NavigationStartingEventArgs
)

func method(p unsafe.Pointer, index int) edge.ComProc {
	vtable := *(*unsafe.Pointer)(p)
	return *(*edge.ComProc)(unsafe.Add(vtable, uintptr(index)*unsafe.Sizeof(uintptr(0))))
}

func closeController(c *edge.ICoreWebView2Controller) {
	method(unsafe.Pointer(c), controllerClose).Call(uintptr(unsafe.Pointer(c)))
}

func subscribe(v *edge.ICoreWebView2, event int, sink *handler) bool {
	var token int64
	hr, _, _ := method(unsafe.Pointer(v), event).Call(uintptr(unsafe.Pointer(v)), uintptr(unsafe.Pointer(sink)), uintptr(unsafe.Pointer(&token)))
	return hr == 0
}

// get_Uri 和 get_Name 通过 COM 分配字符串，读取后由调用方释放。
func comString(p unsafe.Pointer, slot int) string {
	var s *uint16
	hr, _, _ := method(p, slot).Call(uintptr(p), uintptr(unsafe.Pointer(&s)))
	if hr != 0 || s == nil {
		return ""
	}
	defer windows.CoTaskMemFree(unsafe.Pointer(s))
	return windows.UTF16PtrToString(s)
}

func requestedName(p unsafe.Pointer) string {
	var ext unsafe.Pointer
	iid := edge.NewGUID("{bbc7baed-74c6-4c92-b63a-7f5aeae03de3}")
	hr, _, _ := method(p, 0).Call(uintptr(p), uintptr(unsafe.Pointer(iid)), uintptr(unsafe.Pointer(&ext)))
	if hr != 0 || ext == nil {
		return ""
	}
	defer method(ext, 2).Call(uintptr(ext))
	return comString(ext, getName)
}

// 回调函数表全局复用。COM 可能在 Invoke 返回之后才释放回调，
// 从第一次 AddRef 到最后一次 Release 保留 Go 引用。
type handler struct {
	table *[4]edge.ComProc
	host  *Host
	child *child
}

var (
	refsMu sync.Mutex
	refs   = map[*handler]uintptr{}
)

func addRef(s *handler) uintptr {
	refsMu.Lock()
	defer refsMu.Unlock()
	refs[s]++
	return refs[s]
}

func release(s *handler) uintptr {
	refsMu.Lock()
	defer refsMu.Unlock()
	if refs[s] <= 1 {
		delete(refs, s)
		return 0
	}
	refs[s]--
	return refs[s]
}

func callbackTable(id string, fn any) [4]edge.ComProc {
	iid := *edge.NewGUID(id)
	unknown := *edge.NewGUID("{00000000-0000-0000-C000-000000000046}")
	return [4]edge.ComProc{
		edge.NewComProc(func(self *handler, riid *edge.GUID, out **handler) uintptr {
			if out == nil {
				return 0x80004003
			} // E_POINTER
			*out = nil
			if riid == nil || (*riid != iid && *riid != unknown) {
				return 0x80004002
			} // E_NOINTERFACE
			addRef(self)
			*out = self
			return 0
		}),
		edge.NewComProc(addRef),
		edge.NewComProc(release),
		edge.NewComProc(fn),
	}
}

var createdTable = callbackTable("{6c4819f3-c9b7-4260-8127-c9f5bde7f68c}", func(s *handler, hr uintptr, c *edge.ICoreWebView2Controller) uintptr {
	return s.child.CreateCoreWebView2ControllerCompleted(hr, c)
})
var openTable = callbackTable("{d4c185fe-c81c-4989-97af-2d3fa7ab5651}", func(s *handler, sender *edge.ICoreWebView2, a unsafe.Pointer) uintptr {
	s.host.openRequested(sender, a)
	return 0
})
var navigationTable = callbackTable("{9adbe429-f36d-432b-9ddc-f8881fbd76e3}", func(_ *handler, _ *edge.ICoreWebView2, a unsafe.Pointer) uintptr {
	if comString(a, 3) != "about:blank" {
		method(a, putCancel).Call(uintptr(a), 1)
	}
	return 0
})
