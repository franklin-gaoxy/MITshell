package automation

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"maps"
	"math"
	"path/filepath"
	"regexp"
	"slices"
	"strings"
	"time"
	"unicode/utf16"

	"mitshell/internal/prefs"
	"mitshell/internal/secrets"
	"mitshell/mcp/contracts"
)

// Desktop 与 GUI 共用带版本号的配置。MCP 的设置补丁无法写入授权字段。
type Desktop struct {
	Settings, Policy string
	FromSettings     bool
	Secrets          *secrets.Store
	Control          bool
	Write            bool
	Confirm          func(string) bool
}

func NewDesktop(d Desktop, hosts string) *Service {
	return &Service{owner: token(), desktop: &d, hosts: hosts, sessions: make(map[string]*connection)}
}

type catalog struct {
	store       *prefs.Store
	global      map[string]any
	items       []map[string]any
	byID        map[string]map[string]any
	rules       map[string]profile
	canWrite    bool
	policyOK    bool
	permissions prefs.AIPermissions
}

func credentialName(p map[string]any) string { return p["group"].(string) + "/" + p["name"].(string) }
func profileID(p map[string]any) string {
	raw, _ := json.Marshal([]any{p["group"], p["name"], p["host"], p["port"], p["user"]})
	h := sha256.Sum256(raw)
	return hex.EncodeToString(h[:])
}

// settingsGrants 仅接受用户为具体端点保存的非空命令表。空行被忽略，其余字符逐字匹配。
func (c *catalog) settingsGrants() {
	c.rules = make(map[string]profile)
	c.policyOK = true
	for id, p := range c.byID {
		rights := c.rights(p)
		if !rights.Independent || !rights.Saved || rights.Commands == "" {
			continue
		}
		var commands []string
		for _, cmd := range strings.Split(rights.Commands, "\n") {
			if strings.TrimSpace(cmd) != "" {
				commands = append(commands, cmd)
			}
		}
		if len(commands) > 0 {
			c.rules[id] = profile{ProfileID: id, AuthMode: "saved", AllowedCommands: commands}
		}
	}
}

// snapshot 在每次请求和存活连接复核时读取最新设置，读取失败拒绝访问。
func (d *Desktop) snapshot() (*catalog, string) {
	c := &catalog{store: prefs.NewDirectoryStore(d.Settings), byID: map[string]map[string]any{}}
	data := c.store.Load()
	if data.ReadOnly || data.Notice != "" {
		return nil, "SETTINGS_UNAVAILABLE"
	}
	c.global = data.Global
	if c.global == nil {
		c.global = map[string]any{}
	}
	permissions, err := prefs.Permissions(c.global)
	if err != nil {
		return nil, "SETTINGS_UNAVAILABLE"
	}
	c.permissions = permissions
	c.canWrite = d.Write && permissions.Catalog == "write"
	if raw, ok := c.global["profiles"]; ok {
		rows, ok := raw.([]any)
		if !ok {
			return nil, "INVALID_SETTINGS"
		}
		for _, v := range rows {
			p, ok := v.(map[string]any)
			if !ok || !validProfile(p) {
				return nil, "INVALID_SETTINGS"
			}
			c.byID[profileID(p)] = p
			c.items = append(c.items, p)
		}
	}
	if d.FromSettings {
		// 历史 write 表示遵循启动参数，不能直接解释为用户同意写入。
		c.canWrite = d.Write && permissions.Catalog == "ask" && d.Confirm != nil
		c.settingsGrants()
		return c, ""
	}
	c.rules, c.policyOK = readPolicy(d.Policy)
	for id, p := range c.byID {
		rights := c.rights(p)
		if !rights.Independent || (!rights.Saved && c.rules[id].AuthMode == "saved") {
			delete(c.rules, id)
		}
	}
	return c, ""
}

