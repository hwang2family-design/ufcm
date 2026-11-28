# 로스터 입력 스키마 & 3체급 현재 명단

생성: `npx tsx scripts/exportRosterList.ts` · 기준 2026년 11월 · 총 212명 (페더급 68 · 라이트급 78 · 웰터급 66)

## ① 선수 데이터 입력 스키마

선수 정의는 체급별 파일(`scripts/rosterFW.ts` · `scripts/rosterLW.ts` · `scripts/rosterWW.ts`)의 `Def` 배열이고, `scripts/buildFullRoster.ts`가 `scripts/rosterKit.ts`의 `buildFighters()`로 44개 능력치를 만들어 `src/data/*Roster.json`에 씁니다. 라이트급은 `scripts/rosterSpec.ts`의 지정값을 마지막에 그대로 덮어씁니다.

```bash
npx tsx scripts/buildFullRoster.ts   # JSON 재생성
npm run check:roster                 # 검증
```

### 능력치가 정해지는 순서 (`buildStats`)

1. 44개 스탯 모두 `tier`(레벨, 소수 가능)에서 시작
2. `prof` 스타일 프로필 가감 (여러 개 합산): `striker`, `brawler`, `kickboxer`, `boxer`, `counter`, `wrestler`, `grappler`, `allround`, `power`, `volume`, `tall`, `young`
3. 쇼맨십(성격·인기)·감량 13·자기 관리 13, 나이 보정(35세+ 운동 능력 하락, 30세+ 경기 운영·침착함 상승), 결정적 노이즈 ±1 → 1~20으로 자름
4. `o` 개별 보정: 적은 값이 그대로 들어감 (1~20, `specialist` 선수의 핵심 스탯은 1~25)
5. 라이트급만: `rosterSpec.ts`의 `stats`·`hidden`·`traits`·`rank`·`record` 지정값으로 최종 덮어쓰기

### `Def` 필드 (`scripts/rosterKit.ts`)

| 필드 | 타입 | 설명 |
| --- | --- | --- |
| `id` | `string` | 고유 ID (예: `ufc-volkanovski`). 체급 간 중복 불가, 라이벌·세이브 참조 키 |
| `name / nameKo / nick` | `string` | 영문 이름 / 한글 이름 / 별명 |
| `nat` | `string` | 국적 ISO 3166-1 alpha-3 (예: `AUS`) |
| `age · h · r` | `number` | 나이 · 키(cm) · 리치(cm) |
| `stance?` | `'ORTHODOX' \| 'SOUTHPAW' \| 'SWITCH'` | 기본 ORTHODOX |
| `style` | `'STRIKER' \| 'WRESTLER' \| 'BJJ_SPECIALIST' \| 'ALL_ROUNDER'` | 파이팅 스타일 |
| `pers` | `'TRASH_TALKER' \| 'GENTLEMAN' \| 'VILLAIN' \| 'VETERAN'` | 성격 (미디어·쇼맨십) |
| `origin?` | `'HOMEGROWN' \| 'RIVAL_MMA' \| 'CROSSOVER_BOXING' \| 'CROSSOVER_WRESTLING'` | 출신 (기본 HOMEGROWN) |
| `specialist?` | `'WORLD_BOXING' \| 'OLYMPIC_WRESTLING' \| 'ADCC_GRAPPLING' \| 'KICKBOXING_CHAMP'` | 타 종목 월드클래스 스페셜리스트 → 핵심 스탯 21~25 허용 (JSON에서는 `specialistTag`) |
| `rank` | `number \| null` | 0 = 챔피언, 1~15 = 랭킹, null = 랭킹 밖 (FA도 null) |
| `fa?` | `boolean` | true면 FA 시장에서 시작 |
| `rec` | `[W, L, D, KO, SUB, DEC, streak]` | KO+SUB+DEC = W 이어야 함, streak 음수 = 연패 |
| `tier` | `number` | 기본 레벨 (1~20 스케일, 예: 챔피언급 15.4) |
| `prof` | `string[]` | 스타일 프로필 키 (위 목록) |
| `o?` | `Partial<Record<StatKey, number>>` | 44개 스탯 개별 지정값 |
| `hid?` | `Partial<HiddenStats>` | 히든 6종 (1~20) |
| `traits?` | `FighterTrait[]` | 선호 플레이: `CALF_KICK_SPECIALIST`(카프킥 장인), `PHONE_BOOTH_BRAWLER`(전화부스 난타전), `FIRST_ROUND_BLITZ`(1라운드 폭격), `LEG_LOCK_HUNTER`(레그락 사냥꾼), `LEVEL_CHANGE_OVERHAND`(오버핸드-태클 연계), `BRAWL_WHEN_TIRED`(지치면 난타전), `CLINCH_MAULER`(클린치 분쇄기), `COUNTER_SNIPER`(카운터 저격수) |
| `pop · morale?` | `number` | 인기도 1~100 · 사기 0~100 (기본: 연승·연패로 자동) |
| `money` | `[fightMoney, winBonus, ppv%, fightsRemaining, signingBonus]` | 계약 조건 (K = 1000) |
| `bio · tags? · ext? · scoutCost? · potential?` |  | 소개 · 페르소나 태그 · 타 종목 경력 `{sport, organization, title, wins, losses, draws, note}` · 스카우팅 비용 · 잠재력(기본: OVR + 나이 보너스) |

