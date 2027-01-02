package prefs

import (
	"bytes"
	"encoding/json"
	"os"
	"path/filepath"
	"testing"
)

// 旧配置首次启动拆分，保留完整原件、空目录、名称与文件系统整理后的实际路径。
func TestSessionTreeMigration(t *testing.T) {
	root := t.TempDir()
	settings := filepath.Join(root, "settings.json")
	legacy := []byte(`{"schemaVersion":2,"revision":8,"global":{"theme":"xterm","sessionFolders":["空组"],"profiles":[{"group":"组\\开发","name":"主机","user":"demo","port":22,"host":"unit.invalid"}]}}`)
	if err := os.WriteFile(settings, legacy, 0600); err != nil {
		t.Fatal(err)
	}
	s := NewDirectoryStore(settings)
	if err := s.Migrate(); err != nil {
		t.Fatal(err)
	}
	old, err := os.ReadFile(settings + ".before-sessions.bak")
	if err != nil || !bytes.Equal(old, legacy) {
		t.Fatal("旧配置未保留", err)
	}
	data, err := os.ReadFile(settings)
	if err != nil || bytes.Contains(data, []byte("profiles")) || bytes.Contains(data, []byte("sessionFolders")) {
		t.Fatal("设置仍依赖内嵌会话", err)
	}
	if err := s.Migrate(); err != nil || s.Revision() != 9 {
		t.Fatal("重复迁移", err)
	}
	path := filepath.Join(root, "Sessions", "组", "开发", "主机.json")
	next := filepath.Join(root, "Sessions", "空组", "新名称.json")
	if err := os.Rename(path, next); err != nil {
		t.Fatal(err)
	}
	p := s.Load().Global["profiles"].([]any)[0].(map[string]any)
	if p["name"] != "新名称" || p["group"] != "空组" {
		t.Fatal("未使用当前路径")
	}
	r := s.Load()
	r.Global["profiles"] = []any{}
	if err := os.WriteFile(next, []byte("broken"), 0600); err != nil {
		t.Fatal(err)
	}
	if _, err := s.Save(r.Global); err == nil {
		t.Fatal("不能覆盖外部更改")
	}
	if !s.Load().ReadOnly {
		t.Fatal("损坏会话应阻止保存")
	}
}

// 文件名中的设备名、斜线和点不能逃出目录，文件夹冲突不能覆盖已有配置。
func TestSessionTreeSafety(t *testing.T) {
	root := t.TempDir()
	s := NewDirectoryStore(filepath.Join(root, "settings.json"))
	s.Load()
	names := []string{"..", "NUL", "../a:b", "100%", "A/B", "开发.", "Server"}
	rows := []any{}
	for _, name := range names {
		rows = append(rows, map[string]any{"name": name, "group": "..\\测试"})
	}
	if _, err := s.Save(map[string]any{"profiles": rows}); err != nil {
		t.Fatal(err)
	}
	r := s.Load()
	found := map[string]bool{}
	for _, entry := range r.Global["profiles"].([]any) {
		found[entry.(map[string]any)["name"].(string)] = true
	}
	for _, name := range names {
		if !found[name] {
			t.Fatal("名称不一致", name)
		}
	}
	rows = append(rows, map[string]any{"name": "server", "group": "..\\测试"})
	if _, err := s.Save(map[string]any{"profiles": rows}); err == nil {
		t.Fatal("未检测大小写冲突")
	}
	if _, err := s.Save(map[string]any{"profiles": []any{}}); err != nil {
		t.Fatal(err)
	}
	if r = s.Load(); r.ReadOnly || len(r.Global["profiles"].([]any)) != 0 {
		t.Fatal("空目录应正常加载")
	}
}

// 两个窗口共用旧位置，退出后复制到空目录；检查凭据、日志等文件从未离开原位置。
func TestDataLocation(t *testing.T) {
	base, dest := t.TempDir(), t.TempDir()
	a, err := OpenLocation(base)
	if err != nil {
		t.Fatal(err)
	}
	files := []string{"Keys/a.json", "Sessions/组/会话.json", "hostkeys/a", "logs/test.log", "credentials.json", "settings.json"}
	for _, name := range files {
		p := filepath.Join(base, name)
		if err := os.MkdirAll(filepath.Dir(p), 0700); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(p, []byte(name), 0600); err != nil {
			t.Fatal(err)
		}
	}
	// 模拟已经保存设置。
	save := func() error { return nil }
	if a.Schedule(filepath.Join(base, "Keys"), false, save) == nil {
		t.Fatal("不能嵌套迁移")
	}
	if err := a.Schedule(dest, false, save); err != nil {
		t.Fatal(err)
	}
	b, err := OpenLocation(base)
	if err != nil || b.Root != base {
		t.Fatal("运行期间切换目录", err)
	}
	a.Close()
	b.Close()
	c, err := OpenLocation(base)
	if err != nil {
		t.Fatal(err)
	}
	defer c.Close()
	if c.Root != dest || c.Pending != "" {
		t.Fatal("未切换", c.Notice)
	}
	for _, name := range files {
		for _, root := range []string{base, dest} {
			data, err := os.ReadFile(filepath.Join(root, name))
			if err != nil || string(data) != name {
				t.Fatal("复制失败", name, err)
			}
		}
	}
	if _, err := os.Stat(filepath.Join(dest, "location.json")); !os.IsNotExist(err) {
		t.Fatal("不应复制位置指针")
	}
}

