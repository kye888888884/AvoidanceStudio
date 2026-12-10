# Avoidance Studio

백엔드 없이 브라우저에서 실행하는 50fps 탄막 프리뷰 및 타임라인 프로토타입입니다.

```sh
npm install
npm run dev
npm test
npm run build
```

개발 서버 주소를 브라우저에서 엽니다. 기본 데모는 음원 없이 25초간 실행됩니다. MP3, OGG, WAV를 업로드하면 로컬에서 디코딩해 파형을 표시하며 서버에 업로드하지 않습니다. 오디오가 타임라인보다 짧으면 나머지는 무음으로 재생됩니다. 오디오 파일은 `timeline.json`에 포함되지 않으므로 다시 열 때 별도로 선택해야 합니다.

## Cloudflare Tunnel 배포 (avoidance.dengol.win)

### 사전 요구사항

1. **cloudflared CLI 설치**: https://github.com/cloudflare/cloudflared/releases
2. **PM2 설치** (선택사항):
   ```bash
   npm install -g pm2
   ```

### 빠른 시작

```bash
# 개발 모드 (Vite 개발 서버 on port 5173)
npm run deploy:dev

# 프로덕션 모드 (빌드 + 미리보기 on port 4173)
npm run deploy:prod
```

스크립트가 자동으로:
1. 로컬 개발/프로덕션 서버 시작 (PM2 사용)
2. Cloudflare Tunnel 연결
3. `https://avoidance.dengol.win`에서 접근 가능하게 설정

### PM2 명령어

```bash
# 프로세스 확인
pm2 list

# 로그 보기
pm2 logs avoidance-studio-dev

# 프로세스 재시작
pm2 restart avoidance-studio-dev

# 프로세스 중지
pm2 stop avoidance-studio-dev
```

### 테스트

```bash
# 로컬
curl http://localhost:5173

# 도메인
curl https://avoidance.dengol.win
```

또는 브라우저에서 `https://avoidance.dengol.win` 접속

### 상세 가이드

[PM2.md](./PM2.md) 참조

## 스프라이트 에디터

`/sprite-bundle`에서 이미지를 드래그 앤 드롭하거나 파일을 선택해 추가하고, 순서를 바꾼 뒤 PNG로 저장할 수 있습니다. 이미지는 원본 크기 그대로 위쪽에 맞춰 가로로 연결하며 높이가 다른 부분은 투명합니다. 합성 결과는 최대 너비와 높이 각각 16,384px, 전체 6,400만 픽셀까지 지원합니다. 이미지 처리는 브라우저에서만 이루어집니다.

## 조작

- **←/→ 또는 A/D** 이동, **Z/↑/W** 2단 점프, **Space** 재생/일시정지, **R** 현재 재생 마커에서 리트라이.
- 파형을 클릭하면 해당 위치로 이동하고, 마커 핀을 클릭하면 선택과 동시에 마커 시작으로 이동합니다. 일시정지 상태는 유지됩니다.
- 유효한 초기 상태와 이벤트 JSON은 즉시 적용됩니다. 편집 중 유효하지 않은 JSON은 오류를 표시하고 마지막 유효 상태를 유지합니다.
- 마커 진입 및 리트라이는 탄막과 플레이어를 초기화하고 마커의 초기 상태를 적용합니다. 마커 사이를 탐색할 때는 해당 마커부터 입력 없이 시뮬레이션하므로 이전 플레이 입력은 재현되지 않습니다.
- 내보내기/불러오기는 버전 1 `timeline.json`을 사용합니다. 첫 마커는 0초여야 하고 마커는 서로 다른 50fps 프레임에 시간순으로 배치해야 합니다.

## 이벤트 파라미터

시간은 초, 속도는 픽셀/틱, 각도는 도 단위입니다. 이벤트 시간은 마커 기준 상대 시간이며 20ms 프레임에 반올림됩니다. `x`, `y`를 생략하면 보스 위치를 사용합니다. 공통 `interval`, `repeat`, `rotation`은 반복 간격, 반복 횟수, 반복당 각도 변화입니다.

| 타입 | 주요 `params` |
| --- | --- |
| `ring` | `count`, `speed`, `angle`, `interval`, `repeat`, `rotation` |
| `polygon` | `points`, `step`, `count`, `speed`, `angle`, `interval`, `repeat`, `rotation`. 5각형의 기본 `step`은 2(오망성), 그 외에는 1 |
| `spiral` | `count`(발사 횟수), `interval`, `speed`, `angle`, `angleStep` |
| `aimed` | `count`(발사당 탄 수), `spread`(탄 사이 각도), `speed`, `interval`, `repeat`; `angle` 생략 시 플레이어 조준 |
| `laser` | `angle`, `width`, `duration`(발사 유지 시간), `interval`, `repeat`, `rotation`. 0.4초 예고 후 발사 |
| `camera` | `zoom`, `angle`, `duration`, `shake` |
| `flash` | `color`(`#RRGGBB`), `duration`, `intensity`, `glitch` |

카메라 초기 상태와 탄막 이벤트 스키마는 `src/types/timeline.ts`를 참조하세요. 오디오 및 프로젝트는 브라우저 세션에만 유지되므로 작업을 보관하려면 JSON을 내보내세요.
