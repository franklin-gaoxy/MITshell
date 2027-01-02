package automation

import (
	"bytes"
	"context"
	"crypto/ed25519"
	"crypto/rand"
	"encoding/json"
	"encoding/pem"
	"errors"
	"fmt"
	"golang.org/x/crypto/ssh"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/modelcontextprotocol/go-sdk/mcp"
	"mitshell/internal/prefs"
)

// 会话外观变更后仍可读取目录，拒绝无效的颜色、闪烁间隔和未知字段。
func TestProfileAppearance(t *testing.T) {
	display := map[string]any{
		"theme": "xterm", "cursor": "#00ff00", "cursorAccent": "#000000",
		"cursorStyle": "bar", "cursorBlink": false, "blinkMs": float64(500), "highlightId": "sample",
	}
	p := map[string]any{"name": "test", "group": "", "host": "example.invalid", "user": "test", "port": float64(22), "display": display}
	if !validProfile(p) {
		t.Fatal("valid appearance rejected")
	}
	for key, value := range map[string]any{"cursor": "bad", "cursorStyle": "invalid", "blinkMs": 0, "highlightId": "bad id", "extra": true} {
		original := display[key]
		display[key] = value
		if validProfile(p) {
			t.Fatalf("invalid field accepted: %s", key)
		}
		if original == nil {
			delete(display, key)
		} else {
			display[key] = original
		}
	}
}

