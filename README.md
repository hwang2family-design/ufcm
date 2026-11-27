# MMA Promoter AI (프로토타입)

풋볼매니저 스타일의 격투기 단체 운영 시뮬레이션. 가상 단체 UFA의 라이트급 웹 프로토타입입니다.

## 실행

```bash
npm install
npm run dev      # http://localhost:3000
```

## 구조

| 경로 | 내용 |
| --- | --- |
| `src/types/game.ts` | 전체 데이터 스키마 |
| `src/data/` | 라이트급 기본 로스터(JSON), 대회장, 로스터 검사기(모드 로더) |
| `src/engine/` | 순수 TS 엔진: 매치 시뮬레이터(15초 턴제), 재무·랭킹, 시드 난수기 |
| `src/game/` | 게임 규칙: 새 게임, 주차 진행, 대회 편성, 영입, 받은편지함, 파이트 나이트, 서사 템플릿 |
| `src/store/gameStore.ts` | Zustand 스토어 (LocalStorage 자동 저장, JSON 세이브 입출력) |
| `src/components/` | 다크 모드 대시보드 UI (shadcn/ui 방식 컴포넌트) |

`src/engine`과 `src/game`은 React/Next.js에 의존하지 않는 순수 함수(GameState → GameState)라 유니티(C#) 이식을 염두에 두었습니다.

## 검사 & 시뮬레이션 스크립트

```bash
npm run typecheck
npm run check:roster   # 로스터 데이터 검사
npm run check:engine   # 엔진 불변 조건 검사 (3,000경기 + 대회 40회)
npm run sim:balance    # 매치업별 승률/피니시율/퀄리티
npm run sim:season     # 자동 플레이어 1년 운영 (경제 밸런스)
npm run demo:event     # 대회 하나 편성→시뮬레이션→정산 출력
```
