package prefs

import (
	"crypto/sha256"
	"encoding/json"
	"errors"
	"fmt"
	"io/fs"
	"maps"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"unicode/utf16"
)

// sessionDir 与设置文件同级，任何会话名都不能直接作为路径传入。
func (s *Store) sessionDir() string { return filepath.Join(filepath.Dir(s.path), "Sessions") }

// component 保留中英文，转义分隔符、设备名、末尾点和百分号。
func component(name string) string {
	var b strings.Builder
	for i, r := range name {
		if strings.ContainsRune(`%<>:"/\|?*`, r) || r < 32 || (i == len(name)-1 && (r == '.' || r == ' ')) {
			fmt.Fprintf(&b, "%%%02X", r)
		} else {
			b.WriteRune(r)
		}
	}
	v := b.String()
	if v == "" {
		return "%00"
	}
	if !filepath.IsLocal(v) {
		return fmt.Sprintf("%%%02X", v[0]) + v[1:]
	}
	return v
}

// folderName 编码每一层，旧式分组中的空层级也能往返。
func folderName(group string) string {
	if group == "" {
		return ""
	}
	parts := strings.Split(group, "\\")
	for i, name := range parts {
		parts[i] = component(name)
	}
	return filepath.Join(parts...)
}

// decodeName 只解析由本程序生成的转义，允许用户自行创建带百分号的文件。
func decodeName(name string) string {
	if name == "%00" {
		return ""
	}
	if decoded, err := url.PathUnescape(name); err == nil && component(decoded) == name {
		return decoded
	}
	return name
}

// tree 保存磁盘相对路径及规范化 JSON，目录的内容为空。
type tree map[string]string

// digest 与遍历顺序无关，用于拒绝覆盖另一个窗口或资源管理器的修改。
func (t tree) digest() string {
	data, _ := json.Marshal(t)
	return fmt.Sprintf("%x", sha256.Sum256(data))
}

// readTree 仅接受普通目录和 JSON 文件，拒绝跟随符号链接、损坏文件或未知内容。
func readTree(root string) (tree, []any, []string, error) {
	t := tree{}
	profiles := []any{}
	folders := []string{}
	// 文件名和真实目录决定名称与分组，移动或改名后重新读取即生效。
	err := filepath.WalkDir(root, func(path string, d fs.DirEntry, err error) error {
		if err != nil {
			return err
		}
		info, err := os.Lstat(path)
		if err != nil {
			return err
		}
		if info.Mode()&os.ModeSymlink != 0 || !info.IsDir() && !info.Mode().IsRegular() {
			return errors.New("会话目录不能包含链接或特殊文件")
		}
		if path == root {
			if !info.IsDir() {
				return errors.New("Sessions 必须是目录")
			}
			return nil
		}
		rel, err := filepath.Rel(root, path)
		if err != nil {
			return err
		}
		parts := strings.Split(rel, string(filepath.Separator))
		for i, part := range parts {
			parts[i] = decodeName(part)
		}
		if d.IsDir() {
			folders = append(folders, strings.Join(parts, "\\"))
			t[rel] = ""
			return nil
		}
		if !strings.EqualFold(filepath.Ext(path), ".json") || info.Size() > 1<<20 {
			return fmt.Errorf("会话文件格式或大小异常：%s", rel)
		}
		raw, err := os.ReadFile(path)
		if err != nil {
			return err
		}
		var p map[string]any
		if json.Unmarshal(raw, &p) != nil || p == nil {
			return fmt.Errorf("会话文件损坏：%s", rel)
		}
		name, _ := p["name"].(string)
		if fileName(name) != d.Name() {
			name = decodeName(strings.TrimSuffix(d.Name(), filepath.Ext(path)))
		}
		p["name"] = name
		p["group"] = strings.Join(parts[:len(parts)-1], "\\")
		profiles = append(profiles, p)
		t[rel] = string(raw)
		return nil
	})
	return t, profiles, folders, err
}

// fileName 超长名称以摘要代替，原名仍保存在 JSON 中。
func fileName(name string) string {
	v := component(name)
	if len(utf16.Encode([]rune(v))) > 245 {
		v = fmt.Sprintf("long-%x", sha256.Sum256([]byte(name)))
	}
	return v + ".json"
}

// expand 只在内存中重建前端与 MCP 需要的列表，读取失败时拒绝覆盖。
func (s *Store) expand(reply LoadReply, version int) LoadReply {
	if !s.files || version != 3 || reply.ReadOnly {
		return reply
	}
	t, profiles, folders, err := readTree(s.sessionDir())
	if err != nil {
		return LoadReply{Notice: "无法读取会话目录，已禁止保存：" + err.Error(), ReadOnly: true}
	}
	s.stamp = t.digest()
	reply.Global["profiles"], reply.Global["sessionFolders"] = profiles, folders
	return reply
}

