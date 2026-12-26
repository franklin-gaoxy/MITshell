package session

import (
	"bytes"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
	"unicode/utf8"
)

func logOptions(mode string) LogOptions {
	return LogOptions{Mode: mode, Folder: "演示", Prefix: "test", SizeMiB: 1}
}

func TestLogRotationFailureAndExpiry(t *testing.T) {
	m := NewManager(filepath.Join(t.TempDir(), "hostkeys"))
	r := &remote{}
	m.active["a"] = r
	bad := logOptions("text")
	bad.Folder = "../external"
	if _, err := m.StartLog("a", bad); err == nil {
		t.Fatal("accepted traversal")
	}
	base, err := m.StartLog("a", logOptions("text"))
	if err != nil {
		t.Fatal(err)
	}
	if _, err := m.StartLog("a", logOptions("raw")); err == nil {
		t.Fatal("duplicate recording")
	}
	r.record.log.limit = 7
	for _, chunk := range []string{"\x1b[3", "1m中", "文\x1b]0;discard", "\x1b", "\\\r", "\n下一行\t!\x1b[0m"} {
		r.record.capture("text", []byte(chunk))
	}
	if err := m.StopLog("a"); err != nil {
		t.Fatal(err)
	}
	files, _ := filepath.Glob(base + "-*.txt")
	var got string
	for _, f := range files {
		data, err := os.ReadFile(f)
		if err != nil || !utf8.Valid(data) || len(data) > 7 {
			t.Fatal("bad rotation", err)
		}
		got += string(data)
	}
	if got != "中文\n下一行\t!" || len(files) < 2 {
		t.Fatalf("transcript %q", got)
	}
	dir := filepath.Dir(base)
	old := time.Now().Add(-48 * time.Hour)
	if err := os.Chtimes(files[0], old, old); err != nil {
		t.Fatal(err)
	}
	unrelated := filepath.Join(dir, "notes.txt")
	os.WriteFile(unrelated, []byte("keep"), 0600)
	os.Chtimes(unrelated, old, old)
	opts := logOptions("raw")
	opts.Days = 1
	if _, err := m.StartLog("a", opts); err != nil {
		t.Fatal(err)
	}
	if _, err := os.Stat(files[0]); !os.IsNotExist(err) {
		t.Fatal("expired log retained")
	}
	for _, p := range []string{unrelated, files[1]} {
		if _, err := os.Stat(p); err != nil {
			t.Fatal(err)
		}
	}
	failed := 0
	r.record.fail = func() { failed++ }
	f := r.record.log.file
	f.Close()
	r.record.capture("raw", []byte("x"))
	r.record.capture("raw", []byte("y"))
	if failed != 1 || r.record.log != nil {
		t.Fatal("write failure not isolated")
	}
	if _, err := os.Stat(f.Name()); err != nil {
		t.Fatal("partial missing")
	}
}

func TestReadableTimestamps(t *testing.T) {
	var s plainText
	data := string(s.filter([]byte("one"), true)) + string(s.filter([]byte(" more\r\ntwo"), true))
	if strings.Count(data, "] ") != 2 || !strings.Contains(data, "one more\n[") {
		t.Fatal(data)
	}
}

func TestLogAbruptExit(t *testing.T) {
	dir := t.TempDir()
	m := NewManager(filepath.Join(dir, "hostkeys"))
	m.active["a"] = &remote{}
	path, err := m.StartLog("a", logOptions("raw"))
	if err != nil {
		t.Fatal(err)
	}
	r := &m.active["a"].record
	input := bytes.Repeat([]byte{0, 0xff, 27, 10}, 300000)
	r.capture("raw", input)
	// Simulate the OS closing an unfinished file without a clean finalization.
	r.log.file.Close()
	one, err := os.ReadFile(path + "-000001.bin")
	if err != nil {
		t.Fatal(err)
	}
	two, err := os.ReadFile(path + "-000002.bin.partial")
	if err != nil || !bytes.Equal(append(one, two...), input) {
		t.Fatal("partial data lost")
	}
	next := NewManager(filepath.Join(dir, "hostkeys"))
	next.active["a"] = &remote{}
	fresh, err := next.StartLog("a", logOptions("raw"))
	if err != nil || fresh == path {
		t.Fatal("reopened prior log")
	}
	next.StopLog("a")
}
