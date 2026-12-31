package automation

import (
	"context"
	"log"
	"path/filepath"
	"time"

	"mitshell/internal/compose"
	"mitshell/internal/prefs"
	"mitshell/mcp/contracts"
)

// control 再次核验接入权限，并将请求固定到原窗口和连接。
func (s *Service) control(ctx context.Context, name string, args map[string]any) result {
	d := s.desktop
	if d == nil || !d.Control || !contracts.IsControl(name) {
		return failure("DENIED")
	}
	root := filepath.Dir(d.Settings)
	window, _ := args["windowId"].(string)
	req := compose.ControlRequest{Owner: s.owner, WindowID: window, Tool: name, Args: args}
	switch name {
	case "mitshell_list_windows":
		return compose.ListWindows(ctx, root, req)
	case "mitshell_terminal_open":
		c, code := d.snapshot()
		if code != "" {
			return failure(code)
		}
		id, _ := args["profileId"].(string)
		p := c.byID[id]
		if p == nil {
			return failure("NOT_FOUND")
		}
		// 桌面端在人工批准后重新读取保存目标，核实端点再打开。
		rights := c.rights(p)
		if c.permissions.Catalog == "off" || !rights.Saved || rights.Open == "deny" {
			return failure("DENIED")
		}
		args["profile"] = c.describe(p)["profile"]
	case "mitshell_terminal_exec":
		if args["continuous"] == true && args["timeoutMs"] != nil {
			return failure("INVALID_INPUT")
		}
	}
	r := compose.CallControl(ctx, root, req)
	if name == "mitshell_terminal_exec" && r["status"] == "running" {
		s.monitor(root, window)
	}
	return r
}

// 共享执行存活期间维持客户端租约。进程结束或失联时桌面端停止无人看管的任务。
func (s *Service) monitor(root, window string) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.closed {
		return
	}
	if s.leases == nil {
		s.leases = map[string]uint64{}
	}
	s.leases[window]++
	if s.leases[window] > 1 {
		return
	}
	// 按窗口合并心跳，最后一个共享任务结束后退出。
	go func() {
		tick := time.NewTicker(4 * time.Second)
		defer tick.Stop()
		for range tick.C {
			s.mu.Lock()
			version := s.leases[window]
			closed := s.closed
			s.mu.Unlock()
			if closed {
				return
			}
			ctx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
			r := compose.CallControl(ctx, root, compose.ControlRequest{Tool: "keepalive", WindowID: window, Owner: s.owner})
			cancel()
			if r["active"] == true {
				continue
			}
			s.mu.Lock()
			done := s.leases[window] == version
			if done {
				delete(s.leases, window)
			}
			s.mu.Unlock()
			if done {
				return
			}
		}
	}()
}

// record 仅为桌面模式记录已校验结果的状态和目标，不写入命令或回显。
func (s *Service) record(action, target string, r map[string]any) {
	if s.desktop == nil {
		return
	}
	status, _ := r["code"].(string)
	if status == "" {
		status, _ = r["status"].(string)
	}
	if status == "" {
		status = "ok"
	}
	if target == "" {
		target, _ = r["profileId"].(string)
	}
	if err := prefs.Audit(filepath.Dir(s.desktop.Settings), s.owner, target, action, status); err != nil {
		log.Print("MITshell: 未能写入 AI 操作记录")
	}
}
