# 🚀 Avoidance Studio 배포 (5분 가이드)

## 필수 설치

```powershell
# 1. cloudflared 설치 (Cloudflare Tunnel)
# Windows: https://github.com/cloudflare/cloudflared/releases 에서 다운로드 후 PATH에 추가
# 또는 Chocolatey:
choco install cloudflare-warp

# 2. PM2 설치 (프로세스 관리)
npm install -g pm2
```

## 배포 명령어

### 개발 모드 (Vite 개발 서버 on 5173)
```powershell
npm run deploy:dev
```

### 프로덕션 모드 (빌드 + 미리보기 on 4173)
```powershell
npm run deploy:prod
```

## 그럼 끝!

배포 스크립트가 자동으로:
- ✅ 로컬 서버 시작 (PM2)
- ✅ Cloudflare Tunnel 연결
- ✅ `https://avoidance.dengol.win` 활성화

## 접속

```
https://avoidance.dengol.win
```

## PM2 프로세스 관리

```bash
# 프로세스 확인
pm2 list

# 로그 보기
pm2 logs avoidance-studio-dev

# 프로세스 중지
pm2 stop avoidance-studio-dev

# 프로세스 재시작
pm2 restart avoidance-studio-dev

# 프로세스 삭제
pm2 delete avoidance-studio-dev
```

## 더 많은 명령어

[PM2.md](./PM2.md) 참조
