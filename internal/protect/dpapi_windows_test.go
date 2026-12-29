//go:build windows

package protect

import (
	"bytes"
	"testing"
)

func TestDPAPIRoundTrip(t *testing.T) {
	d := NewDPAPI("test")
	plain := []byte("p@ssw0rd 密码")
	sealed, err := d.Seal(plain)
	if err != nil {
		t.Fatal(err)
	}
	if bytes.Contains(sealed, plain) || bytes.Equal(sealed, plain) {
		t.Fatal("密文不得包含明文")
	}
	got, err := d.Open(sealed)
	if err != nil {
		t.Fatal(err)
	}
	if !bytes.Equal(got, plain) {
		t.Fatal("解密结果不一致")
	}
	if _, err := NewDPAPI("other").Open(sealed); err == nil {
		t.Fatal("附加熵不同的密文不应解开")
	}
	if _, err := d.Seal(nil); err == nil {
		t.Fatal("空内容应被拒绝")
	}
	if _, err := d.Open([]byte{1, 2, 3}); err == nil {
		t.Fatal("伪造密文应被拒绝")
	}
}