페더급·웰터급은 짧은 위치 인자 도우미를 씁니다:

```ts
def(id, name, nameKo, nick, nat, age, h, r, style, pers, rank, rec, tier, prof, pop, fightMoneyK, bio, extra?: Partial<Def>)
// money 기본값 = [대전료, 승리 보너스(=대전료), PPV%(챔피언 4), 잔여 경기, 사이닝 0], 나머지(o·hid·traits·origin·specialist·ext…)는 extra로
```

### 예시 1명 (페더급 챔피언, `scripts/rosterFW.ts`)

```ts
  def('ufc-volkanovski', 'Alexander Volkanovski', '알렉산더 볼카노프스키', 'The Great', 'AUS', 38, 168, 182,
    'ALL_ROUNDER', 'VETERAN', 0, [29, 4, 0, 14, 3, 12, 3], 16, ['allround', 'wrestler', 'volume'], 90, 600,
    '페더급 역대 최고로 꼽히는 호주의 챔피언. 토푸리아에게 벨트를 잃었지만 로페스를 꺾고 왕좌를 되찾았다.',
    {
      o: { fightIQ: 20, adaptability: 19, cardio: 19, paceControl: 18, feinting: 18, takedownDefense: 18, boxing: 17, kicking: 17, composure: 18, chin: 14 },
      hid: { importantMatches: 18, consistency: 18, ambition: 17, dirtiness: 3, injuryProneness: 10 },
      traits: ['CALF_KICK_SPECIALIST', 'COUNTER_SNIPER'],
      money: [600 * K, 600 * K, 5, 3, 0],
      tags: ['"위대함"', '럭비 출신', '게임 플랜의 장인'],
    }),
```

스페셜리스트는 `extra`에 `specialist`와 21~25 값을 함께 넣습니다 (예: `{ origin: 'CROSSOVER_BOXING', specialist: 'WORLD_BOXING', o: { punchPower: 25, boxing: 23, takedownDefense: 3 } }`). 핵심 스탯이 아닌 곳에 21 이상을 넣으면 `npm run check:roster`가 거부합니다.

### 44개 능력치 키 (1~20, 스페셜리스트 핵심 스탯 1~25)

| 영역 | 키 (한글) |
| --- | --- |
| 타격 | `boxing` 복싱, `combinations` 연타, `kicking` 킥 기술, `bodyWork` 바디 공략, `clinchStriking` 클린치 타격, `groundAndPound` 파운딩, `punchPower` 펀치 파워, `kickPower` 킥 파워, `headMovement` 헤드 무브먼트, `blocking` 블로킹, `counterStriking` 카운터 |
| 그래플링 | `takedownOffense` 테이크다운, `takedownDefense` 테이크다운 방어, `chainWrestling` 체인 레슬링, `clinchControl` 클린치 컨트롤, `cageEscape` 케이지 탈출, `topControl` 탑 컨트롤, `guardPassing` 가드 패스, `guardPlay` 가드 플레이, `scrambling` 스크램블, `submissionOffense` 서브미션, `submissionDefense` 서브미션 방어 |
| 멘탈 | `aggression` 공격성, `composure` 침착함, `fightIQ` 경기 운영, `distanceControl` 거리 조절, `heart` 투지, `adaptability` 적응력, `killerInstinct` 결정력, `paceControl` 페이스 조절, `discipline` 규율, `feinting` 페인트, `showmanship` 쇼맨십 |
| 피지컬 | `footwork` 풋워크, `handSpeed` 핸드 스피드, `explosiveness` 폭발력, `strength` 근력, `cardio` 체력, `chin` 안면 맷집, `bodyDurability` 몸통 맷집, `legDurability` 다리 맷집, `flexibility` 유연성, `weightCut` 감량, `naturalFitness` 자기 관리 |

