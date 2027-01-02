# MITshell 目录与调用关系

本文件按代码职责导航。编译流程见 [开发指南](DEVELOPMENT.md)，接入 AI 见 [配置与授权](AI_TOOLS.md) 和 [调用示例](MCP_API.md)，交付范围见 [当前进度](STATUS.md)。

## 按功能找入口

| 要改什么 | 目录或入口 | 职责 |
| --- | --- | --- |
| Windows 窗口、桌面桥接 | [main.go](../main.go)、[storage_desktop.go](../storage_desktop.go)、[transfer_desktop.go](../transfer_desktop.go)、[control_desktop.go](../control_desktop.go) | 同属根目录 Go 桌面入口，按存储、文件选择、AI 控制拆分 Bridge 方法。通过 desktop 构建标签编译 |
| 独立对话框 | [DialogFrame.vue](../frontend/src/components/common/DialogFrame.vue)、[dialogWindow.ts](../frontend/src/adapters/dialogWindow.ts)、[dialogs_desktop_windows.go](../dialogs_desktop_windows.go)、[internal/dialogwindow/](../internal/dialogwindow/) | Vue 保留组件和业务事件，桌面桥接负责 UI 线程调度，原生宿主管理窗口、焦点和 WebView2 生命周期 |
| SSH、终端输入 | [internal/session/](../internal/session/) | ssh.go 管连接，input.go 管输入与回执，files.go 按连接 ID 提供已认证的 SSH 连接 |
| 会话日志 | [SessionLogFields.vue](../frontend/src/components/session/SessionLogFields.vue)、[logging.ts](../frontend/src/core/logging.ts)、[log.go](../internal/session/log.go)、[log_format.go](../internal/session/log_format.go) | 属性页共用模板校验与预览，useSSH 在挂载终端前按需开启，useLogs 管理手动操作，后端按连接写盘 |
| 文件传输界面 | [frontend/src/components/transfer/](../frontend/src/components/transfer/) | FileDialog 组装窗口，LocalAddress 提供本地路径输入和常用位置下拉，FileList 复用左右列表，FileEditDialog 处理目录和改名，RemoteEditor 负责本地编辑与同步管理，useFileSelection 管选区，useDualTransfer 与 useTransferQueue 管调度和计速，TransferQueue 展示进度与日志 |
| 文件传输后端 | [internal/transfer/](../internal/transfer/)、[桌面适配](../transfer_desktop.go) | ListLocalPlaces → places_windows.go 读取本地盘符与系统目录，ListLocal → LocalView.Browse，TransferItem → LocalView.Transfer。transfer.go 管 SFTP 子通道和单文件，folders.go 管递归，file_actions.go 和 file_batch.go 管远端变更，publish_* 保证同名不覆盖，pause.go 管暂停恢复，editor.go 管副本和冲突校验，[编辑器适配](../editor_desktop.go) 管宿主启动与回传询问 |
| 会话配置、授权和审计 | [internal/prefs/](../internal/prefs/) | location.go 定位数据目录，sessions.go 管会话树，ai.go 解析权限，audit.go 记录摘要 |
| 会话认证和保活 | [SessionAuthFields.vue](../frontend/src/components/session/SessionAuthFields.vue)、[KeepAliveFields.vue](../frontend/src/components/session/KeepAliveFields.vue)、[keepAlive.ts](../frontend/src/core/keepAlive.ts) | SSHManager 提交会话与独立密码参数，storage_desktop.go 对接加密保存。useSSH 管理会话级空闲计时，internal/session/ssh.go 实现 SSH 和 TCP 保活 |
| 凭据和主机核验 | [secrets/](../internal/secrets/)、[protect/](../internal/protect/)、[sshpolicy/](../internal/sshpolicy/) | 分别负责凭据与托管密钥（含加密导入导出）、系统加密、SSH 主机信任 |
| 多窗口与本机通信 | [internal/launch/](../internal/launch/)、[internal/compose/](../internal/compose/) | 独立窗口启动、跨窗口撰写和桌面控制。控制管道与撰写管道分开 |
| 外部 MCP 服务 | [mcp/](../mcp/) | 独立进程入口、工具注册、协议契约、配置脚本和协议层测试 |
| 自动化执行 | [internal/automation/](../internal/automation/) | 连接和任务归属、命令策略、目录读写、桌面转发、权限核验和审计。每个 MCP 客户端使用独立 Service |
| 桌面前端 | [frontend/src/](../frontend/src/) | Vue 组件、状态、交互、宿主适配和样式。入口为 main.ts 和 App.vue |
| 通用协议样例 | [contracts/](../contracts/) | input.v1.json 和 preferences.v1.json 供桌面输入、偏好及相关回归测试使用 |
| 工程与发布 | [check.cmd](../check.cmd)、[scripts/](../scripts/) | check.ps1 编排检查和构建，icon.mjs 生成图标，package.ps1 与 MITshell.wxs 负责 MSI |
| 项目说明 | [docs/](./) | 架构、协议、界面、交互、使用和测试文档。独立命令行的目标见 [CLI 设计](CLI.md) |

## MCP 组件与调用顺序

[调用技能](../mcp/skills/mitshell-mcp/SKILL.md) 与客户端图标由 [embed.go](../mcp/skills/embed.go) 嵌入服务。完整模式额外提供同一份只读指南资源，工具数量保持不变。

