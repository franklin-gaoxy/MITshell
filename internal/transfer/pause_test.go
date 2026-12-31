package transfer

import (
	"context"
	"testing"
	"time"
)

func TestPausedOperation(t *testing.T) {
	for _, stop := range []bool{false, true} {
		var g Gate
		ctx, cancel := context.WithCancel(g.Attach(context.Background()))
		g.Pause(true)
		done := make(chan error, 1)
		go func() { done <- checkpoint(ctx) }()
		select {
		case <-done:
			cancel()
			t.Fatal("paused job advanced")
		case <-time.After(15 * time.Millisecond):
		}
		if stop {
			cancel()
		} else {
			g.Pause(false)
		}
		select {
		case err := <-done:
			if err != ctx.Err() {
				cancel()
				t.Fatal(err)
			}
		case <-time.After(time.Second):
			cancel()
			t.Fatal("job did not wake")
		}
		cancel()
	}
}

func TestLocalAddress(t *testing.T) {
	var view LocalView
	dir := t.TempDir()
	got, err := view.Browse(context.Background(), "id", "", "path", dir, "")
	if err != nil || got.Path != dir || got.Token == "" {
		t.Fatal(got, err)
	}
	if _, err = view.Browse(context.Background(), "id", got.Token, "path", "../other", ""); err == nil {
		t.Fatal("relative path accepted")
	}
}
