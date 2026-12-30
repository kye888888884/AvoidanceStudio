# Avoidance Studio에서 GML로 탄막 만들기

![objPattern의 Step 코드와 그래픽 예제를 함께 실행한 Avoidance Studio 화면](./gml-preview.png)

## 첫 패턴

`npm run dev`로 시작하고 터미널에 표시되는 주소를 엽니다. 작업자 이름을 처음 등록하면 `First Light`가 열립니다. 코드 실행에는 브라우저의 Worker와 OffscreenCanvas를 사용합니다. WebGL 2가 있으면 GLSL ES 셰이더도 실행합니다.

1. 예제에서 **objPattern → Step**을 열고 `spin += 13;`을 `spin -= 7;`로 바꿉니다. 프리뷰를 재생하면 새로 발사되는 탄의 회전 방향이 바뀝니다.
2. 직접 작성하려면 상단의 프로젝트 이름을 누르고 **빈 GML 패턴**을 선택합니다. `rAvoidance`의 `World` 레이어에 `objPattern`이 배치되고, 바닥에는 기본 플레이어가 생성됩니다.
3. **Create**에 초기값을 넣습니다.

```gml
t = 0;
spin = 0;
interval = 12;
bullet_count = 16;
```

4. **Step**에 다음 코드를 넣고 `Ctrl+Enter`로 실행합니다. 각도는 오른쪽이 0도, 위가 90도입니다.

```gml
t += 1;
if (t mod interval == 0) {
    spin += 11;
    scrMakeCircle(x, y, layer, spin, bullet_count, 2.5, objCherry);
}
```

5. **변수**에서 `t`와 `spin`을 확인합니다. `show_debug_message(spin);`을 추가하면 **콘솔**에 기록됩니다. 변수 탭의 전환 버튼은 선택한 오브젝트의 첫 번째 활성 인스턴스와 `global`을 번갈아 보여줍니다.

`scrMakeCircle`과 `scrMakeShapes`는 기본 엔진의 `scrAvoidance` 스크립트입니다. 직접 만든 탄을 사용하려면 **오브젝트 추가**에서 **현재 룸에 배치**를 끄고, 설정에서 부모를 `objCherry`, 스프라이트를 `sprCherry`로 지정합니다. 위 호출의 마지막 인수를 새 오브젝트 이름으로 바꿉니다. 새 탄의 Step에서 `direction += 0.4;`를 실행하면 이동 방향이 매 프레임 변합니다.

## 편집과 미리보기

- 오브젝트마다 Create, Begin Step, Step, End Step, Draw, Draw GUI, Alarm, User, 키보드, Collision 등의 이벤트를 관리합니다. **+**에서 이벤트를 추가하거나 현재 이벤트를 삭제할 수 있습니다. 부모 이벤트를 실행하려면 `event_inherited()`를 사용합니다.
- **스크립트 추가**로 사용자 함수를 선언합니다. 배열, 구조체, 생성자, 메서드, `with`, 조건문, 반복문, `switch`, `#macro`, `enum`과 자주 쓰이는 수학·인스턴스·충돌·그리기·파티클 함수들을 지원합니다. `Ctrl+Space`로 현재 엔진의 함수와 리소스를 확인합니다.
- **룸 배치**에서 룸, 레이어, 위치, 개별 생성 코드, 프리뷰 길이와 난수 시드를 설정합니다. 인스턴스 생성 코드는 해당 오브젝트의 Create 직후 실행합니다. 룸에 이미 포함된 기본 인스턴스는 엔진이 관리합니다.
- **그래픽 예제 추가**로 `objPrism`과 `shdPrism`을 추가합니다. 이름이 겹치면 번호가 붙습니다. 파티클을 서피스에 그린 뒤 셰이더를 적용합니다. Canvas 2D에서는 `shaders_are_supported()`가 거짓이므로 예제는 셰이더 적용만 생략합니다.
- 소스 입력이 180ms 동안 멈추면 프리뷰를 갱신합니다. 재생 중 이벤트 구성이 동일한 Step, Draw, Alarm, 키보드, 충돌 이벤트의 일반적인 본문 변경은 기존 인스턴스를 유지합니다. Create, 스크립트, 매크로, 리소스 구성, 시드, 템포 변경 등은 초기화 후 현재 시각으로 이동합니다. 정지 중에는 현재 프레임까지 다시 계산합니다.
- 편집이 끝나지 않은 문법 오류도 초안으로 저장됩니다. 오류를 누르면 해당 문서의 위치로 이동합니다. 마지막 정상 화면이 유지되는 동안 오류를 수정하거나 실행을 취소할 수 있습니다. 지원하지 않는 함수는 호출 시 오류가 표시됩니다.

## 플레이와 음악

