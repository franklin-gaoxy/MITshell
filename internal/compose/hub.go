// Package compose 仅向同一用户的其他 MITshell 桌面窗口转发撰写框的发送请求。
package compose

import (
	"errors"
	"fmt"
	"net"
	"os"
	"regexp"
	"strconv"
	"strings"

	"mitshell/internal/prefs"
	"mitshell/internal/session"
)

type Target struct {
	ID    string `json:"id"`
	Label string `json:"label"`
}

type Hub struct {
	root     string
	listener net.Listener
	port     session.Transport
}

var unavailable = errors.New("无法访问其他 MITshell 窗口，请检查窗口版本与连接状态")
var invalid = errors.New("跨窗口发送目标或内容无效")
var handle = regexp.MustCompile("^ssh-[0-9a-f]{32}$")

func IsPeer(id string) bool { return strings.HasPrefix(id, "peer:") }

func (h *Hub) Close() {
	if h.listener != nil {
		h.listener.Close()
	}
}

func (h *Hub) Targets() ([]Target, error) {
	if h.listener == nil {
		return nil, unavailable
	}
	out := []Target{}
	for _, v := range prefs.Active(h.root) {
		if v.PID == os.Getpid() {
			continue
		}
		if v.PID <= 0 || !handle.MatchString(v.SessionID) {
			return nil, unavailable
		}
		id := fmt.Sprintf("peer:%d:%s", v.PID, v.SessionID)
		label := fmt.Sprintf("窗口 %d · %s (%s@%s:%d #%s)", v.PID, v.Name, v.User, v.Host, v.Port, v.SessionID[4:12])
		out = append(out, Target{id, label})
	}
	return out, nil
}

func valid(in session.Input) bool {
	return in.Version == 1 && in.Source == "composer" && handle.MatchString(in.SessionID) && len(in.Text) > 0 && len(in.Text) <= 1<<20
}

// 接收端仅允许本地稳定 ID，禁止再次转发或将内容发送到活动标签。
func (h *Hub) receive(in session.Input) error {
	if !valid(in) {
		return invalid
	}
	_, err := h.port.Send(in)
	return err
}

func (h *Hub) Send(in session.Input) (session.Receipt, error) {
	original := in.SessionID
	pidText, id, ok := strings.Cut(strings.TrimPrefix(original, "peer:"), ":")
	pid, err := strconv.ParseUint(pidText, 10, 32)
	in.SessionID = id
	if !IsPeer(original) || !ok || err != nil || pid == 0 || pid == uint64(os.Getpid()) || !valid(in) {
		return session.Receipt{}, invalid
	}
	if h.listener == nil {
		return session.Receipt{}, unavailable
	}
	if err := h.forward(uint32(pid), in); err != nil {
		return session.Receipt{}, err
	}
	return session.Receipt{SessionID: original}, nil
}
