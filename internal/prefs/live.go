package prefs

import (
	"encoding/json"
	"io"
	"os"
	"path/filepath"
	"strings"
	"sync"
)

// 仅发布活动连接的元数据。首字节由发布进程持锁，崩溃后遗留的文件不会被当作在线连接。
type Live struct {
	PID                               int
	SessionID                         string
	Name, Group, Host, User, Encoding string
	Port                              int
}

func Publish(root string, v Live) func() {
	noop := func() {}
	dir := filepath.Join(root, "active")
	if os.MkdirAll(dir, 0700) != nil {
		return noop
	}
	f, err := os.CreateTemp(dir, "desktop-*.live")
	if err != nil {
		return noop
	}
	closeFile := func() { f.Close(); os.Remove(f.Name()) }
	if _, err = f.Write([]byte{0}); err != nil || json.NewEncoder(f).Encode(v) != nil || lockFile(f) != nil {
		closeFile()
		return noop
	}
	return sync.OnceFunc(closeFile)
}

func Active(root string) []Live {
	dir := filepath.Join(root, "active")
	files, _ := os.ReadDir(dir)
	var all []Live
	for _, item := range files {
		if !item.Type().IsRegular() || !strings.HasPrefix(item.Name(), "desktop-") || !strings.HasSuffix(item.Name(), ".live") {
			continue
		}
		f, err := os.OpenFile(filepath.Join(dir, item.Name()), os.O_RDWR, 0)
		if err != nil {
			continue
		}
		var v Live
		if lockFile(f) != nil && json.NewDecoder(io.NewSectionReader(f, 1, 32768)).Decode(&v) == nil && v.Host != "" {
			all = append(all, v)
		}
		f.Close()
	}
	return all
}
