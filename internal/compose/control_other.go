//go:build !windows

package compose

import (
	"context"
	"net"
)

func ListenControl(string, ControlHandler) (net.Listener, error) { return nil, unavailable }
func CallControl(context.Context, string, ControlRequest) Reply  { return Failure("UNSUPPORTED") }
func ListWindows(context.Context, string, ControlRequest) Reply  { return Failure("UNSUPPORTED") }