히든 6종 (1~20): `consistency` 기복 없음, `importantMatches` 큰 경기 강심장, `injuryProneness` 부상 빈도, `dirtiness` 반칙 성향, `mmaTranslation` MMA 적응력, `ambition` 야망

### 스페셜리스트 종목과 21~25 허용 스탯

| specialist | 표시 | 핵심 스탯 |
| --- | --- | --- |
| `WORLD_BOXING` | 복싱 세계챔프 | 복싱, 펀치 파워, 핸드 스피드, 연타, 헤드 무브먼트, 블로킹, 카운터, 풋워크, 바디 공략, 페인트 |
| `OLYMPIC_WRESTLING` | 올림픽 레슬러 | 테이크다운, 테이크다운 방어, 체인 레슬링, 클린치 컨트롤, 탑 컨트롤, 스크램블, 케이지 탈출, 근력 |
| `ADCC_GRAPPLING` | ADCC 챔피언 | 서브미션, 서브미션 방어, 가드 플레이, 가드 패스, 스크램블, 탑 컨트롤, 유연성 |
| `KICKBOXING_CHAMP` | 킥복싱 챔피언 | 킥 기술, 킥 파워, 클린치 타격, 연타, 거리 조절, 블로킹, 풋워크, 다리 맷집 |

## ② 3체급 현재 명단 (이름 · ID · 현재 랭킹)

랭킹 표기: C = 챔피언, #1~#15 = 랭커, NR = 랭킹 밖 현역, FA = FA 시장. 스페셜리스트 3명(★)은 이번 단계의 임시 초월값입니다. 같은 명단의 CSV: `docs/roster/roster-list.csv`

### 페더급 (145 lb) · 68명 (현역 56 + FA 12) · `scripts/rosterFW.ts`

