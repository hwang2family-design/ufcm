/**
 * 퍼포먼스 인스티튜트(PI) 시설 투자 (Lv.1~5)
 * - 훈련·성장 효율: 주간 훈련 성장 배수
 * - 부상 예방·회복: 대회 주간 훈련 부상 확률↓, 결장 주수↓
 * - 글로벌 마케팅: 넘버링 PPV 기본 판매량↑
 * 업그레이드는 한 번에 비용을 내고, 레벨당 주간 유지비가 듭니다.
 */
import type { Facilities, FacilityKey, GameState } from '../types/game';
import { addLedger, clone, usd } from './core';
import { FINANCE_CONFIG } from '../engine/financeEngine';

export const FACILITY_CONFIG = {
  maxLevel: 5,
  /** 목표 레벨별 업그레이드 비용 (index = 목표 레벨) */
  upgradeCost: [0, 0, 400_000, 900_000, 1_600_000, 2_500_000],
  /** Lv.2 이상 레벨당 주간 유지비 */
  upkeepPerLevel: 1_500,
  /** 레벨당 효과 */
  growthPerLevel: 0.08,
  injuryCutPerLevel: 0.07,
  recoveryCutPerLevel: 0.06,
  ppvBuysPerLevel: FINANCE_CONFIG.marketingPpvPerLevel,
} as const;

export const FACILITY_INFO: Record<FacilityKey, { name: string; desc: (lv: number) => string }> = {
  training: { name: '훈련·성장 효율', desc: (lv) => `주간 훈련 성장 +${Math.round((lv - 1) * FACILITY_CONFIG.growthPerLevel * 100)}%` },
  medical: {
    name: '부상 예방·회복 속도',
    desc: (lv) => `훈련 부상 -${Math.round((lv - 1) * FACILITY_CONFIG.injuryCutPerLevel * 100)}% · 결장 기간 -${Math.round((lv - 1) * FACILITY_CONFIG.recoveryCutPerLevel * 100)}%`,
  },
  marketing: { name: '글로벌 마케팅', desc: (lv) => `PPV 기본 판매량 +${Math.round((lv - 1) * FACILITY_CONFIG.ppvBuysPerLevel * 100)}%` },
};

export const DEFAULT_FACILITIES: Facilities = { training: 1, medical: 1, marketing: 1 };
export const facilitiesOf = (s: Pick<GameState, 'promotion'>): Facilities => ({ ...DEFAULT_FACILITIES, ...(s.promotion.facilities ?? {}) });

/** 시설 효과 배수 */
export function facilityEffects(f: Facilities | undefined) {
  const v = { ...DEFAULT_FACILITIES, ...(f ?? {}) };
  const c = FACILITY_CONFIG;
  return {
    growthMult: 1 + (v.training - 1) * c.growthPerLevel,
    injuryMult: 1 - (v.medical - 1) * c.injuryCutPerLevel,
    recoveryCut: (v.medical - 1) * c.recoveryCutPerLevel,
    ppvMult: 1 + (v.marketing - 1) * c.ppvBuysPerLevel,
  };
}

export const facilityUpkeep = (s: Pick<GameState, 'promotion'>) => {
  const f = facilitiesOf(s);
  return (f.training - 1 + f.medical - 1 + f.marketing - 1) * FACILITY_CONFIG.upkeepPerLevel;
};

export const upgradeCost = (level: number) => FACILITY_CONFIG.upgradeCost[level + 1] ?? null;

export function upgradeFacility(state: GameState, key: FacilityKey): GameState {
  const cur = facilitiesOf(state)[key];
  if (cur >= FACILITY_CONFIG.maxLevel) throw new Error('이미 최고 레벨(Lv.5)입니다');
  const cost = upgradeCost(cur)!;
  if (state.promotion.funds < cost) throw new Error(`업그레이드 비용 ${usd(cost)}가 부족합니다`);
  const s = clone(state);
  s.promotion.facilities = { ...facilitiesOf(s), [key]: cur + 1 };
  addLedger(s, 'OTHER', -cost, `PI 시설 투자: ${FACILITY_INFO[key].name} Lv.${cur + 1}`);
  return s;
}
