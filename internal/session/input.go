// Package session holds host-independent terminal contracts.
package session

import (
	"errors"
	"regexp"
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

var sessionID = regexp.MustCompile(`^[a-z0-9][a-z0-9-]{0,63}$`)

func validate(in Input) error {
	if in.Version != 1 || !sessionID.MatchString(in.SessionID) {
		return errors.New("invalid protocol or session")
	}
	switch in.Source {
	case "ai", "terminal", "paste", "quick", "composer", "history", "shortcut":
	default:
		return errors.New("invalid source")
	}
	return nil
}
