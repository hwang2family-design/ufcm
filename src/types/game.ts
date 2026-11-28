/**
 * MMA Promoter AI — 핵심 데이터 스키마
 *
 * 이 파일은 게임 전체(로스터, 매치 엔진, 재무, 미디어/AI, 스토어, 세이브)가
 * 공유하는 타입을 정의합니다. 수치 계산은 순수 TS 엔진이, 서사는 LLM이 담당한다는
 * 원칙에 따라 "엔진 입력/출력"과 "AI 요청/응답" 타입을 분리해 두었습니다.
 */

// ─────────────────────────────────────────────────────────────
// 0. 공통 유틸 타입
// ─────────────────────────────────────────────────────────────

/** 고유 ID (예: "lw-001", "evt-0007") */
export type ID = string;

/** 게임 내 주차. 1주차부터 시작 */
export type Week = number;

/** 달러 단위 금액 (정수) */
export type Money = number;

/** 1~100 범위 수치 (인기도, 사기, 평판 등). 능력치는 Stat20(1~20) */
export type Rating = number;

// ─────────────────────────────────────────────────────────────
// 1. 파이터 & 로스터
// ─────────────────────────────────────────────────────────────

/** 운영 체급: 페더급(145 lb) · 라이트급(155 lb) · 웰터급(170 lb). 헬퍼는 src/game/weightClass.ts */
export type WeightClass = 'FEATHERWEIGHT' | 'LIGHTWEIGHT' | 'WELTERWEIGHT';

export type FightingStyle = 'STRIKER' | 'WRESTLER' | 'BJJ_SPECIALIST' | 'ALL_ROUNDER';

export type Personality = 'TRASH_TALKER' | 'GENTLEMAN' | 'VILLAIN' | 'VETERAN';

/** 선수 출신 구분 */
/**
 * 타 종목 월드클래스 스페셜리스트. 주특기 핵심 스탯(SPECIALIST_INFO[tag].core)에 한해 21~25(초월 등급)까지 가질 수 있습니다.
 */
export type SpecialistTag = 'WORLD_BOXING' | 'OLYMPIC_WRESTLING' | 'ADCC_GRAPPLING' | 'KICKBOXING_CHAMP';

export type FighterOrigin =
  | 'HOMEGROWN'
  | 'RIVAL_MMA'
  | 'CROSSOVER_BOXING'
  | 'CROSSOVER_WRESTLING';

export type FighterStatus =
  | 'ACTIVE' // 소속, 출전 가능
  | 'INJURED' // 부상으로 이탈
  | 'SUSPENDED' // 징계 (계체 실패 반복, 약물 등)
  | 'FREE_AGENT' // FA 시장 (미계약)
  | 'NEGOTIATING' // 계약 경기 소진 → 재계약 협상 중 (출전 불가, 랭킹 유지)
  | 'RETIREMENT_PENDING' // 은퇴 의사 표명 → 프로모터 결정 대기 (출전 불가, 랭킹 유지)
  | 'RETIRED';

/** 훈련 캠프 집중 과제 */
export type TrainingFocus = 'BALANCED' | 'STRIKING_DEFENSE' | 'TAKEDOWN_DEFENSE' | 'GROUND_GAME' | 'CONDITIONING';

/**
 * 1~20 정수 능력치 (FM 스타일). 엔진 내부에서는 ×5 해서 5~100으로 환산해 계산.
 * 스페셜리스트(specialistTag)의 주특기 핵심 스탯만 21~25(초월 등급)까지 허용되며, 엔진은 20 초과분을 지수 가중해 환산합니다.
 */
export type Stat20 = number;

/** 타격 (11) */
export interface StrikingStats {
  boxing: Stat20; // 펀치 기술·정확도
  combinations: Stat20; // 연타 (한 번에 던지는 펀치 수)
  kicking: Stat20; // 킥 기술
  bodyWork: Stat20; // 바디 공략 (상대 체력 상한 삭감)
  clinchStriking: Stat20; // 클린치 타격 (니킥·엘보·더티 복싱)
  groundAndPound: Stat20; // 파운딩
  punchPower: Stat20; // 펀치 파워
  kickPower: Stat20; // 킥 파워
  headMovement: Stat20; // 머리 회피
  blocking: Stat20; // 가드·블로킹
  counterStriking: Stat20; // 카운터 (회피 직후 반격)
}

/** 그래플링 (11) */
export interface GrapplingStats {
  takedownOffense: Stat20;
  takedownDefense: Stat20;
  chainWrestling: Stat20; // 실패한 태클을 이어가는 연계 레슬링
  clinchControl: Stat20;
  cageEscape: Stat20; // 케이지·클린치·하위 포지션 탈출
  topControl: Stat20;
  guardPassing: Stat20;
  guardPlay: Stat20; // 하위 포지션 가드 (스윕·방어)
  scrambling: Stat20; // 스크램블 (일어나기·포지션 전환)
  submissionOffense: Stat20;
  submissionDefense: Stat20;
}

/** 멘탈 (11) */
export interface MentalStats {
  aggression: Stat20; // 공격 성향 (주도권, 경기 재미)
  composure: Stat20; // 침착함 (위기 생존)
  fightIQ: Stat20; // 경기 운영 (유리한 전술 선택)
  distanceControl: Stat20; // 거리 조절
  heart: Stat20; // 투지 (다운·서브미션 위기 생존, 역전)
  adaptability: Stat20; // 적응력 (2라운드 이후 보정)
  killerInstinct: Stat20; // 결정력 (그로기 상대 마무리)
  paceControl: Stat20; // 페이스 조절 (5라운드 체력 분배)
  discipline: Stat20; // 규율 (게임 플랜 유지)
  feinting: Stat20; // 페인트 (헛스윙 유도)
  showmanship: Stat20; // 쇼맨십 (경기 재미, 미디어 Hype)
}

/** 피지컬 (11) */
export interface PhysicalAttributes {
  footwork: Stat20;
  handSpeed: Stat20;
  explosiveness: Stat20;
  strength: Stat20;
  cardio: Stat20;
  chin: Stat20; // 안면 맷집
  bodyDurability: Stat20; // 몸통 맷집
  legDurability: Stat20; // 다리 맷집 (카프킥 내성)
  flexibility: Stat20; // 유연성 (서브미션 방어)
  weightCut: Stat20; // 감량 능력 (계체 실패 확률)
  naturalFitness: Stat20; // 타고난 몸 관리 (부상 회복, 노쇠 속도)
}

