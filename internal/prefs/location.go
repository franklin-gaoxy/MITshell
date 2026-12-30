package prefs

import (
	"encoding/json"
	"errors"
	"io"
	"io/fs"
	"os"
	"path/filepath"
	"strings"
)

// Location 只把目录指针和锁留在固定位置，当前进程始终使用启动时的目录。
type Location struct {
	Root    string `json:"root"`
	Pending string `json:"pending"`
	Reuse   bool   `json:"reuse,omitempty"`
	Notice  string `json:"-"`
	base    string
	lease   *os.File
}

// OpenLocation 使 GUI 和 MCP 在所有旧进程退出后才切换位置。
func OpenLocation(base string) (*Location, error) {
	if err := os.MkdirAll(base, 0700); err != nil {
		return nil, err
	}
	l := &Location{Root: base, base: base}
	leasePath := filepath.Join(base, "location.lock")
	f, err := os.OpenFile(leasePath, os.O_CREATE|os.O_RDWR, 0600)
	if err != nil {
		return nil, err
	}
	if lockFile(f) == nil {
		if err = l.read(); err == nil && l.Pending != "" {
			err = l.apply()
		}
		f.Close()
		if err != nil {
			return nil, err
		}
		f, err = os.OpenFile(leasePath, os.O_RDWR, 0600)
		if err != nil {
			return nil, err
		}
	}
	if err = shareFile(f); err == nil {
		err = l.read()
	}
	if err != nil {
		f.Close()
		return nil, err
	}
	l.lease = f
	return l, nil
}

// Close 释放生命周期共享锁。
func (l *Location) Close() { l.lease.Close() }

// read 指向的目录不可用时停止，避免回退到过期配置。
func (l *Location) read() error {
	data, err := os.ReadFile(filepath.Join(l.base, "location.json"))
	if os.IsNotExist(err) {
		return nil
	}
	if err != nil {
		return err
	}
	l.Reuse = false
	if json.Unmarshal(data, l) != nil || !filepath.IsAbs(l.Root) {
		return errors.New("数据目录指针损坏")
	}
	if info, err := os.Stat(l.Root); err != nil || !info.IsDir() {
		return errors.New("MITshell 数据目录不可用，请检查磁盘或 location.json")
	}
	return nil
}

// write 保存下次启动使用的位置，调用者保留旧目录。
func (l *Location) write(root, pending string, reuse bool) error {
	data, err := json.MarshalIndent(Location{Root: root, Pending: pending, Reuse: reuse}, "", "  ")
	if err != nil {
		return err
	}
	return writeAtomic(filepath.Join(l.base, "location.json"), data)
}

// checkTarget 区分复制和打开已有数据，禁止把源目录复制到自身。
func checkTarget(source, dest string, reuse bool) error {
	if !filepath.IsAbs(dest) || strings.HasPrefix(dest, `\\`) {
		return errors.New("请选择本机的绝对路径")
	}
	src, err := filepath.EvalSymlinks(source)
	if err != nil {
		return err
	}
	dst, err := filepath.EvalSymlinks(dest)
	if err != nil {
		return err
	}
	rel, err := filepath.Rel(src, dst)
	if err == nil && filepath.IsLocal(rel) {
		return errors.New("目标目录不能位于原数据目录内")
	}
	if reuse {
		// 复用已有目录时只读核对，禁止隐式初始化或合并。
		r := NewDirectoryStore(filepath.Join(dst, "settings.json")).Load()
		if r.Global == nil || r.ReadOnly || r.Notice != "" {
			return errors.New("请选择含有效 MITshell 设置和会话的目录")
		}
		return nil
	}
	items, err := os.ReadDir(dst)
	if err != nil {
		return err
	}
	if len(items) != 0 {
		return errors.New("请选择空目录，已有文件不会被覆盖")
	}
	return nil
}

// Schedule 在提交偏好前检查目标，提交成功后才登记迁移。
func (l *Location) Schedule(dest string, reuse bool, save func() error) error {
	if dest != "" {
		if err := checkTarget(l.Root, dest, reuse); err != nil {
			return err
		}
	}
	if err := save(); err != nil {
		return err
	}
	if err := l.write(l.Root, dest, reuse); err != nil {
		return errors.New("其他设置已保存，数据目录登记失败：" + err.Error())
	}
	return nil
}

// apply 仅在独占锁内复制持久化数据，失败时继续使用原目录并报告。
func (l *Location) apply() error {
	dest := l.Pending
	err := checkTarget(l.Root, dest, l.Reuse)
	if err == nil && !l.Reuse {
		err = copyData(l.Root, dest)
	}
	if err != nil {
		l.Notice = "数据目录切换失败，仍在使用原目录。" + err.Error()
		return l.write(l.Root, "", false)
	}
	return l.write(dest, "", false)
}

// copyData 排除运行期状态和锁，不跟随外部链接，不覆盖目标文件。
func copyData(src, dst string) error {
	// 只复制应用负责管理的文件，保留目录层级。
	return filepath.WalkDir(src, func(path string, d fs.DirEntry, err error) error {
		if err != nil || path == src {
			return err
		}
		rel, err := filepath.Rel(src, path)
		if err != nil {
			return err
		}
		top, _, _ := strings.Cut(rel, string(filepath.Separator))
		switch top {
		case "ai-audit.jsonl", "ai-audit.jsonl.1", "Sessions", "Sessions.bak", "Keys", "hostkeys", "logs", "credentials.json", "settings.json", "settings.json.bak", "settings.json.v1.bak", "settings.json.before-sessions.bak", "settings.json.corrupt":
		default:
			if d.IsDir() {
				return fs.SkipDir
			}
			return nil
		}
		info, err := os.Lstat(path)
		if err != nil {
			return err
		}
		target := filepath.Join(dst, rel)
		if info.IsDir() {
			return os.Mkdir(target, 0700)
		}
		if !info.Mode().IsRegular() {
			return errors.New("数据目录含链接或特殊文件，已停止迁移")
		}
		in, err := os.Open(path)
		if err != nil {
			return err
		}
		defer in.Close()
		out, err := os.OpenFile(target, os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0600)
		if err != nil {
			return err
		}
		if _, err = io.Copy(out, in); err == nil {
			err = out.Sync()
		}
		if closeErr := out.Close(); err == nil {
			err = closeErr
		}
		return err
	})
}
