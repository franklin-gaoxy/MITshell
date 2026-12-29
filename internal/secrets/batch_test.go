package secrets

import (
	"bytes"
	"errors"
	"os"
	"testing"
)

// 各条凭据能独立读取、删除，磁盘不出现明文。
func TestCreatePasswords(t *testing.T) {
	s := open(t)
	const password = "sample-password"
	keys := []string{"group/one", "group/two"}
	commits := 0
	err := s.CreatePasswords(keys, password, func() error {
		commits++
		return nil
	})
	if err != nil || commits != 1 {
		t.Fatal("batch commit failed", err)
	}
	raw, err := os.ReadFile(s.path)
	if err != nil || bytes.Contains(raw, []byte(password)) {
		t.Fatal("plain password on disk or missing file")
	}
	for _, key := range keys {
		v, err := s.Load(key)
		if err != nil || !v.Found || v.Value.Method != Password || v.Value.Password != password {
			t.Fatal("missing per-session password")
		}
	}
	if err := s.Delete(keys[0]); err != nil {
		t.Fatal(err)
	}
	if v, err := s.Load(keys[1]); err != nil || !v.Found {
		t.Fatal("deleting one key affected another")
	}
}

// 无效输入、重复项和旧凭据冲突都必须先于设置提交失败。
func TestBatchRejectsConflict(t *testing.T) {
	s := open(t)
	if err := s.Save("a/old", Value{Method: Password, Password: "original"}); err != nil {
		t.Fatal(err)
	}
	for _, keys := range [][]string{nil, {"a/new", ""}, {"a/new", "a/new"}, {"a/new", "a/old"}, make([]string, MaxBatch+1)} {
		if err := s.CreatePasswords(keys, "test", func() error {
			t.Fatal("unexpected settings commit")
			return nil
		}); err == nil {
			t.Fatal("expected rejection")
		}
	}
	if got, err := s.Load("a/new"); err != nil || got.Found {
		t.Fatal("left a partial credential")
	}
	if got, err := s.Load("a/old"); err != nil || got.Value.Password != "original" {
		t.Fatal("overwrote old credential")
	}
}

// 模拟第二个条目加密失败。
type failNext struct {
	xorProtector
	count int
}

func (p *failNext) Seal(b []byte) ([]byte, error) {
	p.count++
	if p.count == 2 {
		return nil, errors.New("seal failed")
	}
	return p.xorProtector.Seal(b)
}

// 写入冲突时只撤销本次新增，不影响原有数据，允许重试。
func TestBatchRollbackAndRetry(t *testing.T) {
	s := open(t)
	keys := []string{"a/one", "a/two"}
	if err := s.Save("a/old", Value{Method: Password, Password: "original"}); err != nil {
		t.Fatal(err)
	}
	s.protect = &failNext{}
	if err := s.CreatePasswords(keys, "test", func() error {
		t.Fatal("commit after failed encryption")
		return nil
	}); err == nil {
		t.Fatal("expected encryption failure")
	}
	s.protect = xorProtector{}
	conflict := errors.New("revision changed")
	if err := s.CreatePasswords(keys, "test", func() error { return conflict }); !errors.Is(err, conflict) {
		t.Fatal("expected settings failure", err)
	}
	for _, key := range keys {
		if got, err := s.Load(key); err != nil || got.Found {
			t.Fatal("partial credentials after failed commit")
		}
	}
	if got, err := s.Load("a/old"); err != nil || got.Value.Password != "original" {
		t.Fatal("lost existing credential")
	}
	if err := s.CreatePasswords(keys, "test", func() error { return nil }); err != nil {
		t.Fatal("retry failed", err)
	}
}
