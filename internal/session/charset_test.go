package session

import (
	"bytes"
	"io"
	"strings"
	"testing"
	"testing/iotest"
)

func TestCharsets(t *testing.T) {
	for _, tc := range []struct{ name, text, wire string }{
		{"UTF-8", "中文🙂", "中文🙂"},
		{"GBK", "中文", "\xd6\xd0\xce\xc4"},
		{"GB18030", "中文🙂", "\xd6\xd0\xce\xc4\x95\x30\x85\x32"},
		{"Big5", "中文", "\xa4\xa4\xa4\xe5"},
		{"Shift_JIS", "日本", "\x93\xfa\x96\x7b"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			codec, err := charset(tc.name)
			if err != nil {
				t.Fatal(err)
			}
			var dst bytes.Buffer
			r := remote{input: &dst, codec: codec}
			if err := r.write(tc.text + "\r\x03"); err != nil || dst.String() != tc.wire+"\r\x03" {
				t.Fatalf("encode %x %v", dst.Bytes(), err)
			}
			reader := decodeOutput(io.NopCloser(iotest.OneByteReader(strings.NewReader(tc.wire))), codec)
			got, err := io.ReadAll(reader)
			if err != nil || string(got) != tc.text {
				t.Fatalf("decode %q %v", got, err)
			}
		})
	}
	if _, err := charset("invalid"); err == nil {
		t.Fatal("unknown encoding")
	}
}
func TestUnrepresentableInput(t *testing.T) {
	var dst bytes.Buffer
	codec, _ := charset("GBK")
	r := remote{input: &dst, codec: codec}
	if r.write("prefix🙂\r") == nil || dst.Len() != 0 {
		t.Fatal("partial command written")
	}
	if r.write("继续") != nil || dst.Len() != 4 {
		t.Fatal("next input failed")
	}
}
