package prefs

import (
	"bytes"
	"encoding/json"
	"os"
	"path/filepath"
	"testing"
)

// 旧权限无持续字段时不能自动升级，单独规则只影响匹配的目标。
func TestContinuousAndTimeout(t *testing.T) {
	legacy := map[string]any{"open": "ask", "share": "write", "independent": true, "saved": true, "close": false}
	row := AITarget{Name: "demo", Host: "unit.invalid", Port: 22, User: "tester"}
	grant := AIRights{Open: "ask", Share: "write", Continuous: true}
	policy := map[string]any{"catalog": "read", "defaults": legacy, "rules": []AIRule{{Target: row, Rights: grant}}}
	path := filepath.Join(t.TempDir(), "settings.json")
	// 模拟跨窗口更新当前超时与权限。
	read := func(seconds any) AIState {
		t.Helper()
		raw, err := json.Marshal(File{SchemaVersion: 3, Global: map[string]any{"aiPermissions": policy, "aiEnabled": true, "aiTimeout": seconds}})
		if err != nil {
			t.Fatal(err)
		}
		if err = os.WriteFile(path, raw, 0600); err != nil {
			t.Fatal(err)
		}
		state, err := ReadAIState(path)
		if err != nil {
			t.Fatal(err)
		}
		return state
	}
	p := read(12).Permissions
	if p.Defaults.Continuous || !p.For(row).Continuous {
		t.Fatal("wrong scope")
	}
	row.Port++
	if p.For(row).Continuous {
		t.Fatal("endpoint changed")
	}
	for _, n := range []int{1, 12, 300} {
		if read(n).Timeout != n {
			t.Fatal(n)
		}
	}
	for _, n := range []any{0, 1.5, 301, "12", nil} {
		if read(n).Timeout != 30 {
			t.Fatal(n)
		}
	}
	legacy["continuous"] = "true"
	if _, err := Permissions(map[string]any{"aiPermissions": policy}); err == nil {
		t.Fatal("invalid permission")
	}
}

// 核对审计轮转以及权限默认值。
func TestAIAuditAndPermissions(t *testing.T) {
	dir := t.TempDir()
	p, e := Permissions(nil)
	if e != nil || p.Defaults.Open != "ask" || p.Defaults.Close {
		t.Fatal("unsafe defaults")
	}
	p.Defaults.Open = "allow"
	if _, e := Permissions(map[string]any{"aiPermissions": p}); e == nil {
		t.Fatal("global auto open allowed")
	}
	path := filepath.Join(dir, "settings.json")
	if _, e := ReadAIState(path); e == nil {
		t.Fatal("missing state")
	}
	raw, _ := json.Marshal(File{SchemaVersion: 3, Global: map[string]any{"aiEnabled": true}})
	if e := os.WriteFile(path, raw, 0600); e != nil {
		t.Fatal(e)
	}
	if state, e := ReadAIState(path); e != nil || !state.Enabled {
		t.Fatal("policy reload", e)
	}
	if Audit(dir, "", "", "share", "private text") == nil {
		t.Fatal("raw audit accepted")
	}
	for i := 0; i < 2; i++ {
		if err := os.WriteFile(filepath.Join(dir, "ai-audit.jsonl"), bytes.Repeat([]byte{'\n'}, auditSize), 0600); err != nil {
			t.Fatal(err)
		}
		if err := Audit(dir, "client", "id", "share", "read"); err != nil {
			t.Fatal(err)
		}
	}
	for i := 0; i < 201; i++ {
		if err := Audit(dir, "", "id", "revoke", "off"); err != nil {
			t.Fatal(err)
		}
	}
	list, e := RecentAI(dir)
	if e != nil || len(list) != 200 || list[0].Action != "revoke" {
		t.Fatal("bounded audit", e)
	}
}
