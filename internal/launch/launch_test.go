package launch

import (
	"path/filepath"
	"testing"
)

func TestNewWindowRejectsUnusableExecutable(t *testing.T) {
	if err := NewWindow(""); err == nil {
		t.Fatal("空路径应被拒绝")
	}
	missing := filepath.Join(t.TempDir(), "missing.exe")
	if err := NewWindow(missing); err == nil {
		t.Fatal("不存在的程序应被拒绝")
	}
}
