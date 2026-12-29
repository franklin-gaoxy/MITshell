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
