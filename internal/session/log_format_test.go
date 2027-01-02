package session

import (
	"os"
	"path/filepath"
	"testing"
	"time"
)

func TestSessionLogTemplate(t *testing.T) {
	id := logIdentity{"db/a:b", "demo", "host.example"}
	now := time.Date(2027, 1, 2, 3, 4, 5, 6000000, time.Local)
	if got := id.expand("[%a.%N #%l] %% %Y-%m-%d %h:%M:%s", now, 2, false); got != "[2027/1/2 03:04:05.006 #2] % 2027-01-02 03:04:05" {
		t.Fatal(got)
	}
	name, err := id.path("logs", "%n_%u_%{H}_%{h}_%Y-%m-%d_%t.log", now)
	if err != nil || name != filepath.Join("logs", "db_a_b_demo_host.example_host_2027-01-02_03-04-05.log") {
		t.Fatal(name, err)
	}
	opts := LogOptions{Mode: "text", Filename: "%n.log", SizeMiB: 1, Timestamp: true, TimeFormat: "[%l]"}
	for _, bad := range []string{"../test.log", `other\test.log`, "run.exe", "%q.log", "a:b.log"} {
		invalid := opts
		invalid.Filename = bad
		if invalid.valid() {
			t.Fatal("invalid filename accepted", bad)
		}
	}
	m := NewManager(filepath.Join(t.TempDir(), "hostkeys"))
	r := &remote{}
	r.record.identity = id
	m.active["a"] = r
	for _, dir := range []string{"", t.TempDir()} {
		opts.Directory = dir
		if dir == "" {
			dir = m.LogRoot()
		}
		file, err := m.StartLog("a", opts)
		if err != nil || file != filepath.Join(dir, "db_a_b.log") {
			t.Fatal(file, err)
		}
		r.record.capture("text", []byte("fir"))
		r.record.capture("text", []byte("st\r\n"))
		m.PauseLog("a", true)
		r.record.capture("text", []byte("skip"))
		m.PauseLog("a", false)
		r.record.capture("text", []byte("next"))
		if err := m.StopLog("a"); err != nil {
			t.Fatal(err)
		}
		if last, err := m.LogPath("a"); err != nil || last != file {
			t.Fatal(last, err)
		}
		second, err := m.StartLog("a", opts)
		if err != nil || second != filepath.Join(dir, "db_a_b-2.log") {
			t.Fatal(second, err)
		}
		r.record.log.limit = 5
		r.record.capture("text", []byte("more"))
		if err := m.StopLog("a"); err != nil {
			t.Fatal(err)
		}
		if last, err := m.LogPath("a"); err != nil || last != filepath.Join(dir, "db_a_b-3.log") {
			t.Fatal(last, err)
		}
		got, err := os.ReadFile(file)
		if err != nil || string(got) != "[1] first\n[2] next" {
			t.Fatal(string(got), err)
		}
	}
}
