//go:build desktop

package main

import (
	"mitshell/internal/secrets"

	"github.com/wailsapp/wails/v2/pkg/runtime"
)

// DataDirectory 提供当前目录与已安排的新位置。
func (b *Bridge) DataDirectory() map[string]any {
	return map[string]any{"root": b.location.Root, "pending": b.location.Pending, "reuse": b.location.Reuse}
}

// PickDataDirectory 使用 Wails 的本地目录选择器。
func (b *Bridge) PickDataDirectory() (string, error) {
	return runtime.OpenDirectoryDialog(b.ctx, runtime.OpenDialogOptions{Title: "选择 MITshell 数据目录", CanCreateDirectories: true})
}

// PickLogDirectory 仅选择目标文件夹，不更改数据目录或启动日志。
func (b *Bridge) PickLogDirectory() (string, error) {
	return runtime.OpenDirectoryDialog(b.ctx, runtime.OpenDialogOptions{Title: "选择日志保存目录", CanCreateDirectories: true})
}

// SavePreferencesAt 在用户点确定时登记迁移，取消设置不产生目录变化。
func (b *Bridge) SavePreferencesAt(global map[string]any, dest string, reuse bool) error {
	// 沿用窗口的设置版本检查。
	err := b.location.Schedule(dest, reuse, func() error { return b.SavePreferences(global) })
	if err == nil {
		b.location.Pending = dest
		b.location.Reuse = reuse
	}
	return err
}

// PickPrivateKey 仅向前端返回用户选择的路径。
func (b *Bridge) PickPrivateKey() (string, error) {
	return runtime.OpenFileDialog(b.ctx, runtime.OpenDialogOptions{Title: "选择 SSH 私钥文件"})
}

// ListKeys 只返回可公开的元数据。
func (b *Bridge) ListKeys() ([]secrets.KeyInfo, error) { return b.secrets.ListKeys() }

// CreateKey 在当前用户的数据目录生成加密保存的 SSH 私钥。
func (b *Bridge) CreateKey(name string) (secrets.KeyInfo, error) { return b.secrets.CreateKey(name) }

// ImportKey 由本机宿主解析选定的私钥文件，口令仅供本次解密。
func (b *Bridge) ImportKey(name, path, passphrase string) (secrets.KeyInfo, error) {
	return b.secrets.ImportKey(name, path, passphrase)
}
