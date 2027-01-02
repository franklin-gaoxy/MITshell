package session

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"errors"
	"fmt"
	"io"
	"net"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"sync"
	"time"

	"mitshell/internal/prefs"
	"mitshell/internal/sshpolicy"

	"golang.org/x/crypto/ssh"
	"golang.org/x/text/encoding"
)

type Request struct {
	KeepAliveSeconds int    `json:"keepAliveSeconds"`
	TCPKeepAlive     bool   `json:"tcpKeepAlive"`
	Name             string `json:"name"`
	Group            string `json:"group"`
	Encoding         string `json:"encoding"`
	Host             string `json:"host"`
	Port             int    `json:"port"`
	User             string `json:"user"`
	Password         string `json:"password"`
	KeyFile          string `json:"keyFile"`
	Trust            string `json:"trust"`
	Cols             int    `json:"cols"`
	Rows             int    `json:"rows"`
}
type Result struct {
	ID          string `json:"id"`
	Fingerprint string `json:"fingerprint"`
}

// ErrAuthenticate 表示服务器拒绝了凭据。前端按其文本识别，以便在自动登录失败时要求重新输入。
var ErrAuthenticate = errors.New("SSH 认证未完成，请检查用户名、密码、密钥和服务器认证方式")

type remote struct {
	stopKeepAlive context.CancelFunc
	writing       sync.Mutex
	unpublish     func()
	record        recorder
	reading       sync.Mutex
	conn          net.Conn
	input         io.Writer
	client        *ssh.Client
	shell         *ssh.Session
	output        io.ReadCloser
	codec         encoding.Encoding
}

func (r *remote) close() {
	if r.stopKeepAlive != nil {
		r.stopKeepAlive()
	}
	if r.unpublish != nil {
		r.unpublish()
	}
	r.conn.Close()
	r.output.Close()
	if err := r.record.stop(true); err != nil && r.record.fail != nil {
		r.record.fail()
	}
}

type Manager struct {
	ManagedKey   func(string) (ssh.Signer, error)
	OnLogFailure func(string)
	dir          string
	mu           sync.Mutex
	active       map[string]*remote
	stopped      bool
}

func NewManager(dir string) *Manager {
	return &Manager{dir: dir, active: make(map[string]*remote)}
}

var disconnected = errors.New("SSH 会话已断开")
var changed = errors.New("主机密钥已变更，已阻止连接。请向管理员核实指纹")
var pinError = errors.New("无法读取或保存主机指纹")
var errUnknown = errors.New("请核实主机指纹")

// 独占创建，避免不同窗口同时信任不同的主机密钥。
func (m *Manager) verify(addr, fingerprint, trust string) error {
	if trust != "" && trust != fingerprint {
		return changed
	}
	path := filepath.Join(m.dir, fmt.Sprintf("%x", sha256.Sum256([]byte(addr))))
	data, err := os.ReadFile(path)
	if err == nil {
		if string(data) != fingerprint {
			return changed
		}
		return nil
	}
	if !os.IsNotExist(err) {
		return pinError
	}
	if trust == "" {
		return errUnknown
	}
	if os.MkdirAll(m.dir, 0700) != nil {
		return pinError
	}
	f, err := os.OpenFile(path, os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0600)
	if err != nil {
		return pinError
	}
	_, err = f.WriteString(fingerprint)
	if f.Close() != nil || err != nil {
		return pinError
	}
	return nil
}

// CheckPinned 只读核对桌面端已信任的密钥，自动化不能接受新指纹。
func (m *Manager) CheckPinned(addr string, _ net.Addr, key ssh.PublicKey) error {
	host, port, err := net.SplitHostPort(addr)
	if err != nil {
		return errors.New("HOST_KEY_REQUIRED")
	}
	host = strings.ToLower(strings.TrimSuffix(host, "."))
	if ip := net.ParseIP(host); ip != nil {
		host = ip.String()
	}
	err = m.verify(net.JoinHostPort(host, port), key.Type()+" "+ssh.FingerprintSHA256(key), "")
	if err == changed {
		return errors.New("HOST_KEY_CHANGED")
	}
	if err != nil {
		return errors.New("HOST_KEY_REQUIRED")
	}
	return nil
}
func validSize(cols, rows int) bool {
	return cols > 0 && cols <= 16384 && rows > 0 && rows <= 16384
}

