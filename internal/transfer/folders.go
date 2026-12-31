package transfer

import (
	"context"
	"crypto/rand"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"math"
	"os"
	"path"
	"path/filepath"
	"strings"
	"time"

	"github.com/pkg/sftp"
)

// FolderResult 只返回目录名称和跳过数量，不暴露用户选择的本地路径。
type FolderResult struct {
	Name    string `json:"name"`
	Skipped int    `json:"skipped"`
}

// localComponent 禁止将远端名字解释为盘符、设备名、数据流或本地子路径。
func localComponent(name string) bool {
	if !validRemoteName(name) || !filepath.IsLocal(name) || strings.ContainsAny(name, "\\:*?\"<>|") || strings.TrimRight(name, " .") != name {
		return false
	}
	for _, r := range name {
		if r < 32 {
			return false
		}
	}
	return true
}

type treeEntry struct {
	rel       string
	directory bool
	size      int64
}

// folderJob 在整个递归过程中复用同一个 SFTP 子通道和受限的本机目录句柄。
type folderJob struct {
	remote  *sftp.Client
	local   *os.Root
	upload  bool
	buf     []byte
	items   []treeEntry
	total   int64
	skipped int
}

// scan 先枚举相对路径，保存空目录并计算总字节数。链接、设备、套接字均不递归。
func (j *folderJob) scan(ctx context.Context, root, rel string) error {
	if checkpoint(ctx) != nil {
		return ctx.Err()
	}
	var files []fs.FileInfo
	if j.upload {
		entries, err := fs.ReadDir(j.local.FS(), path.Join(".", rel))
		if err != nil {
			return err
		}
		for _, e := range entries {
			info, err := e.Info()
			if err != nil {
				return err
			}
			files = append(files, info)
		}
	} else {
		current := path.Join(root, rel)
		info, err := j.remote.Lstat(current)
		if err != nil {
			return err
		}
		if !info.IsDir() {
			return errors.New("所选对象不是普通文件夹")
		}
		files, err = j.remote.ReadDirContext(ctx, current)
		if err != nil {
			return err
		}
	}
	for _, info := range files {
		if checkpoint(ctx) != nil {
			return ctx.Err()
		}
		if !info.IsDir() && !info.Mode().IsRegular() {
			j.skipped++
			continue
		}
		if !localComponent(info.Name()) {
			return fmt.Errorf("文件名不适用于 Windows：%q", info.Name())
		}
		child := path.Join(rel, info.Name())
		item := treeEntry{rel: child, directory: info.IsDir()}
		if !item.directory {
			item.size = info.Size()
			if item.size < 0 || item.size > math.MaxInt64-j.total {
				return errors.New("无效的文件大小")
			}
			j.total += item.size
		}
		j.items = append(j.items, item)
		if item.directory {
			if err := j.scan(ctx, root, child); err != nil {
				return err
			}
		}
	}
	return nil
}

// writeItem 目录按父子顺序独占创建，复制前复查源类型和长度，每次只打开一对文件。
func (j *folderJob) writeItem(ctx context.Context, root string, item treeEntry, progress Progress) error {
	local := filepath.FromSlash(item.rel)
	remote := path.Join(root, item.rel)
	if item.directory {
		if j.upload {
			return j.remote.Mkdir(remote)
		}
		return j.local.Mkdir(local, 0700)
	}
	var info fs.FileInfo
	var src io.ReadCloser
	var dst io.WriteCloser
	var err error
	if j.upload {
		info, err = j.local.Lstat(local)
	} else {
		info, err = j.remote.Lstat(remote)
	}
	if err != nil {
		return err
	}
	if !info.Mode().IsRegular() || info.Size() != item.size {
		return errors.New("传输期间源文件发生变化")
	}
	if j.upload {
		src, err = j.local.Open(local)
	} else {
		src, err = j.remote.Open(remote)
	}
	if err != nil {
		return err
	}
	defer src.Close()
	if j.upload {
		dst, err = j.remote.OpenFile(remote, os.O_CREATE|os.O_WRONLY|os.O_EXCL)
	} else {
		dst, err = j.local.OpenFile(local, os.O_CREATE|os.O_WRONLY|os.O_EXCL, 0600)
	}
	if err != nil {
		return err
	}
	return copyFile(ctx, dst, src, item.size, progress, j.buf)
}