[AI 与自动化设置](../frontend/src/components/settings/AIPermissions.vue) → [前端校验](../frontend/src/core/aiPolicy.ts) → [权限快照](../internal/prefs/ai.go) → [后台授权与写入检查](../internal/automation/catalog.go)。[服务注册](../mcp/server/server.go) 填充初始化说明，工具描述和参数见两份 JSON 契约。

从仓库根目录执行 `.\check.cmd MCP` 构建 `build\mitshell-mcp.exe`。项目级配置脚本的入口为 `.\mcp\configure-mcp.ps1`。原有客户端仍指向相同的 EXE，推荐移除所有旧参数，按 [迁移说明](AI_TOOLS.md) 重新审核授权。

1. [mcp/main.go](../mcp/main.go) 的 main 默认启用完整工具集和设置授权，选择数据目录，绑定 stdio。confirm_windows.go 与 confirm_other.go 提供平台确认实现。
2. [dispatch.go](../internal/automation/dispatch.go) 的 automation.Server 将当前 Service 的调用和审计回调交给 [mcp/server/server.go](../mcp/server/server.go) 的 New。工具注册依赖当前模式，协议层不直接操作文件、SSH 或窗口。
3. [mcp/contracts/](../mcp/contracts/) 的 embed.go 内嵌两份工具 JSON。validation.go 中 Validator 编译输入输出校验器，IsControl 区分需要桌面控制能力的工具。handler 先检查大小和参数，非法输入不得进入业务层。
4. Service.invoke 按工具类型分流。独立 SSH 与共享终端使用不同的标识和游标。业务层和目标窗口仍需校验操作权限。
5. handler 校验输出，生成结构化结果和文本结果。Service.record 使用最终状态和目标标识写入脱敏审计。拒绝的输入也必须有一致的错误语义。

| 调用 | 关键路径 | 约束 |
| --- | --- | --- |
| 会话与设置 | [service.go](../internal/automation/service.go) 的 call → [catalog.go](../internal/automation/catalog.go) 的 snapshot / manage → prefs 与 secrets | 写入需权限和最新 revision，按已有规则处理凭据关联 |
| 独立 SSH | catalog.settingsGrants → Service.connect → [ssh.go](../internal/automation/ssh.go) → [job.go](../internal/automation/job.go) | 绑定 sessionId 与 requestId，按策略逐字匹配命令，游标为字符串 |
| 共享桌面 | [control.go](../internal/automation/control.go) 的 control / monitor → [CallControl](../internal/compose/control_windows.go) → Bridge.controlRequest → [useAI.ts](../frontend/src/composables/useAI.ts) 和 [aiTerminal.ts](../frontend/src/core/aiTerminal.ts) | 指定 windowId 与 terminalId，任务操作还要 taskId。使用数字游标，用户接管或重连后重新核验 |

新增工具先确定适用模式和权限，再更新契约、处理逻辑及测试。工具可见性不等于执行权限。终端写入必须沿用目标锁定、统一发送和人工接管规则。禁止用当前标签兜底或在结果不明时自动重发。

## 前端组件边界

[App.vue](../frontend/src/App.vue) 负责组装。[components/](../frontend/src/components/) 的 layout 放菜单、工具栏和状态栏，terminal 放终端与分屏，session 放会话，transfer 放双栏文件传输，command 放撰写与快速命令，settings 放设置，common 放共用控件。视觉约定见 [界面规范](UI_DESIGN.md)。

- [composables/](../frontend/src/composables/) 连接用户动作、业务状态和界面。普通命令依次经过 useCommands、useShell.deliver、createDelivery、createDispatcher。详见 [发送协议](PROTOCOL.md)。
- [core/](../frontend/src/core/) 维护工作区、快捷键、设置、输入与终端任务状态。[adapters/host.ts](../frontend/src/adapters/host.ts) 对接桌面宿主。业务组件不直接依赖 Wails 绑定。
- [SessionSidebar.vue](../frontend/src/components/session/SessionSidebar.vue) 显示侧边栏。[catalog.ts](../frontend/src/core/catalog.ts) 的 sessionTree、treeRows 负责多级目录和过滤，[useSSH.ts](../frontend/src/composables/useSSH.ts) 的 openSaved 核对目标后进入现有登录流程。
- [styles/](../frontend/src/styles/) 管理公共变量、布局和控件。组件测试见 [frontend/tests/](../frontend/tests/)。

## 验证与提交范围

- 工具发现与响应校验见 [server_test.go](../mcp/server/server_test.go)。模拟 SSH、目录、桌面共享与权限回归见 [自动化测试](../internal/automation/) 和 [测试说明](TESTING.md)。涉及窗口控制时还要验证管道身份、前端接管和撤权。
- 常规 Go 检查明确覆盖 `./internal/...` 与 `./mcp/...`。根目录的 `cli/` 由独立开发任务维护，当前不纳入这组检查和提交。后续正式集成时再补构建与验收入口。
- `build/` 保存本机构建产物，`local/` 与 `.codex/` 可能含个人配置。依赖、私钥、策略、日志、连接资料和真实终端输出不入库。按任务列出改动路径，提交前单独检查暂存区。
