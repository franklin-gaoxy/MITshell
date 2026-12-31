package transfer

import (
	"context"
	"crypto/rand"
	"errors"
	"fmt"
	"io"
	"os"
	"path"
	"path/filepath"
	"sort"
	"time"
	"unicode/utf8"

	"github.com/pkg/sftp"
	"golang.org/x/crypto/ssh"
)

// Manager 按原会话 ID 获取已通过主机核验的 SSH 连接。
type Manager struct{ Lookup func(string) *ssh.Client }

var disconnected = errors.New("SSH 会话已断开")

// RemoteEntry 只传回目录元数据。特殊设备和符号链接不作为普通文件下载。
type RemoteEntry struct {
	Name      string `json:"name"`
	Directory bool   `json:"directory"`
	Regular   bool   `json:"regular"`
	Size      int64  `json:"size"`
	Modified  int64  `json:"modified"`
}

// RemoteList 使用服务端规范化的绝对路径，不依赖终端提示符或当前工作目录。
type RemoteList struct {
	Path    string        `json:"path"`
	Entries []RemoteEntry `json:"entries"`
}

// openFiles 在已验证连接上新开子通道。独立的超时和取消不关闭交互终端。
func openFiles(ctx context.Context, conn *ssh.Client) (*sftp.Client, error) {
	type result struct {
		client *sftp.Client
		err    error
	}
	ready := make(chan result)
	timer, stop := context.WithTimeout(ctx, 20*time.Second)
	defer stop()
	// SSH 建立通道时没有 context 参数，调用方超时后由此协程收回迟到的通道。
	go func() {
		channel, requests, err := conn.OpenChannel("session", nil)
		var client *sftp.Client
		if err == nil {
			go ssh.DiscardRequests(requests)
			go io.Copy(io.Discard, channel.Stderr())
			// 握手停滞时仅关闭 SFTP 所属通道。
			detach := context.AfterFunc(timer, func() { channel.Close() })
			var ok bool
			ok, err = channel.SendRequest("subsystem", true, ssh.Marshal(struct{ Name string }{"sftp"}))
			if err == nil && !ok {
				err = errors.New("服务器未启用 SFTP 子系统")
			}
			if err == nil {
				client, err = sftp.NewClientPipe(channel, channel)
			}
			detach()
			if err != nil {
				channel.Close()
			}
		}
		select {
		case ready <- result{client, err}:
		case <-timer.Done():
			if channel != nil {
				channel.Close()
			}
		}
	}()
	select {
	case res := <-ready:
		if res.err != nil {
			return nil, fmt.Errorf("无法打开 SFTP 通道，请检查服务器配置或权限：%w", res.err)
		}
		return res.client, nil
	case <-timer.Done():
		return nil, timer.Err()
	}
}

// withFiles 锁定原连接。传输期间不占用会话表锁，不向 PTY 写入命令或文件内容。
func (m *Manager) withFiles(ctx context.Context, id string, work func(*sftp.Client) error) error {
	client := m.Lookup(id)
	if client == nil {
		return disconnected
	}
	if checkpoint(ctx) != nil {
		return ctx.Err()
	}
	c, err := openFiles(ctx, client)
	if err != nil {
		return err
	}
	// 取消时中断阻塞中的 SFTP 读写。
	detach := context.AfterFunc(ctx, func() { c.Close() })
	// 正常完成时收回通道，取消回调已接手时无需重复关闭。
	defer func() {
		if detach() {
			c.Close()
		}
	}()
	if checkpoint(ctx) != nil {
		return ctx.Err()
	}
	err = work(c)
	if err != nil && ctx.Err() != nil {
		return ctx.Err()
	}
	return err
}

// ListRemote 空路径定位登录目录。拒绝不能无损传给前端的文件名。
func (m *Manager) ListRemote(ctx context.Context, id, dir string) (RemoteList, error) {
	var out RemoteList
	if dir == "" {
		dir = "."
	}
	ctx, stop := context.WithTimeout(ctx, 30*time.Second)
	defer stop()
	// 一次浏览操作只用一个子通道。
	err := m.withFiles(ctx, id, func(c *sftp.Client) error {
		abs, err := c.RealPath(dir)
		if err != nil {
			return err
		}
		if !path.IsAbs(abs) || !utf8.ValidString(abs) {
			return errors.New("无法识别远端目录路径")
		}
		files, err := c.ReadDirContext(ctx, abs)
		if err != nil {
			return err
		}
		out = RemoteList{Path: abs, Entries: make([]RemoteEntry, 0, len(files))}
		for _, f := range files {
			name := f.Name()
			if !validRemoteName(name) {
				continue
			}
			out.Entries = append(out.Entries, RemoteEntry{name, f.IsDir(), f.Mode().IsRegular(), f.Size(), f.ModTime().UnixMilli()})
		}
		// 目录在前，同类按名称稳定排列。
		sort.Slice(out.Entries, func(i, j int) bool {
			a, b := out.Entries[i], out.Entries[j]
			if a.Directory != b.Directory {
				return a.Directory
			}
			return a.Name < b.Name
		})
		return nil
	})
	return out, err
}

