/**
 * 경영진 & 스태프 (워룸)
 *
 * 보직당 1명씩 고용합니다. 능력치(1~20)가 게임 로직에 직접 반영됩니다.
 * - MATCHMAKER(수석 매치메이커): 대진·대회 추천 분석 정확도, 긴급 대체 선수 선별
 * - CBO(최고사업책임자): 재계약 요구액 할인, 스폰서 수익 보너스, 언랭커 재계약 자동 위임
 * - PI_DIRECTOR(퍼포먼스 인스티튜트 감독): 훈련 캠프 성장 속도, 부상 회복 주수 단축
 * - HEAD_SCOUT(수석 스카우트): 스카우팅 비용 할인, 컨텐더 시리즈 유망주 퀄리티
 *
 * 인물은 모두 가상이며, archetype은 업계에서 흔히 말하는 유형을 설명할 뿐입니다.
 */
import type { GameState, ID, Money, StaffAttributes, StaffMember, StaffRole } from '../types/game';
import { addLedger, clone, pushInbox, usd } from './core';

export const STAFF_ROLE_KO: Record<StaffRole, { name: string; short: string; desc: string }> = {
  MATCHMAKER: { name: '수석 매치메이커', short: '매치메이커', desc: '대회 일정·매치 추천, 빈 슬롯 자동 편성, 대회 주간 긴급 대체 선수 선별의 정확도' },
  CBO: { name: '최고사업책임자 (CBO)', short: 'CBO', desc: '재계약 요구액 할인, 스폰서 수익 보너스, 언랭커 재계약 자동 위임' },
  PI_DIRECTOR: { name: '퍼포먼스 인스티튜트 감독', short: 'PI 감독', desc: '훈련 캠프 성장 속도 보너스, 부상 회복 주수 단축' },
  HEAD_SCOUT: { name: '수석 스카우트', short: '스카우트', desc: '스카우팅 비용 할인, 분기별 컨텐더 시리즈 유망주 퀄리티' },
};

export const STAFF_ROLES: StaffRole[] = ['MATCHMAKER', 'CBO', 'PI_DIRECTOR', 'HEAD_SCOUT'];

export const ATTR_KO: Record<keyof StaffAttributes, string> = {
  matchmaking: '매치메이킹',
  negotiation: '협상',
  development: '선수 육성',
  medical: '메디컬',
  scouting: '스카우팅',
  crisisManagement: '위기 대응',
};

/** 보직별 핵심 능력치 */
export const KEY_ATTR: Record<StaffRole, Array<keyof StaffAttributes>> = {
  MATCHMAKER: ['matchmaking', 'crisisManagement'],
  CBO: ['negotiation', 'crisisManagement'],
  PI_DIRECTOR: ['development', 'medical'],
  HEAD_SCOUT: ['scouting', 'matchmaking'],
};

export const STAFF_CONFIG = {
  contractWeeks: 52,
  /** 고용 시 계약금 = 주급 × N */
  signingWeeks: 4,
  /** 해고 위약금 = 주급 × min(남은 주수, N) */
  severanceWeeks: 8,
  /** 계약 만료 N주 전 재계약 메일 */
  renewalNoticeWeeks: 4,
  renewalRaise: 0.08,
} as const;

type Def = Omit<StaffMember, 'contractWeeks'>;
const A = (matchmaking: number, negotiation: number, development: number, medical: number, scouting: number, crisisManagement: number): StaffAttributes => ({
  matchmaking,
  negotiation,
  development,
  medical,
  scouting,
  crisisManagement,
});