| 랭킹 | 한글 이름 | 영문 이름 | ID | OVR |
| --- | --- | --- | --- | --- |
| C | 알렉산더 볼카노프스키 | Alexander Volkanovski | `ufc-volkanovski` | 17.0 |
| #1 | 모브사르 에블로예프 | Movsar Evloev | `ufc-evloev` | 16.2 |
| #2 | 디에고 로페스 | Diego Lopes | `ufc-dlopes` | 15.4 |
| #3 | 케빈 발레호스 | Kevin Vallejos | `ufc-vallejos` | 15.2 |
| #4 | 레론 머피 | Lerone Murphy | `ufc-lmurphy` | 15.3 |
| #5 | 장 실바 | Jean Silva | `ufc-jeansilva` | 15.0 |
| #6 | 알저메인 스털링 | Aljamain Sterling | `ufc-sterling` | 15.0 |
| #7 | 아놀드 앨런 | Arnold Allen | `ufc-aallen` | 15.1 |
| #8 | 팻 사바티니 | Pat Sabatini | `ufc-sabatini` | 14.5 |
| #9 | 유세프 잘랄 | Youssef Zalal | `ufc-zalal` | 14.7 |
| #10 | 에런 피코 | Aaron Pico | `ufc-pico` | 14.5 |
| #11 | 주안데르송 브리토 | Joanderson Brito | `ufc-brito` | 14.7 |
| #12 | 스티브 가르시아 | Steve Garcia | `ufc-sgarcia` | 14.7 |
| #13 | 자말 에머스 | Jamall Emmers | `ufc-emmers` | 14.6 |
| #14 | 파트리시오 핏불 | Patricio Freire | `ufc-pitbull` | 14.5 |
| #15 | 나다니엘 우드 | Nathaniel Wood | `ufc-nwood` | 14.5 |
| NR | 체페 마리스칼 | Chepe Mariscal | `ufc-mariscal` | 15.0 |
| NR | 브라이언 오르테가 | Brian Ortega | `ufc-ortega` | 14.8 |
| NR | 야이르 로드리게스 | Yair Rodriguez | `ufc-yair` | 14.8 |
| NR | 최두호 | Choi Doo-ho | `ufc-choidooho` | 14.6 |
| NR | 로세네 케이타 | Losene Keita | `ufc-keita` | 14.5 |
| NR | 조시 에밋 | Josh Emmett | `ufc-emmett` | 14.5 |
| NR | 파벨 안드루스카 | Pavel Andrusca | `ufc-andrusca` | 14.5 |
| NR | 기가 치카제 | Giga Chikadze | `ufc-chikadze` | 14.4 |
| NR | 데이비드 오나마 | David Onama | `ufc-onama` | 14.3 |
| NR | 오스틴 바시 | Austin Bashi | `ufc-bashi` | 14.3 |
| NR | 댄 이게 | Dan Ige | `ufc-ige` | 14.2 |
| NR | 브라이스 미첼 | Bryce Mitchell | `ufc-bmitchell` | 14.1 |
| NR | 윌리엄 고미스 | William Gomis | `ufc-gomis` | 13.9 |
| NR | 하킴 다우두 | Hakeem Dawodu | `ufc-dawodu` | 13.9 |
| NR | 마이론 산토스 | Mairon Santos | `ufc-msantos` | 13.8 |
| NR | 무함마드 나이모프 | Muhammad Naimov | `ufc-naimov` | 13.8 |
| NR | 줄리안 에로사 | Julian Erosa | `ufc-erosa` | 13.8 |
| NR | 빌리 콰란틸로 | Billy Quarantillo | `ufc-quarantillo` | 13.7 |
| NR | 최승우 | Choi Seung-woo | `ufc-choisw` | 13.6 |
| NR | 하이더 아밀 | Hyder Amil | `ufc-amil` | 13.6 |
| NR | 에드손 바르보자 | Edson Barboza | `ufc-barboza` | 13.5 |
| NR | 이정영 | Lee Jeong-yeong | `ufc-leejy` | 13.5 |
| NR | 캘빈 카타르 | Calvin Kattar | `ufc-kattar` | 13.5 |
| NR | 모건 샤리에르 | Morgan Charriere | `ufc-charriere` | 13.4 |
| NR | 샤일란 누에르단비에커 | Shayilan Nuerdanbieke | `ufc-nuerdanbieke` | 13.4 |
| NR | 소디크 유수프 | Sodiq Yusuff | `ufc-yusuff` | 13.4 |
| NR | 잭 젠킨스 | Jack Jenkins | `ufc-jjenkins` | 13.4 |
| NR | 히카르도 하무스 | Ricardo Ramos | `ufc-rramos` | 13.4 |
| NR | 멜식 바그다사리안 | Melsik Baghdasaryan | `ufc-baghdasaryan` | 13.3 |
| NR | 빌 알지오 | Bill Algeo | `ufc-algeo` | 13.3 |
| NR | 라이언 홀 | Ryan Hall | `ufc-rhall` | 13.2 |
| NR | 루카스 알메이다 | Lucas Almeida | `ufc-lalmeida` | 13.2 |
| NR | 유주상 | Yoo Joo-sang | `ufc-yoojs` | 13.2 |
| NR | 페르난도 파디야 | Fernando Padilla | `ufc-fpadilla` | 13.2 |
| NR | 호세 델가도 | Jose Delgado | `ufc-delgado` | 13.1 |
| NR | 레리안 더글라스 | Lerryan Douglas | `ufc-ldouglas` | 13.0 |
| NR | 데니스 부주키아 | Dennis Buzukja | `ufc-buzukja` | 12.2 |
| NR | 데이먼 잭슨 | Damon Jackson | `ufc-djackson` | 12.2 |
| NR | 제카 사라기 | Jeka Saragih | `ufc-saragih` | 12.2 |
| NR | 대니 실바 | Danny Silva | `ufc-dsilva` | 12.1 |
| FA | 라자발리 샤이둘라예프 | Rajabali Shaidullaev | `ufc-fa-shaidullaev` | 15.2 |
| FA | A.J. 맥키 | A.J. McKee | `ufc-fa-mckee` | 14.9 |
| FA | 바실리 로마첸코 ★복싱 | Vasiliy Lomachenko | `ufc-fa-lomachenko` | 14.8 |
| FA | 이노우에 나오야 ★복싱 | Naoya Inoue | `ufc-fa-inoue` | 14.4 |
| FA | 모블리드 카이불라예프 | Movlid Khaybulaev | `ufc-fa-khaybulaev` | 14.1 |
| FA | 제인 레더포드 ★레슬링 | Zain Retherford | `ufc-fa-retherford-fw` | 14.1 |
| FA | 디에고 파투 ★주짓수 | Diego Pato | `ufc-fa-diegopato` | 14.0 |
| FA | 아담 보리치 | Adam Borics | `ufc-fa-borics` | 14.0 |
| FA | 타케루 세가와 ★킥복싱 | Takeru Segawa | `ufc-fa-takeru` | 14.0 |
| FA | 제러미 케네디 | Jeremy Kennedy | `ufc-fa-kennedy` | 13.4 |
| FA | 가브리엘 브라가 | Gabriel Braga | `ufc-fa-braga` | 13.2 |
| FA | 클레버 코이케 에르브스트 | Kleber Koike Erbst | `ufc-fa-koike` | 13.2 |

