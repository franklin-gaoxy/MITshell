package transfer

import (
	"context"
	"os"
	"path/filepath"
	"testing"

	"github.com/pkg/sftp"
)

// TestRemoteBatch 在内存 SFTP 中验证混合下载、移动、确认边界和递归删除不跟随外部链接。
func TestRemoteBatch(t *testing.T) {
	m := fileFixture(t, true)
	ctx := context.Background()
	local := t.TempDir()
	src := filepath.Join(local, "文档")
	if err := os.MkdirAll(filepath.Join(src, "子目录"), 0700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(src, "子目录", "text"), []byte("test"), 0600); err != nil {
		t.Fatal(err)
	}
	if _, err := m.TransferFolder(ctx, "original", "/", src, true, nil); err != nil {
		t.Fatal(err)
	}
	file := filepath.Join(local, "file")
	if err := os.WriteFile(file, []byte("data"), 0600); err != nil {
		t.Fatal(err)
	}
	if err := m.UploadFile(ctx, "original", "/", file, nil); err != nil {
		t.Fatal(err)
	}
	items := []BatchItem{{"file", false}, {"文档", true}}
	b := FileBatch{Dir: "/", Items: items, Action: "download"}
	dst := t.TempDir()
	// 不允许在部分成功时悄悄丢弃错误。
	check := func(ok, failed int) {
		t.Helper()
		res, err := m.BatchRemote(ctx, "original", b, dst, nil)
		if err != nil || res.Done != ok || len(res.Errors) != failed || res.Canceled {
			t.Fatalf("%s: %+v %v", b.Action, res, err)
		}
	}
	check(2, 0)
	for _, name := range []string{"file", "文档/子目录/text"} {
		if _, err := os.Stat(filepath.Join(dst, name)); err != nil {
			t.Fatal(err)
		}
	}
	check(0, 2)
	b.Action = "delete"
	if _, err := m.BatchRemote(ctx, "original", b, dst, nil); err == nil {
		t.Fatal("未确认删除")
	}
	if err := m.ChangeRemote(ctx, "original", "mkdir", "/", "", "目标"); err != nil {
		t.Fatal(err)
	}
	b.Action, b.Target = "move", "/目标"
	check(2, 0)
	// 链接指向选区外的文件，删除文件夹只应解除链接。
	if err := m.UploadFile(ctx, "original", "/", file, nil); err != nil {
		t.Fatal(err)
	}
	if err := m.withFiles(ctx, "original", func(c *sftp.Client) error { return c.Symlink("/file", "/目标/文档/link") }); err != nil {
		t.Fatal(err)
	}
	b.Dir, b.Action, b.Confirmed = "/目标", "delete", true
	stop, cancel := context.WithCancel(ctx)
	cancel()
	if res, err := m.BatchRemote(stop, "original", b, dst, nil); err != nil || !res.Canceled || res.Done != 0 {
		t.Fatalf("取消后仍操作: %+v %v", res, err)
	}
	b.Items = []BatchItem{{"file", false}, {"../file", false}}
	if _, err := m.BatchRemote(ctx, "original", b, dst, nil); err == nil {
		t.Fatal("跨目录删除")
	}
	b.Items = []BatchItem{{"文档", false}}
	check(0, 1)
	b.Items = append(items, BatchItem{"缺失", false})
	check(2, 1)
	list, err := m.ListRemote(ctx, "original", "/目标")
	if err != nil || len(list.Entries) != 0 {
		t.Fatalf("%+v %v", list, err)
	}
	if err := m.DownloadFile(ctx, "original", "/file", filepath.Join(dst, "outside"), nil); err != nil {
		t.Fatal("波及选区外的对象", err)
	}
}
