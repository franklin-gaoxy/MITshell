// Package secrets 保存用户选择记住的 SSH 凭据，不依赖 Wails。
// 文件为用户数据目录下独立的 credentials.json，密码只以 Protector 加密后的密文落盘，
// 不进入普通配置或日志。凭据按会话的“组/名称”关联，与 Xshell 一致。
package secrets

import (
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"sync"
)

const currentVersion = 1

type Method string

const (
	Password Method = "password"
	Key      Method = "key"
)

// Value 为进程内传递的明文凭据：方法、密码及私钥路径。
type Value struct {
	Method   Method `json:"method"`
	Password string `json:"password,omitempty"`
	KeyFile  string `json:"keyFile,omitempty"`
}

// LoadReply 返回给前端：found 为 false 表示没有记住的凭据。
type LoadReply struct {
	Value Value `json:"value"`
	Found bool  `json:"found"`
}

// Protector 加解密密码；实现位于桌面入口层，测试使用可预测的替代。
type Protector interface {
	Seal(plain []byte) ([]byte, error)
	Open(sealed []byte) ([]byte, error)
}

type record struct {
	Method  Method `json:"method"`
	Cipher  []byte `json:"cipher"`
	KeyFile string `json:"keyFile,omitempty"`
}

type file struct {
	SchemaVersion int               `json:"schemaVersion"`
	Entries       map[string]record `json:"entries"`
}

// ErrUnreadable 表示保存的密码无法解开（例如更换了 Windows 账户），需重新输入。
var ErrUnreadable = errors.New("保存的密码无法在本机解开，请重新输入")

type Store struct {
	mu      sync.Mutex
	path    string
	protect Protector
}

func NewStore(path string, protect Protector) *Store {
	return &Store{path: path, protect: protect}
}

func validKey(key string) bool {
	return key != "" && len(key) <= 520 && !strings.ContainsAny(key, "\x00\r\n")
}

func (v Value) validate() error {
	switch v.Method {
	case Password:
		if len(v.Password) > 4096 || v.KeyFile != "" {
			return errors.New("密码过长或含有多余字段")
		}
	case Key:
		if v.Password != "" || v.KeyFile == "" || len(v.KeyFile) > 32767 || strings.ContainsAny(v.KeyFile, "\x00\r\n") {
			return errors.New("私钥路径无效")
		}
	default:
		return errors.New("身份验证方法无效")
	}
	return nil
}

func (s *Store) read() (file, error) {
	f := file{SchemaVersion: currentVersion, Entries: map[string]record{}}
	raw, err := os.ReadFile(s.path)
	if errors.Is(err, os.ErrNotExist) {
		return f, nil
	}
	if err != nil {
		return f, err
	}
	if err := json.Unmarshal(raw, &f); err != nil || f.SchemaVersion != currentVersion || f.Entries == nil {
		return f, errors.New("凭据文件已损坏，无法读取")
	}
	return f, nil
}

// Load 读取并解密一条凭据；文件缺失或条目不存在返回 found=false。
func (s *Store) Load(key string) (LoadReply, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if !validKey(key) {
		return LoadReply{}, errors.New("凭据标识无效")
	}
	f, err := s.read()
	if err != nil {
		return LoadReply{}, err
	}
	r, ok := f.Entries[key]
	if !ok {
		return LoadReply{}, nil
	}
	v := Value{Method: r.Method, KeyFile: r.KeyFile}
	if r.Method == Password && len(r.Cipher) > 0 {
		plain, err := s.protect.Open(r.Cipher)
		if err != nil {
			return LoadReply{}, ErrUnreadable
		}
		v.Password = string(plain)
		clear(plain)
	}
	if err := v.validate(); err != nil {
		return LoadReply{}, ErrUnreadable
	}
	return LoadReply{Value: v, Found: true}, nil
}

// Save 写入一条凭据并覆盖同名的旧值。密码错误、文件损坏时保留原文件。
func (s *Store) Save(key string, v Value) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	if !validKey(key) {
		return errors.New("凭据标识无效")
	}
	if err := v.validate(); err != nil {
		return err
	}
	r := record{Method: v.Method, KeyFile: v.KeyFile}
	// 空密码同样表示“已记住”：服务器允许无认证登录时，重连不再提示输入。
	if v.Method == Password && v.Password != "" {
		plain := []byte(v.Password)
		defer clear(plain)
		sealed, err := s.protect.Seal(plain)
		if err != nil {
			return fmt.Errorf("无法加密保存密码：%w", err)
		}
		if len(sealed) == 0 {
			return errors.New("密码加密结果为空，未保存")
		}
		r.Cipher = sealed
	}
	return s.update(func(f *file) bool { f.Entries[key] = r; return true })
}

// Delete 移除一条凭据；条目不存在时不改动文件。
func (s *Store) Delete(key string) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	if !validKey(key) {
		return errors.New("凭据标识无效")
	}
	return s.update(func(f *file) bool { return deleteEntry(f, key) })
}

func deleteEntry(f *file, key string) bool {
	if _, ok := f.Entries[key]; !ok {
		return false
	}
	delete(f.Entries, key)
	return true
}

// update 只改动目标条目，保留其他窗口保存的凭据。
func (s *Store) update(change func(*file) bool) error {
	return s.withFile(func(f *file) error {
		if !change(f) {
			return nil
		}
		return s.write(f)
	})
}

// withFile 持有跨进程文件锁直到写入或回滚结束，调用者持有 s.mu。
func (s *Store) withFile(change func(*file) error) error {
	if err := os.MkdirAll(filepath.Dir(s.path), 0o700); err != nil {
		return err
	}
	lock, err := os.OpenFile(s.path+".lock", os.O_CREATE|os.O_RDWR, 0o600)
	if err != nil {
		return err
	}
	defer lock.Close()
	if err := lockFile(lock); err != nil {
		return errors.New("另一个窗口正在保存凭据，请稍后重试")
	}
	f, err := s.read()
	if err != nil {
		return err
	}
	return change(&f)
}

// write 使用同目录临时文件替换完整凭据文件。
func (s *Store) write(f *file) error {
	data, err := json.MarshalIndent(f, "", "  ")
	if err != nil {
		return err
	}
	// 经临时文件原子替换，仅限当前用户读取。
	tmp, err := os.CreateTemp(filepath.Dir(s.path), ".mitshell-*.tmp")
	if err != nil {
		return err
	}
	name := tmp.Name()
	defer os.Remove(name)
	if _, err = tmp.Write(append(data, '\n')); err == nil {
		err = tmp.Sync()
	}
	if closeErr := tmp.Close(); err == nil {
		err = closeErr
	}
	if err != nil {
		return err
	}
	return os.Rename(name, s.path)
}
