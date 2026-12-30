package automation

import (
	"crypto/sha256"
	"encoding/json"
	"fmt"
	"net"
	"os"
	"path/filepath"
	"strconv"
	"testing"

	"golang.org/x/crypto/ssh"
	"mitshell/internal/prefs"
	"mitshell/internal/secrets"
	"strings"
)

type fixtureProtector struct{}

func (fixtureProtector) Seal(b []byte) ([]byte, error) { return b, nil }
func (fixtureProtector) Open(b []byte) ([]byte, error) { return b, nil }

func TestControlTools(t *testing.T) {
	d := Desktop{Control: true, Settings: filepath.Join(t.TempDir(), "settings.json")}
	call := desktopClient(t, d, "")
	expect(t, call("terminal_read", result{"windowId": "not-an-id"}), "code", "INVALID_INPUT")
	args := result{"terminalId": "ssh-" + token(), "windowId": "1-" + token(), "requestId": "r1", "command": "example", "continuous": true, "timeoutMs": 100}
	expect(t, call("terminal_exec", args), "code", "INVALID_INPUT")
	expect(t, call("terminal_open", result{"windowId": "1-" + token(), "profileId": token() + token(), "requestId": "r2"}), "code", "NOT_FOUND")
	// 共享游标是数字，独立 SSH 游标是字符串。数字必须通过验证并进入窗口路由。
	if r := call("terminal_read", result{"windowId": "0-" + token(), "terminalId": "ssh-" + token(), "cursor": 1}); r["code"] == "INVALID_INPUT" {
		t.Fatal("numeric cursor rejected")
	}
	d.Control = false
	expect(t, NewDesktop(d, "").control(t.Context(), "mitshell_list_windows", nil), "code", "DENIED")
}

func TestSavedLoginAndCredentialChanges(t *testing.T) {
	password := token()
	srv, _ := authFixture(t, &ssh.ServerConfig{PasswordCallback: func(_ ssh.ConnMetadata, b []byte) (*ssh.Permissions, error) {
		if string(b) == password {
			return nil, nil
		}
		return nil, fmt.Errorf("denied")
	}})
	dir := t.TempDir()
	vault := secrets.NewStore(filepath.Join(dir, "credentials.json"), fixtureProtector{})
	d := Desktop{Write: true, Secrets: vault, Policy: filepath.Join(dir, "policy.json"), Settings: filepath.Join(dir, "settings.json")}
	call := desktopClient(t, d, "")
	p := result{"name": "test", "group": "g", "host": srv.config.Host, "port": srv.config.Port, "user": "demo"}
	created := call("create_profile", result{"revision": 0, "profile": p})
	expect(t, created, "ok", true)
	id := created["profileId"]
	connect := func() result { return call("connect", result{"profileId": id}) }
	expect(t, connect(), "code", "DENIED")
	policy, _ := json.Marshal(result{"profiles": []result{{"profileId": id, "authMode": "saved", "allowedCommands": []string{"sample"}}}})
	if err := os.WriteFile(d.Policy, policy, 0600); err != nil {
		t.Fatal(err)
	}
	expect(t, connect(), "code", "CREDENTIAL_REQUIRED")
	if err := vault.Save("g/test", secrets.Value{Method: secrets.Password, Password: password}); err != nil {
		t.Fatal(err)
	}
	expect(t, connect(), "code", "HOST_KEY_REQUIRED")
	raw, err := os.ReadFile(srv.hosts)
	if err != nil {
		t.Fatal(err)
	}
	_, _, key, _, _, err := ssh.ParseKnownHosts(raw)
	if err != nil {
		t.Fatal(err)
	}
	addr := net.JoinHostPort(srv.config.Host, strconv.Itoa(srv.config.Port))
	pins := filepath.Join(dir, "hostkeys")
	if err = os.Mkdir(pins, 0700); err != nil {
		t.Fatal(err)
	}
	path := filepath.Join(pins, fmt.Sprintf("%x", sha256.Sum256([]byte(addr))))
	pin := func(s string) {
		if err := os.WriteFile(path, []byte(s), 0600); err != nil {
			t.Fatal(err)
		}
	}
	pin("wrong")
	expect(t, connect(), "code", "HOST_KEY_CHANGED")
	pin(key.Type() + " " + ssh.FingerprintSHA256(key))
	c := connect()
	expect(t, c, "ok", true)
	expect(t, call("exec", result{"sessionId": c["sessionId"], "requestId": "r", "command": "sample"}), "exitCode", float64(7))
	moved := call("update_profile", result{"revision": 1, "profileId": id, "patch": result{"name": "renamed"}})
	expect(t, moved, "authorized", false)
	check := func(key string, found bool) {
		v, err := vault.Load(key)
		if err != nil || v.Found != found {
			t.Fatalf("credential state: %v", err)
		}
	}
	check("g/test", false)
	check("g/renamed", true)
	expect(t, call("list_sessions", result{}), "total", float64(0))
	updated := call("update_profile", result{"revision": 2, "profileId": moved["profileId"], "patch": result{"host": "other.invalid"}})
	expect(t, updated, "ok", true)
	check("g/renamed", false)
	if err := vault.Save("g/renamed", secrets.Value{Method: secrets.Password, Password: password}); err != nil {
		t.Fatal(err)
	}
	expect(t, call("delete_profile", result{"revision": 3, "profileId": updated["profileId"], "confirm": true}), "ok", true)
	check("g/renamed", false)
}

