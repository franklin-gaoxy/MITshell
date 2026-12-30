package prefs

import (
	"bytes"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"regexp"
	"time"
)

// 审计只接收动作和结果代号，调用方与目标均为指纹，不保存原始参数、会话名或返回正文。
type AIEvent struct {
	Time   string `json:"time"`
	Caller string `json:"caller"`
	Target string `json:"target"`
	Action string `json:"action"`
	Result string `json:"result"`
}

var auditCode = regexp.MustCompile(`^[a-zA-Z0-9_]{1,64}$`)

func auditID(value string) string {
	if value == "" {
		return ""
	}
	h := sha256.Sum256([]byte(value))
	return hex.EncodeToString(h[:6])
}
func auditLock(root string) (*os.File, error) {
	if err := os.MkdirAll(root, 0700); err != nil {
		return nil, err
	}
	f, e := os.OpenFile(filepath.Join(root, "ai-audit.lock"), os.O_CREATE|os.O_RDWR, 0600)
	if e != nil {
		return nil, e
	}
	for i := 0; i < 20; i++ {
		if lockFile(f) == nil {
			return f, nil
		}
		time.Sleep(5 * time.Millisecond)
	}
	f.Close()
	return nil, errors.New("操作记录正忙")
}

const auditSize = 1 << 20

func Audit(root, caller, target, action, result string) error {
	if !auditCode.MatchString(action) || !auditCode.MatchString(result) {
		return errors.New("操作代号无效")
	}
	event := AIEvent{time.Now().UTC().Format(time.RFC3339Nano), auditID(caller), auditID(target), action, result}
	raw, err := json.Marshal(event)
	if err != nil {
		return err
	}
	lock, err := auditLock(root)
	if err != nil {
		return err
	}
	defer lock.Close()
	path := filepath.Join(root, "ai-audit.jsonl")
	if info, e := os.Stat(path); e == nil && info.Size()+int64(len(raw))+1 > auditSize {
		if err = os.Rename(path, path+".1"); err != nil {
			return err
		}
	}
	f, err := os.OpenFile(path, os.O_WRONLY|os.O_CREATE|os.O_APPEND, 0600)
	if err != nil {
		return err
	}
	_, err = f.Write(append(raw, '\n'))
	if e := f.Close(); err == nil {
		err = e
	}
	return err
}
func RecentAI(root string) ([]AIEvent, error) {
	lock, err := auditLock(root)
	if err != nil {
		return nil, err
	}
	defer lock.Close()
	events := []AIEvent{}
	for _, name := range []string{"ai-audit.jsonl", "ai-audit.jsonl.1"} {
		path := filepath.Join(root, name)
		info, e := os.Stat(path)
		if os.IsNotExist(e) {
			continue
		}
		if e != nil || info.Size() > auditSize {
			return nil, errors.New("操作记录文件异常")
		}
		raw, e := os.ReadFile(path)
		if e != nil {
			return nil, e
		}
		lines := bytes.Split(raw, []byte{'\n'})
		for i := len(lines) - 1; i >= 0; i-- {
			var event AIEvent
			if json.Unmarshal(lines[i], &event) == nil && event.Time != "" {
				events = append(events, event)
				if len(events) == 200 {
					return events, nil
				}
			}
		}
	}
	return events, nil
}
