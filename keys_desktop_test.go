//go:build desktop && windows

package main

import (
	"bytes"
	"crypto/ed25519"
	"crypto/rand"
	"encoding/pem"
	"errors"
	"mitshell/internal/protect"
	"mitshell/internal/secrets"
	"os"
	"path/filepath"
	"testing"

	"golang.org/x/crypto/ssh"
)

// 在临时目录验证 DPAPI 加密、私钥导入和签名，不读取个人数据或连接主机。
func TestDesktopKeyRing(t *testing.T) {
	dir := t.TempDir()
	b := &Bridge{secrets: secrets.NewStore(filepath.Join(dir, "credentials.json"), protect.NewDPAPI("MITshell test"))}
	created, err := b.CreateKey("临时密钥")
	if err != nil {
		t.Fatal(err)
	}
	_, priv, err := ed25519.GenerateKey(rand.Reader)
	if err != nil {
		t.Fatal(err)
	}
	pass := make([]byte, 24)
	if _, err = rand.Read(pass); err != nil {
		t.Fatal(err)
	}
	block, err := ssh.MarshalPrivateKeyWithPassphrase(priv, "", pass)
	if err != nil {
		t.Fatal(err)
	}
	path := filepath.Join(dir, "test.key")
	if err = os.WriteFile(path, pem.EncodeToMemory(block), 0600); err != nil {
		t.Fatal(err)
	}
	if _, err = b.ImportKey("导入", path, ""); err == nil {
		t.Fatal("漏检口令")
	}
	imported, err := b.ImportKey("导入", path, string(pass))
	if err != nil {
		t.Fatal(err)
	}
	if _, err = b.ImportKey("重复", path, string(pass)); err == nil {
		t.Fatal("重复导入未拒绝")
	}
	// 后续签名、导出和恢复都不能再依赖导入时的外部文件。
	if err := os.Remove(path); err != nil {
		t.Fatal(err)
	}
	keys, err := b.ListKeys()
	if err != nil || len(keys) != 2 {
		t.Fatal(err)
	}
	for _, info := range []secrets.KeyInfo{created, imported} {
		raw, err := os.ReadFile(filepath.Join(dir, "Keys", info.ID+".json"))
		if err != nil || bytes.Contains(raw, pass) || bytes.Contains(raw, []byte("PRIVATE KEY")) {
			t.Fatal("私钥存储异常", err)
		}
		signer, err := b.secrets.Signer(info.ID)
		if err != nil {
			t.Fatal(err)
		}
		pub, _, _, _, err := ssh.ParseAuthorizedKey([]byte(info.Public))
		if err != nil || ssh.FingerprintSHA256(pub) != info.Fingerprint {
			t.Fatal("公钥指纹异常", err)
		}
		msg := []byte("MITshell offline")
		sig, err := signer.Sign(rand.Reader, msg)
		if err != nil || pub.Verify(msg, sig) != nil {
			t.Fatal("签名校验失败", err)
		}
	}
	backup := filepath.Join(dir, "backup.key")
	if err := b.secrets.ExportKey(imported.ID, backup, "  "); err == nil {
		t.Fatal("不允许无口令导出")
	}
	const backupPass = "临时测试 ! backup"
	if err := b.secrets.ExportKey(imported.ID, backup, backupPass); err != nil {
		t.Fatal(err)
	}
	if err := b.secrets.ExportKey(created.ID, backup, "other"); err == nil {
		t.Fatal("覆盖了已有备份")
	}
	data, err := os.ReadFile(backup)
	if err != nil || bytes.Contains(data, []byte(backupPass)) {
		t.Fatal("导出口令泄漏或备份不可读", err)
	}
	var required *ssh.PassphraseMissingError
	if _, err := ssh.ParseRawPrivateKey(data); !errors.As(err, &required) {
		t.Fatal("导出的私钥未加密", err)
	}
	restored := secrets.NewStore(filepath.Join(t.TempDir(), "credentials.json"), protect.NewDPAPI("MITshell restore test"))
	if _, err := restored.ImportKey("恢复", backup, "incorrect"); err == nil {
		t.Fatal("错误口令仍可恢复")
	}
	key, err := restored.ImportKey("恢复", backup, backupPass)
	if err != nil || key.ID != imported.ID || key.Public != imported.Public {
		t.Fatal("恢复的密钥与原密钥不一致", err)
	}
	if _, err = b.secrets.Signer("../credentials"); err == nil {
		t.Fatal("无效密钥标识")
	}
}
