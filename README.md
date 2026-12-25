# MITshell

面向 Windows 的个人终端客户端工程。界面风格与操作习惯以 Windows 版 Xshell 为参考，见 [界面规范与功能索引](docs/XSHELL_UI.md)。优先打磨复制粘贴、快捷键、快速命令、撰写窗格、全屏和并排操作。首个桌面宿主为 Go + Wails，前端为 Vue 3 + TypeScript + Pinia + xterm.js + CodeMirror 6。

**图形界面目前是本地交互预览。** 只把输入回显到模拟终端（启动时两个，可用标签栏的“＋”新建更多），不连接 SSH、不运行本地命令、不保存草稿或密码；P1a 起偏好设置（字号、配色、发送后清空等）保存到本机用户数据目录。左右并排与上下拆分为同窗窗格，“窗口 → 新建窗口”可再开一个独立窗口。请勿输入真实凭据。

## 本地 MCP 服务

[AI 工具](docs/AI_TOOLS.md) 是独立的 Go 可执行程序。已实现真实 SSH 连接与五个 MCP 工具，使用本机 OpenSSH 信任记录和用户批准的命令清单。运行 `.\check.cmd MCP` 可离线测试并生成 `build\mitshell-mcp.exe`。项目中的 Codex 配置及测试账号仅保存在本机，不包含在源码包中。

## 立即试用

打开 `build\MITshell.exe`。P3 默认单窗打开两个本地标签。地址下拉或“文件 → 已打开的会话”切换目标。Ctrl+Shift+D 切换拆分，工具栏或“窗口”菜单可选方向。每格有自己的标签、＋按钮与下拉列表。“查看 → 撰写窗格”展开编辑器，Enter 换行，Ctrl+Enter 或左侧发送按钮发送，右上角显示目标。“查看”还可隐藏会话提示栏、快速命令栏等区域。状态栏显示尺寸与光标行列，点击会话数也能切换目标。F11 进入纯终端全屏，Esc 或 F11 退出。工具栏“设置”或 Ctrl+, 调整字号与配色，保存后重启保留。浏览器预览的设置仅本次运行有效。

### P3 快速命令与撰写

- “工具 → 快速命令管理器”编辑分组、按钮、颜色、快捷键及动作。底栏可搜索所有组。新按钮默认只填入撰写窗格，发送类按钮可右键选目标。
- “查看 → 撰写窗格”支持选区发送。“发送到…”可勾选一个、多个或本窗口全部会话。多目标或多行需再次确认，目标仅本次生效。历史可搜索、填入、重发或暂停记录。
- “设置 → 终端”可切换共享草稿和成功后清空。草稿、撤销栈和历史随窗口关闭释放。快速命令会明文写入本机设置及备份，请勿填入凭据。详见[交互说明](docs/INTERACTION.md)。

## 开发

以下示例假定项目目录为 `D:\code\MITshell`。Windows 使用 WebView2。基线在 Node.js 24、npm 11、Go 1.27 环境构建，Go 模块最低版本见 go.mod。脚本直接用 Go 构建桌面入口，不需要全局 Wails CLI。

应用图标统一取自根目录 `logo.svg`。`check.cmd Build` 首次生成图标或标识变化时用本机 Chrome 离线渲染，复用 `build/logo.ico` 缓存。桌面编译使用 Windows SDK 的 `rc.exe` 和 .NET Framework 的 `cvtres.exe` 嵌入多尺寸图标。

```powershell
Set-Location -LiteralPath 'D:\code\MITshell'
.\check.cmd Build
.\build\MITshell.exe
```

日常轻量检查运行 `.\check.cmd`。只预览前端可在安装依赖后运行 `npm.cmd --prefix frontend run dev`，访问命令输出的本机地址。浏览器入口使用 Web 回显；桌面入口使用 Go 回显。更换镜像或机器时保留 go.sum 与 package-lock.json。

## 文档入口

| 文档 | 何时阅读 |
| --- | --- |
| [AI 开发规范](AGENTS.md) | 每轮开始，含最小测试和用户手测分工 |
| [当前进度](docs/STATUS.md) | 了解现状和下一步 |
| [AI 开发路线](docs/ROADMAP.md) | 里程碑、顺序、退出条件、P1a 操作清单 |
| [架构与边界](docs/ARCHITECTURE.md) | 替换 Go/Wails 或引入真实后端前 |
| [统一命令发送](docs/PROTOCOL.md) | 新增任何输入渠道、传输接口或多目标发送 |
| [AI 直连工具](docs/AI_TOOLS.md) | 本地 MCP 连接、命令执行、分页读取、取消与断开 |
| [交互与验收](docs/INTERACTION.md) | 按键、焦点、多窗口、全屏、快速命令和撰写 |
| [设置模型](docs/SETTINGS.md) | 新增偏好、保存或迁移 |
| [检查和试用](docs/TESTING.md) | 自动测试命令、覆盖边界、三项手测 |

## 项目地图

- frontend/src/core 包含独立的发送、按键、设置和工作区逻辑。adapters 负责宿主差异，App.vue 组装 components 下各区域，composables 连接动作与界面。
- main.go 为 Windows 桌面入口。internal/session 持有独立于 Wails 的 Go 输入接口与回显实现。
- contracts 保存跨语言共享样例。frontend/tests 与 Go 的测试文件验证两边的行为。
- scripts/check.ps1 是检查与构建的执行入口。build、前端依赖与编译产物由本机生成，不纳入版本管理。
