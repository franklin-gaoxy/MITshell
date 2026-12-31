# MITshell

MITshell 是一款面向 Windows 的 AI SSH 工具。你可以在多标签和分屏终端中管理服务器，也可以通过本机 MCP 服务，让 AI 在授权范围内查看终端输出、执行命令和跟踪任务。

## 快速开始

在 Windows x64 上准备好 WebView2、Go、Node.js 和 npm，在项目根目录运行以下 PowerShell 命令。

```powershell
.\check.cmd Build
.\build\MITshell.exe
```

在会话管理器中新建 SSH 会话，填写主机和用户名，核对主机指纹后登录。桌面端支持密钥管理、SFTP 文件传输、快速命令和会话日志。

## 接入 AI

将支持 MCP 的客户端指向 `build\mitshell-mcp.exe`，传输方式选择 `stdio`，启动参数留空。权限在「工具 → 设置 → AI 与自动化」管理。建议先让 AI 列出已保存的会话。后台命令和终端共享默认未授权。

[MITshell MCP 技能](mcp/skills/mitshell-mcp/SKILL.md) · [配置 MCP 与管理授权](docs/AI_TOOLS.md) · [AI 接口调用示例](docs/MCP_API.md) · [目录说明](docs/DIRECTORY.md) · [开发指南](docs/DEVELOPMENT.md) · [项目进度](docs/STATUS.md)
