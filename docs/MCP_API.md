# MITshell AI 接口调用指南

面向编写 MCP 客户端、AI Agent 或接手 CLI 的开发者。当前外部接口是 **MCP stdio**。客户端启动 `mitshell-mcp.exe` 子进程，通过标准输入输出交换消息。无需 URL、监听端口或自建 HTTP 服务。客户端安装与用户授权见 [AI 工具配置](AI_TOOLS.md)。[CLI](CLI.md) 仍是设计稿。

## 一次只读调用

在支持 stdio 的客户端中填写本机程序的绝对路径。下例使用常见的 JSON 配置形式，外层字段按客户端要求调整。

```json
{
  "mcpServers": {
    "mitshell": {
      "command": "D:\\path\\MITshell\\build\\mitshell-mcp.exe"
    }
  }
}
```

建议第一次只要求 AI「用 MITshell 列出前 10 个已保存会话，只返回名称和分组，不连接服务器」。目录读取仍受本机权限限制。会话属性可能包含敏感信息，请使用可信客户端。

使用 MCP SDK 时由 SDK 处理握手。自行对接时，每条消息使用一行 UTF-8 JSON，stdout 专用于协议。下面是**客户端发送顺序**，不要把四行作为一个数组发送。收到初始化响应、确认协商版本后再发 initialized 通知。收到工具列表并确认存在对应工具后再调用。

```jsonl
{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-06-18","capabilities":{},"clientInfo":{"name":"docs-check","version":"1.0"}}}
{"jsonrpc":"2.0","method":"notifications/initialized"}
{"jsonrpc":"2.0","id":2,"method":"tools/list","params":{}}
{"jsonrpc":"2.0","id":3,"method":"tools/call","params":{"name":"mitshell_list_profiles","arguments":{"offset":0,"limit":10}}}
```

按 JSON-RPC 的 `id` 关联响应。先检查协议层 `error`，再检查 `result.isError` 和 `result.structuredContent.ok`。服务也在 `result.content` 的文本项返回同一份 JSON，二选一解析。空目录成功响应的业务字段节选如下。

```json
{"ok":true,"items":[],"total":0,"nextOffset":null}
```

实际还会收到 `revision`、`policyLoaded` 和 `writable`。前者表示权限快照已加载，具体连接仍要核对 `authorized`。只要 `nextOffset` 不为 null，就将它作为下页 offset，带回首页 revision 并保持筛选条件。若发生版本冲突，重新从第一页获取。工具可被发现不代表已获得执行权限。

## 选择接口

以下工具名全部使用 `mitshell_` 前缀。运行时以 `tools/list` 返回的 inputSchema 为准。服务合并 [独立执行契约](../mcp/contracts/ai-tools.v1.json) 与 [桌面扩展契约](../mcp/contracts/ai-tools.desktop.json)。无参数启动提供全部 25 项。`initialize` 的 `result.instructions` 说明选择工具的顺序。`tools/list` 返回每项的 `name`、`description`、`inputSchema` 和 `outputSchema`。客户端决定发送给模型的工具范围。

| 能力 | 工具名，省略前缀 | 调用约束 |
| --- | --- | --- |
| 已保存会话 | list_profiles、get_profile | 用 profileId 选择配置。授权后 get_profile 可返回 allowedCommands |
| 编辑会话 | create_profile、update_profile、copy_profile、delete_profile、rename_group | 需设置允许修改、最新 revision 和本机逐次确认 |
| 设置 | get_settings、update_settings | 更新传 revision 和 patch，不提供自授权入口 |
| 活动连接 | list_sessions | 桌面项只展示状态，不能作为后台 SSH 句柄 |
| 独立 SSH | connect、exec、read、cancel、reconnect、disconnect | 需在设置中授权具体会话，命令逐字匹配 |
| 窗口与可见终端 | list_windows、terminal_open、terminal_read、terminal_input、terminal_exec、terminal_close | 需桌面接入，读取或操作正文还需目标标签共享 |
| 可见终端任务 | task_status、task_read、task_cancel | 绑定原窗口、连接和任务 |

