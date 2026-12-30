@echo off
setlocal EnableExtensions DisableDelayedExpansion
title Avoidance Studio - Local GameMaker
set "AS_PIN="
set "AS_TAG="
if defined AS_PIN goto download
set "ROOT=%~dp0"
set "APP=%ROOT%"
if not exist "%APP%localServer.cjs" set "APP=%ROOT%local-build\"
if exist "%APP%localServer.cjs" goto runtime
if not exist "%ROOT%scripts\build-local.mjs" goto download
echo Building the local application for the first time...
pushd "%ROOT%" || goto missing
call npm.cmd run build:local
if errorlevel 1 goto build_error
popd
:runtime
if not exist "%APP%dist\index.html" goto missing
set "NODE=%APP%runtime\node.exe"
if exist "%NODE%" goto run
set "NODE=%LOCALAPPDATA%\GMAssistant\runtime\node-v22.20.0-win-x64\node.exe"
if exist "%NODE%" goto run
set "NODE=node.exe"
"%NODE%" -e "process.exit(Number(process.versions.node.split('.')[0])>=22?0:1)" 2>nul
if not errorlevel 1 goto run
echo Node.js 22 or newer is required. Use the portable Windows package.
goto failed
:run
"%NODE%" "%APP%localServer.cjs" %*
if errorlevel 1 goto failed
exit /b 0
:build_error
popd
echo Build failed. In a source checkout, run npm ci and npm run build:local.
goto failed
:missing
echo Files are missing. Extract the entire Avoidance Studio folder before running.
:failed
if not defined AS_NO_PAUSE pause
exit /b 1

:download
set "AS_LAUNCHER=%~f0"
set "AS_CACHE=%LOCALAPPDATA%\AvoidanceStudio\releases\windows-x64"
set "AS_PS=%SystemRoot%\System32\WindowsPowerShell\v1.0\powershell.exe"
"%AS_PS%" -NoLogo -NoProfile -NonInteractive -Command "$source=[IO.File]::ReadAllText($env:AS_LAUNCHER); $code=$source.Substring($source.LastIndexOf('# POWERSHELL START')); & ([scriptblock]::Create($code))"
if errorlevel 1 goto failed
set "AS_BUILD="
set /p "AS_BUILD="<"%AS_CACHE%\current.txt"
if not defined AS_BUILD goto failed
set "AS_APP=%AS_CACHE%\%AS_BUILD%\AvoidanceStudio"
"%AS_APP%\runtime\node.exe" "%AS_APP%\localServer.cjs" %*
if errorlevel 1 goto failed
exit /b 0
# POWERSHELL START
$env:PSModulePath = [IO.Path]::Combine($PSHOME, 'Modules')
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
$repo = 'kye888888884/AvoidanceStudio'
$tag = $env:AS_TAG
$expected = $env:AS_PIN
$asset = 'AvoidanceStudio-local-win-x64.zip'
$cache = $env:AS_CACHE
$here = Split-Path -LiteralPath $env:AS_LAUNCHER
$null = [IO.Directory]::CreateDirectory($cache)
$pointer = Join-Path $cache 'current.txt'
$stage = Join-Path $cache ([Guid]::NewGuid().ToString('N'))
function Test-StudioApp($root) {
  foreach ($item in @('localServer.cjs','dist\index.html','runtime\node.exe')) {
    if (-not [IO.File]::Exists((Join-Path $root $item))) { return $false }
  }
  return $true
}
function Test-Package($file) {
  if (-not [IO.File]::Exists($file)) { return $false }
  $sha = [Security.Cryptography.SHA256]::Create()
  $stream = [IO.File]::OpenRead($file)
  try { return [BitConverter]::ToString($sha.ComputeHash($stream)).Replace('-','') -eq $expected }
  finally { $stream.Dispose(); $sha.Dispose() }
}
try {
  $previous = ''
  if ([IO.File]::Exists($pointer)) { $previous = [IO.File]::ReadAllText($pointer).Trim() }
  Write-Host 'Checking Avoidance Studio releases...'
  $latest = $null
  try {
    $latest = Invoke-RestMethod -UseBasicParsing -Uri "https://api.github.com/repos/$repo/releases/latest" -TimeoutSec 8 -Headers @{'User-Agent'='AvoidanceStudio'}
  } catch { Write-Host 'GitHub metadata unavailable.' }
  if ($latest) {
    $zipInfo = $latest.assets | Where-Object { $_.name -ceq $asset } | Select-Object -First 1
    if ($zipInfo -and $latest.tag_name -match '^v[0-9]+\.[0-9]+\.[0-9]+$' -and $zipInfo.digest -match '^sha256:[0-9a-f]{64}$') {
      $tag = $latest.tag_name
      $expected = $zipInfo.digest.Substring(7).ToLowerInvariant()
    }
  } elseif ($previous -match '^[a-f0-9]{64}$' -and (Test-StudioApp (Join-Path $cache "$previous\AvoidanceStudio"))) {
    Write-Host 'Using the previously installed build.'
    exit 0
  }
  if ($expected -notmatch '^[a-f0-9]{64}$' -or $tag -notmatch '^v[0-9]+\.[0-9]+\.[0-9]+$') {
    throw 'No verified release found. Download the latest launcher from GitHub.'
  }
  $target = Join-Path $cache $expected
  if (-not (Test-StudioApp (Join-Path $target 'AvoidanceStudio'))) {
    $null = [IO.Directory]::CreateDirectory($stage)
    $zip = Join-Path $stage $asset
    $url = "https://github.com/$repo/releases/download/$tag/$asset"
    $nearby = Join-Path $here $asset
    if (Test-Package $nearby) {
      [IO.File]::Copy($nearby,$zip)
    } else {
      Write-Host "Downloading $tag ..."
      $client = [Net.WebClient]::new()
      $client.Headers['User-Agent'] = 'AvoidanceStudio'
      try { $client.DownloadFile($url,$zip) } finally { $client.Dispose() }
    }
    if (-not (Test-Package $zip)) { throw 'ZIP integrity check failed.' }
    Write-Host 'Verifying and installing...'
    Add-Type -AssemblyName System.IO.Compression.FileSystem
    [IO.Compression.ZipFile]::ExtractToDirectory($zip,$stage)
    $app = Join-Path $stage 'AvoidanceStudio'
    if (-not (Test-StudioApp $app)) { throw 'Missing application files.' }
    if (-not [IO.Directory]::Exists($target)) { $null = [IO.Directory]::CreateDirectory($target) }
    if (-not [IO.Directory]::Exists((Join-Path $target 'AvoidanceStudio'))) {
      [IO.Directory]::Move($app,(Join-Path $target 'AvoidanceStudio'))
    }
  }
  if (-not (Test-StudioApp (Join-Path $target 'AvoidanceStudio'))) { throw 'Incomplete installation.' }
  [IO.File]::WriteAllText($pointer,$expected,[Text.Encoding]::ASCII)
  Write-Host "Avoidance Studio $tag"
} catch {
  Write-Host $_.Exception.Message
  if ($previous -match '^[a-f0-9]{64}$' -and (Test-StudioApp (Join-Path $cache "$previous\AvoidanceStudio"))) {
    Write-Host 'Using the previous installation.'
  } else { exit 1 }
} finally {
  if ([IO.Directory]::Exists($stage) -and [IO.Path]::GetDirectoryName([IO.Path]::GetFullPath($stage)) -eq [IO.Path]::GetFullPath($cache) -and [IO.Path]::GetFileName($stage) -match '^[a-f0-9]{32}$') {
    Remove-Item -LiteralPath $stage -Recurse -Force
  }
}
