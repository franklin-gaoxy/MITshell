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

func main() {
	home, err := os.UserHomeDir()
	if err != nil {
		log.Fatal("No local user directory")
	}
	profile := flag.String("profile", "", "local profile file (legacy mode)")
	hosts := flag.String("known-hosts", filepath.Join(home, ".ssh", "known_hosts"), "trusted OpenSSH host keys")
	desktop := flag.Bool("desktop", false, "Use the desktop session catalog")
	write := flag.Bool("write", false, "Allow catalog changes")
	ask := flag.Bool("confirm", false, "Ask the desktop user before each change")
	control := flag.Bool("control", false, "Enable requests to explicitly shared desktop terminals")
	policy := flag.String("policy", "", "Local remote-access grants (optional)")
	flag.Parse()
	var service *automation.Service
	if *desktop {
		if *profile != "" {
			log.Fatal("Choose -profile or -desktop")
		}
		cfg, err := os.UserConfigDir()
		if err != nil {
			log.Fatal("No settings directory")
		}
		location, err := prefs.OpenLocation(filepath.Join(cfg, "MITshell"))
		if err != nil {
			log.Fatal(err)
		}
		defer location.Close()
		store := secrets.NewStore(filepath.Join(location.Root, "credentials.json"), protect.NewDPAPI("MITshell credentials"))
		d := automation.Desktop{Control: *control, Secrets: store, Settings: filepath.Join(location.Root, "settings.json"), Policy: *policy, Write: *write}
		if *ask {
			d.Confirm = confirm
		}
		service = automation.NewDesktop(d, *hosts)
	} else {
		if *profile == "" || *write || *ask || *control || *policy != "" {
			log.Fatal("Specify -desktop or -profile FILE")
		}
		service, err = automation.New(*profile, *hosts)
		if err != nil {
			log.Fatal(err)
		}
	}
	defer service.Close()
	server := automation.Server(service)
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt)
	defer stop()
	if err := server.Run(ctx, &mcp.StdioTransport{}); err != nil && ctx.Err() == nil {
		log.Print("MCP transport closed")
	}
}
