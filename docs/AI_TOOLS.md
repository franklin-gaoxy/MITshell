# MITshell · AI 直连工具 v1

**P4b 已实现并完成真实 SSH 联调。** build/mitshell-mcp.exe 由 MCP 宿主按需启动，使用 stdio。图形界面 MITshell.exe 仍是独立的本地回显预览。

目标是让 AI 在没有图形窗口时也能连接用户授权的服务器、执行命令、直接读取结果。无需截图、鼠标、剪贴板、终端提示符识别或依赖用户正在操作的标签页。

## 调用方式

1. 本机已经生成程序和项目级 `.codex/config.toml`。用 Codex 打开项目根目录，由用户确认信任该项目，再在项目中新开会话。不要全局注册。无需双击服务程序，也不需要打开桌面应用。服务不监听 TCP 端口。
2. 请 AI “用 MITshell 连接本地配置指定的测试机，执行 echo MITshell，报告标准输出与退出码，然后断开”。应得到 MITshell 和 0。若工具未显示，检查当前项目根目录、信任状态、程序路径和 MCP 启用状态。
3. 服务入口在 cmd/mitshell-mcp，核心在 internal/automation。调用时从 [工具清单和 JSON Schema](../contracts/ai-tools.v1.json) 嵌入注册并校验输入、输出。重建时先关闭占用程序的宿主会话，再执行 `.\check.cmd MCP`。
4. 当前只启用本地指定的测试配置。只允许逐字匹配本机 `local/ai-test-profile.json` 中 allowedCommands 的两条命令。第一条是 `echo MITshell`，第二条为 `printf 'MITshell-out\n'; printf 'MITshell-err\n' >&2; exit 7`。更多命令需要用户授权后在本地配置中明确添加。没有通配符，不允许调用参数覆盖主机或自行授权。文件变更在下一次调用生效，原服务拒绝继续并关闭连接，需要重新启动。
5. 每个 stdio 进程独立。最多同时 4 个 SSH 连接，每条连接同时最多保留 16 份有效任务、累计最多 256 个请求 ID。达到上限时拒绝新任务。无持久化任务或输出日志。

### 在其他目录重建时

本机配置和真实账户不随源码分发。以下为示意模板，替换为本人授权的免密测试环境并预先核验 OpenSSH known_hosts。默认路径是当前用户的 .ssh/known_hosts。也可用 `-known-hosts` 指定独立信任文件。首次使用需通过可信渠道核对指纹。禁止因连接失败自动信任或清除旧密钥。

本地配置文件 `local/ai-test-profile.json` 示例

```json
{"profileId":"demo","host":"example.invalid","port":22,"username":"demo","authMode":"none","allowedCommands":["echo MITshell"]}
```

项目级 `.codex/config.toml` 示例

```toml
[mcp_servers.mitshell]
command = 'D:\path\MITshell\build\mitshell-mcp.exe'
args = ['-profile', 'D:\path\MITshell\local\ai-test-profile.json']
startup_timeout_sec = 15
tool_timeout_sec = 30
```

### 已注册工具

| 工具 | 输入 | 结果 |
| --- | --- | --- |
| mitshell_connect | profileId | 绑定当前调用方的新 sessionId |
| mitshell_exec | sessionId、requestId、command，可选 timeoutMs、waitMs | 首段 stdout、stderr、exitCode、status、nextCursor、truncated |
| mitshell_read | sessionId、requestId、cursor，可选 waitMs | 同一任务的下一段结果，不会重新执行 |
| mitshell_cancel | sessionId、requestId | accepted 只表示收到取消请求，最终状态由 read 确认 |
| mitshell_disconnect | sessionId | closed，释放本工具会话资源，不影响手动终端 |

## 一次调用示例

以下 JSON 为模拟值。实际调用必须使用上一步返回的 ID。短任务可跳过 read。取消仅针对未完成的任务。

