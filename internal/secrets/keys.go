package secrets

import (
	"crypto/ed25519"
	"crypto/rand"
	"crypto/sha256"
	"encoding/json"
	"encoding/pem"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strings"

	"golang.org/x/crypto/ssh"
)

// KeyInfo 是界面可见的公钥元数据，标识只取决于公钥。
type KeyInfo struct {
	ID          string `json:"id"`
	Name        string `json:"name"`
	Algorithm   string `json:"algorithm"`
	Fingerprint string `json:"fingerprint"`
	Public      string `json:"public"`
}

type keyRecord struct {
	KeyInfo
	Cipher []byte `json:"cipher"`
}

// keyDir 让密钥与数据目录一起迁移，引用不含绝对路径。
func (s *Store) keyDir() string { return filepath.Join(filepath.Dir(s.path), "Keys") }

// CreateKey 创建 Ed25519 密钥对，私钥只在宿主内存中以明文出现。
func (s *Store) CreateKey(name string) (KeyInfo, error) {
	_, private, err := ed25519.GenerateKey(rand.Reader)
	if err != nil {
		return KeyInfo{}, err
	}
	return s.saveKey(name, private)
}

// ImportKey 支持 Go SSH 库可解析的 OpenSSH 和 PEM 私钥，不修改源文件或持久化口令。
func (s *Store) ImportKey(name, path, passphrase string) (KeyInfo, error) {
	info, err := os.Stat(path)
	if err != nil || !info.Mode().IsRegular() || info.Size() > 1<<20 {
		return KeyInfo{}, errors.New("请选择可读取的私钥文件（最大 1 MiB）")
	}
	data, err := os.ReadFile(path)
	if err != nil {
		return KeyInfo{}, errors.New("无法读取私钥文件")
	}
	defer clear(data)
	private, err := ssh.ParseRawPrivateKey(data)
	var required *ssh.PassphraseMissingError
	if errors.As(err, &required) {
		if passphrase == "" {
			return KeyInfo{}, errors.New("私钥已加密，请输入私钥口令")
		}
		private, err = ssh.ParseRawPrivateKeyWithPassphrase(data, []byte(passphrase))
	}
	if err != nil {
		return KeyInfo{}, errors.New("私钥格式不支持或口令不正确，请选择 OpenSSH 或 PEM 私钥")
	}
	return s.saveKey(name, private)
}

// keyID 使用公钥摘要去重，并在加载后核对引用。
func keyID(key ssh.PublicKey) string { return fmt.Sprintf("%x", sha256.Sum256(key.Marshal())) }

