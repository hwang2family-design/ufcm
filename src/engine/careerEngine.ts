/**
 * 커리어 엔진 (순수 TS): 계체, 부상·회복, 경기 후 성장·노쇠화, 스카우트 총평.
 * 모든 함수는 입력 Fighter를 바꾸지 않고 새 값을 돌려줍니다.
 */
import type { Fighter, FightingStyle, StatArea, StatKey, TrainingFocus } from '../types/game';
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

/** 변화 기록 도우미 */
function tracker(f: Fighter) {
  let stats = f.stats;
  const changes: StatChange[] = [];
  const bump = (k: StatKey, d: number) => {
    const before = getStat(stats, k);
    stats = withStat(stats, k, before + d);
    const real = getStat(stats, k) - before;
    if (!real) return 0;
    const prev = changes.find((c) => c.key === k);
    if (prev) prev.delta += real;
    else changes.push({ key: k, delta: real });
    return real;
  };
  return { bump, get stats() { return stats; }, changes };
}

/**
 * 경기 후 변화 (실전 경험). 꾸준한 성장·크로스오버 적응·노쇠화는 주간 훈련 캠프(weeklyTraining)에서 처리
 * - 30세 이하 승자: 잠재력 한도 안에서 실전 경험으로 스타일 주력 스탯 +1 (확률)
 * - KO패: 맷집 하락 위험 (30세 이상에서 더 쉽게)
 */
export function developAfterFight(f: Fighter, rng: Rng, outcome: FightOutcome): Development {
  const t = tracker(f);
  let grew = false;
  let declined = false;

  if (f.age <= 30 && outcome.won && f.potential - overallAverage(t.stats) > 0 && rng.chance(0.35 + f.hiddenStats.ambition / 60)) {
    const focus = TRAINING_FOCUS[f.style];
    const pool = (Object.keys(STAT_GROUPS) as StatArea[]).flatMap((area) =>
      STAT_GROUPS[area].filter((k) => !UNTRAINABLE.has(k) && getStat(t.stats, k) < 20).map((k) => [k, focus[area] * (21 - getStat(t.stats, k))] as const),
    );
    if (pool.length && t.bump(rng.weighted(pool), 1)) grew = true;
  }
  if (outcome.koLoss && rng.chance(f.age >= 30 ? 0.35 : 0.15)) {
    if (t.bump('chin', -1)) declined = true;
  }

  const changes = t.changes;
  const reason = !changes.length ? null : grew && declined ? 'MIXED' : declined ? 'DECLINE' : 'GROWTH';
  return { fighter: changes.length ? { ...f, stats: t.stats } : f, changes, reason };
}

// ─────────────────────────────────────────────────────────────
// 주간 훈련 캠프
// ─────────────────────────────────────────────────────────────

/** 집중 훈련 과제별 대상 스탯과 가중치 */
export const TRAINING_PLANS: Record<Exclude<TrainingFocus, 'BALANCED'>, Partial<Record<StatKey, number>>> = {
  STRIKING_DEFENSE: { headMovement: 3, blocking: 3, footwork: 1.5, distanceControl: 1.5, counterStriking: 1 },
  TAKEDOWN_DEFENSE: { takedownDefense: 3, submissionDefense: 3, cageEscape: 2, scrambling: 1.5, clinchControl: 1 },
  GROUND_GAME: { takedownOffense: 2, chainWrestling: 1.5, topControl: 2, guardPassing: 1.5, submissionOffense: 2, guardPlay: 1.5, groundAndPound: 1 },
  CONDITIONING: { cardio: 3, bodyDurability: 2, legDurability: 2, strength: 1.5, paceControl: 1, chin: 0.5 },
};

export const TRAINING_KO: Record<TrainingFocus, { name: string; desc: string }> = {
  BALANCED: { name: '균형 훈련', desc: '스타일에 맞춰 전 영역을 고르게 훈련합니다.' },
  STRIKING_DEFENSE: { name: '타격 방어', desc: '헤드 무브먼트·블로킹·풋워크·거리 조절을 집중 훈련합니다.' },
  TAKEDOWN_DEFENSE: { name: '테이크다운·서브미션 방어', desc: '테이크다운 방어·서브미션 방어·케이지 탈출을 집중 훈련합니다.' },
  GROUND_GAME: { name: '그라운드 공격', desc: '레슬링 공격과 주짓수(탑 컨트롤·패스·서브미션)를 집중 훈련합니다.' },
  CONDITIONING: { name: '컨디셔닝', desc: '체력·맷집·몸통/다리 내구도를 단련합니다. 노쇠화도 늦춰집니다.' },
};