func desktopClient(t *testing.T, d Desktop, hosts string) func(string, result) result {
	t.Helper()
	ctx, cancel := context.WithTimeout(t.Context(), 30*time.Second)
	t.Cleanup(cancel)
	svc := NewDesktop(d, hosts)
	t.Cleanup(svc.Close)
	left, right := mcp.NewInMemoryTransports()
	ss, err := Server(svc).Connect(ctx, left, nil)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { ss.Close() })
	cl := mcp.NewClient(&mcp.Implementation{Name: "desktop-check", Version: "1"}, nil)
	cs, err := cl.Connect(ctx, right, nil)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { cs.Close() })
	list, err := cs.ListTools(ctx, nil)
	expected := 16
	if d.Control {
		expected = 25
	}
	if err != nil || len(list.Tools) != expected {
		t.Fatal("desktop discovery", err)
	}
	return func(tool string, args result) result {
		t.Helper()
		r, e := cs.CallTool(ctx, &mcp.CallToolParams{Name: "mitshell_" + tool, Arguments: args})
		if e != nil {
			t.Fatal(tool, e)
		}
		raw, e := json.Marshal(r.StructuredContent)
		var body result
		if e != nil || json.Unmarshal(raw, &body) != nil || body["ok"] == r.IsError {
			t.Fatal("invalid response")
		}
		return body
	}
}
func expect(t *testing.T, r result, k string, v any) {
	t.Helper()
	if r[k] != v {
		t.Fatalf("unexpected %s (error %v)", k, r["code"])
	}
}
func TestDesktopCRUD(t *testing.T) {
	dir := t.TempDir()
	d := Desktop{Settings: filepath.Join(dir, "settings.json"), Write: true}
	store := prefs.NewStore(d.Settings)
	if _, err := store.Save(map[string]any{"unrelated": "private", "quickGroups": []any{}}); err != nil {
		t.Fatal(err)
	}
	call := desktopClient(t, d, "")
	p := result{"name": "test", "host": "unit.invalid", "user": "tester", "encoding": "GBK", "display": result{"lineHeight": 1.35, "font": "Consolas", "size": 18}}
	created := call("create_profile", result{"revision": 1, "profile": p})
	expect(t, created, "revision", float64(2))
	id := created["profileId"]
	expect(t, created, "authorized", false)
	expect(t, call("connect", result{"profileId": id}), "code", "DENIED")
	expect(t, call("get_profile", result{"profileId": id}), "ok", true)
	expect(t, call("create_profile", result{"revision": 1, "profile": p}), "code", "REVISION_CONFLICT")
	expect(t, call("create_profile", result{"revision": 2, "profile": p}), "code", "DUPLICATE_PROFILE")
	change := func(patch result) result {
		return call("update_profile", result{"profileId": id, "revision": 2, "patch": patch})
	}
	for _, bad := range []result{{"password": "not-a-secret"}, {"host": "bad/host"}, {"port": 0}, {"allowedCommands": []string{"test"}}, {"display": result{"size": 49}}, {"user": "x@y"}} {
		expect(t, change(bad), "code", "INVALID_INPUT")
	}
	updated := change(result{"port": 2222, "description": "integration", "group": "A"})
	expect(t, updated, "ok", true)
	if updated["profileId"] == id {
		t.Fatal("changed target inherited id")
	}
	id = updated["profileId"]
	copyResult := call("copy_profile", result{"revision": 3, "profileId": id, "patch": result{"name": "copy"}})
	expect(t, copyResult, "ok", true)
	expect(t, call("delete_profile", result{"revision": 4, "profileId": copyResult["profileId"], "confirm": false}), "code", "INVALID_INPUT")
	expect(t, call("delete_profile", result{"revision": 4, "profileId": copyResult["profileId"], "confirm": true}), "deleted", true)
	expect(t, call("rename_group", result{"revision": 5, "group": "A", "toGroup": "B"}), "moved", float64(1))
	expect(t, call("list_profiles", result{"group": "B", "query": "INTEGRATION"}), "total", float64(1))
	expect(t, call("update_settings", result{"revision": 6, "patch": result{"fontSize": 19, "lineHeight": 1.15, "theme": "paper", "uiStyle": "dark"}}), "ok", true)
	settings := call("get_settings", result{})
	expect(t, settings, "revision", float64(7))
	// MCP 返回的缺省清空行为必须与撰写窗格保持一致。
	if settings["settings"].(map[string]any)["clearAfterSend"] != true {
		t.Fatal("clearAfterSend default")
	}
	raw, _ := json.Marshal(settings)
	if strings.Contains(string(raw), "private") || store.Load().Global["unrelated"] != "private" {
		t.Fatal("unrelated settings")
	}
	d.Confirm = func(string) bool { return false }
	expect(t, desktopClient(t, d, "")("create_profile", result{"profile": p, "revision": 7}), "code", "DENIED")
	d.Write = false
	expect(t, desktopClient(t, d, "")("create_profile", result{"profile": p, "revision": 7}), "code", "DENIED")
}
func TestAllProfilesAndDesktopMetadata(t *testing.T) {
	dir := t.TempDir()
	d := Desktop{Settings: filepath.Join(dir, "settings.json")}
	var items []result
	for i := range 241 {
		items = append(items, result{"name": fmt.Sprint(i), "host": "unit.invalid", "port": 22, "user": "tester", "group": ""})
	}
	store := prefs.NewStore(d.Settings)
	if _, err := store.Save(map[string]any{"profiles": items}); err != nil {
		t.Fatal(err)
	}
	call := desktopClient(t, d, "")
	ids := map[any]bool{}
	offset := any(0)
	for offset != nil {
		r := call("list_profiles", result{"offset": offset, "revision": 1})
		expect(t, r, "total", float64(241))
		for _, row := range r["items"].([]any) {
			ids[row.(map[string]any)["profileId"]] = true
		}
		offset = r["nextOffset"]
	}
	if len(ids) != 241 {
		t.Fatal("missing profiles")
	}
	closeFile := prefs.Publish(dir, prefs.Live{Name: "open", Host: "unit.invalid", Port: 22, User: "local"})
	defer closeFile()
	live := call("list_sessions", result{})
	expect(t, live, "total", float64(1))
	entry := live["items"].([]any)[0].(map[string]any)
	if entry["source"] != "desktop" || entry["readOnly"] != true || entry["sessionId"] != nil {
		t.Fatal("desktop handle exposed")
	}
	closeFile()
	expect(t, call("list_sessions", result{}), "total", float64(0))
}
func TestDesktopGrants(t *testing.T) {
	s, count := fixture(t)
	dir := t.TempDir()
	d := Desktop{Settings: filepath.Join(dir, "settings.json"), Policy: filepath.Join(dir, "policy.json"), Write: true}
	call := desktopClient(t, d, s.hosts)
	p := result{"name": "ssh", "host": s.config.Host, "port": s.config.Port, "user": s.config.Username}
	saved := call("create_profile", result{"revision": 0, "profile": p})
	expect(t, saved, "ok", true)
	id := saved["profileId"]
	policy, _ := json.Marshal(result{"profiles": []result{{"profileId": id, "authMode": "none", "allowedCommands": []string{"sample"}}}})
	if err := os.WriteFile(d.Policy, policy, 0600); err != nil {
		t.Fatal(err)
	}
	var sid any
	for range 7 {
		connected := call("connect", result{"profileId": id})
		expect(t, connected, "ok", true)
		sid = connected["sessionId"]
	}
	expect(t, call("list_sessions", result{}), "total", float64(7))
	command := func(sid any, text string) result {
		return call("exec", result{"sessionId": sid, "command": text, "requestId": "run"})
	}
	expect(t, command(sid, "denied"), "code", "DENIED")
	expect(t, command(sid, "sample"), "exitCode", float64(7))
	newSession := call("reconnect", result{"sessionId": sid})
	expect(t, newSession, "ok", true)
	expect(t, command(sid, "sample"), "code", "SESSION_CLOSED")
	expect(t, call("list_sessions", result{}), "total", float64(7))
	moved := call("update_profile", result{"profileId": id, "revision": 1, "patch": result{"host": "new.invalid"}})
	expect(t, moved, "authorized", false)
	expect(t, command(newSession["sessionId"], "sample"), "code", "SESSION_CLOSED")
	expect(t, call("list_sessions", result{}), "total", float64(0))
	if count.Load() != 1 {
		t.Fatal("unexpected execution")
	}
}

