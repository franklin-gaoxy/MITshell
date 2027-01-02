package session

import (
	"bytes"
	"crypto/rand"
	"encoding/hex"
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"regexp"
	"sync"
	"time"
	"unicode/utf8"
)

type LogOptions struct {
	Directory  string `json:"directory,omitempty"`
	Filename   string `json:"filename,omitempty"`
	TimeFormat string `json:"timeFormat,omitempty"`
	Mode       string `json:"mode"`
	Folder     string `json:"folder"`
	Prefix     string `json:"prefix"`
	SizeMiB    int    `json:"sizeMiB"`
	Days       int    `json:"days"`
	Timestamp  bool   `json:"timestamp"`
}

var safeLabel = regexp.MustCompile(`^[\p{Han}a-zA-Z0-9_-]{1,32}$`)
var ownFile = regexp.MustCompile(`^\d{8}T\d{6}Z-[a-f0-9]{32}-\d{6,}\.(txt|bin)$`)

func (o LogOptions) valid() bool {
	if (o.Mode != "raw" && o.Mode != "text") || o.SizeMiB < 1 || o.SizeMiB > 1024 {
		return false
	}
	if o.Filename != "" {
		return o.validTemplate()
	}
	return o.Directory == "" && o.TimeFormat == "" && safeLabel.MatchString(o.Folder) && safeLabel.MatchString(o.Prefix) && o.Days >= 0 && o.Days <= 3650
}

// All writes belong to a single connection. The consumer pulls only one block
// at a time and no additional in-memory logging queue is needed.
type recorder struct {
	identity logIdentity
	mu       sync.Mutex
	log      *logFile
	closed   bool
	paused   bool
	last     string
	fail     func()
}

type logFile struct {
	opts        LogOptions
	base        string
	file        *os.File
	part        int
	limit, used int64
	plain       plainText
}

func (l *logFile) open() error {
	l.part++
	if l.opts.Filename != "" {
		return l.openNamed()
	}
	ext := "txt"
	if l.opts.Mode == "raw" {
		ext = "bin"
	}
	path := fmt.Sprintf("%s-%06d.%s.partial", l.base, l.part, ext)
	f, err := os.OpenFile(path, os.O_WRONLY|os.O_CREATE|os.O_EXCL, 0600)
	if err != nil {
		return err
	}
	l.file = f
	l.used = 0
	return nil
}

func (l *logFile) finish() error {
	if l.file == nil {
		return nil
	}
	f := l.file
	l.file = nil
	err := f.Sync()
	closeErr := f.Close()
	if err != nil {
		return err
	}
	if closeErr != nil {
		return closeErr
	}
	if l.opts.Filename != "" {
		return nil
	}
	return os.Rename(f.Name(), f.Name()[:len(f.Name())-len(".partial")])
}

func (l *logFile) write(p []byte) error {
	if l.opts.Mode == "text" {
		p = l.plain.filter(p, l.opts.Timestamp)
	}
	for len(p) > 0 {
		n := min(int(l.limit-l.used), len(p))
		if l.opts.Mode == "text" && n < len(p) {
			for n > 0 && !utf8.RuneStart(p[n]) {
				n--
			}
		}
		if n == 0 {
			if err := l.finish(); err != nil {
				return err
			}
			if err := l.open(); err != nil {
				return err
			}
			continue
		}
		if _, err := l.file.Write(p[:n]); err != nil {
			return err
		}
		p = p[n:]
		l.used += int64(n)
	}
	return nil
}

// Only finalized files with this exact prefix in this log subdirectory expire.
func expire(dir, prefix string, cutoff time.Time) error {
	entries, err := os.ReadDir(dir)
	if err != nil {
		return err
	}
	for _, entry := range entries {
		name := entry.Name()
		if !entry.Type().IsRegular() || len(name) <= len(prefix) || name[:len(prefix)] != prefix || !ownFile.MatchString(name[len(prefix):]) {
			continue
		}
		info, err := entry.Info()
		if os.IsNotExist(err) {
			continue
		}
		if err != nil {
			return err
		}
		if info.ModTime().Before(cutoff) {
			if err := os.Remove(filepath.Join(dir, name)); err != nil && !os.IsNotExist(err) {
				return err
			}
		}
	}
	return nil
}

func (m *Manager) LogRoot() string { return filepath.Join(filepath.Dir(m.dir), "logs") }
func (m *Manager) StartLog(id string, opts LogOptions) (string, error) {
	r := m.get(id)
	if r == nil {
		return "", disconnected
	}
	if !opts.valid() {
		return "", errors.New("日志选项无效")
	}
	rec := &r.record
	rec.mu.Lock()
	defer rec.mu.Unlock()
	if rec.closed {
		return "", disconnected
	}
	if rec.log != nil {
		return "", errors.New("该会话已开启日志")
	}
	dir := m.LogRoot()
	if opts.Filename == "" {
		dir = filepath.Join(dir, "group-"+opts.Folder)
	} else if opts.Directory != "" {
		dir = opts.Directory
	}
	if os.MkdirAll(dir, 0700) != nil {
		return "", errors.New("无法创建日志目录")
	}
	l := &logFile{opts: opts, limit: int64(opts.SizeMiB) << 20}
	if opts.Filename != "" {
		path, err := rec.identity.path(dir, opts.Filename, time.Now())
		if err != nil {
			return "", err
		}
		l.base = path
		l.plain.identity, l.plain.format = rec.identity, opts.TimeFormat
	} else {
		prefix := "MITshell-" + opts.Prefix + "-"
		if opts.Days > 0 && expire(dir, prefix, time.Now().AddDate(0, 0, -opts.Days)) != nil {
			return "", errors.New("无法清理过期日志，未启用记录")
		}
		var nonce [16]byte
		rand.Read(nonce[:])
		l.base = filepath.Join(dir, prefix+time.Now().UTC().Format("20060102T150405Z")+"-"+hex.EncodeToString(nonce[:]))
	}
	if l.open() != nil {
		return "", errors.New("无法创建日志文件，请检查权限和磁盘空间")
	}
	rec.log = l
	rec.paused = false
	if opts.Filename != "" {
		return l.file.Name(), nil
	}
	return l.base, nil
}

