package secrets

import (
	"bytes"
	"errors"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

// xorProtector 让测试不依赖系统加密：按字节取反，并能模拟解密失败。
type xorProtector struct{ broken bool }

func (x xorProtector) Seal(p []byte) ([]byte, error) {
	out := make([]byte, len(p))
	for i, b := range p {
		out[i] = ^b
	}
	return out, nil
}

func (x xorProtector) Open(p []byte) ([]byte, error) {
	if x.broken {
		return nil, errors.New("key unavailable")
	}
	return x.Seal(p)
}

func open(t *testing.T) *Store {
	t.Helper()
	return NewStore(filepath.Join(t.TempDir(), "sub", "credentials.json"), xorProtector{})
}

func TestPasswordRoundTripAndCipherOnDisk(t *testing.T) {
	s := open(t)
	v := Value{Method: Password, Password: "s3cret!"}
	if err := s.Save("组/会话", v); err != nil {
		t.Fatal(err)
	}
	raw, err := os.ReadFile(s.path)
	if err != nil || bytes.Contains(raw, []byte(v.Password)) {
		t.Fatal("明文不得落盘", err)
	}
	got, err := s.Load("组/会话")
	if err != nil || !got.Found || got.Value != v {
		t.Fatal("读取结果不一致", err, got)
	}
	missing, err := s.Load("组/其他")
	if err != nil || missing.Found {
		t.Fatal("不存在的条目应为 found=false", err)
	}
}

type emptyProtector struct{ xorProtector }

func (emptyProtector) Seal([]byte) ([]byte, error) { return nil, nil }

func TestEmptyCipherDoesNotReplacePassword(t *testing.T) {
	s := open(t)
	previous := Value{Method: Password, Password: "old"}
	if err := s.Save("a/b", previous); err != nil {
		t.Fatal(err)
	}
	broken := NewStore(s.path, emptyProtector{})
	if err := broken.Save("a/b", Value{Method: Password, Password: "new"}); err == nil {
		t.Fatal("空密文不能被保存为空密码")
	}
	if got, err := s.Load("a/b"); err != nil || got.Value != previous {
		t.Fatal("加密失败后原凭据已改变", err)
	}
}

func TestKeyFileRecordAndReplacement(t *testing.T) {
	s := open(t)
	key := Value{Method: Key, KeyFile: `C:\keys\id_ed25519`}
	if err := s.Save("a/b", key); err != nil {
		t.Fatal(err)
	}
	if err := s.Save("a/b", Value{Method: Password, Password: "pw"}); err != nil {
		t.Fatal(err)
	}
	got, err := s.Load("a/b")
	if err != nil || got.Value != (Value{Method: Password, Password: "pw"}) {
		t.Fatal("后保存的凭据应覆盖旧值", err, got)
	}
	if err := s.Save("a/b", Value{Method: Password}); err != nil {
		t.Fatal(err)
	}
	if got, err := s.Load("a/b"); err != nil || !got.Found || got.Value != (Value{Method: Password}) {
		t.Fatal("空密码也应记住，重连不再提示", err, got)
	}
}

func TestDeleteIsIdempotentAndKeepsOthers(t *testing.T) {
	s := open(t)
	v := Value{Method: Password, Password: "pw"}
	for _, key := range []string{"a/1", "a/2"} {
		if err := s.Save(key, v); err != nil {
			t.Fatal(err)
		}
	}
	if err := s.Delete("a/1"); err != nil {
		t.Fatal(err)
	}
	info, _ := os.Stat(s.path)
	if err := s.Delete("a/1"); err != nil {
		t.Fatal(err)
	}
	if again, _ := os.Stat(s.path); !again.ModTime().Equal(info.ModTime()) {
		t.Fatal("删除不存在的条目不应改写文件")
	}
	if got, err := s.Load("a/2"); err != nil || !got.Found {
		t.Fatal("其他条目应保留", err)
	}
	if got, err := s.Load("a/1"); err != nil || got.Found {
		t.Fatal("条目应已删除", err)
	}
}

func TestRejectsInvalidInputWithoutWriting(t *testing.T) {
	s := open(t)
	for _, key := range []string{"", "a\nb", strings.Repeat("x", 521)} {
		if err := s.Save(key, Value{Method: Password, Password: "pw"}); err == nil {
			t.Fatal("应拒绝无效标识", key)
		}
	}
	for _, v := range []Value{
		{Method: "other", Password: "pw"}, {Method: Password, KeyFile: "k"},
		{Method: Key}, {Method: Key, KeyFile: "k", Password: "p"}, {Method: Key, KeyFile: strings.Repeat("k", 32768)},
	} {
		if err := s.Save("a/b", v); err == nil {
			t.Fatal("应拒绝无效凭据", v)
		}
	}
	if _, err := os.Stat(s.path); !errors.Is(err, os.ErrNotExist) {
		t.Fatal("无效输入不应创建文件")
	}
	if err := s.Delete(""); err == nil {
		t.Fatal("应拒绝无效标识")
	}
}

func TestUnreadableAndCorruptFiles(t *testing.T) {
	s := open(t)
	v := Value{Method: Password, Password: "pw"}
	if err := s.Save("a/b", v); err != nil {
		t.Fatal(err)
	}
	broken := NewStore(s.path, xorProtector{broken: true})
	if _, err := broken.Load("a/b"); !errors.Is(err, ErrUnreadable) {
		t.Fatal("解密失败应要求重新输入", err)
	}
	raw, _ := os.ReadFile(s.path)
	if err := os.WriteFile(s.path, append(raw, '{'), 0o600); err != nil {
		t.Fatal(err)
	}
	if _, err := s.Load("a/b"); err == nil {
		t.Fatal("损坏文件应报错")
	}
	if err := s.Save("a/c", v); err == nil {
		t.Fatal("损坏文件不应被覆盖")
	}
	if err := os.WriteFile(s.path, []byte(`{"schemaVersion":99,"entries":{}}`), 0o600); err != nil {
		t.Fatal(err)
	}
	if _, err := s.Load("a/b"); err == nil {
		t.Fatal("更新版本的文件不应被读取")
	}
}

func TestPasswordLengthLimit(t *testing.T) {
	s := open(t)
	v := Value{Method: Password, Password: strings.Repeat("p", 4097)}
	if err := s.Save("a/b", v); err == nil {
		t.Fatal("超长密码应被拒绝")
	}
	if err := s.Save("a/b", Value{Method: Password, Password: ""}); err != nil {
		t.Fatal(err)
	}
	if got, err := s.Load("a/b"); err != nil || !got.Found || got.Value != (Value{Method: Password}) {
		t.Fatal("空密码应保存为空", err, got)
	}
}
