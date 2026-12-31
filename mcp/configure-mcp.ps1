param([string]$Executable)
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
if (!$Executable) { $Executable = Join-Path $root 'build\mitshell-mcp.exe' }
$binary = (Get-Item -LiteralPath $Executable).FullName
$config = Join-Path $root '.codex\config.toml'
if (Test-Path -LiteralPath $config) {
    throw 'Existing .codex/config.toml preserved. See docs/AI_TOOLS.md for manual configuration.'
}
if ($binary.Contains("'")) {
    throw 'Please configure paths containing quotes manually. See docs/AI_TOOLS.md.'
}

# 仅创建新配置，已有配置由用户保留。
function Write-NewLocalFile([string]$Path, [string]$Content) {
    [void][IO.Directory]::CreateDirectory((Split-Path -Parent $Path))
    $stream = [IO.File]::Open($Path, [IO.FileMode]::CreateNew, [IO.FileAccess]::Write)
    try {
        $data = [Text.Encoding]::UTF8.GetBytes($Content)
        $stream.Write($data, 0, $data.Length)
    } finally {
        $stream.Dispose()
    }
}

Write-NewLocalFile $config @"
[mcp_servers.mitshell]
command = '$binary'
startup_timeout_sec = 15
tool_timeout_sec = 120
"@
Write-Host 'Project MCP configuration created. No remote access granted by this script.'
