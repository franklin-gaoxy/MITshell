package prefs

import (
	"bytes"
	"encoding/json"
	"errors"
	"os"
	"slices"
	"strings"
	"unicode/utf16"
)

// 权限只由桌面设置维护。规则与完整端点绑定，不能按同名会话迁移。
type AIRights struct {
	Open        string `json:"open"`
	Close       bool   `json:"close"`
	Continuous  bool   `json:"continuous"`
	Share       string `json:"share"`
	Independent bool   `json:"independent"`
	Commands    string `json:"commands,omitempty"`
	Saved       bool   `json:"saved"`
}
type AITarget struct {
	Group string `json:"group"`
	Name  string `json:"name"`
	Host  string `json:"host"`
	User  string `json:"user"`
	Port  int    `json:"port"`
}
type AIRule struct {
	Target AITarget `json:"target"`
	Rights AIRights `json:"rights"`
}
type AIPermissions struct {
	Catalog  string   `json:"catalog"`
	Defaults AIRights `json:"defaults"`
	Rules    []AIRule `json:"rules"`
}

func (p AIPermissions) For(t AITarget) AIRights {
	for _, r := range p.Rules {
		if r.Target == t {
			return r.Rights
		}
	}
	return p.Defaults
}

// Commands 只允许在单个目标上设置，每行是一条完整命令，不展开通配符。
func validRights(v AIRights) bool {
	if len(utf16.Encode([]rune(v.Commands))) > 16384 || strings.ContainsAny(v.Commands, "\r\x00") {
		return false
	}
	return slices.Contains([]string{"deny", "ask", "allow"}, v.Open) && slices.Contains([]string{"off", "read", "write"}, v.Share)
}

// Permissions 校验全局限制和目标绑定，旧 write 值不会自动获得新服务的写权限。
func Permissions(global map[string]any) (AIPermissions, error) {
	value, ok := global["aiPermissions"]
	if !ok {
		return AIPermissions{Catalog: "write", Defaults: AIRights{Open: "ask", Share: "write", Independent: true, Saved: true}, Rules: []AIRule{}}, nil
	}
	var p AIPermissions
	bad := errors.New("AI 权限格式错误，请在设置中重置权限")
	raw, err := json.Marshal(value)
	d := json.NewDecoder(bytes.NewReader(raw))
	d.DisallowUnknownFields()
	if err != nil || d.Decode(&p) != nil || p.Rules == nil || !validRights(p.Defaults) || p.Defaults.Open == "allow" || p.Defaults.Commands != "" || !slices.Contains([]string{"off", "read", "write", "ask"}, p.Catalog) {
		return AIPermissions{}, bad
	}
	seen := map[AITarget]bool{}
	for _, r := range p.Rules {
		t := r.Target
		if seen[t] || t.Name == "" || t.Host == "" || t.User == "" || t.Port < 1 || t.Port > 65535 || !validRights(r.Rights) {
			return AIPermissions{}, bad
		}
		seen[t] = true
	}
	return p, nil
}

type AIState struct {
	Enabled     bool          `json:"enabled"`
	Timeout     int           `json:"timeout"`
	Permissions AIPermissions `json:"permissions"`
}

// 使用独立的只读快照，避免改变设置对话框所持有的 revision。
func ReadAIState(path string) (AIState, error) {
	raw, err := os.ReadFile(path)
	if err != nil {
		return AIState{}, err
	}
	var f File
	if json.Unmarshal(raw, &f) != nil || f.SchemaVersion > 3 || f.Global == nil {
		return AIState{}, errors.New("设置不可用")
	}
	p, err := Permissions(f.Global)
	// 与桌面端共用 1～300 秒范围，确保其他窗口无需重启即可使用新默认值。
	timeout := 30
	if n, ok := f.Global["aiTimeout"].(float64); ok && n >= 1 && n <= 300 && n == float64(int(n)) {
		timeout = int(n)
	}
	return AIState{Enabled: f.Global["aiEnabled"] == true, Permissions: p, Timeout: timeout}, err
}
