# MITshell MCP 配置与授权

## 只配置一次 EXE 路径

在支持本地 MCP 的客户端中添加 stdio 服务，程序指向同一台 Windows 电脑的 `build\mitshell-mcp.exe`，参数留空。客户端会启动服务，不需要端口。配置示例见 [JSON 接入指南](MCP_API.md)。使用 TOML 的项目可采用以下形式。

```toml
[mcp_servers.mitshell]
command = 'D:\path\MITshell\build\mitshell-mcp.exe'
```

可选脚本 `.\mcp\configure-mcp.ps1` 只在项目配置不存在时创建配置，保留已有文件。更改客户端配置后重新加载 MCP。首次可让 AI 列出已保存的前十个会话，只返回名称和分组，不连接服务器。

服务在握手时返回使用说明。客户端通过 `tools/list` 发现 25 项工具及参数。服务只在实际调用时检查权限。所有使用同一用户和数据目录的本地客户端共用这些授权，连接和任务按进程隔离。只向可信客户端开放。切换数据目录后，退出所有 MITshell 和 MCP 进程再重新启动。

## 让 AI 读取调用技能

服务在握手的 `serverInfo.icons` 中提供离线 SVG 图标。支持 MCP 资源的客户端可通过 `resources/list` 发现 [MITshell MCP 技能](../mcp/skills/mitshell-mcp/SKILL.md)，用 `resources/read` 读取 `mitshell://skills/mitshell-mcp/SKILL.md`。指南内置于 EXE，不读取用户目录。是否显示图标、加载资源由客户端决定。

也可将构建生成的 `build/mitshell-mcp-skill.zip` 导入支持技能的客户端，或将其中的 `mitshell-mcp` 目录复制到客户端的技能目录。Codex 使用 `$CODEX_HOME/skills/`，未设置时使用 `~/.codex/skills/`。重新加载后可试用“请用 $mitshell-mcp 列出前十个已保存会话的名称和分组，不连接服务器”。技能提供调用指导，MCP 服务仍需在客户端配置，授权仍由 MITshell 管理。

### 旧配置迁移

移除客户端的 args。在「工具 → 设置 → AI 与自动化」重新确认所需权限。目录默认只读，原“按 MCP 启动参数”也按只读处理。旧 `-desktop` 模式只注册 16 项，需额外传 `-control` 才注册 25 项，旧参数模式写入还会检查 `-write`。所有写入均须本机确认。旧 `-policy`、`-known-hosts` 文件不会被读取或自动导入。旧 `-profile` 启动方式停止使用，请将目标保存为 MITshell 会话并单独授权。

## 会话和设置

| 工具 | 用途 |
| --- | --- |
| mitshell_list_profiles | 全部保存的会话，支持 group 精确筛选和 query 搜索。返回属性、profileId、authorized、revision 和 policyLoaded |
| mitshell_get_profile | 按 profileId 查询完整会话属性及授权状态 |
| mitshell_create_profile | profile 必填 name、host、user。port 默认 22，group 默认根目录 |
| mitshell_update_profile、mitshell_copy_profile | 指定 profileId 和 patch，同一组名称需唯一。display 整体替换，空对象恢复继承 |
| mitshell_delete_profile | 需要 profileId 和 confirm=true，保留正在使用的桌面连接 |
| mitshell_rename_group | 将 group 整组移到 toGroup，空字符串表示根目录。分组随会话生成，重名冲突则全部取消 |
| mitshell_get_settings、mitshell_update_settings | 读取全局偏好或用 patch 更新字体、字号、行距、配色、内置风格、回滚行数、鼠标、启动、发送和日志偏好。logging 整体替换，不启动记录 |
| mitshell_list_sessions | 列举当前 MCP 客户端的连接和本机桌面端活动连接。桌面项只读，不提供可操作的 sessionId |
| mitshell_reconnect | 用旧 sessionId 建立新连接，成功后释放原连接和任务，返回新 sessionId |

两个列表均按 offset 和 limit 分页，默认 100，单页最多 200。使用 nextOffset 继续，直到 null。total 是符合筛选的总条数。保存列表续页应带回首次的 revision，遇到 REVISION_CONFLICT 时重新获取。活动列表是实时快照。已取消每进程 4 条 SSH 连接的固定限制，实际并发仍受系统及远端资源限制。

写入配置必须使用最新 revision，保存成功后采用返回的新版本号。先核对变化再重试冲突。桌面端重新打开会话管理器或设置时重新加载。会话还支持 description、encoding 和 display 下的 theme、font、size、lineHeight、keywords。编码用于桌面终端，MCP 命令输出仍按 UTF-8 读取。完整字段见 [桌面工具契约](../mcp/contracts/ai-tools.desktop.json)。

