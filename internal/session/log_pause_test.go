package session

import (
	"os"
	"path/filepath"
	"testing"
)

func TestPauseLog(t *testing.T) {
	m := NewManager(filepath.Join(t.TempDir(), "hostkeys"))
	r := &remote{}
	m.active["a"] = r
	if _, err := m.StartLog("a", logOptions("text")); err != nil {
		t.Fatal(err)
	}
	for i, chunk := range []string{"first", "skip", "last"} {
		if err := m.PauseLog("a", i == 1); err != nil {
			t.Fatal(err)
		}
		r.record.capture("text", []byte(chunk))
	}
	if err := m.StopLog("a"); err != nil {
		t.Fatal(err)
	}
	name, err := m.LogPath("a")
	if err != nil {
		t.Fatal(err)
	}
	data, err := os.ReadFile(name)
	if err != nil || string(data) != "firstlast" {
		t.Fatal(string(data), err)
	}
}
