package automation

import (
	"context"
	"errors"
	"io"
	"sync"
	"time"
	"unicode/utf8"

	"golang.org/x/crypto/ssh"
	"golang.org/x/text/encoding/unicode"
	"golang.org/x/text/transform"
)

const pageLimit = 32 * 1024
const jobLimit = 1024 * 1024

type offset struct{ out, err int }
type job struct {
	mu               sync.Mutex
	sid, id, command string
	timeout          int
	status, code     string
	exit             any
	out, err         []byte
	truncated        bool
	done, stop       chan struct{}
	notify           chan struct{}
	cursor           string
	position         offset
	pages            map[string]result
}

func newJob(a Args) *job {
	return &job{sid: a.SessionID, id: a.RequestID, command: a.Command, timeout: a.TimeoutMs, status: "running",
		done: make(chan struct{}), stop: make(chan struct{}), notify: make(chan struct{}, 1), pages: map[string]result{}}
}
func (j *job) expired() bool { j.mu.Lock(); defer j.mu.Unlock(); return j.pages == nil }
func (j *job) cancelJob() bool {
	j.mu.Lock()
	defer j.mu.Unlock()
	if j.status != "running" {
		return false
	}
	select {
	case <-j.stop:
		return false
	default:
		close(j.stop)
		return true
	}
}
func (j *job) finish(status, code string, exit any) {
	j.mu.Lock()
	defer j.mu.Unlock()
	if j.status != "running" {
		return
	}
	j.status, j.code, j.exit = status, code, exit
	close(j.done)
	time.AfterFunc(5*time.Minute, j.dispose)
}

func (j *job) dispose() {
	j.mu.Lock()
	j.out = nil
	j.err = nil
	j.pages = nil
	j.mu.Unlock()
}

type sink struct {
	job    *job
	target *[]byte
}

func (s sink) Write(data []byte) (int, error) {
	j := s.job
	j.mu.Lock()
	defer j.mu.Unlock()
	if j.pages == nil || j.status != "running" || j.truncated {
		return len(data), nil
	}
	limit := jobLimit - len(j.out) - len(j.err)
	part := prefix(data, limit)
	*s.target = append(*s.target, part...)
	if len(part) < len(data) {
		j.truncated = true
	}
	select {
	case j.notify <- struct{}{}:
	default:
	}
	return len(data), nil
}
func prefix(data []byte, n int) []byte {
	if len(data) <= n {
		return data
	}
	for n > 0 && !utf8.RuneStart(data[n]) {
		n--
	}
	return data[:n]
}
func (j *job) run(parent context.Context, client *ssh.Client) {
	ctx, cancel := context.WithTimeout(parent, time.Duration(j.timeout)*time.Millisecond)
	defer cancel()
	// A blocked SSH channel open must not hold up polling or cancellation.
	finished := make(chan struct{})
	go func() {
		defer close(finished)
		session, e := client.NewSession()
		if e != nil {
			j.finish("unknown", "TRANSPORT_ERROR", nil)
			return
		}
		defer session.Close()
		select {
		case <-ctx.Done():
			j.finish("unknown", "", nil)
			return
		case <-j.stop:
			j.finish("cancelled", "", nil)
			return
		default:
		}
		stdout := transform.NewWriter(sink{j, &j.out}, unicode.UTF8.NewDecoder())
		stderr := transform.NewWriter(sink{j, &j.err}, unicode.UTF8.NewDecoder())
		session.Stdout, session.Stderr = stdout, stderr
		closeOnCancel := context.AfterFunc(ctx, func() { session.Close() })
		defer closeOnCancel()
		if e = session.Start(j.command); e != nil {
			if errors.Is(e, io.EOF) {
				j.finish("unknown", "OUTCOME_UNKNOWN", nil)
			} else {
				j.finish("unknown", "EXEC_UNSUPPORTED", nil)
			}
			return
		}
		e = session.Wait()
		stdout.Close()
		stderr.Close()
		var status *ssh.ExitError
		switch {
		case e == nil:
			j.finish("exited", "", 0)
		case errors.As(e, &status) && status.Signal() == "" && status.ExitStatus() >= 0:
			j.finish("exited", "", status.ExitStatus())
		default:
			j.finish("unknown", "", nil)
		}
	}()
	select {
	case <-finished:
	case <-ctx.Done():
		j.finish("unknown", "", nil)
	case <-j.stop:
		j.finish("unknown", "", nil)
	}
}

func (j *job) read(ctx, life context.Context, cursor string, wait time.Duration) result {
	timer := time.NewTimer(wait)
	defer timer.Stop()
	flush := wait == 0
	for {
		j.mu.Lock()
		if j.pages == nil {
			j.mu.Unlock()
			return failure("RESULT_EXPIRED")
		}
		if r := j.pages[cursor]; r != nil {
			j.mu.Unlock()
			return r
		}
		if cursor != j.cursor {
			j.mu.Unlock()
			return failure("NOT_FOUND")
		}
		if j.code != "" {
			j.mu.Unlock()
			return failure(j.code)
		}
		ready := j.status != "running" || len(j.out)+len(j.err)-j.position.out-j.position.err >= pageLimit
		if flush || ready {
			r := j.page()
			j.mu.Unlock()
			return r
		}
		j.mu.Unlock()
		select {
		case <-j.done:
		case <-j.notify:
		case <-timer.C:
			flush = true
		case <-ctx.Done():
			return failure("OUTCOME_UNKNOWN")
		case <-life.Done():
			return failure("SESSION_CLOSED")
		}
	}
}

// Caller holds the job lock. Cursors advance only when a chunk is returned.
func (j *job) page() result {
	from := j.cursor
	p := j.position
	out := prefix(j.out[p.out:], pageLimit)
	stderr := prefix(j.err[p.err:], pageLimit-len(out))
	p.out += len(out)
	p.err += len(stderr)
	terminal := j.status != "running" && p.out == len(j.out) && p.err == len(j.err)
	var next any
	if !terminal {
		if from == "" || p != j.position {
			j.cursor = token()
		}
		next = j.cursor
	}
	j.position = p
	r := result{"ok": true, "sessionId": j.sid, "requestId": j.id, "status": j.status, "stdout": string(out), "stderr": string(stderr), "exitCode": j.exit, "nextCursor": next, "truncated": j.truncated}
	if terminal || from != j.cursor {
		j.pages[from] = r
	}
	return r
}
