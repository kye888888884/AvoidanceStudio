# Avoidance Studio 로컬 실행

1. Windows x64에서 [단일 런처](https://github.com/kye888888884/AvoidanceStudio/releases/latest/download/AvoidanceStudio_Launcher.bat)를 다운로드합니다. 첫 실행 시 최신 ZIP의 SHA-256을 확인하고 `%LOCALAPPDATA%\AvoidanceStudio\releases`에 설치합니다. 오프라인에서는 [휴대용 ZIP](https://github.com/kye888888884/AvoidanceStudio/releases/latest/download/AvoidanceStudio-local-win-x64.zip) 전체를 풀어 실행할 수 있습니다.
2. `AvoidanceStudio_Launcher.bat`를 실행합니다. .yyp 파일이나 .yyp가 하나인 폴더를 배치 파일에 끌어 놓아도 됩니다.
3. 기본 브라우저에서 `http://127.0.0.1:5177/`이 열립니다. 이미 사용 중인 포트라면 런처에 표시된 주소를 사용하세요.
4. 탐색기에서 **.yyp 파일 하나를 시작 화면에 끌어다 놓습니다.** 브라우저가 전체 경로를 숨기면 열린 탐색기 창, 최근 프로젝트, 기본 프로젝트 폴더에서 이름과 파일 정보를 대조합니다. 사본이 여러 개면 작업할 경로를 고르세요. 찾을 수 없다면 **.yyp 파일 선택**을 누르거나 전체 경로를 붙여 넣습니다. 새 예제는 `%LOCALAPPDATA%\AvoidanceStudio\Projects` 아래 독립된 폴더에 만들어집니다.
5. Step 등 이벤트를 편집하고 미리보기를 확인합니다. **Ctrl+S** 또는 상단 **저장**으로 실제 프로젝트에 반영합니다.
6. 저장 후 브라우저를 닫고 런처에서 Ctrl+C를 누르면 로컬 서버가 종료됩니다.

코드만 바꾸면 변경된 .gml, .vsh, .fsh 파일만 씁니다. 오브젝트 속성, 이벤트 목록이나 배치, 리소스 등록이 바뀌면 관련 .yy, .yyp와 기존 .resource_order도 함께 저장합니다. 프로젝트 이름을 누르면 최근 저장 파일과 백업 위치가 보입니다. 다른 프로그램에서 파일을 바꿨다면 편집 중인 코드를 따로 복사하고 **다시 읽기**를 누르세요.

백업은 `%LOCALAPPDATA%\AvoidanceStudio\backups` 아래에 원래 경로와 함께 저장됩니다. 미리보기 룸, 길이, BPM과 마커는 사용자별 로컬 설정으로 저장됩니다. 음원 선택은 현재 세션의 미리보기용입니다. 미리보기에서 지원하지 않는 GameMaker 기능과 DnD 등은 원본 프로젝트에서 확인하세요.

## 편집 범위

- 리소스 목록에서 오브젝트의 Create, Step, Draw, Alarm, Collision 등 지원되는 이벤트와 스크립트, GLSL ES 셰이더를 편집할 수 있습니다. **그래픽 예제 추가**로 파티클, 서피스와 셰이더를 함께 테스트할 수 있습니다.
- **룸 배치**에서 기존 인스턴스를 찾고 위치와 레이어를 바꾸거나 배치를 추가·삭제합니다. 룸과 인스턴스의 생성 코드는 각각 실제 .gml 파일에 저장됩니다. 코드 변경에 필요하지 않은 메타데이터와 등록되지 않은 파일은 유지합니다.
- **다시 읽기**는 메모리의 편집본을 버리고 디스크에서 다시 엽니다. 외부 변경 경고가 있으면 편집기 상단의 내려받기 아이콘으로 현재 코드의 사본을 먼저 보관할 수 있습니다. GameMaker IDE에도 저장하지 않은 변경이 있다면 동시에 저장하지 마세요.
- 오브젝트·스크립트·셰이더의 리소스 삭제는 관련 등록과 Studio가 관리하는 해당 파일을 지웁니다. 다른 코드의 문자열과 변수 참조를 자동으로 바꾸지 않습니다.
- 실제 프로젝트의 룸, 스프라이트, 이펙트와 지원되는 소리를 읽습니다. 스프라이트 이미지, 사운드, 파티클 에셋, 타일셋, 확장과 빌드 옵션 자체를 편집하려면 GameMaker를 사용하세요.
- 브라우저 인터프리터는 YoYoYo_test를 기준으로 동작합니다. 뷰포트는 800×608, 초당 50틱입니다. 임의의 프로젝트는 표준 리소스 경로와 지원되는 GML 문법을 사용할 때 미리 볼 수 있습니다. 외부 확장, DnD 및 일부 내장 함수와 이벤트의 실행은 지원하지 않습니다. 코드 오류가 있어도 소스는 저장할 수 있습니다. GameMaker 빌드와 전체 기능 호환은 IDE에서 확인하세요.
- 표준 .yyp와 UTF-8 텍스트 파일이 필요합니다. 링크, 네트워크 공유 경로, 중복 리소스 이름, 비표준 경로와 등록되지 않은 기존 파일 덮어쓰기는 차단합니다. 오브젝트 512개, 스크립트 512개, 셰이더 64개, 활성 배치 4,096개, 소스 파일당 20만 자, 합계 300만 자까지 지원합니다.

## 파일 복구

저장 전 사본은 `%LOCALAPPDATA%\AvoidanceStudio\backups\<프로젝트 ID>\<저장 시각>`에 있습니다. 해당 저장에서 바뀐 파일만 보관합니다. 수동 복구가 필요하면 두 편집기를 닫고 현재 프로젝트를 복사한 뒤, 백업의 `manifest.json`에 있는 프로젝트 경로를 확인하세요. 백업 폴더 안의 원본을 같은 상대 경로에 복사하고 신규 파일로 표시된 항목은 따로 확인하세요. `manifest.json` 자체는 프로젝트에 복사하지 않습니다.

## 개발 환경

소스에서 빌드하려면 현재 버전의 Node.js 22.18 이상과 npm을 설치하고 저장소 루트에서 실행합니다.

```powershell
npm ci
npm run build:local
npm run start:local
```

- `npm run build:local`은 `local-build`에 전용 웹 앱과 서버를 만듭니다. 소스 코드를 변경한 뒤 다시 실행하세요. 운영 웹 서비스의 `dist`와 `data/users`는 수정하지 않습니다.
- `npm run package:local`은 Windows x64 실행 파일을 포함한 ZIP을 만듭니다. 공식 node-v22.20.0-win-x64의 node.exe와 LICENSE가 들어 있는 폴더를 `AVOIDANCE_NODE_RUNTIME`으로 지정할 수 있습니다. 기본값은 GMA의 동일 버전 로컬 캐시입니다. 기존 GMA 프로젝트나 서버는 런처 실행에 필요하지 않습니다.
- `npm run package:local` 후 `node scripts/prepare-release.mjs v0.1.0`에 배포 태그를 지정하면 `release.local` 아래에 릴리즈용 BAT, ZIP과 SHA256SUMS.txt가 생성됩니다.
- `npm test` 및 `npm run test:local-browser`로 저장과 편집기를 검사합니다. 브라우저 테스트는 빌드된 로컬 앱과 Chrome 또는 Edge가 필요합니다.
- `AvoidanceStudio_Launcher.bat "D:\My Game\Game.yyp" --port 5190 --no-browser`처럼 주소와 브라우저 자동 실행을 지정할 수 있습니다. 네트워크 인터페이스는 127.0.0.1로 고정됩니다.
