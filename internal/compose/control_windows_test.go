package compose

import (
	"context"
	"os"
	"testing"
)

func TestControlPipe(t *testing.T) {
	root := t.TempDir()
	l, err := listenControl(root, "", func(_ context.Context, r ControlRequest) Reply {
		return Reply{"ok": true, "tool": r.Tool, "enabled": true}
	})
	if err != nil {
		t.Fatal(err)
	}
	defer l.Close()
	pid := uint32(os.Getpid())
	request := ControlRequest{Tool: "mitshell_list_windows"}
	if r := callWindow(t.Context(), root, pid, "different.exe", request); r["code"] != "DENIED" {
		t.Fatal("accepted unrelated binary")
	}
	info := callWindow(t.Context(), root, pid, "", request)
	if info["ok"] != true {
		t.Fatal(info["code"])
	}
	request.Tool = "mitshell_terminal_read"
	request.WindowID = WindowID()
	if r := callWindow(t.Context(), root, pid, "", request); r["code"] != "WINDOW_CLOSED" {
		t.Fatal("stale window accepted")
	}
	request.WindowID = info["windowId"].(string)
	if r := callWindow(t.Context(), root, pid, "", request); r["tool"] != request.Tool {
		t.Fatal("request not delivered")
	}
}
