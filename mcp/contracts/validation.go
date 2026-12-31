package contracts

import (
	"encoding/json"

	"github.com/google/jsonschema-go/jsonschema"
)

// Validator 在注册时编译内嵌契约，校验失败的输入不进入业务层。
func Validator(schema any) func([]byte) bool {
	raw, err := json.Marshal(schema)
	if err != nil {
		panic(err)
	}
	var s jsonschema.Schema
	if err = json.Unmarshal(raw, &s); err != nil {
		panic(err)
	}
	resolved, err := s.Resolve(nil)
	if err != nil {
		panic(err)
	}
	// 只向调用方返回校验结果，不泄露原文。
	return func(raw []byte) bool {
		var value any
		return json.Unmarshal(raw, &value) == nil && resolved.Validate(value) == nil
	}
}

// IsControl 标记仅在显式启用桌面控制时注册的工具。
func IsControl(name string) bool {
	switch name {
	case "mitshell_list_windows", "mitshell_terminal_open", "mitshell_terminal_close", "mitshell_terminal_read", "mitshell_terminal_exec", "mitshell_terminal_input", "mitshell_task_status", "mitshell_task_read", "mitshell_task_cancel":
		return true
	}
	return false
}
