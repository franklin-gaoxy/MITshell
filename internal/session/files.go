package session

import (
	"golang.org/x/crypto/ssh"
	"mitshell/internal/transfer"
)

// Files 让传输层按运行 ID 借用原连接，不对外暴露会话表或控制终端的能力。
func (m *Manager) Files() *transfer.Manager {
	// 每次开通道都重新检查连接，失效时不尝试切换到其他会话。
	return &transfer.Manager{Lookup: func(id string) *ssh.Client {
		if r := m.get(id); r != nil {
			return r.client
		}
		return nil
	}}
}
