/**
 * 세이브 마이그레이션.
 * v1 → v2: 선수 능력치가 6개(1~100)에서 FM식 44개(1~20) + 히든 6개 + 특성으로 바뀜.
 *          기존 세이브의 선수는 legacyRoster 변환기로 자동 변환합니다.
 * v2 → v3: 실제 캘린더(startDate), 대회 등급(tier)·8~10경기 카드(UNDERCARD → MAIN_CARD), 선수 경기 요청함(boutRequests)
 * v3 → v4: 경영진·스태프(staff, staffPool, staffSettings), 뉴스 기사(news), 연말 어워드(awards)
 * v4 → v5: 국면 기반 엔진(옛 15초 턴 로그는 하이라이트 표시만 보정), 중계 재생 속도 단계 변경, 계약 협상 테이블 필드(선택)
 * v5 → v6: 게임 모드(일반/샌드박스), PI 시설 레벨, 등용문 프로그램 기록 (은퇴·관전 모드·에디터 필드는 선택)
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

/** v4까지의 재생 속도(300/120/40ms) → v5 단계(500/220/60ms) */
const SPEED_V5: Record<number, number> = { 300: 500, 120: 220, 40: 60 };

/** 옛 15초 턴 로그: 국면 정보가 없으니 핵심 장면·적중만 하이라이트로 표시 */
function markLegacyHighlights<E extends GameState['upcomingEvents'][number]>(e: E): E {
  if (e.status !== 'LIVE') return e;
  return {
    ...e,
    bouts: e.bouts.map((b) =>
      b.result?.turnLogs?.some((l) => l.phase === undefined) ? { ...b, result: { ...b.result, turnLogs: b.result.turnLogs.map((l) => ({ ...l, highlight: l.isKeyMoment || l.landed })) } } : b,
    ),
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
    programs: state.programs ?? [],
    promotion: { ...state.promotion, facilities: state.promotion.facilities ?? { training: 1, medical: 1, marketing: 1 } },
    settings: { ...state.settings, gameMode: state.settings?.gameMode ?? 'NORMAL', simulationSpeedMs: SPEED_V5[state.settings?.simulationSpeedMs] ?? state.settings?.simulationSpeedMs ?? 220 },
    upcomingEvents: state.upcomingEvents.map(upgradeEvent).map(markLegacyHighlights),
    pastEvents: state.pastEvents.map(upgradeEvent),
    saveVersion: SAVE_VERSION,
  };
}
