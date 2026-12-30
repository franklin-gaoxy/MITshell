package compose

import (
	"context"
	"encoding/json"
	"io"
	"net"
	"os"
	"strings"
	"sync"
	"time"
	"unsafe"

	"github.com/Microsoft/go-winio"
	"golang.org/x/sys/windows"
)

// 与撰写管道分离。只有同一登录会话、用户和安装目录中的两个程序可以互通。
func controlName(root string, pid uint32) string { return pipeName(root, pid) + "-control-v1" }
func ListenControl(root string, handler ControlHandler) (net.Listener, error) {
	return listenControl(root, "mitshell-mcp.exe", handler)
}
func listenControl(root, peer string, handler ControlHandler) (net.Listener, error) {
	u, err := windows.GetCurrentProcessToken().GetTokenUser()
	if err != nil {
		return nil, err
	}
	listener, err := winio.ListenPipe(controlName(root, uint32(os.Getpid())), &winio.PipeConfig{SecurityDescriptor: "D:P(A;;GA;;;" + u.User.Sid.String() + ")"})
	if err != nil {
		return nil, err
	}
	id := WindowID()
	slots := make(chan struct{}, 32)
	go func() {
		for {
			c, e := listener.Accept()
			if e != nil {
				return
			}
			if !trustedProgram(c, 0, peer) {
				c.Close()
				continue
			}
			select {
			case slots <- struct{}{}:
				go func() { defer func() { <-slots }(); serveControl(c, id, handler) }()
			default:
				c.Close()
			}
		}
	}()
	return listener, nil
}

func CallControl(ctx context.Context, root string, req ControlRequest) Reply {
	return callWindow(ctx, root, WindowPID(req.WindowID), "MITshell.exe", req)
}
func callWindow(ctx context.Context, root string, pid uint32, peer string, req ControlRequest) Reply {
	if pid == 0 {
		return Failure("WINDOW_CLOSED")
	}
	dial, cancel := context.WithTimeout(ctx, 2*time.Second)
	defer cancel()
	c, err := winio.DialPipeContext(dial, controlName(root, pid))
	if err != nil {
		return Failure("WINDOW_CLOSED")
	}
	defer c.Close()
	if !trustedProgram(c, pid, peer) {
		return Failure("DENIED")
	}
	stop := context.AfterFunc(ctx, func() { c.Close() })
	defer stop()
	c.SetDeadline(time.Now().Add(96 * time.Second))
	var reply Reply
	if json.NewEncoder(c).Encode(req) != nil || json.NewDecoder(io.LimitReader(c, 4<<20)).Decode(&reply) != nil || reply == nil {
		return Failure("OUTCOME_UNKNOWN")
	}
	return reply
}

func ListWindows(ctx context.Context, root string, req ControlRequest) Reply {
	snap, err := windows.CreateToolhelp32Snapshot(windows.TH32CS_SNAPPROCESS, 0)
	if err != nil {
		return Failure("WINDOW_UNAVAILABLE")
	}
	defer windows.CloseHandle(snap)
	var item windows.ProcessEntry32
	item.Size = uint32(unsafe.Sizeof(item))
	var mu sync.Mutex
	var wg sync.WaitGroup
	rows := []Reply{}
	for err = windows.Process32First(snap, &item); err == nil; err = windows.Process32Next(snap, &item) {
		if !strings.EqualFold(windows.UTF16ToString(item.ExeFile[:]), "MITshell.exe") {
			continue
		}
		pid := item.ProcessID
		wg.Go(func() {
			r := callWindow(ctx, root, pid, "MITshell.exe", req)
			if r["ok"] == true {
				mu.Lock()
				rows = append(rows, r)
				mu.Unlock()
			}
		})
	}
	wg.Wait()
	return Reply{"ok": true, "windows": rows, "total": len(rows)}
}
