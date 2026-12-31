package transfer

import (
	"bytes"
	"context"
	"crypto/rand"
	"crypto/sha256"
	"errors"
	"fmt"
	"io"
	"os"
	"path"
	"path/filepath"
	"time"

	"github.com/pkg/sftp"
)

// 编辑器只处理有限大小的普通文件。普通 SFTP 上传下载不受这个限制。
const maxEditBytes = 32 << 20

var ErrEditConflict = errors.New("远程文件内容或属性已改变，已停止回传，请重新下载并比较修改")

type revision struct {
	hash     [32]byte
	modified int64
	mode     os.FileMode
	uid, gid uint32
}

// Edit 固定打开时的连接和文件，不能在重连或切换标签时重新定位。
type Edit struct {
	Local  string
	Remote string
	id     string
	base   revision
	owner  *Manager
}

// readEdit 用同一个文件句柄取得正文和版本，符号链接和特殊文件不参与编辑。
func readEdit(c *sftp.Client, name string) ([]byte, revision, error) {
	var rev revision
	info, err := c.Lstat(name)
	if err != nil {
		return nil, rev, err
	}
	if !info.Mode().IsRegular() || info.Size() > maxEditBytes || info.Mode()&(os.ModeSetuid|os.ModeSetgid|os.ModeSticky) != 0 {
		return nil, rev, errors.New("仅支持不超过 32 MiB 且无特殊权限的普通文件")
	}
	f, err := c.Open(name)
	if err != nil {
		return nil, rev, err
	}
	defer f.Close()
	data, err := io.ReadAll(io.LimitReader(f, maxEditBytes+1))
	if err != nil {
		return nil, rev, err
	}
	after, err := f.Stat()
	if err != nil {
		return nil, rev, err
	}
	if int64(len(data)) != info.Size() || after.Size() != info.Size() || after.Mode() != info.Mode() || !after.ModTime().Equal(info.ModTime()) {
		return nil, rev, ErrEditConflict
	}
	rev = revision{hash: sha256.Sum256(data), mode: info.Mode(), modified: info.ModTime().Unix()}
	if stat, ok := info.Sys().(*sftp.FileStat); ok {
		rev.uid, rev.gid = stat.UID, stat.GID
	}
	return data, rev, nil
}

// OpenEdit 每个工作副本使用独立子目录，保留原扩展名供外部编辑器识别。
func (m *Manager) OpenEdit(ctx context.Context, id, remote, root string) (*Edit, error) {
	if !path.IsAbs(remote) || path.Clean(remote) != remote || !localComponent(path.Base(remote)) || !filepath.IsAbs(root) {
		return nil, errors.New("无效的编辑路径")
	}
	e := &Edit{id: id, Remote: remote, owner: m}
	var data []byte
	// 使用同一次 SFTP 读取同时建立本地副本和冲突检测基线。
	err := m.withFiles(ctx, id, func(c *sftp.Client) error {
		var err error
		data, e.base, err = readEdit(c, remote)
		return err
	})
	if err != nil {
		return nil, err
	}
	dir := filepath.Join(root, "temp", "remote-edit")
	if err = os.MkdirAll(dir, 0700); err != nil {
		return nil, err
	}
	work, err := os.MkdirTemp(dir, "edit-")
	if err != nil {
		return nil, err
	}
	e.Local = filepath.Join(work, path.Base(remote))
	if err = os.WriteFile(e.Local, data, 0600); err != nil {
		return nil, err
	}
	return e, nil
}

// localContent 读取编辑器保存后的稳定快照，不跟随新创建的链接。
func (e *Edit) localContent() ([]byte, error) {
	info, err := os.Lstat(e.Local)
	if err != nil {
		return nil, err
	}
	if !info.Mode().IsRegular() || info.Size() > maxEditBytes {
		return nil, errors.New("本地副本已不是普通文件或超过 32 MiB")
	}
	f, err := os.Open(e.Local)
	if err != nil {
		return nil, err
	}
	defer f.Close()
	data, err := io.ReadAll(io.LimitReader(f, maxEditBytes+1))
	if err != nil {
		return nil, err
	}
	end, err := f.Stat()
	if err != nil {
		return nil, err
	}
	if !os.SameFile(info, end) || info.Size() != int64(len(data)) || !info.ModTime().Equal(end.ModTime()) {
		return nil, errors.New("本地文件仍在保存")
	}
	return data, nil
}