/** 44개 가시 스탯. UI에 항상 정확히 공개 */
export interface FighterStats {
  striking: StrikingStats;
  grappling: GrapplingStats;
  mental: MentalStats;
  physical: PhysicalAttributes;
}

export type StatArea = keyof FighterStats;
export type StatKey = keyof StrikingStats | keyof GrapplingStats | keyof MentalStats | keyof PhysicalAttributes;

/** 히든 스탯 6개 (1~20). 스카우팅 후에만 UI에 공개 */
export interface HiddenStats {
  consistency: Stat20; // 기복 (경기 당일 컨디션 변동)
  importantMatches: Stat20; // 큰 경기 강심장 (메인·타이틀전 보정)
  injuryProneness: Stat20; // 부상 빈도 (높을수록 잘 다침)
  dirtiness: Stat20; // 반칙 성향
  mmaTranslation: Stat20; // 타 종목 기술의 MMA 적응력 (크로스오버 성장 속도)
  ambition: Stat20; // 야망 (성장 속도)
}

export type HiddenStatKey = keyof HiddenStats;

/** 선호 플레이 (FM의 Player Traits) */
export type FighterTrait =
  | 'CALF_KICK_SPECIALIST'
  | 'PHONE_BOOTH_BRAWLER'
  | 'FIRST_ROUND_BLITZ'
  | 'LEG_LOCK_HUNTER'
  | 'LEVEL_CHANGE_OVERHAND'
  | 'BRAWL_WHEN_TIRED'
  | 'CLINCH_MAULER'
  | 'COUNTER_SNIPER';

export interface FighterPhysical {
  heightCm: number;
  reachCm: number;
  stance: 'ORTHODOX' | 'SOUTHPAW' | 'SWITCH';
}

/** MMA 전적 */
export interface FightRecord {
  wins: number;
  losses: number;
  draws: number;
  koWins: number;
  submissionWins: number;
  decisionWins: number;
  /** 양수 = 연승, 음수 = 연패, 0 = 없음 */
  streak: number;
}

/** 타 종목/타 단체 경력 (크로스오버, 타 단체 챔피언용) */
export interface ExternalCareer {
  sport: 'MMA' | 'BOXING' | 'WRESTLING';
  organization: string; // 가상 단체명
  title: string; // 예: "ECF 라이트급 챔피언", "올림픽 금메달"
  wins: number;
  losses: number;
  draws: number;
  note?: string;
}

/** 계약 조건. FA 선수의 경우 "요구 조건"으로 사용 */
export interface FighterContract {
  /** 기본 파이트머니 (출전 시 지급) */
  fightMoney: Money;
  /** 승리 수당 */
  winBonus: Money;
  /** PPV 러닝개런티 (PPV 순매출 대비 %, 0이면 없음) */
  ppvSharePercent: number;
  /** 계약 잔여 경기 수 */
  fightsRemaining: number;
  /** 서명 보너스 (영입 시 1회 지급) */
  signingBonus: Money;
  /** 메인 카드 출전 보장 경기 수 (남은 보장분). 프릴림에 배정되면 사기 하락 */
  mainCardGuarantee?: number;
}

/** 협상 테이블 진행 기록 (결렬 3회면 협상 종료) */
export interface NegotiationTrack {
  attempts: number;
  week: Week;
  /** FA 협상 결렬 후 다시 협상할 수 있는 주차 */
  lockedUntil?: Week;
}

export interface InjuryInfo {
  description: string;
  weeksOut: number;
  /** 부상 발생 주차 */
  sinceWeek: Week;
}

/** 스카우팅 정보. 44개 가시 스탯은 항상 공개, isScouted는 히든 스탯 6개와 스카우트 총평 공개 여부 */
export interface ScoutingInfo {
  isScouted: boolean;
  /** 스카우팅 비용 */
  scoutingCost: Money;
}

export interface Fighter {
  id: ID;
  name: string; // 영문/로마자 표기
  nameKo: string; // 한글 표기
  nickname: string;
  nationality: string; // ISO 3166-1 alpha-3 (예: "KOR")
  age: number;
  weightClass: WeightClass;
  style: FightingStyle;
  personality: Personality;
  origin: FighterOrigin;
  /** 타 종목 월드클래스 스페셜리스트 종목. 있으면 주특기 핵심 스탯이 21~25(초월)까지 가능 */
  specialistTag?: SpecialistTag;

  /** 44개 가시 스탯 (1~20, 스페셜리스트 핵심 스탯은 1~25) */
  stats: FighterStats;
  /** 히든 스탯 6개 (1~20). 엔진은 항상 사용, UI는 스카우팅 후 공개 */
  hiddenStats: HiddenStats;
  /** 선호 플레이 */
  traits: FighterTrait[];
  /** 성장 한계: 44개 스탯 평균이 도달할 수 있는 최대치 (1~20) */
  potential: Stat20;
  /** 훈련 캠프 집중 과제 (없으면 BALANCED) */
  trainingFocus?: TrainingFocus;
  /** 주간 훈련 누적치 (스탯별, 1.0이 쌓이면 +1) */
  trainingProgress?: Partial<Record<StatKey, number>>;
  physical: FighterPhysical;

  popularity: Rating; // 대중적 인지도
  morale: Rating; // 사기 (불만 이벤트, 협상 태도에 영향)

  /** 0 = 챔피언, 1~15 = 랭킹, null = 랭킹 외(또는 FA) */
  rank: number | null;
  record: FightRecord;
  externalCareer?: ExternalCareer;

  /** 다른 선수 ID → 원한 수치(0~100). 높을수록 대진 시 기본 Hype 상승 */
  rivalries: Record<ID, number>;

  contract: FighterContract;
  status: FighterStatus;
  injury: InjuryInfo | null;
  scouting: ScoutingInfo;

  /** 마지막 경기 주차 (휴식 기간 계산용, 0 이하 = 게임 시작 전) */
  lastFightWeek: Week | null;
  /** 우리 단체와 계약한 주차 (장기 미출전 계산용, 처음부터 소속이면 없음) */
  joinedWeek?: Week;

