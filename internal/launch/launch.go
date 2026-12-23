// Package launch starts another independent desktop window.
// Wails v2 hosts one window per process, so an independent window is a second
// instance of the same executable. Instances never share run-time state.
package launch

import (
	"errors"
	"os"
	"os/exec"
)

func NewWindow(executable string) error {
	if executable == "" {
		return errors.New("无法确定程序路径，不能新建窗口")
	}
	if _, err := os.Stat(executable); err != nil {
		return errors.New("找不到程序文件，不能新建窗口")
	}
	cmd := exec.Command(executable)
	cmd.Stdout, cmd.Stderr = nil, nil
	return cmd.Start()
}
