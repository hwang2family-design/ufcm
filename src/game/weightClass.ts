/**
 * 3체급 구조: 페더급(145 lb) · 라이트급(155 lb) · 웰터급(170 lb)
 *
 * - 랭킹의 원본은 각 선수의 rank(주 체급 안에서 0 = 챔피언, 1~15)와 titles(보유 벨트)입니다.
 *   GameState.champions / rankings / titleReigns 는 syncDivisions()가 매번 그 원본에서 다시 만듭니다.
 * - 더블 챔피언: 주 체급 벨트는 rank 0, 다른 체급 벨트는 titles에만 들어갑니다.
 * - P4P: 벨트·방어 횟수·이긴 상대 랭킹·연승·OVR을 합산한 3체급 통합 Top 15
 * - 슈퍼파이트: 인접 체급 챔피언끼리 (한쪽이 2차 방어 이상 또는 인기도 88+), 승자는 두 벨트 보유
 * - 체급 이동: 인접 체급으로만. 월장 시 계체 실패 기록 초기화 + 맷집·체력 +1, 랭킹은 기존 위상에 따라 #8~#15 또는 언랭커
 */
import type { Fighter, GameState, ID, TitleReign, Week, WeightClass } from '../types/game';
import { clone, pushInbox, signedFighters } from './core';
import { overallRating } from '../engine/stats';
import { refillRankings } from './contracts';
import { pushNews } from './news';
import { josa } from '../engine/matchSimulator';

export const WEIGHT_CLASSES: WeightClass[] = ['FEATHERWEIGHT', 'LIGHTWEIGHT', 'WELTERWEIGHT'];

export const WEIGHT_CLASS_INFO: Record<WeightClass, { ko: string; lbs: number; short: string }> = {
  FEATHERWEIGHT: { ko: '페더급', lbs: 145, short: 'FW' },
  LIGHTWEIGHT: { ko: '라이트급', lbs: 155, short: 'LW' },
  WELTERWEIGHT: { ko: '웰터급', lbs: 170, short: 'WW' },
};

/** 예: "페더급 (145 lb)" */
export const weightClassLabel = (wc: WeightClass) => `${WEIGHT_CLASS_INFO[wc].ko} (${WEIGHT_CLASS_INFO[wc].lbs} lb)`;
/** 예: "페더급" */
export const weightClassKo = (wc: WeightClass) => WEIGHT_CLASS_INFO[wc].ko;
export const weightClassLbs = (wc: WeightClass) => WEIGHT_CLASS_INFO[wc].lbs;

export const isWeightClass = (v: unknown): v is WeightClass => typeof v === 'string' && (WEIGHT_CLASSES as string[]).includes(v);

/** 한 칸 위/아래 체급 (없으면 null) */
export function adjacentClass(wc: WeightClass, dir: 'UP' | 'DOWN'): WeightClass | null {
  const i = WEIGHT_CLASSES.indexOf(wc) + (dir === 'UP' ? 1 : -1);
  return WEIGHT_CLASSES[i] ?? null;
}
export const areAdjacent = (a: WeightClass, b: WeightClass) => Math.abs(WEIGHT_CLASSES.indexOf(a) - WEIGHT_CLASSES.indexOf(b)) === 1;
export const heavierClass = (a: WeightClass, b: WeightClass) => (WEIGHT_CLASSES.indexOf(a) >= WEIGHT_CLASSES.indexOf(b) ? a : b);

export const emptyDivisionRecord = <T>(v: () => T): Record<WeightClass, T> => ({ FEATHERWEIGHT: v(), LIGHTWEIGHT: v(), WELTERWEIGHT: v() });

/** 소속 선수가 있는 체급 (화면 탭·자동 편성 대상) */
export function activeClasses(s: Pick<GameState, 'fighters'>): WeightClass[] {
  const present = new Set(Object.values(s.fighters).filter((f) => f.status !== 'FREE_AGENT' && f.status !== 'RETIRED').map((f) => f.weightClass));
  return WEIGHT_CLASSES.filter((wc) => present.has(wc));
}

