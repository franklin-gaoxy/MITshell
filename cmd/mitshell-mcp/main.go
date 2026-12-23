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
)

func main() {
	home, err := os.UserHomeDir()
	if err != nil {
		log.Fatal("No local user directory")
	}
	profile := flag.String("profile", "", "local profile file (required)")
	hosts := flag.String("known-hosts", filepath.Join(home, ".ssh", "known_hosts"), "trusted OpenSSH host keys")
	flag.Parse()
	if *profile == "" {
		log.Fatal("Specify -profile FILE. Only stdio transport is supported.")
	}
	service, err := automation.New(*profile, *hosts)
	if err != nil {
		log.Fatal(err)
	}
	defer service.Close()
	server := automation.Server(service)
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt)
	defer stop()
	if err := server.Run(ctx, &mcp.StdioTransport{}); err != nil && ctx.Err() == nil {
		log.Print("MCP transport closed")
	}
}
