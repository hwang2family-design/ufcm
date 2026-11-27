/**
 * 커리어 엔진 (순수 TS): 계체, 부상·회복, 경기 후 성장·노쇠화, 스카우트 총평.
 * 모든 함수는 입력 Fighter를 바꾸지 않고 새 값을 돌려줍니다.
 */
import type { Fighter, FightingStyle, StatArea, StatKey } from '../types/game';
import { clamp, type Rng } from './rng';
import { getStat, overallAverage, STAT_GROUPS, STAT_KO, withStat } from './stats';

// ─────────────────────────────────────────────────────────────
// 계체
// ─────────────────────────────────────────────────────────────

/**
 * 대회 주간 계체 실패 확률. weightCut이 높을수록 급감
 * (20 → 0.01%, 15 → 약 1%, 10 → 약 4.5%, 5 → 약 11%)
 */
export function missedWeightChance(f: Fighter): number {
  const wc = getStat(f.stats, 'weightCut');
  let p = 0.045 * Math.pow((21 - wc) / 11, 2.5);
  if (f.personality === 'VILLAIN') p *= 1.3;
  return clamp(p, 0.0001, 0.25);
}

// ─────────────────────────────────────────────────────────────
// 부상
// ─────────────────────────────────────────────────────────────

/** 부상 빈도 배율: injuryProneness 1 → 0.6배, 10 → 1.0배, 20 → 1.45배 */
export const injuryRiskMultiplier = (f: Fighter) => 0.55 + f.hiddenStats.injuryProneness * 0.045;

/** 대회 주간 훈련 중 부상 확률 */
export const trainingInjuryChance = (f: Fighter) => 0.03 * injuryRiskMultiplier(f);

/** 회복 주수: naturalFitness가 높을수록 빨리 회복 (20 → 약 0.7배, 10 → 1.0배, 1 → 1.3배) */
export function recoveryWeeks(baseWeeks: number, f: Fighter): number {
  const nf = getStat(f.stats, 'naturalFitness');
  return Math.max(1, Math.round(baseWeeks * (1.35 - nf / 30) * (0.85 + f.hiddenStats.injuryProneness * 0.015)));
}

// ─────────────────────────────────────────────────────────────
// 성장 & 노쇠화
// ─────────────────────────────────────────────────────────────

export interface StatChange {
  key: StatKey;
  delta: number;
}

export interface Development {
  fighter: Fighter;
  changes: StatChange[];
  reason: 'GROWTH' | 'CROSSOVER' | 'DECLINE' | 'MIXED' | null;
}

/** 스타일별 훈련 영역 가중치 */
const TRAINING_FOCUS: Record<FightingStyle, Record<StatArea, number>> = {
  STRIKER: { striking: 4, grappling: 1.5, mental: 1.5, physical: 2 },
  WRESTLER: { striking: 1.5, grappling: 4, mental: 1.5, physical: 2 },
  BJJ_SPECIALIST: { striking: 1.5, grappling: 4, mental: 1.5, physical: 1.5 },
  ALL_ROUNDER: { striking: 2.5, grappling: 2.5, mental: 1.5, physical: 2 },
};

/** 훈련으로 오르지 않는 스탯 (타고나거나 경기 외 요소) */
const UNTRAINABLE = new Set<StatKey>(['chin', 'showmanship', 'naturalFitness']);

/** 크로스오버 선수가 빠르게 메우는 방어 스탯 ("타격 방어" = headMovement + blocking) */
const CROSSOVER_DEFENSE: StatKey[] = ['takedownDefense', 'submissionDefense', 'headMovement', 'blocking'];

const AGING_KEYS: StatKey[] = ['footwork', 'handSpeed', 'explosiveness', 'strength', 'cardio', 'chin', 'bodyDurability', 'legDurability', 'flexibility'];

export interface FightOutcome {
  won: boolean;
  /** KO/TKO로 졌는지 (맷집 하락 위험) */
  koLoss: boolean;
}

/**
 * 경기 후 성장/노쇠화
 * - 30세 이하: 잠재력(potential) 한도 안에서 스타일 훈련 영역 스탯 상승 (ambition, 승리 보정)
 * - 크로스오버: mmaTranslation에 비례해 낮은 방어 스탯(테이크다운·서브미션·타격 방어)이 빠르게 성장
 * - 34세 이상: naturalFitness가 낮을수록 피지컬 스탯이 서서히 하락
 */