// writeTree 按整个目录累计进度，小文件很多时限制事件频率。
func (j *folderJob) writeTree(ctx context.Context, root string, progress Progress) error {
	var done int64
	var last time.Time
	// 将当前文件字节数换算为整个任务的字节数。
	report := func(n, _ int64) {
		if progress != nil && (done+n == j.total || time.Since(last) >= 150*time.Millisecond) {
			progress(done+n, j.total)
			last = time.Now()
		}
	}
	for _, item := range j.items {
		if checkpoint(ctx) != nil {
			return ctx.Err()
		}
		if err := j.writeItem(ctx, root, item, report); err != nil {
			return fmt.Errorf("%s：%w", item.rel, err)
		}
		done += item.size
	}
	return ctx.Err()
}

// TransferFolder 上传时 local 是选择的源目录，下载时 local 是选择的父目录。完成后才发布正式名称。
func (m *Manager) TransferFolder(ctx context.Context, id, remote, local string, upload bool, progress Progress) (FolderResult, error) {
	var result FolderResult
	if !path.IsAbs(remote) || path.Clean(remote) != remote || !filepath.IsAbs(local) {
		return result, errors.New("目录路径无效")
	}
	name := path.Base(remote)
	if upload {
		name = filepath.Base(local)
	}
	if !localComponent(name) {
		return result, errors.New("请选择具有有效名称的文件夹，不能传输根目录")
	}
	// 文件夹与同通道批量下载共用临时目录和完整性检查。
	err := m.withFiles(ctx, id, func(c *sftp.Client) error {
		return transferTree(ctx, c, remote, local, name, upload, progress, &result)
	})
	return result, err
}

// transferTree 在独立临时目录里构造完整树，禁止写入已有同名目录。
func transferTree(ctx context.Context, c *sftp.Client, remote, local, name string, upload bool, progress Progress, result *FolderResult) error {
	job := folderJob{remote: c, upload: upload, buf: make([]byte, transferBlock)}
	if upload {
		dest := path.Join(remote, name)
		if err := unusedRemote(c, dest); err != nil {
			return err
		}
		info, err := os.Lstat(local)
		if err != nil {
			return err
		}
		if !info.IsDir() {
			return errors.New("请选择本地普通文件夹")
		}
		job.local, err = os.OpenRoot(local)
		if err != nil {
			return err
		}
		defer job.local.Close()
		if err = job.scan(ctx, "", ""); err != nil {
			return err
		}
		part := path.Join(remote, ".mitshell-"+rand.Text()+".part")
		if err = c.Mkdir(part); err != nil {
			return err
		}
		if err = job.writeTree(ctx, part, progress); err != nil {
			return err
		}
		if err = c.Rename(part, dest); err != nil {
			return err
		}
	} else {
		dest := filepath.Join(local, name)
		if _, err := os.Lstat(dest); err == nil {
			return errors.New("本地已存在同名文件或文件夹，未覆盖")
		} else if !os.IsNotExist(err) {
			return err
		}
		if err := job.scan(ctx, remote, ""); err != nil {
			return err
		}
		part, err := os.MkdirTemp(local, ".mitshell-*.part")
		if err != nil {
			return err
		}
		job.local, err = os.OpenRoot(part)
		if err != nil {
			return err
		}
		err = job.writeTree(ctx, remote, progress)
		closeErr := job.local.Close()
		if err != nil {
			return err
		}
		if closeErr != nil {
			return closeErr
		}
		if err = ctx.Err(); err != nil {
			return err
		}
		if err = publishDownload(part, dest); err != nil {
			return err
		}
	}
	*result = FolderResult{name, job.skipped}
	return nil
}