/** 고용 가능한 스태프 (가상 인물, 보직별 4명) */
export const STAFF_DEFS: Def[] = [
  // 수석 매치메이커
  { id: 'st-mm-holt', name: 'Derek Holt', nameKo: '데릭 홀트', role: 'MATCHMAKER', archetype: '션 셸비형 · 타이틀 전선 설계가', bio: '20년 동안 랭킹 사다리를 설계해 온 베테랑. 누가 누구와 싸워야 하는지 숫자보다 먼저 안다.', weeklySalary: 9_000, attributes: A(18, 9, 6, 5, 13, 14) },
  { id: 'st-mm-lane', name: 'Marcus Lane', nameKo: '마커스 레인', role: 'MATCHMAKER', archetype: '믹 메이나드형 · 대체 선수 해결사', bio: '대회 사흘 전에도 대체 선수를 구해 오는 전화번호부. 위기 상황에서 진가를 발휘한다.', weeklySalary: 8_000, attributes: A(16, 10, 5, 7, 12, 18) },
  { id: 'st-mm-varela', name: 'Tony Varela', nameKo: '토니 바렐라', role: 'MATCHMAKER', archetype: '흥행 승부사형', bio: '복싱 프로모션 출신. 랭킹보다 "팬들이 보고 싶어 하는 싸움"을 먼저 본다.', weeklySalary: 5_500, attributes: A(14, 12, 4, 4, 10, 11) },
  { id: 'st-mm-kim', name: 'Kim Do-hyun', nameKo: '김도현', role: 'MATCHMAKER', archetype: '데이터 분석형 신예', bio: '스탯 사이트를 운영하다 스카우트된 젊은 분석가. 경험은 부족하지만 숫자에는 강하다.', weeklySalary: 3_000, attributes: A(11, 6, 5, 4, 13, 7) },
  // CBO
  { id: 'st-cbo-fiske', name: 'Graham Fiske', nameKo: '그레이엄 피스크', role: 'CBO', archetype: '헌터 캠벨형 · 강경 협상가', bio: '로펌 파트너 출신. 계약서의 한 줄도 그냥 넘기지 않는 협상가로, 에이전트들이 가장 피하고 싶어 한다.', weeklySalary: 12_000, attributes: A(8, 19, 5, 5, 7, 16) },
  { id: 'st-cbo-sohn', name: 'Rebecca Sohn', nameKo: '레베카 손', role: 'CBO', archetype: '스폰서 영업통', bio: '글로벌 스포츠 브랜드 마케팅 이사 출신. 스폰서 미팅에서 한 번도 빈손으로 나온 적이 없다.', weeklySalary: 8_000, attributes: A(9, 16, 4, 4, 6, 12) },
  { id: 'st-cbo-price', name: 'Alan Price', nameKo: '앨런 프라이스', role: 'CBO', archetype: '보수적 재무형', bio: '투자은행 출신 CFO. 화려하진 않지만 돈이 새는 곳을 정확히 막는다.', weeklySalary: 5_000, attributes: A(6, 13, 4, 4, 5, 13) },
  { id: 'st-cbo-park', name: 'Park Ji-hoon', nameKo: '박지훈', role: 'CBO', archetype: '스타트업 출신 신예', bio: '스포츠 스트리밍 스타트업을 매각한 젊은 사업가. 협상 경험은 적지만 배우는 속도가 빠르다.', weeklySalary: 2_500, attributes: A(7, 10, 4, 3, 6, 8) },
  // 퍼포먼스 인스티튜트 감독
  { id: 'st-pi-brennan', name: 'Wade Brennan', nameKo: '웨이드 브레넌', role: 'PI_DIRECTOR', archetype: '포레스트 그리핀형 · 챔피언 출신 감독', bio: '라이트헤비급 챔피언 출신. 선수의 눈높이에서 캠프를 설계하고 부상 관리에도 엄격하다.', weeklySalary: 9_000, attributes: A(8, 7, 17, 15, 9, 12) },
  { id: 'st-pi-cruz', name: 'Elena Cruz', nameKo: '엘레나 크루스', role: 'PI_DIRECTOR', archetype: '스포츠 의학 박사', bio: '스포츠 의학 박사. 회복 프로토콜과 체중 감량 관리의 권위자.', weeklySalary: 8_500, attributes: A(5, 6, 13, 19, 6, 10) },
  { id: 'st-pi-mcallister', name: 'Joe McAllister', nameKo: '조 맥칼리스터', role: 'PI_DIRECTOR', archetype: '근성 코치형', bio: '레슬링 명문대 코치 출신. 훈련량으로 선수를 키우는 구식 지도자.', weeklySalary: 5_000, attributes: A(6, 5, 15, 9, 8, 9) },
  { id: 'st-pi-lee', name: 'Lee Su-min', nameKo: '이수민', role: 'PI_DIRECTOR', archetype: '재활 트레이너 출신', bio: '국가대표 재활 트레이너 출신. 부상 복귀 관리에 밝다.', weeklySalary: 2_800, attributes: A(4, 4, 10, 13, 5, 7) },
  // 수석 스카우트
  { id: 'st-sc-sokolov', name: 'Viktor Sokolov', nameKo: '빅토르 소콜로프', role: 'HEAD_SCOUT', archetype: '동유럽·다게스탄 네트워크', bio: '마하치칼라 체육관들과 20년 인맥. 아직 아무도 모르는 레슬러를 가장 먼저 찾아낸다.', weeklySalary: 7_000, attributes: A(12, 8, 9, 5, 19, 8) },
  { id: 'st-sc-montes', name: 'Javier Montes', nameKo: '하비에르 몬테스', role: 'HEAD_SCOUT', archetype: '남미 지역 대회 발굴가', bio: '브라질·멕시코 지역 대회를 누비는 발굴 전문가. 타격가를 보는 눈이 탁월하다.', weeklySalary: 5_500, attributes: A(10, 7, 8, 4, 17, 7) },
  { id: 'st-sc-webster', name: 'Kyle Webster', nameKo: '카일 웹스터', role: 'HEAD_SCOUT', archetype: '대학 레슬링 리크루터', bio: 'NCAA 레슬링 리크루터 출신. 성장 가능성을 읽는 눈이 좋다.', weeklySalary: 4_000, attributes: A(8, 6, 11, 5, 14, 6) },
  { id: 'st-sc-oh', name: 'Oh Se-jin', nameKo: '오세진', role: 'HEAD_SCOUT', archetype: '아시아 아마추어 전문', bio: '아시아 아마추어 MMA 리그를 꿰고 있는 젊은 스카우트.', weeklySalary: 2_200, attributes: A(7, 5, 7, 4, 12, 6) },
];