  /** 모드용 이미지 경로 (public/ 기준 상대 경로 또는 URL) */
  imagePath?: string;
  /** AI 페르소나 프롬프트에 들어갈 짧은 소개 */
  bio: string;
  /** 트래시토크/인터뷰 생성용 말버릇·특징 키워드 */
  personaTags?: string[];
  /** 진행 중인 협상 테이블 기록 */
  negotiation?: NegotiationTrack;
  /** 은퇴 고민·설득 기록 */
  retirement?: RetirementInfo;
  /** 플레이어가 인게임 에디터로 만들었거나 수정한 선수 */
  edited?: boolean;
  /** 등용문 프로그램 출신 (DWCS · Road to UFC · TUF) */
  programOrigin?: ProgramKind;
  /** 현재 보유 중인 챔피언 벨트 (더블 챔피언이면 2개). 주 체급 벨트는 rank 0과 항상 일치 */
  titles: WeightClass[];
  /** 잡힌 경기를 마친 뒤 옮길 체급 (계체 실패 월장 결정) */
  pendingWeightClass?: WeightClass;
  /** 누적 계체 실패 횟수 (2회 이상이면 상위 체급 월장 권고) */
  weightCutMisses: number;
}

/** 은퇴 의사 표명 / 설득 결과 */
export interface RetirementInfo {
  /** 은퇴를 선언한 주차 (RETIREMENT_PENDING 동안) */
  declaredWeek?: Week;
  /** 은퇴 사유 (사람이 읽는 문장) */
  reason?: string;
  /** 설득 시도 횟수 */
  persuaded?: number;
  /** 고별전 약속: 다음 경기 후 명예 은퇴 */
  farewellFight?: boolean;
  /** 은퇴 권유를 거절한 주차 (사기 하락 후 한동안 재권유 불가) */
  refusedAdviceWeek?: Week;
}

/** 로스터 JSON 파일(기본 데이터 및 커스텀 모드)의 최상위 구조 */
export interface RosterFile {
  schemaVersion: number;
  name: string; // 예: "UFA 라이트급 기본 로스터"
  author?: string;
  organization: OrganizationInfo;
  weightClass: WeightClass;
  /** 여러 체급 로스터면 포함된 체급 목록 (없으면 weightClass 하나) */
  weightClasses?: WeightClass[];
  fighters: Fighter[];
  /** 외부 이미지 리소스 베이스 경로 (모드용) */
  imageBasePath?: string;
}

export interface OrganizationInfo {
  name: string; // 예: "Ultimate Fighting Alliance"
  shortName: string; // 예: "UFA"
}

// ─────────────────────────────────────────────────────────────
// 2. 매치메이킹 & 대회 편성
// ─────────────────────────────────────────────────────────────

/** 메인 카드 5경기(메인·코메인·메인카드 3) + 프릴림 */
export type BoutSlot = 'MAIN_EVENT' | 'CO_MAIN_EVENT' | 'MAIN_CARD' | 'PRELIM';

/** 대회 등급: 넘버링 PPV(10경기, PPV 판매) / 파이트 나이트(8경기, 고정 중계권료) */
export type EventTier = 'NUMBERED_PPV' | 'FIGHT_NIGHT';

export interface Bout {
  id: ID;
  slot: BoutSlot;
  /** 카드 내 순서 (0 = 메인 이벤트) */
  order: number;
  fighterAId: ID;
  fighterBId: ID;
  isTitleFight: boolean;
  /** 메인/타이틀전 = 5, 그 외 = 3 */
  rounds: 3 | 5;
  /** 긴급 대체 선수가 투입된 경기 */
  isShortNotice: boolean;
  /** 긴급 대체로 들어온 선수 (준비 부족으로 체력 페널티) */
  shortNoticeFighterId?: ID;
  /** 경기 개별 기본 Hype (라이벌, 인기도, 랭킹 기반) */
  baseHype: number;
  /** 선수 경기 요청을 수락해 성사된 경기의 팬 기대 보너스 (Hype +4) */
  requestBonus?: number;
  /** 최근 50주 안의 재대결 (팬 피로도 Hype 페널티) */
  rematchPenalty?: number;
  /** 샌드박스 [드림 매치 강제 성사]: 랭킹·계약·회복 기간을 무시하고 잡은 경기 */
  dreamMatch?: boolean;
  /** 이 경기가 치러지는 체급 (슈퍼파이트·드림 매치는 무거운 쪽 체급) */
  weightClass: WeightClass;
  /** 인접 체급 챔피언끼리의 더블 챔피언 결정 슈퍼파이트 (Hype +20, PPV +25%) */
  isSuperfight?: boolean;
  /** 잠정 타이틀전: 정규 챔피언 장기 부상·타 체급 슈퍼파이트·28주 미방어 시 Top 1~4위 컨텐더끼리 */
  isInterimTitle?: boolean;
  /** 정규 챔피언(C) vs 잠정 챔피언(IC) 통합 타이틀전 (Hype +18, PPV +20%) */
  isUnification?: boolean;
  briefing?: MatchmakerBriefing;
  result?: FightResult;
  /** 경기 중계 & SNS 반응 (AI 또는 템플릿) */
  commentary?: CommentaryResult;
  status: 'SCHEDULED' | 'CANCELLED' | 'COMPLETED';
}

/** AI 수석 매치메이커 브리핑 (상성 분석은 엔진, 문장은 AI/템플릿) */
export interface MatchmakerBriefing {
  /** -100(A 극불리) ~ +100(A 극유리) */
  styleEdge: number;
  /** 엔진 기준 A 승리 확률 (0~1) */
  winProbabilityA: number;
  /** 졸전 위험도 (0~100) */
  boringRisk: number;
  /** 피니시 가능성 (0~100) */
  finishChance: number;
  /** 보호 육성 관점의 위험 경고 (예: "복서 vs 레슬러: 데뷔전 대참사 위험") */
  warnings: string[];
  advice: string;
  source: 'AI' | 'TEMPLATE';
}

export type EventStatus =
  | 'PLANNING' // 대진 편성 중
  | 'ANNOUNCED' // 대진 확정
  | 'MEDIA_DONE' // 미디어데이 종료
  | 'FIGHT_WEEK' // 대회 주간 (돌발 변수 발생 구간)
  | 'LIVE' // 대회 진행 중
  | 'COMPLETED';

export interface Venue {
  id: ID;
  name: string;
  city: string;
  capacity: number;
  rentalCost: Money;
  /** 기본 티켓 평균 단가 */
  baseTicketPrice: Money;
  prestigeRequired: Rating;
}

