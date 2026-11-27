/** 기획서에 명시된 로스터 값 (checkRoster가 그대로 들어갔는지 확인) */
import type { FighterTrait, HiddenStats, StatKey } from '../src/types/game';

export interface FighterSpec {
  rank?: number | null;
  record?: string;
  stats?: Partial<Record<StatKey, number>>;
  hidden?: Partial<HiddenStats>;
  traits?: FighterTrait[];
}

export const ROSTER_SPEC_CHECKS: Record<string, { total: number; freeAgents: number; fighters: Record<string, FighterSpec> }> = {};
