package automation

import (
	"context"
	"encoding/json"
	"testing"
	"time"

	"github.com/modelcontextprotocol/go-sdk/mcp"
)

func TestToolsWithoutDesktop(t *testing.T) {
	s, _ := fixture(t)
	ctx, cancel := context.WithTimeout(t.Context(), 8*time.Second)
	defer cancel()
	left, right := mcp.NewInMemoryTransports()
	ss, err := Server(s).Connect(ctx, left, nil)
	if err != nil {
		t.Fatal(err)
	}
	defer ss.Close()
	client := mcp.NewClient(&mcp.Implementation{Name: "test", Version: "1"}, nil)
	cs, err := client.Connect(ctx, right, nil)
	if err != nil {
		t.Fatal(err)
	}
	defer cs.Close()
	list, err := cs.ListTools(ctx, nil)
	if err != nil || len(list.Tools) != 5 {
		t.Fatal("tool discovery", err)
	}
	call := func(tool string, a result) result {
		t.Helper()
		r, e := cs.CallTool(ctx, &mcp.CallToolParams{Name: "mitshell_" + tool, Arguments: a})
		if e != nil {
			t.Fatal(e)
		}
		var body result
		raw, e := json.Marshal(r.StructuredContent)
		if e != nil || json.Unmarshal(raw, &body) != nil || body["ok"] == r.IsError {
			t.Fatal("missing structured result")
		}
		return body
	}
	if call("connect", result{"profileId": "test", "host": "bad"})["code"] != "INVALID_INPUT" {
		t.Fatal("host override")
	}
	id := call("connect", result{"profileId": "test"})["sessionId"]
	r := call("exec", result{"sessionId": id, "command": "sample", "requestId": "x"})
	if r["stdout"] != "hello\n" || r["exitCode"] != float64(7) {
		t.Fatal(r)
	}
	if call("disconnect", result{"sessionId": id})["closed"] != true {
		t.Fatal("disconnect")
	}
}
func TestCancelledReaderDoesNotCancelJob(t *testing.T) {
	j := newJob(Args{})
	ctx, cancel := context.WithCancel(t.Context())
	cancel()
	j.read(ctx, t.Context(), "", time.Second)
	j.finish("exited", "", 0)
	if j.read(t.Context(), t.Context(), "", 0)["exitCode"] != 0 {
		t.Fatal("poll ended job")
	}
}
