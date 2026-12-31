//go:build desktop

package main

import (
	"context"
	"errors"
	"fmt"
	"os"
	"os/exec"
	"path"
	"path/filepath"
	"strings"
	"sync"
	"time"

	"github.com/wailsapp/wails/v2/pkg/runtime"
)

// editorWatch 固定编辑时的连接及远端路径，停止时不结束用户的编辑器。
type editorWatch struct {
	id     string
	cancel context.CancelFunc
	info   EditInfo
}
type EditInfo struct {
	Remote string `json:"remote"`
	Local  string `json:"local"`
	Auto   bool   `json:"auto"`
	Status string `json:"status"`
}
type editorSessions struct {
	sync.Mutex
	custom string
	active map[string]*editorWatch
	prompt sync.Mutex
}

// PickEditor 只允许用户从原生对话框指定可执行文件，前端不能传启动命令。
func (b *Bridge) PickEditor() (string, error) {
	exe, err := runtime.OpenFileDialog(b.ctx, runtime.OpenDialogOptions{Title: "选择本地编辑器", Filters: []runtime.FileFilter{{DisplayName: "应用程序 (*.exe)", Pattern: "*.exe"}}})
	if err != nil || exe == "" {
		return "", err
	}
	if !filepath.IsAbs(exe) || !strings.EqualFold(filepath.Ext(exe), ".exe") {
		return "", errors.New("请选择编辑器的 EXE 文件")
	}
	b.edits.Lock()
	b.edits.custom = exe
	b.edits.Unlock()
	return exe, nil
}

// editorPath 仅检查标准安装位置或本窗口已明确选择的路径，不搜索工作目录。
func (b *Bridge) editorPath(kind string) (string, error) {
	var rel string
	switch kind {
	case "code":
		rel = "Microsoft VS Code/Code.exe"
	case "notepad++":
		rel = "Notepad++/notepad++.exe"
	case "custom":
		b.edits.Lock()
		defer b.edits.Unlock()
		if b.edits.custom != "" {
			return b.edits.custom, nil
		}
		return "", errors.New("请先选择自定义编辑器")
	default:
		return "", errors.New("未知编辑器")
	}
	for _, dir := range []string{filepath.Join(os.Getenv("LOCALAPPDATA"), "Programs"), os.Getenv("ProgramFiles"), os.Getenv("ProgramFiles(x86)"), os.Getenv("ProgramW6432")} {
		if !filepath.IsAbs(dir) {
			continue
		}
		exe := filepath.Join(dir, rel)
		if f, err := os.Stat(exe); err == nil && f.Mode().IsRegular() {
			return exe, nil
		}
	}
	return "", errors.New("未找到编辑器，请改用自定义并选择安装目录中的 EXE")
}

// EditRemote 打开独立工作副本；监听跟随本窗口，即使关闭文件传输框也可继续。
func (b *Bridge) EditRemote(id, dir, name, kind string, auto bool) (EditInfo, error) {
	var empty EditInfo
	if name == "" || name == "." || name == ".." || path.Base(name) != name || !path.IsAbs(dir) {
		return empty, errors.New("请选择远程普通文件")
	}
	exe, err := b.editorPath(kind)
	if err != nil {
		return empty, err
	}
	ctx, release, err := b.beginFiles(id)
	if err != nil {
		return empty, err
	}
	defer release()
	remote := path.Join(dir, name)
	key := id + "\x00" + remote
	pool := &b.edits
	pool.Lock()
	if pool.active == nil {
		pool.active = make(map[string]*editorWatch)
	}
	existing := pool.active[key]
	pool.Unlock()
	if existing != nil {
		return empty, errors.New("此文件已打开，请在编辑任务中查看或停止同步")
	}
	edit, err := b.transport.Files().OpenEdit(ctx, id, remote, b.location.Root)
	if err != nil {
		return empty, err
	}
	cmd := exec.Command(exe, edit.Local)
	cmd.Dir = filepath.Dir(exe)
	if err = cmd.Start(); err != nil {
		return empty, err
	}
	_ = cmd.Process.Release()
	lifetime, cancel := context.WithCancel(b.ctx)
	info := EditInfo{Remote: remote, Local: edit.Local, Auto: auto, Status: "等待保存"}
	w := &editorWatch{id: id, info: info, cancel: cancel}
	pool.Lock()
	pool.active[key] = w
	pool.Unlock()
	// 每个工作副本仅允许一个串行回传流程，确认使用原窗口，不依赖当前标签。
	go func() {
		defer cancel()
		err := edit.Watch(lifetime, func() bool {
			if auto {
				return true
			}
			pool.prompt.Lock()
			defer pool.prompt.Unlock()
			if lifetime.Err() != nil {
				return false
			}
			answer, err := runtime.MessageDialog(b.ctx, runtime.MessageDialogOptions{Type: runtime.QuestionDialog, Title: "确认上传修改", Message: fmt.Sprintf("将本次保存上传到原会话 %s 的文件吗？\n%s\n\n选择否将保留本地修改。\n%s", id, remote, edit.Local), DefaultButton: "No"})
			if err != nil || answer != "Yes" {
				pool.Lock()
				w.info.Status = "仅保留本地"
				pool.Unlock()
				return false
			}
			return lifetime.Err() == nil
		}, func() {
			pool.Lock()
			w.info.Status = "已上传 " + time.Now().Format("15:04:05")
			pool.Unlock()
		})
		pool.Lock()
		delete(pool.active, key)
		pool.Unlock()
		if err != nil && b.ctx.Err() == nil {
			pool.prompt.Lock()
			defer pool.prompt.Unlock()
			_, _ = runtime.MessageDialog(b.ctx, runtime.MessageDialogOptions{Type: runtime.WarningDialog, Title: "远程文件同步已停止", Message: remote + "\n" + err.Error() + "\n\n本地工作副本位置：\n" + edit.Local})
		}
	}()
	return info, nil
}

// ListRemoteEdits 仅列当前连接在本窗口中打开的工作副本。
func (b *Bridge) ListRemoteEdits(id string) []EditInfo {
	b.edits.Lock()
	defer b.edits.Unlock()
	out := []EditInfo{}
	for _, w := range b.edits.active {
		if w.id == id {
			out = append(out, w.info)
		}
	}
	return out
}

// StopRemoteEdit 阻止后续回传，保留工作副本供用户另存。
func (b *Bridge) StopRemoteEdit(id, remote string) {
	b.edits.Lock()
	defer b.edits.Unlock()
	if w := b.edits.active[id+"\x00"+remote]; w != nil {
		w.cancel()
		w.info.Status = "正在停止"
	}
}