export const WEIGHT_CLASS_CONFIG = {
  /** 슈퍼파이트 자격: 타이틀 방어 횟수 / 인기도 */
  superfightDefenses: 2,
  superfightPopularity: 88,
  /** 슈퍼파이트 보너스 */
  superfightHype: 20,
  superfightPpvMult: 1.25,
  /** 더블 챔피언이 한쪽 체급 타이틀전을 이 주수 이상 안 치르면 반납 압박 기사 */
  relinquishPressureWeeks: 32,
  /** 같은 체급 반납 압박 기사 재발행 간격 */
  pressureNewsGap: 8,
  /** 계체 실패 누적 이 횟수 이상이면 월장 권고 */
  forcedMoveMisses: 2,
  /** 월장 시 보정 */
  moveUpBonus: { chin: 1, cardio: 1 },
  /** 월장 권고(선수 판단) 수락 확률 */
  adviseAcceptBase: 0.55,
  /** 체급 이동 후 랭킹 재배치: 이전 랭킹 → 새 체급 랭킹 */
  reseat: [
    { maxRank: 3, newRank: 8 },
    { maxRank: 7, newRank: 10 },
    { maxRank: 11, newRank: 13 },
    { maxRank: 15, newRank: 15 },
  ],
  /** 슈퍼파이트에서 원래 체급보다 무거운 체급으로 싸우는 선수의 힘·파워 페널티 */
  fightingUpPenalty: { strength: 1, punchPower: 0.5 },
} as const;

// ─────────────────────────────────────────────────────────────
// 챔피언 · 랭킹 동기화
// ─────────────────────────────────────────────────────────────

const holds = (f: Fighter, wc: WeightClass) => (f.titles ?? []).includes(wc);

/** 이 체급의 현 챔피언 (주 체급 챔피언 또는 다른 체급에서 온 더블 챔피언) */
export function championOf(s: Pick<GameState, 'fighters'>, wc: WeightClass): Fighter | null {
  const signed = Object.values(s.fighters).filter((f) => f.status !== 'FREE_AGENT' && f.status !== 'RETIRED');
  return signed.find((f) => f.weightClass === wc && f.rank === 0) ?? signed.find((f) => f.weightClass !== wc && holds(f, wc)) ?? null;
}

/** 이 체급 벨트가 다른 체급 선수(더블 챔피언)에게 있음 → 랭킹 1위를 자동으로 챔피언으로 올리면 안 됨 */
export const titleHeldFromOtherClass = (s: Pick<GameState, 'fighters'>, wc: WeightClass) =>
  Object.values(s.fighters).some((f) => f.status !== 'FREE_AGENT' && f.status !== 'RETIRED' && f.weightClass !== wc && holds(f, wc));

/**
 * 원본(rank·titles)에서 champions / rankings / titleReigns를 다시 만듦.
 * - 주 체급 rank 0 ⇔ titles에 주 체급 포함
 * - FA·은퇴 선수의 벨트는 반납(공석)
 * - 한 체급에 챔피언이 둘이면 주 체급 챔피언이 우선, 다른 쪽 titles에서 제거
 */
export function syncDivisions(s: GameState) {
  for (const f of Object.values(s.fighters)) {
    f.titles ??= [];
    f.weightCutMisses ??= 0;
    if (f.status === 'FREE_AGENT' || f.status === 'RETIRED') {
      f.titles = [];
      if (f.rank === 0) f.rank = null;
      continue;
    }
    const others = f.titles.filter((t) => t !== f.weightClass);
    f.titles = f.rank === 0 ? [f.weightClass, ...others] : others;
  }
  s.champions ??= emptyDivisionRecord(() => null);
  s.rankings ??= emptyDivisionRecord(() => [] as ID[]);
  s.titleReigns ??= emptyDivisionRecord(() => null as TitleReign | null);
  s.interimChampions ??= emptyDivisionRecord(() => null as ID | null);
  s.interimSinceWeek ??= emptyDivisionRecord(() => null as Week | null);
  s.p4pRankings ??= [];
  for (const wc of WEIGHT_CLASSES) {
    const signed = signedFighters(s);
    const primary = signed.find((f) => f.weightClass === wc && f.rank === 0);
    if (primary) for (const f of signed) if (f.id !== primary.id && f.weightClass !== wc && holds(f, wc)) f.titles = f.titles.filter((t) => t !== wc);
    const champ = championOf(s, wc);
    s.champions[wc] = champ?.id ?? null;
    s.rankings[wc] = signed
      .filter((f) => f.weightClass === wc && f.rank !== null && f.rank > 0)
      .sort((a, b) => a.rank! - b.rank!)
      .slice(0, 15)
      .map((f) => f.id);
    const reign = s.titleReigns[wc];
    if (!champ) s.titleReigns[wc] = null;
    else if (!reign || reign.championId !== champ.id) s.titleReigns[wc] = { championId: champ.id, sinceWeek: s.currentWeek, defenses: 0, lastTitleFightWeek: s.currentWeek };
  }
}