// saveKey 规范化密钥格式后使用当前账户的保护器密封，拒绝覆盖同一把密钥。
func (s *Store) saveKey(name string, private any) (KeyInfo, error) {
	name = strings.TrimSpace(name)
	if name == "" || len([]rune(name)) > 80 || strings.ContainsAny(name, "\r\n\x00") {
		return KeyInfo{}, errors.New("请填写密钥名称，最多 80 个字符")
	}
	signer, err := ssh.NewSignerFromKey(private)
	if err != nil {
		return KeyInfo{}, errors.New("不支持此私钥类型")
	}
	key := signer.PublicKey()
	info := KeyInfo{ID: keyID(key), Name: name, Algorithm: key.Type(), Fingerprint: ssh.FingerprintSHA256(key), Public: strings.TrimSpace(string(ssh.MarshalAuthorizedKey(key)))}
	block, err := ssh.MarshalPrivateKey(private, "")
	if err != nil {
		return KeyInfo{}, errors.New("无法转换私钥格式")
	}
	raw := pem.EncodeToMemory(block)
	defer clear(raw)
	cipher, err := s.protect.Seal(raw)
	if err != nil || len(cipher) == 0 {
		return KeyInfo{}, errors.New("Windows 无法加密私钥")
	}
	data, err := json.Marshal(keyRecord{KeyInfo: info, Cipher: cipher})
	if err != nil {
		return KeyInfo{}, err
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	if err = os.MkdirAll(s.keyDir(), 0700); err != nil {
		return KeyInfo{}, err
	}
	path := filepath.Join(s.keyDir(), info.ID+".json")
	tmp, err := os.CreateTemp(s.keyDir(), ".key-*")
	if err != nil {
		return KeyInfo{}, err
	}
	defer os.Remove(tmp.Name())
	if _, err = tmp.Write(data); err == nil {
		err = tmp.Sync()
	}
	if closeErr := tmp.Close(); err == nil {
		err = closeErr
	}
	if err != nil {
		return KeyInfo{}, err
	}
	// 同一凭据锁下核对名称与指纹，多个窗口导入时也不会相互覆盖。
	err = s.withFile(func(_ *file) error {
		keys, err := s.ListKeys()
		if err != nil {
			return err
		}
		for _, k := range keys {
			if k.ID == info.ID {
				return errors.New("该密钥已添加，请选择已有密钥：" + k.Name)
			}
			if strings.EqualFold(k.Name, name) {
				return errors.New("密钥名称已存在")
			}
		}
		return os.Rename(tmp.Name(), path)
	})
	return info, err
}

// readKey 严格限定摘要文件名，避免把界面传入的内容当任意路径。
func (s *Store) readKey(id string) (keyRecord, error) {
	var r keyRecord
	if len(id) != 64 || strings.Trim(id, "0123456789abcdef") != "" {
		return r, errors.New("密钥标识无效")
	}
	data, err := os.ReadFile(filepath.Join(s.keyDir(), id+".json"))
	if err != nil || json.Unmarshal(data, &r) != nil || r.ID != id || len(r.Cipher) == 0 {
		return keyRecord{}, errors.New("密钥不存在或文件损坏")
	}
	return r, nil
}

// ListKeys 枚举公钥元数据，不需要解密任何私钥。
func (s *Store) ListKeys() ([]KeyInfo, error) {
	out := []KeyInfo{}
	files, err := os.ReadDir(s.keyDir())
	if os.IsNotExist(err) {
		return out, nil
	}
	if err != nil {
		return nil, err
	}
	for _, f := range files {
		if !strings.HasSuffix(f.Name(), ".json") {
			continue
		}
		r, err := s.readKey(strings.TrimSuffix(f.Name(), ".json"))
		if err != nil {
			return nil, err
		}
		out = append(out, r.KeyInfo)
	}
	return out, nil
}

// unlockKey 在宿主内解密并核对实际公钥，签名与导出使用相同的校验。
func (s *Store) unlockKey(id string) (any, ssh.Signer, error) {
	r, err := s.readKey(id)
	if err != nil {
		return nil, nil, err
	}
	raw, err := s.protect.Open(r.Cipher)
	if err != nil {
		return nil, nil, errors.New("当前 Windows 账户无法解密此私钥")
	}
	defer clear(raw)
	private, err := ssh.ParseRawPrivateKey(raw)
	if err != nil {
		return nil, nil, errors.New("密钥格式损坏")
	}
	signer, err := ssh.NewSignerFromKey(private)
	if err != nil || keyID(signer.PublicKey()) != id {
		return nil, nil, errors.New("密钥指纹不匹配")
	}
	return private, signer, nil
}

// Signer 将签名器直接交给 SSH 客户端。
func (s *Store) Signer(id string) (ssh.Signer, error) {
	_, signer, err := s.unlockKey(id)
	return signer, err
}

// ExportKey 只写入口令保护的 OpenSSH 私钥，不覆盖原文件或已有备份。
func (s *Store) ExportKey(id, path, passphrase string) error {
	if strings.TrimSpace(passphrase) == "" {
		return errors.New("请设置导出口令")
	}
	if strings.EqualFold(filepath.Ext(path), ".json") {
		return errors.New("请选择 .key 或无扩展名的文件，避免与密钥库记录冲突")
	}
	private, _, err := s.unlockKey(id)
	if err != nil {
		return err
	}
	pass := []byte(passphrase)
	defer clear(pass)
	block, err := ssh.MarshalPrivateKeyWithPassphrase(private, "", pass)
	if err != nil {
		return errors.New("无法加密导出私钥")
	}
	out, err := os.OpenFile(path, os.O_WRONLY|os.O_CREATE|os.O_EXCL, 0600)
	if errors.Is(err, os.ErrExist) {
		return errors.New("文件已存在，请选择新的文件名")
	}
	if err != nil {
		return err
	}
	if err = pem.Encode(out, block); err == nil {
		err = out.Sync()
	}
	if closeErr := out.Close(); err == nil {
		err = closeErr
	}
	if err != nil {
		os.Remove(path)
	}
	return err
}
