//go:build desktop

package main

import (
	"context"
	"embed"
	"log"
	"mitshell/internal/launch"
	"mitshell/internal/prefs"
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
	ctx       context.Context
	transport *session.Manager
	prefs     *prefs.Store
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
func (b *Bridge) OpenLogs() error {
	dir := b.transport.LogRoot()
	if err := os.MkdirAll(dir, 0700); err != nil {
		return err
	}
	cmd := exec.Command(filepath.Join(os.Getenv("WINDIR"), "explorer.exe"), dir)
	if err := cmd.Start(); err != nil {
		return err
	}
	return cmd.Process.Release()
}

func (b *Bridge) Send(in session.Input) (session.Receipt, error) {
	return b.transport.Send(in)
}

func (b *Bridge) LoadPreferences() prefs.LoadReply {
	return b.prefs.Load()
}

func (b *Bridge) SavePreferences(global map[string]any) error {
	_, err := b.prefs.Save(global)
	return err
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
	bridge := &Bridge{
		transport: session.NewManager(filepath.Join(cfgDir, "MITshell", "hostkeys")),
		prefs:     prefs.NewStore(filepath.Join(cfgDir, "MITshell", "settings.json")),
	}
	bridge.transport.OnLogFailure = func(id string) { runtime.EventsEmit(bridge.ctx, "log-failed", id) }
	err = wails.Run(&options.App{
		Title: "MITshell", Width: 1180, Height: 760, MinWidth: 760, MinHeight: 460,
		AssetServer: &assetserver.Options{Assets: ui},
		OnStartup:   func(ctx context.Context) { bridge.ctx = ctx },
		OnShutdown:  func(context.Context) { bridge.transport.Shutdown() },
		Bind:        []interface{}{bridge},
	})
	if err != nil {
		log.Fatal(err)
	}
}