| 조작 | 동작 |
| --- | --- |
| 코드 안에서 Ctrl+Enter / Ctrl+S | 처음부터 실행 / 프로젝트 저장 |
| Ctrl+Space / Ctrl+F | 자동 완성 / 현재 문서 검색 |
| 코드 밖에서 Space / 재생 버튼 양옆 화살표 | 재생·정지 / 한 프레임 이동 |
| ← → / Shift / Z | 이동 / 점프·2단 점프 / 발사 |
| R / T | 현재 마커에서 재시작 / 사망 지점에서 50틱 보호 후 계속 |
| Home / End / Tab | 무적 / 무한 점프 / 커서 위치로 이동 |
| M / Ctrl+← → | 마커 생성 / 프리뷰·파형에 포커스가 있을 때 마커 이동 |
| 파형 클릭 / 드래그 / Ctrl+휠 | 이동 / 구간 선택 / 확대·축소 |
| 게임 입력 / Esc | 프리뷰에서 Studio 단축키도 GML로 전달 / 전용 입력 해제 |

기본 효과음 11개는 원본 PCM 데이터를 사용합니다. `audio_play_sound`의 반환값으로 반복 효과음의 일시 정지·재개, 피치, 볼륨, 재생 위치를 제어할 수 있습니다. 프리뷰에서 `audio_sound_length(musGuyRock)`은 불러온 BGM 길이 또는 가상 재생 길이입니다. BGM의 실제 재생·정지와 탐색은 Studio 재생 막대에서 관리합니다. GML의 음악 제어는 내부 상태에만 반영되므로 탄막을 BGM에 맞출 때는 `studio_time` 또는 `studio_beat`를 사용하세요.

**＋ BGM**으로 음원을 선택합니다. 프리뷰 옵션에서 BPM과 첫 박자를 확인하고, **룸 배치**에서 선택한 마커의 이름을 바꿉니다. 마커는 위치와 반복 연습의 기준입니다. 기존 편집기의 탄막 이벤트는 GML 실행에 합쳐지지 않습니다.

| GML 이름 | 값 |
| --- | --- |
| `studio_frame` | 시작 시 0, Step이 실행될 때마다 1 증가 |
| `studio_time` | 프레임 수를 50으로 나눈 초 단위 시간 |
| `studio_bpm` | 프로젝트 BPM |
| `studio_beat` | `(studio_time - 첫 박자 위치(초)) * studio_bpm / 60` |

박자마다 한 번씩 발사하려면 Create에 `last_beat = -1;`을 쓰고 아래 코드를 Step에서 실행합니다. 첫 박자 전에는 `studio_beat`가 음수일 수 있습니다.

```gml
var beat = floor(studio_beat);
if (beat >= 0 && beat > last_beat) {
    last_beat = beat;
    scrMakeCircle(x, y, layer, beat * 9, 12, 3, objCherry);
}
```

시간 이동은 시드와 입력 없는 무적 플레이어를 기준으로 재현합니다. 이전 키보드·마우스 조작 기록은 저장하지 않습니다. 플레이어를 조준하는 탄은 직접 플레이했을 때와 위치가 달라질 수 있습니다. 진행 중 코드를 바꾼 뒤 처음부터의 결과를 확인하려면 `Ctrl+Enter`를 누릅니다.

## 파일 교환

| 원하는 작업 | 사용 방법 |
| --- | --- |
| 파일 하나 교체 | 편집기 상단의 **코드 불러오기**에서 `.gml`, `.vsh`, `.fsh`, `.glsl` 또는 `.txt`를 선택합니다. 현재 이벤트·스크립트·셰이더 단계만 교체합니다. |
| Studio 백업 | 상단 **JSON**으로 코드, 배치, 마커, 템포, 시드 등을 저장합니다. 음원 파일은 별도로 보관합니다. |
| GameMaker로 옮기기 | **GameMaker ZIP**을 내려받아 새 폴더에 풀고 `YoYoYo_test.yyp`를 엽니다. 프로젝트 인덱스, 이벤트 등록, 오브젝트, 스크립트, 셰이더, 룸 배치와 생성 코드가 함께 들어 있습니다. |
| 외부에서 수정한 코드 가져오기 | `.yyp`와 상대 경로를 유지한 프로젝트 폴더 전체를 압축해 **불러오기**로 ZIP 또는 YYZ를 선택합니다. Studio 내보내기본은 `avoidance-studio.json`도 보존해 주세요. |
| 기존 작업 계속하기 | 이전 타임라인 프로젝트는 그대로 열립니다. **GML로 열기**로 별도의 패턴을 편집하고 **기존 편집기**로 돌아갈 수 있습니다. 기존 탄막 정의를 자동 변환하지 않습니다. |