export interface FightEvent {
  id: ID;
  name: string; // 예: "UFA 12: Steppe Wolf vs Showtime"
  week: Week; // 대회 개최 주차
  venueId: ID;
  status: EventStatus;
  /** 대회 등급 (넘버링 PPV 10경기 / 파이트 나이트 8경기) */
  tier: EventTier;
  /** 메인 1, 코메인 1, 메인카드 3, 프릴림 5(PPV) 또는 3(파이트 나이트) */
  bouts: Bout[];
  ppvPrice: Money;
  ticketPrice: Money;
  hype: HypeBreakdown;
  mediaDay?: MediaDayResult;
  incidents: FightWeekIncident[];
  financials?: EventFinancials;
  /** 생중계 중 프로모터가 선언한 즉석 피니시 보너스 (대회당 1회) */
  liveFinishBonus?: { boutId: ID; fromRound: number; coveredBoutIds: ID[]; amount: Money };
  /** 관전 모드: DETAILED = 라운드 인터미션 정지, AUTO = 자동 진행 (기본: 메인 카드 DETAILED, 프릴림 AUTO) */
  viewModes?: Record<ID, ViewMode>;
  /** 프로모터가 직접 고른 오늘 밤의 보너스 (수여식 완료) */
  bonusesAwarded?: boolean;
  /** 등용문 특별 경기 (Road to UFC 토너먼트·TUF 결승을 파이트 나이트 프릴림에서 진행) */
  programBouts?: ProgramBout[];
}

export type ViewMode = 'DETAILED' | 'AUTO';

/** 대회 사전 흥행도 구성 */
export interface HypeBreakdown {
  /** 경기별 baseHype 합산 기반 */
  matchups: number;
  /** 라이벌리 보너스 */
  rivalry: number;
  /** 타이틀전/슈퍼스타 데뷔 보너스 */
  starPower: number;
  /** 미디어데이 보너스 (+5 ~ +25) */
  mediaDay: number;
  /** 선수 경기 요청 수락 보너스 */
  requests?: number;
  /** 대진 변경, 부상, 재대결 피로도 등으로 인한 감소 */
  penalties: number;
  /** 최종 Hype (0~100) */
  total: number;
}

// ─────────────────────────────────────────────────────────────
// 3. 돌발 변수 (대회 1주 전)
// ─────────────────────────────────────────────────────────────

export type IncidentType = 'INJURY' | 'MISSED_WEIGHT';

export type IncidentResolution =
  | 'PENDING'
  | 'SHORT_NOTICE_REPLACEMENT'
  | 'CATCHWEIGHT' // 계체 실패 시 벌금 부과 후 강행
  | 'BOUT_CANCELLED';

export interface FightWeekIncident {
  id: ID;
  type: IncidentType;
  boutId: ID;
  fighterId: ID;
  description: string;
  resolution: IncidentResolution;
  replacementFighterId?: ID;
  /** 계체 실패 벌금 (파이트머니 % 몰수) */
  finePercent?: number;
  hypePenalty: number;
}

// ─────────────────────────────────────────────────────────────
// 4. 매치 시뮬레이션 엔진 (가변 시계 · 국면 기반)
// ─────────────────────────────────────────────────────────────

export type FightPosition = 'STANDING' | 'CLINCH' | 'GROUND';

export type BodyTarget = 'HEAD' | 'BODY' | 'LEG';

export type FinishMethod = 'KO_TKO' | 'SUBMISSION' | 'DECISION' | 'DRAW' | 'NO_CONTEST';

export type DecisionType = 'UNANIMOUS' | 'SPLIT' | 'MAJORITY';

export type TurnActionType =
  | 'STRIKE'
  | 'POWER_STRIKE'
  | 'KICK'
  | 'TAKEDOWN_ATTEMPT'
  | 'TAKEDOWN_DEFENDED'
  | 'CLINCH_ENTRY'
  | 'CLINCH_BREAK'
  | 'GROUND_AND_POUND'
  | 'SUBMISSION_ATTEMPT'
  | 'SUBMISSION_ESCAPE'
  | 'SWEEP'
  | 'STAND_UP'
  | 'KNOCKDOWN'
  | 'FEINT'
  | 'IDLE';

/** 경기 중 선수 상태 (엔진 내부 + 리플레이용) */
export interface FighterFightState {
  fighterId: ID;
  /** 부위별 누적 데미지 (0~100, 높을수록 위험) */
  damage: Record<BodyTarget, number>;
  /** 현재 체력 (0~100) */
  stamina: number;
  knockdowns: number;
}

/** 경기 국면: 국면마다 흐르는 시간이 다름 */
export type FightPhase = 'RANGE_FEINT' | 'STRIKING_EXCHANGE' | 'CAGE_CLINCH' | 'TAKEDOWN_SCRAMBLE' | 'GROUND_BATTLE';

/** 생중계 HUD용 선수 누적 기록 */
export interface LiveCornerStats {
  sigHead: number;
  sigBody: number;
  sigLeg: number;
  sigAttempted: number;
  takedowns: number;
  takedownAttempts: number;
  controlSec: number;
  knockdowns: number;
  /** 부위별 누적 데미지 (0~200) */
  damage: Record<BodyTarget, number>;
  stamina: number;
  /** 출혈 단계 0~3 (3이면 닥터 체크) */
  cut: number;
}

/** 국면이 끝난 시점의 스냅샷 (생중계 HUD) */
export interface PhaseSnapshot {
  /** 라운드 남은 시간 (300 → 0) */
  clock: number;
  a: LiveCornerStats;
  b: LiveCornerStats;
  /** A의 실시간 승리 확률 (라이브 배당률) */
  probA: number;
  /** 이 국면이 관중 열기에 준 변화 */
  heat: number;
}

/** 엔진 기록 한 줄 (국면 안의 한 동작) */
export interface TurnLog {
  round: number;
  /** 라운드 내 국면 번호 (1부터) */
  turn: number;
  /** 라운드 내 경과 시간(초) */
  elapsedSec: number;
  position: FightPosition;
  attackerId: ID | null;
  action: TurnActionType;
  target?: BodyTarget;
  landed: boolean;
  damageDealt: number;
  /** 엔진이 생성한 짧은 사실 서술 (LLM 입력용) */
  description: string;
  /** 하이라이트로 LLM에 넘길 핵심 순간 여부 */
  isKeyMoment: boolean;
  /** 이 기록이 속한 국면 */
  phase?: FightPhase;
  /** 국면의 마지막 기록에만: 국면 길이(초) */
  durationSec?: number;
  /** 중계 피드에 띄울 만한 장면 (탐색전·단순 컨트롤은 false) */
  highlight?: boolean;
  /** 국면의 마지막 기록에만: HUD 스냅샷 */
  snap?: PhaseSnapshot;
}