export function developAfterFight(f: Fighter, rng: Rng, outcome: FightOutcome): Development {
  let stats = f.stats;
  const changes: StatChange[] = [];
  const bump = (k: StatKey, d: number) => {
    const before = getStat(stats, k);
    stats = withStat(stats, k, before + d);
    const real = getStat(stats, k) - before;
    if (!real) return;
    const prev = changes.find((c) => c.key === k);
    if (prev) prev.delta += real;
    else changes.push({ key: k, delta: real });
  };
  let grew = false;
  let crossed = false;
  let declined = false;

  // 1. 젊은 선수 성장
  if (f.age <= 30) {
    const room = f.potential - overallAverage(stats);
    if (room > 0) {
      const expected = 1.4 * (f.hiddenStats.ambition / 12) * (f.age <= 25 ? 1.3 : 1) * Math.min(1, room / 1.5) + (outcome.won ? 0.5 : 0);
      const points = Math.floor(expected) + (rng.chance(expected % 1) ? 1 : 0);
      const focus = TRAINING_FOCUS[f.style];
      for (let i = 0; i < points; i++) {
        const pool = (Object.keys(STAT_GROUPS) as StatArea[]).flatMap((area) =>
          STAT_GROUPS[area].filter((k) => !UNTRAINABLE.has(k) && getStat(stats, k) < 20).map((k) => [k, focus[area] * (21 - getStat(stats, k))] as const),
        );
        if (!pool.length) break;
        bump(rng.weighted(pool), 1);
        grew = true;
      }
    }
  }

  // 2. 크로스오버 적응
  if (f.origin === 'CROSSOVER_BOXING' || f.origin === 'CROSSOVER_WRESTLING') {
    const t = f.hiddenStats.mmaTranslation;
    for (const k of CROSSOVER_DEFENSE) {
      const cur = getStat(stats, k);
      if (cur >= 12) continue;
      if (rng.chance((t / 20) * 0.75)) {
        bump(k, cur <= 6 && t >= 14 ? 2 : 1);
        crossed = true;
      }
    }
  }

  // 3. 노쇠화
  if (f.age >= 34) {
    const nf = getStat(stats, 'naturalFitness');
    const p = 0.06 * (f.age - 33) * (1.4 - nf / 20);
    for (const k of AGING_KEYS) {
      if (rng.chance(p)) {
        bump(k, -1);
        declined = true;
      }
    }
  }
  // KO패는 나이와 상관없이 맷집을 깎을 수 있음 (30세 이상에서 더 쉽게)
  if (outcome.koLoss && rng.chance(f.age >= 30 ? 0.35 : 0.15)) {
    bump('chin', -1);
    declined = true;
  }

  const flags = [grew || crossed, declined].filter(Boolean).length;
  const reason = !changes.length ? null : flags > 1 ? 'MIXED' : declined ? 'DECLINE' : crossed && !grew ? 'CROSSOVER' : 'GROWTH';
  return { fighter: changes.length ? { ...f, stats } : f, changes, reason };
}

export const describeChanges = (changes: StatChange[]) =>
  changes.map((c) => `${STAT_KO[c.key]} ${c.delta > 0 ? '+' : ''}${c.delta}`).join(', ');

// ─────────────────────────────────────────────────────────────
// 스카우트 총평 (스카우팅 후 공개)
// ─────────────────────────────────────────────────────────────

export function scoutReport(f: Fighter): string {
  const g = (k: StatKey) => getStat(f.stats, k);
  const h = f.hiddenStats;
  const notes: string[] = [];
  const strengths = (Object.values(STAT_GROUPS).flat() as StatKey[])
    .filter((k) => !['weightCut', 'showmanship', 'naturalFitness'].includes(k))
    .sort((a, b) => g(b) - g(a))
    .slice(0, 3)
    .map((k) => `${STAT_KO[k]}(${g(k)})`);
  notes.push(`최대 무기는 ${strengths.join(', ')}입니다.`);

  if (g('takedownDefense') <= 8) notes.push('테이크다운 방어가 매우 약합니다. 레슬러와 붙이면 대참사가 날 수 있습니다.');
  if (g('submissionDefense') <= 8) notes.push('서브미션 방어가 백지 수준입니다. 주짓떼로는 피해야 합니다.');
  if ((g('headMovement') + g('blocking')) / 2 <= 8) notes.push('타격 방어가 허술해 강타자에게 위험합니다.');
  if (g('chin') <= 9) notes.push('맷집이 약해 한 방에 무너질 수 있습니다.');

  if (h.consistency <= 7) notes.push('경기력 기복이 심합니다. 같은 상대에게도 결과가 크게 갈릴 수 있습니다.');
  else if (h.consistency >= 16) notes.push('언제나 제 실력을 내는 안정적인 선수입니다.');
  if (h.importantMatches >= 16) notes.push('큰 무대에서 오히려 강해지는 강심장입니다.');
  else if (h.importantMatches <= 6) notes.push('메인 이벤트 압박에 약한 모습을 보입니다.');
  if (h.injuryProneness >= 14) notes.push('부상이 잦은 체질이라 장기 계약은 신중해야 합니다.');
  if (h.dirtiness >= 14) notes.push('반칙 성향이 있어 감점 위험이 있습니다.');
  if ((f.origin === 'CROSSOVER_BOXING' || f.origin === 'CROSSOVER_WRESTLING') && h.mmaTranslation >= 14) notes.push('MMA 적응력이 뛰어나 약점을 빠르게 메울 것으로 보입니다.');
  else if (f.origin !== 'HOMEGROWN' && f.origin !== 'RIVAL_MMA' && h.mmaTranslation <= 9) notes.push('MMA 적응이 더딜 것으로 보입니다.');
  if (h.ambition >= 16 && f.age <= 28) notes.push('야망이 커서 훈련량이 많고 빠르게 성장할 재목입니다.');

  return notes.join(' ');
}
