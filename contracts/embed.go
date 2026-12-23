// Package contracts contains the versioned MCP tool definitions.
package contracts

import _ "embed"

//go:embed ai-tools.v1.json
var Tools []byte
