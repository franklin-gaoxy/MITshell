package secrets

import "errors"

// MaxBatch 限制单次批量操作持锁时长和配置增量。
const MaxBatch = 1024

// CreatePasswords 仅为新增会话创建密码。全部加密成功后一次落盘，
// 配置保存失败时在同一把锁内撤销本批新增项，不覆盖或移除原有凭据。
func (s *Store) CreatePasswords(keys []string, password string, saveProfiles func() error) error {
	if len(keys) == 0 || len(keys) > MaxBatch || saveProfiles == nil {
		return errors.New("批量会话数量无效")
	}
	if password == "" || len(password) > 4096 {
		return errors.New("请填写密码，最多 4096 字节")
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.withFile(func(f *file) error {
		for _, key := range keys {
			if !validKey(key) {
				return errors.New("会话标识过长或无效，请检查分组名称")
			}
			if _, exists := f.Entries[key]; exists {
				return errors.New("已有同名凭据，未覆盖原密码。请更换分组或检查会话列表")
			}
			cipher, err := s.protect.Seal([]byte(password))
			if err != nil || len(cipher) == 0 {
				return errors.New("无法加密批量会话密码")
			}
			f.Entries[key] = record{Method: Password, Cipher: cipher}
		}
		if err := s.write(f); err != nil {
			return err
		}
		if err := saveProfiles(); err != nil {
			for _, key := range keys {
				delete(f.Entries, key)
			}
			if rollback := s.write(f); rollback != nil {
				return errors.New("会话未创建，新增凭据未能撤销，请检查凭据文件和磁盘空间")
			}
			return err
		}
		return nil
	})
}
