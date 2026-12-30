//go:build desktop

package main

import (
	"context"
	"encoding/json"
	"errors"
	"sync"
	"time"

	"github.com/wailsapp/wails/v2/pkg/runtime"
	"mitshell/internal/compose"
	"mitshell/internal/session"
)

type desktopControl struct{ pending sync.Map }

// 受信任的本机请求交给拥有终端的 WebView。请求号一次有效，迟到回复丢弃。
func (b *Bridge) controlRequest(ctx context.Context, req compose.ControlRequest) compose.Reply {
	id := compose.WindowID()
	reply := make(chan compose.Reply, 1)
	b.control.pending.Store(id, reply)
	defer b.control.pending.Delete(id)
	raw, err := json.Marshal(req)
	if err != nil {
		return compose.Failure("INVALID_INPUT")
	}
	runtime.EventsEmit(b.ctx, "ai-request", id, string(raw))
	select {
	case r := <-reply:
		return r
	case <-ctx.Done():
		runtime.EventsEmit(b.ctx, "ai-expired", id)
		return compose.Failure("OUTCOME_UNKNOWN")
	}
}

func (b *Bridge) AIReply(id string, response map[string]any) {
	if v, ok := b.control.pending.LoadAndDelete(id); ok {
		v.(chan compose.Reply) <- response
	}
}

// 其他窗口的撰写请求也属于人工输入。先让拥有标签的窗口暂停 AI，不能绕过它直接写 SSH。
type peerInput struct{ bridge *Bridge }

func (p peerInput) Send(in session.Input) (session.Receipt, error) {
	ctx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
	defer cancel()
	r := p.bridge.controlRequest(ctx, compose.ControlRequest{
		Tool: "peer_input", Args: map[string]any{"terminalId": in.SessionID},
	})
	if r["ok"] != true {
		return session.Receipt{}, errors.New("目标窗口未确认接管，本次输入未发送")
	}
	return p.bridge.transport.Send(in)
}