// commit 先独占写入同目录临时项。移开原件后复查实际版本，发布使用不覆盖的普通 Rename。
func (e *Edit) commit(ctx context.Context, data []byte) error {
	digest := sha256.Sum256(data)
	if digest == e.base.hash {
		return nil
	}
	// 只在原连接上执行。原件版本不一致时不对其写入。
	return e.owner.withFiles(ctx, e.id, func(c *sftp.Client) error {
		_, current, err := readEdit(c, e.Remote)
		if err != nil {
			return err
		}
		if current != e.base {
			return ErrEditConflict
		}
		tmp := path.Join(path.Dir(e.Remote), ".mitshell-"+rand.Text()+".part")
		old := tmp + ".original"
		f, err := c.OpenFile(tmp, os.O_CREATE|os.O_EXCL|os.O_WRONLY)
		if err != nil {
			return err
		}
		pending := true
		// 只回收本次创建且尚未发布的临时上传项。
		defer func() {
			if pending {
				_ = c.Remove(tmp)
			}
		}()
		if err = f.Chmod(0600); err == nil {
			_, err = io.Copy(f, bytes.NewReader(data))
		}
		if closeErr := f.Close(); err == nil {
			err = closeErr
		}
		if err != nil {
			return err
		}
		_, uploaded, err := readEdit(c, tmp)
		if err != nil {
			return err
		}
		if uploaded.hash != digest {
			return errors.New("上传完整性校验失败")
		}
		if uploaded.uid != current.uid || uploaded.gid != current.gid {
			if err = c.Chown(tmp, int(current.uid), int(current.gid)); err != nil {
				return fmt.Errorf("无法保留文件所有者，停止上传：%w", err)
			}
		}
		if err = c.Chmod(tmp, current.mode.Perm()); err != nil {
			return err
		}
		_, uploaded, err = readEdit(c, tmp)
		if err != nil {
			return err
		}
		if uploaded.mode != current.mode || uploaded.uid != current.uid || uploaded.gid != current.gid || uploaded.hash != digest {
			return errors.New("无法保留原权限或校验内容，停止上传")
		}
		// 发布前再次检查，避免把写临时项期间他人的变更移走。
		_, current, err = readEdit(c, e.Remote)
		if err != nil {
			return err
		}
		if current != e.base {
			return ErrEditConflict
		}
		if err = ctx.Err(); err != nil {
			return err
		}
		if err = c.Rename(e.Remote, old); err != nil {
			return fmt.Errorf("原件未确认移入 %s，请检查远程目录：%w", old, err)
		}
		// 目标被他人重新创建时，恢复也不允许覆盖它，提示人工核对保留的原件。
		restore := func(cause error) error {
			if undo := c.Rename(old, e.Remote); undo != nil {
				return fmt.Errorf("%w。无法恢复原件，请核对 %s 和 %s", cause, old, e.Remote)
			}
			return cause
		}
		_, moved, err := readEdit(c, old)
		if err != nil {
			return restore(err)
		}
		if moved != e.base {
			return restore(ErrEditConflict)
		}
		if err = c.Rename(tmp, e.Remote); err != nil {
			return restore(err)
		}
		pending = false
		e.base = uploaded
		// 保留仍被其他写入者修改的原件。
		_, last, err := readEdit(c, old)
		if err != nil || last != moved {
			return fmt.Errorf("原件可能仍有写入，请核对 %s", old)
		}
		if err = c.Remove(old); err != nil {
			return fmt.Errorf("已回传，原件仍在 %s", old)
		}
		return nil
	})
}

// Watch 观察路径而非编辑器进程，支持单实例编辑器与原子替换保存。两次采样一致后才询问或上传。
func (e *Edit) Watch(ctx context.Context, confirm func() bool, saved func()) error {
	ticker := time.NewTicker(650 * time.Millisecond)
	defer ticker.Stop()
	seen := e.base.hash
	var candidate [32]byte
	var prior os.FileInfo
	var misses int
	for {
		select {
		case <-ctx.Done():
			return nil
		case <-ticker.C:
		}
		if e.owner.Lookup(e.id) == nil {
			return disconnected
		}
		info, err := os.Lstat(e.Local)
		if err != nil {
			misses++
			if misses < 5 {
				continue
			}
			return err
		}
		if prior != nil && info.ModTime().Equal(prior.ModTime()) && info.Size() == prior.Size() && os.SameFile(info, prior) {
			continue
		}
		data, err := e.localContent()
		if err != nil {
			misses++
			if misses < 5 {
				continue
			}
			return err
		}
		misses = 0
		hash := sha256.Sum256(data)
		if hash != candidate {
			candidate = hash
			continue
		}
		prior = info
		if hash == seen {
			continue
		}
		seen = hash
		if hash == e.base.hash || !confirm() {
			continue
		}
		current, err := e.localContent()
		if err != nil || !bytes.Equal(current, data) {
			prior = nil
			seen = e.base.hash
			continue
		}
		if ctx.Err() != nil {
			return nil
		}
		// 用户停止监听时，让已经开始的发布完成，避免在两次改名之间切断通道。
		job, stop := context.WithTimeout(context.WithoutCancel(ctx), 2*time.Minute)
		err = e.commit(job, data)
		stop()
		if err != nil {
			return err
		}
		saved()
	}
}
