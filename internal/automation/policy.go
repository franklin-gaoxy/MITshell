package automation

import (
	"bytes"
	"encoding/hex"
	"encoding/json"
	"errors"
	"io"
	"os"
	"path/filepath"
	"strings"

	"golang.org/x/crypto/ssh"
)

// 只允许在本机策略中引用凭据。工具输入、可写设置、工具结果均不传递凭据。
type grant struct {
	ProfileID       string
	AuthMode        string
	PasswordEnv     string
	KeyFile         string
	PassphraseEnv   string
	AllowedCommands []string
}

func readPolicy(path string) (map[string]profile, bool) {
	if path == "" {
		return nil, false
	}
	data, e := os.ReadFile(path)
	if e != nil {
		return nil, false
	}
	var policy struct{ Profiles []grant }
	dec := json.NewDecoder(bytes.NewReader(data))
	dec.DisallowUnknownFields()
	if dec.Decode(&policy) != nil || dec.Decode(new(any)) != io.EOF || policy.Profiles == nil {
		return nil, false
	}
	rules := map[string]profile{}
	for _, g := range policy.Profiles {
		if _, err := hex.DecodeString(g.ProfileID); err != nil || len(g.ProfileID) != 64 || rules[g.ProfileID].ProfileID != "" {
			return nil, false
		}
		switch g.AuthMode {
		case "none", "saved":
			if g.PasswordEnv != "" || g.KeyFile != "" || g.PassphraseEnv != "" {
				return nil, false
			}
		case "password":
			if g.PasswordEnv == "" || g.KeyFile != "" || g.PassphraseEnv != "" {
				return nil, false
			}
		case "privateKey":
			if !filepath.IsAbs(g.KeyFile) || g.PasswordEnv != "" {
				return nil, false
			}
		default:
			return nil, false
		}
		for _, cmd := range g.AllowedCommands {
			if strings.TrimSpace(cmd) == "" {
				return nil, false
			}
		}
		rules[g.ProfileID] = profile{ProfileID: g.ProfileID, AuthMode: g.AuthMode, AllowedCommands: g.AllowedCommands, PasswordEnv: g.PasswordEnv, KeyFile: g.KeyFile, PassphraseEnv: g.PassphraseEnv}
	}
	return rules, true
}

func authMethods(p profile) ([]ssh.AuthMethod, error) {
	missing := errors.New("credentials unavailable")
	switch p.AuthMode {
	case "none", "saved":
		return nil, nil
	case "password":
		pwd := os.Getenv(p.PasswordEnv)
		if pwd == "" {
			return nil, missing
		}
		return []ssh.AuthMethod{ssh.Password(pwd)}, nil
	case "privateKey":
		data, e := os.ReadFile(p.KeyFile)
		if e != nil {
			return nil, missing
		}
		var signer ssh.Signer
		if p.PassphraseEnv == "" {
			signer, e = ssh.ParsePrivateKey(data)
		} else {
			pass := os.Getenv(p.PassphraseEnv)
			if pass == "" {
				return nil, missing
			}
			signer, e = ssh.ParsePrivateKeyWithPassphrase(data, []byte(pass))
		}
		if e != nil {
			return nil, missing
		}
		return []ssh.AuthMethod{ssh.PublicKeys(signer)}, nil
	}
	return nil, missing
}