### 라이트급 (155 lb) · 78명 (현역 70 + FA 8) · `scripts/rosterLW.ts`

| 랭킹 | 한글 이름 | 영문 이름 | ID | OVR |
| --- | --- | --- | --- | --- |
| C | 저스틴 게이치 | Justin Gaethje | `ufc-gaethje` | 15.6 |
| #1 | 일리아 토푸리아 | Ilia Topuria | `ufc-topuria` | 16.8 |
| #2 | 아르만 사루키안 | Arman Tsarukyan | `ufc-tsarukyan` | 15.7 |
| #3 | 찰스 올리베이라 | Charles Oliveira | `ufc-oliveira` | 15.5 |
| #4 | 맥스 할로웨이 | Max Holloway | `ufc-holloway` | 15.6 |
| #5 | 패디 핌블릿 | Paddy Pimblett | `ufc-pimblett` | 14.8 |
| #6 | 퀼런 살킬드 | Quillan Salkilld | `ufc-salkilld` | 15.4 |
| #7 | 톰 놀란 | Tom Nolan | `ufc-nolan` | 14.1 |
| #8 | 브누아 생 드니 | Benoît Saint Denis | `ufc-saintdenis` | 14.8 |
| #9 | 마테우슈 감롯 | Mateusz Gamrot | `ufc-gamrot` | 14.8 |
| #10 | 마우리시오 루피 | Mauricio Ruffy | `ufc-ruffy` | 14.5 |
| #11 | 그랜트 도슨 | Grant Dawson | `ufc-dawson` | 14.2 |
| #12 | 토픽 무사예프 | Tofiq Musayev | `ufc-musayev` | 14.0 |
| #13 | 라파엘 피지에프 | Rafael Fiziev | `ufc-fiziev` | 14.5 |
| #14 | 헤나투 모이카노 | Renato Moicano | `ufc-moicano` | 13.7 |
| #15 | 에스테반 리보비치 | Esteban Ribovics | `ufc-ribovics` | 13.7 |
| NR | 다미르 이스마굴로프 | Damir Ismagulov | `ufc-ismagulov` | 14.8 |
| NR | 마이크 데이비스 | Mike Davis | `ufc-mdavis` | 14.8 |
| NR | 조엘 알바레즈 | Joel Alvarez | `ufc-jalvarez` | 14.8 |
| NR | 댄 후커 | Dan Hooker | `ufc-hooker` | 14.6 |
| NR | 마테우슈 렝베츠키 | Mateusz Rebecki | `ufc-rebecki` | 14.6 |
| NR | 베닐 다리우시 | Beneil Dariush | `ufc-dariush` | 14.6 |
| NR | 이그나시오 바하몬데스 | Ignacio Bahamondes | `ufc-bahamondes` | 14.4 |
| NR | 나짐 사디코프 | Nazim Sadykhov | `ufc-sadykhov` | 14.3 |
| NR | 돔 마르 판 | Dom Mar Fan | `ufc-dommarfan` | 14.3 |
| NR | 킹 그린 | King Green | `ufc-green` | 14.3 |
| NR | 토마스 간트 | Thomas Gantt | `ufc-tgantt` | 14.3 |
| NR | 누룰로 알리예프 | Nurullo Aliev | `ufc-aliev` | 14.2 |
| NR | 드류 도버 | Drew Dober | `ufc-dober` | 14.2 |
| NR | 루도비트 클라인 | Ludovit Klein | `ufc-klein` | 14.2 |
| NR | 마누엘 토레스 | Manuel Torres | `ufc-torres` | 14.2 |
| NR | 마이클 챈들러 | Michael Chandler | `ufc-chandler` | 14.2 |
| NR | 악셀 솔라 | Axel Sola | `ufc-asola` | 14.2 |
| NR | 에반 엘더 | Evan Elder | `ufc-eelder` | 14.2 |
| NR | 파레스 지암 | Fares Ziam | `ufc-ziam` | 14.2 |
| NR | 멜퀴자엘 코스타 | Melquizael Costa | `ufc-costa` | 14.1 |
| NR | 자레드 고든 | Jared Gordon | `ufc-gordon` | 14.1 |
| NR | 제일린 터너 | Jalin Turner | `ufc-turner` | 14.0 |
| NR | 체이스 후퍼 | Chase Hooper | `ufc-hooper` | 14.0 |
| NR | 구람 쿠타텔라제 | Guram Kutateladze | `ufc-kutateladze` | 13.7 |
| NR | 메이슨 존스 | Mason Jones | `ufc-mjones` | 13.7 |
| NR | 알렉산더 에르난데스 | Alexander Hernandez | `ufc-hernandez` | 13.7 |
| NR | 드라카 클로즈 | Drakkar Klose | `ufc-klose` | 13.6 |
| NR | 라파 가르시아 | Rafa Garcia | `ufc-rgarcia` | 13.6 |
| NR | 카우에 페르난데스 | Kaue Fernandes | `ufc-kfernandes` | 13.6 |
| NR | 디에고 페레이라 | Diego Ferreira | `ufc-ferreira` | 13.5 |
| NR | 마르켈 메데로스 | MarQuel Mederos | `ufc-mederos` | 13.5 |
| NR | 크리스 던컨 | Chris Duncan | `ufc-duncan` | 13.5 |
| NR | 테렌스 맥키니 | Terrance McKinney | `ufc-mckinney` | 13.5 |
| NR | 크리스 파디야 | Chris Padilla | `ufc-padilla` | 13.4 |
| NR | 트레이 오그덴 | Trey Ogden | `ufc-ogden` | 13.4 |
| NR | 티아고 모이세스 | Thiago Moises | `ufc-moises` | 13.4 |
| NR | 나스라트 하크파라스트 | Nasrat Haqparast | `ufc-haqparast` | 13.3 |
| NR | 다니엘 젤후버 | Daniel Zellhuber | `ufc-zellhuber` | 13.3 |
| NR | 룽주 | Rongzhu | `ufc-rongzhu` | 13.3 |
| NR | 엘비스 브레너 | Elves Brener | `ufc-brener` | 13.3 |
| NR | 볼라지 오키 | Bolaji Oki | `ufc-oki` | 13.2 |
| NR | 조던 레빗 | Jordan Leavitt | `ufc-leavitt` | 13.2 |
| NR | 랜스 깁슨 주니어 | Lance Gibson Jr. | `ufc-gibsonjr` | 13.1 |
| NR | 조아킴 실바 | Joaquim Silva | `ufc-jsilva` | 13.1 |
| NR | 찰리 캠벨 | Charlie Campbell | `ufc-campbell` | 13.1 |
| NR | 커트 홀로바 | Kurt Holobaugh | `ufc-holobaugh` | 13.1 |
| NR | 클라우디오 푸엘레스 | Claudio Puelles | `ufc-puelles` | 13.1 |
| NR | 나탄 레비 | Natan Levy | `ufc-levy` | 13.0 |
| NR | 맷 프레볼라 | Matt Frevola | `ufc-frevola` | 13.0 |
| NR | 마이클 존슨 | Michael Johnson | `ufc-mjohnson` | 12.9 |
| NR | 짐 밀러 | Jim Miller | `ufc-miller` | 12.9 |
| NR | 니콜라스 모타 | Nikolas Motta | `ufc-motta` | 12.4 |
| NR | 대리어스 플라워스 | Darrius Flowers | `ufc-flowers` | 12.4 |
| NR | 코디 스틸 | Kody Steele | `ufc-steele` | 12.2 |
| FA | 우스만 누르마고메도프 | Usman Nurmagomedov | `ufc-fa-usman` | 17.3 |
| FA | 알렉산드르 샤블리 | Alexandr Shabliy | `ufc-fa-shabliy` | 15.3 |
| FA | 카일 데이크 ★레슬링 | Kyle Dake | `ufc-fa-dake` | 14.6 |
| FA | 테렌스 크로포드 ★복싱 | Terence Crawford | `ufc-fa-crawford` | 14.6 |
| FA | 폴 휴즈 | Paul Hughes | `ufc-fa-hughes` | 14.6 |
| FA | 미카 갈바오 ★주짓수 | Mica Galvao | `ufc-fa-micagalvao` | 14.2 |
| FA | 저본타 데이비스 ★복싱 | Gervonta Davis | `ufc-fa-davis` | 14.1 |
| FA | 샤쿠르 스티븐슨 ★복싱 | Shakur Stevenson | `ufc-fa-stevenson` | 13.8 |

