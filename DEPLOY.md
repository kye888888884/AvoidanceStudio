# Cloudflare Tunnel Deployment Guide for AvoidanceStudio

## 사전 요구사항

1. **Cloudflare Tunnel이 이미 생성되어 있음** (토큰 발급됨)
2. **DNS 레코드가 Cloudflare로 관리됨** (dengol.win)
3. **cloudflared CLI 설치됨** (https://github.com/cloudflare/cloudflared/releases)

## 1단계: cloudflared 설치

```bash
# Windows (PowerShell)
# 직접 다운로드하여 설치하거나 Chocolatey 사용:
choco install cloudflare-warp

# macOS
brew install cloudflare/cloudflare/cloudflared

# Linux
wget https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-linux-amd64
chmod +x cloudflared-linux-amd64
sudo mv cloudflared-linux-amd64 /usr/local/bin/cloudflared
```

## 2단계: Tunnel 토큰으로 연결

이미 발급된 Tunnel 토큰을 환경 변수로 설정한 뒤 실행합니다. 토큰 기반 Tunnel에는 credentials JSON 파일이 필요하지 않습니다. Cloudflare 대시보드에서 해당 Tunnel의 Public Hostname이 로컬 서비스 포트로 연결되어 있어야 합니다.

## 3단계: 개발 서버 + Tunnel 함께 실행

### Windows (PowerShell)

```powershell
# 터미널 1: Vite 개발 서버 시작
npm run dev

# 터미널 2: Cloudflare Tunnel 시작
$env:CLOUDFLARE_TUNNEL_TOKEN = "토큰"
cloudflared tunnel run --token $env:CLOUDFLARE_TUNNEL_TOKEN
```

### macOS / Linux

```bash
# 터미널 1
npm run dev

# 터미널 2 (토큰을 환경 변수로 설정)
export CLOUDFLARE_TUNNEL_TOKEN="<token>"
cloudflared tunnel run --token "$CLOUDFLARE_TUNNEL_TOKEN"
```

## 4단계: DNS 레코드 확인

Cloudflare 대시보드에서:
1. **Websites** → `dengol.win` 선택
2. **DNS** 섹션에서 `avoidance` CNAME 레코드 확인
   - 형식: `avoidance CNAME avoidance-studio.cfargotunnel.com`

> CNAME이 없으면 Tunnel 실행 시 자동으로 생성될 수 있습니다.

## 5단계: 테스트

```bash
# 로컬 테스트
curl http://localhost:5173

# 도메인 테스트
curl https://avoidance.dengol.win
```

또는 브라우저에서 `https://avoidance.dengol.win` 접속

## 6단계: 프로덕션 배포 (선택사항)

프로덕션 빌드를 사용하려면:

```powershell
# 프로덕션 빌드
npm run build

# Vite 프로덕션 미리보기 서버 (포트 4173)
npm run preview

# Cloudflare 대시보드의 Public Hostname origin을 http://localhost:4173으로 설정
# 터널 토큰이 환경 변수에 설정된 터미널에서:
cloudflared tunnel run --token $env:CLOUDFLARE_TUNNEL_TOKEN
```

## 트러블슈팅

### 1. CNAME 레코드 충돌
```
Error: CNAME record already exists
```
→ Cloudflare 대시보드 DNS에서 기존 `avoidance` 레코드 삭제 후 재시도

### 2. Port 5173이 이미 사용 중
```
EADDRINUSE: address already in use :::5173
```
→ 다른 포트를 쓰면 Cloudflare 대시보드의 Public Hostname origin 포트도 동일하게 변경합니다.

### 3. HTTPS 불가
Cloudflare Tunnel은 자동으로 HTTPS를 제공합니다. 로컬은 HTTP이지만 Tunnel 엔드포인트는 항상 HTTPS입니다.

PM2를 사용할 경우 [PM2.md](./PM2.md)의 Windows 명령을 사용하세요.

## References

- [Cloudflare Tunnel Docs](https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/install-and-setup/tunnel-guide/)
- [cloudflared CLI](https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/install-and-setup/tunnel-guide/local/)