export interface FightStatLine {
  fighterId: ID;
  significantStrikesLanded: number;
  significantStrikesAttempted: number;
  strikesByTarget: Record<BodyTarget, number>;
  takedownsLanded: number;
  takedownsAttempted: number;
  submissionAttempts: number;
  knockdowns: number;
  controlTimeSec: number;
}

/** 심판 1인의 라운드 채점 (10-9 시스템) */
export interface RoundScore {
  round: number;
  judge: 1 | 2 | 3;
  scoreA: number;
  scoreB: number;
}

export type KeyMomentType =
  | 'KNOCKDOWN'
  | 'BIG_STRIKE'
  | 'SUBMISSION_DANGER'
  | 'TAKEDOWN'
  | 'COMEBACK'
  | 'FINISH'
  | 'ROUND_END'
  | 'CUT'
  | 'DEDUCTION'
  | 'DESPERATION_SURGE';

export interface KeyMoment {
  round: number;
  elapsedSec: number;
  type: KeyMomentType;
  fighterId: ID;
  description: string;
}

export interface FightResult {
  boutId: ID;
  winnerId: ID | null; // 무승부/노콘테스트 시 null
  loserId: ID | null;
  method: FinishMethod;
  decisionType?: DecisionType;
  /** 예: "Rear-Naked Choke", "Punches", "Head Kick" */
  methodDetail?: string;
  endRound: number;
  /** 종료 라운드 내 경과 시간(초) */
  endTimeSec: number;
  scorecards: RoundScore[];
  stats: [FightStatLine, FightStatLine];
  /** 경기 퀄리티 (1~100). 80↑ 명경기, 40↓ 졸전 */
  qualityScore: number;
  isFightOfTheNight: boolean;
  isPerformanceOfTheNight: boolean;
  keyMoments: KeyMoment[];
  /** 전체 턴 로그 (리플레이/실시간 연출용, 저장 시 생략 가능) */
  turnLogs?: TurnLog[];
  /** 레퍼리가 아닌 닥터 스톱 (팔꿈치 컷 출혈) */
  stoppage?: 'TKO_DOCTOR_STOPPAGE';
  /** 반칙 감점 기록 */
  deductions?: Array<{ fighterId: ID; round: number; foul: string }>;
  /** 세컨드 승부수 발동 기록 */
  surges?: Array<{ fighterId: ID; round: number }>;
  /** 프로모터 즉석 피니시 보너스가 적용된 시작 라운드 */
  finishBonusFromRound?: number;
  /** 경기 전 A 승리 확률 (오프닝 배당률) */
  preFightProbA?: number;
  /** 엔진 재현용 시드 */
  seed: number;
}

/** 스타일 상성 테이블: 공격 스타일 → 방어 스타일 → 보정치(-20~+20) */
export type StyleMatchupTable = Record<FightingStyle, Record<FightingStyle, number>>;

// ─────────────────────────────────────────────────────────────
// 5. 랭킹
// ─────────────────────────────────────────────────────────────

export interface RankingChange {
  fighterId: ID;
  previousRank: number | null;
  newRank: number | null;
  reason:
    | 'WIN'
    | 'LOSS'
    | 'DRAW'
    | 'TITLE_WON'
    | 'TITLE_LOST'
    | 'TITLE_DEFENDED'
    | 'SHIFTED' // 다른 경기 결과로 밀리거나 올라감
    | 'INACTIVITY'
    | 'SIGNED'
    | 'RELEASED';
  eventId?: ID;
}

// ─────────────────────────────────────────────────────────────
// 6. 재무 & 단체 위상
// ─────────────────────────────────────────────────────────────

export interface EventRevenue {
  /** 파이트 나이트 고정 중계권료 (PPV 대회는 0) */
  broadcast?: Money;
  ppv: Money;
  ppvBuys: number;
  tickets: Money;
  ticketsSold: number;
  sponsorship: Money;
}

export interface EventExpenses {
  fightPurses: Money; // 기본 파이트머니
  winBonuses: Money;
  ppvRoyalties: Money; // PPV 러닝개런티
  performanceBonuses: Money; // FOTN, POTN 보너스
  venueRental: Money; // 대관료
  production: Money; // 중계/운영비
}

/** 선수별 정산 내역 (정산 영수증 표시용) */
export interface FighterPayout {
  fighterId: ID;
  boutId: ID;
  fightMoney: Money;
  winBonus: Money;
  ppvRoyalty: Money;
  performanceBonus: Money;
  total: Money;
}

export interface EventFinancials {
  eventId: ID;
  payouts: FighterPayout[];
  revenue: EventRevenue;
  expenses: EventExpenses;
  totalRevenue: Money;
  totalExpenses: Money;
  netProfit: Money;
  prestigeChange: number;
  /** 정산 영수증용 메모 */
  notes: string[];
}

export type LedgerCategory =
  | 'EVENT_REVENUE'
  | 'EVENT_EXPENSE'
  | 'SIGNING_BONUS'
  | 'SCOUTING'
  | 'SPONSORSHIP'
  | 'WEEKLY_OVERHEAD'
  | 'STAFF_SALARY'
  | 'FINE_INCOME'
  | 'OTHER';

export interface LedgerEntry {
  id: ID;
  week: Week;
  category: LedgerCategory;
  /** 양수 = 수입, 음수 = 지출 */
  amount: Money;
  description: string;
  relatedId?: ID;
}

export interface Sponsor {
  id: ID;
  name: string;
  perEventPayment: Money;
  minPrestige: Rating;
  contractWeeksRemaining: number;
}

/** 우리 단체 (플레이어) */
export interface Promotion {
  name: string;
  shortName: string;
  funds: Money;
  /** 단체 평판 (0~100, 목표 100) */
  prestige: Rating;
  /** OTT 독점 중계권 협상 진척도 (0~100) */
  ottDealProgress: number;
  sponsors: Sponsor[];
  /** 주간 고정비 (사무실, 스태프 등) */
  weeklyOverhead: Money;
  eventsHeld: number;
  /** 퍼포먼스 인스티튜트 시설 레벨 (1~5) */
  facilities?: Facilities;
}