/** 이 선수가 보유한 벨트 체급들의 재위 기록 */
export const reignsOf = (s: GameState, id: ID) => WEIGHT_CLASSES.map((wc) => s.titleReigns?.[wc]).filter((r): r is TitleReign => Boolean(r && r.championId === id));

export const totalDefenses = (s: GameState, id: ID) => reignsOf(s, id).reduce((a, r) => a + r.defenses, 0);

// ─────────────────────────────────────────────────────────────
// P4P (3체급 통합)
// ─────────────────────────────────────────────────────────────

export const P4P_CONFIG = {
  size: 15,
  perTitle: 40,
  perDefense: 7,
  /** 체급 랭킹 점수: (16 - 랭킹) × */
  perRankStep: 2,
  perOvr: 3,
  perWinStreak: 2.5,
  /** 최근 5승 상대의 현재 랭킹 가치 (챔피언 15, 1위 14 … 15위 0.5) */
  perBeatenRank: 1.2,
  recentWins: 5,
} as const;

export function p4pScore(s: GameState, f: Fighter): number {
  const c = P4P_CONFIG;
  const titles = (f.titles ?? []).length;
  const rankPts = f.rank === null ? 0 : f.rank === 0 ? 16 * c.perRankStep : (16 - f.rank) * c.perRankStep;
  const wins = s.fightHistory
    .filter((h) => h.winnerId === f.id)
    .sort((a, b) => b.week - a.week)
    .slice(0, c.recentWins);
  const beaten = wins.reduce((a, h) => {
    const opp = s.fighters[h.fighterAId === f.id ? h.fighterBId : h.fighterAId];
    if (!opp || opp.rank === null) return a;
    return a + (opp.rank === 0 ? 15 : Math.max(0.5, 15 - opp.rank));
  }, 0);
  return titles * c.perTitle + totalDefenses(s, f.id) * c.perDefense + rankPts + overallRating(f.stats) * c.perOvr + Math.max(0, f.record.streak) * c.perWinStreak + beaten * c.perBeatenRank;
}

/** 챔피언·랭커 대상 P4P Top 15 */
export function computeP4P(s: GameState): ID[] {
  return signedFighters(s)
    .filter((f) => f.rank !== null || (f.titles ?? []).length > 0)
    .map((f) => ({ id: f.id, v: p4pScore(s, f) }))
    .sort((a, b) => b.v - a.v)
    .slice(0, P4P_CONFIG.size)
    .map((x) => x.id);
}

// ─────────────────────────────────────────────────────────────
// 더블 챔피언 슈퍼파이트
// ─────────────────────────────────────────────────────────────

/** 이 챔피언이 슈퍼파이트를 요구할 자격이 있는지 (2차 방어 이상 또는 인기도 88+) */
export function superfightEligible(s: GameState, f: Fighter): boolean {
  if (!(f.titles ?? []).length) return false;
  return totalDefenses(s, f.id) >= WEIGHT_CLASS_CONFIG.superfightDefenses || f.popularity >= WEIGHT_CLASS_CONFIG.superfightPopularity;
}

