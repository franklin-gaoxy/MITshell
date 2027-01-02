//go:build desktop

package main

import (
	"context"
	"embed"
	"errors"
	"log"
	"mitshell/internal/compose"
	"mitshell/internal/launch"
	"mitshell/internal/prefs"
	"mitshell/internal/protect"
	"mitshell/internal/secrets"
	"mitshell/internal/session"
	"os"
	"os/exec"
	"path/filepath"

	"github.com/wailsapp/wails/v2"
	"github.com/wailsapp/wails/v2/pkg/options"
	"github.com/wailsapp/wails/v2/pkg/options/assetserver"
	"github.com/wailsapp/wails/v2/pkg/runtime"
)

//go:embed all:frontend/dist
var ui embed.FS

type Bridge struct {
	control   desktopControl
	peers     *compose.Hub
	files     transferSlot
	edits     editorSessions
	location  *prefs.Location
	ctx       context.Context
	transport *session.Manager
	prefs     *prefs.Store
	secrets   *secrets.Store
}

// LoadSecret 返回会话记住的凭据；found 为 false 表示需要用户输入。
func (b *Bridge) LoadSecret(key string) (secrets.LoadReply, error) {
	return b.secrets.Load(key)
}
func (b *Bridge) SaveSecret(key string, value secrets.Value) error {
	return b.secrets.Save(key, value)
}
func (b *Bridge) DeleteSecret(key string) error {
	return b.secrets.Delete(key)
}

func (b *Bridge) ConnectSSH(req session.Request) (session.Result, error) {
	return b.transport.Connect(b.ctx, req)
}
func (b *Bridge) ReadSSH(id string) string { return b.transport.Read(id) }
func (b *Bridge) ResizeSSH(id string, cols, rows int) error {
	return b.transport.Resize(id, cols, rows)
}
func (b *Bridge) CloseSSH(id string) { b.transport.Close(id) }

func (b *Bridge) StartLog(id string, opts session.LogOptions) (string, error) {
	return b.transport.StartLog(id, opts)
}
func (b *Bridge) StopLog(id string) error { return b.transport.StopLog(id) }

// PauseLog 启停当前分卷的数据捕获。
func (b *Bridge) PauseLog(id string, paused bool) error { return b.transport.PauseLog(id, paused) }

// OpenLog 只用系统文本查看器打开记录器返回的路径，不执行日志文件。
func (b *Bridge) OpenLog(id string) error {
	file, err := b.transport.LogPath(id)
	if err != nil {
		return err
	}
	cmd := exec.Command(filepath.Join(os.Getenv("WINDIR"), "System32", "notepad.exe"), file)
	if err = cmd.Start(); err != nil {
		return err
	}
	return cmd.Process.Release()
}

func (b *Bridge) OpenLogs(id, dir string) error {
	if file, err := b.transport.LogPath(id); err == nil {
		dir = filepath.Dir(file)
	}
	if !session.ValidLogDirectory(dir) {
		return os.ErrInvalid
	}
	if dir == "" {
		dir = b.transport.LogRoot()
	}
	if err := os.MkdirAll(dir, 0700); err != nil {
		return err
	}
	cmd := exec.Command(filepath.Join(os.Getenv("WINDIR"), "explorer.exe"), dir)
	if err := cmd.Start(); err != nil {
		return err
	}
	return cmd.Process.Release()
}

// ComposePeers 仅列出其他窗口的已连接会话。当前窗口的目标由工作区快照提供。
func (b *Bridge) ComposePeers() ([]compose.Target, error) {
	return b.peers.Targets()
}

func (b *Bridge) Send(in session.Input) (session.Receipt, error) {
	if compose.IsPeer(in.SessionID) {
		return b.peers.Send(in)
	}
	return b.transport.Send(in)
}

func (b *Bridge) LoadPreferences() prefs.LoadReply {
	reply := b.prefs.Load()
	if b.location != nil && b.location.Notice != "" {
		reply.Notice = b.location.Notice + " " + reply.Notice
	}
	return reply
}