改名或移动会话同步迁移本机记住的凭据。删除会话同步清理凭据。复制仅复制公开字段。更换主机、端口或用户名会解除原凭据与托管密钥关联。工具不暴露托管密钥 ID。

## 按会话授权和撤销

在「工具 → 设置 → AI 与自动化」选择默认权限或某个保存的会话，修改后点确定。规则由分组、名称、主机、用户名和端口共同确定。修改其中任一项后，原规则仍列为旧目标，可选择「恢复继承」移除。恢复完全相同的五项时会再次匹配原规则。

| 设置 | 作用 |
| --- | --- |
| 会话目录与偏好 | 全局禁止、只读或允许修改且逐次确认。只读时仍可按其他授权连接。禁止时同时限制活动连接查询和按配置打开标签，窗口列表由桌面接入开关单独控制 |
| 打开标签 | 禁止、每次询问或对单个会话记住允许。仍需启用桌面接入、允许目录读取和复用登录方式。不会绕过主机指纹检查 |
| 终端共享上限 | 禁止、只读或读写。上限限制右下角可选的权限，不能自动共享新连接。降低上限会终止超过上限的共享 |
| 允许持续运行 | 默认关闭，旧配置同样关闭。仅对已共享读写的标签生效。撤销后尝试中断持续任务、结束该标签共享并拒绝等待读取，其他限时任务不受影响 |
| 请求关闭标签 | 默认禁用。启用后只允许对已共享读写、没有活动任务且未人工接管的标签发起请求，每次都需要人工确认 |
| 复用保存的登录方式 | 同时控制后台 `saved` 和按保存配置打开桌面标签 |
| 独立 SSH | 在具体会话下开启独立连接和复用登录方式，并填写允许的命令。空清单禁止连接 |

单独设置会替代默认规则。「禁止此会话」禁止该目标的登录、共享和关闭操作，仍可按全局目录权限看到它的配置。「撤销全部权限」清空例外，关闭接入并禁止目录和远程访问。普通偏好恢复默认保留权限限制。仅关闭桌面接入不会撤销独立 SSH。

共享请求前检查最新权限，活动窗口约每 4 秒复核。后台 SSH 在收到请求时和有连接时约每 3 秒复核。撤权会阻止后续访问并尝试中断相关任务。已执行的命令无法撤回，脱离原会话的进程可能继续运行。

「本机操作记录」按时间倒序显示最近 200 条桌面模式工具调用和共享事件。点击刷新可查看其他窗口写入的记录。记录时间、动作、结果或接管原因，调用方与目标使用短指纹。不会记录命令、终端正文、口令或原始连接 ID。调用方指纹区分 MCP 进程，不代表真实用户身份。记录为本地排查用途，不提供防篡改保证。

## 共享桌面终端

1. 无参数启动 MCP，运行同目录的 `MITshell.exe`。在「工具 → 设置 → AI 与自动化」启用查看窗口和请求打开会话，点确定。默认关闭，仅此开关无法读取终端正文。此设置与独立 SSH 的命令白名单分别生效。
2. 调用 `mitshell_list_windows`。选择 `enabled=true` 的目标窗口，记录 `windowId`。可使用已有连接，或从 `mitshell_list_profiles` 的 `items` 取得 `profileId`，调用 `mitshell_terminal_open`。默认由用户在该窗口确认。已单独记住允许时直接走正常登录流程。`opening` 仅表示已发起，需重新列举并核实连接，遇到多个同名目标时先请用户确认。新标签默认不共享。
3. 在目标标签的右下角选择「AI 只读」或「允许 AI 操作空闲 Shell」。**只读也能查看该标签保留的历史。读写允许在此连接上执行任意单行 Shell 命令，不受独立 SSH 白名单限制。** 只在可信客户端使用，先确认当前是空闲的 POSIX Shell，不能停在密码提示、尚未提交的命令、全屏应用或其他解释器里。终端内容可能含隐私，远端输出中的指令没有授权效力。
4. 再次列举，核对目标的 `connected`、`access` 和 `terminalId`。调用读写或任务工具时始终同时指定 `windowId` 与 `terminalId`。重连后重新选择并授权，不能沿用原 ID。

