# Avoidance Studio - Cloudflare Tunnel + PM2 배포 (간단 버전)
# Windows PowerShell용
# 사용법: .\scripts\start-with-tunnel.ps1

param(
    [ValidateSet("dev", "prod")]
    [string]$Mode = "dev"
)

Write-Host "🚀 Avoidance Studio - Cloudflare Tunnel Deployment" -ForegroundColor Cyan
Write-Host "Mode: $Mode" -ForegroundColor Yellow

# .env 파일 로드
if (-Not (Test-Path ".env")) {
    Write-Host "❌ Error: .env file not found" -ForegroundColor Red
    exit 1
}

$env_content = Get-Content ".env"
$CLOUDFLARE_TUNNEL_TOKEN = ($env_content | Select-String "^CLOUDFLARE_TUNNEL_TOKEN=") -replace "CLOUDFLARE_TUNNEL_TOKEN=" | Select-Object -First 1

if (-Not $CLOUDFLARE_TUNNEL_TOKEN) {
    Write-Host "❌ Error: CLOUDFLARE_TUNNEL_TOKEN not found in .env" -ForegroundColor Red
    exit 1
}

Write-Host "✅ CLOUDFLARE_TUNNEL_TOKEN loaded" -ForegroundColor Green

# 배포 모드별 설정
if ($Mode -eq "prod") {
    Write-Host "📦 Building production bundle..." -ForegroundColor Cyan
    npm run build
    if ($LASTEXITCODE -ne 0) {
        Write-Host "❌ Build failed" -ForegroundColor Red
        exit 1
    }
    
    $LocalPort = 4173
    Write-Host "Starting production preview server on port $LocalPort..." -ForegroundColor Yellow
} else {
    $LocalPort = 5173
    Write-Host "Starting development server on port $LocalPort..." -ForegroundColor Yellow
}

# cloudflared 존재 여부 확인
$cloudflared_path = Get-Command cloudflared -ErrorAction SilentlyContinue
if (-Not $cloudflared_path) {
    Write-Host "❌ Error: cloudflared not found in PATH" -ForegroundColor Red
    Write-Host "   Install from: https://github.com/cloudflare/cloudflared/releases" -ForegroundColor Yellow
    exit 1
}

# PM2 존재 여부 확인
$pm2_path = Get-Command pm2 -ErrorAction SilentlyContinue
if (-Not $pm2_path) {
    Write-Host "⚠️  PM2 not installed. Installing globally..." -ForegroundColor Yellow
    npm install -g pm2
}

# PM2로 서버 시작
Write-Host "🔧 Starting server with PM2..." -ForegroundColor Cyan
$ProcessName = "avoidance-studio-$Mode"
pm2 delete $ProcessName 2>$null | Out-Null
pm2 start ecosystem.config.cjs --only $ProcessName
if ($LASTEXITCODE -ne 0) {
    Write-Host "❌ Failed to start the server with PM2" -ForegroundColor Red
    exit 1
}

Start-Sleep -Seconds 3

Write-Host ""
Write-Host "🌐 Starting Cloudflare Tunnel..." -ForegroundColor Cyan
Write-Host "   Local: http://localhost:$LocalPort" -ForegroundColor Gray
Write-Host "   Public: https://avoidance.dengol.win" -ForegroundColor Green
Write-Host ""
Write-Host "Press Ctrl+C to stop the tunnel (server continues running in PM2)" -ForegroundColor Gray
Write-Host ""

# Tunnel 실행 (토큰 직접 사용)
$env:CLOUDFLARE_TUNNEL_TOKEN = $CLOUDFLARE_TUNNEL_TOKEN
cloudflared tunnel run --token $env:CLOUDFLARE_TUNNEL_TOKEN