**불러오기**는 현재 작업의 편집 데이터를 교체하며 자동 저장됩니다. 기존 버전을 계속 보관하려면 JSON 백업을 만들거나 새 프로젝트에서 여세요. ZIP의 오디오와 외부 확장 모듈은 불러오지 않습니다. 활성 프로젝트의 BGM 연결을 유지하므로 필요하면 **＋ BGM**으로 바꿉니다.

ZIP에서 소스를 읽을 때는 `.yyp`에 있는 리소스와 `.yy`에 등록된 이벤트만 사용합니다. 스크립트·셰이더·오브젝트 변경과 기본 룸에 추가한 인스턴스의 위치, 레이어, 생성 코드를 지원합니다. 기본 룸의 인스턴스 재배치, 새 룸, 별도 스프라이트·사운드 등 호환되지 않는 리소스가 필요하면 GameMaker에서 작업하세요. 기존 이름으로 교체한 이미지·사운드 등의 바이너리는 Studio의 기본 리소스로 표시됩니다.

`objWorld`에 자동 생성된 시작 룸 전환과 `studio_*` 초기화 코드는 보존해야 재가져올 수 있습니다. ZIP에 들어 있는 `avoidance-studio.json`은 편집 정보입니다. 실제 오브젝트 이벤트·스크립트·셰이더는 GameMaker 파일에서 읽으므로 외부 편집 결과가 반영됩니다. 문법이 미완성인 초안도 내보낼 수 있으니, 공유 전에는 코드 오류와 GameMaker 실행 결과를 확인하세요.

## 호환 범위와 실행 구조

