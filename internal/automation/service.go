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
	WindowID, TerminalID                             string
	Profile, Patch                                   map[string]any
	Group                                            *string
	Query, ToGroup                                   string
	Revision                                         *int
	Offset, Limit                                    int
	Confirm                                          bool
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
	target profile
	ended  bool
	client *ssh.Client
	jobs   map[string]*job
	ctx    context.Context
	cancel context.CancelFunc
}
type Service struct {
	watching    bool
	leases      map[string]uint64
	owner       string
	desktop     *Desktop
	writes      sync.Mutex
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

func (s *Service) connect(ctx context.Context, p profile, replace string) result {
	client, code := dialWith(ctx, p, s.hosts, s.desktop)
	if code != "" {
		return failure(code)
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.closed || ctx.Err() != nil || replace != "" && s.sessions[replace] == nil {
		client.Close()
		return failure("DENIED")
	}
	if s.desktop != nil {
		snapshot, err := s.desktop.snapshot()
		if err != "" {
			client.Close()
			return failure("DISABLED")
		}
		latest, ok := snapshot.target(p.ProfileID)
		if !ok || !reflect.DeepEqual(latest, p) {
			client.Close()
			return failure("DENIED")
		}
	}
	if replace != "" {
		s.release(replace)
	}
	sid := token()
	life, cancel := context.WithCancel(context.Background())
	conn := &connection{target: p, client: client, jobs: make(map[string]*job), ctx: life, cancel: cancel}
	s.sessions[sid] = conn
	if s.desktop != nil && !s.watching {
		s.watching = true
		go s.watchGrants()
	}
	go func() {
		client.Wait()
		s.mu.Lock()
		conn.ended = true
		s.mu.Unlock()
	}()
	return result{"ok": true, "sessionId": sid, "profileId": p.ProfileID}
}

func (s *Service) call(ctx context.Context, tool string, a Args) result {
	if s.desktop == nil {
		current, err := load(s.path)
		if err != nil || !reflect.DeepEqual(current, s.config) {
			s.Close()
			return failure("DISABLED")
		}
		if tool == "mitshell_connect" {
			if a.ProfileID != s.config.ProfileID {
				return failure("DENIED")
			}
			return s.connect(ctx, s.config, "")
		}
	} else {
		switch tool {
		case "mitshell_disconnect", "mitshell_cancel":
			// 即使配置文件损坏，仍可取消或关闭自己的连接。
		default:
			c, err := s.desktop.snapshot()
			if err != "" {
				s.mu.Lock()
				for id := range s.sessions {
					s.release(id)
				}
				s.mu.Unlock()
				if checks[tool] != nil {
					return failure(err)
				}
				return failure("DISABLED")
			}
			s.mu.Lock()
			for id, conn := range s.sessions {
				current, ok := c.target(conn.target.ProfileID)
				if !ok || !reflect.DeepEqual(current, conn.target) {
					s.release(id)
				}
			}
			s.mu.Unlock()
			switch tool {
			case "mitshell_list_sessions":
				if c.permissions.Catalog == "off" {
					return failure("DENIED")
				}
				return s.listSessions(a)
			case "mitshell_connect", "mitshell_reconnect":
				replace := ""
				if tool == "mitshell_reconnect" {
					s.mu.Lock()
					previous := s.sessions[a.SessionID]
					s.mu.Unlock()
					if previous == nil {
						return failure("SESSION_CLOSED")
					}
					replace = a.SessionID
					a.ProfileID = previous.target.ProfileID
				}
				p, ok := c.target(a.ProfileID)
				if !ok {
					return failure("DENIED")
				}
				return s.connect(ctx, p, replace)
			case "mitshell_exec", "mitshell_read":
			default:
				if checks[tool] == nil {
					return failure("INVALID_INPUT")
				}
				if tool != "mitshell_get_profile" && tool != "mitshell_get_settings" && tool != "mitshell_list_profiles" {
					if !s.writes.TryLock() {
						return failure("BUSY")
					}
					defer s.writes.Unlock()
				}
				return s.desktop.manage(ctx, c, tool, a)
			}
		}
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
		if !slices.Contains(c.target.AllowedCommands, a.Command) {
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

// 即使客户端没有再发请求，后台连接也要在撤权后释放。先固定本轮连接，避免旧快照关闭新连接。
func (s *Service) watchGrants() {
	tick := time.NewTicker(3 * time.Second)
	defer tick.Stop()
	for range tick.C {
		s.mu.Lock()
		if s.closed || len(s.sessions) == 0 {
			s.watching = false
			s.mu.Unlock()
			return
		}
		ids := make([]string, 0, len(s.sessions))
		for id := range s.sessions {
			ids = append(ids, id)
		}
		s.mu.Unlock()
		c, code := s.desktop.snapshot()
		s.mu.Lock()
		for _, id := range ids {
			conn := s.sessions[id]
			if conn == nil {
				continue
			}
			if code == "" {
				if current, ok := c.target(conn.target.ProfileID); ok && reflect.DeepEqual(current, conn.target) {
					continue
				}
			}
			s.release(id)
		}
		s.mu.Unlock()
	}
}