/** 크로스오버 선수의 약점 방어 스탯이 이 값 미만이면 빠르게 보완 */
const CROSSOVER_CAP = 12;

/**
 * 주간 훈련 (매주 호출). 누적치(trainingProgress)가 1.0을 넘으면 해당 스탯 +1
 * - 30세 이하: 잠재력 한도 안에서 집중 과제 영역이 성장 (야망·나이 보정, 부상 중엔 30%)
 * - 크로스오버(복싱·레슬링 출신): mmaTranslation에 비례해 약점 방어 스탯이 빠르게 상승 (나이·잠재력 무관)
 * - 34세 이상: naturalFitness가 낮을수록 피지컬 스탯이 서서히 하락 (컨디셔닝 과제면 40% 완화)
 */
export function weeklyTraining(f: Fighter, rng: Rng, growthMult = 1): { fighter: Fighter; changes: StatChange[] } {
  const focus: TrainingFocus = f.trainingFocus ?? 'BALANCED';
  const progress: Partial<Record<StatKey, number>> = { ...(f.trainingProgress ?? {}) };
  const t = tracker(f);
  const injured = f.status === 'INJURED' || Boolean(f.injury);
  const add = (k: StatKey, amount: number) => (progress[k] = (progress[k] ?? 0) + amount);

  // 1. 성장
  if (f.age <= 30) {
    const room = f.potential - overallAverage(t.stats);
    if (room > 0) {
      let points = 0.32 * (f.hiddenStats.ambition / 12) * (f.age <= 23 ? 1.5 : f.age <= 26 ? 1.25 : 1) * Math.min(1, room / 1.5);
      if (injured) points *= 0.3;
      points *= growthMult; // 퍼포먼스 인스티튜트 감독의 육성 능력
      const plan: Array<readonly [StatKey, number]> =
        focus === 'BALANCED'
          ? (Object.keys(STAT_GROUPS) as StatArea[]).flatMap((area) =>
              STAT_GROUPS[area].filter((k) => !UNTRAINABLE.has(k)).map((k) => [k, TRAINING_FOCUS[f.style][area]] as const),
            )
          : (Object.entries(TRAINING_PLANS[focus]) as Array<[StatKey, number]>);
      // 집중 과제는 대상이 좁아서 같은 노력으로 해당 스탯이 훨씬 빨리 오름
      const pool = plan.filter(([k]) => getStat(t.stats, k) < 20).map(([k, w]) => [k, w * (21 - getStat(t.stats, k))] as const);
      // 한 주 훈련량을 2~3개 스탯에 나눠서 누적
      for (let i = 0; i < 3 && pool.length; i++) add(rng.weighted(pool), points / 3);
    }
  }

  // 2. 크로스오버 적응
  if (f.origin === 'CROSSOVER_BOXING' || f.origin === 'CROSSOVER_WRESTLING') {
    const tr = f.hiddenStats.mmaTranslation;
    const weak = CROSSOVER_DEFENSE.filter((k) => getStat(t.stats, k) < CROSSOVER_CAP);
    for (const k of weak) {
      const boosted =
        (focus === 'STRIKING_DEFENSE' && (k === 'headMovement' || k === 'blocking')) ||
        (focus === 'TAKEDOWN_DEFENSE' && (k === 'takedownDefense' || k === 'submissionDefense'));
      const lowBonus = getStat(t.stats, k) <= 6 ? 1.3 : 1;
      add(k, (tr / 20) * 0.16 * lowBonus * (boosted ? 1.8 : 1) * (injured ? 0.4 : 1));
    }
  }

  // 누적치 정산 (성장)
  for (const [k, v] of Object.entries(progress) as Array<[StatKey, number]>) {
    if (v < 1) continue;
    const whole = Math.floor(v);
    const isCrossover = CROSSOVER_DEFENSE.includes(k) && getStat(t.stats, k) < CROSSOVER_CAP && f.origin.startsWith('CROSSOVER');
    const capped = !isCrossover && overallAverage(t.stats) >= f.potential;
    if (!capped) t.bump(k, whole);
    progress[k] = v - whole;
  }

  // 3. 노쇠화
  if (f.age >= 34) {
    const nf = getStat(t.stats, 'naturalFitness');
    const p = 0.003 * (f.age - 33) * (1.4 - nf / 20) * (focus === 'CONDITIONING' ? 0.6 : 1);
    for (const k of AGING_KEYS) if (rng.chance(p)) t.bump(k, -1);
  }

  const changed = t.changes.length > 0;
  return { fighter: { ...f, stats: changed ? t.stats : f.stats, trainingProgress: progress }, changes: t.changes };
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