func (c *catalog) rights(p map[string]any) prefs.AIRights {
	return c.permissions.For(prefs.AITarget{Group: p["group"].(string), Name: p["name"].(string), Host: p["host"].(string), User: p["user"].(string), Port: int(p["port"].(float64))})
}
func (c *catalog) target(id string) (profile, bool) {
	if p, exists := c.byID[id]; exists {
		rule, ok := c.rules[id]
		if !ok {
			return profile{}, false
		}
		rule.Host = p["host"].(string)
		rule.Username = p["user"].(string)
		if rule.AuthMode == "saved" {
			rule.Credential = credentialName(p)
			rule.ManagedID, _ = p["keyId"].(string)
		}
		rule.Port = int(p["port"].(float64))
		return rule, true
	}
	return profile{}, false
}
func (c *catalog) describe(p map[string]any) result {
	id := profileID(p)
	rule, ok := c.rules[id]
	public := maps.Clone(p)
	delete(public, "keyId")
	delete(public, "logging")
	delete(public, "keepAlive")
	info := result{"profileId": id, "profile": public, "authorized": ok}
	if ok {
		info["authMode"] = rule.AuthMode
		info["commandCount"] = len(rule.AllowedCommands)
	}
	return info
}

var controls = regexp.MustCompile("[\\x00-\\x1f\\x7f\u202a-\u202e\u2066-\u2069]")
var badHost = regexp.MustCompile("[\\s\\p{Z}\ufeff/@\\\\?#\\[\\]]")
var badUser = regexp.MustCompile("[\\s\\p{Z}\ufeff/@\\\\]")
var ipv6 = regexp.MustCompile("(?i)^[0-9a-f:]*:[0-9a-f:]*:[0-9a-f:]*$")
var label = regexp.MustCompile("^[\\p{Han}a-zA-Z0-9_-]{1,32}$")

// Reuse the tool input schema before returning settings from disk. Reject
// unknown keys (including credentials) rather than forwarding arbitrary JSON.
var checks = func() map[string]func([]byte) bool {
	var spec struct {
		Tools []struct {
			Name        string
			InputSchema any
		}
	}
	if err := json.Unmarshal(contracts.DesktopTools, &spec); err != nil {
		panic(err)
	}
	out := map[string]func([]byte) bool{}
	for _, t := range spec.Tools {
		out[t.Name] = contracts.Validator(t.InputSchema)
	}
	return out
}()

func validArgs(name string, input any) bool {
	raw, err := json.Marshal(input)
	return err == nil && checks[name](raw)
}
func length(s string) int { return len(utf16.Encode([]rune(s))) }
func validHeight(p map[string]any) bool {
	if v, ok := p["lineHeight"].(float64); ok {
		return math.Round(v*100)/100 == v
	}
	return true
}
func validProfile(p map[string]any) bool {
	fields := maps.Clone(p)
	// 本地目录及自动记录选择不通过 MCP 暴露或修改。
	if _, ok := fields["keepAlive"].(map[string]any); ok {
		delete(fields, "keepAlive")
	}
	if _, ok := fields["logging"].(map[string]any); ok {
		delete(fields, "logging")
	}
	// 托管密钥引用只在本机解析，不允许通过工具指定。
	if v, ok := fields["keyId"]; ok {
		id, ok := v.(string)
		if _, err := hex.DecodeString(id); !ok || len(id) != 64 || err != nil {
			return false
		}
		delete(fields, "keyId")
	}
	if v, ok := fields["modifiedAt"]; ok {
		n, ok := v.(float64)
		if !ok || n < 0 || n > 8640000000000000 || float64(int64(n)) != n {
			return false
		}
		delete(fields, "modifiedAt")
	}
	for _, k := range []string{"group", "name", "host", "user"} {
		s, ok := p[k].(string)
		if !ok || length(s) > 253 || strings.Trim(s, " \t\n\r\v\f\u00a0\ufeff") != s || strings.TrimSpace(s) != s || controls.MatchString(s) {
			return false
		}
	}
	if _, ok := p["port"].(float64); !ok {
		return false
	}
	if !validArgs("mitshell_create_profile", result{"revision": 0, "profile": fields}) {
		return false
	}
	host := p["host"].(string)
	if badHost.MatchString(host) || strings.Contains(host, ":") && !ipv6.MatchString(host) || badUser.MatchString(p["user"].(string)) {
		return false
	}
	if desc, _ := p["description"].(string); length(desc) > 512 || controls.MatchString(strings.NewReplacer("\r", "", "\n", "", "\t", "").Replace(desc)) {
		return false
	}
	if d, ok := p["display"].(map[string]any); ok {
		if !validHeight(d) {
			return false
		}
		if words, _ := d["keywords"].(string); length(words) > 256 || controls.MatchString(words) {
			return false
		}
	}
	return true
}