/** 두 선수 슈퍼파이트 가능 여부 (가능하면 null, 아니면 이유) */
export function superfightIssue(s: GameState, a: Fighter, b: Fighter): string | null {
  const aw = a.titles ?? [];
  const bw = b.titles ?? [];
  if (!aw.length || !bw.length) return '슈퍼파이트는 두 선수 모두 현역 챔피언이어야 합니다';
  const pair = aw.flatMap((x) => bw.map((y) => [x, y] as const)).find(([x, y]) => areAdjacent(x, y));
  if (!pair) return '슈퍼파이트는 인접 체급(페더↔라이트, 라이트↔웰터) 챔피언끼리만 가능합니다';
  if (!superfightEligible(s, a) && !superfightEligible(s, b)) return `한쪽 챔피언이 ${WEIGHT_CLASS_CONFIG.superfightDefenses}차 방어 이상이거나 인기도 ${WEIGHT_CLASS_CONFIG.superfightPopularity} 이상이어야 합니다`;
  return null;
}

/** 슈퍼파이트가 열리는 체급 (두 벨트 중 무거운 쪽) */
export function superfightClass(a: Fighter, b: Fighter): WeightClass {
  const pair = (a.titles ?? []).flatMap((x) => (b.titles ?? []).map((y) => [x, y] as const)).find(([x, y]) => areAdjacent(x, y));
  return pair ? heavierClass(pair[0], pair[1]) : heavierClass(a.weightClass, b.weightClass);
}

/** 이 경기에서 두 선수가 걸고 싸우는 벨트 (슈퍼파이트 = 인접한 두 벨트) */
export function beltsOnLine(a: Fighter, b: Fighter): WeightClass[] {
  const pair = (a.titles ?? []).flatMap((x) => (b.titles ?? []).map((y) => [x, y] as const)).find(([x, y]) => areAdjacent(x, y));
  return pair ? [pair[0], pair[1]] : [];
}

/**
 * 슈퍼파이트 결과 반영: 걸린 벨트는 경기 체급(boutClass) 하나뿐입니다.
 * - 도전자(아래 체급 챔피언) 승: 자기 체급 벨트를 유지한 채 boutClass 벨트를 더해 더블 챔피언
 * - 방어자 승: boutClass 벨트 방어 +1, 패한 도전자는 자기 체급 벨트를 그대로 갖고 복귀
 * - 어떤 경우에도 boutClass가 아닌 벨트는 주인이 바뀌지 않음
 * (일반 랭킹 갱신에서는 슈퍼파이트를 제외합니다)
 */
export function applySuperfightResult(s: GameState, boutWinnerId: ID | null, aId: ID, bId: ID, week: Week, boutClass?: WeightClass) {
  const a = s.fighters[aId];
  const b = s.fighters[bId];
  const wc = boutClass ?? superfightClass(a, b);
  if (!boutWinnerId) {
    if (holds(a, wc) || holds(b, wc)) touchReign(s, wc, week, true);
    return;
  }
  const w = s.fighters[boutWinnerId];
  const l = w.id === a.id ? b : a;
  if (holds(w, wc)) {
    // 방어 성공: 경기 체급 벨트만 방어, 패자의 벨트는 건드리지 않음
    touchReign(s, wc, week, true);
    pushNews(s, {
      category: 'TITLE',
      headline: `${w.nameKo}, ${weightClassKo(wc)} 벨트 방어! ${l.nameKo}의 더블 챔피언 도전 무산`,
      body: `${josa(w.nameKo, '이/가')} 챔피언 대 챔피언 슈퍼파이트에서 승리하며 ${weightClassLabel(wc)} 타이틀을 지켰다. ${josa(l.nameKo, '은/는')} ${(l.titles ?? []).map(weightClassLabel).join('·') || '원래'} 벨트를 그대로 지닌 채 본래 체급으로 돌아간다.`,
      relatedFighterIds: [w.id, l.id],
    });
    return;
  }
  // 도전 성공: 경기 체급 벨트 하나만 승자에게 넘어감
  if (holds(l, wc)) {
    l.titles = (l.titles ?? []).filter((t) => t !== wc);
    if (l.rank === 0 && l.weightClass === wc) {
      // 패자 주 체급: 1위로 내려가고 기존 랭커 한 칸씩 밀림
      for (const x of signedFighters(s)) if (x.weightClass === wc && x.rank !== null && x.rank > 0) x.rank = x.rank + 1 > 15 ? null : x.rank + 1;
      l.rank = 1;
    }
  }
  w.titles = [...new Set([...(w.titles ?? []), wc])];
  if (w.weightClass === wc && w.rank !== 0) {
    // 승자의 주 체급 벨트 탈환: 승자 자리를 비우고 아래 랭커가 한 칸씩 올라감
    const old = w.rank;
    if (old !== null) for (const x of signedFighters(s)) if (x.id !== w.id && x.weightClass === wc && x.rank !== null && x.rank > old) x.rank -= 1;
    w.rank = 0;
  }
  syncDivisions(s);
  // 새로 딴 벨트 재위 시작 + 원래 벨트는 방어 횟수 없이 활동 기록만 (반납 압박 기준)
  for (const t of w.titles) {
    const r = s.titleReigns[t];
    if (r && r.championId === w.id) r.lastTitleFightWeek = week;
  }
  pushNews(s, {
    category: 'TITLE',
    headline: `${w.nameKo}, ${weightClassKo(wc)} 벨트까지! 더블 챔피언 탄생`,
    body: `${josa(w.nameKo, '이/가')} ${l.nameKo}와의 슈퍼파이트에서 승리하며 ${(w.titles ?? []).map(weightClassLabel).join('과 ')} 벨트를 동시에 보유하게 됐다.`,
    relatedFighterIds: [w.id, l.id],
  });
}

