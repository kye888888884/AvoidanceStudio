param(
    [ValidateSet("dev", "prod")]
    [string]$Mode = "dev"
)

$scriptPath = Join-Path $PSScriptRoot "start-with-tunnel.ps1"
& $scriptPath -Mode $Mode
exit $LASTEXITCODE
