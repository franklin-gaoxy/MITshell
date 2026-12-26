package automation

import (
	"context"
	"encoding/json"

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
		spec.Tools = append(spec.Tools, extra.Tools...)
	}
	server := mcp.NewServer(&mcp.Implementation{Name: "mitshell", Version: "0.2.0"}, nil)
	for _, tool := range spec.Tools {
		check := validator(tool.InputSchema)
		out := validator(tool.OutputSchema)
		server.AddTool(tool, func(ctx context.Context, req *mcp.CallToolRequest) (*mcp.CallToolResult, error) {
			raw := req.Params.Arguments
			var a Args
			r := failure("INVALID_INPUT")
			if len(raw) <= 128*1024 && check(raw) && json.Unmarshal(raw, &a) == nil {
				r = service.call(ctx, tool.Name, a)
			}
			body, err := json.Marshal(r)
			if err != nil || !out(body) {
				r = failure("TRANSPORT_ERROR")
				body, _ = json.Marshal(r)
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