// PauseLog 保持原分卷打开，只切换当前会话的捕获状态。
func (m *Manager) PauseLog(id string, paused bool) error {
	r := m.get(id)
	if r == nil {
		return disconnected
	}
	rec := &r.record
	rec.mu.Lock()
	defer rec.mu.Unlock()
	if rec.log == nil {
		return errors.New("当前未在记录日志")
	}
	rec.paused = paused
	if !paused {
		s := &rec.log.plain
		s.state, s.cr, s.inLine = 0, false, false
	}
	return nil
}

// LogPath 由记录器提供当前分卷或最后完成的分卷，不接受前端提供的路径。
func (m *Manager) LogPath(id string) (string, error) {
	r := m.get(id)
	if r == nil {
		return "", disconnected
	}
	rec := &r.record
	rec.mu.Lock()
	defer rec.mu.Unlock()
	if rec.log != nil && rec.log.file != nil {
		if err := rec.log.file.Sync(); err != nil {
			return "", err
		}
		return rec.log.file.Name(), nil
	}
	if rec.last == "" {
		return "", errors.New("当前会话还没有日志")
	}
	return rec.last, nil
}

func (m *Manager) StopLog(id string) error {
	if r := m.get(id); r != nil {
		return r.record.stop(false)
	}
	return nil
}
func (rec *recorder) stop(closing bool) error {
	rec.mu.Lock()
	defer rec.mu.Unlock()
	if closing {
		rec.closed = true
	}
	if rec.log != nil {
		l := rec.log
		rec.last = l.file.Name()
		rec.log = nil
		if l.finish() != nil {
			return errors.New("日志未能完整保存，请检查磁盘和日志文件")
		}
		if l.opts.Filename == "" {
			rec.last = rec.last[:len(rec.last)-len(".partial")]
		}
	}
	return nil
}
func (rec *recorder) capture(mode string, data []byte) {
	rec.mu.Lock()
	defer rec.mu.Unlock()
	l := rec.log
	if l == nil || rec.paused || l.opts.Mode != mode {
		return
	}
	if l.write(data) != nil {
		if l.file != nil {
			l.file.Close()
		}
		rec.log = nil
		if rec.fail != nil {
			rec.fail()
		}
	}
}

type rawReader struct {
	io.ReadCloser
	rec *recorder
}

func (r rawReader) Read(p []byte) (int, error) {
	n, err := r.ReadCloser.Read(p)
	if n > 0 {
		r.rec.capture("raw", p[:n])
	}
	return n, err
}

// Strip terminal control strings even when split across reads. This is a
// transcript, not a screen emulator. Keep newlines and tabs.
type plainText struct {
	identity   logIdentity
	format     string
	line       int
	state      byte
	cr, inLine bool
}

func (s *plainText) filter(p []byte, stamp bool) []byte {
	var out bytes.Buffer
	for len(p) > 0 {
		ch, n := utf8.DecodeRune(p)
		p = p[n:]
		switch s.state {
		case 'e':
			switch ch {
			case '[':
				s.state = 'c'
			case ']', 'P', '^', '_', 'X':
				s.state = 's'
			default:
				if ch < 0x20 || ch > 0x2f {
					s.state = 0
				}
			}
			continue
		case 'c':
			if ch >= 0x40 && ch <= 0x7e {
				s.state = 0
			}
			continue
		case 's', 't':
			if ch == 7 || ch == 0x9c || (s.state == 't' && ch == '\\') {
				s.state = 0
			} else if ch == 27 {
				s.state = 't'
			} else {
				s.state = 's'
			}
			continue
		}
		switch ch {
		case 27:
			s.state = 'e'
			continue
		case 0x9b:
			s.state = 'c'
			continue
		case 0x90, 0x98, 0x9d, 0x9e, 0x9f:
			s.state = 's'
			continue
		}
		if ch == '\n' && s.cr {
			s.cr = false
			continue
		}
		s.cr = ch == '\r'
		if s.cr {
			ch = '\n'
		}
		if (ch < 32 && ch != '\t' && ch != '\n') || (ch >= 127 && ch <= 159) {
			continue
		}
		if stamp && !s.inLine {
			if s.format == "" {
				out.WriteString(time.Now().Format("[2006-01-02 15:04:05.000] "))
			} else {
				s.line++
				out.WriteString(s.identity.expand(s.format, time.Now(), s.line, false))
				out.WriteByte(' ')
			}
		}
		out.WriteRune(ch)
		s.inLine = ch != '\n'
	}
	return out.Bytes()
}