// KeyAuth 使用托管密钥标识或旧版用户指定的本地文件路径。
func (m *Manager) KeyAuth(path string) (ssh.AuthMethod, error) {
	id, managed := strings.CutPrefix(path, "managed:")
	if !managed {
		return loadKeyAuth(path)
	}
	if m.ManagedKey == nil {
		return nil, errors.New("密钥管理器不可用")
	}
	signer, err := m.ManagedKey(id)
	if err != nil {
		return nil, err
	}
	return ssh.PublicKeys(signer), nil
}

// loadKeyAuth 读取私钥文件并构建 SSH 公钥认证方法。
// 支持带口令保护的私钥，口令取自同一目录下的配套文件或留空。
func loadKeyAuth(path string) (ssh.AuthMethod, error) {
	data, err := os.ReadFile(path)
	if err != nil {
		return nil, err
	}
	defer clear(data)
	signer, err := ssh.ParsePrivateKey(data)
	var required *ssh.PassphraseMissingError
	if errors.As(err, &required) {
		signer, err = ssh.ParsePrivateKeyWithPassphrase(data, []byte(readPassphrase(path)))
	}
	if err != nil {
		return nil, err
	}
	return ssh.PublicKeys(signer), nil
}

// readPassphrase 从私钥同目录下查找 .pass 文件读取口令，找不到则返回空。
func readPassphrase(keyPath string) string {
	dir := filepath.Dir(keyPath)
	base := strings.TrimSuffix(filepath.Base(keyPath), filepath.Ext(keyPath))
	data, err := os.ReadFile(filepath.Join(dir, base+".pass"))
	if err != nil {
		return ""
	}
	return strings.TrimSpace(string(data))
}

func (m *Manager) Connect(ctx context.Context, req Request) (Result, error) {
	codec, err := charset(req.Encoding)
	if err != nil {
		return Result{}, err
	}
	if req.KeepAliveSeconds < 0 || req.KeepAliveSeconds > 86400 || !validSize(req.Cols, req.Rows) || req.Port < 1 || req.Port > 65535 || req.Host == "" || len(req.Host) > 253 ||
		strings.ContainsAny(req.Host, " \t\r\n/@[]\\\x00") || strings.TrimSpace(req.User) == "" || strings.ContainsAny(req.User, "\r\n\x00") {
		return Result{}, errors.New("SSH 连接参数无效")
	}
	host := strings.ToLower(strings.TrimSuffix(req.Host, "."))
	if ip := net.ParseIP(host); ip != nil {
		host = ip.String()
	} else if host == "" || strings.Contains(host, ":") {
		return Result{}, errors.New("主机地址无效")
	}
	addr := net.JoinHostPort(host, strconv.Itoa(req.Port))
	ctx, cancel := context.WithTimeout(ctx, 15*time.Second)
	defer cancel()
	dialer := net.Dialer{KeepAlive: -1}
	if req.TCPKeepAlive {
		dialer.KeepAliveConfig = net.KeepAliveConfig{Enable: true}
	}
	conn, err := dialer.DialContext(ctx, "tcp", addr)
	if err != nil {
		return Result{}, errors.New("无法连接，请检查主机和端口")
	}
	stop := context.AfterFunc(ctx, func() { conn.Close() })
	owned := false
	defer func() {
		if !owned {
			conn.Close()
		}
	}()
	deadline, _ := ctx.Deadline()
	conn.SetDeadline(deadline)
	var verification error
	var fingerprint string
	trust := req.Trust
	config := &ssh.ClientConfig{User: req.User, HostKeyAlgorithms: sshpolicy.HostKeyAlgorithms(),
		HostKeyCallback: func(_ string, _ net.Addr, key ssh.PublicKey) error {
			fingerprint = key.Type() + " " + ssh.FingerprintSHA256(key)
			verification = m.verify(addr, fingerprint, trust)
			return verification
		}}
	if req.Password != "" {
		config.Auth = []ssh.AuthMethod{ssh.Password(req.Password)}
	} else if req.KeyFile != "" {
		auth, err := m.KeyAuth(req.KeyFile)
		if err != nil {
			return Result{}, fmt.Errorf("无法加载私钥：%s", err)
		}
		config.Auth = []ssh.AuthMethod{auth}
	}
	c, ch, requests, err := ssh.NewClientConn(conn, addr, config)
	if err != nil {
		if verification == errUnknown {
			return Result{Fingerprint: fingerprint}, nil
		}
		if verification != nil {
			return Result{}, verification
		}
		if fingerprint != "" {
			return Result{}, ErrAuthenticate
		}
		return Result{}, errors.New("SSH 握手失败或超时")
	}
	client := ssh.NewClient(c, ch, requests)
	shell, err := client.NewSession()
	if err != nil {
		return Result{}, errors.New("无法创建 SSH 会话")
	}
	input, err := shell.StdinPipe()
	if err != nil {
		return Result{}, errors.New("无法打开 SSH 输入流")
	}
	reader, writer := io.Pipe()
	shell.Stdout = writer
	shell.Stderr = writer
	if shell.RequestPty("xterm-256color", req.Rows, req.Cols, ssh.TerminalModes{}) != nil || shell.Shell() != nil || !stop() {
		reader.Close()
		return Result{}, errors.New("服务器未启动交互终端或连接超时")
	}
	conn.SetDeadline(time.Time{})
	var nonce [16]byte
	rand.Read(nonce[:])
	id := "ssh-" + hex.EncodeToString(nonce[:])
	r := &remote{conn: conn, client: client, input: input, shell: shell, codec: codec}
	r.record.identity = logIdentity{name: req.Name, user: req.User, host: req.Host}
	r.output = decodeOutput(rawReader{reader, &r.record}, codec)
	r.record.fail = func() {
		if m.OnLogFailure != nil {
			m.OnLogFailure(id)
		}
	}
	m.mu.Lock()
	if m.stopped {
		m.mu.Unlock()
		reader.Close()
		return Result{}, disconnected
	}
	r.unpublish = prefs.Publish(filepath.Dir(m.dir), prefs.Live{PID: os.Getpid(), SessionID: id, Name: req.Name, Group: req.Group, Host: req.Host, User: req.User, Port: req.Port, Encoding: req.Encoding})
	if req.KeepAliveSeconds > 0 {
		// 握手超时与会话寿命不同，保活随本次连接结束。
		lifetime, stopKeepAlive := context.WithCancel(context.Background())
		r.stopKeepAlive = stopKeepAlive
		go sendKeepAlive(lifetime, client, time.Duration(req.KeepAliveSeconds)*time.Second)
	}
	m.active[id] = r
	m.mu.Unlock()
	owned = true
	go func() {
		shell.Wait()
		if r.stopKeepAlive != nil {
			r.stopKeepAlive()
		}
		r.unpublish()
		writer.Close()
		client.Close()
	}()
	return Result{ID: id}, nil
}

