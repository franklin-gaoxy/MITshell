# 测试与用户验收

用户允许亲自试用。AI 负责小范围可重复检查，交互手感和实际办公环境由用户反馈。无需等反馈才交付本轮成果。

## P8 MCP 共享终端

- [注册边界测试](../mcp/server/server_test.go) 使用内存通道覆盖 5、16、25 项工具，以及非法输入和无效响应的审计结果。

- `.\check.cmd Build` 覆盖 [凭据与策略](../internal/automation/control_test.go)、[管道身份和断开](../internal/compose/control_windows_test.go)、[命令边界与超时](../frontend/tests/aiTerminal.test.ts) 及 [桌面授权与接管](../frontend/tests/toolbar.test.ts)。使用临时测试目录与本地回环 SSH。
- [发现测试](../mcp/server/server_test.go) 核对服务图标、资源 URI 和技能正文。构建后检查 Windows 文件属性及技能压缩包，完整服务的 `resources/read` 应与技能源文件一致。

无参数启动应在初始化响应中提供 instructions，并发现 25 项带说明和输入契约的工具。用模拟桥接验证请求打开、人工批准、未共享拒读、只读拒写、任务去重、持续增量、停止、超时、接管、仅填入、人工暂停、数字游标续读、撤权、关闭标签拒绝及确认与断开失效。旧配置仅传 `-desktop` 时为 16 项。
- [权限和审计测试](../internal/prefs/ai_test.go) 覆盖不允许全局免确认打开、磁盘状态读取失败、日志轮转和数量限制。另验证按端点匹配、仅允许收窄授权、取消设置、禁止自授权、审计不含凭据与原始正文。撤销后用原 ID 重新请求读写应失败。
- 双窗口回归使用独立数据目录和本机回环 SSH。分别打开两个窗口、各两个标签并拆分，确认按窗口和终端 ID 寻址，错配应拒绝。开启单个会话的持续权限，启动持续任务并等待增量。在另一窗口取消该权限并保存，等待读取应返回 DENIED，旧共享不可继续读写，其他普通会话仍可访问。检查操作记录有 continuous_revoked、任务结果且不含正文。旧配置、未明确允许、只读标签都不能启动持续任务。
- 真实双窗口验收时使用同目录的新 EXE。在获准的测试终端执行 `pwd` 并切换标签，核对输出、任务归属与接管。关闭原标签或重连后重用旧 ID 应失败。仅在明确授权的环境联调。

## 会话管理和独立 SSH

[从设置授权的回环测试](../internal/automation/settings_grants_test.go) 覆盖旧配置默认只读、写入拒绝、命令精确匹配、缺少凭据和主机指纹、会话撤权及禁止全局授权命令。GUI 测试覆盖命令输入、规则保存和不同会话的隔离。

1. `.\check.cmd MCP` 运行 [桌面模式测试](../internal/automation/desktop_test.go)。临时目录中按 revision 分页收齐 241 个唯一会话，覆盖保存、复制、分组、冲突、拒绝确认、参数边界、活动记录失效以及无权限时拒绝连接。
2. 回环测试用临时密钥与临时密码，验证凭据错误、7 条连接、命令白名单、重连和授权失效。stdio 联调使用临时 APPDATA 和已核验的本机回环密钥，核对 25 项工具、双路输出、状态、取消、超时和断开。禁止向真实配置写入测试数据。
3. 项目内新开对话后只读核对保存总数。要验证写入时，在 Windows 确认框拒绝应保持原版本，允许后重新打开桌面会话列表应看到修改。真实服务器仅按用户明确授权联调。

## Windows 一键检查

在项目根目录的 PowerShell 中执行下列之一。首次缺少前端依赖会自动按锁文件安装。修改依赖后手动执行 `npm.cmd --prefix frontend ci`。脚本失败返回非零退出码，第一处失败即停止。

| 命令 | 范围 | 用时较长的步骤 |
| --- | --- | --- |
| `.\check.cmd MCP` | Go 测试、本地模拟 SSH、MCP 协议测试和服务构建 | 生成 build/mitshell-mcp.exe 和 build/mitshell-mcp-skill.zip，不连接真实服务器 |
| `.\check.cmd Go` | `go test ./internal/... ./mcp/...`，不编译桌面入口 | 首次 Go 编译 |
| `.\check.cmd UI` | Vitest + vue-tsc | 类型检查 |
| `.\check.cmd` | Go + UI | 不生成 EXE |
| `.\check.cmd Build` | Go + Vitest + 类型检查 + Vite + Windows GUI 和 MCP | 更新 build 目录下的两个 EXE，先关闭旧程序 |

