import type { GameSettings, GameState, RosterFile } from '../types/game';
import { loadDefaultRoster } from '../data/roster';
import { DEFAULT_VENUES } from '../data/venues';
import { SAVE_VERSION, pushInbox, usd } from './core';

/** 시작 조건 (밸런스 조정 지점) */
export const START_CONFIG = {
  funds: 6_000_000,
  prestige: 35,
  weeklyOverhead: 40_000,
} as const;

export const DEFAULT_SETTINGS: GameSettings = {
  language: 'ko',
  aiEnabled: true,
  keepTurnLogs: true,
  simulationSpeedMs: 120,
  difficulty: 'NORMAL',
};

/** 새 게임 생성. roster를 넘기면 커스텀 모드 로스터로 시작 */
export function createNewGame(seed: number = Date.now() % 2147483647, roster: RosterFile = loadDefaultRoster()): GameState {
  const fighters = Object.fromEntries(roster.fighters.map((f) => [f.id, structuredClone(f)]));
  const s: GameState = {
    saveVersion: SAVE_VERSION,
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
    },
    fighters,
    freeAgentIds: roster.fighters.filter((f) => f.status === 'FREE_AGENT').map((f) => f.id),
    venues: structuredClone(DEFAULT_VENUES),
    upcomingEvents: [],
    pastEvents: [],
    fightHistory: [],
    inbox: [],
    ledger: [],
    rankingChanges: [],
    settings: { ...DEFAULT_SETTINGS },
    rngSeed: seed,
    idCounter: 0,
    gameOver: null,
  };

  pushInbox(s, {
    category: 'SYSTEM',
    sender: `${s.promotion.shortName} 이사회`,
    priority: 'NORMAL',
    title: '대표님, 취임을 환영합니다',
    body:
      `${s.promotion.name}의 운영을 맡게 되셨습니다. 운영 자금은 ${usd(s.promotion.funds)}, 단체 평판은 ${s.promotion.prestige}입니다.\n\n` +
      '목표는 파산하지 않고 평판 100과 OTT 독점 중계권 계약을 따내는 것입니다.\n' +
      '[대회 편성] 메뉴에서 첫 대회를 잡아 보세요. 대진을 확정하고 미디어데이로 분위기를 띄운 뒤, 대회 주차가 되면 [파이트 나이트]에서 경기를 진행합니다.',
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
