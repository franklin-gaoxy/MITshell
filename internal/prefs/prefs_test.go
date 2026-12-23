package prefs

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestSaveLoadRoundtripAndRevision(t *testing.T) {
	path := filepath.Join(t.TempDir(), "settings.json")
	s := NewStore(path)

	if r := s.Load(); r.Global != nil || r.Notice != "" || r.ReadOnly {
		t.Fatalf("缺失文件应返回空结果，得到 %+v", r)
	}
	got, err := s.Save(map[string]any{"fontSize": 17, "theme": "paper", "clearAfterSend": true})
	if err != nil {
		t.Fatal(err)
	}
	if got.Revision != 1 {
		t.Fatalf("首次保存 revision 应为 1，得到 %d", got.Revision)
	}
	r := s.Load()
	if r.Notice != "" || r.ReadOnly {
		t.Fatalf("正常加载不应有提示，得到 %+v", r)
	}
	if v, _ := r.Global["fontSize"].(float64); v != 17 {
		t.Fatalf("fontSize 应为 17，得到 %v", r.Global["fontSize"])
	}
	if r.Global["theme"] != "paper" || r.Global["clearAfterSend"] != true {
		t.Fatalf("字段往返不一致：%v", r.Global)
	}
	got, err = s.Save(map[string]any{"fontSize": 18})
	if err != nil || got.Revision != 2 {
		t.Fatalf("再次保存应递增 revision，得到 %d err=%v", got.Revision, err)
	}
	if r := s.Load(); r.Global["theme"] != nil {
		t.Fatalf("覆盖保存应替换 global，theme 仍存在：%v", r.Global)
	}
}

func TestSaveUsesAtomicReplaceAndBackup(t *testing.T) {
	dir := t.TempDir()
	path := filepath.Join(dir, "settings.json")
	s := NewStore(path)
	if _, err := s.Save(map[string]any{"fontSize": 15}); err != nil {
		t.Fatal(err)
	}
	if _, err := s.Save(map[string]any{"fontSize": 16}); err != nil {
		t.Fatal(err)
	}
	if _, err := os.Stat(path + ".tmp"); !os.IsNotExist(err) {
		t.Fatal("保存后不应残留临时文件")
	}
	bak, err := os.ReadFile(path + ".bak")
	if err != nil {
		t.Fatal("应生成上一版备份", err)
	}
	if !strings.Contains(string(bak), `"fontSize": 15`) {
		t.Fatalf("备份应保存上一版内容，内容为 %s", bak)
	}
}

func TestCorruptFileKeptAndDefaults(t *testing.T) {
	dir := t.TempDir()
	path := filepath.Join(dir, "settings.json")
	s := NewStore(path)
	if err := os.WriteFile(path, []byte("{not json"), 0o644); err != nil {
		t.Fatal(err)
	}
	r := s.Load()
	if r.Global != nil || r.ReadOnly || r.Notice == "" {
		t.Fatalf("损坏文件应回落默认并提示，得到 %+v", r)
	}
	if _, err := os.Stat(path); err != nil {
		t.Fatal("损坏原件必须保留")
	}
	// 修复式覆盖成功，revision 从 1 重新开始。
	got, err := s.Save(map[string]any{"fontSize": 15})
	if err != nil || got.Revision != 1 {
		t.Fatalf("损坏后应可修复保存，得到 %+v err=%v", got, err)
	}
}

func TestSaveRejectsRevisionChangedByAnotherWindow(t *testing.T) {
	path := filepath.Join(t.TempDir(), "settings.json")
	a, b := NewStore(path), NewStore(path)
	if _, err := a.Save(map[string]any{"fontSize": 15}); err != nil {
		t.Fatal(err)
	}
	a.Load() // 窗口 A 读到 revision 1
	b.Load()
	if _, err := b.Save(map[string]any{"fontSize": 16}); err != nil {
		t.Fatal(err)
	}
	// 窗口 B 保存后，窗口 A 的保存必须被拒绝，而不是静默覆盖。
	if _, err := a.Save(map[string]any{"fontSize": 17}); err == nil || !strings.Contains(err.Error(), "另一个窗口") {
		t.Fatalf("应拒绝覆盖其他窗口的修改，得到 err=%v", err)
	}
	r := a.Load()
	if v, _ := r.Global["fontSize"].(float64); v != 16 {
		t.Fatalf("被拒绝的保存不得改动文件，fontSize=%v", r.Global["fontSize"])
	}
	// 重新读取后可以继续保存，revision 接续递增。
	got, err := a.Save(map[string]any{"fontSize": 17})
	if err != nil || got.Revision != 3 {
		t.Fatalf("重读后应可保存且 revision 为 3，得到 %+v err=%v", got, err)
	}
}

func TestFutureVersionReadOnly(t *testing.T) {
	dir := t.TempDir()
	path := filepath.Join(dir, "settings.json")
	s := NewStore(path)
	future := `{"schemaVersion":2,"revision":9,"global":{"fontSize":20}}`
	if err := os.WriteFile(path, []byte(future), 0o644); err != nil {
		t.Fatal(err)
	}
	r := s.Load()
	if !r.ReadOnly || r.Notice == "" {
		t.Fatalf("未来版本应只读并提示，得到 %+v", r)
	}
	if v, _ := r.Global["fontSize"].(float64); v != 20 {
		t.Fatalf("未来版本应可读取字段，得到 %v", r.Global)
	}
	if _, err := s.Save(map[string]any{"fontSize": 15}); err == nil {
		t.Fatal("未来版本应拒绝保存")
	}
	raw, err := os.ReadFile(path)
	if err != nil || string(raw) != future {
		t.Fatal("未来版本文件不得被覆盖")
	}
}
