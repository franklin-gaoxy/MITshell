package secrets

import (
	"errors"
	"maps"
)

// KeyChange 的目标为空表示删除。仅迁移密文，不解密或向前端返回凭据。
type KeyChange struct {
	From string `json:"from"`
	To   string `json:"to"`
}

// UpdateCatalog 与批量新建使用相同的锁顺序，配置写入失败时还原凭据。
func (s *Store) UpdateCatalog(changes []KeyChange, saveProfiles func() error) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.withFile(func(f *file) error {
		used := make(map[string]bool)
		for _, c := range changes {
			if !validKey(c.From) || used[c.From] {
				return errors.New("来源会话标识无效或重复")
			}
			used[c.From] = true
			if c.To != "" {
				if !validKey(c.To) || used[c.To] {
					return errors.New("目标会话标识无效或重复")
				}
				if _, exists := f.Entries[c.To]; exists {
					return errors.New("目标已有同名凭据，请更换名称或文件夹")
				}
				used[c.To] = true
			}
		}
		previous := f.Entries
		f.Entries = maps.Clone(previous)
		changed := false
		for _, c := range changes {
			if entry, ok := previous[c.From]; ok {
				changed = true
				delete(f.Entries, c.From)
				if c.To != "" {
					f.Entries[c.To] = entry
				}
			}
		}
		if !changed {
			return saveProfiles()
		}
		if err := s.write(f); err != nil {
			return err
		}
		if err := saveProfiles(); err != nil {
			f.Entries = previous
			if rollback := s.write(f); rollback != nil {
				return errors.New("配置保存失败，凭据未能还原，请检查磁盘和凭据文件")
			}
			return err
		}
		return nil
	})
}
