package session

import (
	"context"
	"crypto/ed25519"
	"crypto/rand"
	"encoding/base64"
	"encoding/pem"
	"io"
	"net"
	"os"
	"path/filepath"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"golang.org/x/crypto/ssh"
)

// Loopback fixture accepts a PTY and echoes bytes. It never starts a process.
func serve(conn net.Conn, cfg *ssh.ServerConfig, sizes chan [2]uint32, keepAlive chan<- bool) {
	defer conn.Close()
	conn.SetDeadline(time.Now().Add(8 * time.Second))
	server, chans, requests, err := ssh.NewServerConn(conn, cfg)
	if err != nil {
		return
	}
	defer server.Close()
	go func() {
		for req := range requests {
			if keepAlive != nil && req.Type == "keepalive@openssh.com" {
				select {
				case keepAlive <- !req.WantReply:
				default:
				}
			}
			req.Reply(false, nil)
		}
	}()
	for incoming := range chans {
		channel, reqs, err := incoming.Accept()
		if err != nil {
			return
		}
		go func() {
			for req := range reqs {
				switch req.Type {
				case "pty-req":
					var x struct {
						Term       string
						W, H, X, Y uint32
						Modes      string
					}
					if ssh.Unmarshal(req.Payload, &x) != nil || x.Term != "xterm-256color" {
						req.Reply(false, nil)
						continue
					}
					sizes <- [2]uint32{x.W, x.H}
					req.Reply(true, nil)
				case "shell":
					req.Reply(true, nil)
					go func() { io.Copy(channel, channel); channel.Close() }()
				case "window-change":
					var x struct{ W, H, X, Y uint32 }
					ssh.Unmarshal(req.Payload, &x)
					sizes <- [2]uint32{x.W, x.H}
				default:
					req.Reply(false, nil)
				}
			}
		}()
	}
}