func page(rows []result, a Args) result {
	start := min(a.Offset, len(rows))
	limit := a.Limit
	if limit == 0 {
		limit = 100
	}
	end := min(len(rows), start+limit)
	var next any
	if end < len(rows) {
		next = end
	}
	return result{"ok": true, "items": rows[start:end], "total": len(rows), "nextOffset": next}
}
func (c *catalog) list(a Args) result {
	rows := []result{}
	q := strings.ToLower(a.Query)
	for _, p := range c.items {
		if a.Group != nil && p["group"] != *a.Group {
			continue
		}
		if q != "" && !strings.Contains(strings.ToLower(fmt.Sprint(p["group"], " ", p["name"], " ", p["host"], " ", p["user"], " ", p["port"], " ", p["description"])), q) {
			continue
		}
		rows = append(rows, c.describe(p))
	}
	r := page(rows, a)
	r["revision"] = c.store.Revision()
	r["writable"] = c.canWrite
	r["policyLoaded"] = c.policyOK
	return r
}

func validSettings(p map[string]any) bool {
	if !validHeight(p) || !validArgs("mitshell_update_settings", result{"revision": 0, "patch": p}) {
		return false
	}
	if log, ok := p["logging"].(map[string]any); ok {
		for _, key := range []string{"folder", "prefix"} {
			v, _ := log[key].(string)
			if !label.MatchString(v) || length(v) > 32 {
				return false
			}
		}
	}
	return true
}
func (c *catalog) settings() result {
	defaults := result{"fontSize": 16, "fontFamily": "Consolas", "lineHeight": 1.04, "theme": "auto", "uiStyle": "default", "scrollback": 3000, "copyOnSelect": false, "clearAfterSend": true, "rightClick": "menu", "showSessionsOnStartup": true, "logging": result{"mode": "text", "folder": "默认", "prefix": "SSH", "sizeMiB": 10, "days": 0, "timestamp": true}}
	for k := range defaults {
		if value, ok := c.global[k]; ok && (validSettings(map[string]any{k: value}) || k == "uiStyle" && value == "custom") {
			defaults[k] = value
		}
	}
	return result{"ok": true, "settings": defaults, "revision": c.store.Revision(), "writable": c.canWrite}
}

