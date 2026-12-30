package session

import (
	"errors"
	"io"

	"golang.org/x/text/encoding"
	"golang.org/x/text/encoding/japanese"
	"golang.org/x/text/encoding/simplifiedchinese"
	"golang.org/x/text/encoding/traditionalchinese"
	"golang.org/x/text/encoding/unicode"
	"golang.org/x/text/transform"
)

func charset(name string) (encoding.Encoding, error) {
	switch name {
	case "", "UTF-8":
		return unicode.UTF8, nil
	case "GBK":
		return simplifiedchinese.GBK, nil
	case "GB18030":
		return simplifiedchinese.GB18030, nil
	case "Big5":
		return traditionalchinese.Big5, nil
	case "Shift_JIS":
		return japanese.ShiftJIS, nil
	default:
		return nil, errors.New("不支持的终端编码")
	}
}

// One decoder per PTY. The reader retains incomplete input across SSH packets.
func decodeOutput(raw io.ReadCloser, codec encoding.Encoding) io.ReadCloser {
	return struct {
		io.Reader
		io.Closer
	}{transform.NewReader(raw, codec.NewDecoder()), raw}
}

// Encode the entire request before writing so a rejected command cannot leave
// an executable prefix in the remote line editor.
func (r *remote) write(text string) error {
	r.writing.Lock()
	defer r.writing.Unlock()
	data, err := r.codec.NewEncoder().String(text)
	if err != nil {
		return errors.New("当前编码无法表示部分字符，未发送。请检查会话编码")
	}
	if n, err := io.WriteString(r.input, data); err != nil || n != len(data) {
		return disconnected
	}
	return nil
}
