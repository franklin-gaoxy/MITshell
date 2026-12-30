package automation

import (
	"context"
	"encoding/json"
	"log"
	"mitshell/internal/compose"
	"mitshell/internal/prefs"
	"path/filepath"
	"time"

	"github.com/google/jsonschema-go/jsonschema"
	"github.com/modelcontextprotocol/go-sdk/mcp"
	"mitshell/contracts"
)

// One service per stdio client. Never share these handles between clients.
func Server(service *Service) *mcp.Server {
	var spec struct{ Tools []*mcp.Tool }
	if err := json.Unmarshal(contracts.Tools, &spec); err != nil {
		panic(err)
	}
	if service.desktop != nil {
		var extra struct{ Tools []*mcp.Tool }
		if err := json.Unmarshal(contracts.DesktopTools, &extra); err != nil {
			panic(err)
		}
		for _, tool := range extra.Tools {
			if !service.desktop.Control && controlTool(tool.Name) {
				continue
			}
			spec.Tools = append(spec.Tools, tool)
		}
	}
	server := mcp.NewServer(&mcp.Implementation{Name: "mitshell", Version: "0.4.0"}, nil)
	for _, tool := range spec.Tools {
		check := validator(tool.InputSchema)
		out := validator(tool.OutputSchema)
		server.AddTool(tool, func(ctx context.Context, req *mcp.CallToolRequest) (*mcp.CallToolResult, error) {
			raw := req.Params.Arguments
			var a Args
			r := failure("INVALID_INPUT")
			if len(raw) <= 128*1024 && check(raw) {
				if controlTool(tool.Name) {
					var args map[string]any
					if json.Unmarshal(raw, &args) == nil {
						a.WindowID, _ = args["windowId"].(string)
						a.TerminalID, _ = args["terminalId"].(string)
						a.ProfileID, _ = args["profileId"].(string)
						r = service.control(ctx, tool.Name, args)
					}
				} else if json.Unmarshal(raw, &a) == nil {
					r = service.call(ctx, tool.Name, a)
				}
			}
			body, err := json.Marshal(r)
			if err != nil || !out(body) {
				r = failure("TRANSPORT_ERROR")
				body, _ = json.Marshal(r)
			}
			if service.desktop != nil {
				service.record(tool.Name, a, r)
			}
			return &mcp.CallToolResult{StructuredContent: r, Content: []mcp.Content{&mcp.TextContent{Text: string(body)}}, IsError: r["ok"] != true}, nil
		})
	}
	return server
}

func validator(schema any) func([]byte) bool {
	raw, err := json.Marshal(schema)
	if err != nil {
		panic(err)
	}
	var s jsonschema.Schema
	if err = json.Unmarshal(raw, &s); err != nil {
		panic(err)
	}
	resolved, err := s.Resolve(nil)
	if err != nil {
		panic(err)
	}
	return func(raw []byte) bool {
		var value any
		return json.Unmarshal(raw, &value) == nil && resolved.Validate(value) == nil
	}
}

func controlTool(name string) bool {
	switch name {
	case "mitshell_list_windows", "mitshell_terminal_open", "mitshell_terminal_close", "mitshell_terminal_read", "mitshell_terminal_exec", "mitshell_terminal_input", "mitshell_task_status", "mitshell_task_read", "mitshell_task_cancel":
		return true
	}
	return false
}

func (s *Service) control(ctx context.Context, name string, args map[string]any) result {
	d := s.desktop
	if d == nil || !d.Control || !controlTool(name) {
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

func (s *Service) record(action string, a Args, r result) {
	status, _ := r["code"].(string)
	if status == "" {
		status, _ = r["status"].(string)
	}
	if status == "" {
		status = "ok"
	}
	target := a.TerminalID
	if target == "" {
		target = a.ProfileID
	}
	if target == "" {
		target = a.SessionID
	}
	if target == "" {
		target = a.WindowID
	}
	if target == "" {
		target, _ = r["profileId"].(string)
	}
	if err := prefs.Audit(filepath.Dir(s.desktop.Settings), s.owner, target, action, status); err != nil {
		log.Print("MITshell: 未能写入 AI 操作记录")
	}
}