/** 퍼포먼스 인스티튜트(PI) 시설 투자: 훈련·성장 / 부상 예방·회복 / 글로벌 마케팅 */
export interface Facilities {
  training: number;
  medical: number;
  marketing: number;
}
export type FacilityKey = keyof Facilities;

// ─────────────────────────────────────────────────────────────
// 7. 받은편지함 (Inbox) & 의사결정
// ─────────────────────────────────────────────────────────────

export type InboxCategory =
  | 'INJURY' // 부상 속보
  | 'CALLOUT' // 선수 콜아웃
  | 'AGENT_DEMAND' // 에이전트 요구 (재계약, 연봉 인상)
  | 'FA_NEWS' // FA 시장 속보
  | 'ROSTER_UNREST' // 외부 영입에 대한 기존 랭커 불만
  | 'FIGHT_WEEK' // 부상 이탈/계체 실패 등 긴급 결정
  | 'FINANCE' // 정산, 자금 경고
  | 'MEDIA' // 미디어/SNS 화제
  | 'TRAINING' // 훈련 캠프 리포트
  | 'CONTENDER_SERIES' // 신인 발굴 · 은퇴 등 시즌 순환
  | 'STAFF' // 경영진·스태프 (계약 만료, 자동 위임 보고)
  | 'RETIREMENT' // 은퇴 의사 표명·설득
  | 'PROGRAMS' // DWCS · Road to UFC · TUF
  | 'AWARDS' // 연말 어워드
  | 'SYSTEM';

/** 선택지가 게임 상태에 미치는 효과 (스토어가 해석) */
export type InboxEffect =
  | { type: 'FUNDS'; amount: Money }
  | { type: 'PRESTIGE'; amount: number }
  | { type: 'MORALE'; fighterId: ID; amount: number }
  | { type: 'POPULARITY'; fighterId: ID; amount: number }
  | { type: 'RIVALRY'; fighterId: ID; targetId: ID; amount: number }
  | { type: 'CONTRACT'; fighterId: ID; changes: Partial<FighterContract> }
  | { type: 'RELEASE_FIGHTER'; fighterId: ID }
  /** 재계약 성사: 조건 반영 후 출전 가능 상태로 복귀 */
  | { type: 'RENEW_CONTRACT'; fighterId: ID; changes: Partial<FighterContract> }
  /** 절충안 제시: successChance 확률로 성사, 실패하면 FA 시장으로 */
  | { type: 'COUNTER_OFFER'; fighterId: ID; changes: Partial<FighterContract>; successChance: number }
  | { type: 'RESOLVE_INCIDENT'; incidentId: ID; resolution: IncidentResolution; replacementFighterId?: ID }
  | { type: 'EVENT_HYPE'; eventId: ID; amount: number }
  | { type: 'ADD_SPONSOR'; sponsor: Sponsor }
  /** 스태프 재계약 (주급 변경 + 계약 주수 연장) / 계약 종료 */
  | { type: 'RENEW_STAFF'; staffId: ID; weeklySalary: Money; contractWeeks: number }
  | { type: 'RELEASE_STAFF'; staffId: ID }
  /** 은퇴 의사 표명에 대한 프로모터 결정 */
  | { type: 'RETIREMENT_DECISION'; fighterId: ID; action: RetirementAction }
  /** 체급 이동: ORDER = 즉시 이동, ADVISE = 선수 판단(확률), KEEP = 현 체급 유지 경고 */
  | { type: 'WEIGHT_CLASS_CHANGE'; fighterId: ID; to: WeightClass; mode: 'ORDER' | 'ADVISE' | 'KEEP' };

export type RetirementAction = 'APPROVE' | 'FAREWELL' | 'RAISE';

export interface InboxChoice {
  id: ID;
  label: string;
  description?: string;
  effects: InboxEffect[];
}

export interface InboxMessage {
  id: ID;
  week: Week;
  category: InboxCategory;
  title: string;
  body: string;
  sender: string; // 예: "에이전트 마이크", "UFA 메디컬팀"
  isRead: boolean;
  priority: 'LOW' | 'NORMAL' | 'URGENT';
  relatedFighterIds: ID[];
  relatedEventId?: ID;
  choices?: InboxChoice[];
  /** 선택지가 있는 메시지에서 선택한 choice id */
  resolvedChoiceId?: ID;
  /** 이 주차까지 결정하지 않으면 기본 처리 */
  expiresWeek?: Week;
}

// ─────────────────────────────────────────────────────────────
// 8. AI 미디어 & 중계 (LLM 요청/응답)
// ─────────────────────────────────────────────────────────────

export type ContentSource = 'AI' | 'TEMPLATE';

/** LLM 프롬프트에 넘길 선수 요약 (전체 Fighter 대신 최소 정보) */
export interface FighterPersona {
  id: ID;
  name: string;
  nickname: string;
  personality: Personality;
  style: FightingStyle;
  origin: FighterOrigin;
  rank: number | null;
  record: string; // 예: "21-3-0"
  popularity: Rating;
  bio: string;
  personaTags?: string[];
}

export interface PressConferenceLine {
  speakerId: ID | 'HOST' | 'PROMOTER';
  text: string;
  /** 화제성 기여도 (엔진이 Hype 보너스 계산에 사용) */
  heat?: number;
}

export type SocialPlatform = 'X' | 'INSTAGRAM' | 'FORUM';

export interface SocialPost {
  id: ID;
  platform: SocialPlatform;
  authorHandle: string; // 가상 계정명
  authorType: 'FAN' | 'FIGHTER' | 'JOURNALIST' | 'PUNDIT';
  text: string;
  likes: number;
  sentiment: 'POSITIVE' | 'NEGATIVE' | 'NEUTRAL';
}

export interface MediaDayRequest {
  eventId: ID;
  bouts: Array<{
    boutId: ID;
    slot: BoutSlot;
    isTitleFight: boolean;
    fighterA: FighterPersona;
    fighterB: FighterPersona;
    rivalryLevel: number;
  }>;
  promotionName: string;
  /** 프로모터 스탠스 (AI 프롬프트에 분위기 지시로 전달) */
  stance?: MediaStance;
  /** 기자회견 난동을 일으킬 선수 (엔진이 미리 결정, AI가 상황 묘사에 반영) */
  brawlerIds?: ID[];
  language: GameLanguage;
}

/** 미디어데이 프로모터 스탠스 */
export type MediaStance = 'PUSH_CHALLENGER' | 'STIR_RIVALRY' | 'RESPECT_TITLE' | 'DAMAGE_CONTROL';

