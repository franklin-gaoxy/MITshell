package prefs

import (
	"os"
	"path/filepath"
	"testing"
)

func TestMigrationAndRecovery(t *testing.T) {
	path := filepath.Join(t.TempDir(), "settings.json")
	original := []byte(`{"schemaVersion":1,"revision":12,"global":{"profiles":[{"name":"test"}],"theme":"paper","quickGroups":[],"extra":true}}`)
	if err := os.WriteFile(path, original, 0600); err != nil {
		t.Fatal(err)
	}
	s := NewStore(path)
	r := s.Load()
	if r.ReadOnly || r.Global["theme"] != "paper" {
		t.Fatal("legacy load")
	}
	r.Global["logging"] = map[string]any{"sizeMiB": 10}
	f, err := s.Save(r.Global)
	if err != nil || f.Revision != 13 || f.SchemaVersion != 2 {
		t.Fatal(err)
	}
	if _, err := s.Save(r.Global); err != nil {
		t.Fatal(err)
	}
	backup, err := os.ReadFile(path + ".v1.bak")
	if err != nil || string(backup) != string(original) {
		t.Fatal("legacy backup lost")
	}
	if err := os.WriteFile(path, []byte("incomplete"), 0600); err != nil {
		t.Fatal(err)
	}
	restored := s.Load()
	if restored.Notice == "" || restored.Global["extra"] != true || restored.Global["profiles"] == nil || restored.Global["logging"] == nil {
		t.Fatal("backup fallback")
	}
	if _, err := s.Save(restored.Global); err != nil {
		t.Fatal(err)
	}
	data, err := os.ReadFile(path + ".corrupt")
	if err != nil || string(data) != "incomplete" {
		t.Fatal("damaged file lost")
	}
}

func TestSaveLock(t *testing.T) {
	path := filepath.Join(t.TempDir(), "settings.json")
	lock, err := os.OpenFile(path+".lock", os.O_CREATE|os.O_RDWR, 0600)
	if err != nil {
		t.Fatal(err)
	}
	defer lock.Close()
	if err := lockFile(lock); err != nil {
		t.Fatal(err)
	}
	if _, err := NewStore(path).Save(nil); err == nil {
		t.Fatal("concurrent commit")
	}
	lock.Close()
	if _, err := NewStore(path).Save(nil); err != nil {
		t.Fatal(err)
	}
}