// manage 只公开配置白名单，已授权命令仅由单个会话详情按需返回。
func (d *Desktop) manage(ctx context.Context, c *catalog, tool string, a Args) result {
	if c.permissions.Catalog == "off" {
		return failure("DENIED")
	}
	rev := c.store.Revision()
	if a.Revision != nil && *a.Revision != rev {
		return failure("REVISION_CONFLICT")
	}
	if tool == "mitshell_list_profiles" {
		return c.list(a)
	}
	if tool == "mitshell_get_settings" {
		return c.settings()
	}
	index := slices.IndexFunc(c.items, func(p map[string]any) bool { return profileID(p) == a.ProfileID })
	if a.ProfileID != "" && index < 0 {
		return failure("NOT_FOUND")
	}
	if tool == "mitshell_get_profile" && index >= 0 {
		r := c.describe(c.items[index])
		if rule, ok := c.rules[a.ProfileID]; ok && d.FromSettings {
			r["allowedCommands"] = rule.AllowedCommands
		}
		r["revision"] = rev
		r["ok"] = true
		return r
	}
	if !c.canWrite {
		return failure("DENIED")
	}
	if a.Revision == nil {
		return failure("INVALID_INPUT")
	}
	stamp := float64(time.Now().UnixMilli())
	var changes []secrets.KeyChange
	var changed map[string]any
	var before map[string]any
	if index >= 0 {
		before = c.items[index]
	}
	r := result{"ok": true}
	switch tool {
	case "mitshell_update_settings":
		if !validSettings(a.Patch) {
			return failure("INVALID_INPUT")
		}
		maps.Copy(c.global, a.Patch)
		if a.Patch["theme"] == "auto" {
			delete(c.global, "theme")
		}
	case "mitshell_create_profile":
		changed = map[string]any{"port": float64(22), "group": ""}
		maps.Copy(changed, a.Profile)
		c.items = append(c.items, changed)
	case "mitshell_update_profile", "mitshell_copy_profile":
		if index < 0 {
			return failure("NOT_FOUND")
		}
		changed = maps.Clone(before)
		maps.Copy(changed, a.Patch)
		if tool == "mitshell_copy_profile" {
			delete(changed, "keyId")
			c.items = append(c.items, changed)
		} else {
			if before["host"] != changed["host"] || before["user"] != changed["user"] || before["port"] != changed["port"] {
				delete(changed, "keyId")
				changes = append(changes, secrets.KeyChange{From: credentialName(before)})
			} else if credentialName(before) != credentialName(changed) {
				changes = append(changes, secrets.KeyChange{From: credentialName(before), To: credentialName(changed)})
			}
			c.items[index] = changed
		}
	case "mitshell_delete_profile":
		if index < 0 || !a.Confirm {
			return failure("INVALID_INPUT")
		}
		changes = append(changes, secrets.KeyChange{From: credentialName(before)})
		c.items = slices.Delete(c.items, index, index+1)
		r["deleted"] = true
	case "mitshell_rename_group":
		if a.Group == nil || a.ToGroup == *a.Group {
			return failure("INVALID_INPUT")
		}
		count := 0
		for _, p := range c.items {
			if p["group"] == *a.Group {
				old := credentialName(p)
				p["group"] = a.ToGroup
				changes = append(changes, secrets.KeyChange{From: old, To: credentialName(p)})
				p["modifiedAt"] = stamp
				count++
			}
		}
		if count == 0 {
			return failure("NOT_FOUND")
		}
		r["moved"] = count
	default:
		return failure("INVALID_INPUT")
	}
	if changed != nil {
		changed["modifiedAt"] = stamp
	}
	if tool != "mitshell_update_settings" {
		seen := map[[2]string]bool{}
		for _, p := range c.items {
			if !validProfile(p) {
				return failure("INVALID_INPUT")
			}
			key := [2]string{p["group"].(string), p["name"].(string)}
			if seen[key] {
				return failure("DUPLICATE_PROFILE")
			}
			seen[key] = true
		}
		c.global["profiles"] = c.items
	}
	if d.Confirm != nil {
		request, _ := json.MarshalIndent(result{"operation": tool, "current": before, "profile": changed, "patch": a.Patch, "group": a.Group, "toGroup": a.ToGroup, "moved": r["moved"]}, "", "  ")
		if !d.Confirm(string(request)) {
			return failure("DENIED")
		}
	}
	if ctx.Err() != nil {
		return failure("DENIED")
	}
	var saved prefs.File
	save := func() error { var err error; saved, err = c.store.Save(c.global); return err }
	var err error
	if len(changes) > 0 && d.Secrets != nil {
		err = d.Secrets.UpdateCatalog(changes, save)
	} else {
		err = save()
	}
	if err != nil {
		return failure("REVISION_CONFLICT")
	}
	r["revision"] = saved.Revision
	if changed != nil {
		maps.Copy(r, c.describe(changed))
	}
	return r
}

func (s *Service) listSessions(a Args) result {
	rows := []result{}
	s.mu.Lock()
	for id, c := range s.sessions {
		rows = append(rows, result{"source": "mcp", "sessionId": id, "profileId": c.target.ProfileID, "connected": !c.ended, "readOnly": false})
	}
	s.mu.Unlock()
	slices.SortFunc(rows, func(a, b result) int { return strings.Compare(a["sessionId"].(string), b["sessionId"].(string)) })
	for _, v := range prefs.Active(filepath.Dir(s.desktop.Settings)) {
		rows = append(rows, result{"source": "desktop", "readOnly": true, "connected": true, "name": v.Name, "group": v.Group, "host": v.Host, "port": v.Port, "user": v.User, "encoding": v.Encoding})
	}
	return page(rows, a)
}