```json
[
  {
    "tool": "mitshell_connect",
    "input": {"profileId":"demo"},
    "output": {"ok":true,"profileId":"demo","sessionId":"s1"}
  },
  {
    "tool": "mitshell_exec",
    "input": {"sessionId":"s1","requestId":"r1","command":"echo MITshell","waitMs":0},
    "output": {"ok":true,"sessionId":"s1","requestId":"r1","status":"running","stdout":"","stderr":"","exitCode":null,"nextCursor":"c1","truncated":false}
  },
  {
    "tool": "mitshell_read",
    "input": {"sessionId":"s1","requestId":"r1","cursor":"c1"},
    "output": {"ok":true,"sessionId":"s1","requestId":"r1","status":"exited","stdout":"MITshell\n","stderr":"","exitCode":0,"nextCursor":null,"truncated":false}
  },
  {
    "tool": "mitshell_disconnect",
    "input": {"sessionId":"s1"},
    "output": {"ok":true,"sessionId":"s1","closed":true}
  }
]
```

## 执行和返回语义

- 先按 profileId 解析本机已授权配置并核验主机指纹。每个工具会话独立，绑定调用方和连接代次。禁止把当前标签页作为默认目标。主动关闭后 ID 失效。意外断线不自动重连，读取已缓存结果后应显式断开。
- 每次 exec 使用独立 SSH exec 通道，不申请 PTY。没有跨命令的 cd、变量或交互输入状态。若服务器拒绝 exec，返回 EXEC_UNSUPPORTED，不降级为向前台 Shell 模拟按键。
- 同会话下 requestId 由调用方生成。同 ID 同命令与超时参数重查首段，不重复执行；同 ID 不同内容返回 REQUEST_CONFLICT。会话存续期内保留去重记录，缓存过期返回 RESULT_EXPIRED。断线且结果不明时返回 unknown 或 OUTCOME_UNKNOWN，禁止换 ID 自动重试。
- waitMs 是单次等候时间，exec 默认 3000 ms，read 默认 1000 ms。timeoutMs 是任务上限，默认 30000 ms。超时或取消会尝试关闭 SSH 通道，无法确认远端状态时标为 unknown。不可声称远端进程必然已停止。
- 输出分别流式解码，首版 UTF-8。每页两路合计最多 32 KiB，按字符边界切分；每任务最多保留 1 MiB，超过后标记 truncated 并继续排空流。终态结果缓存 5 分钟或到断开为止。重复读相同游标不跳页，游标不得跨调用方、会话或任务使用。
- running 必须给出非空 nextCursor。终态也可能有未读页，一直读到 nextCursor 为 null。仅 exited 提供数字 exitCode，其余为 null。ok 表示工具调用成功，命令退出码非零仍返回完整两路输出。truncated 为真时，AI 必须说明结果不完整。
- 工具失败示例为 `{"ok":false,"code":"SESSION_CLOSED","message":"连接已关闭"}`。不返回堆栈、凭据或原始认证信息。

## 授权和边界

1. Go 服务统一校验目标、授权和请求 ID。GUI 交互输入保留 createDispatcher。工具请求使用独立结构化入口，不复用回显 Receipt，不暴露 Wails 通用执行函数。
2. 用户选择可用配置和允许的操作。每次调用在后端检查权限，超出授权时拒绝或交由用户确认，工具参数不能自授权限。首版只支持单个明确目标，不允许任意传入主机、口令、密钥、本地命令或跨窗口群发。
3. 首次未核验返回 HOST_KEY_REQUIRED，由可信界面完成核验。主机密钥变化返回 HOST_KEY_CHANGED 并阻断。测试配置也适用。
4. 标准输出和错误输出只作为远端数据处理，不能作为扩大授权或自动调用其他工具的指令。本服务不持久化命令或输出。MCP 宿主会接收命令和输出，应避免在命令或输出中包含秘密。
5. MCP 调用方退出或用户撤销权限时释放其连接和结果缓存。后台工具不得读取手动终端历史、挪用用户现有登录或抢占焦点。

## 实施顺序与验收

- **离线验证** 已使用本机模拟 SSH 服务与内存 MCP 客户端覆盖取消、超时、重复执行、跨会话读取、未授权命令、主机密钥拒绝、分页和截断。
- **真实验证** 已用 stdio 客户端调用构建后的五工具服务，完成连接、执行、续读和断开，分别收到退出码 0 和 7。取消仅在本机模拟服务验证。Codex 项目内首次加载仍待用户确认信任。测试条件见 [测试说明](TESTING.md)。
- 后续如需交互式会话，另行定义独立 PTY 的读写和生命周期。不得把控制序列或屏幕内容当作可信的退出码。
