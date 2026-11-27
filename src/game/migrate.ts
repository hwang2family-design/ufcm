/**
 * 세이브 마이그레이션.
 * v1 → v2: 선수 능력치가 6개(1~100)에서 FM식 44개(1~20) + 히든 6개 + 특성으로 바뀜.
 * 기존 세이브의 선수는 legacyRoster 변환기로 자동 변환합니다.
 */
import type { GameState } from '../types/game';
import { isLegacyStats, upgradeLegacyFighter } from '../data/legacyRoster';
import { SAVE_VERSION } from './core';

export function migrateGameState(state: GameState, fromVersion: number): GameState {
  if (fromVersion >= SAVE_VERSION) return state;
  const fighters = Object.fromEntries(
    Object.entries(state.fighters).map(([id, f]) => [id, isLegacyStats((f as { stats: unknown }).stats) ? upgradeLegacyFighter(f) : f]),
  );
  return { ...state, fighters, saveVersion: SAVE_VERSION };
}