func TestDesktopAuth(t *testing.T) {
	pub, key, err := ed25519.GenerateKey(rand.Reader)
	if err != nil {
		t.Fatal(err)
	}
	expected, err := ssh.NewPublicKey(pub)
	if err != nil {
		t.Fatal(err)
	}
	secret := token()
	const env = "MITSHELL_FIXTURE_SECRET"
	t.Setenv(env, secret)
	cfg := &ssh.ServerConfig{
		PasswordCallback: func(_ ssh.ConnMetadata, password []byte) (*ssh.Permissions, error) {
			if string(password) == secret {
				return nil, nil
			}
			return nil, errors.New("denied")
		},
		PublicKeyCallback: func(_ ssh.ConnMetadata, pub ssh.PublicKey) (*ssh.Permissions, error) {
			if bytes.Equal(expected.Marshal(), pub.Marshal()) {
				return nil, nil
			}
			return nil, errors.New("denied")
		},
	}
	s, _ := authFixture(t, cfg)
	p := s.config
	try := func(want string) {
		t.Helper()
		client, code := dial(t.Context(), p, s.hosts)
		if client != nil {
			client.Close()
		}
		if code != want {
			t.Fatalf("auth returned %q, want %q", code, want)
		}
	}
	try("AUTH_FAILED")
	p.AuthMode = "password"
	p.PasswordEnv = env
	try("")
	t.Setenv(env, "wrong")
	try("AUTH_FAILED")
	t.Setenv(env, "")
	try("AUTH_FAILED")
	p.AuthMode = "privateKey"
	p.PasswordEnv = ""
	p.KeyFile = filepath.Join(t.TempDir(), "fixture")
	p.PassphraseEnv = env
	block, err := ssh.MarshalPrivateKeyWithPassphrase(key, "test", []byte(secret))
	if err != nil {
		t.Fatal(err)
	}
	if err = os.WriteFile(p.KeyFile, pem.EncodeToMemory(block), 0600); err != nil {
		t.Fatal(err)
	}
	try("AUTH_FAILED")
	t.Setenv(env, secret)
	try("")
}

func TestLocalLogSettingsArePrivate(t *testing.T) {
	p := map[string]any{"name": "sample", "group": "", "user": "demo", "host": "demo.invalid", "port": float64(22),
		"logging": map[string]any{"directory": `H:\logs`, "autoStart": true}}
	c := catalog{}
	if !validProfile(p) || c.describe(p)["profile"].(map[string]any)["logging"] != nil || p["logging"] == nil {
		t.Fatal("会话日志配置应保留在桌面端")
	}
}
