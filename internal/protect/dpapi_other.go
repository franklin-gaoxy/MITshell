//go:build !windows

package protect

import "errors"

var errUnsupported = errors.New("当前系统不支持安全保存密码")

type DPAPI struct{}

func NewDPAPI(string) *DPAPI { return &DPAPI{} }

func (*DPAPI) Seal([]byte) ([]byte, error) { return nil, errUnsupported }
func (*DPAPI) Open([]byte) ([]byte, error) { return nil, errUnsupported }
