/**
 * 커리어 엔진 (순수 TS): 계체, 부상·회복, 경기 후 성장·노쇠화, 스카우트 총평.
 * 모든 함수는 입력 Fighter를 바꾸지 않고 새 값을 돌려줍니다.
 */
import type { Fighter, FightingStyle, StatArea, StatKey, TrainingFocus } from '../types/game';
import { clamp, type Rng } from './rng';
import { getStat, overallAverage, STAT_GROUPS, STAT_KO, statCap, withStat } from './stats';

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
    // 스페셜리스트 핵심 스탯은 25까지, 이미 20을 넘긴 스탯은 그 값이 상한 (일반 훈련으로 상한이 깎이지 않음)
    stats = withStat(stats, k, before + d, Math.max(statCap(f.specialistTag, k), before));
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

// ─────────────────────────────────────────────────────────────
// 성향 기반 은퇴 고민 (강제 은퇴 없음)
// ─────────────────────────────────────────────────────────────

export const RETIREMENT_CONFIG = {
  /** 은퇴 고민이 시작되는 나이 */
  ageStart: 35,
  /** 연패 기준 */
  losingStreak: 3,
  /** 사기 저하 기준 */
  lowMorale: 40,
  /** 주간 확률 상한 */
  maxWeekly: 0.2,
  /** 명예 은퇴: 파이트 IQ 이상 · 금전욕 이하 · 나이 이상 */
  honorIq: 14,
  honorGreed: 8,
  honorAge: 31,
  /** 이 나이 미만은 은퇴 확률 크게 감소 */
  youngAge: 29,
  youngMult: 0.12,
  /** youngAge ~ ageStart 구간 배율 */
  primeMult: 0.5,
} as const;

/** 선수 이름에서 만든 고정 난수 (-1 ~ 1): 같은 선수는 늘 같은 성향 */
function idNoise(id: string): number {
  let h = 2166136261;
  for (let i = 0; i < id.length; i++) h = Math.imul(h ^ id.charCodeAt(i), 16777619) >>> 0;
  return ((h % 2001) - 1000) / 1000;
}

/**
 * 금전욕 (1~20, 히든 6종에서 파생한 성향 추정치)
 * 트래시토커·악동, 쇼맨십, 고액 계약일수록 높고 신사·베테랑은 낮음
 */
export function greedOf(f: Fighter): number {
  let g = 10 + idNoise(f.id) * 3;
  if (f.personality === 'TRASH_TALKER') g += 3;
  else if (f.personality === 'VILLAIN') g += 4;
  else if (f.personality === 'GENTLEMAN') g -= 2;
  else if (f.personality === 'VETERAN') g -= 1;
  g += (getStat(f.stats, 'showmanship') - 10) * 0.25;
  if (f.contract.fightMoney >= 500_000) g += 2;
  else if (f.contract.fightMoney >= 150_000) g += 1;
  if (f.origin === 'CROSSOVER_BOXING') g += 1.5;
  return Math.max(1, Math.min(20, Math.round(g)));
}

export interface RetirementRisk {
  /** 이번 주 은퇴를 고민할 확률 */
  weekly: number;
  /** 화면 표시용 요인 */
  factors: string[];
}

/**
 * 주간 은퇴 고민 확률: 나이(35+), 연패(3연패+), KO패 누적, 사기 저하가 올리고
 * 야망·금전욕이 높으면 크게 낮아져 현역을 고집합니다.
 * koLosses = 커리어 KO/TKO 패 (단체 기록), recentKo = 최근 3경기 KO패
 */
