package transfer

import (
	"context"
	"os"
	"path/filepath"
	"testing"

	"github.com/pkg/sftp"
)

// TestFolderRoundTrip 验证递归、空目录、中文名、零字节、进度和两端重名保护。
func TestFolderRoundTrip(t *testing.T) {
	m := fileFixture(t, true)
	ctx := context.Background()
	src := filepath.Join(t.TempDir(), "测试目录")
	out := t.TempDir()
	if err := os.MkdirAll(filepath.Join(src, "子目录", "空文件夹"), 0700); err != nil {
		t.Fatal(err)
	}
	for name, body := range map[string]string{"第一份": "abc", "子目录/内容.txt": "1234", "子目录/空文件": ""} {
		if err := os.WriteFile(filepath.Join(src, name), []byte(body), 0600); err != nil {
			t.Fatal(err)
		}
	}
	var done int64
	// 各文件进度要累计，不因切换文件而回退。
	progress := func(n, total int64) {
		if total != 7 || n < done || n > total {
			t.Fatalf("进度异常 %d / %d", n, total)
		}
		done = n
	}
	result, err := m.TransferFolder(ctx, "original", "/", src, true, progress)
	if err != nil || done != 7 || result.Name != "测试目录" || result.Skipped != 0 {
		t.Fatalf("upload: %+v %v %d", result, err, done)
	}
	if _, err = m.TransferFolder(ctx, "original", "/", src, true, nil); err == nil {
		t.Fatal("重名上传应失败")
	}
	// 加入指回父目录的远端链接，下载必须跳过且报告数量。
	if err = m.withFiles(ctx, "original", func(c *sftp.Client) error {
		return c.Symlink("/测试目录", "/测试目录/循环")
	}); err != nil {
		t.Fatal(err)
	}
	done = 0
	result, err = m.TransferFolder(ctx, "original", "/测试目录", out, false, progress)
	if err != nil || done != 7 || result.Name != "测试目录" || result.Skipped != 1 {
		t.Fatalf("download: %+v %v %d", result, err, done)
	}
	if _, err = m.TransferFolder(ctx, "original", "/测试目录", out, false, nil); err == nil {
		t.Fatal("重名下载应失败")
	}
	if info, err := os.Stat(filepath.Join(out, result.Name, "子目录", "空文件夹")); err != nil || !info.IsDir() {
		t.Fatal("未保留空目录", err)
	}
	for name, want := range map[string]string{"第一份": "abc", "子目录/内容.txt": "1234", "子目录/空文件": ""} {
		got, err := os.ReadFile(filepath.Join(out, result.Name, name))
		if err != nil || string(got) != want {
			t.Fatalf("下载内容异常 %s %v", name, err)
		}
	}
	stopped, cancel := context.WithCancel(ctx)
	defer cancel()
	target := t.TempDir()
	// 下载途中取消，临时目录不得发布为完整目录。
	if _, err = m.TransferFolder(stopped, "original", "/测试目录", target, false, func(int64, int64) { cancel() }); err == nil {
		t.Fatal("取消无效")
	}
	if _, err = os.Stat(filepath.Join(target, result.Name)); !os.IsNotExist(err) {
		t.Fatal("中断仍发布了目录")
	}
}

// TestChangeRemote 覆盖文件和文件夹的改名、移动、同名拒绝和非法目的地。
func TestChangeRemote(t *testing.T) {
	m := fileFixture(t, true)
	ctx := context.Background()
	// 每次操作使用同一连接，不调用真实 shell。
	run := func(action, dir, name, value string, ok bool) {
		t.Helper()
		if err := m.ChangeRemote(ctx, "original", action, dir, name, value); (err == nil) != ok {
			t.Fatalf("%s %q -> %q: %v", action, name, value, err)
		}
	}
	run("mkdir", "/", "", "目录", true)
	run("mkdir", "/", "", "目标", true)
	run("mkdir", "/目录", "", "子目录", true)
	run("rename", "/", "目录", "目标", false)
	run("rename", "/", "目录", "../x", false)
	run("move", "/", "目录", "/目录/子目录", false)
	run("move", "/", "目录", "/不存在", false)
	run("rename", "/", "目录", "新目录", true)
	run("move", "/", "新目录", "/目标", true)
	file := filepath.Join(t.TempDir(), "note")
	if err := os.WriteFile(file, []byte("contents"), 0600); err != nil {
		t.Fatal(err)
	}
	if err := m.UploadFile(ctx, "original", "/", file, nil); err != nil {
		t.Fatal(err)
	}
	run("rename", "/", "note", "文件.txt", true)
	run("move", "/", "文件.txt", "/目标/新目录/子目录", true)
	list, err := m.ListRemote(ctx, "original", "/目标/新目录/子目录")
	if err != nil || len(list.Entries) != 1 || list.Entries[0].Name != "文件.txt" {
		t.Fatal(list, err)
	}
	run("mkdir", "/", "", "..", false)
	run("delete", "/", "目标", "", false)
	run("rename", "/", "..", "a", false)
}

// TestFolderNames 禁止远端名称改变本地路径。
func TestFolderNames(t *testing.T) {
	for _, name := range []string{".", "..", "a/b", "a\\b", "C:", "a.", "a ", "a:b", "\x00"} {
		if localComponent(name) {
			t.Fatal(name)
		}
	}
}
