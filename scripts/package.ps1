[CmdletBinding()]
param(
  [string]$WixBin = "$env:WIX\bin",
  [version]$Version,
  [switch]$Smoke
)
$ErrorActionPreference = 'Stop'
Push-Location -LiteralPath (Split-Path -Parent $PSScriptRoot)
try {
  $appVersion = (Get-Content -LiteralPath 'frontend/package.json' -Raw -Encoding UTF8 | ConvertFrom-Json).version
  if (!$Version) { $Version = [version]$appVersion }
  if (!$Smoke -and ($Version.ToString() -ne $appVersion -or (Get-Item 'build/MITshell.exe').VersionInfo.ProductVersion -ne $appVersion)) {
    throw 'Build the matching application version before packaging.'
  }
  if ($Version.Build -lt 0 -or $Version.Revision -ge 0) { throw "Use a three-part MSI version." }
  if (!(Test-Path build/MITshell.exe) -or !(Test-Path build/mitshell-mcp.exe) -or !(Test-Path build/logo.ico)) { throw "Run check.cmd Build first." }
  $name = if ($Smoke) { "MITshell-Smoke-$Version" } else { "MITshell-$Version-x64" }
  $obj = "build\$name.wixobj"
  $flags = @("-dVersion=$Version")
  if ($Smoke) { $flags += '-dSmoke=1' }
  & (Join-Path $WixBin candle.exe) -nologo -arch x64 @flags -out $obj scripts\MITshell.wxs
  if ($LASTEXITCODE) { throw 'WiX compilation failed' }
  & (Join-Path $WixBin light.exe) -nologo -ext WixUIExtension -cultures:zh-CN -out "build\$name.msi" $obj
  if ($LASTEXITCODE) { throw 'MSI linking failed' }
  Get-FileHash -Algorithm SHA256 -LiteralPath "build\$name.msi"
} finally { Pop-Location }