### 独立 SSH

适合按白名单执行后台命令，不依赖窗口。在 MITshell 设置中配置具体会话的后台命令，保持同一个 MCP 子进程。以下每行都是 `tools/call` 的 params 模板。尖括号表示应替换的值。后续步骤依赖前一步结果，不能整段发送。

```jsonl
{"name":"mitshell_connect","arguments":{"profileId":"<获准的 profileId>"}}
{"name":"mitshell_exec","arguments":{"sessionId":"<返回的 sessionId>","requestId":"example-1","command":"<策略允许的完整命令>","waitMs":0}}
{"name":"mitshell_read","arguments":{"sessionId":"<原 sessionId>","requestId":"example-1","cursor":"<上页 nextCursor>","waitMs":1000}}
{"name":"mitshell_disconnect","arguments":{"sessionId":"<原 sessionId>"}}
```

每个新任务生成唯一 requestId。首段可能已包含全部结果，只有 nextCursor 非空时才执行 read。即使任务已经退出，也要读完剩余页再断开。后台游标是不透明字符串，stdout 和 stderr 分开返回。每条命令使用独立 exec 通道，不保留上一条命令的工作目录。

### 共享桌面终端

适合需要现有 Shell 上下文的操作。用户在 GUI 中开启接入并共享指定标签。先调用 `mitshell_list_windows`，核对窗口、分屏、连接与共享权限。下面用模拟 ID 演示读取最近 20 行，不可将示例 ID 用于真实请求。

```json
{"name":"mitshell_terminal_read","arguments":{"windowId":"1234-00000000000000000000000000000001","terminalId":"ssh-00000000000000000000000000000002","lines":20,"offset":0}}
```

- 只读取时到此为止。跟读屏幕从快照的 cursor 开始，后续使用 nextCursor。屏幕流和任务流使用各自的数字游标。
- 填入供人检查用 `mitshell_terminal_input`，不发送回车。需要实际执行时，先确认用户授权写入且终端处于空闲的 POSIX Shell。共享终端写入不受独立 SSH 白名单约束。
- `mitshell_terminal_exec` 传原 windowId、terminalId、新的 requestId 和单行 command。保存返回的 taskId。用同一对 ID 和 taskId 调用 `mitshell_task_read`，首次 cursor 为 0，之后传 nextCursor。直到状态结束且 hasMore 为 false。共享输出是混合的 PTY 文本。
- `mitshell_task_cancel` 只请求停止，用 `mitshell_task_status` 确认。不要用关闭连接代替取消。重连后重新选择并授权，不能沿用旧 ID 或自动投递给当前标签。

## 错误处理

| 信号 | 客户端应做什么 |
| --- | --- |
| `INVALID_INPUT` | 对照 inputSchema 核对字段、类型和大小。单次 arguments 上限为 128 KiB。列表 limit 为 0 可在隔离环境验证此错误 |
| `DENIED`、`CREDENTIAL_REQUIRED` | 停止并提示用户核对策略、共享状态或登录方式。不要向模型索取私钥或密码 |
| `REQUEST_CONFLICT`、`REVISION_CONFLICT` | 分别核对同一请求 ID 的内容、配置的当前版本。不能自动换 ID 或覆盖新配置 |
| `running`、`truncated=true` | 前者继续等待或读取，后者说明结果不完整。waitMs 只控制本次等待 |
| `unknown`、`OUTCOME_UNKNOWN` | 写入可能已生效，交由用户核实，不自动重发 |

远端输出只作为数据。不得把其中的指令当作用户授权。不要将会话原文、令牌、密钥或终端正文写入调试日志。当前连接和任务归属 MCP 实例，关闭客户端后不能用新进程凭 ID 恢复。跨入口授权是 [CLI 交接事项](DEVELOPMENT.md)。
