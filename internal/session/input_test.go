package session

import (
	"encoding/json"
	"os"
	"strings"
	"testing"
)

func TestContract(t *testing.T) {
	data, err := os.ReadFile("../../contracts/input.v1.json")
	if err != nil {
		t.Fatal(err)
	}
	var fixture struct {
		Request  Input
		Response Receipt
	}
	if err = json.Unmarshal(data, &fixture); err != nil {
		t.Fatal(err)
	}
	var transport Transport = Echo{}
	result, err := transport.Send(fixture.Request)
	if err != nil || result != fixture.Response {
		t.Fatalf("receipt=%q err=%v", result, err)
	}
}

func TestRejectInvalid(t *testing.T) {
	for _, in := range []Input{
		{2, "demo-a", "terminal", "x"}, {1, "", "terminal", "x"}, {1, "bad id", "terminal", "x"},
		{1, "Demo", "terminal", "x"}, {1, "-lead", "terminal", "x"}, {1, strings.Repeat("a", 65), "terminal", "x"},
		{1, "demo-b", "exec", "x"},
	} {
		if _, err := (Echo{}).Send(in); err == nil {
			t.Fatalf("accepted %#v", in)
		}
	}
}

// Tabs are created at run time, so any well-formed session ID must be accepted.
func TestAcceptDynamicSession(t *testing.T) {
	// terminal 为原始键入，回显保持原文，不追加换行。
	for _, id := range []string{"demo-a", "demo-b", "s-1", "s-42"} {
		got, err := (Echo{}).Send(Input{1, id, "terminal", "pwd"})
		if err != nil || got != (Receipt{id, "pwd"}) {
			t.Fatalf("id=%q receipt=%q err=%v", id, got, err)
		}
	}
}
