package automation

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"reflect"
	"slices"
	"sync"
	"time"

	"golang.org/x/crypto/ssh"
)

type Args struct {
	ProfileID, SessionID, RequestID, Command, Cursor string
	TimeoutMs                                        int
	WaitMs                                           *int
}
type result map[string]any

func failure(code string) result {
	return result{"ok": false, "code": code, "message": "MITshell: " + code}
}
func token() string { var b [16]byte; rand.Read(b[:]); return hex.EncodeToString(b[:]) }

type connection struct {
	client *ssh.Client
	jobs   map[string]*job
	ctx    context.Context
	cancel context.CancelFunc
}
type Service struct {
	mu          sync.Mutex
	config      profile
	path, hosts string
	sessions    map[string]*connection
	closed      bool
}

func New(path, hosts string) (*Service, error) {
	p, err := load(path)
	if err != nil {
		return nil, err
	}
	return &Service{config: p, path: path, hosts: hosts, sessions: make(map[string]*connection)}, nil
}
func (s *Service) release(id string) {
	if c := s.sessions[id]; c != nil {
		delete(s.sessions, id)
		c.cancel()
		for _, j := range c.jobs {
			j.dispose()
		}
		c.client.Close()
	}
}
func (s *Service) Close() {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.closed = true
	for id := range s.sessions {
		s.release(id)
	}
}

func (s *Service) connect(ctx context.Context, id string) result {
	if id != s.config.ProfileID {
		return failure("DENIED")
	}
	client, code := dial(ctx, s.config, s.hosts)
	if code != "" {
		return failure(code)
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.closed || len(s.sessions) >= 4 || ctx.Err() != nil {
		client.Close()
		return failure("DENIED")
	}
	sid := token()
	life, cancel := context.WithCancel(context.Background())
	s.sessions[sid] = &connection{client: client, jobs: make(map[string]*job), ctx: life, cancel: cancel}
	return result{"ok": true, "sessionId": sid, "profileId": id}
}
func (s *Service) call(ctx context.Context, tool string, a Args) result {
	current, err := load(s.path)
	if err != nil || !reflect.DeepEqual(current, s.config) {
		s.Close()
		return failure("DISABLED")
	}
	if tool == "mitshell_connect" {
		return s.connect(ctx, a.ProfileID)
	}
	s.mu.Lock()
	c := s.sessions[a.SessionID]
	if c == nil {
		s.mu.Unlock()
		return failure("SESSION_CLOSED")
	}
	if tool == "mitshell_disconnect" {
		s.release(a.SessionID)
		s.mu.Unlock()
		return result{"ok": true, "sessionId": a.SessionID, "closed": true}
	}
	j := c.jobs[a.RequestID]
	wait := 1000
	if tool == "mitshell_exec" {
		if !slices.Contains(s.config.AllowedCommands, a.Command) {
			s.mu.Unlock()
			return failure("DENIED")
		}
		wait = 3000
		if a.TimeoutMs == 0 {
			a.TimeoutMs = 30000
		}
		if j != nil && (a.Command != j.command || a.TimeoutMs != j.timeout) {
			s.mu.Unlock()
			return failure("REQUEST_CONFLICT")
		}
		if j == nil {
			if len(c.jobs) >= 256 {
				s.mu.Unlock()
				return failure("DENIED")
			}
			live := 0
			for _, old := range c.jobs {
				if !old.expired() {
					live++
				}
			}
			if live >= 16 {
				s.mu.Unlock()
				return failure("DENIED")
			}
			j = newJob(a)
			c.jobs[a.RequestID] = j
			go j.run(c.ctx, c.client)
		}
	}
	s.mu.Unlock()
	if j == nil {
		return failure("NOT_FOUND")
	}
	if a.WaitMs != nil {
		wait = *a.WaitMs
	}
	switch tool {
	case "mitshell_cancel":
		return result{"ok": true, "sessionId": a.SessionID, "requestId": a.RequestID, "accepted": j.cancelJob()}
	case "mitshell_exec", "mitshell_read":
		return j.read(ctx, c.ctx, a.Cursor, time.Duration(wait)*time.Millisecond)
	}
	return failure("INVALID_INPUT")
}
