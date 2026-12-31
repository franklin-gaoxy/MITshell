package automation

import (
	"crypto/sha256"
	"fmt"
	"net"
	"os"
	"path/filepath"
	"strconv"
	"testing"

	"golang.org/x/crypto/ssh"
	"mitshell/internal/prefs"
	"mitshell/internal/secrets"
)

// TestSettingsGrants 用回环 SSH、隔离凭据库和真实 MCP 调用验证无参数模式的授权与撤销。
func TestSettingsGrants(t *testing.T) {
	password := token()
	// 只接受本次测试生成的临时凭据。
	srv, _ := authFixture(t, &ssh.ServerConfig{PasswordCallback: func(_ ssh.ConnMetadata, b []byte) (*ssh.Permissions, error) {
		if string(b) != password {
			return nil, fmt.Errorf("denied")
		}
		return nil, nil
	}})
	dir := t.TempDir()
	vault := secrets.NewStore(filepath.Join(dir, "credentials.json"), fixtureProtector{})
	prompted := 0
	// 模拟用户拒绝写入，验证旧配置不会自动获得权限。
	confirm := func(string) bool { prompted++; return false }
	d := Desktop{Settings: filepath.Join(dir, "settings.json"), Secrets: vault, FromSettings: true, Control: true, Write: true, Confirm: confirm}
	store := prefs.NewDirectoryStore(d.Settings)
	_ = store.Load()
	target := prefs.AITarget{Group: "g", Name: "test", Host: srv.config.Host, Port: srv.config.Port, User: "demo"}
	p := map[string]any{"group": "g", "name": "test", "host": target.Host, "user": "demo", "port": float64(target.Port)}
	id := profileID(p)
	policy, _ := prefs.Permissions(nil)
	global := map[string]any{"profiles": []any{p}}
	// 模拟设置页保存，已有客户端应当看到最新版本。
	save := func() {
		global["aiPermissions"] = policy
		if _, err := store.Save(global); err != nil {
			t.Fatal(err)
		}
	}
	save()
	call := desktopClient(t, d, "")
	lookup := result{"profileId": id}
	expect(t, call("get_profile", lookup), "authorized", false)
	expect(t, call("connect", lookup), "code", "DENIED")
	expect(t, call("list_profiles", result{}), "writable", false)
	policy.Catalog = "ask"
	policy.Rules = []prefs.AIRule{{Target: target, Rights: policy.Defaults}}
	policy.Rules[0].Rights.Commands = "sample\n\n"
	save()
	details := call("get_profile", lookup)
	expect(t, details, "authorized", true)
	if fmt.Sprint(details["allowedCommands"]) != "[sample]" {
		t.Fatal("wrong grants")
	}
	expect(t, call("delete_profile", result{"profileId": id, "revision": details["revision"], "confirm": true}), "code", "DENIED")
	if prompted != 1 {
		t.Fatal("confirmation missing")
	}
	expect(t, call("connect", lookup), "code", "CREDENTIAL_REQUIRED")
	if err := vault.Save("g/test", secrets.Value{Method: secrets.Password, Password: password}); err != nil {
		t.Fatal(err)
	}
	expect(t, call("connect", lookup), "code", "HOST_KEY_REQUIRED")
	raw, err := os.ReadFile(srv.hosts)
	if err != nil {
		t.Fatal(err)
	}
	_, _, key, _, _, err := ssh.ParseKnownHosts(raw)
	if err != nil {
		t.Fatal(err)
	}
	pins := filepath.Join(dir, "hostkeys")
	if err = os.MkdirAll(pins, 0700); err != nil {
		t.Fatal(err)
	}
	addr := net.JoinHostPort(target.Host, strconv.Itoa(target.Port))
	pin := filepath.Join(pins, fmt.Sprintf("%x", sha256.Sum256([]byte(addr))))
	if err = os.WriteFile(pin, []byte(key.Type()+" "+ssh.FingerprintSHA256(key)), 0600); err != nil {
		t.Fatal(err)
	}
	conn := call("connect", lookup)
	expect(t, conn, "ok", true)
	exec := result{"sessionId": conn["sessionId"], "requestId": "job", "command": "sample extra"}
	expect(t, call("exec", exec), "code", "DENIED")
	exec["command"] = "sample"
	expect(t, call("exec", exec), "exitCode", float64(7))
	policy.Rules[0].Rights.Commands = ""
	save()
	expect(t, call("get_profile", lookup), "authorized", false)
	expect(t, call("exec", exec), "code", "SESSION_CLOSED")
	policy.Defaults.Commands = "sample"
	if _, err = prefs.Permissions(map[string]any{"aiPermissions": policy}); err == nil {
		t.Fatal("global SSH commands accepted")
	}
}
