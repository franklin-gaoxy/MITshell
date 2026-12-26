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
      $appVersion = (Get-Content -LiteralPath 'frontend/package.json' -Raw -Encoding UTF8 | ConvertFrom-Json).version
      if ($appVersion -notmatch '^\d+\.\d+\.\d+$') { throw 'Use a three-part application version.' }
      # Embed Wails and Win32 icon groups only in the GUI.
      Invoke-MITshellStep node.exe @('scripts/icon.mjs')
      $rc = Get-ChildItem "${env:ProgramFiles(x86)}\Windows Kits\10\bin\*\x64\rc.exe" -ErrorAction SilentlyContinue |
        Sort-Object FullName | Select-Object -Last 1
      $machine = @{amd64='x64'; '386'='x86'; arm64='arm64'}[(go.exe env GOARCH)]
      if (-not $machine) { throw 'Unsupported Windows architecture.' }
      $resource = 'mitshell_icon_' + [guid]::NewGuid().ToString('N') + '.syso'
      try {
        if (-not $rc) {
          $icon = Join-Path $PWD 'build/logo.ico'
          $out = Join-Path $PWD $resource
          Invoke-MITshellStep go.exe @('-C','scripts/iconhelper','run','.', $icon, $out, (go.exe env GOARCH), $appVersion)
        } else {
          @("#define APP_VERSION $($appVersion.Replace('.',',')),0", "#define APP_VERSION_TEXT ""$appVersion""") |
            Set-Content -LiteralPath build/appversion.h -Encoding Ascii
          Invoke-MITshellStep $rc.FullName @('/nologo','/i','build','/fo','build/logo.res','scripts/icon.rc')
          Invoke-MITshellStep "$env:windir\Microsoft.NET\Framework64\v4.0.30319\cvtres.exe" @('/nologo',"/machine:$machine","/out:$resource",'build/logo.res')
          # cvtres marks the compiler version as an absolute symbol. Go accepts
          # @feat.00 but expects compiler metadata like @comp.id in IMAGE_SYM_DEBUG.
          $object = [IO.File]::ReadAllBytes((Resolve-Path -LiteralPath $resource).Path)
          $symbols = [BitConverter]::ToUInt32($object, 8)
          if ([Text.Encoding]::ASCII.GetString($object, $symbols, 8) -eq '@comp.id' -and
              [BitConverter]::ToInt16($object, $symbols + 12) -eq -1) {
            $object[$symbols + 12] = 0xfe
            [IO.File]::WriteAllBytes((Resolve-Path -LiteralPath $resource).Path, $object)
          }
        }
        Invoke-MITshellStep go.exe @('build','-tags','desktop,production','-ldflags','-H windowsgui','-o','build/MITshell.exe','.')
        if ((Get-Item -LiteralPath 'build/MITshell.exe').VersionInfo.ProductVersion -ne $appVersion) {
          throw 'The EXE product version does not match frontend/package.json.'
        }
      } finally {
        if (Test-Path -LiteralPath $resource) { Remove-Item -LiteralPath $resource }
      }
    } else {
      Invoke-MITshellStep npm.cmd @('--prefix','frontend','run','check')
    }
  }
  Write-Host "MITshell $Mode OK"
} finally { Pop-Location }
