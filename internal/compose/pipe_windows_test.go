package compose

import (
	"bufio"
	"context"
	"errors"
	"fmt"
	"io"
	"os"
	"os/exec"
	"testing"
	"time"

	"mitshell/internal/prefs"
	"mitshell/internal/session"
)

const fixtureID = "ssh-0123456789abcdef0123456789abcdef"

type fixturePort struct{}

func (fixturePort) Send(in session.Input) (session.Receipt, error) {
	if in.SessionID != fixtureID || in.Text != "test\r" || in.Source != "composer" {
		return session.Receipt{}, errors.New("no such target")
	}
	return session.Receipt{SessionID: in.SessionID}, nil
}

// 进程间只传输内存测试数据，不启动桌面或 SSH。
func TestWindowDelivery(t *testing.T) {
	if root := os.Getenv("MITSHELL_TEST_PIPE_ROOT"); root != "" {
		hub := Open(root, fixturePort{})
		if hub.listener == nil {
			t.Fatal("listen")
		}
		defer hub.Close()
		defer prefs.Publish(root, prefs.Live{Host: "fixture.invalid", PID: os.Getpid(), SessionID: fixtureID})()
		fmt.Println("ready")
		io.Copy(io.Discard, os.Stdin)
		return
	}
	root := t.TempDir()
	hub := Open(root, fixturePort{})
	defer hub.Close()
	if hub.listener == nil {
		t.Fatal("listen")
	}
	defer prefs.Publish(root, prefs.Live{Host: "self.invalid", PID: os.Getpid(), SessionID: fixtureID})()
	ctx, cancel := context.WithTimeout(t.Context(), 20*time.Second)
	defer cancel()
	cmd := exec.CommandContext(ctx, os.Args[0], "-test.run=^TestWindowDelivery$")
	cmd.Env = append(os.Environ(), "MITSHELL_TEST_PIPE_ROOT="+root)
	input, err := cmd.StdinPipe()
	if err != nil {
		t.Fatal(err)
	}
	output, err := cmd.StdoutPipe()
	if err != nil {
		t.Fatal(err)
	}
	if err = cmd.Start(); err != nil {
		t.Fatal(err)
	}
	defer func() {
		input.Close()
		if cmd.ProcessState == nil {
			cmd.Wait()
		}
	}()
	if line, _ := bufio.NewReader(output).ReadString('\n'); line != "ready\n" {
		t.Fatalf("child: %q", line)
	}
	targets, err := hub.Targets()
	if err != nil || len(targets) != 1 {
		t.Fatal("other windows", err, len(targets))
	}
	in := session.Input{Version: 1, SessionID: targets[0].ID, Source: "composer", Text: "test\r"}
	if receipt, err := hub.Send(in); err != nil || receipt.SessionID != in.SessionID {
		t.Fatal("forward", err)
	}
	for _, source := range []string{"terminal", "quick", "paste", "history"} {
		bad := in
		bad.Source = source
		if _, err := hub.Send(bad); !errors.Is(err, invalid) {
			t.Fatal(source, err)
		}
	}
	if err := hub.receive(in); !errors.Is(err, invalid) {
		t.Fatal("recursive delivery")
	}
	bad := in
	bad.SessionID = bad.SessionID[:len(bad.SessionID)-1] + "0"
	if _, err := hub.Send(bad); err == nil || err.Error() != "no such target" {
		t.Fatal("stale target", err)
	}
	input.Close()
	if err = cmd.Wait(); err != nil {
		t.Fatal(err)
	}
	if targets, err = hub.Targets(); err != nil || len(targets) > 0 {
		t.Fatal("closed window still listed")
	}
	if _, err := hub.Send(in); err == nil {
		t.Fatal("closed target accepted")
	}
}
