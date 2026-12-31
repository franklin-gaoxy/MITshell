# MITshell 开发指南

按模块查代码见 [目录与调用关系](DIRECTORY.md)。先看 [当前交付范围](STATUS.md) 和 [协作约定](../AGENTS.md)。接入现有 AI 能力请读 [MCP 配置](AI_TOOLS.md) 和 [接口调用](MCP_API.md)。开发独立命令行请直接看 [CLI 需求与验收](CLI.md)。

## 构建和运行

在 Windows x64 的 PowerShell 中进入仓库根目录。已验证的开发环境为 Go 1.27、Node.js 24、npm 11 和 WebView2。依赖版本以 [go.mod](../go.mod)、[go.sum](../go.sum) 和 [前端锁文件](../frontend/package-lock.json) 为准。首次构建需备好依赖缓存或允许下载。脚本在找不到 Vitest 时执行 npm ci，Go 直接编译桌面入口，无需全局 Wails CLI。

| 目的 | 命令 | 结果 |
| --- | --- | --- |
| 日常检查 | `.\check.cmd` | Go 测试、前端测试和类型检查 |
| 只改前端或 Go | `.\check.cmd UI` 或 `.\check.cmd Go` | 仅检查对应部分 |
| 只构建 MCP | `.\check.cmd MCP` | Go 测试及 `build\mitshell-mcp.exe` |
| 桌面交付 | `.\check.cmd Build` | 完整检查、前端生产打包、MCP 和 `build\MITshell.exe` |

执行入口为 [check.ps1](../scripts/check.ps1)。运行桌面版请打开 `.\build\MITshell.exe`。对接可见终端使用同次构建、同一目录下的两个程序。普通浏览器没有桌面桥接能力。各项回归与隔离数据要求见 [测试说明](TESTING.md)。

## 从需求定位源码

| 任务 | 先看这里 | 需保持的行为 |
| --- | --- | --- |
| MCP 工具 | [启动参数](../mcp/main.go)、[注册与校验](../mcp/server/server.go)、[契约嵌入](../mcp/contracts/embed.go) | 工具注册、参数约束和测试同步更新 |
| 保存会话、权限与审计 | [目录](../internal/automation/catalog.go)、[策略](../internal/automation/policy.go)、[权限](../internal/prefs/ai.go)、[操作记录](../internal/prefs/audit.go) | 版本冲突拒写，策略只能收窄，敏感信息不入日志 |
| 后台 SSH | [连接归属](../internal/automation/service.go)、[任务](../internal/automation/job.go)、[SSH](../internal/automation/ssh.go) | 各客户端独立，保持请求去重、超时和分页 |
| 可见终端 | [控制管道](../internal/compose/control_windows.go)、[桌面桥接](../control_desktop.go)、[目标与权限](../frontend/src/composables/useAI.ts)、[任务状态](../frontend/src/core/aiTerminal.ts) | 窗口与连接 ID 同时校验，人工接管优先 |
| 桌面输入与呈现 | [架构](ARCHITECTURE.md)、[发送协议](PROTOCOL.md)、[交互](INTERACTION.md)、[界面规范](UI_DESIGN.md) | 复用现有动作和统一发送入口，保持终端实例稳定 |
| 设置与数据 | [设置模型](SETTINGS.md)、[桌面入口](../main.go) | 默认目录为 `%APPDATA%\MITshell`，支持指定目录。切换前退出所有 GUI 和 MCP 进程 |
| SFTP | [双栏窗口](../frontend/src/components/transfer/FileDialog.vue)、[桌面桥接](../transfer_desktop.go)、[本地浏览](../internal/transfer/local.go)、[传输](../internal/transfer/transfer.go)、[目录](../internal/transfer/folders.go)、[批量操作](../internal/transfer/file_batch.go) | 只为原连接开通道，批量删除有二次确认 |

## CLI 实现交接

建议按以下顺序交付，每一步都保持原 MCP 客户端可用。

1. **冻结现有行为。** 运行 Go 测试，按 [接口示例](MCP_API.md) 验证 16 和 25 项工具的差异。先覆盖无授权、旧连接 ID、版本冲突和重复请求。不要用真实会话做自动测试。
2. **分开入口与资源生命周期。** 目前每个 stdio 进程拥有自己的 Service，进程退出会释放连接。桌面管道也只信任配套程序。按 [CLI 设计](CLI.md) 落实本机宿主、身份校验和授权生命周期，再实现首个只读查询。不可把命令行参数直接当作可信身份。
3. **交付两条独立路径。** 用回环 SSH 验证独立连接和跨进程续读，再接入 GUI 的共享、单写入者、撤权、接管和显式代理。验证关闭跟读与停止任务的区别。不能让一个入口自动继承另一个入口的权限。
4. **最后接入发布流程。** 补齐 CLI 的帮助、JSON、退出码、安装与构建目标。按 CLI 文末的清单逐项记录验证结果，再更新当前进度。现有构建不会生成 CLI。

## 发布与数据保护

桌面版本由 [frontend/package.json](../frontend/package.json) 提供，MCP 版本取自 [server.Version](../mcp/server/server.go)。两种 EXE 共用项目图标，MCP 保持 stdio 控制台入口。更新根目录 Logo 时同步 [技能 SVG](../mcp/skills/mitshell-mcp/assets/logo.svg)。`check.cmd MCP` 和 `check.cmd Build` 均生成服务与独立技能 ZIP。首次生成 Windows 图标需本机 Chrome 离线渲染 [logo.svg](../logo.svg)。优先用 Windows SDK 和 .NET Framework 资源工具，缺少 SDK 时使用 [图标辅助模块](../scripts/iconhelper/go.mod)。制作 MSI 另需 WiX 3.14.1，执行 [打包脚本](../scripts/package.ps1) 并传入 `-WixBin`。沿用 UpgradeCode，发布前递增三段式版本并同步锁文件。

升级前退出旧程序，备份数据目录。卸载保留本机偏好、主机信任、已保存的凭据和日志。不要将会话目录、策略、密钥、真实输出、个人客户端配置、构建产物或依赖目录提交到仓库。
