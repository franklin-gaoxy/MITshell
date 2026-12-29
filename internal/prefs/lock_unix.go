//go:build !windows

package prefs

import (
	"golang.org/x/sys/unix"
	"os"
)

func lockFile(f *os.File) error {
	return unix.Flock(int(f.Fd()), unix.LOCK_EX|unix.LOCK_NB)
}

// shareFile 与 Windows 保持相同的生命周期。
func shareFile(f *os.File) error {
	return unix.Flock(int(f.Fd()), unix.LOCK_SH)
}
