package transfer

import (
	"context"
	"errors"
	"fmt"
	"path"
	"path/filepath"
	"strings"

	"github.com/pkg/sftp"
)

// BatchItem 只接受当前目录的直接子项，执行前重新核对类型。
type BatchItem struct {
	Name      string `json:"name"`
	Directory bool   `json:"directory"`
}

// FileBatch 不允许前端指定本地文件路径。Target 仅供远端移动使用。
type FileBatch struct {
	Dir       string      `json:"dir"`
	Action    string      `json:"action"`
	Target    string      `json:"target"`
	Items     []BatchItem `json:"items"`
	Confirmed bool        `json:"confirmed"`
}

// BatchResult 保留部分成功和取消结果，不对失败项自动重试。
type BatchResult struct {
	Done     int      `json:"done"`
	Skipped  int      `json:"skipped"`
	Errors   []string `json:"errors"`
	Canceled bool     `json:"canceled"`
}

// Validate 在任何文件操作开始前检查整个快照，禁止未确认删除、重复名称和路径穿越。
func (b FileBatch) Validate() error {
	if len(b.Items) == 0 || !path.IsAbs(b.Dir) || path.Clean(b.Dir) != b.Dir || strings.ContainsRune(b.Dir, 0) {
		return errors.New("请选择当前目录中的文件或文件夹")
	}
	switch b.Action {
	case "download":
	case "delete":
		if !b.Confirmed {
			return errors.New("删除操作尚未确认")
		}
	case "move":
		if !path.IsAbs(b.Target) || path.Clean(b.Target) != b.Target || strings.ContainsRune(b.Target, 0) {
			return errors.New("无效的移动目标")
		}
	default:
		return errors.New("无效的批量操作")
	}
	names := make(map[string]bool, len(b.Items))
	for _, item := range b.Items {
		if !validRemoteName(item.Name) || names[item.Name] {
			return errors.New("包含无效或重复的文件名")
		}
		names[item.Name] = true
	}
	return nil
}

// deleteItem 只递归已核对为目录的对象，子项中的符号链接只移除链接本身。
func deleteItem(ctx context.Context, c *sftp.Client, src string, directory bool) error {
	if checkpoint(ctx) != nil {
		return ctx.Err()
	}
	if !directory {
		return c.Remove(src)
	}
	canonical, err := c.RealPath(src)
	if err != nil {
		return err
	}
	if canonical != src || src == "/" {
		return errors.New("目录位置发生变化，已停止删除")
	}
	children, err := c.ReadDirContext(ctx, src)
	if err != nil {
		return err
	}
	for _, item := range children {
		if checkpoint(ctx) != nil {
			return ctx.Err()
		}
		if !validRemoteName(item.Name()) {
			return errors.New("远端返回了无效子项")
		}
		child := path.Join(src, item.Name())
		current, err := c.Lstat(child)
		if err != nil {
			return err
		}
		if err = deleteItem(ctx, c, child, current.IsDir()); err != nil {
			return err
		}
	}
	if checkpoint(ctx) != nil {
		return ctx.Err()
	}
	return c.RemoveDirectory(src)
}

// perform 执行当前快照中的一项。单项重名、无权限等错误由调用方汇总。
func (b FileBatch) perform(ctx context.Context, c *sftp.Client, item BatchItem, local string, out *BatchResult, progress Progress) error {
	src := path.Join(b.Dir, item.Name)
	info, err := c.Lstat(src)
	if err != nil {
		return err
	}
	if info.IsDir() != item.Directory || (!info.IsDir() && !info.Mode().IsRegular()) {
		return errors.New("项目类型已变更或不支持")
	}
	switch b.Action {
	case "move":
		return changeOne(ctx, c, "move", b.Dir, item.Name, b.Target)
	case "delete":
		return deleteItem(ctx, c, src, item.Directory)
	case "download":
		if !localComponent(item.Name) {
			return errors.New("名称不适用于 Windows")
		}
		if !item.Directory {
			return downloadOne(ctx, c, src, filepath.Join(local, item.Name), progress)
		}
		var result FolderResult
		err = transferTree(ctx, c, src, local, item.Name, false, progress, &result)
		out.Skipped += result.Skipped
		return err
	}
	return errors.New("未知操作")
}

// BatchRemote 复用同一个 SSH 子通道和本机目录，连接失效或取消后停止处理剩余项。
func (m *Manager) BatchRemote(ctx context.Context, id string, b FileBatch, local string, progress Progress) (BatchResult, error) {
	out := BatchResult{Errors: []string{}}
	if err := b.Validate(); err != nil {
		return out, err
	}
	if b.Action == "download" && !filepath.IsAbs(local) {
		return out, errors.New("请选择本机目录")
	}
	// 整批始终使用最初会话，绝不根据活动标签重新寻址。
	err := m.withFiles(ctx, id, func(c *sftp.Client) error {
		dir, err := c.RealPath(b.Dir)
		if err != nil {
			return err
		}
		if dir != b.Dir {
			return errors.New("当前目录已改变，请刷新后重试")
		}
		for _, item := range b.Items {
			if checkpoint(ctx) != nil {
				out.Canceled = true
				break
			}
			err := b.perform(ctx, c, item, local, &out, progress)
			if err == nil {
				out.Done++
				continue
			}
			if checkpoint(ctx) != nil {
				out.Canceled = true
				break
			}
			out.Errors = append(out.Errors, fmt.Sprintf("%s：%v", item.Name, err))
			if errors.Is(err, sftp.ErrSSHFxConnectionLost) || errors.Is(err, sftp.ErrSSHFxNoConnection) {
				break
			}
		}
		return nil
	})
	if errors.Is(err, context.Canceled) {
		out.Canceled = true
		err = nil
	}
	return out, err
}