export function retirementRisk(f: Fighter, opts: { koLosses: number; recentKo: number }): RetirementRisk {
  const c = RETIREMENT_CONFIG;
  const factors: string[] = [];
  let p = 0;
  if (f.age >= c.ageStart) {
    p += 0.0035 * Math.pow(f.age - c.ageStart + 1, 1.5);
    factors.push(`${f.age}세`);
  }
  const losing = Math.max(0, -f.record.streak);
  if (losing >= c.losingStreak) {
    p += 0.008 * (losing - c.losingStreak + 1);
    factors.push(`${losing}연패`);
  }
  if (opts.recentKo > 0) {
    p += 0.007 * opts.recentKo;
    factors.push(`최근 KO패 ${opts.recentKo}회`);
  }
  if (opts.koLosses >= 3) {
    p += 0.003 * (opts.koLosses - 2);
    factors.push(`누적 KO패 ${opts.koLosses}회`);
  }
  if (f.morale < c.lowMorale) {
    p += (c.lowMorale - f.morale) * 0.0003;
    factors.push(`사기 ${Math.round(f.morale)}`);
  }
  if (p <= 0) return { weekly: 0, factors };
  // 성향: 야망·금전욕이 높으면 현역 고집 (각각 최대 약 0.45배)
  const amb = f.hiddenStats.ambition;
  const greed = greedOf(f);
  p *= 1.35 - amb * 0.045;
  p *= 1.3 - greed * 0.04;
  if (amb >= 15 || greed >= 15) factors.push(amb >= greed ? '야망이 커서 현역 고집' : '돈을 더 벌고 싶어 현역 고집');
  // 챔피언·톱 랭커는 쉽게 내려오지 않음
  if (f.rank === 0) p *= 0.35;
  else if (f.rank !== null && f.rank <= 5) p *= 0.7;
  // 젊은 선수는 연패·KO패가 겹쳐도 은퇴까지는 잘 가지 않음
  if (f.age < c.youngAge) p *= c.youngMult;
  else if (f.age < c.ageStart) p *= c.primeMult;
  return { weekly: clamp(p, 0, c.maxWeekly), factors };
}

/**
 * 경기 직후 명예 은퇴 결심 확률: 파이트 IQ가 높고 금전욕이 낮은 선수가
 * 큰 패배(KO패·타이틀 상실) 직후, 또는 타이틀 방어 직후 박수 칠 때 떠나는 선택
 */
export function honorableRetirementChance(f: Fighter, ctx: { bigLoss: boolean; titleDefense: boolean }): number {
  const c = RETIREMENT_CONFIG;
  if (f.age < c.honorAge || (!ctx.bigLoss && !ctx.titleDefense)) return 0;
  const iq = getStat(f.stats, 'fightIQ');
  const greed = greedOf(f);
  if (iq < c.honorIq || greed > c.honorGreed) return 0;
  const base = ctx.bigLoss ? 0.12 : 0.06;
  return clamp(base + (iq - c.honorIq) * 0.02 + (c.honorGreed - greed) * 0.015 + Math.max(0, f.age - 33) * 0.03, 0, 0.6);
}

/**
 * 은퇴 재고 설득 성공 확률
 * - FAREWELL(성대한 고별전): 인기·야망이 높을수록, 수석 매치메이커 능력이 좋을수록
 * - RAISE(파이트머니 25% 인상): 금전욕이 높을수록, CBO 협상력이 좋을수록
 * staff = 0~1 (매치메이커 매치메이킹 / CBO 협상)
 */
export function persuadeChance(f: Fighter, action: 'FAREWELL' | 'RAISE', staff: { matchmaker: number; cbo: number }): number {
  const greed = greedOf(f);
  const amb = f.hiddenStats.ambition;
  let p =
    action === 'FAREWELL'
      ? 0.3 + (f.popularity - 50) * 0.004 + (amb - 10) * 0.015 + staff.matchmaker * 0.15
      : 0.22 + (greed - 10) * 0.04 + (amb - 10) * 0.01 + staff.cbo * 0.2;
  p -= Math.max(0, f.age - 37) * 0.04;
  p -= Math.max(0, -f.record.streak - 2) * 0.05;
  return clamp(p, 0.05, 0.9);
}
