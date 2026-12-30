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
	"mitshell/internal/secrets"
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
