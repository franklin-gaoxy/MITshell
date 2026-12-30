//go:build desktop

package main

import (
	"context"
	"errors"
	"mitshell/internal/session"
	"path"
	"path/filepath"
	"strings"
	"sync"

	"github.com/wailsapp/wails/v2/pkg/runtime"
)

// transferSlot 每个窗口一次只允许一个文件操作，取消请求还必须匹配原会话。
type transferSlot struct {
	mu     sync.Mutex
	id     string
	cancel context.CancelFunc
}

// beginFiles 先占用本窗口的传输槽，再打开原生对话框或访问远端。
func (b *Bridge) beginFiles(id string) (context.Context, func(), error) {
	f := &b.files
	f.mu.Lock()
	defer f.mu.Unlock()
	if f.cancel != nil {
		return nil, nil, errors.New("另一个文件操作仍在进行")
	}
	ctx, cancel := context.WithCancel(b.ctx)
	f.id, f.cancel = id, cancel
	// 释放操作槽并清理上下文。
	return ctx, func() {
		f.mu.Lock()
		defer f.mu.Unlock()
		cancel()
		f.id, f.cancel = "", nil
	}, nil
}

// CancelTransfer 只中断指定会话的文件操作，不触碰终端流。
func (b *Bridge) CancelTransfer(id string) {
	f := &b.files
	f.mu.Lock()
	defer f.mu.Unlock()
	if f.cancel != nil && f.id == id {
		f.cancel()
	}
}

// ListRemote 列出指定会话上的远端目录。
func (b *Bridge) ListRemote(id, dir string) (session.RemoteList, error) {
	ctx, release, err := b.beginFiles(id)
	if err != nil {
		return session.RemoteList{}, err
	}
	defer release()
	return b.transport.ListRemote(ctx, id, dir)
}

// localSuggestion 拒绝远端给出的 Windows 设备名、驱动器、路径分隔符和控制字符。
func localSuggestion(remote string) string {
	name := path.Base(remote)
	if !filepath.IsLocal(name) || strings.ContainsAny(name, "\\/:*?\"<>|") || strings.TrimRight(name, " .") != name {
		return "download"
	}
	for _, r := range name {
		if r < 32 {
			return "download"
		}
	}
	return name
}

// TransferFolder 本机目录由原生选择器确定，下载时选择的是目标父目录。
func (b *Bridge) TransferFolder(id, remote string, upload bool) (session.FolderResult, error) {
	ctx, release, err := b.beginFiles(id)
	if err != nil {
		return session.FolderResult{}, err
	}
	defer release()
	title := "选择下载到的本地目录"
	if upload {
		title = "选择要上传的文件夹"
	}
	local, err := runtime.OpenDirectoryDialog(b.ctx, runtime.OpenDialogOptions{Title: title, CanCreateDirectories: !upload})
	if err != nil || local == "" {
		return session.FolderResult{}, err
	}
	// 复用文件传输进度事件，按目录总大小报告。
	return b.transport.TransferFolder(ctx, id, remote, local, upload, func(done, total int64) {
		runtime.EventsEmit(b.ctx, "sftp-progress", id, done, total)
	})
}

// BatchRemote 批量下载仅选择一次父目录，取消原生选择器时不写入任何文件。
func (b *Bridge) BatchRemote(id string, request session.FileBatch) (session.BatchResult, error) {
	var result session.BatchResult
	if err := request.Validate(); err != nil {
		return result, err
	}
	ctx, release, err := b.beginFiles(id)
	if err != nil {
		return result, err
	}
	defer release()
	var local string
	if request.Action == "download" {
		local, err = runtime.OpenDirectoryDialog(b.ctx, runtime.OpenDialogOptions{Title: "选择批量下载到的本地目录", CanCreateDirectories: true})
		if err != nil || local == "" {
			result.Canceled = true
			return result, err
		}
	}
	// 仅回传当前项字节数。
	return b.transport.BatchRemote(ctx, id, request, local, func(done, total int64) {
		runtime.EventsEmit(b.ctx, "sftp-progress", id, done, total)
	})
}

// ChangeRemote 仅在已打开的会话内操作远端对象，不接收本机路径。
func (b *Bridge) ChangeRemote(id, action, dir, name, value string) error {
	ctx, release, err := b.beginFiles(id)
	if err != nil {
		return err
	}
	defer release()
	return b.transport.ChangeRemote(ctx, id, action, dir, name, value)
}

// TransferFile 只接受远端路径。本机来源和保存位置都必须由用户亲自在原生窗口中选择。
func (b *Bridge) TransferFile(id, remote string, upload bool) (string, error) {
	ctx, release, err := b.beginFiles(id)
	if err != nil {
		return "", err
	}
	defer release()
	var local string
	if upload {
		local, err = runtime.OpenFileDialog(b.ctx, runtime.OpenDialogOptions{Title: "上传到 " + remote})
	} else {
		local, err = runtime.SaveFileDialog(b.ctx, runtime.SaveDialogOptions{Title: "下载文件（请选择新文件名）", DefaultFilename: localSuggestion(remote)})
	}
	if err != nil || local == "" {
		return "", err
	}
	// 进度只广播给当前桌面窗口，不传递本机路径。
	progress := func(done, total int64) {
		runtime.EventsEmit(b.ctx, "sftp-progress", id, done, total)
	}
	if upload {
		err = b.transport.UploadFile(ctx, id, remote, local, progress)
	} else {
		err = b.transport.DownloadFile(ctx, id, remote, local, progress)
	}
	if err != nil {
		return "", err
	}
	return filepath.Base(local), nil
}