export interface MediaDayResult {
  /** 플레이어가 고른 프로모터 스탠스 */
  stance?: MediaStance;
  /** 스탠스로 인해 실제로 일어난 일 (인기도·사기·라이벌·벌금 등) 요약 */
  stanceEffects?: string[];
  pressConference: PressConferenceLine[];
  socialPosts: SocialPost[];
  /** +5 ~ +25 */
  hypeBonus: number;
  headline: string;
  source: ContentSource;
}

export interface CommentaryRequest {
  boutId: ID;
  fighterA: FighterPersona;
  fighterB: FighterPersona;
  rounds: 3 | 5;
  isTitleFight: boolean;
  /** 경기 체급 (없으면 라이트급) */
  weightClass?: WeightClass;
  /** 챔피언 대 챔피언 슈퍼파이트 */
  isSuperfight?: boolean;
  keyMoments: KeyMoment[];
  /** 승자가 옥타곤 인터뷰에서 지목할 수 있는 선수 (라이벌·상위 랭커) */
  calloutCandidates?: FighterPersona[];
  result: Pick<
    FightResult,
    'winnerId' | 'method' | 'methodDetail' | 'endRound' | 'endTimeSec' | 'qualityScore' | 'decisionType'
  >;
  language: GameLanguage;
}

export interface CommentaryLine {
  round: number;
  elapsedSec: number;
  speaker: 'PLAY_BY_PLAY' | 'COLOR' | 'OCTAGON_INTERVIEW';
  text: string;
}

export interface CommentaryResult {
  lines: CommentaryLine[];
  socialPosts: SocialPost[];
  /** 승자 옥타곤 콜아웃 (다음 라이벌리 생성에 사용) */
  callout?: { fighterId: ID; targetId: ID; text: string };
  source: ContentSource;
}

// ─────────────────────────────────────────────────────────────
// 9. 게임 상태 & 세이브
// ─────────────────────────────────────────────────────────────

export type GameLanguage = 'ko' | 'en';

export interface GameSettings {
  language: GameLanguage;
  /** false면 API 키가 있어도 템플릿만 사용 */
  aiEnabled: boolean;
  /** 턴 로그를 세이브에 포함할지 (용량 절약용) */
  keepTurnLogs: boolean;
  /** 실시간 중계 속도 (ms/턴) */
  simulationSpeedMs: number;
  difficulty: 'EASY' | 'NORMAL' | 'HARD';
  /** 일반 / 샌드박스 (자금 무한·즉시 초기화·드림 매치) */
  gameMode?: GameMode;
}

export type GameMode = 'NORMAL' | 'SANDBOX';

/** 파이터별 경기 이력 (전적 상세 표시, 휴식 기간, 라이벌리 판정용) */
export interface FightHistoryEntry {
  eventId: ID;
  boutId: ID;
  week: Week;
  fighterAId: ID;
  fighterBId: ID;
  winnerId: ID | null;
  method: FinishMethod;
  endRound: number;
  isTitleFight: boolean;
  qualityScore: number;
  decisionType?: DecisionType;
  /** 종료 라운드 내 경과 시간(초) (어워드 '올해의 피니시') */
  endTimeSec?: number;
  /** 경기 전 전력 차 기준 이변 지수 (0이면 이변 아님, '올해의 이변') */
  upsetScore?: number;
}

export type GameOverReason = 'BANKRUPT' | 'OTT_DEAL_SIGNED';

export interface GameState {
  saveVersion: number;
  /** 1주차의 실제 날짜 (YYYY-MM-DD). 이후 주차마다 7일씩 */
  startDate: string;
  currentWeek: Week;
  promotion: Promotion;
  /** 전체 선수 (소속 + FA) — ID로 조회 */
  fighters: Record<ID, Fighter>;
  /** FA 시장에 올라온 선수 ID */
  freeAgentIds: ID[];
  venues: Venue[];
  /** 편성 중이거나 예정된 대회 */
  upcomingEvents: FightEvent[];
  /** 종료된 대회 (financials 포함) */
  pastEvents: FightEvent[];
  fightHistory: FightHistoryEntry[];
  inbox: InboxMessage[];
  ledger: LedgerEntry[];
  rankingChanges: RankingChange[];
  settings: GameSettings;
  /** 결정론적 시뮬레이션용 마스터 시드 */
  rngSeed: number;
  /** ID 발급용 증가 카운터 */
  idCounter: number;
  gameOver: GameOverReason | null;
  /** 선수 경기 요청함 */
  boutRequests: BoutRequest[];
  /** 아직 리포트로 보내지 않은 훈련 캠프 능력치 변화 (4주마다 받은편지함으로 묶어서 발송) */
  trainingLog?: Record<ID, Array<{ key: StatKey; delta: number }>>;
  /** 고용한 경영진·스태프 (보직당 1명) */
  staff: StaffMember[];
  /** 고용 가능한 스태프 후보 */
  staffPool: StaffMember[];
  staffSettings: StaffSettings;
  /** MMA 뉴스 기사 피드 (최신순) */
  news: NewsArticle[];
  /** 연말 어워드 기록 */
  awards: AwardYear[];
  /** 등용문 프로그램 시즌 기록 (DWCS · Road to UFC · TUF) */
  programs?: ProgramSeason[];
  /** 체급별 현 챔피언 (공석이면 null). 더블 챔피언은 두 체급에 같은 ID */
  champions: Record<WeightClass, ID | null>;
  /** 체급별 랭킹 1~15위 ID (챔피언 제외) */
  rankings: Record<WeightClass, ID[]>;
  /** 3개 체급 통합 파운드 포 파운드 Top 15 */
  p4pRankings: ID[];
  /** 체급별 현 챔피언 재위 기록 (방어 횟수·마지막 타이틀전 주차) */
  titleReigns: Record<WeightClass, TitleReign | null>;
  /** 체급별 잠정 챔피언 (없으면 null) */
  interimChampions: Record<WeightClass, ID | null>;
  /** 잠정 챔피언이 된 주차 (24주 미통합 시 정규 챔피언 자동 승격 계산) */
  interimSinceWeek: Record<WeightClass, Week | null>;
}

export interface TitleReign {
  championId: ID;
  sinceWeek: Week;
  defenses: number;
  /** 이 체급 벨트를 걸고 싸운 마지막 주차 (벨트 반납 압박 계산) */
  lastTitleFightWeek: Week;
  /** 반납 압박 기사를 마지막으로 낸 주차 */
  pressureNewsWeek?: Week;
}

