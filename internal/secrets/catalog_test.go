package secrets

import (
	"errors"
	"testing"
)

// 同一批修改中验证移动、删除、目标冲突及配置失败时的还原。
func TestUpdateCatalog(t *testing.T) {
	s := open(t)
	for _, key := range []string{"/one", "/two", "/other"} {
		if err := s.Save(key, Value{Method: Password, Password: key}); err != nil {
			t.Fatal(err)
		}
	}
	changes := []KeyChange{{"/one", "a\\b/one"}, {"/two", ""}}
	conflict := errors.New("版本冲突")
	if err := s.UpdateCatalog(changes, func() error { return conflict }); err != conflict {
		t.Fatal(err)
	}
	save := func() error { return nil }
	if s.UpdateCatalog([]KeyChange{{"/one", "/other"}}, save) == nil {
		t.Fatal("不能覆盖已有凭据")
	}
	for _, key := range []string{"/one", "/two"} {
		if got, err := s.Load(key); err != nil || !got.Found || got.Value.Password != key {
			t.Fatal("未恢复原凭据", err)
		}
	}
	if err := s.UpdateCatalog(changes, save); err != nil {
		t.Fatal(err)
	}
	for key, want := range map[string]string{"/one": "", "/two": "", "a\\b/one": "/one", "/other": "/other"} {
		if got, err := s.Load(key); err != nil || got.Found != (want != "") || got.Value.Password != want {
			t.Fatal("凭据关联错误", key, err)
		}
	}
}

func TestProfilePasswordSaveAndRollback(t *testing.T) {
	s := open(t)
	save := func() error { return nil }
	conflict := errors.New("配置版本冲突")
	failed := func() error { return conflict }
	if err := s.SaveProfilePassword("", "/first", "test-only", save); err != nil {
		t.Fatal(err)
	}
	if err := s.SaveProfilePassword("", "/first", "unexpected", save); err == nil {
		t.Fatal("新会话覆盖同名凭据")
	}
	if err := s.SaveProfilePassword("/first", "/next", "new", failed); err != conflict {
		t.Fatal(err)
	}
	if old, err := s.Load("/first"); err != nil || old.Value.Password != "test-only" {
		t.Fatal("回滚未恢复原密码")
	}
	if next, err := s.Load("/next"); err != nil || next.Found {
		t.Fatal("回滚残留凭据")
	}
	if err := s.SaveProfilePassword("/first", "/next", "new", save); err != nil {
		t.Fatal(err)
	}
	if err := s.SaveProfilePassword("/next", "/next", "updated", save); err != nil {
		t.Fatal(err)
	}
	if next, err := s.Load("/next"); err != nil || next.Value.Password != "updated" {
		t.Fatal("改名后修改密码失败")
	}
	if old, err := s.Load("/first"); err != nil || old.Found {
		t.Fatal("旧凭据未移除")
	}
}
