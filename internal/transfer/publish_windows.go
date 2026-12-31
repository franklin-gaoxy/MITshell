package transfer

import "syscall"

// publishDownload 在同一目录改名，MoveFile 在目标已存在时失败，避免覆盖并发创建的文件。
func publishDownload(part, dest string) error {
	from, err := syscall.UTF16PtrFromString(part)
	if err != nil {
		return err
	}
	to, err := syscall.UTF16PtrFromString(dest)
	if err != nil {
		return err
	}
	return syscall.MoveFile(from, to)
}