/** 타이틀전을 치른 체급의 재위 기록 갱신 (방어 성공이면 defenses +1) */
export function touchReign(s: GameState, wc: WeightClass, week: Week, defended: boolean) {
  const r = s.titleReigns?.[wc];
  if (!r) return;
  r.lastTitleFightWeek = week;
  if (defended) r.defenses += 1;
}

/** 매주: 더블 챔피언이 한쪽 체급 타이틀전을 32주 이상 안 치르면 반납 압박 기사 */
export function relinquishPressure(s: GameState) {
  for (const wc of WEIGHT_CLASSES) {
    const r = s.titleReigns?.[wc];
    if (!r) continue;
    const f = s.fighters[r.championId];
    if (!f || (f.titles ?? []).length < 2) continue;
    const idle = s.currentWeek - r.lastTitleFightWeek;
    if (idle < WEIGHT_CLASS_CONFIG.relinquishPressureWeeks) continue;
    if (r.pressureNewsWeek !== undefined && s.currentWeek - r.pressureNewsWeek < WEIGHT_CLASS_CONFIG.pressureNewsGap) continue;
    r.pressureNewsWeek = s.currentWeek;
    const top = s.rankings?.[wc]?.[0] ? s.fighters[s.rankings[wc][0]] : null;
    pushNews(s, {
      category: 'TITLE',
      headline: `${weightClassKo(wc)} ${idle}주째 방어전 없음… ${f.nameKo}에 벨트 반납 압박`,
      body: `더블 챔피언 ${josa(f.nameKo, '은/는')} ${weightClassLabel(wc)} 벨트를 ${idle}주 동안 걸지 않았다.${top ? ` 1위 ${josa(top.nameKo, '은/는')} "벨트를 내놓든 나와 싸우든 하라"며 공개 저격에 나섰다.` : ''} 체급이 멈춰 섰다는 비판이 커지고 있다.`,
      relatedFighterIds: top ? [f.id, top.id] : [f.id],
    });
  }
}

// ─────────────────────────────────────────────────────────────
// 체급 이동 (월장 / 감량)
// ─────────────────────────────────────────────────────────────

function newClassRank(oldRank: number | null): number | null {
  if (oldRank === null) return null;
  const r = oldRank === 0 ? 1 : oldRank;
  return WEIGHT_CLASS_CONFIG.reseat.find((x) => r <= x.maxRank)?.newRank ?? null;
}

