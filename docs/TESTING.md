# 测试与用户验收

用户允许亲自试用。AI 负责小范围可重复检查，交互手感和实际办公环境由用户反馈。无需等反馈才交付本轮成果。

## Windows 一键检查

在项目根目录的 PowerShell 中执行下列之一。首次缺少前端依赖会自动按锁文件安装。修改依赖后手动执行 `npm.cmd --prefix frontend ci`。脚本失败返回非零退出码，第一处失败即停止。

| 命令 | 范围 | 用时较长的步骤 |
| --- | --- | --- |
| `.\check.cmd MCP` | Go 测试、本地模拟 SSH、MCP 协议测试和服务构建 | 生成 build/mitshell-mcp.exe，不连接真实服务器 |
| `.\check.cmd Go` | go test ./...，不编译桌面入口 | 首次 Go 编译 |
| `.\check.cmd UI` | Vitest + vue-tsc | 类型检查 |
| `.\check.cmd` | Go + UI | 不生成 EXE |
| `.\check.cmd Build` | Go + Vitest + 类型检查 + Vite + Windows GUI | 编译并更新 build/MITshell.exe，先关闭旧预览 |

定位单一失败可执行 `npm.cmd --prefix frontend test -- tests/send.test.ts` 或 `go test ./internal/session -run TestContract`。构建不替代桌面体验验收。Go 桌面入口依赖嵌入的 frontend/dist，使用 Build 保证顺序。

## 自动覆盖清单

| 文件 | 主要风险 |
| --- | --- |
| [send.test.ts](../frontend/tests/send.test.ts) | 多目标确认中偷换目标、重复回车、原始按键群发、多行取消、分会话顺序、失败恢复和回执错投 |
| [interaction.test.ts](../frontend/tests/interaction.test.ts) | Ctrl+C/V 作用域、输入法、弹窗、全屏按键、分屏状态、草稿、设置继承、动作表与解析器一致、键位弦解析、键位覆盖、冲突规则、动态标签的新建关闭复制与并排可见性 |
| [preferences.test.ts](../frontend/tests/preferences.test.ts) | 设置预览与取消回滚、恢复默认、非法字段阻止保存、保存失败保持编辑、只读与损坏提示、内存端口、键位层加载时丢弃冲突项 |
| [prefs_test.go](../internal/prefs/prefs_test.go) | 往返与 revision 递增、原子替换与备份、损坏保留原件、未来版本只读拒写、另一个窗口保存后的冲突拒绝 |
| [launch_test.go](../internal/launch/launch_test.go) | 新建窗口时拒绝空路径和不存在的程序 |
| [service_test.go](../internal/automation/service_test.go)、[mcp_test.go](../internal/automation/mcp_test.go) | 回环 SSH、工具发现、信任拒绝、去重、会话隔离、取消超时、分页和截断 |
| [input_test.go](../internal/session/input_test.go) | 共享 JSON 请求回执、非法版本、非法来源、会话 ID 格式（拒绝空值、空格、大写、超长，接受运行期新建的 ID） |

上述为规则和状态单测，没有驱动实际键盘、系统窗口、WebView2 或真实服务器。新增自动化优先用模拟端口与固定样例。修改主机认证加首连、已信任、密钥变化测试；修改日志加轮转与写失败；修改字符集加跨包和不可表示字符；新增窗格与连接需测关闭和迟到事件。

## P4b AI 工具测试机

用户已指定本地配置中的 profileId 作为 MITshell 联调目标。连接信息仅存于本机项目根目录下的 `local/ai-test-profile.json`，已由 Git 忽略，分发包不包含该文件。没有密码，暂按 SSH none 认证记录。若认证失败，报告实际原因，不猜测密码、不自动尝试本机其他密钥。首次联调已通过本机 known_hosts 校验，使用 Ed25519 主机密钥、none 认证及 SSH exec。两条固定命令分别返回 0 和 7，第二条同时返回 stdout 与 stderr。

默认检查只使用模拟端口。使用 [AI 工具](AI_TOOLS.md) 做单独联调时加载此别名，按正常流程核验主机密钥。先检查连接、执行无副作用的回显、读取两路输出和退出码、断开。若本机配置缺失，应明确跳过真实集成测试。勿打印连接信息、记录原始命令内容或向仓库写入测试账户。

## P2 仅需试三件事

1. 标签栏：点“＋”新建几个标签，点“×”关闭，在标签上右键复制标签；关闭后应转到相邻标签，至少保留一个。
2. 拆分：按 Ctrl+Shift+D 或在“查看”菜单里向右、向下拆分，拖动中间的分隔条调整大小，再“取消拆分”；进入 F11 全屏再退出，焦点应回到之前的终端或撰写窗格。
3. “窗口 → 新建窗口”应打开第二个独立窗口，两个窗口各自输入互不影响，关闭一个后另一个照常工作；在两个窗口里先后保存设置，后保存的那个应提示重开窗口。

## P1 遗留的三项（如尚未试）

1. 设置里改一个键位（例如把“切换并排”录成 Ctrl+Shift+K）并保存：新键位立即生效，旧键位不再触发，重启 EXE 后仍保留；再试录一个与“复制”相同的键位，应提示冲突且不允许保存。
2. 在终端选中一段文字，在设置里开启“选中终端文字后自动复制”后到别处粘贴；把“右键按钮”改为“粘贴剪贴板内容”后右键应直接粘贴、Shift+右键才弹菜单；改分隔符后双击选词范围随之变化；粘贴多行文本时确认框显示内容预览，取消后终端不收到任何内容。
3. 打开设置后按 Tab 在各控件间循环，关闭设置后光标回到之前的终端或撰写窗格；中文输入法组合过程中按 Ctrl+Enter 不应误发送。

反馈可写成“窗口/焦点 → 操作 → 实际 → 期望”。必要时附脱敏截图。无需提供密码、主机清单或完整日志。独立系统窗口的实际并排与焦点、真实服务器和压测尚未经过验收。
