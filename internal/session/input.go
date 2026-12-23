// Package session holds host-independent terminal contracts.
package session

import (
	"errors"
	"regexp"
	"strings"
)

type Input struct {
	Version   int    `json:"version"`
	SessionID string `json:"sessionId"`
	Source    string `json:"source"`
	Text      string `json:"text"`
}

type Receipt struct {
	SessionID string `json:"sessionId"`
	Output    string `json:"output"`
}

type Transport interface {
	Send(Input) (Receipt, error)
}

// Echo never connects to a server or runs a local shell.
type Echo struct{}

// Session IDs are stable run-time identifiers created by the UI (e.g. "s-3").
// The echo transport never runs commands, so it only checks the shape.
var sessionID = regexp.MustCompile(`^[a-z0-9][a-z0-9-]{0,63}$`)

func (Echo) Send(in Input) (Receipt, error) {
	if in.Version != 1 || !sessionID.MatchString(in.SessionID) {
		return Receipt{}, errors.New("invalid protocol or session")
	}
	switch in.Source {
	case "terminal", "paste", "quick", "composer", "history", "shortcut":
	default:
		return Receipt{}, errors.New("invalid source")
	}
	text := strings.ReplaceAll(in.Text, "\r\n", "\n")
	text = strings.ReplaceAll(text, "\r", "\n")
	return Receipt{in.SessionID, strings.ReplaceAll(text, "\n", "\r\n")}, nil
}
