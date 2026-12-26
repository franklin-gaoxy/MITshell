# MITshell

面向 Windows 的个人终端客户端工程。界面风格与操作习惯以 Windows 版 Xshell 为参考，见 [界面规范与功能索引](docs/XSHELL_UI.md)。优先打磨复制粘贴、快捷键、快速命令、撰写窗格、全屏和并排操作。首个桌面宿主为 Go + Wails，前端为 Vue 3 + TypeScript + Pinia + xterm.js + CodeMirror 6。

**MITshell 0.0.2（P7）支持交互式 SSH。** 从「文件 → SSH 会话管理器」打开会话列表。双击文件夹进入分组，双击会话登录。点「新建」填写名称、主机、端口和用户名。「确定」保存属性，「连接」仅使用当前填写的内容。登录时输入密码，首次连接核对指纹，密码不会保存。远端标签里的按键和命令会发送到真实主机。启动时默认显示会话列表，可在左下角取消勾选。关闭最后一个会话后显示空工作区。

## 版本信息

从「帮助 → 关于 MITshell」查看应用、前端、后端与桌面组件的版本。「复制版本信息」只复制版本清单。0.0.1 是重新编号后的版本，已包含开发版 0.6.4 的功能。升级前请关闭旧窗口。

## 终端字体与行间距

在「工具 → 设置 → 终端」选择字体、字号和行间距。默认使用本机 Consolas，16 像素，行高 1.04 倍。字号范围 8～48 像素，行间距 1～3 倍。支持即时预览，取消后恢复原值。「会话属性 → 外观 → 字体与配色」可单独保存会话偏好。「查看 → 当前终端显示」只更改当前标签。

## 界面风格

从「帮助」右侧的「风格」切换默认、浅色或深色。「编辑风格」可选色或填写十六进制色值，预览后点「应用」。选择「导入风格」可直接打开 [海松示例](docs/海松.json)。目前保留一份自定义风格，替换前可用「复制 JSON」另存为 UTF-8 文件。默认风格为纯白。未指定终端配色时，默认与浅色使用纯白终端，深色使用夜间终端，自定义按基础风格选用。已单独选择的终端配色优先。

## 本地 MCP 服务

[AI 工具](docs/AI_TOOLS.md) 是独立的 Go 可执行程序。桌面模式提供 16 个工具，支持分页读取全部会话、管理配置、查看活动连接及在获授权的服务器执行命令。运行 `.\scripts\configure-mcp.ps1` 配置当前项目，默认不授予远程权限。运行 `.\check.cmd MCP` 可离线测试并生成 `build\mitshell-mcp.exe`。项目中的 Codex 配置及测试账号仅保存在本机，不包含在源码包中。

## 安装与更新

Windows x64 需要 WebView2 运行时。关闭旧版后双击 `build\MITshell-0.0.2-x64.msi`，为当前用户安装，开始菜单打开 MITshell。也可直接运行 `build\MITshell.exe`。两者共享 `%APPDATA%\MITshell`。安装包包含桌面程序与独立 MCP 服务，卸载保留偏好、主机信任记录和日志。此构建未签名。首次用新版保存设置时保留 v1 原件 `settings.json.v1.bak`，请勿同时运行旧版编辑设置。

## 会话日志

连接后打开「文件 → 会话日志」，选择可读文本或原始字节，再点「开始记录」。默认关闭，重连后需重新开启。「保存选项」只保存参数。点状态栏「正在记录」可停止。默认每卷 10 MiB，不自动清理。「打开目录」定位日志。日志可能含敏感回显，传给他人前请脱敏。突然退出时保留已写出的 .partial 文件。详见[设置说明](docs/SETTINGS.md)。

## 立即试用

打开 `build\MITshell.exe`。「新建 SSH 会话」打开空白属性。标签栏「＋」打开会话管理器，可选择已有配置。连接成功后按会话名称创建标签。地址下拉或“文件 → 已打开的会话”切换目标。Ctrl+Shift+D 切换拆分，工具栏或“窗口”菜单可选方向。每格有自己的标签、＋按钮与下拉列表。“查看 → 撰写窗格”展开编辑器，Enter 换行，Ctrl+Enter 或左侧发送按钮发送，右上角显示目标。“查看”还可隐藏会话提示栏、快速命令栏等区域。状态栏显示尺寸与光标行列，点击会话数也能切换目标。F11 进入纯终端全屏，Esc 或 F11 退出。工具栏“设置”或 Ctrl+, 调整字号与配色，保存后重启保留。

### P5 字符集与可读性

「文件 → SSH 会话管理器」选择 UTF-8、GBK、GB18030、Big5 或 Shift_JIS，展开「终端显示与关键词高亮」保存会话样式。编码在新连接生效。当前标签可通过「查看 → 当前终端显示」单独调整。Ctrl+Shift+F 查找终端文本，Enter / Shift+Enter 前后定位，Esc 关闭。

### P3 快速命令与撰写

- “工具 → 快速命令管理器”编辑分组、按钮、颜色、快捷键及动作。底栏可搜索所有组。新按钮默认只填入撰写窗格，发送类按钮可右键选目标。
- “查看 → 撰写窗格”支持选区发送。“发送到…”可勾选一个、多个或本窗口全部会话。多目标或多行需再次确认，目标仅本次生效。历史可搜索、填入、重发或暂停记录。
- “设置 → 终端”可切换共享草稿和成功后清空。草稿、撤销栈和历史随窗口关闭释放。快速命令会明文写入本机设置及备份，请勿填入凭据。详见[交互说明](docs/INTERACTION.md)。

## 开发

以下示例假定项目目录为 `D:\code\MITshell`。Windows 使用 WebView2。基线在 Node.js 24、npm 11、Go 1.27 环境构建，Go 模块最低版本见 go.mod。脚本直接用 Go 构建桌面入口，不需要全局 Wails CLI。

应用图标统一取自根目录 `logo.svg`。`check.cmd Build` 首次生成图标或标识变化时用本机 Chrome 离线渲染，复用 `build/logo.ico` 缓存。桌面编译使用 Windows SDK 的 `rc.exe` 和 .NET Framework 的 `cvtres.exe` 嵌入多尺寸图标。未找到 SDK 时自动使用独立的 scripts/iconhelper Go 模块。打包需要 WiX 3.14.1，构建后运行 `powershell.exe -NoProfile -File scripts\package.ps1 -WixBin 'WiX 工具目录'`。应用版本取自 frontend/package.json 的 version。使用 npm version --no-git-tag-version 在 frontend 目录更新三段式版本及锁文件后重新构建。0.0.1 启用新的升级标识并单独识别 0.5.0 至 0.6.4 的开发版安装包。后续发行保持新的 UpgradeCode 不变并递增版本号。

```powershell
Set-Location -LiteralPath 'D:\code\MITshell'
.\check.cmd Build
.\build\MITshell.exe
```

日常轻量检查运行 `.\check.cmd`。未加载桌面服务的网页只显示启动提示。模拟传输和内存设置仅供测试使用。更换镜像或机器时保留 go.sum 与 package-lock.json。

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
- main.go 为 Windows 桌面入口。internal/session 持有独立于 Wails 的 Go 输入接口与 SSH 会话管理。
- contracts 保存跨语言共享样例。frontend/tests 与 Go 的测试文件验证两边的行为。
- scripts/check.ps1 是检查与构建的执行入口。build、前端依赖与编译产物由本机生成，不纳入版本管理。