func TestDesktopRightsAndAudit(t *testing.T) {
	dir := t.TempDir()
	d := Desktop{Control: true, Write: true, Settings: filepath.Join(dir, "settings.json"), Policy: filepath.Join(dir, "policy.json")}
	call := desktopClient(t, d, "")
	p := result{"group": "", "name": "private-alias", "host": "server.invalid", "user": "demo", "port": 22}
	created := call("create_profile", result{"revision": 0, "profile": p})
	expect(t, created, "ok", true)
	id := created["profileId"].(string)
	raw, _ := json.Marshal(result{"profiles": []result{{"profileId": id, "authMode": "saved", "allowedCommands": []string{"private-command"}}}})
	if err := os.WriteFile(d.Policy, raw, 0600); err != nil {
		t.Fatal(err)
	}
	store := prefs.NewDirectoryStore(d.Settings)
	global := store.Load().Global
	policy, _ := prefs.Permissions(global)
	policy.Catalog = "read"
	policy.Rules = []prefs.AIRule{{Target: prefs.AITarget{Name: "private-alias", Host: "server.invalid", User: "demo", Port: 22}, Rights: prefs.AIRights{Open: "deny", Share: "off", Independent: true, Saved: false}}}
	save := func() {
		global["aiPermissions"] = policy
		if _, err := store.Save(global); err != nil {
			t.Fatal(err)
		}
	}
	save()
	expect(t, call("get_profile", result{"profileId": id}), "authorized", false)
	expect(t, call("delete_profile", result{"profileId": id, "revision": 2, "confirm": true}), "code", "DENIED")
	expect(t, call("connect", result{"profileId": id}), "code", "DENIED")
	expect(t, call("terminal_open", result{"windowId": "1-" + token(), "profileId": id, "requestId": "r"}), "code", "DENIED")
	policy.Rules[0].Rights.Saved = true
	policy.Rules[0].Rights.Independent = false
	save()
	expect(t, call("get_profile", result{"profileId": id}), "authorized", false)
	policy.Rules[0].Target.Port = 2222
	save()
	expect(t, call("get_profile", result{"profileId": id}), "authorized", true)
	policy.Catalog = "off"
	save()
	for _, tool := range []string{"list_profiles", "list_sessions", "get_settings"} {
		expect(t, call(tool, result{}), "code", "DENIED")
	}
	expect(t, call("update_settings", result{"revision": 5, "patch": result{"aiPermissions": result{}}}), "code", "INVALID_INPUT")
	events, e := prefs.RecentAI(dir)
	if e != nil || len(events) < 10 || events[0].Caller == "" || events[0].Result != "INVALID_INPUT" {
		t.Fatalf("audit events %d: %v", len(events), e)
	}
	raw, _ = json.Marshal(events)
	for _, s := range []string{"private-alias", "server.invalid", "private-command", id} {
		if strings.Contains(string(raw), s) {
			t.Fatal("sensitive data in audit")
		}
	}
}
