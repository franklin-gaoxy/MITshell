package compose

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"io"
	"net"
	"os"
	"strconv"
	"strings"
	"time"
)

type ControlRequest struct {
	WindowID string         `json:"windowId"`
	Owner    string         `json:"owner"`
	Tool     string         `json:"tool"`
	Args     map[string]any `json:"args"`
}
type Reply = map[string]any
type ControlHandler func(context.Context, ControlRequest) Reply

func Failure(code string) Reply { return Reply{"ok": false, "code": code} }

// 每次启动重置窗口代号。同一进程号再次使用时，旧请求无法命中新窗口。
func WindowID() string {
	var b [16]byte
	rand.Read(b[:])
	return strconv.Itoa(os.Getpid()) + "-" + hex.EncodeToString(b[:])
}
func WindowPID(id string) uint32 {
	n, nonce, ok := strings.Cut(id, "-")
	v, err := strconv.ParseUint(n, 10, 32)
	if !ok || err != nil || len(nonce) != 32 {
		return 0
	}
	return uint32(v)
}

func serveControl(conn net.Conn, id string, handler ControlHandler) {
	defer conn.Close()
	conn.SetDeadline(time.Now().Add(95 * time.Second))
	var req ControlRequest
	if json.NewDecoder(io.LimitReader(conn, 256<<10)).Decode(&req) != nil {
		return
	}
	list := req.Tool == "mitshell_list_windows"
	if !list && req.WindowID != id {
		json.NewEncoder(conn).Encode(Failure("WINDOW_CLOSED"))
		return
	}
	// 在调用方断开时撤销尚未批准的请求。
	duration := 90 * time.Second
	if list {
		duration = 3 * time.Second
	}
	ctx, cancel := context.WithTimeout(context.Background(), duration)
	defer cancel()
	go func() { var b [1]byte; conn.Read(b[:]); cancel() }()
	req.WindowID = id
	reply := handler(ctx, req)
	if reply == nil {
		reply = Failure("WINDOW_UNAVAILABLE")
	}
	reply["windowId"] = id
	json.NewEncoder(conn).Encode(reply)
}
