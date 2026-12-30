package automation

import (
	"context"
	"encoding/json"
	"errors"
	"net"
	"os"
	"path/filepath"
	"strconv"
	"time"

	"mitshell/internal/secrets"
	"mitshell/internal/session"
	"mitshell/internal/sshpolicy"

	"golang.org/x/crypto/ssh"
	"golang.org/x/crypto/ssh/knownhosts"
)

type profile struct {
	PasswordEnv, KeyFile, PassphraseEnv string
	Credential, ManagedID               string `json:"-"`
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

// 先验证主机密钥，仅使用本机授权的认证方式。
func dial(ctx context.Context, p profile, hosts string) (*ssh.Client, string) {
	return dialWith(ctx, p, hosts, nil)
}
func dialWith(ctx context.Context, p profile, hosts string, desktop *Desktop) (*ssh.Client, string) {
	check, methods, code := authentication(p, hosts, desktop)
	if code != "" {
		return nil, code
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
	code = "TRANSPORT_ERROR"
	config := &ssh.ClientConfig{User: p.Username, Auth: methods, HostKeyCallback: func(name string, remote net.Addr, key ssh.PublicKey) error {
		err := check(name, remote, key)
		if err != nil {
			code = err.Error()
		} else {
			code = "AUTH_FAILED"
		}
		return err
	}}
	config.HostKeyAlgorithms = sshpolicy.HostKeyAlgorithms()
	stop := context.AfterFunc(ctx, func() { conn.Close() })
	c, channels, requests, err := ssh.NewClientConn(conn, addr, config)
	if !stop() || err != nil {
		conn.Close()
		return nil, code
	}
	conn.SetDeadline(time.Time{})
	return ssh.NewClient(c, channels, requests), ""
}

func authentication(p profile, hosts string, d *Desktop) (ssh.HostKeyCallback, []ssh.AuthMethod, string) {
	if p.AuthMode == "saved" {
		if d == nil || d.Secrets == nil || p.Credential == "" {
			return nil, nil, "DENIED"
		}
		manager := session.NewManager(filepath.Join(filepath.Dir(d.Settings), "hostkeys"))
		manager.ManagedKey = d.Secrets.Signer
		var auth []ssh.AuthMethod
		keyPath := ""
		if p.ManagedID != "" {
			keyPath = "managed:" + p.ManagedID
		} else {
			entry, err := d.Secrets.Load(p.Credential)
			if err != nil || !entry.Found {
				return nil, nil, "CREDENTIAL_REQUIRED"
			}
			switch entry.Value.Method {
			case secrets.Password:
				if entry.Value.Password != "" {
					auth = []ssh.AuthMethod{ssh.Password(entry.Value.Password)}
				}
			case secrets.Key:
				keyPath = entry.Value.KeyFile
			default:
				return nil, nil, "AUTH_FAILED"
			}
		}
		if keyPath != "" {
			method, err := manager.KeyAuth(keyPath)
			if err != nil {
				return nil, nil, "AUTH_FAILED"
			}
			auth = []ssh.AuthMethod{method}
		}
		return manager.CheckPinned, auth, ""
	}
	check, err := knownhosts.New(hosts)
	if err != nil {
		return nil, nil, "HOST_KEY_REQUIRED"
	}
	methods, err := authMethods(p)
	if err != nil {
		return nil, nil, "AUTH_FAILED"
	}
	return func(name string, remote net.Addr, key ssh.PublicKey) error {
		err := check(name, remote, key)
		if err == nil {
			return nil
		}
		var mismatch *knownhosts.KeyError
		if errors.As(err, &mismatch) && len(mismatch.Want) == 0 {
			return errors.New("HOST_KEY_REQUIRED")
		}
		return errors.New("HOST_KEY_CHANGED")
	}, methods, ""
}