// planTree 规范化不同调用者传来的 Go 数组类型，创建空目录并检测 Windows 同名冲突。
func planTree(global map[string]any) (tree, error) {
	var rows []map[string]any
	var dirs []string
	raw, err := json.Marshal(global["profiles"])
	if err != nil || json.Unmarshal(raw, &rows) != nil {
		return nil, errors.New("会话配置无效")
	}
	raw, err = json.Marshal(global["sessionFolders"])
	if err != nil || json.Unmarshal(raw, &dirs) != nil {
		return nil, errors.New("文件夹配置无效")
	}
	t, seen := tree{}, map[string]string{}
	// 逐级记录父目录，拒绝文件和目录相互覆盖。
	put := func(path, data string) error {
		for ; path != "" && path != "."; path = filepath.Dir(path) {
			k := strings.ToLower(path)
			if prior, ok := seen[k]; ok {
				if prior != path || data != "" || t[prior] != "" {
					return errors.New("Windows 文件名冲突，请检查大小写或同名目录：" + path)
				}
				break
			}
			if !filepath.IsLocal(path) {
				return errors.New("无效的会话路径")
			}
			t[path], seen[k], data = data, path, ""
		}
		return nil
	}
	for _, d := range dirs {
		if err := put(folderName(d), ""); err != nil {
			return nil, err
		}
	}
	for _, p := range rows {
		name, _ := p["name"].(string)
		group, ok := p["group"].(string)
		if name == "" || !ok {
			return nil, errors.New("会话名称或文件夹无效")
		}
		for key := range p {
			switch key {
			case "name", "host", "port", "user", "group", "encoding", "display", "modifiedAt", "description", "keyId", "logging", "keepAlive":
			default:
				return nil, errors.New("会话文件含未知字段")
			}
		}
		delete(p, "group")
		data, err := json.MarshalIndent(p, "", "  ")
		if err != nil {
			return nil, err
		}
		if err := put(filepath.Join(folderName(group), fileName(name)), string(data)+"\n"); err != nil {
			return nil, err
		}
	}
	return t, nil
}

// saveTree 在设置锁内准备新目录，再交换目录和设置文件。保留一代旧目录供恢复。
func (s *Store) saveTree(next File) error {
	root := s.sessionDir()
	t, err := planTree(next.Global)
	if err != nil {
		return err
	}
	next.Global = maps.Clone(next.Global)
	delete(next.Global, "profiles")
	delete(next.Global, "sessionFolders")
	// 备份摘要只用于确认上一代目录属于本程序，避免轮换同名的用户文件夹。
	save := func() error {
		data, err := json.MarshalIndent(next, "", "  ")
		if err != nil {
			return err
		}
		return writeAtomic(s.path, append(data, '\n'))
	}
	stamp := t.digest()
	if stamp == s.stamp {
		return save()
	}
	old, _, _, err := readTree(root)
	exists := err == nil
	if err != nil && !errors.Is(err, fs.ErrNotExist) {
		return err
	}
	if exists && old.digest() != s.stamp || !exists && s.stamp != "" {
		return errors.New("会话目录已变更，请重新打开会话管理器后再保存")
	}
	stage, err := os.MkdirTemp(filepath.Dir(root), ".sessions-*")
	if err != nil {
		return err
	}
	defer os.RemoveAll(stage)
	for rel, body := range t {
		path := filepath.Join(stage, rel)
		dir := path
		if body != "" {
			dir = filepath.Dir(path)
		}
		if err := os.MkdirAll(dir, 0700); err != nil {
			return err
		}
		if body != "" {
			if err := os.WriteFile(path, []byte(body), 0600); err != nil {
				return err
			}
		}
	}
	backup := root + ".bak"
	previous := stage + ".previous"
	rotated := false
	if exists {
		if _, err := os.Lstat(backup); err == nil {
			prior, _, _, err := readTree(backup)
			if err != nil || prior.digest() != next.SessionBackup {
				return errors.New("Sessions.bak 已被修改，请先将它移到其他位置")
			}
			if err := os.Rename(backup, previous); err != nil {
				return err
			}
			rotated = true
			// 未提交时优先保留原备份；提交后只清理已核对的旧副本。
			defer func() {
				if rotated {
					_ = os.Rename(previous, backup)
				} else {
					_ = os.RemoveAll(previous)
				}
			}()
		}
		if err := os.Rename(root, backup); err != nil {
			return err
		}
		next.SessionBackup = s.stamp
	}
	if err = os.Rename(stage, root); err == nil {
		if err = save(); err == nil {
			rotated = false
			s.stamp = stamp
			return nil
		}
		if os.Rename(root, stage) != nil {
			return errors.New("设置写入失败，请检查 Sessions 和 Sessions.bak")
		}
	}
	if exists && os.Rename(backup, root) != nil {
		return errors.New("目录还原失败，原会话保留在 Sessions.bak")
	}
	return err
}

// Migrate 在桌面启动时将旧版会话转换一次，失败则保留旧设置。
func (s *Store) Migrate() error {
	// 已升级的用户启动时只检查设置版本，让首次 Load 负责读取目录。
	var header struct {
		SchemaVersion int `json:"schemaVersion"`
	}
	raw, err := os.ReadFile(s.path)
	if os.IsNotExist(err) {
		// 主文件缺失时旧版备份可能仍有内嵌会话，不能用空目录遮住它。
		if _, backupErr := os.Stat(s.path + ".bak"); !os.IsNotExist(backupErr) {
			return nil
		}
		if _, err := os.Lstat(s.sessionDir()); os.IsNotExist(err) {
			return os.MkdirAll(s.sessionDir(), 0700)
		}
		return nil
	}
	if err != nil || json.Unmarshal(raw, &header) != nil || header.SchemaVersion >= 3 {
		return nil
	}
	r := s.Load()
	if r.ReadOnly || r.Notice != "" || r.Global == nil || s.stamp != "" {
		return nil
	}
	_, err = s.Save(r.Global)
	return err
}
