package transfer

import (
	"bytes"
	"context"
	"crypto/ed25519"
	"crypto/rand"
	"errors"
	"github.com/pkg/sftp"
	"golang.org/x/crypto/ssh"
	"net"
	"os"
	"path/filepath"
	"testing"
	"time"
)

// fileFixture 使用回环 SSH 连接和内存文件系统，不访问外部主机或启动 shell。
func fileFixture(t *testing.T, enabled bool) *Manager {
	t.Helper()
	_, private, err := ed25519.GenerateKey(rand.Reader)
	if err != nil {
		t.Fatal(err)
	}
	key, err := ssh.NewSignerFromKey(private)
	if err != nil {
		t.Fatal(err)
	}
	cfg := &ssh.ServerConfig{NoClientAuth: true}
	cfg.AddHostKey(key)
	listener, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	defer listener.Close()
	addr := listener.Addr().String()
	socket, err := net.Dial("tcp", addr)
	if err != nil {
		t.Fatal(err)
	}
	peer, err := listener.Accept()
	if err != nil {
		t.Fatal(err)
	}
	socket.SetDeadline(time.Now().Add(10 * time.Second))
	// 测试完成后关闭回环连接。
	t.Cleanup(func() { socket.Close(); peer.Close() })
	// 只接受 SFTP 子系统；不同通道共享同一内存目录。
	go func() {
		s, channels, reqs, err := ssh.NewServerConn(peer, cfg)
		if err != nil {
			return
		}
		defer s.Close()
		go ssh.DiscardRequests(reqs)
		fs := sftp.InMemHandler()
		for ch := range channels {
			stream, requests, err := ch.Accept()
			if err != nil {
				return
			}
			req := <-requests
			var payload struct{ Name string }
			if req == nil {
				stream.Close()
				continue
			}
			ok := enabled && req.Type == "subsystem" && ssh.Unmarshal(req.Payload, &payload) == nil && payload.Name == "sftp"
			req.Reply(ok, nil)
			if ok {
				server := sftp.NewRequestServer(stream, fs)
				server.Serve()
				server.Close()
			} else {
				stream.Close()
			}
		}
	}()
	c, ch, requests, err := ssh.NewClientConn(socket, addr, &ssh.ClientConfig{User: "test", HostKeyCallback: ssh.FixedHostKey(key.PublicKey())})
	if err != nil {
		t.Fatal(err)
	}
	client := ssh.NewClient(c, ch, requests)
	// 只暴露模拟连接，其他 ID 必须被拒绝。
	return &Manager{Lookup: func(id string) *ssh.Client {
		if id == "original" {
			return client
		}
		return nil
	}}
}

// TestFileTransfer 验证二进制往返、进度、中文名、同名保护和会话隔离。
func TestFileTransfer(t *testing.T) {
	m := fileFixture(t, true)
	ctx := context.Background()
	dir, err := m.ListRemote(ctx, "original", "")
	if err != nil || dir.Path != "/" {
		t.Fatalf("list: %+v %v", dir, err)
	}
	src := filepath.Join(t.TempDir(), "文 档.bin")
	data := bytes.Repeat([]byte{0, 10, 13, 255, 128}, 70000)
	if err := os.WriteFile(src, data, 0600); err != nil {
		t.Fatal(err)
	}
	var progress int64
	// 进度始终以原文件字节数为准。
	report := func(done, total int64) {
		if total != int64(len(data)) || done < progress {
			t.Error("invalid progress")
		}
		progress = done
	}
	if err := m.UploadFile(ctx, "original", "/", src, report); err != nil {
		t.Fatal(err)
	}
	if progress != int64(len(data)) {
		t.Fatal("missing progress")
	}
	if err := m.UploadFile(ctx, "original", "/", src, nil); err == nil {
		t.Fatal("overwrote remote")
	}
	dir, err = m.ListRemote(ctx, "original", "/")
	if err != nil || len(dir.Entries) != 1 || !dir.Entries[0].Regular || dir.Entries[0].Name != filepath.Base(src) {
		t.Fatalf("entries: %+v %v", dir, err)
	}
	dest := filepath.Join(t.TempDir(), "out.bin")
	remote := "/" + filepath.Base(src)
	if err := m.DownloadFile(ctx, "other", remote, dest, nil); !errors.Is(err, disconnected) {
		t.Fatal("wrong target", err)
	}
	if err := m.DownloadFile(ctx, "original", remote, dest, nil); err != nil {
		t.Fatal(err)
	}
	if err := m.DownloadFile(ctx, "original", remote, dest, nil); err == nil {
		t.Fatal("overwrote local")
	}
	got, err := os.ReadFile(dest)
	if err != nil || !bytes.Equal(got, data) {
		t.Fatal("binary mismatch", err)
	}
}

// TestCancelFiles 验证中止传输后仍能通过原连接打开目录，不支持 SFTP 时返回错误。
func TestCancelFiles(t *testing.T) {
	m := fileFixture(t, true)
	ctx, stop := context.WithCancel(context.Background())
	defer stop()
	src := filepath.Join(t.TempDir(), "sample")
	if err := os.WriteFile(src, make([]byte, 512*1024), 0600); err != nil {
		t.Fatal(err)
	}
	// 收到首块进度后中止，验证不会关闭原 SSH 连接。
	err := m.UploadFile(ctx, "original", "/", src, func(int64, int64) { stop() })
	if !errors.Is(err, context.Canceled) {
		t.Fatal(err)
	}
	dir, err := m.ListRemote(context.Background(), "original", "/")
	if err != nil {
		t.Fatal(err)
	}
	for _, item := range dir.Entries {
		if item.Name == "sample" {
			t.Fatal("partial upload published")
		}
	}
	if err := m.UploadFile(context.Background(), "original", "/", src, nil); err != nil {
		t.Fatal(err)
	}
	download, cancel := context.WithCancel(context.Background())
	defer cancel()
	dest := filepath.Join(t.TempDir(), "partial.bin")
	// 首块写入后取消下载，不应生成正式目标文件。
	err = m.DownloadFile(download, "original", "/sample", dest, func(int64, int64) { cancel() })
	if !errors.Is(err, context.Canceled) {
		t.Fatal(err)
	}
	if _, err := os.Stat(dest); !os.IsNotExist(err) {
		t.Fatal("partial download published")
	}
	if _, err := fileFixture(t, false).ListRemote(context.Background(), "original", "/"); err == nil {
		t.Fatal("unsupported subsystem accepted")
	}
}