定位单一失败可执行 `npm.cmd --prefix frontend test -- tests/send.test.ts` 或 `go test ./internal/session -run TestContract`。构建不替代桌面体验验收。Go 桌面入口依赖嵌入的 frontend/dist，使用 Build 保证顺序。

## 自动覆盖清单

| 文件 | 主要风险 |
| --- | --- |
| [commands.test.ts](../frontend/tests/commands.test.ts) | 命令设置往返与非法值、保存失败、快捷键作用域、历史去重和过滤、选区、单次目标、部分失败与延迟回执 |
| [send.test.ts](../frontend/tests/send.test.ts) | 多目标确认中偷换目标、重复回车、原始按键群发、多行取消、分会话顺序、失败恢复和回执错投 |
| [interaction.test.ts](../frontend/tests/interaction.test.ts) | Ctrl+C/V 作用域、输入法、弹窗、全屏按键、分屏状态、草稿、设置继承、动作表与解析器一致、键位弦解析、键位覆盖、冲突规则、动态标签、分屏分组与空组回收、菜单助记符 |
| [preferences.test.ts](../frontend/tests/preferences.test.ts) | 设置预览与取消回滚、恢复默认、非法字段阻止保存、保存失败保持编辑、只读与损坏提示、内存端口、键位层加载时丢弃冲突项 |
| [prefs_test.go](../internal/prefs/prefs_test.go) | 往返与 revision 递增、原子替换与备份、损坏保留原件、未来版本只读拒写、另一个窗口保存后的冲突拒绝 |
| [launch_test.go](../internal/launch/launch_test.go) | 新建窗口时拒绝空路径和不存在的程序 |
| [service_test.go](../internal/automation/service_test.go)、[mcp_test.go](../internal/automation/mcp_test.go) | 回环 SSH、工具发现、信任拒绝、去重、会话隔离、取消超时、分页和截断 |
| [input_test.go](../internal/session/input_test.go) | 共享 JSON 请求回执、非法版本、非法来源、会话 ID 格式（拒绝空值、空格、大写、超长，接受运行期新建的 ID） |

上述为规则和状态单测，没有驱动实际键盘、系统窗口、WebView2 或真实服务器。新增自动化优先用模拟端口与固定样例。修改主机认证加首连、已信任、密钥变化测试；修改日志加轮转与写失败；修改字符集加跨包和不可表示字符；新增窗格与连接需测关闭和迟到事件。

## 桌面回归

按本次改动选择相关场景。自动测试使用模拟宿主、临时数据目录和本机回环 SSH。只有用户指定的环境可以进行真实联调，避免在记录中包含终端正文、主机信息或凭据。

| 改动 | 复核重点 |
| --- | --- |
| 会话管理与认证 | 分组、多选、批量保存、记住或取消记住密码和私钥、首次指纹核验、指纹变化拒绝连接 |
| 工作区与输入 | 切换标签和分屏后目标不串，撰写草稿独立。终端中文上屏、Shift 提交、Ctrl+C/V、F11 退出焦点和历史滚动正常 |
| 撰写与快捷命令 | Enter 发送，Ctrl+Enter 换行。只填入不执行，确认取消不写入，跨窗口不改投，部分失败不重发 |
| 编辑与暂停 | [回环编辑](../internal/transfer/editor_test.go) 覆盖同长度冲突、连续回传和拒绝后再次保存。[暂停测试](../internal/transfer/pause_test.go) 覆盖恢复、取消和地址输入。[日志测试](../internal/session/log_pause_test.go) 核对暂停期间无新增内容。手动验收可在专用测试目录分别使用三种编辑器，模拟另一人先保存，确认远程保留对方内容且本地副本可找回。 |
| SFTP | 只用临时目录核对多选、目录递归、重名拒绝、取消和删除确认。见 [本地目录令牌与回环传输](../internal/transfer/local_test.go)、[批量测试](../internal/transfer/file_batch_test.go) 及 [双栏进度和取消](../frontend/tests/toolbar.test.ts) |
| 显示和日志 | 不同 DPI、主题、编码、查找、高亮与窗口缩放。核对日志开关、轮转和写入失败通知 |
| 安装与升级 | 核对 EXE、关于窗口和 MSI 的版本，以及升级、降级保护、快捷方式和用户数据保留 |
