package automation

import (
	"context"
	"encoding/json"

	"github.com/modelcontextprotocol/go-sdk/mcp"
	"mitshell/mcp/contracts"
	"mitshell/mcp/server"
)

// Server 将一个客户端的权限、调用与审计绑定在同一个 Service 上。
func Server(s *Service) *mcp.Server {
	return server.New(s.desktop != nil, s.desktop != nil && s.desktop.Control, s.invoke, s.record)
}

// invoke 分流已校验的请求。共享终端的数字游标不能按独立 SSH 的字符串游标解析。
func (s *Service) invoke(ctx context.Context, name string, raw json.RawMessage) (map[string]any, string) {
	var a Args
	if contracts.IsControl(name) {
		var args map[string]any
		if json.Unmarshal(raw, &args) != nil {
			return failure("INVALID_INPUT"), ""
		}
		a.WindowID, _ = args["windowId"].(string)
		a.TerminalID, _ = args["terminalId"].(string)
		a.ProfileID, _ = args["profileId"].(string)
		return s.control(ctx, name, args), a.auditTarget()
	}
	if json.Unmarshal(raw, &a) != nil {
		return failure("INVALID_INPUT"), ""
	}
	return s.call(ctx, name, a), a.auditTarget()
}

// auditTarget 维持终端、配置、后台会话、窗口的审计优先级。
func (a Args) auditTarget() string {
	for _, id := range []string{a.TerminalID, a.ProfileID, a.SessionID, a.WindowID} {
		if id != "" {
			return id
		}
	}
	return ""
}
