package transfer

import (
	"bytes"
	"os"
	"path/filepath"
	"testing"
)

// TestLocalViewRoundTrip 通过回环 SFTP 验证双栏文件及文件夹传输、重名保护和目录切换。
func TestLocalViewRoundTrip(t *testing.T) {
	ctx := t.Context()
	m := fileFixture(t, true)
	var v LocalView
	dir := t.TempDir()
	src := []byte("hello\x00world")
	if err := os.WriteFile(filepath.Join(dir, "说明.txt"), src, 0600); err != nil {
		t.Fatal(err)
	}
	if err := os.Mkdir(filepath.Join(dir, "空目录"), 0700); err != nil {
		t.Fatal(err)
	}
	if err := os.Mkdir(filepath.Join(dir, "下载"), 0700); err != nil {
		t.Fatal(err)
	}
	list, err := v.Browse(ctx, "original", "", "choose", "", dir)
	if err != nil || len(list.Entries) != 3 || !list.Entries[0].Directory {
		t.Fatal(list, err)
	}
	r := ItemRequest{Token: list.Token, Remote: "/", Name: "说明.txt", Upload: true, Job: "1"}
	if _, err = v.Transfer(ctx, m, "original", r, nil); err != nil {
		t.Fatal(err)
	}
	r.Name, r.Folder = "空目录", true
	if _, err = v.Transfer(ctx, m, "original", r, nil); err != nil {
		t.Fatal(err)
	}
	list, err = v.Browse(ctx, "original", list.Token, "enter", "下载", "")
	if err != nil {
		t.Fatal(err)
	}
	r.Upload = false
	if _, err = v.Transfer(ctx, m, "original", r, nil); err == nil {
		t.Fatal("stale directory accepted")
	}
	r.Token = list.Token
	if _, err = v.Transfer(ctx, m, "original", r, nil); err != nil {
		t.Fatal(err)
	}
	if info, err := os.Stat(filepath.Join(list.Path, "空目录")); err != nil || !info.IsDir() {
		t.Fatal("directory missing", err)
	}
	r.Name, r.Folder = "说明.txt", false
	if _, err = v.Transfer(ctx, m, "original", r, nil); err != nil {
		t.Fatal(err)
	}
	if _, err = v.Transfer(ctx, m, "original", r, nil); err == nil {
		t.Fatal("overwrote existing file")
	}
	if got, err := os.ReadFile(filepath.Join(list.Path, r.Name)); err != nil || !bytes.Equal(src, got) {
		t.Fatal("data mismatch", err)
	}
	if parent, err := v.Browse(ctx, "original", list.Token, "up", "", ""); err != nil || parent.Path != dir {
		t.Fatal(parent, err)
	}
}

// TestLocalViewScope 拒绝跨会话复用、路径拼接和未列出的上传对象。
func TestLocalViewScope(t *testing.T) {
	ctx := t.Context()
	var v LocalView
	dir := t.TempDir()
	list, err := v.Browse(ctx, "original", "", "choose", "", dir)
	if err != nil {
		t.Fatal(err)
	}
	if _, err = v.Browse(ctx, "other", list.Token, "refresh", "", ""); err == nil {
		t.Fatal("wrong session")
	}
	if _, err = v.Browse(ctx, "original", list.Token, "enter", "..", ""); err == nil {
		t.Fatal("invalid child")
	}
	if err = os.WriteFile(filepath.Join(dir, "new"), []byte("test"), 0600); err != nil {
		t.Fatal(err)
	}
	for _, name := range []string{"../escape", "C:\\escape", "new"} {
		if _, err = v.Transfer(ctx, nil, "original", ItemRequest{Token: list.Token, Remote: "/", Name: name, Upload: true, Job: "1"}, nil); err == nil {
			t.Fatal(name)
		}
	}
}