func TestInteractiveSSH(t *testing.T) {
	l, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	defer l.Close()
	var attempts atomic.Int32
	makeServer := func() *ssh.ServerConfig {
		_, priv, err := ed25519.GenerateKey(rand.Reader)
		if err != nil {
			t.Fatal(err)
		}
		signer, err := ssh.NewSignerFromKey(priv)
		if err != nil {
			t.Fatal(err)
		}
		cfg := &ssh.ServerConfig{PasswordCallback: func(meta ssh.ConnMetadata, p []byte) (*ssh.Permissions, error) {
			attempts.Add(1)
			if meta.User() != "test" || string(p) != "fixture" {
				return nil, disconnected
			}
			return nil, nil
		}}
		cfg.AddHostKey(signer)
		return cfg
	}
	var config atomic.Pointer[ssh.ServerConfig]
	config.Store(makeServer())
	keepAlive := make(chan bool, 1)
	sizes := make(chan [2]uint32, 16)
	go func() {
		for {
			c, err := l.Accept()
			if err != nil {
				return
			}
			go serve(c, config.Load(), sizes, keepAlive)
		}
	}()
	m := NewManager(filepath.Join(t.TempDir(), "hostkeys"))
	defer m.Shutdown()
	req := Request{Host: "127.0.0.1", Port: l.Addr().(*net.TCPAddr).Port, User: "test", Password: "fixture", Cols: 90, Rows: 27}
	dial := func() (Result, error) { return m.Connect(context.Background(), req) }
	prompt, err := dial()
	if err != nil || prompt.Fingerprint == "" || prompt.ID != "" || attempts.Load() != 0 {
		t.Fatal("unknown host reached authentication", err)
	}
	req.Trust = "wrong"
	if _, err := dial(); err != changed || attempts.Load() != 0 {
		t.Fatal("accepted mismatched confirmation", err)
	}
	req.Trust = prompt.Fingerprint
	req.Password = "wrong"
	if _, err := dial(); err == nil {
		t.Fatal("accepted invalid password")
	}
	req.Trust = ""
	req.Password = "fixture"
	checkSize := func(cols, rows uint32) {
		t.Helper()
		select {
		case got := <-sizes:
			if got != [2]uint32{cols, rows} {
				t.Fatal(got)
			}
		case <-time.After(3 * time.Second):
			t.Fatal("missing size")
		}
	}
	open := func() string {
		t.Helper()
		res, err := dial()
		if err != nil || res.ID == "" {
			t.Fatal("open", err)
		}
		checkSize(90, 27)
		return res.ID
	}
	req.KeepAliveSeconds = 1
	req.TCPKeepAlive = true
	a := open()
	select {
	case ok := <-keepAlive:
		if !ok {
			t.Fatal("保活请求不应等待响应")
		}
	case <-time.After(3 * time.Second):
		t.Fatal("未收到 SSH 保活请求")
	}
	req.KeepAliveSeconds = 0
	req.TCPKeepAlive = false
	req.Encoding = "GBK"
	b := open()
	if a == b {
		t.Fatal("reused id")
	}
	if m.Resize(b, 120, 34) != nil {
		t.Fatal("resize")
	}
	checkSize(120, 34)
	echo := func(id string) {
		t.Helper()
		text := "中文\r\x03"
		receipt, err := m.Send(Input{1, id, "terminal", text})
		if err != nil || receipt.Output != "" || receipt.SessionID != id {
			t.Fatal("write", err)
		}
		var got string
		for len(got) < len(text) {
			data, err := base64.StdEncoding.DecodeString(m.Read(id))
			if err != nil || len(data) == 0 {
				t.Fatal("read", err)
			}
			got += string(data)
		}
		if got != text {
			t.Fatal("input changed")
		}
	}
	textBase, err := m.StartLog(a, logOptions("text"))
	if err != nil {
		t.Fatal(err)
	}
	rawBase, err := m.StartLog(b, logOptions("raw"))
	if err != nil {
		t.Fatal(err)
	}
	echo(a)
	echo(b)
	if m.StopLog(b) != nil {
		t.Fatal("stop raw")
	}
	got, err := os.ReadFile(rawBase + "-000001.bin")
	if err != nil || string(got) != "\xd6\xd0\xce\xc4\r\x03" {
		t.Fatal("raw output mismatch", err)
	}
	if _, err := m.Send(Input{1, b, "terminal", "拒绝🙂"}); err == nil {
		t.Fatal("GBK accepted emoji")
	}
	echo(a)
	m.Close(a)
	got, err = os.ReadFile(textBase + "-000001.txt")
	if err != nil || string(got) != "中文\n中文\n" {
		t.Fatal("text output mismatch", err)
	}
	echo(b)
	// Leave one PTY unread with more data than the SSH window. The other
	// must stay responsive, including Ctrl+C, and close must unblock writers.
	slow := open()
	ready := make(chan struct{})
	done := make(chan struct{})
	go func() {
		defer close(done)
		block := strings.Repeat("x", 32768)
		for i := 0; i < 256; i++ {
			if i == 64 {
				close(ready)
			}
			if _, err := m.Send(Input{1, slow, "terminal", block}); err != nil {
				return
			}
		}
	}()
	select {
	case <-ready:
	case <-time.After(3 * time.Second):
		t.Fatal("load fixture did not send 2 MiB")
	}
	echo(b)
	m.Close(slow)
	select {
	case <-done:
	case <-time.After(3 * time.Second):
		t.Fatal("blocked send after close")
	}
	echo(b)
	c := open()
	if c == a {
		t.Fatal("reconnect reused id")
	}
	if _, err := m.Send(Input{1, a, "terminal", "late"}); err == nil {
		t.Fatal("stale send")
	}
	if _, err := m.Send(Input{1, b, "unknown", "late"}); err == nil {
		t.Fatal("invalid source")
	}
	before := attempts.Load()
	config.Store(makeServer())
	if _, err := dial(); err != changed || attempts.Load() != before {
		t.Fatal("changed key reached authentication", err)
	}
	m.get(c).conn.Close()
	if m.Read(c) != "" || m.get(c) != nil {
		t.Fatal("EOF not cleaned up")
	}
	m.Shutdown()
	if m.Read(b) != "" || m.Resize(b, 10, 10) == nil {
		t.Fatal("session survived shutdown")
	}
}

