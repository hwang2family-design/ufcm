/**
 * 출전 간격 (의무 휴식 + 훈련 캠프) & 장기 미출전(Ring Rust)
 *
 * - 일반 경기 후 9~12주, KO/TKO 패배 또는 혈전(퀄리티 80+) 후 14~16주가 지나야 정상 출전
 * - 긴급 대체(Short Notice)는 마지막 경기 후 3주만 지나면 투입 가능
 * - 휴식 기간은 선수·경기마다 결정적으로 정해짐 (같은 세이브면 항상 같은 값)
 */
import type { Fighter, FightHistoryEntry, Week } from '../types/game';
import { deriveSeed } from './rng';

export const REST_CONFIG = {
  normal: [9, 12] as const,
  hard: [14, 16] as const,
  shortNoticeMin: 3,
  /** 이 주수 이상 경기가 없으면 사기 하락 + 출전 요구 */
  ringRustWeeks: 24,
  /** 로스터 어시스턴트의 장기 미출전 경고 기준 */
  idleWarningWeeks: 18,
};

/** 이 경기 이후 필요한 휴식 주수 */
export function restWeeksAfter(fighterId: string, entry: Pick<FightHistoryEntry, 'week' | 'winnerId' | 'method' | 'qualityScore'> | null, lastFightWeek: Week): number {
  const hard = !!entry && ((entry.method === 'KO_TKO' && entry.winnerId !== null && entry.winnerId !== fighterId) || entry.qualityScore >= 80);
  const [lo, hi] = hard ? REST_CONFIG.hard : REST_CONFIG.normal;
  return lo + (deriveSeed(lastFightWeek * 131 + 7, fighterId) % (hi - lo + 1));
}

/** 마지막 경기 기록 (없으면 null: 게임 시작 전 경기) */
export function lastFightEntry(fighter: Fighter, fightHistory: FightHistoryEntry[]): FightHistoryEntry | null {
  if (fighter.lastFightWeek === null) return null;
  for (let i = fightHistory.length - 1; i >= 0; i--) {
    const h = fightHistory[i];
    if (h.week === fighter.lastFightWeek && (h.fighterAId === fighter.id || h.fighterBId === fighter.id)) return h;
  }
  return null;
}

/** 정상 출전이 가능해지는 주차. 경기 기록이 없으면 -Infinity (언제든 가능) */
export function getNextAvailableWeek(fighter: Fighter, fightHistory: FightHistoryEntry[]): number {
  if (fighter.lastFightWeek === null) return Number.NEGATIVE_INFINITY;
  return fighter.lastFightWeek + restWeeksAfter(fighter.id, lastFightEntry(fighter, fightHistory), fighter.lastFightWeek);
}

/** 해당 주차 대회에 정상 출전 가능한지 (휴식 기간 기준, 부상은 별도) */
export const isRested = (fighter: Fighter, fightHistory: FightHistoryEntry[], week: Week) => getNextAvailableWeek(fighter, fightHistory) <= week;

/** 긴급 대체 투입 가능 (마지막 경기 후 3주 이상) */
export const canTakeShortNotice = (fighter: Fighter, week: Week) => fighter.lastFightWeek === null || week - fighter.lastFightWeek >= REST_CONFIG.shortNoticeMin;

/** 마지막 경기(또는 입단) 후 경과 주수 */
export function weeksIdle(fighter: Fighter, currentWeek: Week): number {
  const since = fighter.lastFightWeek ?? fighter.joinedWeek ?? null;
  return since === null ? 0 : Math.max(0, currentWeek - since);
}

/** 화면 표시용: "회복/캠프 중 (N주 후 가능)" 또는 null */
export function restLabel(fighter: Fighter, fightHistory: FightHistoryEntry[], week: Week, currentWeek: Week): string | null {
  const next = getNextAvailableWeek(fighter, fightHistory);
  if (next <= week) return null;
  return `회복/캠프 중 (${Math.max(1, next - currentWeek)}주 후 가능)`;
}