/**
 * 인접 체급으로 이동. 월장이면 계체 실패 기록 초기화 + 맷집·체력 +1.
 * 랭킹은 기존 위상에 따라 #8~#15 또는 언랭커로 재배치하고, 비운 체급 랭킹은 다시 채움.
 * 주 체급 벨트는 반납(공석 → 1위 승격), 다른 체급 벨트는 유지.
 */
export function changeFighterWeightClass(state: GameState, fighterId: ID, newWeightClass: WeightClass): GameState {
  const f0 = state.fighters[fighterId];
  if (!f0) throw new Error('없는 선수입니다');
  if (f0.weightClass === newWeightClass) throw new Error('이미 그 체급입니다');
  if (!areAdjacent(f0.weightClass, newWeightClass)) throw new Error('인접 체급으로만 이동할 수 있습니다');
  if (state.upcomingEvents.some((e) => e.bouts.some((b) => b.status !== 'CANCELLED' && (b.fighterAId === fighterId || b.fighterBId === fighterId))))
    throw new Error('대회에 잡힌 선수는 체급을 옮길 수 없습니다');
  const s = clone(state);
  const f = s.fighters[fighterId];
  const from = f.weightClass;
  const up = WEIGHT_CLASSES.indexOf(newWeightClass) > WEIGHT_CLASSES.indexOf(from);
  const oldRank = f.rank;
  const signed = f.status !== 'FREE_AGENT' && f.status !== 'RETIRED';
  // 원래 체급 벨트 반납 (더블 챔피언이 새 체급 벨트를 이미 갖고 있으면 그대로 그 체급 챔피언)
  f.titles = (f.titles ?? []).filter((t) => t !== from);
  f.weightClass = newWeightClass;
  if (up) {
    f.weightCutMisses = 0;
    f.stats.physical.chin = Math.min(20, f.stats.physical.chin + WEIGHT_CLASS_CONFIG.moveUpBonus.chin);
    f.stats.physical.cardio = Math.min(20, f.stats.physical.cardio + WEIGHT_CLASS_CONFIG.moveUpBonus.cardio);
  }
  if (holds(f, newWeightClass)) f.rank = 0;
  else if (!signed) f.rank = null;
  else {
    const target = newClassRank(oldRank);
    f.rank = null;
    if (target !== null) {
      // target 자리부터 한 칸씩 밀어 넣기
      for (const x of signedFighters(s)) if (x.id !== f.id && x.weightClass === newWeightClass && x.rank !== null && x.rank >= target) x.rank = x.rank + 1 > 15 ? null : x.rank + 1;
      f.rank = target;
    }
  }
  if (signed) {
    refillRankings(s, from);
    refillRankings(s, newWeightClass);
  }
  syncDivisions(s);
  pushNews(s, {
    category: 'SIGNING',
    headline: `${f.nameKo}, ${weightClassKo(newWeightClass)}으로 ${up ? '월장' : '체급 하향'} 선언`,
    body: `${josa(f.nameKo, '이/가')} ${weightClassLabel(from)}을 떠나 ${weightClassLabel(newWeightClass)}에서 새 출발한다.${f.rank !== null ? ` 새 체급 랭킹 ${f.rank === 0 ? '챔피언' : `${f.rank}위`}로 시작.` : ' 랭킹 밖에서 다시 올라가야 한다.'}${oldRank === 0 ? ` ${weightClassKo(from)} 벨트는 공석이 됐다.` : ''}`,
    relatedFighterIds: [f.id],
  });
  return s;
}

