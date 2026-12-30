package compose

import (
	"crypto/sha256"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net"
	"os"
	"path/filepath"
	"strings"
	"time"

	"github.com/Microsoft/go-winio"
	"golang.org/x/sys/windows"
	"mitshell/internal/session"
)

func pipeName(root string, pid uint32) string {
	key := sha256.Sum256([]byte(strings.ToLower(root)))
	return fmt.Sprintf(`\\.\pipe\MITshell-compose-%x-%d`, key[:12], pid)
}

// 管道只允许当前用户在本机访问。双方在交换命令前均核对进程与可执行文件。
func Open(root string, port session.Transport) *Hub {
	h := &Hub{root: root, port: port}
	user, err := windows.GetCurrentProcessToken().GetTokenUser()
	if err != nil {
		return h
	}
	listener, err := winio.ListenPipe(pipeName(root, uint32(os.Getpid())), &winio.PipeConfig{
		SecurityDescriptor: "D:P(A;;GA;;;" + user.User.Sid.String() + ")",
	})
	if err != nil {
		return h
	}
	h.listener = listener
	go func() {
		for {
			conn, err := listener.Accept()
			if err != nil {
				return
			}
			go h.serve(conn)
		}
	}()
	return h
}

func trusted(conn net.Conn, expected uint32) bool {
	return trustedProgram(conn, expected, "")
}

func trustedProgram(conn net.Conn, expected uint32, sibling string) bool {
	f, ok := conn.(interface{ Fd() uintptr })
	if !ok {
		return false
	}
	var pid, ours, theirs uint32
	fd := windows.Handle(f.Fd())
	if expected == 0 {
		if windows.GetNamedPipeClientProcessId(fd, &pid) != nil {
			return false
		}
	} else if windows.GetNamedPipeServerProcessId(fd, &pid) != nil || pid != expected {
		return false
	}
	if windows.ProcessIdToSessionId(uint32(os.Getpid()), &ours) != nil || windows.ProcessIdToSessionId(pid, &theirs) != nil || ours != theirs {
		return false
	}
	p, err := windows.OpenProcess(windows.PROCESS_QUERY_LIMITED_INFORMATION, false, pid)
	if err != nil {
		return false
	}
	defer windows.CloseHandle(p)
	var token windows.Token
	if windows.OpenProcessToken(p, windows.TOKEN_QUERY, &token) != nil {
		return false
	}
	defer token.Close()
	peer, err := token.GetTokenUser()
	if err != nil {
		return false
	}
	self, err := windows.GetCurrentProcessToken().GetTokenUser()
	if err != nil || !self.User.Sid.Equals(peer.User.Sid) {
		return false
	}
	exe, err := os.Executable()
	if sibling != "" {
		exe = filepath.Join(filepath.Dir(exe), sibling)
	}
	path := make([]uint16, 32768)
	size := uint32(len(path))
	return err == nil && windows.QueryFullProcessImageName(p, 0, &path[0], &size) == nil && strings.EqualFold(exe, windows.UTF16ToString(path[:size]))
}

func (h *Hub) serve(conn net.Conn) {
	defer conn.Close()
	if !trusted(conn, 0) {
		return
	}
	conn.SetDeadline(time.Now().Add(15 * time.Second))
	var in session.Input
	if json.NewDecoder(io.LimitReader(conn, 7<<20)).Decode(&in) != nil {
		return
	}
	var reason string
	if err := h.receive(in); err != nil {
		reason = err.Error()
	}
	json.NewEncoder(conn).Encode(reason)
}

func (h *Hub) forward(pid uint32, in session.Input) error {
	wait := 2 * time.Second
	conn, err := winio.DialPipe(pipeName(h.root, pid), &wait)
	if err != nil {
		return unavailable
	}
	defer conn.Close()
	if !trusted(conn, pid) {
		return unavailable
	}
	conn.SetDeadline(time.Now().Add(15 * time.Second))
	var reason string
	if json.NewEncoder(conn).Encode(in) != nil || json.NewDecoder(io.LimitReader(conn, 4096)).Decode(&reason) != nil {
		return errors.New("未收到窗口回执，发送结果未知")
	}
	if reason != "" {
		return errors.New(reason)
	}
	return nil
}
