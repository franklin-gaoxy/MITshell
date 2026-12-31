package main

import (
	"context"
	"flag"
	"log"
	"os"
	"os/signal"
	"path/filepath"

	"github.com/modelcontextprotocol/go-sdk/mcp"
	"mitshell/internal/automation"
	"mitshell/internal/prefs"
	"mitshell/internal/protect"
	"mitshell/internal/secrets"
)

// main 默认向本地 stdio 客户端公开全部工具，操作权限从同一数据目录实时读取。
func main() {
	cfg, err := os.UserConfigDir()
	if err != nil {
		log.Fatal("No settings directory")
	}
	// 兼容旧客户端的参数。旧开关只能缩小工具集和写入范围，不能替代用户授权。
	flag.Bool("desktop", false, "Compatibility: restrict tools to desktop mode")
	control := flag.Bool("control", false, "Compatibility: include shared terminal tools")
	write := flag.Bool("write", false, "Compatibility: allow changes approved in MITshell settings")
	flag.Bool("confirm", false, "Deprecated: all changes require confirmation")
	flag.String("policy", "", "Deprecated: configure per-session commands in MITshell settings")
	flag.String("known-hosts", "", "Deprecated: use MITshell host pins")
	profile := flag.String("profile", "", "Retired: configure a saved session in MITshell")
	flag.Parse()
	if *profile != "" || flag.NArg() != 0 {
		log.Fatal("请在 MITshell 设置中授权已保存会话，使用无参数模式启动")
	}
	automatic := flag.NFlag() == 0
	location, err := prefs.OpenLocation(filepath.Join(cfg, "MITshell"))
	if err != nil {
		log.Fatal(err)
	}
	defer location.Close()
	store := secrets.NewStore(filepath.Join(location.Root, "credentials.json"), protect.NewDPAPI("MITshell credentials"))
	d := automation.Desktop{
		Settings: filepath.Join(location.Root, "settings.json"), Secrets: store,
		Control: automatic || *control, Write: automatic || *write, Confirm: confirm, FromSettings: true,
	}
	service := automation.NewDesktop(d, "")
	defer service.Close()
	server := automation.Server(service)
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt)
	defer stop()
	if err := server.Run(ctx, &mcp.StdioTransport{}); err != nil && ctx.Err() == nil {
		log.Print("MCP transport closed")
	}
}