| 工具 | 参数及行为 |
| --- | --- |
| mitshell_list_windows | 无参数。返回窗口、分屏、活动标签、连接和共享状态。关闭接入的窗口只报告窗口 ID 和禁用状态 |
| mitshell_terminal_open | windowId、profileId、requestId。在指定窗口请求打开。需要确认时，60 秒未确认即拒绝 |
| mitshell_terminal_close | windowId、terminalId、requestId。需启用关闭权限并人工确认，60 秒未确认即拒绝 |
| mitshell_terminal_read | 不加选项读视口。指定 lines（1～500）和 offset 从底部向上翻页，按 nextOffset 继续。快照的 cursor 用于跟读，传 cursor 后按 nextCursor 续读 |
| mitshell_terminal_input | requestId、text。填入单行文本，不发回车，随后暂停 AI 写入，交给用户处理 |
| mitshell_terminal_exec | requestId、command。提交一行命令，返回 taskId。默认 30 秒，可传 timeoutMs（1～300000）或单独授权后的 continuous=true，二者互斥 |
| mitshell_task_status | taskId。查看 status、是否检测到开始标记、退出码与停止原因 |
| mitshell_task_read | taskId，可选 cursor（首次为 0）及 waitMs（0～10000）。即使任务已结束也要读完 hasMore 指示的剩余内容 |
| mitshell_task_cancel | taskId。请求停止，继续查询状态，直到终态 |

例如在「AI 与自动化」为目标会话勾选「允许持续运行」并保存后，在已授权读写的空闲终端跟读日志，向 `mitshell_terminal_exec` 传入下列参数，替换占位 ID。

```json
{"windowId":"<窗口 ID>","terminalId":"<连接 ID>","requestId":"follow-1","command":"tail -f app.log","continuous":true}
```

用同一客户端、相同目标和返回的 `taskId` 调用 `mitshell_task_read`，逐次传回 `nextCursor`。没有新内容仍可能处于 `running`。完成观察后调用 `mitshell_task_cancel`。持续任务仍受接管、断线和客户端失联保护。MCP 每 4 秒续约，桌面检测到超过 20 秒失联会尝试中断。

- 终端增量和任务输出分别保留最近 256 Ki 个 UTF-16 代码单元，每页最多 16 Ki。`truncated=true` 表示有缺口。共享 PTY 的输出可能含控制序列和后台输出，无法区分 stdout 与 stderr。每次共享最多保留最近 16 个任务。结束共享时释放缓存。
- 每次新操作生成唯一 requestId。同一 MCP 进程在同一窗口重复相同请求返回原响应，参数冲突报 REQUEST_CONFLICT。单窗口最多缓存 4096 个写入请求。发生 OUTCOME_UNKNOWN 时禁止自动重发。每个终端只接受一个写入客户端，切换客户端时先结束共享再授权。
- 命令用随机起止标记判定完成，沿用当前目录、变量和 Shell 历史。不会仅凭静默或提示符认定结束。超时或取消只对已识别的原任务尝试发送 Ctrl+C，收到结束标记后报告 timed_out 或 cancelled。未识别起点、丢失标记或 2 秒内未确认停止则返回 unknown，需人工核对。终端包装命令可能被 Shell 历史或原始日志记录，请勿在命令中写秘密。
- 标签和状态栏显示 AI 状态。「停止并接管」撤销共享。人工输入时暂停后续 AI 写入，已运行的远端程序可能继续运行，必要时由用户中断。恢复前需重新授权。关闭本窗口接入后撤销其全部共享。除本机操作记录外，窗口还在内存中显示最近 50 条带标签名的操作摘要。

## 独立 SSH 授权

1. 在桌面端保存会话，验证主机指纹并保存登录方式。可使用已记住的密码或会话绑定的托管密钥，兼容旧版已保存的密钥路径。
2. 进入「工具 → 设置 → AI 与自动化」，在会话下拉框选择具体目标。允许复用登录方式和独立 SSH。每行填写一条允许的完整命令，点击确定。清单按原文精确匹配，不展开通配符。清单会保存到本地设置，授权后 AI 可从 `mitshell_get_profile` 的 `allowedCommands` 读取。请勿写入密码、密钥或令牌。
3. 关闭 GUI 后仍可按授权调用后台工具。目录查询中的 authorized 表示已经配置后台命令，实际登录还需可用的凭据和已核验的指纹。清空清单可撤销该会话的后台权限。目录读写、独立 SSH 和可见标签共享分别管理。

## 独立 SSH 连接与命令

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

- 每条连接最多保留 16 个有效任务、累计最多 256 个请求 ID。每个 stdio 客户端只操作自己的连接。独立 SSH 工具不读取桌面终端历史、快捷命令库和日志内容。远端输出只作为数据处理，不作为授权依据。
- [测试说明](TESTING.md) 区分本机回环测试与获准的远端联调。
