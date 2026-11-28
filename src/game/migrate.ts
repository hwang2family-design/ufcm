/**
 * 세이브 마이그레이션.
 * v1 → v2: 선수 능력치가 6개(1~100)에서 FM식 44개(1~20) + 히든 6개 + 특성으로 바뀜.
 *          기존 세이브의 선수는 legacyRoster 변환기로 자동 변환합니다.
 * v2 → v3: 실제 캘린더(startDate), 대회 등급(tier)·8~10경기 카드(UNDERCARD → MAIN_CARD), 선수 경기 요청함(boutRequests)
 * v3 → v4: 경영진·스태프(staff, staffPool, staffSettings), 뉴스 기사(news), 연말 어워드(awards)
 * v4 → v5: 국면 기반 엔진(옛 15초 턴 로그는 하이라이트 표시만 보정), 중계 재생 속도 단계 변경, 계약 협상 테이블 필드(선택)
 * v5 → v6: 게임 모드(일반/샌드박스), PI 시설 레벨, 등용문 프로그램 기록 (은퇴·관전 모드·에디터 필드는 선택)
 * v6 → v7: 3체급 구조(페더·라이트·웰터). 선수 titles·weightCutMisses(지난 계체 실패 기록에서 계산), 경기 체급,
 *          체급별 champions·rankings·titleReigns, P4P. 옛 단일 체급 선수는 모두 라이트급
 * v7 → v8: 잠정 챔피언(interimChampions·interimSinceWeek, 기본 전 체급 null), 경기 isInterimTitle·isUnification(선택)
 */
import type { BoutSlot, FightEvent, Fighter, GameState, ID } from '../types/game';
import { computeP4P, emptyDivisionRecord, isWeightClass, syncDivisions } from './weightClass';
import { isLegacyStats, upgradeLegacyFighter } from '../data/legacyRoster';
import { DEFAULT_START_DATE } from './calendar';
import { SAVE_VERSION } from './core';
import { initialStaff } from './staff';

function upgradeEvent(e: FightEvent, fighters: Record<ID, Fighter>): FightEvent {
  return {
    ...e,
    tier: e.tier ?? 'NUMBERED_PPV',
    bouts: e.bouts.map((b) => {
      const slot = (b.slot as string) === 'UNDERCARD' ? ('MAIN_CARD' as BoutSlot) : b.slot;
      return { ...b, slot, weightClass: isWeightClass(b.weightClass) ? b.weightClass : (fighters[b.fighterAId]?.weightClass ?? 'LIGHTWEIGHT') };
    }),
  };
}

/** v7: 체급·벨트·계체 실패 기록 */
function upgradeFighterV7(f: Fighter, misses: Map<ID, number>): Fighter {
  return {
    ...f,
    weightClass: isWeightClass(f.weightClass) ? f.weightClass : 'LIGHTWEIGHT',
    titles: Array.isArray(f.titles) ? f.titles.filter(isWeightClass) : [],
    weightCutMisses: typeof f.weightCutMisses === 'number' ? f.weightCutMisses : (misses.get(f.id) ?? 0),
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
  // 지난 대회 계체 실패 기록 (v7 weightCutMisses)
  const misses = new Map<ID, number>();
  for (const e of [...(state.pastEvents ?? []), ...(state.upcomingEvents ?? [])])
    for (const i of e.incidents ?? []) if (i.type === 'MISSED_WEIGHT') misses.set(i.fighterId, (misses.get(i.fighterId) ?? 0) + 1);
  const fighters = Object.fromEntries(
    Object.entries(state.fighters).map(([id, f]) => [id, upgradeFighterV7(isLegacyStats((f as { stats: unknown }).stats) ? upgradeLegacyFighter(f) : f, misses)]),
  );
  const next: GameState = {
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
    upcomingEvents: state.upcomingEvents.map((e) => upgradeEvent(e, fighters)).map(markLegacyHighlights),
    pastEvents: state.pastEvents.map((e) => upgradeEvent(e, fighters)),
    champions: state.champions ?? emptyDivisionRecord(() => null),
    rankings: state.rankings ?? emptyDivisionRecord(() => []),
    p4pRankings: state.p4pRankings ?? [],
    titleReigns: state.titleReigns ?? emptyDivisionRecord(() => null),
    interimChampions: { ...emptyDivisionRecord(() => null), ...(state.interimChampions ?? {}) },
    interimSinceWeek: { ...emptyDivisionRecord(() => null), ...(state.interimSinceWeek ?? {}) },
    saveVersion: SAVE_VERSION,
  };
  syncDivisions(next);
  next.p4pRankings = computeP4P(next);
  return next;
}
