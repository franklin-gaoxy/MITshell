// Package skills 提供随服务离线分发的技能指南和图标。
package skills

import _ "embed"

// URI 是独立于本地安装路径的只读指南地址。
const URI = "mitshell://skills/mitshell-mcp/SKILL.md"

// Guide 是可单独安装的技能正文。
//
//go:embed mitshell-mcp/SKILL.md
var Guide string

// Logo 供支持 MCP 图标的客户端离线显示。
//
//go:embed mitshell-mcp/assets/logo.svg
var Logo []byte