/** 계체 실패 누적: 2회 이상이면 받은편지함에 상위 체급 월장 명령/권고 선택지 */
export function recordWeightMiss(s: GameState, fighterId: ID) {
  const f = s.fighters[fighterId];
  if (!f) return;
  f.weightCutMisses = (f.weightCutMisses ?? 0) + 1;
  if (f.weightCutMisses < WEIGHT_CLASS_CONFIG.forcedMoveMisses) return;
  const up = adjacentClass(f.weightClass, 'UP');
  // 단체가 운영하지 않는 체급으로는 월장 제안 없음 (단일 체급 로스터)
  if (!up || !activeClasses(s).includes(up)) return;
  if (s.inbox.some((m) => !m.resolvedChoiceId && m.choices?.some((c) => c.effects.some((e) => e.type === 'WEIGHT_CLASS_CHANGE' && e.fighterId === f.id)))) return;
  pushInbox(s, {
    category: 'ROSTER_UNREST',
    sender: '수석 매치메이커',
    priority: 'URGENT',
    title: `${f.nameKo} 계체 실패 ${f.weightCutMisses}회째: ${weightClassKo(up)} 월장 검토`,
    body:
      `${josa(f.nameKo, '이/가')} 또 계체를 놓쳤습니다 (누적 ${f.weightCutMisses}회). 감량 한계에 왔다는 판단입니다.\n` +
      `월장하면 계체 실패 기록이 초기화되고 맷집·체력이 +1 오르지만, 랭킹은 새 체급에서 #8~#15 또는 랭킹 밖으로 재배치됩니다.` +
      (f.rank === 0 ? `\n${weightClassKo(f.weightClass)} 챔피언이 월장하면 벨트는 반납됩니다.` : ''),
    relatedFighterIds: [f.id],
    choices: [
      {
        id: 'order',
        label: `${weightClassKo(up)} 강제 월장 명령`,
        description: '즉시 상위 체급으로 옮깁니다. 선수 사기 -5.',
        effects: [{ type: 'WEIGHT_CLASS_CHANGE', fighterId: f.id, to: up, mode: 'ORDER' }],
      },
      {
        id: 'advise',
        label: '월장 권고 (선수 판단)',
        description: '선수가 받아들이면 월장, 거절하면 현 체급 유지 (계체 실패 위험 계속).',
        effects: [{ type: 'WEIGHT_CLASS_CHANGE', fighterId: f.id, to: up, mode: 'ADVISE' }],
      },
      {
        id: 'keep',
        label: '현 체급 유지 (경고)',
        description: '이번만 넘어갑니다. 다음 계체 실패 때 다시 검토합니다.',
        effects: [{ type: 'WEIGHT_CLASS_CHANGE', fighterId: f.id, to: up, mode: 'KEEP' }],
      },
    ],
  });
}

/** 받은편지함 WEIGHT_CLASS_CHANGE 효과 처리 (s를 직접 바꿈) */
export function applyWeightClassDecision(s: GameState, fighterId: ID, to: WeightClass, mode: 'ORDER' | 'ADVISE' | 'KEEP', chance: () => boolean) {
  const f = s.fighters[fighterId];
  if (!f || f.weightClass === to) return;
  const booked = s.upcomingEvents.some((e) => e.bouts.some((b) => b.status !== 'CANCELLED' && (b.fighterAId === f.id || b.fighterBId === f.id)));
  if (mode === 'KEEP') {
    f.morale = Math.min(100, f.morale + 2);
    return;
  }
  if (mode === 'ADVISE' && !chance()) {
    pushInbox(s, {
      category: 'ROSTER_UNREST',
      sender: `${f.nameKo} 측 에이전트`,
      priority: 'NORMAL',
      title: `${f.nameKo}, 월장 권고 거절 "감량은 문제없다"`,
      body: `현 체급에 남기로 했습니다. 다음 계체 실패 때 다시 검토합니다.`,
      relatedFighterIds: [f.id],
    });
    return;
  }
  if (mode === 'ORDER') f.morale = Math.max(0, f.morale - 5);
  if (booked) {
    // 잡힌 경기를 마친 뒤 자동으로 옮김 (applyPendingWeightClassMoves)
    f.pendingWeightClass = to;
    pushInbox(s, {
      category: 'ROSTER_UNREST',
      sender: '수석 매치메이커',
      priority: 'NORMAL',
      title: `${f.nameKo}, 예정된 경기를 마친 뒤 ${weightClassKo(to)}으로 월장`,
      body: `이미 대회에 잡혀 있어 그 경기는 현 체급(캐치웨이트 포함)으로 치르고, 경기가 끝나면 ${weightClassLabel(to)}으로 옮깁니다.`,
      relatedFighterIds: [f.id],
    });
    return;
  }
  const next = changeFighterWeightClass(s, fighterId, to);
  Object.assign(s, next);
}

