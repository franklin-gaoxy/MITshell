//go:build desktop && windows

package main

import (
	"context"
	"reflect"
	"sync"
	"time"

	"github.com/wailsapp/go-webview2/pkg/edge"
	"github.com/wailsapp/wails/v2/pkg/runtime"
	"mitshell/internal/dialogwindow"
)

// Wails 2.17.4 没有公开 Windows 控制器。只在此处适配固定版本，按字段名和类型检查，
// 不依赖对象内存偏移。宿主不匹配时保留应用内对话框。
type dialogDispatcher interface {
	Handle() uintptr
	Invoke(func()) bool
}

func windowsFrontend(ctx context.Context) (dialogDispatcher, *edge.Chromium) {
	if ctx == nil {
		return nil, nil
	}
	v := reflect.ValueOf(ctx.Value("frontend"))
	if v.Kind() != reflect.Pointer || v.IsNil() {
		return nil, nil
	}

	v = v.Elem()
	if v.Kind() != reflect.Struct || v.Type().PkgPath() != "github.com/wailsapp/wails/v2/internal/frontend/desktop/windows" {
		return nil, nil
	}
	field := v.FieldByName("mainWindow")
	browser := v.FieldByName("chromium")
	if !field.CanAddr() || field.Kind() != reflect.Pointer || field.IsNil() || !browser.IsValid() || browser.Type() != reflect.TypeOf((*edge.Chromium)(nil)) {
		return nil, nil
	}
	ui, _ := reflect.NewAt(field.Type(), field.Addr().UnsafePointer()).Elem().Interface().(dialogDispatcher)
	return ui, (*edge.Chromium)(browser.UnsafePointer())
}

// 每个独立主窗口有自己的进程与 STA 消息循环。所有 WebView2 和 HWND 操作都派发回该线程。
var dialogUI struct {
	sync.Once
	dispatcher dialogDispatcher
	host       *dialogwindow.Host
}

func (b *Bridge) withDialogs(run func(*dialogwindow.Host)) bool {
	dialogUI.Do(func() {
		ui, chrome := windowsFrontend(b.ctx)
		if ui == nil || chrome == nil {
			return
		}
		dialogUI.dispatcher = ui
		ui.Invoke(func() {
			dialogUI.host = dialogwindow.New(ui.Handle(), chrome, func(id string) {
				runtime.EventsEmit(b.ctx, "dialog-cancel", id)
			})
		})
	})
	return dialogUI.dispatcher != nil && dialogUI.dispatcher.Invoke(func() { run(dialogUI.host) })
}

func (b *Bridge) PrepareDialog(id, title string, width, height int) bool {
	ready := make(chan bool, 1)
	if !b.withDialogs(func(host *dialogwindow.Host) {
		if host == nil {
			ready <- false
			return
		}
		host.Prepare(id, title, width, height, func(ok bool) { ready <- ok })
	}) {
		return false
	}
	select {
	case ok := <-ready:
		return ok
	case <-time.After(8 * time.Second):
		b.DisposeDialog(id)
		return false
	}
}

func (b *Bridge) ShowDialog(id, title string) bool {
	shown := make(chan bool, 1)
	if !b.withDialogs(func(host *dialogwindow.Host) {
		shown <- host != nil && host.Show(id, title)
	}) {
		return false
	}
	select {
	case ok := <-shown:
		return ok
	case <-time.After(5 * time.Second):
		return false
	}
}

func (b *Bridge) DisposeDialog(id string) {
	b.withDialogs(func(host *dialogwindow.Host) {
		if host != nil {
			host.Dispose(id)
		}
	})
}