/** 새 게임 시작 시 고용돼 있는 스태프 */
export const STARTING_STAFF_IDS = ['st-mm-kim'];

export function initialStaff(): { staff: StaffMember[]; staffPool: StaffMember[] } {
  const all = STAFF_DEFS.map((d) => ({ ...structuredClone(d), contractWeeks: STAFF_CONFIG.contractWeeks }));
  return { staff: all.filter((x) => STARTING_STAFF_IDS.includes(x.id)), staffPool: all.filter((x) => !STARTING_STAFF_IDS.includes(x.id)) };
}

export const staffOf = (s: Pick<GameState, 'staff'>, role: StaffRole): StaffMember | undefined => (s.staff ?? []).find((x) => x.role === role);

/** 능력치 1~20 → 0~1 */
const norm = (v: number) => Math.max(0, Math.min(1, (v - 1) / 19));
const attr = (s: Pick<GameState, 'staff'>, role: StaffRole, key: keyof StaffAttributes) => {
  const m = staffOf(s, role);
  return m ? norm(m.attributes[key]) : 0;
};

/** 스태프 효과 (미고용이면 0 또는 기본값) */
export const staffEffects = (s: Pick<GameState, 'staff'>) => ({
  /** CBO: 재계약 요구 파이트머니·승리 수당 할인율 (최대 15%) */
  contractDiscount: Math.round(attr(s, 'CBO', 'negotiation') * 15) / 100,
  /** CBO: 스폰서 수익 보너스 (최대 +15%) */
  sponsorBonus: Math.round(attr(s, 'CBO', 'negotiation') * 15) / 100,
  /** CBO: 절충안 성사 확률 보너스 (최대 +25%p) */
  counterBonus: Math.round((attr(s, 'CBO', 'negotiation') * 0.18 + attr(s, 'CBO', 'crisisManagement') * 0.07) * 100) / 100,
  /** PI 감독: 훈련 성장 배수 (최대 1.4배) */
  growthMult: Math.round((1 + attr(s, 'PI_DIRECTOR', 'development') * 0.4) * 100) / 100,
  /** PI 감독: 부상 회복 기간 단축 (최대 30%) */
  recoveryCut: Math.round(attr(s, 'PI_DIRECTOR', 'medical') * 30) / 100,
  /** 수석 스카우트: 스카우팅 비용 할인 (최대 50%) */
  scoutDiscount: Math.round(attr(s, 'HEAD_SCOUT', 'scouting') * 50) / 100,
  /** 수석 스카우트: 컨텐더 시리즈 유망주 능력 보너스 (최대 +1.5) */
  prospectBonus: Math.round(attr(s, 'HEAD_SCOUT', 'scouting') * 15) / 10,
  /** 수석 스카우트 15+: 시즌마다 유망주 1명 추가 */
  extraProspect: (staffOf(s, 'HEAD_SCOUT')?.attributes.scouting ?? 0) >= 15,
  /** 수석 매치메이커: 매치 분석 시뮬레이션 횟수 (정확도) */
  analysisSamples: 24 + Math.round(attr(s, 'MATCHMAKER', 'matchmaking') * 96),
  /** 수석 매치메이커: 추천 후보 탐색 폭 */
  searchWidth: 10 + Math.round(attr(s, 'MATCHMAKER', 'matchmaking') * 20),
  /** 수석 매치메이커 위기 대응: 대체 선수 선별 시 Hype·전력 균형까지 계산 (0이면 랭킹 근접순) */
  crisisSkill: attr(s, 'MATCHMAKER', 'crisisManagement'),
});