func (b *Bridge) SavePreferences(global map[string]any) error {
	_, err := b.prefs.Save(global)
	return err
}

// SaveCatalogPreferences 在同一次保存中迁移或移除选中会话对应的凭据。
func (b *Bridge) SaveCatalogPreferences(global map[string]any, changes []secrets.KeyChange) error {
	return b.secrets.UpdateCatalog(changes, func() error {
		return b.SavePreferences(global)
	})
}

// SaveBatchPreferences 密码单独传入，只给本次追加的会话写入凭据。
func (b *Bridge) SaveBatchPreferences(global map[string]any, count int, password string) error {
	profiles, ok := global["profiles"].([]any)
	if !ok || count < 1 || count > secrets.MaxBatch || count > len(profiles) {
		return errors.New("批量会话数量无效")
	}
	keys := make([]string, 0, count)
	seen := make(map[string]bool)
	for i, entry := range profiles {
		p, _ := entry.(map[string]any)
		group, groupOK := p["group"].(string)
		name, nameOK := p["name"].(string)
		key := group + "/" + name
		if !groupOK || !nameOK || name == "" {
			return errors.New("会话名称或分组无效")
		}
		if i >= len(profiles)-count {
			if seen[key] {
				return errors.New("会话标识冲突，请检查分组和名称")
			}
			keys = append(keys, key)
		}
		seen[key] = true
	}
	// 复用原保存入口的版本检查和文件备份。
	return b.secrets.CreatePasswords(keys, password, func() error {
		return b.SavePreferences(global)
	})
}

func (b *Bridge) Fullscreen(enabled bool) {
	if enabled {
		runtime.WindowFullscreen(b.ctx)
	} else {
		runtime.WindowUnfullscreen(b.ctx)
	}
}

func (b *Bridge) Quit() {
	runtime.Quit(b.ctx)
}

// NewWindow opens another independent window as a second process.
func (b *Bridge) NewWindow() error {
	exe, err := os.Executable()
	if err != nil {
		return err
	}
	return launch.NewWindow(exe)
}

func main() {
	cfgDir, err := os.UserConfigDir()
	if err != nil {
		log.Fatal(err)
	}
	location, err := prefs.OpenLocation(filepath.Join(cfgDir, "MITshell"))
	if err != nil {
		log.Fatal(err)
	}
	defer location.Close()
	bridge := &Bridge{
		location:  location,
		transport: session.NewManager(filepath.Join(location.Root, "hostkeys")),
		prefs:     prefs.NewDirectoryStore(filepath.Join(location.Root, "settings.json")),
		secrets:   secrets.NewStore(filepath.Join(location.Root, "credentials.json"), protect.NewDPAPI("MITshell credentials")),
	}
	if err := bridge.prefs.Migrate(); err != nil {
		location.Notice = "会话目录迁移失败，原始配置已保留。" + err.Error()
	}
	bridge.transport.ManagedKey = bridge.secrets.Signer
	bridge.transport.OnLogFailure = func(id string) { runtime.EventsEmit(bridge.ctx, "log-failed", id) }
	bridge.peers = compose.Open(location.Root, peerInput{bridge})
	defer bridge.peers.Close()
	err = wails.Run(&options.App{
		Title: "MITshell", Width: 1180, Height: 760, MinWidth: 760, MinHeight: 460,
		AssetServer: &assetserver.Options{Assets: ui},
		OnStartup: func(ctx context.Context) {
			bridge.ctx = ctx
			listener, err := compose.ListenControl(location.Root, bridge.controlRequest)
			if err != nil {
				log.Print("MITshell 本机控制服务无法启动")
				return
			}
			context.AfterFunc(ctx, func() { listener.Close() })
		},
		OnShutdown: func(context.Context) { bridge.transport.Shutdown() },
		Bind:       []interface{}{bridge},
	})
	if err != nil {
		log.Fatal(err)
	}
}
