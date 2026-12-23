//go:build desktop

package main

import (
	"context"
	"embed"
	"log"
	"os"
	"path/filepath"
	"mitshell/internal/launch"
	"mitshell/internal/prefs"
	"mitshell/internal/session"

	"github.com/wailsapp/wails/v2"
	"github.com/wailsapp/wails/v2/pkg/options"
	"github.com/wailsapp/wails/v2/pkg/options/assetserver"
	"github.com/wailsapp/wails/v2/pkg/runtime"
)

//go:embed all:frontend/dist
var ui embed.FS

type Bridge struct {
	ctx       context.Context
	transport session.Transport
	prefs     *prefs.Store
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
		transport: session.Echo{},
		prefs:     prefs.NewStore(filepath.Join(cfgDir, "MITshell", "settings.json")),
	}
	err = wails.Run(&options.App{
		Title: "MITshell · 本地交互预览", Width: 1180, Height: 760, MinWidth: 760, MinHeight: 460,
		AssetServer: &assetserver.Options{Assets: ui},
		OnStartup:   func(ctx context.Context) { bridge.ctx = ctx },
		Bind:        []interface{}{bridge},
	})
	if err != nil {
		log.Fatal(err)
	}
}
