//go:build !windows

package transfer

import "os"

// publishDownload 非 Windows 测试环境中目录禁止合并，文件以独占硬链接发布。
func publishDownload(part, dest string) error {
	if info, err := os.Lstat(part); err != nil {
		return err
	} else if info.IsDir() {
		if _, err := os.Lstat(dest); err == nil {
			return os.ErrExist
		} else if !os.IsNotExist(err) {
			return err
		}
		return os.Rename(part, dest)
	}
	if err := os.Link(part, dest); err != nil {
		return err
	}
	return os.Remove(part)
}
