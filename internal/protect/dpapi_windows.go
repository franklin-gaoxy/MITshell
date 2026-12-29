//go:build windows

// Package protect 用 Windows DPAPI 加密本机保存的凭据，是唯一接触系统加密 API 的位置。
// 密文只能由保存它的 Windows 账户在本机解开；换账户、重装系统后需重新输入。
package protect

import (
	"errors"
	"unsafe"

	"golang.org/x/sys/windows"
)

const uiForbidden = 0x1 // CRYPTPROTECT_UI_FORBIDDEN：后台调用，不显示系统对话框。

// DPAPI 以固定附加熵绑定 MITshell，避免密文被其他程序的同账户 DPAPI 调用直接复用。
type DPAPI struct{ entropy []byte }

func NewDPAPI(entropy string) *DPAPI { return &DPAPI{entropy: []byte(entropy)} }

func blob(b []byte) *windows.DataBlob {
	if len(b) == 0 {
		return &windows.DataBlob{}
	}
	return &windows.DataBlob{Size: uint32(len(b)), Data: &b[0]}
}

func (d *DPAPI) Seal(plain []byte) ([]byte, error) {
	if len(plain) == 0 {
		return nil, errors.New("没有可加密的内容")
	}
	in, entropy := blob(plain), blob(d.entropy)
	var out windows.DataBlob
	if err := windows.CryptProtectData(in, nil, entropy, 0, nil, uiForbidden, &out); err != nil {
		return nil, err
	}
	defer windows.LocalFree(windows.Handle(unsafe.Pointer(out.Data)))
	return append([]byte(nil), unsafe.Slice(out.Data, out.Size)...), nil
}

func (d *DPAPI) Open(sealed []byte) ([]byte, error) {
	if len(sealed) == 0 {
		return nil, errors.New("密文为空")
	}
	in, entropy := blob(sealed), blob(d.entropy)
	var out windows.DataBlob
	if err := windows.CryptUnprotectData(in, nil, entropy, 0, nil, uiForbidden, &out); err != nil {
		return nil, err
	}
	defer windows.LocalFree(windows.Handle(unsafe.Pointer(out.Data)))
	return append([]byte(nil), unsafe.Slice(out.Data, out.Size)...), nil
}
