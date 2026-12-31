package transfer

import (
	"context"
	"errors"
	"fmt"
	"os"
	"path"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/pkg/sftp"
)

// validRemoteName 限定为单个远端路径分量，拒绝目录穿越和不可往返的名称。
func validRemoteName(name string) bool {
	return name != "" && name != "." && name != ".." && utf8.ValidString(name) && !strings.ContainsAny(name, "/\x00")
}

// unusedRemote 在操作前报告重名，最终写入仍由服务器独占创建或普通 Rename。
func unusedRemote(c *sftp.Client, dest string) error {
	_, err := c.Lstat(dest)
	if err == nil {
		return errors.New("远端已存在同名文件或文件夹，未覆盖")
	}
	if os.IsNotExist(err) {
		return nil
	}
	return err
}

// ChangeRemote 只支持建目录、同目录改名和同连接移动，不调用 shell，不允许覆盖或移动根目录。
func (m *Manager) ChangeRemote(ctx context.Context, id, action, dir, name, value string) error {
	if !path.IsAbs(dir) || path.Clean(dir) != dir || strings.ContainsRune(dir, 0) {
		return errors.New("请先打开有效的远端目录")
	}
	if action != "mkdir" && !validRemoteName(name) {
		return errors.New("请先选择文件或文件夹")
	}
	switch action {
	case "mkdir", "rename":
		if !validRemoteName(value) || strings.TrimSpace(value) == "" {
			return errors.New("请输入有效的新名称，不可包含 /")
		}
	case "move":
		if !path.IsAbs(value) || strings.ContainsRune(value, 0) {
			return errors.New("请选择目标目录")
		}
	default:
		return errors.New("不支持该文件操作")
	}
	ctx, stop := context.WithTimeout(ctx, 30*time.Second)
	defer stop()
	// 单项和批量操作共用服务器端路径校验。
	return m.withFiles(ctx, id, func(c *sftp.Client) error {
		return changeOne(ctx, c, action, dir, name, value)
	})
}

// changeOne 使用服务器规范路径检查实际目标，避免将文件夹移入自身或其子目录。
func changeOne(ctx context.Context, c *sftp.Client, action, dir, name, value string) error {
	if action == "mkdir" {
		dest := path.Join(dir, value)
		if err := unusedRemote(c, dest); err != nil {
			return err
		}
		return c.Mkdir(dest)
	}
	src := path.Join(dir, name)
	item, err := c.Lstat(src)
	if err != nil {
		return err
	}
	if !item.IsDir() && !item.Mode().IsRegular() {
		return errors.New("仅支持文件和文件夹")
	}
	dest := path.Join(dir, value)
	if action == "move" {
		parent, err := c.RealPath(value)
		if err != nil {
			return fmt.Errorf("目标目录不可用：%w", err)
		}
		info, err := c.Stat(parent)
		if err != nil || !info.IsDir() || !path.IsAbs(parent) {
			return errors.New("请选择已存在的目标目录")
		}
		if item.IsDir() && (parent == src || strings.HasPrefix(parent, src+"/")) {
			return errors.New("文件夹不能移动到自身或其子目录")
		}
		dest = path.Join(parent, name)
	}
	if src == dest {
		return errors.New("目标与原路径相同")
	}
	if err := unusedRemote(c, dest); err != nil {
		return err
	}
	if ctx.Err() != nil {
		return ctx.Err()
	}
	if err := c.Rename(src, dest); err != nil {
		return fmt.Errorf("操作失败，请检查目录权限及是否跨文件系统：%w", err)
	}
	return nil
}
