import type { GameSettings, GameState, RosterFile } from '../types/game';
import { loadDefaultRoster } from '../data/roster';
import { DEFAULT_VENUES } from '../data/venues';
import { SAVE_VERSION, pushInbox, usd } from './core';
import { DEFAULT_START_DATE } from './calendar';
import { createRng, deriveSeed } from '../engine/rng';
import { generateProspect } from './contenders';
import { initialStaff } from './staff';
import { computeP4P, emptyDivisionRecord, syncDivisions } from './weightClass';

/** 풀 카드 운영에 필요한 최소 소속 선수 수 (모자라면 육성 선수 생성) */
export const MIN_SIGNED_FIGHTERS = 40;

/** 시작 조건 (밸런스 조정 지점) */
export const START_CONFIG = {
  funds: 6_000_000,
  prestige: 35,
  /** 사무실·현장 인력 (경영진·스태프 주급은 별도) */
  weeklyOverhead: 34_000,
} as const;

export const DEFAULT_SETTINGS: GameSettings = {
  language: 'ko',
  aiEnabled: true,
  keepTurnLogs: true,
  simulationSpeedMs: 220,
  difficulty: 'NORMAL',
  gameMode: 'NORMAL',
};

/** 새 게임 생성. roster를 넘기면 커스텀 모드 로스터로 시작 */
export function createNewGame(seed: number = Date.now() % 2147483647, roster: RosterFile = loadDefaultRoster()): GameState {
  const fighters = Object.fromEntries(roster.fighters.map((f) => [f.id, structuredClone(f)]));
  // 소속 선수의 직전 경기를 게임 시작 전 2~18주 사이로 분산: 일부는 바로, 일부는 몇 주 뒤 순차 복귀
  const rng = createRng(deriveSeed(seed, 'last-fight'));
  for (const f of Object.values(fighters)) {
    if (f.status !== 'FREE_AGENT' && f.status !== 'RETIRED' && f.lastFightWeek === null) f.lastFightWeek = rng.int(-18, -2);
  }
  const s: GameState = {
    saveVersion: SAVE_VERSION,
    startDate: DEFAULT_START_DATE,
    currentWeek: 1,
    promotion: {
      name: roster.organization.name,
      shortName: roster.organization.shortName,
      funds: START_CONFIG.funds,
      prestige: START_CONFIG.prestige,
      ottDealProgress: 0,
      sponsors: [
        { id: 'sp-001', name: '아이언 에너지 드링크', perEventPayment: 150_000, minPrestige: 20, contractWeeksRemaining: 24 },
      ],
      weeklyOverhead: START_CONFIG.weeklyOverhead,
      eventsHeld: 0,
      facilities: { training: 1, medical: 1, marketing: 1 },
    },
    fighters,
    freeAgentIds: roster.fighters.filter((f) => f.status === 'FREE_AGENT').map((f) => f.id),
    venues: structuredClone(DEFAULT_VENUES),
    upcomingEvents: [],
    pastEvents: [],
    fightHistory: [],
    boutRequests: [],
    inbox: [],
    ledger: [],
    rankingChanges: [],
    settings: { ...DEFAULT_SETTINGS },
    rngSeed: seed,
    idCounter: 0,
    gameOver: null,
    ...initialStaff(),
    staffSettings: { autoDelegateUnrankedRenewals: false },
    news: [],
    awards: [],
    programs: [],
    champions: emptyDivisionRecord(() => null),
    rankings: emptyDivisionRecord(() => []),
    p4pRankings: [],
    titleReigns: emptyDivisionRecord(() => null),
    interimChampions: emptyDivisionRecord(() => null),
    interimSinceWeek: emptyDivisionRecord(() => null),
  };

  // 8~10경기 풀 카드를 돌릴 수 있도록, 소속 선수가 적은 로스터(가상 20명 등)는 육성 선수로 채움
  const signed = Object.values(s.fighters).filter((f) => f.status !== 'FREE_AGENT' && f.status !== 'RETIRED').length;
  for (let i = signed; i < MIN_SIGNED_FIGHTERS; i++) {
    const p = generateProspect(s, rng);
    p.status = 'ACTIVE';
    p.scouting = { ...p.scouting, isScouted: true };
    p.lastFightWeek = rng.int(-18, -2);
    p.bio = `${s.promotion.shortName} 육성 선수. ${p.bio.split('. ').slice(1).join('. ')}`;
    s.fighters[p.id] = p;
  }

  // 체급별 챔피언·랭킹·P4P 초기화
  syncDivisions(s);
  s.p4pRankings = computeP4P(s);

  pushInbox(s, {
    category: 'SYSTEM',
    sender: `${s.promotion.shortName} 이사회`,
    priority: 'NORMAL',
    title: '대표님, 취임을 환영합니다',
    body:
      `${s.promotion.name}의 운영을 맡게 되셨습니다. 운영 자금은 ${usd(s.promotion.funds)}, 단체 평판은 ${s.promotion.prestige}입니다.\n\n` +
      '목표는 파산하지 않고 평판 100과 OTT 독점 중계권 계약을 따내는 것입니다.\n' +
      '[대회 편성] 메뉴의 계획표에 넘버링 PPV(10경기)나 파이트 나이트(8경기)를 미리 등록해 보세요. 메인·코메인을 먼저 잡고, 나머지 슬롯은 [경기 요청함]으로 들어오는 선수 요청으로 채울 수 있습니다.\n' +
      '선수는 경기 후 9~16주의 회복·캠프 기간이 필요하고, 24주 넘게 못 뛰면 불만이 쌓입니다.\n' +
      '[스태프 / 워룸]에서 CBO·퍼포먼스 인스티튜트 감독·수석 스카우트를 고용하면 협상·육성·스카우팅이 강해집니다. 지금은 신예 매치메이커 김도현이 일정·매치 추천을 돕습니다.\n' +
      '결정이 필요한 메시지가 남아 있으면 다음 주로 넘어갈 수 없습니다.',
    relatedFighterIds: [],
  });
  pushInbox(s, {
    category: 'FA_NEWS',
    sender: '스카우팅 팀장',
    priority: 'NORMAL',
    title: 'FA 시장 속보: 거물급 4명이 시장에 나왔습니다',
    body:
      '타 단체 챔피언 2명, 무패의 복싱 세계 챔피언, 올림픽 레슬링 금메달리스트가 영입 제안을 기다리고 있습니다.\n' +
      '타 종목 스타는 인기가 엄청나지만 약점이 가려져 있습니다. 스카우팅 비용을 쓰면 실제 능력치를 확인할 수 있습니다.',
    relatedFighterIds: [...s.freeAgentIds],
  });
  return s;
}
