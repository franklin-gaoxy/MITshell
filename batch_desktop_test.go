//go:build desktop && windows

package main

import (
	"bytes"
	"mitshell/internal/prefs"
	"mitshell/internal/protect"
	"mitshell/internal/secrets"
	"os"
	"path/filepath"
	"testing"
)

// 仅在临时目录用测试值验证桌面绑定、DPAPI 和多窗口版本冲突，不连接 SSH。
func TestDesktopBatchPreferences(t *testing.T) {
	dir := t.TempDir()
	settings := filepath.Join(dir, "settings.json")
	credentials := filepath.Join(dir, "credentials.json")
	bridge := &Bridge{
		prefs:   prefs.NewDirectoryStore(settings),
		secrets: secrets.NewStore(credentials, protect.NewDPAPI("MITshell batch test")),
	}
	bridge.LoadPreferences()
	const password = "temporary-test-value"
	// 使用与 JSON 解码一致的字段类型。
	row := func(ip string) any {
		return map[string]any{"name": ip, "host": ip, "user": "demo", "group": "test", "port": float64(22)}
	}
	global := map[string]any{"profiles": []any{row("192.0.2.1"), row("192.0.2.2")}}
	if err := bridge.SaveBatchPreferences(global, 2, password); err != nil {
		t.Fatal(err)
	}
	for _, path := range []string{settings, credentials} {
		raw, err := os.ReadFile(path)
		if err != nil || bytes.Contains(raw, []byte(password)) {
			t.Fatal("missing file or password in plain text")
		}
	}
	for _, key := range []string{"test/192.0.2.1", "test/192.0.2.2"} {
		got, err := bridge.LoadSecret(key)
		if err != nil || !got.Found || got.Value.Password != password {
			t.Fatal("incorrect credential")
		}
	}
	other := prefs.NewDirectoryStore(settings)
	newer := other.Load().Global
	newer["fontSize"] = 18
	if _, err := other.Save(newer); err != nil {
		t.Fatal(err)
	}
	global["profiles"] = append(global["profiles"].([]any), row("192.0.2.3"))
	if err := bridge.SaveBatchPreferences(global, 1, password); err == nil {
		t.Fatal("expected version conflict")
	}
	got, err := bridge.LoadSecret("test/192.0.2.3")
	if err != nil || got.Found || len(other.Load().Global["profiles"].([]any)) != 2 {
		t.Fatal("stale writer affected profiles or credentials")
	}
	// 已过期的管理器无法移动或删除其他窗口保存的凭据。
	moved := row("192.0.2.1").(map[string]any)
	moved["group"] = "test\\sub"
	global["profiles"] = []any{moved}
	changes := []secrets.KeyChange{
		{From: "test/192.0.2.1", To: "test\\sub/192.0.2.1"},
		{From: "test/192.0.2.2"},
	}
	if bridge.SaveCatalogPreferences(global, changes) == nil {
		t.Fatal("应拒绝过期的目录变更")
	}
	for _, change := range changes {
		got, err := bridge.LoadSecret(change.From)
		if err != nil || !got.Found || got.Value.Password != password {
			t.Fatal("冲突后应保留旧凭据")
		}
	}
	global = bridge.LoadPreferences().Global
	global["profiles"] = []any{moved}
	if err := bridge.SaveCatalogPreferences(global, changes); err != nil {
		t.Fatal(err)
	}
	got, err = bridge.LoadSecret(changes[0].To)
	if err != nil || !got.Found || got.Value.Password != password {
		t.Fatal("迁移后无法解密凭据")
	}
	for _, change := range changes {
		if got, err := bridge.LoadSecret(change.From); err != nil || got.Found {
			t.Fatal("旧凭据未移除")
		}
	}
}

func TestDesktopProfilePassword(t *testing.T) {
	dir := t.TempDir()
	open := func() *Bridge {
		b := &Bridge{prefs: prefs.NewDirectoryStore(filepath.Join(dir, "settings.json")), secrets: secrets.NewStore(filepath.Join(dir, "credentials.json"), protect.NewDPAPI("MITshell session test"))}
		b.LoadPreferences()
		return b
	}
	b := open()
	const password = "temporary-only-value"
	row := map[string]any{"name": "demo", "host": "demo.invalid", "user": "test", "group": "", "port": float64(22),
		"keepAlive": map[string]any{"ssh": true, "interval": float64(60), "idle": false, "idleInterval": float64(60), "text": "", "tcp": false}}
	global := map[string]any{"profiles": []any{row}}
	if err := b.SaveSessionPassword(global, 0, "", password); err != nil {
		t.Fatal(err)
	}
	for _, file := range []string{"settings.json", "credentials.json", filepath.Join("Sessions", "demo.json")} {
		raw, err := os.ReadFile(filepath.Join(dir, file))
		if err != nil || bytes.Contains(raw, []byte(password)) {
			t.Fatal("配置缺失或含明文密码")
		}
	}
	reopened := open()
	saved, err := reopened.LoadSecret("/demo")
	if err != nil || !saved.Found || saved.Value.Password != password {
		t.Fatal("无法读取加密凭据")
	}
	loaded := reopened.LoadPreferences().Global
	data := loaded["profiles"].([]any)[0].(map[string]any)
	if data["keepAlive"].(map[string]any)["interval"] != float64(60) {
		t.Fatal("保活未保存")
	}
	if err := reopened.SaveSessionPassword(loaded, 0, "/demo", "replacement"); err != nil {
		t.Fatal(err)
	}
	if b.SaveSessionPassword(global, 0, "/demo", "conflict") == nil {
		t.Fatal("未拦截过期窗口")
	}
	saved, err = reopened.LoadSecret("/demo")
	if err != nil || saved.Value.Password != "replacement" {
		t.Fatal("冲突后未恢复最近一次保存")
	}
}