- [엔진 패키지](../src/gml/assets/yoyoyo.zip)는 제공된 `YoYoYo_test` 프로젝트에서 생성합니다. 기본 오브젝트 81개, 등록된 이벤트 122개, 스크립트 7개, 스프라이트 62개, 원본 룸 10개와 파티클 리소스를 사용합니다. 원본의 `rTemplate`을 복제해 800×608 연습 룸 `rAvoidance`를 추가합니다. `rInit`을 선택하면 엔진의 원래 시작 흐름을 거칩니다. 다른 룸은 Studio가 초기화 함수를 호출하고 선택한 룸으로 바로 진입합니다.
- [편집기](../src/gml/ui/CodeEditor.tsx)는 제공된 `_gm_client`의 GML 토크나이저와 함수 설명을 사용합니다. 파티클 텍스처 생성과 셰이더 호환 코드도 해당 클라이언트에서 가져와 워커 환경에 맞췄습니다.
- [실행기](../src/gml/runtime.ts)는 `@bscotch/gml-syntax`가 만든 구문 트리를 [GML 인터프리터](../src/gml/vm.ts)로 실행합니다. 사용자 코드를 JavaScript로 평가하지 않습니다. 파일·INI와 세이브는 미리보기 메모리 안에만 존재하며 GameMaker의 세이브 파일과 교환할 수 없습니다.
- 원본 이벤트 순서, 상속, 충돌 마스크와 카메라의 주요 동작을 웹에서 구현합니다. GameMaker 전체 런타임을 지원하지는 않습니다. 네이티브 확장, DnD, 플랫폼 API, 컨트롤러, 물리 엔진, 3D 그래픽 및 모든 내장 함수가 필요한 프로젝트에는 제약이 있습니다. 텍스트, 일부 합성·충돌 경계, 난수열과 오디오 재생은 실제 빌드와 차이가 날 수 있습니다.
- [WebGL 2 렌더러](../src/gml/renderer.ts)에서 스프라이트, 파티클, 기본 도형, 서피스, GLSL ES의 주요 속성과 uniform을 처리합니다. Canvas 2D 대체 모드에서는 셰이더가 실행되지 않으며 일부 색상·블렌딩은 근사합니다. 셰이더를 조건부로 사용하려면 `shaders_are_supported()`를 확인하세요.
- 서피스를 다른 서피스에 복사하거나 크기를 다시 지정할 수 있습니다. `surface_copy_part`는 잘린 부분을 제외하고 투명한 픽셀도 복사합니다. `surface_resize`를 쓰면 내용을 다시 그려야 합니다. [복사 범위](https://manual.gamemaker.io/monthly/en/GameMaker_Language/GML_Reference/Drawing/Surfaces/surface_copy_part.htm)와 [크기 변경](https://manual.gamemaker.io/monthly/en/GameMaker_Language/GML_Reference/Drawing/Surfaces/surface_resize.htm)의 인수는 GameMaker 매뉴얼을 참고하세요.
- 스프라이트 프레임별로 텍스처를 하나씩 만들기 때문에 [UV 좌표](https://manual.gamemaker.io/monthly/en/GameMaker_Language/GML_Reference/Asset_Management/Sprites/Sprite_Information/sprite_get_uvs.htm)는 전체 영역이고 [텍셀의 너비](https://manual.gamemaker.io/monthly/en/GameMaker_Language/GML_Reference/Drawing/Textures/texture_get_texel_width.htm)는 프레임 폭의 역수입니다. 서피스로 생성한 동적 스프라이트는 사각형 충돌 마스크를 사용합니다. 색상 제거와 가장자리 필터 옵션은 적용하지 않습니다.
- 편집기와 프리뷰, ZIP 변환기는 페이지에서 받은 엔진 파일을 공유합니다. 일시적인 서버 오류나 워커 스크립트의 초기 로딩 실패는 한 번 재시도합니다. GML을 실행하다 생긴 오류는 자동으로 다시 실행하지 않습니다.
- [프리뷰 워커](../src/gml/preview.worker.ts)는 새 편집·이동 요청을 우선하고 이전 요청의 화면을 폐기합니다. 50Hz 동작을 유지하며 인스턴스·변수·난수·파티클·예약 콜백을 스냅샷에 보존합니다. 장시간 유지되는 서피스는 GPU 픽셀이 필요해 스냅샷을 생략합니다. 처음 먼 위치로 이동하거나 큰 서피스를 사용하는 복잡한 패턴을 재계산할 때는 시간이 걸립니다.
- 파일별 20만 자, 프로젝트 소스 총 300만 자, 오브젝트·스크립트 각각 512개, 셰이더 64개, 추가 배치 4,096개까지 검사합니다. 실행 시 동시 인스턴스 6,000개, 시스템당 파티클 20,000개, 전체 파티클 40,000개, 프레임별 실행량과 재귀 깊이 제한이 있습니다. 시간 초과 시 워커를 종료합니다. 코드를 고친 뒤 다시 실행할 수 있습니다.
- 프로젝트 저장과 GML 내부 파일 함수는 서로 독립적입니다. 웹 서버의 프로젝트 저장은 사용자별로 동작합니다. **AI → 코드 제안 받기**를 누르면 현재 문서와 요청, 리소스 이름, 지원 함수와 해당 오류가 Gemini로 전달됩니다. 응답이 도착하기 전에 문서가 바뀌면 제안을 적용할 수 없습니다.

### 템플릿 갱신과 검증

엔진을 갱신할 때만 원본 폴더 경로를 지정합니다. 일반 개발·빌드에는 저장소에 포함된 번들을 사용합니다.

```powershell
node scripts/pack-yoyoyo.mjs "D:/GameMaker/YoYoYo_test"
npm.cmd test
npm.cmd run lint
npm.cmd run build
```

패키징 도구는 원본 폴더를 읽고 이 저장소의 `src/gml/assets/yoyoyo.zip`을 갱신합니다. 원본 엔진의 외부 확장과 두 음악 파일은 배포용 템플릿에서 제외합니다. 효과음 11개는 사용합니다. 내보내기에서는 현재 BGM이 로드되어 있으면 `musGuyRock`에 넣고, 선택하지 않은 음악 리소스에는 짧은 무음 WAV를 넣어 참조를 유지합니다. 외부 공유 시 사용한 에셋과 음원의 배포 권한을 확인하세요.

구조 검증은 `npm test`의 [실행기 테스트](../tests/gml-runtime.test.mjs), [파일 왕복 테스트](../tests/gml-project.test.mjs), [워커 통신 테스트](../tests/gml-bridge.test.mjs)에서 수행합니다. 실제 GameMaker 타깃의 컴파일과 플레이 테스트는 별도의 검증입니다.

Chrome이나 Edge가 설치된 환경에서는 `npm run test:gml-browser`로 브라우저 통합 테스트를 실행할 수 있습니다. 브라우저가 자동으로 검색되지 않으면 `GML_BROWSER_PATH`에 Chromium 계열 실행 파일의 절대 경로를 지정합니다. 임시 폴더에서 Vite 빌드와 서버를 실행하고 테스트 프로젝트를 만듭니다. 최초 엔진·워커 요청의 502 응답 복구, Step 수정, GML·셰이더 오류 복구, 파티클 수, 서피스 복사와 색상, 저장 후 복원, ZIP 재가져오기, 기존 편집기 전환을 확인합니다. Canvas 검사는 테스트용 워커에서 WebGL 2를 사용할 수 없는 환경을 모사합니다. 완료하면 임시 프로젝트를 정리합니다.

### 세부 동작 참고 자료

구조체 메서드가 복사되는 기준은 [variable_clone](https://manual.gamemaker.io/monthly/en/GameMaker_Language/GML_Reference/Variable_Functions/variable_clone.htm), 반복 예약 인수는 [call_later](https://manual.gamemaker.io/lts/en/GameMaker_Language/GML_Reference/Time_Sources/call_later.htm), 파티클의 방출 간격 인수는 [part_emitter_interval](https://manual.gamemaker.io/beta/en/GameMaker_Language/GML_Reference/Drawing/Particles/Particle_Emitters/part_emitter_interval.htm)에서 확인할 수 있습니다.