### 웰터급 (170 lb) · 66명 (현역 55 + FA 11) · `scripts/rosterWW.ts`

| 랭킹 | 한글 이름 | 영문 이름 | ID | OVR |
| --- | --- | --- | --- | --- |
| C | 이슬람 마카체프 | Islam Makhachev | `ufc-makhachev` | 17.3 |
| #1 | 카를로스 프라테스 | Carlos Prates | `ufc-prates` | 16.4 |
| #2 | 이안 마샤두 개리 | Ian Machado Garry | `ufc-garry` | 15.5 |
| #3 | 마이클 모랄레스 | Michael Morales | `ufc-morales` | 15.1 |
| #4 | 잭 델라 마달레나 | Jack Della Maddalena | `ufc-jdm` | 15.4 |
| #5 | 션 브래디 | Sean Brady | `ufc-brady` | 15.7 |
| #6 | 가브리엘 본핌 | Gabriel Bonfim | `ufc-bonfim` | 15.3 |
| #7 | 벨랄 무하마드 | Belal Muhammad | `ufc-belal` | 15.5 |
| #8 | 마이크 말롯 | Mike Malott | `ufc-malott` | 15.6 |
| #9 | 우로스 메디치 | Uroš Medić | `ufc-medic` | 14.4 |
| #10 | 케빈 홀랜드 | Kevin Holland | `ufc-holland` | 14.1 |
| #11 | 레온 에드워즈 | Leon Edwards | `ufc-ledwards` | 15.0 |
| #12 | 카마루 우스만 | Kamaru Usman | `ufc-kusman` | 14.8 |
| #13 | 호아킨 버클리 | Joaquin Buckley | `ufc-buckley` | 14.8 |
| #14 | 야로슬라프 아모소프 | Yaroslav Amosov | `ufc-amosov` | 15.6 |
| #15 | 자코베 스미스 | Jacobe Smith | `ufc-jsmith` | 15.3 |
| NR | 샤브카트 라흐모노프 | Shavkat Rakhmonov | `ufc-shavkat` | 16.8 |
| NR | 리나트 파흐레트디노프 | Rinat Fakhretdinov | `ufc-fakhretdinov` | 14.8 |
| NR | 스티븐 톰슨 | Stephen Thompson | `ufc-wonderboy` | 14.7 |
| NR | 닐 매그니 | Neil Magny | `ufc-magny` | 14.6 |
| NR | 브라이언 배틀 | Bryan Battle | `ufc-bbattle` | 14.6 |
| NR | 비센테 루케 | Vicente Luque | `ufc-luque` | 14.5 |
| NR | 대니얼 로드리게스 | Daniel Rodriguez | `ufc-drodriguez` | 14.4 |
| NR | 제프 닐 | Geoff Neal | `ufc-neal` | 14.4 |
| NR | 콜비 코빙턴 | Colby Covington | `ufc-covington` | 14.4 |
| NR | 길버트 번스 | Gilbert Burns | `ufc-burns` | 14.2 |
| NR | 누르술톤 루지보에프 | Nursulton Ruziboev | `ufc-ruziboev` | 14.2 |
| NR | 제이크 매튜스 | Jake Matthews | `ufc-jmatthews` | 14.2 |
| NR | 타히르 압둘라예프 | Tahir Abdullaev | `ufc-abdullaev` | 14.2 |
| NR | 고석현 | Seokhyeon Ko | `ufc-seokhyeonko` | 14.1 |
| NR | 랜디 브라운 | Randy Brown | `ufc-rbrown` | 14.1 |
| NR | 엘리제우 잘레스키 | Elizeu Zaleski dos Santos | `ufc-zaleski` | 13.9 |
| NR | 케빈 주세 | Kevin Jousset | `ufc-jousset` | 13.7 |
| NR | 템바 고림보 | Themba Gorimbo | `ufc-gorimbo` | 13.7 |
| NR | 카오스 윌리엄스 | Khaos Williams | `ufc-khaos` | 13.6 |
| NR | 산티아고 폰지니비오 | Santiago Ponzinibbio | `ufc-ponzinibbio` | 13.5 |
| NR | 알렉스 모로노 | Alex Morono | `ufc-morono` | 13.5 |
| NR | 제러마이아 웰스 | Jeremiah Wells | `ufc-jwells` | 13.5 |
| NR | 마이클 키에사 | Michael Chiesa | `ufc-chiesa` | 13.4 |
| NR | 무니르 라제즈 | Mounir Lazzez | `ufc-lazzez` | 13.4 |
| NR | 바실 하페즈 | Bassil Hafez | `ufc-hafez` | 13.4 |
| NR | 조시아 해럴 | Josiah Harrell | `ufc-harrell` | 13.4 |
| NR | 칼스턴 해리스 | Carlston Harris | `ufc-charris` | 13.4 |
| NR | 니콜라스 달비 | Nicolas Dalby | `ufc-dalby` | 13.3 |
| NR | 샘 패터슨 | Sam Patterson | `ufc-spatterson` | 13.3 |
| NR | 찰스 라드케 | Charles Radtke | `ufc-radtke` | 13.3 |
| NR | 라미즈 브라히마이 | Ramiz Brahimaj | `ufc-brahimaj` | 13.2 |
| NR | 무슬림 살리호프 | Muslim Salikhov | `ufc-salikhov` | 13.2 |
| NR | 오반 엘리엇 | Oban Elliott | `ufc-oelliott` | 13.2 |
| NR | 필립 로우 | Philip Rowe | `ufc-rowe` | 13.1 |
| NR | 아부바카르 누르마고메도프 | Abubakar Nurmagomedov | `ufc-abubakar` | 13.0 |
| NR | 조르덴 산토스 | Djorden Santos | `ufc-djsantos` | 12.9 |
| NR | 트레이 워터스 | Trey Waters | `ufc-twaters` | 12.9 |
| NR | 리징량 | Li Jingliang | `ufc-lijingliang` | 12.8 |
| NR | 프레스턴 파슨스 | Preston Parsons | `ufc-pparsons` | 12.4 |
| FA | 샤밀 무사예프 | Shamil Musaev | `ufc-fa-musaev` | 15.5 |
| FA | 카넬로 알바레즈 ★복싱 | Canelo Alvarez | `ufc-fa-canelo` | 15.0 |
| FA | 드미트리 비볼 ★복싱 | Dmitry Bivol | `ufc-fa-bivol` | 14.6 |
| FA | 제이슨 잭슨 | Jason Jackson | `ufc-fa-jjackson` | 14.5 |
| FA | 고든 라이언 ★주짓수 | Gordon Ryan | `ufc-fa-gordonryan` | 14.4 |
| FA | 조던 버로우즈 ★레슬링 | Jordan Burroughs | `ufc-fa-burroughs` | 14.4 |
| FA | 친기즈 알라조프 ★킥복싱 | Chingiz Allazov | `ufc-fa-allazov` | 14.3 |
| FA | 레이 쿠퍼 3세 | Ray Cooper III | `ufc-fa-cooper` | 13.5 |
| FA | 마고메드 마고메드케리모프 | Magomed Magomedkerimov | `ufc-fa-magomedkerimov` | 13.4 |
| FA | 로건 스토리 | Logan Storley | `ufc-fa-storley` | 13.3 |
| FA | 안드레이 코레시코프 | Andrey Koreshkov | `ufc-fa-koreshkov` | 13.1 |
