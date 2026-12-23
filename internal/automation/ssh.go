package automation

import (
	"context"
	"encoding/json"
	"errors"
	"log"
	"net"
	"os"
	"strconv"
	"time"

	"golang.org/x/crypto/ssh"
	"golang.org/x/crypto/ssh/knownhosts"
)

type profile struct {
	ProfileID, Host, Username, AuthMode string
	Port                                int
	AllowedCommands                     []string
}

func load(path string) (profile, error) {
	var p profile
	data, err := os.ReadFile(path)
	if err != nil || json.Unmarshal(data, &p) != nil || p.ProfileID == "" || p.Host == "" || p.Username == "" || p.AuthMode != "none" || p.Port < 1 || p.Port > 65535 || len(p.AllowedCommands) == 0 {
		return profile{}, errors.New("invalid or disabled local profile")
	}
	return p, nil
}

// Key verification always precedes user authentication. No password or agent fallback.
func dial(ctx context.Context, p profile, hosts string) (*ssh.Client, string) {
	check, err := knownhosts.New(hosts)
	if err != nil {
		return nil, "HOST_KEY_REQUIRED"
	}
	addr := net.JoinHostPort(p.Host, strconv.Itoa(p.Port))
	ctx, cancel := context.WithTimeout(ctx, 10*time.Second)
	defer cancel()
	conn, err := (&net.Dialer{}).DialContext(ctx, "tcp", addr)
	if err != nil {
		return nil, "TRANSPORT_ERROR"
	}
	deadline, _ := ctx.Deadline()
	conn.SetDeadline(deadline)
	code := "TRANSPORT_ERROR"
	config := &ssh.ClientConfig{User: p.Username, HostKeyCallback: func(name string, remote net.Addr, key ssh.PublicKey) error {
		err := check(name, remote, key)
		if err != nil {
			var mismatch *knownhosts.KeyError
			code = "HOST_KEY_CHANGED"
			log.Printf("Untrusted host key %s %s", key.Type(), ssh.FingerprintSHA256(key))
			if errors.As(err, &mismatch) && len(mismatch.Want) == 0 {
				code = "HOST_KEY_REQUIRED"
			}
		} else {
			code = "AUTH_FAILED"
		}
		return err
	}}
	// Prefer the same Ed25519 key negotiated by modern OpenSSH clients.
	config.HostKeyAlgorithms = []string{ssh.KeyAlgoED25519}
	for _, algo := range ssh.SupportedAlgorithms().HostKeys {
		if algo != ssh.KeyAlgoED25519 {
			config.HostKeyAlgorithms = append(config.HostKeyAlgorithms, algo)
		}
	}
	stop := context.AfterFunc(ctx, func() { conn.Close() })
	c, channels, requests, err := ssh.NewClientConn(conn, addr, config)
	if !stop() || err != nil {
		conn.Close()
		return nil, code
	}
	conn.SetDeadline(time.Time{})
	return ssh.NewClient(c, channels, requests), ""
}
