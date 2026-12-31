package transfer

import (
	"context"
	"errors"
	"os"
	"path/filepath"
	"testing"
	"time"
)

// TestEditConflict 验证连续回写、同长度并发修改与冲突后的本机副本。
func TestEditConflict(t *testing.T) {
	m := fileFixture(t, true)
	ctx := t.Context()
	dir := t.TempDir()
	src := filepath.Join(dir, "工作.txt")
	if err := os.WriteFile(src, []byte("first"), 0600); err != nil {
		t.Fatal(err)
	}
	if err := m.UploadFile(ctx, "original", "/", src, nil); err != nil {
		t.Fatal(err)
	}
	a, err := m.OpenEdit(ctx, "original", "/工作.txt", dir)
	if err != nil {
		t.Fatal(err)
	}
	if filepath.Dir(filepath.Dir(a.Local)) != filepath.Join(dir, "temp", "remote-edit") {
		t.Fatal(a.Local)
	}
	b, err := m.OpenEdit(ctx, "original", "/工作.txt", dir)
	if err != nil {
		t.Fatal(err)
	}
	if err = a.commit(ctx, []byte("other")); err != nil {
		t.Fatal(err)
	}
	if err = b.commit(ctx, []byte("older")); !errors.Is(err, ErrEditConflict) {
		t.Fatal("conflict", err)
	}
	if err = a.commit(ctx, []byte("final")); err != nil {
		t.Fatal(err)
	}
	check, err := m.OpenEdit(ctx, "original", "/工作.txt", dir)
	if err != nil {
		t.Fatal(err)
	}
	if body, err := check.localContent(); err != nil || string(body) != "final" {
		t.Fatal(string(body), err)
	}
	if body, err := b.localContent(); err != nil || string(body) != "first" {
		t.Fatal(err)
	}
	// 先拒绝一次，再允许下一次稳定保存。
	ctx, stop := context.WithTimeout(ctx, 6*time.Second)
	defer stop()
	attempts := 0
	saved := false
	if err = os.WriteFile(check.Local, []byte("no"), 0600); err != nil {
		t.Fatal(err)
	}
	err = check.Watch(ctx, func() bool {
		attempts++
		if attempts == 1 {
			if err := os.WriteFile(check.Local, []byte("yes"), 0600); err != nil {
				t.Fatal(err)
			}
			return false
		}
		return true
	}, func() { saved = true; stop() })
	if err != nil || !saved || attempts != 2 {
		t.Fatal("watch", err, saved, attempts)
	}
}
