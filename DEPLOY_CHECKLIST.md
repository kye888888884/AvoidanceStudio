# Cloudflare Tunnel 배포 체크리스트

## ✅ 완료된 항목

- [x] PowerShell 배포 스크립트 생성 (`scripts/start-with-tunnel.ps1`)
- [x] 환경 변수 설정 완료 (`.env`)
  - `DOMAIN_NAME=dengol.win`
  - `CLOUDFLARE_TUNNEL_SUBDOMAIN=avoidance`
  - `CLOUDFLARE_TUNNEL_TOKEN` ✓
  - `CLOUDFLARE_TUNNEL_NAME=avoidance-studio`
  - `CLOUDFLARE_TUNNEL_PORT=5173`
- [x] npm 배포 스크립트 추가 (`npm run deploy:dev`, `npm run deploy:prod`)
- [x] `.gitignore` 업데이트 (`.cloudflared/` 무시)
- [x] README.md 배포 가이드 추가
- [x] DEPLOY.md 상세 가이드 작성

## ⚠️ 필수 완료 단계

### 1단계: cloudflared CLI 설치

사용자가 직접 설치해야 합니다:

```powershell
# Windows: Chocolatey를 사용하거나 직접 다운로드
choco install cloudflare-warp

# 또는
# https://github.com/cloudflare/cloudflared/releases 에서 직접 다운로드
# 환경변수 PATH에 추가
```

### 2단계: Tunnel 토큰 인증

토큰 기반 연결이므로 credentials JSON은 필요하지 않습니다. 스크립트가 `.env`의 `CLOUDFLARE_TUNNEL_TOKEN`을 읽어 `cloudflared tunnel run --token`으로 실행합니다. Cloudflare 대시보드에서 Public Hostname이 `avoidance.dengol.win`을 올바른 로컬 포트로 연결하는지 확인하세요.

### 3단계: 배포 실행

```powershell
# 개발 모드 (Vite 개발 서버 on port 5173)
npm run deploy:dev

# 또는 프로덕션 모드 (빌드 + 미리보기)
npm run deploy:prod
```

스크립트가 자동으로:
- 로컬 개발/프로덕션 서버 시작
- Cloudflare Tunnel 연결
- `https://avoidance.dengol.win` 활성화

### 4단계: DNS 레코드 확인 (자동일 수 있음)

Cloudflare 대시보드 → DNS에서 확인:
```
avoidance  CNAME  avoidance-studio.cfargotunnel.com
```

Tunnel의 Public Hostname/DNS 설정은 Cloudflare 대시보드에서 확인하세요.

## 🔍 검증

배포 후 테스트:

```bash
# 로컬
curl http://localhost:5173

# 도메인
curl https://avoidance.dengol.win

# 또는 브라우저: https://avoidance.dengol.win
```

## 📝 현재 환경 정보

- 프로젝트: `AvoidanceStudio`
- 도메인: `dengol.win`
- 서브도메인: `avoidance` → `avoidance.dengol.win`
- 기본 포트 (개발): `5173`
- 프로덕션 포트: `4173` (Vite preview)
- Tunnel 이름: `avoidance-studio`
- 토큰: ✓ `.env`에 저장됨

## 🚀 빠른 시작

```powershell
# 1. cloudflared 설치 (관리자 PowerShell)
choco install cloudflare-warp

# 2. 배포 실행
npm run deploy:dev
```

그 다음 `https://avoidance.dengol.win` 접속

## 📚 참고 링크

- Cloudflare Tunnel 가이드: https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/install-and-setup/tunnel-guide/
- cloudflared 릴리스: https://github.com/cloudflare/cloudflared/releases
- Cloudflare Zero Trust 대시보드: https://dash.cloudflare.com
