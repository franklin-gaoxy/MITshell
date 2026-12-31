package transfer

import (
	"context"
	"sync"
)

type gateKey struct{}

// Gate 在分块边界暂停，不关闭已打开的文件或从头传输。
type Gate struct {
	mu     sync.Mutex
	resume chan struct{}
}

// Attach 只对本次文件操作生效。
func (g *Gate) Attach(ctx context.Context) context.Context {
	return context.WithValue(ctx, gateKey{}, g)
}

// Pause 支持重复请求，多次恢复也只关闭一次信号。
func (g *Gate) Pause(hold bool) {
	g.mu.Lock()
	defer g.mu.Unlock()
	if hold && g.resume == nil {
		g.resume = make(chan struct{})
	}
	if !hold && g.resume != nil {
		close(g.resume)
		g.resume = nil
	}
}

// checkpoint 暂停时仍允许取消，未指定门闩的原有调用只检查上下文。
func checkpoint(ctx context.Context) error {
	g, _ := ctx.Value(gateKey{}).(*Gate)
	if g != nil {
		g.mu.Lock()
		wait := g.resume
		g.mu.Unlock()
		if wait != nil {
			select {
			case <-ctx.Done():
				return ctx.Err()
			case <-wait:
			}
		}
	}
	return ctx.Err()
}