export const scoutingCost = (s: Pick<GameState, 'staff'>, base: Money) => Math.round((base * (1 - staffEffects(s).scoutDiscount)) / 100) * 100;

/** PI 감독 메디컬: 새로 생긴 부상의 결장 주수 단축 */
export function applyMedicalCare(s: GameState, fighterId: ID) {
  const f = s.fighters[fighterId];
  // PI 감독 메디컬 × 부상 예방·회복 시설
  const fac = (s.promotion.facilities?.medical ?? 1) - 1;
  const cut = 1 - (1 - staffEffects(s).recoveryCut) * (1 - fac * 0.06);
  if (!f?.injury || cut <= 0) return;
  f.injury = { ...f.injury, weeksOut: Math.max(1, Math.round(f.injury.weeksOut * (1 - cut))) };
}

export const weeklyStaffCost = (s: Pick<GameState, 'staff'>) => (s.staff ?? []).reduce((a, m) => a + m.weeklySalary, 0);

/** 스태프 고용: 계약금(주급 4주분) 지급. 같은 보직의 기존 스태프는 후보 명단으로 돌아감 */
export function hireStaff(state: GameState, staffId: ID): GameState {
  const cand = state.staffPool.find((x) => x.id === staffId);
  if (!cand) throw new Error('고용할 수 없는 스태프입니다');
  const fee = cand.weeklySalary * STAFF_CONFIG.signingWeeks;
  if (state.promotion.funds < fee) throw new Error(`계약금 ${usd(fee)}가 부족합니다`);
  const s = clone(state);
  const prev = staffOf(s, cand.role);
  if (prev) {
    s.staff = s.staff.filter((x) => x.id !== prev.id);
    s.staffPool.push({ ...prev, contractWeeks: STAFF_CONFIG.contractWeeks });
  }
  s.staffPool = s.staffPool.filter((x) => x.id !== staffId);
  s.staff.push({ ...cand, contractWeeks: STAFF_CONFIG.contractWeeks });
  addLedger(s, 'STAFF_SALARY', -fee, `${STAFF_ROLE_KO[cand.role].short} ${cand.nameKo} 계약금`, cand.id);
  pushInbox(s, {
    category: 'STAFF',
    sender: '인사팀',
    priority: 'NORMAL',
    title: `${STAFF_ROLE_KO[cand.role].name} ${cand.nameKo} 선임`,
    body:
      `${cand.nameKo}(${cand.archetype})와 ${STAFF_CONFIG.contractWeeks}주 계약을 맺었습니다. 주급 ${usd(cand.weeklySalary)}, 계약금 ${usd(fee)}.` +
      (prev ? `\n전임 ${prev.nameKo}는 계약을 정리하고 후보 명단으로 돌아갔습니다.` : ''),
    relatedFighterIds: [],
  });
  return s;
}

