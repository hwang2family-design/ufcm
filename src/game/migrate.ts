/**
 * 세이브 마이그레이션.
 * v1 → v2: 선수 능력치가 6개(1~100)에서 FM식 44개(1~20) + 히든 6개 + 특성으로 바뀜.
 *          기존 세이브의 선수는 legacyRoster 변환기로 자동 변환합니다.
 * v2 → v3: 실제 캘린더(startDate), 대회 등급(tier)·8~10경기 카드(UNDERCARD → MAIN_CARD), 선수 경기 요청함(boutRequests)
 * v3 → v4: 경영진·스태프(staff, staffPool, staffSettings), 뉴스 기사(news), 연말 어워드(awards)
 */
import type { BoutSlot, FightEvent, GameState } from '../types/game';
import { isLegacyStats, upgradeLegacyFighter } from '../data/legacyRoster';
import { DEFAULT_START_DATE } from './calendar';
import { SAVE_VERSION } from './core';
import { initialStaff } from './staff';

function upgradeEvent(e: FightEvent): FightEvent {
  return {
    ...e,
    tier: e.tier ?? 'NUMBERED_PPV',
    bouts: e.bouts.map((b) => ((b.slot as string) === 'UNDERCARD' ? { ...b, slot: 'MAIN_CARD' as BoutSlot } : b)),
  };
}

export function migrateGameState(state: GameState, fromVersion: number): GameState {
  if (fromVersion >= SAVE_VERSION) return state;
  const fighters = Object.fromEntries(
    Object.entries(state.fighters).map(([id, f]) => [id, isLegacyStats((f as { stats: unknown }).stats) ? upgradeLegacyFighter(f) : f]),
  );
  return {
    ...state,
    fighters,
    startDate: state.startDate ?? DEFAULT_START_DATE,
    boutRequests: state.boutRequests ?? [],
    ...(state.staff ? { staff: state.staff, staffPool: state.staffPool ?? [] } : initialStaff()),
    staffSettings: state.staffSettings ?? { autoDelegateUnrankedRenewals: false },
    news: state.news ?? [],
    awards: state.awards ?? [],
    upcomingEvents: state.upcomingEvents.map(upgradeEvent),
    pastEvents: state.pastEvents.map(upgradeEvent),
    saveVersion: SAVE_VERSION,
  };
}
