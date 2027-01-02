package session

import (
	"fmt"
	"os"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
	"time"
)

// 仅保留模板需要的公开字段，不持有认证请求。
type logIdentity struct{ name, user, host string }

var logToken = regexp.MustCompile(`%(?:\{(?:H|h|HN|hn)\}|[%nuYmdthMsNal])`)
var forbiddenName = regexp.MustCompile(`[<>:"/\\|?*\x00-\x1f\x7f]`)

func validTemplate(s string) bool {
	return strings.TrimSpace(s) != "" && len([]rune(s)) <= 128 && !strings.Contains(logToken.ReplaceAllString(s, ""), "%") &&
		!strings.ContainsAny(s, "\r\n\x00")
}

// ValidLogDirectory 空字符串跟随当前数据目录，显式路径只接受本机绝对路径。
func ValidLogDirectory(dir string) bool {
	return dir == "" || (filepath.IsAbs(dir) && !strings.HasPrefix(filepath.ToSlash(filepath.VolumeName(dir)), "//") &&
		!strings.ContainsAny(dir[len(filepath.VolumeName(dir)):], "<>:\"|?*\x00\r\n"))
}

func (o LogOptions) validTemplate() bool {
	if !ValidLogDirectory(o.Directory) || !validTemplate(o.Filename) || forbiddenName.MatchString(o.Filename) ||
		!validTemplate(o.TimeFormat) || o.Days != 0 {
		return false
	}
	switch strings.ToLower(filepath.Ext(o.Filename)) {
	case ".log", ".txt", ".bin":
		return true
	}
	return false
}

func (id logIdentity) expand(pattern string, now time.Time, line int, filename bool) string {
	return logToken.ReplaceAllStringFunc(pattern, func(token string) string {
		switch token {
		case "%%":
			return "%"
		case "%n":
			return id.name
		case "%u":
			return id.user
		case "%{H}", "%{HN}":
			return id.host
		case "%{h}", "%{hn}":
			h, _, _ := strings.Cut(id.host, ".")
			return h
		case "%Y":
			return now.Format("2006")
		case "%m":
			return now.Format("01")
		case "%d":
			return now.Format("02")
		case "%t":
			if filename {
				return now.Format("15-04-05")
			}
			return now.Format("15:04:05")
		case "%h":
			return now.Format("15")
		case "%M":
			return now.Format("04")
		case "%s":
			return now.Format("05")
		case "%N":
			return now.Format(".000")[1:]
		case "%a":
			if filename {
				return now.Format("2006-01-02_15-04-05")
			}
			return now.Format("2006/1/2 15:04:05")
		case "%l":
			return strconv.Itoa(line)
		}
		return token
	})
}

func (id logIdentity) path(dir, pattern string, now time.Time) (string, error) {
	name := forbiddenName.ReplaceAllString(id.expand(pattern, now, 1, true), "_")
	ext := filepath.Ext(name)
	stem := strings.TrimSpace(strings.TrimSuffix(name, ext))
	if len([]rune(stem)) > 120 {
		stem = string([]rune(stem)[:120])
	}
	name = stem + ext
	if strings.Trim(stem, ". ") == "" || !filepath.IsLocal(name) || filepath.Base(name) != name {
		return "", fmt.Errorf("日志文件名无效，请检查模板和会话名称")
	}
	return filepath.Join(dir, name), nil
}

// 自选目录中独占新建最终文件，不重命名覆盖已有文件，也不清理用户文件。
func (l *logFile) openNamed() error {
	ext := filepath.Ext(l.base)
	for {
		name := l.base
		if l.part > 1 {
			name = fmt.Sprintf("%s-%d%s", strings.TrimSuffix(name, ext), l.part, ext)
		}
		f, err := os.OpenFile(name, os.O_WRONLY|os.O_CREATE|os.O_EXCL, 0600)
		if os.IsExist(err) {
			l.part++
			continue
		}
		if err != nil {
			return err
		}
		l.file, l.used = f, 0
		return nil
	}
}