/** 해고: 위약금 (주급 × 남은 주수, 최대 8주분) */
export function fireStaff(state: GameState, staffId: ID): GameState {
  const m = state.staff.find((x) => x.id === staffId);
  if (!m) throw new Error('고용 중인 스태프가 아닙니다');
  const s = clone(state);
  const severance = m.weeklySalary * Math.min(m.contractWeeks, STAFF_CONFIG.severanceWeeks);
  addLedger(s, 'STAFF_SALARY', -severance, `${m.nameKo} 해고 위약금`, m.id);
  s.staff = s.staff.filter((x) => x.id !== staffId);
  s.staffPool.push({ ...m, contractWeeks: STAFF_CONFIG.contractWeeks });
  return s;
}

export function setAutoDelegate(state: GameState, on: boolean): GameState {
  const s = clone(state);
  s.staffSettings = { ...s.staffSettings, autoDelegateUnrankedRenewals: on };
  return s;
}

/** 주간 처리: 주급 지급, 계약 주수 차감, 만료 4주 전 재계약 메일, 만료 시 퇴사 */
export function staffWeekly(s: GameState) {
  const cost = weeklyStaffCost(s);
  if (cost > 0) addLedger(s, 'STAFF_SALARY', -cost, `스태프 주급 (${s.staff.length}명)`);
  for (const m of [...s.staff]) {
    m.contractWeeks -= 1;
    if (m.contractWeeks === STAFF_CONFIG.renewalNoticeWeeks) {
      const raised = Math.round((m.weeklySalary * (1 + STAFF_CONFIG.renewalRaise)) / 100) * 100;
      pushInbox(s, {
        category: 'STAFF',
        sender: '인사팀',
        priority: 'NORMAL',
        title: `${STAFF_ROLE_KO[m.role].name} ${m.nameKo} 계약 만료 ${STAFF_CONFIG.renewalNoticeWeeks}주 전`,
        body: `${m.nameKo}의 계약이 ${STAFF_CONFIG.renewalNoticeWeeks}주 뒤 끝납니다. 재계약하면 주급이 ${usd(m.weeklySalary)} → ${usd(raised)}로 오릅니다.`,
        relatedFighterIds: [],
        choices: [
          { id: 'renew', label: `재계약 (주급 ${usd(raised)}, ${STAFF_CONFIG.contractWeeks}주)`, effects: [{ type: 'RENEW_STAFF', staffId: m.id, weeklySalary: raised, contractWeeks: STAFF_CONFIG.contractWeeks + STAFF_CONFIG.renewalNoticeWeeks }] },
          { id: 'release', label: '계약 만료 후 결별', description: '남은 기간까지 일하고 떠납니다.', effects: [] },
        ],
      });
    }
    if (m.contractWeeks <= 0) {
      s.staff = s.staff.filter((x) => x.id !== m.id);
      s.staffPool.push({ ...m, contractWeeks: STAFF_CONFIG.contractWeeks });
      pushInbox(s, {
        category: 'STAFF',
        sender: '인사팀',
        priority: 'NORMAL',
        title: `${m.nameKo} 계약 만료로 퇴사`,
        body: `${STAFF_ROLE_KO[m.role].name} 자리가 비었습니다. [스태프 / 워룸]에서 후임을 고용하세요.`,
        relatedFighterIds: [],
      });
    }
  }
}
