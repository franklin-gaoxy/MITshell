[CmdletBinding()]
param([ValidateSet('Quick','UI','Go','Build','MCP')][string]$Mode='Quick')
$ErrorActionPreference = 'Stop'
Push-Location -LiteralPath (Split-Path -Parent $PSScriptRoot)
function Invoke-MITshellStep {
  param([string]$Program, [string[]]$Arguments)
  & $Program @Arguments
  if ($LASTEXITCODE -ne 0) { throw "$Program failed ($LASTEXITCODE)" }
}
try {
  if ($Mode -ne 'UI') {
    Invoke-MITshellStep go.exe @('test','./...')
  }
  if ($Mode -in @('Build','MCP')) {
    Invoke-MITshellStep go.exe @('build','-o','build/mitshell-mcp.exe','./cmd/mitshell-mcp')
  }
  if ($Mode -notin @('Go','MCP')) {
    if (-not (Test-Path 'frontend/node_modules/.bin/vitest.cmd')) {
      Invoke-MITshellStep npm.cmd @('--prefix','frontend','ci','--no-audit','--no-fund')
    }
    Invoke-MITshellStep npm.cmd @('--prefix','frontend','test')
    if ($Mode -eq 'Build') {
      Invoke-MITshellStep npm.cmd @('--prefix','frontend','run','build')
      Invoke-MITshellStep go.exe @('build','-tags','desktop,production','-ldflags','-H windowsgui','-o','build/MITshell.exe','.')
    } else {
      Invoke-MITshellStep npm.cmd @('--prefix','frontend','run','check')
    }
  }
  Write-Host "MITshell $Mode OK"
} finally { Pop-Location }
