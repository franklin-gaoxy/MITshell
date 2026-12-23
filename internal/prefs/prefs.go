// Package prefs 提供设置文件的加载与原子保存，不依赖 Wails。
// 文件为用户数据目录下的 settings.json：schemaVersion、revision、global。
package prefs

import (
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
)

const currentVersion = 1

type File struct {
	SchemaVersion int           `json:"schemaVersion"`
	Revision      int           `json:"revision"`
	Global        map[string]any `json:"global"`
}

// LoadReply 为前端可读结构：global 为空表示无配置或损坏；
// notice 非空时提示用户；readOnly 表示来自更新版本，禁止覆盖。
type LoadReply struct {
	Global   map[string]any `json:"global"`
	Notice   string         `json:"notice"`
	ReadOnly bool           `json:"readOnly"`
}

// loaded 为本窗口读到的 revision；-1 表示尚未读取过文件。
type Store struct {
	path   string
	loaded int
}

func NewStore(path string) *Store { return &Store{path: path, loaded: -1} }

// Load 解析失败时保留原件并返回安全默认值；未来版本只读不覆盖。
func (s *Store) Load() LoadReply {
	raw, err := os.ReadFile(s.path)
	if errors.Is(err, os.ErrNotExist) {
		s.loaded = 0
		return LoadReply{}
	}
	if err != nil {
		return LoadReply{Notice: "读取设置失败：" + err.Error()}
	}
	var f File
	if err := json.Unmarshal(raw, &f); err != nil {
		return LoadReply{Notice: "设置文件已损坏，已加载默认设置，原文件保留"}
	}
	s.loaded = f.Revision
	if f.SchemaVersion > currentVersion {
		return LoadReply{Global: f.Global, Notice: "设置来自更新版本的程序，仅读取，保存已禁用", ReadOnly: true}
	}
	if f.Global == nil {
		f.Global = map[string]any{}
	}
	return LoadReply{Global: f.Global}
}

// Save 原子写入新配置：旧版本先备份到 .bak，再经临时文件替换。
// 损坏的旧文件不做备份，直接以修复后的内容覆盖。
// 每个窗口是独立进程：磁盘上的 revision 与本窗口读到的不一致，说明另一个窗口已保存过，拒绝静默覆盖。
func (s *Store) Save(global map[string]any) (File, error) {
	if err := os.MkdirAll(filepath.Dir(s.path), 0o755); err != nil {
		return File{}, fmt.Errorf("创建配置目录失败：%w", err)
	}
	if global == nil {
		global = map[string]any{}
	}
	next := File{SchemaVersion: currentVersion, Revision: 1, Global: global}
	raw, readErr := os.ReadFile(s.path)
	if readErr != nil && !errors.Is(readErr, os.ErrNotExist) {
		return File{}, readErr
	}
	if readErr == nil {
		var old File
		if err := json.Unmarshal(raw, &old); err == nil {
			if old.SchemaVersion > currentVersion {
				return File{}, errors.New("设置来自更新版本的程序，已禁止覆盖")
			}
			if s.loaded >= 0 && old.Revision != s.loaded {
				return File{}, errors.New("设置已被另一个窗口修改，请重新打开本窗口后再保存")
			}
			next.Revision = old.Revision + 1
			if err := writeAtomic(s.path+".bak", raw); err != nil {
				return File{}, fmt.Errorf("备份设置失败：%w", err)
			}
		}
	}
	if err := writeAtomic(s.path, mustMarshal(next)); err != nil {
		return File{}, err
	}
	s.loaded = next.Revision
	return next, nil
}

func writeAtomic(path string, data []byte) error {
	tmp := path + ".tmp"
	file, err := os.OpenFile(tmp, os.O_WRONLY|os.O_CREATE|os.O_TRUNC, 0o644)
	if err != nil {
		return err
	}
	if _, err = file.Write(data); err == nil {
		err = file.Sync()
	}
	if closeErr := file.Close(); err == nil {
		err = closeErr
	}
	if err != nil {
		os.Remove(tmp)
		return err
	}
	return os.Rename(tmp, path)
}

func mustMarshal(f File) []byte {
	data, err := json.MarshalIndent(f, "", "  ")
	if err != nil {
		panic(err)
	}
	return append(data, '\n')
}
