# MMA Promoter AI (프로토타입)

풋볼매니저 스타일의 격투기 단체 운영 시뮬레이션. 가상 단체 UFA의 라이트급 웹 프로토타입입니다.

## 진행 현황

| 단계 | 내용 | 상태 |
| --- | --- | --- |
| 1 | 데이터 스키마(`src/types/game.ts`) + 라이트급 로스터 20명 | 완료 |
| 2 | 매치 엔진(15초 턴제) + 재무/랭킹 엔진 | 완료 |
| 3 | Zustand 스토어 + FM 스타일 대시보드 5개 화면 | 완료 |
| 4 | AI 연동 (`/api/ai/media-day`, `/api/ai/commentary`, 스트리밍 + 템플릿 대체) | 완료 |

로드맵: 웹 라이트급 프로토타입 → 유니티 프로토타입 → 전체 체급.

## 실행

```bash
npm install
npm run dev          # http://localhost:3000 (API 키가 없으면 템플릿 모드)
npm run build:pages  # out/ 폴더에 정적 사이트 생성 (GitHub Pages용, AI 라우트 제외)
```

`main` 브랜치에 push하면 GitHub Actions가 검사(타입·린트·로스터·엔진·AI 파서) 후 GitHub Pages로 배포합니다.
**GitHub Pages 버전은 항상 템플릿 모드**입니다. 정적 사이트라 서버 코드가 없고, API 키도 들어가지 않습니다.

## AI 생성 켜기 (4단계)

미디어데이 기자회견·SNS 반응과 경기 중계·옥타곤 인터뷰를 AI가 실시간(스트리밍)으로 씁니다.
**Gemini(무료 등급)** 와 **Claude(유료)** 를 지원하고, 키가 없거나 호출이 실패하면 자동으로 기존 템플릿을 쓰므로 게임은 항상 진행됩니다.

무료로 켜기 (Gemini)
1. [Google AI Studio](https://aistudio.google.com/apikey)에 구글 계정으로 로그인 → **Create API key** → 키 복사 (결제 등록 불필요)
2. `.env.example`을 `.env.local`로 복사하고 `GEMINI_API_KEY=` 에 키 입력 (`.env.local`은 git에 올라가지 않음)
3. `npm run dev` → 상단 바에 **AI 생성** 표시가 뜨면 연결된 것 (마우스를 올리면 모델 이름, 클릭하면 템플릿 모드와 전환)

| 환경변수 | 기본값 | 설명 |
| --- | --- | --- |
| `GEMINI_API_KEY` | 없음 | Gemini 키 (무료 등급 가능). 서버에서만 읽음 |
| `ANTHROPIC_API_KEY` | 없음 | Claude 키 (유료). 두 키가 다 있으면 Gemini가 기본 |
| `AI_PROVIDER` | 자동 | `gemini` 또는 `claude`로 강제 지정 |
| `AI_MODEL` | `gemini-3.8-flash` / `claude-opus-5-5` | 무료 사용량 초과(429)가 잦으면 `gemini-3.5-flash-lite` |
| `AI_EFFORT` | `low` | 생각 깊이 (`low` / `medium` / `high`). 높을수록 느림 |
| `AI_DISABLED` | `0` | `1`이면 키가 있어도 템플릿만 사용 |

무료 등급 참고
- 분당·일일 요청 수 제한이 있습니다. 대회 하나에 미디어데이 1회 + 경기 수만큼 요청하며, Gemini일 때는 한 번에 하나씩 보냅니다. 제한에 걸린 경기는 템플릿 중계로 진행됩니다.
- 내 프로젝트의 실제 한도는 AI Studio의 사용량(Rate limit) 페이지에서 확인할 수 있습니다.
- Google 정책상 무료 등급 입력·출력은 서비스 개선에 쓰일 수 있습니다. 이 게임은 가상 선수 데이터만 보냅니다.

모드 선택 (상단 바 **AI / 템플릿**)
- **AI 모드:** 기자회견·SNS·중계·옥타곤 인터뷰·콜아웃을 AI가 쓴 내용만 씁니다. 템플릿을 먼저 보여주거나 몰래 대체하지 않습니다. 파이트 나이트는 AI 중계가 준비된 경기부터 시작하고, 실패하면 잠시 쉬었다가 자동 재시도한 뒤 **다시 시도** 버튼을 보여줍니다.
- **템플릿 모드:** 기존 템플릿으로 즉시 진행합니다. 키가 없거나 GitHub Pages에서는 이 모드만 쓸 수 있습니다.
- 어느 모드든 경기 결과·Hype 등 숫자는 엔진이 정하므로 같습니다.

설계 원칙
- **숫자는 엔진, 글은 AI.** 경기 결과·주요 장면·Hype 보너스는 엔진이 정하고, AI는 그걸 말로 옮기기만 합니다. 같은 세이브면 AI를 켜든 끄든 밸런스가 같습니다.
- 모델은 `태그|칸|칸|본문` 형식으로 한 줄씩 쓰고(`src/ai/protocol.ts`), 서버가 줄마다 검증(없는 선수 ID, 경기 종료 뒤 시각 등은 버림)해서 NDJSON으로 브라우저에 흘려보냅니다.
- 콜아웃 대상은 엔진이 고른 후보(라이벌·상위 랭커) 중에서만 허용되고, 라이벌 수치 +20으로 다음 대회 편성에 이어집니다.
- 서버형 호스팅(예: Vercel)에 올리면 온라인에서도 AI가 동작하지만, 공개 주소라면 누구나 키 사용량을 쓸 수 있으니 접근 제한을 먼저 두세요.
- 제공자별 호출 코드는 `src/ai/server.ts` 한 곳에만 있고, 프롬프트·파서·화면은 공용입니다.

## 구조

| 경로 | 내용 |
| --- | --- |
| `src/types/game.ts` | 전체 데이터 스키마 |
| `src/data/` | 라이트급 기본 로스터(JSON), 대회장, 로스터 검사기(모드 로더) |
| `src/engine/` | 순수 TS 엔진: 매치 시뮬레이터(15초 턴제), 재무·랭킹, 시드 난수기 |
| `src/game/` | 게임 규칙: 새 게임, 주차 진행, 대회 편성, 영입, 받은편지함, 파이트 나이트, 서사 템플릿 |
| `src/store/gameStore.ts` | Zustand 스토어 (LocalStorage 자동 저장, JSON 세이브 입출력, AI 호출 흐름) |
| `src/ai/` | AI 프로토콜·파서, 프롬프트, 서버(Gemini·Claude SDK), 브라우저 호출 도우미 |
| `src/app/api/ai/` | `status`, `media-day`, `commentary` 라우트 (서버 전용) |
| `src/components/` | 다크 모드 대시보드 UI (shadcn/ui 방식 컴포넌트) |

`src/engine`과 `src/game`은 React/Next.js에 의존하지 않는 순수 함수(GameState → GameState)라 유니티(C#) 이식을 염두에 두었습니다.

## 검사 & 시뮬레이션 스크립트

```bash
npm run typecheck
npm run check:roster   # 로스터 데이터 검사
npm run check:engine   # 엔진 불변 조건 검사 (3,000경기 + 대회 40회)
npm run check:ai       # AI 요청·프롬프트·파서 검사 (API 호출 없음)
npm run sim:balance    # 매치업별 승률/피니시율/퀄리티
npm run sim:season     # 자동 플레이어 1년 운영 (경제 밸런스)
npm run demo:event     # 대회 하나 편성→시뮬레이션→정산 출력
```