// Progress 只报告字节数，不向界面发送文件内容。
type Progress func(done, total int64)

const transferBlock = 128 * 1024

// copyFile 使用任务级缓冲区分块，核对源长度与最终关闭结果，拒绝把截断算成成功。
func copyFile(ctx context.Context, dst io.WriteCloser, src io.Reader, size int64, progress Progress, buf []byte) error {
	var done int64
	var last time.Time
	var err error
	for done < size {
		if checkpoint(ctx) != nil {
			err = ctx.Err()
			break
		}
		var n int
		n, err = io.ReadFull(src, buf[:min(int64(len(buf)), size-done)])
		if err != nil {
			break
		}
		if checkpoint(ctx) != nil {
			err = ctx.Err()
			break
		}
		var written int
		written, err = dst.Write(buf[:n])
		if err != nil {
			break
		}
		if written != n {
			err = io.ErrShortWrite
			break
		}
		done += int64(n)
		if progress != nil && (done == size || time.Since(last) >= 150*time.Millisecond) {
			progress(done, size)
			last = time.Now()
		}
	}
	if closeErr := dst.Close(); err == nil {
		err = closeErr
	}
	return err
}

// UploadFile 只允许在用户浏览的目录内独占创建同名新文件，已存在的目标保持原样。
func (m *Manager) UploadFile(ctx context.Context, id, dir, local string, progress Progress) error {
	if !path.IsAbs(dir) {
		return errors.New("请选择远端目录")
	}
	src, err := os.Open(local)
	if err != nil {
		return err
	}
	defer src.Close()
	info, err := src.Stat()
	if err != nil {
		return err
	}
	if !info.Mode().IsRegular() {
		return errors.New("只能上传普通文件")
	}
	dest := path.Join(dir, filepath.Base(local))
	// 远端文件名来自本机文件选择器。
	return m.withFiles(ctx, id, func(c *sftp.Client) error {
		if err := unusedRemote(c, dest); err != nil {
			return err
		}
		part := path.Join(dir, ".mitshell-"+rand.Text()+".part")
		dst, err := c.OpenFile(part, os.O_WRONLY|os.O_CREATE|os.O_EXCL)
		if err != nil {
			return fmt.Errorf("无法新建远端文件，请检查重名或目录权限：%w", err)
		}
		if err := copyFile(ctx, dst, src, info.Size(), progress, make([]byte, transferBlock)); err != nil {
			return err
		}
		if checkpoint(ctx) != nil {
			return ctx.Err()
		}
		// 普通 SFTP v3 Rename 拒绝覆盖，不能使用会覆盖目标的 PosixRename。
		return c.Rename(part, dest)
	})
}

// DownloadFile 使用宿主验证的本机目标，拒绝已有同名文件。
func (m *Manager) DownloadFile(ctx context.Context, id, remote, local string, progress Progress) error {
	if !path.IsAbs(remote) {
		return errors.New("请选择远端文件")
	}
	// 单文件与同一通道内的批量下载共用校验和写入。
	return m.withFiles(ctx, id, func(c *sftp.Client) error {
		return downloadOne(ctx, c, remote, local, progress)
	})
}

// 打开前与打开后分别核对对象类型，拒绝链接、管道与设备。
func downloadOne(ctx context.Context, c *sftp.Client, remote, local string, progress Progress) error {
	entry, err := c.Lstat(remote)
	if err != nil {
		return err
	}
	if !entry.Mode().IsRegular() {
		return errors.New("只能下载普通文件")
	}
	src, err := c.Open(remote)
	if err != nil {
		return err
	}
	defer src.Close()
	info, err := src.Stat()
	if err != nil {
		return err
	}
	if !info.Mode().IsRegular() || info.Size() < 0 {
		return errors.New("无效的远端文件")
	}
	if checkpoint(ctx) != nil {
		return ctx.Err()
	}
	if _, err := os.Lstat(local); err == nil {
		return errors.New("本地已存在同名文件，请选择新文件名")
	} else if !os.IsNotExist(err) {
		return err
	}
	dst, err := os.CreateTemp(filepath.Dir(local), ".mitshell-*.part")
	if err != nil {
		return fmt.Errorf("无法新建本地文件，请检查重名或目录权限：%w", err)
	}
	if err := copyFile(ctx, dst, src, info.Size(), progress, make([]byte, transferBlock)); err != nil {
		return err
	}
	if checkpoint(ctx) != nil {
		return ctx.Err()
	}
	return publishDownload(dst.Name(), local)
}
