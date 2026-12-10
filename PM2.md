# Avoidance Studio PM2 배포

Windows에서 `pm2 start "npm run dev"`는 전체 문자열을 스크립트 경로로 오해할 수 있습니다. 이 프로젝트는 Vite CLI를 직접 실행하는 `ecosystem.config.cjs`를 사용합니다.

## 개발 서버

```powershell
pm2 delete avoidance-studio-dev
pm2 start ecosystem.config.cjs --only avoidance-studio-dev
```

## 프로덕션 미리보기

```powershell
npm run build
pm2 delete avoidance-studio-prod
pm2 start ecosystem.config.cjs --only avoidance-studio-prod
```

배포 스크립트도 위 ecosystem 설정을 사용합니다:

```powershell
npm run deploy:dev
npm run deploy:prod
```

## Cloudflare Tunnel

Tunnel 토큰을 환경 변수로 설정한 다음, Cloudflare 대시보드의 Public Hostname이 해당 로컬 포트(개발 `5173`, 프로덕션 `4173`)를 가리키는지 확인하고 실행합니다.

```powershell
$env:CLOUDFLARE_TUNNEL_TOKEN = "토큰"
cloudflared tunnel run --token $env:CLOUDFLARE_TUNNEL_TOKEN
```

토큰 기반 Tunnel에는 credentials JSON 파일이 필요하지 않습니다. `.env`의 토큰은 저장소나 문서에 복사하지 마세요.

## PM2 관리

```powershell
pm2 list
pm2 logs avoidance-studio-dev
pm2 restart avoidance-studio-dev
pm2 stop avoidance-studio-dev
pm2 delete avoidance-studio-dev
```