// SSH 全局请求不进入终端输入、历史或输出日志，也不依赖服务器应答。
func sendKeepAlive(ctx context.Context, client *ssh.Client, interval time.Duration) {
	ticker := time.NewTicker(interval)
	defer ticker.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
			if ctx.Err() != nil {
				return
			}
			if _, _, err := client.SendRequest("keepalive@openssh.com", false, nil); err != nil {
				return
			}
		}
	}
}

func (m *Manager) get(id string) *remote {
	m.mu.Lock()
	defer m.mu.Unlock()
	return m.active[id]
}

// xterm 消费后才读下一块，避免跨包 UTF-8 在 Go 字符串转换时损坏。
func (m *Manager) Read(id string) string {
	r := m.get(id)
	if r == nil {
		return ""
	}
	if !r.reading.TryLock() {
		return ""
	}
	defer r.reading.Unlock()
	buf := make([]byte, 32768)
	n, err := r.output.Read(buf)
	if n > 0 {
		r.record.capture("text", buf[:n])
		return base64.StdEncoding.EncodeToString(buf[:n])
	}
	if err != nil {
		m.Close(id)
	}
	return ""
}

func (m *Manager) Resize(id string, cols, rows int) error {
	r := m.get(id)
	if r == nil || !validSize(cols, rows) {
		return disconnected
	}
	if r.shell.WindowChange(rows, cols) != nil {
		return disconnected
	}
	return nil
}

func (m *Manager) Close(id string) {
	m.mu.Lock()
	r := m.active[id]
	delete(m.active, id)
	m.mu.Unlock()
	if r != nil {
		r.close()
	}
}

func (m *Manager) Shutdown() {
	m.mu.Lock()
	m.stopped = true
	all := m.active
	m.active = nil
	m.mu.Unlock()
	for _, r := range all {
		r.close()
	}
}

func (m *Manager) Send(in Input) (Receipt, error) {
	if err := validate(in); err != nil {
		return Receipt{}, err
	}
	r := m.get(in.SessionID)
	if r == nil {
		return Receipt{}, disconnected
	}
	if err := r.write(in.Text); err != nil {
		return Receipt{}, err
	}
	return Receipt{SessionID: in.SessionID}, nil
}
