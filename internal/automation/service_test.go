package automation

import (
	"bytes"
	"context"
	"crypto/ecdsa"
	"crypto/ed25519"
	"crypto/elliptic"
	"crypto/rand"
	"encoding/json"
	"net"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"sync/atomic"
	"testing"
	"time"
	"unicode/utf8"

	"golang.org/x/crypto/ssh"
	"golang.org/x/crypto/ssh/knownhosts"
)

func signer(t *testing.T) ssh.Signer {
	t.Helper()
	_, key, e := ed25519.GenerateKey(rand.Reader)
	if e != nil {
		t.Fatal(e)
	}
	k, e := ssh.NewSignerFromKey(key)
	if e != nil {
		t.Fatal(e)
	}
	return k
}

// In-process loopback SSH, no shell, credentials, external traffic or real commands.
func fixture(t *testing.T) (*Service, *atomic.Int32) {
	t.Helper()
	return authFixture(t, &ssh.ServerConfig{NoClientAuth: true})
}

func authFixture(t *testing.T, cfg *ssh.ServerConfig) (*Service, *atomic.Int32) {
	t.Helper()
	listener, e := net.Listen("tcp", "127.0.0.1:0")
	if e != nil {
		t.Fatal(e)
	}
	t.Cleanup(func() { listener.Close() })
	key := signer(t)

	other, err := ecdsa.GenerateKey(elliptic.P256(), rand.Reader)
	if err != nil {
		t.Fatal(err)
	}
	alt, err := ssh.NewSignerFromKey(other)
	if err != nil {
		t.Fatal(err)
	}
	cfg.AddHostKey(alt)
	cfg.AddHostKey(key)
	count := new(atomic.Int32)
	go func() {
		for {
			sock, e := listener.Accept()
			if e != nil {
				return
			}
			go func() {
				defer sock.Close()
				_, channels, reqs, e := ssh.NewServerConn(sock, cfg)
				if e != nil {
					return
				}
				go ssh.DiscardRequests(reqs)
				for ch := range channels {
					c, requests, e := ch.Accept()
					if e != nil {
						return
					}
					go func() {
						defer c.Close()
						for r := range requests {
							var p struct{ Command string }
							if r.Type != "exec" || ssh.Unmarshal(r.Payload, &p) != nil {
								r.Reply(false, nil)
								continue
							}
							count.Add(1)
							r.Reply(true, nil)
							if p.Command == "hold" {
								continue
							}
							c.Write([]byte("hello\n"))
							c.Stderr().Write([]byte("warning\n"))
							c.SendRequest("exit-status", false, ssh.Marshal(struct{ Code uint32 }{7}))
							return
						}
					}()
				}
			}()
		}
	}()
	host, port, _ := net.SplitHostPort(listener.Addr().String())
	n, _ := strconv.Atoi(port)
	data, _ := json.Marshal(profile{ProfileID: "test", Host: host, Port: n, Username: "demo", AuthMode: "none", AllowedCommands: []string{"sample", "hold"}})
	dir := t.TempDir()
	conf, trust := filepath.Join(dir, "profile.json"), filepath.Join(dir, "known_hosts")
	if e = os.WriteFile(conf, data, 0600); e != nil {
		t.Fatal(e)
	}
	if e = os.WriteFile(trust, []byte(knownhosts.Line([]string{listener.Addr().String()}, key.PublicKey())+"\n"), 0600); e != nil {
		t.Fatal(e)
	}
	s, e := New(conf, trust)
	if e != nil {
		t.Fatal(e)
	}
	t.Cleanup(s.Close)
	return s, count
}
func open(t *testing.T, s *Service) string {
	t.Helper()
	r := s.call(t.Context(), "mitshell_connect", Args{ProfileID: "test"})
	if r["ok"] != true {
		t.Fatalf("connect %v", r["code"])
	}
	return r["sessionId"].(string)
}
func TestExecuteOnceAndIsolate(t *testing.T) {
	s, n := fixture(t)
	id := open(t, s)
	a := Args{SessionID: id, RequestID: "one", Command: "sample"}
	run := func() result { return s.call(t.Context(), "mitshell_exec", a) }
	for range 2 {
		r := run()
		if r["exitCode"] != 7 || r["stdout"] != "hello\n" || r["stderr"] != "warning\n" || r["nextCursor"] != nil {
			t.Fatal(r)
		}
	}
	a.Command = "hold"
	if run()["code"] != "REQUEST_CONFLICT" {
		t.Fatal("replay conflict")
	}
	a.Command = "sample; anything"
	if run()["code"] != "DENIED" || n.Load() != 1 {
		t.Fatal("authorization or duplicate execution")
	}
	a.SessionID = open(t, s)
	if s.call(t.Context(), "mitshell_read", a)["code"] != "NOT_FOUND" {
		t.Fatal("cross-session read")
	}
	a.SessionID = id
	s.call(t.Context(), "mitshell_disconnect", a)
	if run()["code"] != "SESSION_CLOSED" {
		t.Fatal("closed session")
	}
}
func TestTrustAndRevocation(t *testing.T) {
	s, _ := fixture(t)
	addr := net.JoinHostPort(s.config.Host, strconv.Itoa(s.config.Port))
	for _, test := range []struct{ line, code string }{
		{"", "HOST_KEY_REQUIRED"},
		{knownhosts.Line([]string{addr}, signer(t).PublicKey()) + "\n", "HOST_KEY_CHANGED"},
	} {
		if err := os.WriteFile(s.hosts, []byte(test.line), 0600); err != nil {
			t.Fatal(err)
		}
		r := s.call(t.Context(), "mitshell_connect", Args{ProfileID: "test"})
		if r["code"] != test.code {
			t.Fatal(r)
		}
	}
	os.Remove(s.path)
	if s.call(t.Context(), "mitshell_connect", Args{ProfileID: "test"})["code"] != "DISABLED" {
		t.Fatal("profile disabled")
	}
}
func TestStopAndDeadline(t *testing.T) {
	s, _ := fixture(t)
	id := open(t, s)
	zero := 0
	for i := range 2 {
		a := Args{SessionID: id, Command: "hold", RequestID: strconv.Itoa(i), WaitMs: &zero}
		if i == 1 {
			a.TimeoutMs = 80
		}
		r := s.call(t.Context(), "mitshell_exec", a)
		if r["status"] != "running" {
			t.Fatal(r)
		}
		a.Cursor = r["nextCursor"].(string)
		if i == 0 && s.call(t.Context(), "mitshell_cancel", a)["accepted"] != true {
			t.Fatal("cancel")
		}
		a.WaitMs = nil
		r = s.call(t.Context(), "mitshell_read", a)
		if r["status"] != "unknown" && r["status"] != "cancelled" {
			t.Fatal(r)
		}
		if r["exitCode"] != nil || r["nextCursor"] != nil {
			t.Fatal("incomplete state")
		}
	}
}
func TestUTF8Pagination(t *testing.T) {
	j := newJob(Args{})
	input := bytes.Repeat([]byte("甲"), jobLimit/3+9)
	w := sink{j, &j.out}
	w.Write(input)
	j.finish("exited", "", 0)
	read := func(c string) result { return j.read(context.Background(), context.Background(), c, time.Second) }
	var buf strings.Builder
	cursor := ""
	for {
		r := read(cursor)
		text := r["stdout"].(string)
		if !utf8.ValidString(text) || len(text) > pageLimit || r["truncated"] != true || read(cursor)["stdout"] != text {
			t.Fatal("bad page")
		}
		buf.WriteString(text)
		if r["nextCursor"] == nil {
			break
		}
		cursor = r["nextCursor"].(string)
	}
	if buf.Len() != jobLimit/3*3 {
		t.Fatal(buf.Len())
	}
	if read("wrong")["code"] != "NOT_FOUND" {
		t.Fatal("bad cursor")
	}
	j.dispose()
	if read("")["code"] != "RESULT_EXPIRED" {
		t.Fatal("expected expired")
	}
}