// ─────────────────────────────────────────────────────────────
// 9-1. 등용문 프로그램 (DWCS · Road to UFC · TUF)
// ─────────────────────────────────────────────────────────────

export type ProgramKind = 'DWCS' | 'RTU' | 'TUF';

/** 등용문 경기 1개 (턴 로그는 저장하지 않음) */
export interface ProgramBout {
  id: ID;
  program: ProgramKind;
  seasonId: ID;
  /** 예: "DWCS 2주차", "8강", "4강", "결승" */
  stage: string;
  week: Week;
  fighterAId: ID;
  fighterBId: ID;
  result?: Omit<FightResult, 'turnLogs'>;
  /** 이 경기가 치러진 파이트 나이트 (없으면 프로그램 자체 녹화 경기) */
  eventId?: ID;
}

export interface ProgramOffer {
  fighterId: ID;
  boutId: ID;
  reason: string;
  status: 'OPEN' | 'SIGNED' | 'PASSED';
}

export interface ProgramSeason {
  id: ID;
  kind: ProgramKind;
  /** 같은 프로그램의 몇 번째 시즌 */
  season: number;
  startWeek: Week;
  /** 마지막 경기 예정 주차 */
  endWeek: Week;
  status: 'ACTIVE' | 'COMPLETED';
  /** 참가자 (자동 생성 유망주 + 초청 FA) */
  participantIds: ID[];
  /** 플레이어가 초청한 저비용 FA */
  invitedIds: ID[];
  bouts: ProgramBout[];
  /** DWCS: 정식 계약 제안 대상 (화끈한 피니시·명경기 승자) */
  offers: ProgramOffer[];
  /** RTU·TUF 우승자 */
  winnerId?: ID;
  /** RTU·TUF 시즌 체급 (참가자 전원 같은 체급, 없으면 라이트급). DWCS는 경기마다 같은 체급끼리 */
  weightClass?: WeightClass;
  /** TUF 코치 두 명 (라이벌 관계 톱 랭커) */
  coachIds?: [ID, ID];
  /** TUF 참가자 → 코치 */
  teams?: Record<ID, ID>;
  /** TUF 피날레 / RTU 단계가 열린 파이트 나이트 */
  finaleEventId?: ID;
  /** RTU·TUF 다음 라운드 예정 주차 (이 주차 이후 파이트 나이트에서 진행, 기한 넘기면 자체 녹화) */
  nextStageWeek?: Week;
}

// ─────────────────────────────────────────────────────────────
// 10. 경영진 & 스태프
// ─────────────────────────────────────────────────────────────

/** 매치메이커 / 최고사업책임자 / 퍼포먼스 인스티튜트 감독 / 수석 스카우트 */
export type StaffRole = 'MATCHMAKER' | 'CBO' | 'PI_DIRECTOR' | 'HEAD_SCOUT';

/** 스태프 능력치 (1~20) */
export interface StaffAttributes {
  /** 대진 분석·추천 품질 */
  matchmaking: Stat20;
  /** 계약 협상·스폰서 영업 */
  negotiation: Stat20;
  /** 선수 성장 (훈련 캠프) */
  development: Stat20;
  /** 부상 관리·회복 */
  medical: Stat20;
  /** 유망주 발굴·스카우팅 */
  scouting: Stat20;
  /** 위기 대응 (대회 주간 이탈, 여론) */
  crisisManagement: Stat20;
}

export interface StaffMember {
  id: ID;
  name: string;
  nameKo: string;
  role: StaffRole;
  /** 유형 설명 (예: "강경 협상가형") */
  archetype: string;
  bio: string;
  weeklySalary: Money;
  /** 남은 계약 주수 */
  contractWeeks: number;
  attributes: StaffAttributes;
}

export interface StaffSettings {
  /** 언랭커 재계약 협상을 CBO에게 자동 위임 */
  autoDelegateUnrankedRenewals: boolean;
}

// ─────────────────────────────────────────────────────────────
// 11. MMA 뉴스 & 어워드
// ─────────────────────────────────────────────────────────────

export type NewsCategory = 'EVENT_RESULT' | 'TITLE' | 'CALLOUT' | 'SIGNING' | 'INJURY' | 'WEIGHT_MISS' | 'AWARDS' | 'BUSINESS' | 'RETIREMENT' | 'PROGRAM' | 'BONUS';

export interface NewsComment {
  author: string;
  text: string;
  likes: number;
}

export interface NewsArticle {
  id: ID;
  week: Week;
  category: NewsCategory;
  /** 가상 MMA 전문 매체 */
  outlet: string;
  headline: string;
  body: string;
  relatedFighterIds: ID[];
  relatedEventId?: ID;
  /** 팬 베스트 댓글 2~3개 */
  comments: NewsComment[];
  isRead: boolean;
}

export type AwardKind = 'FIGHTER' | 'FIGHT' | 'FINISH' | 'UPSET';

export interface AwardEntry {
  kind: AwardKind;
  /** 수상자 (경기 부문은 두 선수) */
  fighterIds: ID[];
  boutId?: ID;
  eventId?: ID;
  summary: string;
}

export interface AwardYear {
  /** 1년차 = 1~52주 */
  year: number;
  week: Week;
  entries: AwardEntry[];
}

/** 선수 경기 요청 (계획표에 등록된 대회에 출전하고 싶다는 요청) */
export interface BoutRequest {
  id: ID;
  week: Week;
  fighterId: ID;
  targetEventId: ID;
  /** 특정 상대 지목 (없으면 null → 수락 시 엔진이 상대 선정) */
  targetOpponentId: ID | null;
  /** TITLE_SLOT = 메인 이벤트(넘버링 PPV는 코메인까지): 챔프 대 챔프 슈퍼파이트 콜아웃 */
  preferredSlot: 'MAIN_CARD' | 'PRELIM' | 'TITLE_SLOT';
  requestType: 'CALLOUT' | 'RANK_UP' | 'STAY_ACTIVE' | 'SUPERFIGHT';
  /** 선수 성격·라이벌 관계가 반영된 요청 대사 */
  message: string;
  status: 'PENDING' | 'ACCEPTED' | 'DECLINED';
}

/** 세이브/로드 JSON 파일 구조 */
export interface SaveFile {
  format: 'mma-promoter-save';
  saveVersion: number;
  savedAt: string; // ISO 8601
  label?: string;
  state: GameState;
}
