[CmdletBinding()]
param([ValidateSet('Quick','UI','Go','Build','MCP')][string]$Mode='Quick')
$ErrorActionPreference = 'Stop'
Push-Location -LiteralPath (Split-Path -Parent $PSScriptRoot)
function Invoke-MITshellStep {
  param([string]$Program, [string[]]$Arguments)
  & $Program @Arguments
  if ($LASTEXITCODE -ne 0) { throw "$Program failed ($LASTEXITCODE)" }
}
# Build one package with a temporary Windows resource and remove it afterwards.
function Build-MITshellBinary {
  param([string]$Name, [string]$Package, [string]$Version, [string]$Description, [string[]]$Options)
  if ($Version -notmatch '^\d+\.\d+\.\d+$') { throw 'Use a three-part application version.' }
  $rc = Get-ChildItem "${env:ProgramFiles(x86)}\Windows Kits\10\bin\*\x64\rc.exe" -ErrorAction SilentlyContinue |
    Sort-Object FullName | Select-Object -Last 1
  $machine = @{amd64='x64'; '386'='x86'; arm64='arm64'}[(go.exe env GOARCH)]
  if (-not $machine) { throw 'Unsupported Windows architecture.' }
  $resource = "build/$Name.syso"
  $out = Join-Path $PWD $resource
  if (-not $rc) {
    $icon = Join-Path $PWD 'build/logo.ico'
    Invoke-MITshellStep go.exe @('-C','scripts/iconhelper','run','.', $icon, $out, (go.exe env GOARCH), $Version, $Description)
  } else {
    @("#define APP_VERSION $($Version.Replace('.',',')),0", "#define APP_VERSION_TEXT ""$Version""", "#define APP_DESCRIPTION ""$Description""") |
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
  # go packs .syso from its real path, so an overlay cannot add it; place it in the package temporarily.
  $target = [IO.Path]::GetFullPath((Join-Path $PWD "$Package/mitshell_icon.syso"))
  Copy-Item -LiteralPath $out -Destination $target -Force
  $file = "build/$Name.exe"
  try {
    Invoke-MITshellStep go.exe (@('build') + $Options + @('-o', $file, $Package))
  } finally {
    if (Test-Path -LiteralPath $target) { Remove-Item -LiteralPath $target -Force }
  }
  $info = (Get-Item -LiteralPath $file).VersionInfo
  if ($info.ProductVersion -ne $Version -or $info.FileDescription -ne $Description) {
    throw "Missing or invalid Windows resources in $file"
  }
}
try {
  if ($Mode -ne 'UI') {
    Invoke-MITshellStep go.exe @('test','./internal/...','./mcp/...')
  }
  if ($Mode -in @('Build','MCP')) {
    [void][IO.Directory]::CreateDirectory((Join-Path $PWD 'build'))
    Invoke-MITshellStep node.exe @('scripts/icon.mjs')
    $versionLine = Select-String -LiteralPath mcp/server/server.go -Pattern '^const Version = "([0-9.]+)"$'
    $mcpVersion = $versionLine.Matches[0].Groups[1].Value
    Build-MITshellBinary 'mitshell-mcp' './mcp' $mcpVersion 'MITshell MCP Server' @()
    Compress-Archive -LiteralPath mcp/skills/mitshell-mcp -DestinationPath build/mitshell-mcp-skill.zip -Force
  }
  if ($Mode -notin @('Go','MCP')) {
    if (-not (Test-Path 'frontend/node_modules/.bin/vitest.cmd')) {
      Invoke-MITshellStep npm.cmd @('--prefix','frontend','ci','--no-audit','--no-fund')
    }
    Invoke-MITshellStep npm.cmd @('--prefix','frontend','test')
    if ($Mode -eq 'Build') {
      Invoke-MITshellStep npm.cmd @('--prefix','frontend','run','build')
      $appVersion = (Get-Content -LiteralPath 'frontend/package.json' -Raw -Encoding UTF8 | ConvertFrom-Json).version
      Build-MITshellBinary 'MITshell' '.' $appVersion 'MITshell SSH Terminal' @('-tags','desktop,production','-ldflags','-H windowsgui')
    } else {
      Invoke-MITshellStep npm.cmd @('--prefix','frontend','run','check')
    }
  }
  Write-Host "MITshell $Mode OK"
} finally { Pop-Location }
