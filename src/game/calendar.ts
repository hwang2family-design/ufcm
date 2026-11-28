/**
 * 실제 캘린더: 1주차 = startDate, 이후 주차마다 7일씩
 */
import type { GameState, Week } from '../types/game';

export const DEFAULT_START_DATE = '2026-11-28';

function parse(date: string): Date {
  const [y, m, d] = date.split('-').map(Number);
  return new Date(Date.UTC(y || 2026, (m || 11) - 1, d || 28));
}

/** 주차 → 해당 주 시작일 Date (UTC) */
export function weekToDate(startDate: string, week: Week): Date {
  const d = parse(startDate);
  d.setUTCDate(d.getUTCDate() + (week - 1) * 7);
  return d;
}

/** 주차 → "2026. 11. 28" */
export function weekToDateString(startDate: string, week: Week): string {
  const d = weekToDate(startDate, week);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getUTCFullYear()}. ${p(d.getUTCMonth() + 1)}. ${p(d.getUTCDate())}`;
}

/** 짧은 표기 "11. 28" (같은 해) / "2027. 1. 2" */
export function weekToShortDate(startDate: string, week: Week, currentWeek?: Week): string {
  const d = weekToDate(startDate, week);
  const sameYear = currentWeek === undefined || weekToDate(startDate, currentWeek).getUTCFullYear() === d.getUTCFullYear();
  return `${sameYear ? '' : `${d.getUTCFullYear()}. `}${d.getUTCMonth() + 1}. ${d.getUTCDate()}`;
}

/** "2026. 11. 28 · 1주차" */
export const weekLabel = (s: Pick<GameState, 'startDate'>, week: Week) => `${weekToDateString(s.startDate ?? DEFAULT_START_DATE, week)} · ${week}주차`;
/** 짧은 날짜 + 주차 "11. 28 · 1주차" */
export const weekLabelShort = (s: Pick<GameState, 'startDate' | 'currentWeek'>, week: Week) => `${weekToShortDate(s.startDate ?? DEFAULT_START_DATE, week, s.currentWeek)} · ${week}주차`;