// 目标在重启前变成非空目录时保留原数据。
func TestPendingConflict(t *testing.T) {
	base, dest := t.TempDir(), t.TempDir()
	l, err := OpenLocation(base)
	if err != nil {
		t.Fatal(err)
	}
	// 仅模拟设置提交成功。
	if err = l.Schedule(dest, false, func() error { return nil }); err != nil {
		t.Fatal(err)
	}
	l.Close()
	path := filepath.Join(dest, "settings.json")
	if err = os.WriteFile(path, []byte("{}"), 0600); err != nil {
		t.Fatal(err)
	}
	l, err = OpenLocation(base)
	if err != nil {
		t.Fatal(err)
	}
	defer l.Close()
	value, _ := os.ReadFile(path)
	if l.Root != base || l.Notice == "" || !json.Valid(value) || string(value) != "{}" {
		t.Fatal("目标文件被覆盖")
	}
}

// 已有数据目录仅在明确选择复用后生效，不合并原目录。
func TestReuseDirectory(t *testing.T) {
	base, other := t.TempDir(), t.TempDir()
	s := NewDirectoryStore(filepath.Join(other, "settings.json"))
	if _, err := s.Save(map[string]any{"theme": "white"}); err != nil {
		t.Fatal(err)
	}
	l, err := OpenLocation(base)
	if err != nil {
		t.Fatal(err)
	}
	// 模拟在当前目录提交全局设置。
	save := func() error { return nil }
	if l.Schedule(other, false, save) == nil {
		t.Fatal("不允许覆盖已有目录")
	}
	if err = l.Schedule(other, true, save); err != nil {
		t.Fatal(err)
	}
	l.Close()
	l, err = OpenLocation(base)
	if err != nil {
		t.Fatal(err)
	}
	defer l.Close()
	if l.Root != other || s.Load().Global["theme"] != "white" {
		t.Fatal("未复用既有目录")
	}
}

// 首次启动即可在资源管理器看到目录，后续保存不得轮换未知内容。
func TestEmptyDataAndBackup(t *testing.T) {
	root := t.TempDir()
	s := NewDirectoryStore(filepath.Join(root, "settings.json"))
	if err := s.Migrate(); err != nil {
		t.Fatal(err)
	}
	r := s.Load()
	if r.ReadOnly || r.Global == nil {
		t.Fatal("无法打开初始空目录")
	}
	for _, name := range []string{"a", "b", "c"} {
		if _, err := s.Save(map[string]any{"sessionFolders": []string{name}}); err != nil {
			t.Fatal(err)
		}
		r = s.Load()
		if r.ReadOnly {
			t.Fatal(r.Notice)
		}
	}
	foreign := filepath.Join(root, "Sessions.bak", "personal.json")
	if err := os.WriteFile(foreign, []byte("{}"), 0600); err != nil {
		t.Fatal(err)
	}
	if _, err := s.Save(map[string]any{}); err == nil {
		t.Fatal("不能覆盖用户文件")
	}
	if _, err := os.Stat(foreign); err != nil {
		t.Fatal(err)
	}
}

// 主配置缺失、只余旧版备份时，不能提前建立空 Sessions 覆盖回退结果。
func TestLegacyBackupWithoutPrimary(t *testing.T) {
	path := filepath.Join(t.TempDir(), "settings.json")
	legacy := []byte(`{"schemaVersion":2,"revision":5,"global":{"profiles":[{"name":"old","group":"","host":"example.invalid","port":22,"user":"demo"}]}}`)
	if err := os.WriteFile(path+".bak", legacy, 0600); err != nil {
		t.Fatal(err)
	}
	s := NewDirectoryStore(path)
	if err := s.Migrate(); err != nil {
		t.Fatal(err)
	}
	r := s.Load()
	if r.Notice == "" || r.ReadOnly || len(r.Global["profiles"].([]any)) != 1 {
		t.Fatal("旧会话未恢复")
	}
	if _, err := s.Save(r.Global); err != nil {
		t.Fatal(err)
	}
	if _, err := os.Stat(filepath.Join(s.sessionDir(), "old.json")); err != nil {
		t.Fatal(err)
	}
}

func TestSessionLogSettingsRoundTrip(t *testing.T) {
	path := filepath.Join(t.TempDir(), "settings.json")
	s := NewDirectoryStore(path)
	s.Load()
	opts := map[string]any{"autoStart": true, "mode": "text", "sizeMiB": 10, "directory": `H:\logs`, "filename": "%n_%t.log", "timestamp": true, "timeFormat": "[%a]"}
	rows := []any{
		map[string]any{"name": "old", "group": ""},
		map[string]any{"name": "new", "group": "", "logging": opts},
	}
	if _, err := s.Save(map[string]any{"profiles": rows, "sessionDefaults": map[string]any{"logging": opts}}); err != nil {
		t.Fatal(err)
	}
	loaded := NewDirectoryStore(path).Load().Global
	if loaded["sessionDefaults"].(map[string]any)["logging"].(map[string]any)["autoStart"] != true {
		t.Fatal("lost defaults")
	}
	entries := loaded["profiles"].([]any)
	if len(entries) != 2 {
		t.Fatal("lost profile")
	}
	for _, entry := range entries {
		p := entry.(map[string]any)
		if p["name"] == "old" && p["logging"] != nil {
			t.Fatal("changed old profile")
		}
		if p["name"] == "new" && p["logging"].(map[string]any)["directory"] != opts["directory"] {
			t.Fatal("lost logging")
		}
	}
}
