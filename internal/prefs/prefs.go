// Package prefs 提供设置文件的加载与原子保存，不依赖 Wails。
// 文件为用户数据目录下的 settings.json：schemaVersion、revision、global。
package prefs

import (
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"sync"
)

const currentVersion = 2

type File struct {
	SessionBackup string         `json:"sessionBackup,omitempty"`
	SchemaVersion int            `json:"schemaVersion"`
	Revision      int            `json:"revision"`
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
	mu     sync.Mutex
	path   string
	loaded int
	files  bool
	stamp  string
}

func NewStore(path string) *Store { return &Store{path: path, loaded: -1} }

// NewDirectoryStore 让桌面程序和 MCP 共用独立的会话目录，兼容旧版内嵌配置。
func NewDirectoryStore(path string) *Store { return &Store{path: path, loaded: -1, files: true} }

// version 限定不同存储模式下允许覆盖的最高版本。
func (s *Store) version() int {
	if s.files {
		return 3
	}
	return currentVersion
}

// Revision 返回本次加载的版本，跨进程保存仍由 Save 内部锁二次核对。
func (s *Store) Revision() int {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.loaded
}

// Load 解析失败时保留原件并返回安全默认值；未来版本只读不覆盖。
func (s *Store) Load() LoadReply {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.loaded = -1
	s.stamp = ""
	raw, err := os.ReadFile(s.path)
	if errors.Is(err, os.ErrNotExist) {
		s.loaded = 0
		return s.fallback("")
	}
	if err != nil {
		return LoadReply{ReadOnly: true, Notice: "读取设置失败：" + err.Error()}
	}
	var f File
	if json.Unmarshal(raw, &f) != nil || f.Global == nil && f.SchemaVersion <= s.version() {
		s.loaded = 0
		return s.fallback("设置文件已损坏，已加载默认设置，原文件保留")
	}
	s.loaded = f.Revision
	if f.SchemaVersion > s.version() {
		return LoadReply{Global: f.Global, Notice: "设置来自更新版本的程序，仅读取，保存已禁用", ReadOnly: true}
	}
	return s.expand(LoadReply{Global: f.Global}, f.SchemaVersion)
}

// 仅在主文件缺失或损坏时尝试读取上次完整备份，启动不改写磁盘。
func (s *Store) fallback(notice string) LoadReply {
	data, err := os.ReadFile(s.path + ".bak")
	var prior File
	if err != nil || json.Unmarshal(data, &prior) != nil || prior.Global == nil {
		if s.files {
			if _, err := os.Lstat(s.sessionDir()); err == nil {
				return s.expand(LoadReply{Global: map[string]any{}, Notice: notice}, 3)
			}
		}
		return LoadReply{Notice: notice}
	}
	reply := LoadReply{Global: prior.Global, Notice: "主设置缺失或损坏，已从备份加载。请核对后保存", ReadOnly: prior.SchemaVersion > s.version()}
	if s.files {
		if _, err := os.Lstat(s.sessionDir()); err == nil {
			prior.SchemaVersion = 3
		}
	}
	return s.expand(reply, prior.SchemaVersion)
}

// Save 原子写入新配置：旧版本先备份到 .bak，再经临时文件替换。
// 保留损坏原件，首次升级时单独保存版本 1 快照。
// 每个窗口是独立进程：磁盘上的 revision 与本窗口读到的不一致，说明另一个窗口已保存过，拒绝静默覆盖。
func (s *Store) Save(global map[string]any) (File, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if err := os.MkdirAll(filepath.Dir(s.path), 0o755); err != nil {
		return File{}, fmt.Errorf("创建配置目录失败：%w", err)
	}
	lock, err := os.OpenFile(s.path+".lock", os.O_CREATE|os.O_RDWR, 0600)
	if err != nil {
		return File{}, err
	}
	defer lock.Close()
	if lockFile(lock) != nil {
		return File{}, errors.New("另一个窗口正在保存设置，请稍后重试")
	}
	if global == nil {
		global = map[string]any{}
	}
	next := File{SchemaVersion: s.version(), Revision: 1, Global: global}
	raw, readErr := os.ReadFile(s.path)
	if readErr != nil && !errors.Is(readErr, os.ErrNotExist) {
		return File{}, readErr
	}
	if os.IsNotExist(readErr) && s.loaded > 0 {
		return File{}, errors.New("设置文件已移除，请重开窗口")
	}
	if readErr == nil {
		var old File
		if json.Unmarshal(raw, &old) == nil && (old.Global != nil || old.SchemaVersion > s.version()) {
			if old.SchemaVersion > s.version() {
				return File{}, errors.New("设置来自更新版本的程序，已禁止覆盖")
			}
			if s.loaded >= 0 && old.Revision != s.loaded {
				return File{}, errors.New("设置已被另一个窗口修改，请重新打开本窗口后再保存")
			}
			next.SessionBackup = old.SessionBackup
			if s.files && old.SchemaVersion < 3 {
				if err := writeAtomic(s.path+".before-sessions.bak", raw); err != nil {
					return File{}, err
				}
			}
			next.Revision = old.Revision + 1
			if old.SchemaVersion == 1 {
				backup := s.path + ".v1.bak"
				if _, err := os.Stat(backup); os.IsNotExist(err) {
					if err := writeAtomic(backup, raw); err != nil {
						return File{}, err
					}
				} else if err != nil {
					return File{}, err
				}
			}
			if err := writeAtomic(s.path+".bak", raw); err != nil {
				return File{}, fmt.Errorf("备份设置失败：%w", err)
			}
		} else {
			if err := writeAtomic(s.path+".corrupt", raw); err != nil {
				return File{}, err
			}
		}
	}
	if s.files {
		if err := s.saveTree(next); err != nil {
			return File{}, err
		}
		s.loaded = next.Revision
		return next, nil
	}
	data, err := json.MarshalIndent(next, "", "  ")
	if err != nil {
		return File{}, err
	}
	if err := writeAtomic(s.path, append(data, '\n')); err != nil {
		return File{}, err
	}
	s.loaded = next.Revision
	return next, nil
}

func writeAtomic(path string, data []byte) error {
	file, err := os.CreateTemp(filepath.Dir(path), ".mitshell-*.tmp")
	if err != nil {
		return err
	}
	tmp := file.Name()
	defer os.Remove(tmp)
	if _, err = file.Write(data); err == nil {
		err = file.Sync()
	}
	if closeErr := file.Close(); err == nil {
		err = closeErr
	}
	if err != nil {
		return err
	}
	return os.Rename(tmp, path)
}
