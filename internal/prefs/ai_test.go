package prefs

import (
	"bytes"
	"encoding/json"
	"os"
	"path/filepath"
	"testing"
)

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
