//go:build !windows

package compose

import "mitshell/internal/session"

func Open(root string, port session.Transport) *Hub { return &Hub{root: root, port: port} }
func (h *Hub) forward(uint32, session.Input) error  { return unavailable }