/** 경기가 끝난 선수의 예약된 체급 이동 실행 (대회 정산 직후·매주) */
export function applyPendingWeightClassMoves(s: GameState) {
  for (const f of Object.values(s.fighters)) {
    const to = f.pendingWeightClass;
    if (!to) continue;
    if (f.weightClass === to || !areAdjacent(f.weightClass, to) || f.status === 'RETIRED') {
      delete f.pendingWeightClass;
      continue;
    }
    const booked = s.upcomingEvents.some((e) => e.bouts.some((b) => b.status !== 'CANCELLED' && (b.fighterAId === f.id || b.fighterBId === f.id)));
    if (booked) continue;
    delete f.pendingWeightClass;
    Object.assign(s, changeFighterWeightClass(s, f.id, to));
  }
}

/** 슈퍼파이트에서 원래 체급보다 무거운 체급으로 싸울 때 힘·파워 보정 (경기 엔진 입력용 복사본) */
export function fighterForBout(f: Fighter, boutClass: WeightClass | undefined): Fighter {
  if (!boutClass || WEIGHT_CLASSES.indexOf(boutClass) <= WEIGHT_CLASSES.indexOf(f.weightClass)) return f;
  const steps = WEIGHT_CLASSES.indexOf(boutClass) - WEIGHT_CLASSES.indexOf(f.weightClass);
  const p = WEIGHT_CLASS_CONFIG.fightingUpPenalty;
  return {
    ...f,
    stats: {
      ...f.stats,
      physical: { ...f.stats.physical, strength: Math.max(1, f.stats.physical.strength - p.strength * steps) },
      striking: { ...f.stats.striking, punchPower: Math.max(1, Math.round(f.stats.striking.punchPower - p.punchPower * steps)) },
    },
  };
}

// ─────────────────────────────────────────────────────────────
// 대진 체급 판정
// ─────────────────────────────────────────────────────────────

export interface PairingClass {
  weightClass: WeightClass;
  /** 이 경기에 벨트가 걸리는지 (메인 이벤트일 때만 실제 타이틀전) */
  title: boolean;
  superfight: boolean;
}

/**
 * 두 선수를 붙일 수 있는 체급 판정
 * - 같은 체급: 그 체급 (챔피언이 있으면 타이틀전 후보)
 * - 더블 챔피언이 다른 체급 벨트 방어: 그 벨트 체급 타이틀전
 * - 인접 체급 챔피언끼리 (자격 충족): 슈퍼파이트, 무거운 쪽 체급
 * - 그 밖의 다른 체급 조합: 불가 (샌드박스 드림 매치만 무거운 쪽 체급으로 허용)
 */
export function pairingClass(s: GameState, a: Fighter, b: Fighter, opts: { dreamMatch?: boolean } = {}): PairingClass | { error: string } {
  if (a.weightClass === b.weightClass) {
    const wc = a.weightClass;
    return { weightClass: wc, title: holds(a, wc) || holds(b, wc), superfight: false };
  }
  if (holds(a, b.weightClass) && !(b.titles ?? []).length) return { weightClass: b.weightClass, title: true, superfight: false };
  if (holds(b, a.weightClass) && !(a.titles ?? []).length) return { weightClass: a.weightClass, title: true, superfight: false };
  if ((a.titles ?? []).length && (b.titles ?? []).length) {
    const issue = superfightIssue(s, a, b);
    if (!issue) return { weightClass: superfightClass(a, b), title: true, superfight: true };
    if (!opts.dreamMatch) return { error: issue };
  }
  if (opts.dreamMatch) return { weightClass: heavierClass(a.weightClass, b.weightClass), title: false, superfight: false };
  return { error: `체급이 다릅니다 (${weightClassKo(a.weightClass)} vs ${weightClassKo(b.weightClass)}). 체급 이동 후 대진을 잡거나, 챔피언끼리라면 슈퍼파이트 조건을 확인하세요` };
}