// TestPublicKeySSH 验证密钥文件认证能建立会话，错误密钥被拒绝。
func TestPublicKeySSH(t *testing.T) {
	// 生成客户端密钥对并写入临时文件。
	pub, priv, err := ed25519.GenerateKey(rand.Reader)
	if err != nil {
		t.Fatal(err)
	}
	keyDir := t.TempDir()
	sshPub, err := ssh.NewPublicKey(pub)
	if err != nil {
		t.Fatal(err)
	}
	// 序列化 OpenSSH 格式私钥。
	block, err := ssh.MarshalPrivateKey(priv, "")
	if err != nil {
		t.Fatal(err)
	}
	privPEM := pem.EncodeToMemory(block)
	keyPath := filepath.Join(keyDir, "client.key")
	if err := os.WriteFile(keyPath, privPEM, 0600); err != nil {
		t.Fatal(err)
	}
	authorized := sshPub.Marshal()

	// 创建仅接受公钥认证的 SSH 服务器。
	l, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	defer l.Close()
	_, hostPriv, err := ed25519.GenerateKey(rand.Reader)
	if err != nil {
		t.Fatal(err)
	}
	hostSigner, err := ssh.NewSignerFromKey(hostPriv)
	if err != nil {
		t.Fatal(err)
	}
	cfg := &ssh.ServerConfig{PublicKeyCallback: func(meta ssh.ConnMetadata, key ssh.PublicKey) (*ssh.Permissions, error) {
		if meta.User() != "test" || string(key.Marshal()) != string(authorized) {
			return nil, disconnected
		}
		return nil, nil
	}}
	cfg.AddHostKey(hostSigner)
	sizes := make(chan [2]uint32, 4)
	go func() {
		for {
			c, err := l.Accept()
			if err != nil {
				return
			}
			go serve(c, cfg, sizes, nil)
		}
	}()

	m := NewManager(filepath.Join(keyDir, "hostkeys"))
	defer m.Shutdown()
	req := Request{Host: "127.0.0.1", Port: l.Addr().(*net.TCPAddr).Port, User: "test", Cols: 80, Rows: 24}
	dial := func() (Result, error) { return m.Connect(context.Background(), req) }

	// 首次连接获取指纹。
	prompt, err := dial()
	if err != nil || prompt.Fingerprint == "" || prompt.ID != "" {
		t.Fatal("unknown host reached authentication", err)
	}
	req.Trust = prompt.Fingerprint

	// 不提供密钥文件，应认证失败。
	if _, err := dial(); err == nil {
		t.Fatal("accepted connection without key")
	}

	// 提供正确密钥文件，应成功连接。
	req.KeyFile = keyPath
	res, err := dial()
	if err != nil || res.ID == "" {
		t.Fatal("key auth failed", err)
	}
	select {
	case got := <-sizes:
		if got != [2]uint32{80, 24} {
			t.Fatal("wrong size", got)
		}
	case <-time.After(3 * time.Second):
		t.Fatal("missing size")
	}

	// 提供错误密钥文件，应被拒绝。
	_, other, err := ed25519.GenerateKey(rand.Reader)
	if err != nil {
		t.Fatal(err)
	}
	wrongBlock, err := ssh.MarshalPrivateKey(other, "")
	if err != nil {
		t.Fatal(err)
	}
	wrongPEM := pem.EncodeToMemory(wrongBlock)
	wrongPath := filepath.Join(keyDir, "wrong.key")
	if err := os.WriteFile(wrongPath, wrongPEM, 0600); err != nil {
		t.Fatal(err)
	}
	req.KeyFile = wrongPath
	if _, err := dial(); err == nil {
		t.Fatal("accepted wrong key")
	}

	m.Close(res.ID)
}
