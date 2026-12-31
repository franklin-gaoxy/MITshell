package server

import (
	"bytes"
	"context"
	"encoding/base64"
	"encoding/json"
	"mitshell/mcp/skills"
	"os"
	"strings"
	"testing"

	"github.com/modelcontextprotocol/go-sdk/mcp"
)

// checkDiscovery 验证握手图标来自项目 Logo，完整模式可按 URI 读取离线技能。
func checkDiscovery(t *testing.T, cs *mcp.ClientSession, full bool) {
	t.Helper()
	server := cs.InitializeResult().ServerInfo
	if server.Version != Version || len(server.Icons) != 1 {
		t.Fatal("missing server identity")
	}
	prefix := "data:image/svg+xml;base64,"
	data, err := base64.StdEncoding.DecodeString(strings.TrimPrefix(server.Icons[0].Source, prefix))
	logo, readErr := os.ReadFile("../../logo.svg")
	if err != nil || readErr != nil || !bytes.Equal(bytes.ReplaceAll(data, []byte("\r\n"), []byte("\n")), bytes.ReplaceAll(logo, []byte("\r\n"), []byte("\n"))) {
		t.Fatal("MCP and skill logo must match logo.svg")
	}
	if !full {
		return
	}
	list, err := cs.ListResources(t.Context(), nil)
	if err != nil || len(list.Resources) != 1 || list.Resources[0].URI != skills.URI {
		t.Fatal("guide discovery", err)
	}
	page, err := cs.ReadResource(t.Context(), &mcp.ReadResourceParams{URI: skills.URI})
	if err != nil || len(page.Contents) != 1 || page.Contents[0].Text != skills.Guide {
		t.Fatal("read guide", err)
	}
	if _, err = cs.ReadResource(t.Context(), &mcp.ReadResourceParams{URI: "mitshell://skills/other"}); err == nil {
		t.Fatal("unexpected resource")
	}
}

// TestModeBoundaries 覆盖三种工具集以及错误请求的调用与审计边界。
func TestModeBoundaries(t *testing.T) {
	for _, mode := range []struct {
		name             string
		desktop, control bool
		count            int
	}{{"profile", false, false, 5}, {"desktop", true, false, 16}, {"control", true, true, 25}} {
		// 每种模式使用独立的内存通道，不读取桌面配置或建立 SSH 连接。
		t.Run(mode.name, func(t *testing.T) {
			ctx := t.Context()
			type event struct{ target, code string }
			records := make(chan event, 2)
			// 合法输入进入模拟服务，返回缺少 ok 的结果以触发输出校验。
			invoke := func(context.Context, string, json.RawMessage) (map[string]any, string) {
				return map[string]any{}, "test-target"
			}
			// 记录传给审计层的最终错误，拒绝的输入不应包含调用目标。
			audit := func(_ string, target string, result map[string]any) {
				code, _ := result["code"].(string)
				records <- event{target, code}
			}
			left, right := mcp.NewInMemoryTransports()
			ss, err := New(mode.desktop, mode.control, invoke, audit).Connect(ctx, left, nil)
			if err != nil {
				t.Fatal(err)
			}
			defer ss.Close()
			cs, err := mcp.NewClient(&mcp.Implementation{Name: "registry-test", Version: "1"}, nil).Connect(ctx, right, nil)
			if err != nil {
				t.Fatal(err)
			}
			defer cs.Close()
			list, err := cs.ListTools(ctx, nil)
			if err != nil {
				t.Fatal(err)
			}
			guide := cs.InitializeResult().Instructions
			if guide == "" || strings.Contains(guide, "list_windows") != mode.control || strings.Contains(guide, "list_profiles") != mode.desktop {
				t.Fatal("missing or inconsistent client instructions")
			}
			checkDiscovery(t, cs, mode.control)
			names := map[string]bool{}
			for _, tool := range list.Tools {
				if tool.Description == "" || tool.InputSchema == nil {
					t.Fatalf("%s lacks discovery metadata", tool.Name)
				}
				names[tool.Name] = true
			}
			if len(names) != mode.count || !names["mitshell_connect"] || names["mitshell_list_profiles"] != mode.desktop || names["mitshell_terminal_exec"] != mode.control {
				t.Fatalf("unexpected tools: %v", names)
			}
			for _, tc := range []struct {
				args map[string]any
				want event
			}{
				{map[string]any{}, event{"", "INVALID_INPUT"}},
				{map[string]any{"profileId": "test"}, event{"test-target", "TRANSPORT_ERROR"}},
			} {
				res, err := cs.CallTool(ctx, &mcp.CallToolParams{Name: "mitshell_connect", Arguments: tc.args})
				if err != nil || !res.IsError {
					t.Fatalf("expected tool failure, got %v %v", res, err)
				}
				select {
				case got := <-records:
					if got != tc.want {
						t.Fatalf("audit = %v, want %v", got, tc.want)
					}
				default:
					t.Fatal("audit missing")
				}
			}
		})
	}
}
