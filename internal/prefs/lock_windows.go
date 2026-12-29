package prefs

import (
	"golang.org/x/sys/windows"
	"os"
)

// The OS releases the lock on close, including after a process crash.
func lockFile(f *os.File) error {
	return windows.LockFileEx(windows.Handle(f.Fd()), windows.LOCKFILE_EXCLUSIVE_LOCK|windows.LOCKFILE_FAIL_IMMEDIATELY, 0, 1, 0, &windows.Overlapped{})
}

// shareFile 在窗口或 MCP 运行期间禁止其他进程切换数据目录。
func shareFile(f *os.File) error {
	return windows.LockFileEx(windows.Handle(f.Fd()), 0, 0, 1, 0, &windows.Overlapped{})
}
