package transfer

import (
	"context"
	"crypto/rand"
	"errors"
	"os"
	"path"
	"path/filepath"
	"sort"
	"strings"
)

// LocalList 向当前桌面窗口返回目录元数据和本次浏览标识。
type LocalList struct {
	Path    string        `json:"path"`
	Token   string        `json:"token"`
	Parent  bool          `json:"parent"`
	Entries []RemoteEntry `json:"entries"`
}

// LocalView 由窗口传输槽串行使用，路径来源仅限本机目录和原生选择器。
type LocalView struct {
	id, token, dir string
	info           os.FileInfo
	entries        map[string]os.FileInfo
}

// check 拒绝过期列表、跨连接重用和已被替换的本机目录。
func (v *LocalView) check(id, token string) error {
	if id == "" || id != v.id || token == "" || token != v.token {
		return errors.New("本地目录已失效，请刷新")
	}
	info, err := os.Stat(v.dir)
	if err != nil || !os.SameFile(v.info, info) {
		return errors.New("本地目录已变化，请重新选择")
	}
	return nil
}

// item 仅接受已列出的单个普通项目，使用前再次检查类型和文件身份。
func (v *LocalView) item(name string, directory bool) (string, error) {
	old := v.entries[name]
	if old == nil || !localComponent(name) {
		return "", errors.New("请选择列表中的项目")
	}
	file := filepath.Join(v.dir, name)
	current, err := os.Lstat(file)
	if err != nil || !os.SameFile(old, current) || current.IsDir() != directory || !(current.IsDir() || current.Mode().IsRegular()) {
		return "", errors.New("本地项目已变化，请刷新")
	}
	return file, nil
}

// Browse 只提交成功读取的目录。chosen 必须来自桌面端原生目录选择器。
func (v *LocalView) Browse(ctx context.Context, id, token, action, name, chosen string) (LocalList, error) {
	var out LocalList
	var dir string
	var err error
	switch action {
	case "home":
		dir, err = os.UserHomeDir()
	case "path":
		dir = filepath.FromSlash(name)
		if !filepath.IsAbs(dir) || strings.HasPrefix(dir, `\\`) {
			return out, errors.New("请输入本地磁盘绝对路径，如 D:\\资料")
		}
	case "choose":
		dir = chosen
	case "up", "enter", "refresh":
		if err = v.check(id, token); err != nil {
			return out, err
		}
		dir = v.dir
		if action == "up" {
			dir = filepath.Dir(dir)
		}
		if action == "enter" {
			dir, err = v.item(name, true)
		}
	default:
		return out, errors.New("无效的本地目录操作")
	}
	if err != nil {
		return out, err
	}
	if id == "" || !filepath.IsAbs(dir) {
		return out, errors.New("未选择本地目录")
	}
	dir = filepath.Clean(dir)
	info, err := os.Stat(dir)
	if err != nil {
		return out, err
	}
	files, err := os.ReadDir(dir)
	if err != nil {
		return out, err
	}
	items := make(map[string]os.FileInfo)
	out = LocalList{Path: dir, Token: rand.Text(), Parent: filepath.Dir(dir) != dir, Entries: make([]RemoteEntry, 0, len(files))}
	for _, f := range files {
		if err := ctx.Err(); err != nil {
			return LocalList{}, err
		}
		i, err := f.Info()
		if err != nil || !localComponent(f.Name()) {
			continue
		}
		if i.IsDir() || i.Mode().IsRegular() {
			items[f.Name()] = i
		}
		out.Entries = append(out.Entries, RemoteEntry{Name: f.Name(), Directory: i.IsDir(), Regular: i.Mode().IsRegular(), Size: i.Size(), Modified: i.ModTime().UnixMilli()})
	}
	// 文件夹优先，名称按 Windows 常用的不区分大小写方式排列。
	sort.SliceStable(out.Entries, func(i, j int) bool {
		a, b := out.Entries[i], out.Entries[j]
		if a.Directory != b.Directory {
			return a.Directory
		}
		return strings.ToLower(a.Name) < strings.ToLower(b.Name)
	})
	*v = LocalView{id: id, token: out.Token, dir: dir, info: info, entries: items}
	return out, nil
}

// ItemRequest 只传目录标识和单个名称，不接受前端指定本机绝对路径。
type ItemRequest struct {
	Token  string `json:"token"`
	Remote string `json:"remote"`
	Name   string `json:"name"`
	Folder bool   `json:"folder"`
	Upload bool   `json:"upload"`
	Job    string `json:"job"`
}

// Transfer 使用原有独占创建、目录递归和取消机制，下载时不合并或覆盖。
func (v *LocalView) Transfer(ctx context.Context, m *Manager, id string, r ItemRequest, p Progress) (FolderResult, error) {
	var out FolderResult
	if err := v.check(id, r.Token); err != nil {
		return out, err
	}
	if !localComponent(r.Name) || !path.IsAbs(r.Remote) || path.Clean(r.Remote) != r.Remote || r.Job == "" {
		return out, errors.New("目标路径或名称无效")
	}
	remote, local := r.Remote, v.dir
	var err error
	if r.Upload {
		local, err = v.item(r.Name, r.Folder)
		if err != nil {
			return out, err
		}
	} else {
		remote = path.Join(remote, r.Name)
	}
	if r.Folder {
		return m.TransferFolder(ctx, id, remote, local, r.Upload, p)
	}
	if r.Upload {
		err = m.UploadFile(ctx, id, remote, local, p)
	} else {
		err = m.DownloadFile(ctx, id, remote, filepath.Join(local, r.Name), p)
	}
	out.Name = r.Name
	return out, err
}
