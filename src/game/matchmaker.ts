/**
 * 수석 매치메이커: 대회 일정 추천, 슬롯별 매치 추천 3종, 빈 슬롯 자동 편성, 대회 주간 긴급 대체 선수 선별
 * 고용한 매치메이커의 능력치(매치메이킹·위기 대응)가 탐색 폭과 분석 정확도를 정합니다.
 */
import { interimPairIssue, interimSlotIssue, interimTitleReason, isUnificationPair } from './interim';
import type { Bout, EventTier, FightEvent, Fighter, GameState, ID } from '../types/game';
import { calculateBoutHype, calculateEventHype } from '../engine/financeEngine';
import { analyzeMatchup } from '../engine/matchSimulator';
import { overallRating } from '../engine/stats';
import { canTakeShortNotice, getNextAvailableWeek, weeksIdle } from '../engine/readiness';
import { rematchInfo } from '../engine/matchHistory';
import { pushInbox, rankLabel, signedFighters } from './core';
import { weekLabel } from './calendar';
import {
  bookedElsewhere,
  cardSize,
  createEvent,
  defaultEventName,
  FIGHT_NIGHT_MAX_CAPACITY,
  findEvent,
  MAIN_CARD_SIZE,
  MAX_UPCOMING_EVENTS,
  MAX_WEEKS_AHEAD,
  announceEvent,
  clearBout,
  SLOT_LABEL,
  slotForOrder,
  setBout,
  validateEvent,
  unavailableReason,
} from './eventPlanner';
import { staffEffects, staffOf } from './staff';
import { eligibleForSlot, fnBudgetOk, pairSlotIssue } from './cardHierarchy';
import { pairingClass } from './weightClass';

/** 매치메이커 체급 혼합 편성 가중치 */
export const MATCHMAKER_MIX = {
  /** 카드 평균보다 한 경기 적게 잡힌 체급마다 추천 점수 + */
  balanceBonus: 6,
  /** 가장 적게 잡힌 체급보다 2경기 이상 많은 체급의 추천 감점 */
  overQuotaPenalty: 30,
  /** 넘버링 PPV 코메인 다른 체급 타이틀전 (더블 타이틀전) */
  doubleTitleBonus: 10,
  /** 챔프 대 챔프 슈퍼파이트 */
  superfightBonus: 8,
};
import { ARCHETYPE_CONFIG, ARCHETYPE_INFO, classifyMatchup, matchupThreats, stylisticThreats, type MatchupArchetype } from './archetypes';

const ovr = (f: Fighter) => overallRating(f.stats);
/** 빠른 승률 추정 (OVR 차이 로지스틱) — 후보를 좁힐 때만 사용, 최종 추천은 시뮬레이션 */
const quickWinProb = (a: Fighter, b: Fighter) => 1 / (1 + Math.exp(-(ovr(a) - ovr(b)) * 1.15));
const rankKey = (f: Fighter) => (f.rank === null ? 16 + (20 - ovr(f)) : f.rank);
const STYLE_KO = { STRIKER: '타격가', WRESTLER: '레슬러', BJJ_SPECIALIST: '주짓떼로', ALL_ROUNDER: '올라운더' } as const;

/** 매치메이커 이름 (없으면 대표가 직접) */
export const matchmakerName = (s: GameState) => staffOf(s, 'MATCHMAKER')?.nameKo ?? null;

// ─────────────────────────────────────────────────────────────
// 1. 대회 일정 추천
// ─────────────────────────────────────────────────────────────

export interface ScheduleRecommendation {
  week: number;
  tier: EventTier;
  venueId: ID;
  name: string;
  reasons: string[];
  /** PPV 메인 이벤트로 바로 잡을 타이틀전 */
  titleFight?: { championId: ID; challengerId: ID };
}

/** w주차에 출전 가능한 소속 선수 (회복·부상 끝, 다른 대회 미배정) */
function readyBy(s: GameState, w: number, excludeEventId = ''): Fighter[] {
  return signedFighters(s).filter((f) => {
    if (f.status === 'NEGOTIATING' || f.status === 'RETIRED' || f.status === 'FREE_AGENT') return false;
    if (f.status === 'INJURED' && (!f.injury || f.injury.sinceWeek + f.injury.weeksOut > w)) return false;
    return getNextAvailableWeek(f, s.fightHistory) <= w && !bookedElsewhere(s, excludeEventId, f.id);
  });
}

/** 출전 가능 인원과 타이틀 전선을 보고 다음 대회 일정·등급·경기장을 추천 */
export function recommendSchedule(s: GameState): ScheduleRecommendation | { error: string } {
  if (s.upcomingEvents.length >= MAX_UPCOMING_EVENTS) return { error: `계획표가 가득 찼습니다 (최대 ${MAX_UPCOMING_EVENTS}개)` };
  const taken = new Set(s.upcomingEvents.map((e) => e.week));
  const last = Math.max(s.currentWeek, ...s.upcomingEvents.map((e) => e.week));
  const start = Math.max(s.currentWeek + 4, last + 3);
  // 이미 계획된 대회의 빈 슬롯만큼은 선수를 남겨둬야 함
  const reserved = s.upcomingEvents.filter((e) => e.status === 'PLANNING').reduce((n, e) => n + (cardSize(e.tier) - e.bouts.length) * 2, 0);
  // 체급별 챔피언 (인기 순): 도전자가 준비된 체급의 타이틀전을 우선
  const champs = signedFighters(s).filter((f) => f.rank === 0).sort((a, b) => b.popularity - a.popularity);
  for (let w = start; w <= s.currentWeek + MAX_WEEKS_AHEAD; w++) {
    if (taken.has(w)) continue;
    const ready = readyBy(s, w);
    const free = ready.length - reserved;
    const challengerFor = (c: Fighter) =>
      ready.some((f) => f.id === c.id)
        ? ready.filter((f) => f.weightClass === c.weightClass && f.rank !== null && f.rank >= 1 && f.rank <= 5 && !rematchInfo(s.fightHistory, c.id, f.id, w)?.penalty).sort((a, b) => a.rank! - b.rank!)[0]
        : undefined;
    const champ = champs.find((c) => challengerFor(c)) ?? champs.find((c) => ready.some((f) => f.id === c.id)) ?? champs[0];
    const champReady = champ && ready.some((f) => f.id === champ.id);
    const challenger = champ && champReady ? challengerFor(champ) : undefined;
    const tier: EventTier | null = challenger && free >= 22 ? 'NUMBERED_PPV' : free >= 18 ? 'FIGHT_NIGHT' : null;
    if (!tier) continue;
    const venues = s.venues.filter((v) => v.prestigeRequired <= s.promotion.prestige && (tier === 'NUMBERED_PPV' || v.capacity <= FIGHT_NIGHT_MAX_CAPACITY));
    if (!venues.length) continue;
    const venue = [...venues].sort((a, b) => b.capacity - a.capacity)[0];
    const reasons = [
      `${weekLabel(s, w)} 기준 출전 가능 예상 ${ready.length}명${reserved ? ` (다른 대회 빈 슬롯 ${reserved}명분 제외 ${free}명)` : ''} → ${tier === 'NUMBERED_PPV' ? '10경기' : '8경기'} 편성 가능`,
      champ
        ? challenger
          ? `타이틀전 가능: 챔피언 ${champ.nameKo} vs ${rankLabel(challenger.rank)} ${challenger.nameKo} → 넘버링 PPV 메인 이벤트로 바로 배정`
          : champReady
            ? `챔피언 ${champ.nameKo}의 마땅한 도전자(1~5위)가 이 시점에 준비되지 않아 파이트 나이트 권장`
            : `챔피언 ${champ.nameKo}은 ${getNextAvailableWeek(champ, s.fightHistory)}주차 이후 복귀 → 그 전에는 파이트 나이트로 랭커 전선 정리`
        : '챔피언 공석: 상위 랭커끼리 메인 이벤트',
      last > s.currentWeek ? `직전 대회와 ${w - last}주 간격` : `${w - s.currentWeek}주 뒤 개최 (홍보·캠프 기간 확보)`,
      `${venue.name} (${venue.capacity.toLocaleString('en-US')}석) · ${tier === 'NUMBERED_PPV' ? '평판으로 쓸 수 있는 가장 큰 경기장' : '파이트 나이트용 중소 경기장'}`,
    ];
    return {
      week: w,
      tier,
      venueId: venue.id,
      name: defaultEventName(s, tier),
      reasons,
      ...(challenger && tier === 'NUMBERED_PPV' ? { titleFight: { championId: champ!.id, challengerId: challenger.id } } : {}),
    };
  }
  return { error: `앞으로 ${MAX_WEEKS_AHEAD}주 안에 8경기 이상을 채울 출전 가능 인원이 없습니다. 기존 대회의 빈 슬롯을 먼저 채우세요.` };
}

/** 추천 일정으로 대회 생성 (+ 타이틀전 메인 이벤트) */
export function applyScheduleRecommendation(state: GameState): GameState {
  const rec = recommendSchedule(state);
  if ('error' in rec) throw new Error(rec.error);
  let s = createEvent(state, { venueId: rec.venueId, week: rec.week, tier: rec.tier, name: rec.name });
  const ev = s.upcomingEvents.find((e) => e.week === rec.week)!;
  if (rec.titleFight) s = setBout(s, ev.id, 0, rec.titleFight.championId, rec.titleFight.challengerId);
  return s;
}

// ─────────────────────────────────────────────────────────────
// 2. 슬롯별 매치 추천 3종
// ─────────────────────────────────────────────────────────────

export type MatchRecKind = 'HYPE' | 'QUALITY' | 'PROTECT';
export const MATCH_REC_KO: Record<MatchRecKind, string> = { HYPE: '흥행 극대화', QUALITY: '명경기 보장', PROTECT: '보호 육성' };

export interface MatchRecommendation {
  kind: MatchRecKind;
  aId: ID;
  bId: ID;
  reason: string;
  boutHype: number;
  eventHypeBefore: number;
  eventHypeAfter: number;
  /** A 승률 (0~1, 시뮬레이션) */
  winProbA: number;
  finishChance: number;
  warning?: string;
  /** 매치업 아키타입 (도전자 결정전·악연 매치 등) */
  archetype: MatchupArchetype | null;
  storyline: string;
  hypePts: number;
  qualityPts: number;
  /** 보호 대상의 상성 위험 */
  threats: string[];
  /** 잠정 타이틀전으로 잡는 추천 */
  interim?: boolean;
}

interface PairScore {
  a: Fighter;
  b: Fighter;
  hype: number;
  quality: number;
  protect: number;
  archetype: MatchupArchetype | null;
}

/** 챔피언(타이틀전)을 넣을 수 있는 슬롯: 메인 이벤트, 넘버링 PPV는 코메인까지 (더블 타이틀전) */
const champSlot = (ev: FightEvent, order: number) => order === 0 || (order === 1 && ev.tier === 'NUMBERED_PPV');

/** 체급 혼합 편성: 이미 카드에 잡힌 체급별 경기 수 */
function classCounts(s: GameState, ev: FightEvent, skipOrder?: number): Record<string, number> {
  const c: Record<string, number> = {};
  for (const b of ev.bouts) if (b.order !== skipOrder && b.status !== 'CANCELLED') {
    const wc = b.weightClass ?? s.fighters[b.fighterAId]?.weightClass;
    if (wc) c[wc] = (c[wc] ?? 0) + 1;
  }
  return c;
}

/** 두 선수 매칭 가능 여부: 같은 체급, 또는 타이틀 슬롯의 챔프 대 챔프 슈퍼파이트만 예외 */
function canPair(s: GameState, ev: FightEvent, order: number, a: Fighter, b: Fighter): boolean {
  if (a.weightClass === b.weightClass) return true;
  if (!champSlot(ev, order)) return false;
  const p = pairingClass(s, a, b);
  return !('error' in p) && p.superfight;
}

/** 같은 체급 타이틀전·슈퍼파이트가 이미 다른 슬롯에 있으면 또 잡지 않음 */
function titleClash(s: GameState, ev: FightEvent, order: number, a: Fighter, b: Fighter): boolean {
  if (!champSlot(ev, order) || !(a.rank === 0 || b.rank === 0)) return false;
  const p = pairingClass(s, a, b);
  if ('error' in p) return false;
  return ev.bouts.some((x) => x.order !== order && x.isTitleFight && x.status !== 'CANCELLED' && (x.weightClass === p.weightClass || (x.isSuperfight && p.superfight)));
}

const finisher = (f: Fighter) => (f.stats.striking.punchPower + f.stats.grappling.submissionOffense) / 2;

/** 이 슬롯에 넣을 수 있는 후보 선수 (매치메이커 탐색 폭만큼) */
function slotPool(s: GameState, ev: FightEvent, order: number, width: number, level: 0 | 1 = 0): Fighter[] {
  const slot = slotForOrder(order);
  const all = signedFighters(s).filter((f) => !unavailableReason(s, ev, f.id, order) && (champSlot(ev, order) || f.rank !== 0) && eligibleForSlot(f, slot, ev.tier, level) && (level === 1 || fnBudgetOk(f, ev.tier)));
  // 관련성: 랭커·인기·장기 미출전·유망주 고르게 (체급마다 탐색 폭만큼)
  const scored = all
    .map((f) => ({ f, w: (f.rank !== null ? 30 - f.rank : 0) + f.popularity / 3 + weeksIdle(f, s.currentWeek) / 2 + Math.max(0, f.potential - ovr(f)) * 4 }))
    .sort((x, y) => y.w - x.w);
  const perClass = new Map<string, number>();
  return scored
    .filter((x) => {
      const n = perClass.get(x.f.weightClass) ?? 0;
      perClass.set(x.f.weightClass, n + 1);
      return n < width;
    })
    .map((x) => x.f);
}

export function recommendMatches(s: GameState, eventId: ID, order: number): MatchRecommendation[] {
  const ev = findEvent(s, eventId);
  if (!ev) return [];
  const eff = staffEffects(s);
  const slot = slotForOrder(order);
  const title = (a: Fighter, b: Fighter) => champSlot(ev, order) && (a.rank === 0 || b.rank === 0);
  // 잠정 타이틀전: 정규 챔피언 부재 체급의 Top 1~4위끼리 (타이틀 슬롯에서만)
  const interimOk = (a: Fighter, b: Fighter) =>
    champSlot(ev, order) && !title(a, b) && !interimPairIssue(s, a, b) && !interimSlotIssue(ev, { order, slot, weightClass: a.weightClass });
  const titleLike = (a: Fighter, b: Fighter) => title(a, b) || interimOk(a, b);
  // 체급 혼합: 카드에 적게 잡힌 체급일수록 가산점, PPV 코메인 다른 체급 타이틀전(더블 타이틀전) 가산점
  const counts = classCounts(s, ev, order);
  const filledN = Object.values(counts).reduce((x, y) => x + y, 0);
  const nClasses = new Set(signedFighters(s).map((f) => f.weightClass)).size;
  const classes = [...new Set(signedFighters(s).map((f) => f.weightClass))];
  const minCount = Math.min(...classes.map((wc) => counts[wc] ?? 0));
  // 가장 적게 잡힌 체급보다 2경기 이상 많은 체급은 크게 감점 (체급 간 편차 3경기 이내 유지)
  const balance = (a: Fighter) =>
    nClasses > 1
      ? (filledN / nClasses - (counts[a.weightClass] ?? 0)) * MATCHMAKER_MIX.balanceBonus - ((counts[a.weightClass] ?? 0) - minCount >= 2 ? MATCHMAKER_MIX.overQuotaPenalty : 0)
      : 0;
  const doubleTitle = (a: Fighter, b: Fighter) => (order === 1 && title(a, b) && ev.bouts.some((x) => x.order === 0 && x.isTitleFight) ? MATCHMAKER_MIX.doubleTitleBonus : 0);
  // 카드 위계: 엄격 기준으로 조합이 없으면 완화 기준 (프릴림 제외 규칙은 항상 유지)
  const collect = (level: 0 | 1): PairScore[] => {
    const pairs: PairScore[] = [];
    const pool = slotPool(s, ev, order, eff.searchWidth, level);
    for (let i = 0; i < pool.length; i++) {
      for (let j = i + 1; j < pool.length; j++) {
        const [a, b] = [pool[i], pool[j]];
        if (!canPair(s, ev, order, a, b)) continue; // 같은 체급끼리 (타이틀 슬롯 챔프 대 챔프 슈퍼파이트만 예외)
        if (titleClash(s, ev, order, a, b)) continue;
        if (rematchInfo(s.fightHistory, a.id, b.id, ev.week)?.penalty) continue;
        if (pairSlotIssue(a, b, slot, ev.tier, level)) continue;
        const prof = classifyMatchup(a, b, { isTitleFight: titleLike(a, b) });
        const arch = prof.archetype;
        const superfight = a.weightClass !== b.weightClass ? MATCHMAKER_MIX.superfightBonus : 0;
        const mix = balance(a) + doubleTitle(a, b) + superfight;
        const hype = prof.hypePts + (arch ? ARCHETYPE_CONFIG.hypeBonus[arch] : 0) + mix;
        const p = quickWinProb(a, b);
        const close = 1 - Math.abs(p - 0.5) * 2;
        const clash = a.style !== b.style && (a.style === 'STRIKER' || b.style === 'STRIKER') ? 5 : 0;
        const quality = close * 50 + (ovr(a) + ovr(b)) * 1.3 + (finisher(a) + finisher(b)) * 0.6 + clash + (titleLike(a, b) ? 6 : 0) + (arch ? ARCHETYPE_CONFIG.qualityBonus[arch] : 0) + mix;
        // 보호 육성: 잠재력 높은 젊은 선수가 65~85% 승률로 이길 만한 상대
        let protect = -Infinity;
        for (const [x, px] of [
          [a, p],
          [b, 1 - p],
        ] as const) {
          const room = x.potential - ovr(x);
          // 상성 위험 필터: 상대 주특기가 보호 대상의 치명적 약점을 찌르면 보호 육성 추천에서 제외
          if (stylisticThreats(x, x === a ? b : a).length) continue;
          if (x.age <= 27 && room >= 1 && (x.rank === null || x.rank >= 8) && px >= 0.6 && px <= 0.88) protect = Math.max(protect, room * 10 + (30 - x.age) + px * 20 - Math.abs(px - 0.74) * 40);
        }
        if (Number.isFinite(protect)) protect += balance(a);
        pairs.push({ a, b, hype, quality, protect, archetype: arch });
      }
    }
    return pairs;
  };
  const strict = collect(0);
  const relaxed = strict.length && strict.some((p) => Number.isFinite(p.protect)) ? [] : collect(1);
  const pairs = strict.length ? strict : relaxed;
  if (!pairs.length) return [];

  const used = new Set<string>();
  const key = (p: PairScore) => [p.a.id, p.b.id].sort().join('|');
  const pick = (score: (p: PairScore) => number) => {
    const best = pairs.filter((p) => !used.has(key(p)) && Number.isFinite(score(p))).sort((x, y) => score(y) - score(x))[0];
    if (best) used.add(key(best));
    return best;
  };
  const pickFrom = (list: PairScore[], score: (p: PairScore) => number) => {
    const best = list.filter((p) => !used.has(key(p)) && Number.isFinite(score(p))).sort((x, y) => score(y) - score(x))[0];
    if (best) used.add(key(best));
    return best;
  };
  const hypePick = pick((p) => p.hype);
  // 명경기: 점수 상위 후보를 짧게 시뮬레이션해서 실제로 박빙·피니시가 많은 대진을 고름
  const qualityTop = pairs
    .filter((p) => !used.has(key(p)))
    .sort((x, y) => y.quality - x.quality)
    .slice(0, 4)
    .map((p) => {
      const br = analyzeMatchup(p.a, p.b, 3, { samples: Math.max(20, Math.round(eff.analysisSamples / 3)) });
      return { p, score: (1 - Math.abs(br.winProbabilityA - 0.5) * 2) * 60 + br.finishChance * 0.3 - br.boringRisk * 0.3 };
    })
    .sort((x, y) => y.score - x.score)[0]?.p;
  if (qualityTop) used.add(key(qualityTop));
  const picks: Array<[MatchRecKind, PairScore | undefined]> = [
    ['HYPE', hypePick],
    ['QUALITY', qualityTop],
    // 보호 육성은 위계상 메인 카드 기준에 딱 맞지 않는 유망주도 완화 기준으로 찾아 줌
    ['PROTECT', pick((p) => p.protect) ?? (relaxed !== pairs ? pickFrom(relaxed, (p) => p.protect) : undefined)],
  ];

  const before = ev.hype.total;
  const rounds = order === 0 || picks.some(([, p]) => p && titleLike(p.a, p.b)) ? 5 : 3;
  return picks
    .filter((x): x is [MatchRecKind, PairScore] => Boolean(x[1]))
    .map(([kind, p]) => {
      // 보호 육성은 유망주를 A에 두고 보여줌
      let [a, b] = [p.a, p.b];
      if (kind === 'PROTECT' && !(a.potential - ovr(a) >= 1 && quickWinProb(a, b) >= 0.6)) [a, b] = [b, a];
      const br = analyzeMatchup(a, b, order === 0 ? rounds : 3, { samples: eff.analysisSamples, history: s.fightHistory, week: ev.week });
      let after = before;
      try {
        after = findEvent(setBout(s, eventId, order, a.id, b.id, { interim: interimOk(a, b) }), eventId)!.hype.total;
      } catch {
        /* 슬롯 규칙 위반이면 추천에서 Hype 변화 없음 */
      }
      const reasons: string[] = [];
      const prof = classifyMatchup(a, b, { isTitleFight: titleLike(a, b) });
      if (interimOk(a, b)) reasons.push(`잠정 타이틀전 (${interimTitleReason(s, a.weightClass)})`);
      if (prof.archetype && prof.archetype !== 'TITLE_FIGHT') reasons.push(ARCHETYPE_INFO[prof.archetype].label);
      if (kind === 'HYPE') {
        if (titleLike(a, b) && !interimOk(a, b)) reasons.push(isUnificationPair(s, a, b, a.weightClass) ? '통합 타이틀전' : '타이틀전');
        reasons.push(`인기도 ${Math.round(a.popularity)}·${Math.round(b.popularity)}`);
        const riv = Math.max(a.rivalries[b.id] ?? 0, b.rivalries[a.id] ?? 0);
        if (riv > 0) reasons.push(`라이벌 수치 ${Math.round(riv)}`);
        if ([a, b].some((f) => f.personality === 'TRASH_TALKER' || f.personality === 'VILLAIN')) reasons.push('입담 좋은 선수');
        if ([a, b].some((f) => f.record.streak >= 3)) reasons.push(`연승 중 (${[a, b].filter((f) => f.record.streak >= 3).map((f) => `${f.nameKo} ${f.record.streak}연승`).join(', ')})`);
      } else if (kind === 'QUALITY') {
        reasons.push(`종합 ${ovr(a).toFixed(1)} vs ${ovr(b).toFixed(1)}`);
        const gap = Math.abs(br.winProbabilityA - 0.5);
        reasons.push(`예상 승률 ${Math.round(br.winProbabilityA * 100)}:${Math.round((1 - br.winProbabilityA) * 100)}${gap <= 0.12 ? ' 박빙' : gap <= 0.22 ? ' 접전' : ''}`);
        if (a.style !== b.style) reasons.push(`${STYLE_KO[a.style]} vs ${STYLE_KO[b.style]} 스타일 충돌`);
        reasons.push(`피니시 가능성 ${br.finishChance}%`);
      } else {
        reasons.push(`${a.nameKo} (${a.age}세, 잠재 ${a.potential} / 현재 ${ovr(a).toFixed(1)}) 성장 기회`);
        reasons.push(`상대 ${b.nameKo} 종합 ${ovr(b).toFixed(1)} · 예상 승률 ${Math.round(br.winProbabilityA * 100)}%`);
        if (br.warnings.some((w) => w.startsWith(a.nameKo))) reasons.push('단, 약점 노출 위험 있음');
      }
      return {
        kind,
        aId: a.id,
        bId: b.id,
        reason: reasons.join(' · '),
        boutHype: Math.round(calculateBoutHype(a, b, { isTitleFight: titleLike(a, b), isUnification: title(a, b) && isUnificationPair(s, a, b, a.weightClass) }).total),
        ...(interimOk(a, b) ? { interim: true } : {}),
        eventHypeBefore: before,
        eventHypeAfter: after,
        winProbA: br.winProbabilityA,
        finishChance: br.finishChance,
        ...(br.warnings[0] ? { warning: br.warnings[0] } : {}),
        archetype: prof.archetype,
        storyline: prof.storyline,
        hypePts: prof.hypePts,
        qualityPts: prof.qualityPts,
        threats: prof.threats.map((x) => x.text),
      };
    });
}

// ─────────────────────────────────────────────────────────────
// 3. 빈 슬롯 자동 편성
// ─────────────────────────────────────────────────────────────

export type AutoFillPreset = 'MATCHMAKER' | 'RANKING' | 'STAR_POWER' | 'PROSPECTS';
export const AUTO_FILL_KO: Record<AutoFillPreset, { name: string; desc: string }> = {
  MATCHMAKER: { name: '수석 매치메이커에게 맡기기', desc: '슬롯마다 매치 추천 3안을 분석해 메인·코메인은 흥행, 메인 카드는 명경기, 프릴림은 유망주 보호 위주로 고름' },
  RANKING: { name: '정석 랭킹순', desc: '챔피언 vs 최상위 도전자, 랭킹이 가까운 선수끼리' },
  STAR_POWER: { name: '흥행·스타 파워 중심', desc: '인기·라이벌·입담으로 경기 Hype를 최대화' },
  PROSPECTS: { name: '유망주·미출전자 해소', desc: '오래 못 뛴 선수와 성장 중인 유망주부터, 전력이 비슷한 상대와' },
};

/** 슬롯 위치별 매치메이커 선호 순서 */
const SLOT_PRIORITY = (order: number): MatchRecKind[] =>
  order <= 1 ? ['HYPE', 'QUALITY', 'PROTECT'] : order < 5 ? ['QUALITY', 'HYPE', 'PROTECT'] : ['PROTECT', 'QUALITY', 'HYPE'];

export interface AutoFillNote {
  order: number;
  kind: MatchRecKind | null;
  aId: ID;
  bId: ID;
  reason: string;
}

/** 매치메이커 판단으로 빈 슬롯 채우기: 슬롯마다 추천 3안을 뽑아 위치에 맞는 안을 적용 */
function matchmakerFill(state: GameState, eventId: ID): { state: GameState; filled: number; notes: AutoFillNote[] } {
  let t = state;
  const size = cardSize(findEvent(t, eventId)!.tier);
  let filled = 0;
  const notes: AutoFillNote[] = [];
  for (let order = 0; order < size; order++) {
    const ev = findEvent(t, eventId)!;
    if (ev.bouts.some((b) => b.order === order)) continue;
    // 체급 혼합: 가장 적게 잡힌 체급보다 2경기 이상 많은 체급의 안은 다른 안이 있으면 뒤로 미룸
    const cc = classCounts(t, ev);
    const classes = [...new Set(signedFighters(t).map((f) => f.weightClass))];
    const minC = Math.min(...classes.map((wc) => cc[wc] ?? 0));
    const over = (r: MatchRecommendation) => (cc[t.fighters[r.aId].weightClass] ?? 0) - minC >= 2;
    const all = recommendMatches(t, eventId, order);
    const recs = all.some((r) => !over(r)) ? all.filter((r) => !over(r)) : all;
    for (const kind of SLOT_PRIORITY(order)) {
      const r = recs.find((x) => x.kind === kind);
      if (!r) continue;
      try {
        t = setBout(t, eventId, order, r.aId, r.bId, { interim: r.interim });
        filled++;
        notes.push({ order, kind, aId: r.aId, bId: r.bId, reason: r.reason });
        break;
      } catch {
        /* 다음 안 */
      }
    }
  }
  // 추천이 안 나온 슬롯은 정석 랭킹순으로 마무리
  const rest = autoFillCard(t, eventId, 'RANKING');
  for (const b of findEvent(rest.state, eventId)!.bouts) {
    if (!findEvent(t, eventId)!.bouts.some((x) => x.order === b.order)) notes.push({ order: b.order, kind: null, aId: b.fighterAId, bId: b.fighterBId, reason: '추천안이 없어 랭킹이 가까운 선수끼리' });
  }
  t = rest.state;
  // 이번에 채운 메인 카드·프릴림 경기(코메인 아래)는 경기 Hype가 큰 순서로 위 슬롯에 재배치
  // 카드 위계: 메인 카드 안에서, 프릴림 안에서만 바꿈 (랭커가 프릴림으로 내려가지 않게)
  const hypeOf = (n: AutoFillNote) => calculateBoutHype(t.fighters[n.aId], t.fighters[n.bId], { isTitleFight: false }).total;
  for (const inGroup of [(o: number) => o >= 2 && o < MAIN_CARD_SIZE, (o: number) => o >= MAIN_CARD_SIZE]) {
    const group = notes.filter((n) => inGroup(n.order));
    const movable = group.map((n) => n.order).sort((a, b) => a - b);
    if (movable.length < 2) continue;
    const ranked = [...group].sort((x, y) => hypeOf(y) - hypeOf(x));
    let u = t;
    for (const o of movable) u = clearBout(u, eventId, o);
    try {
      ranked.forEach((n, i) => {
        u = setBout(u, eventId, movable[i], n.aId, n.bId);
        n.order = movable[i];
      });
      t = u;
    } catch {
      /* 재배치 실패 시 원래 순서 유지 */
    }
  }
  return { state: t, filled: filled + rest.filled, notes: notes.sort((a, b) => a.order - b.order) };
}

/** 빈 슬롯을 프리셋 기준으로 채움 (쿨다운·부상·다른 대회 배정·최근 50주 재대결 회피). 채운 경기 수도 반환 */
export function autoFillCard(state: GameState, eventId: ID, preset: AutoFillPreset): { state: GameState; filled: number; notes?: AutoFillNote[] } {
  let t = state;
  const ev0 = findEvent(t, eventId);
  if (!ev0 || ev0.status !== 'PLANNING') throw new Error('편성 중인 대회가 아닙니다');
  if (preset === 'MATCHMAKER') return matchmakerFill(state, eventId);
  let filled = 0;
  for (let order = 0; order < cardSize(ev0.tier); order++) {
    const ev = findEvent(t, eventId)!;
    if (ev.bouts.some((b) => b.order === order)) continue;
    const slot = slotForOrder(order);
    let level: 0 | 1 = 0;
    let pool = signedFighters(t).filter((f) => !unavailableReason(t, ev, f.id, order) && (champSlot(ev, order) || f.rank !== 0) && eligibleForSlot(f, slot, ev.tier, 0) && fnBudgetOk(f, ev.tier));
    if (pool.length < 2) {
      level = 1;
      pool = signedFighters(t).filter((f) => !unavailableReason(t, ev, f.id, order) && (champSlot(ev, order) || f.rank !== 0) && eligibleForSlot(f, slot, ev.tier, 1));
    }
    const counts = classCounts(t, ev, order);
    if (pool.length < 2) continue;
    const fresh = (a: Fighter, b: Fighter) => !rematchInfo(t.fightHistory, a.id, b.id, ev.week)?.penalty;
    const isTitle = (a: Fighter, b: Fighter) => champSlot(ev, order) && (a.rank === 0 || b.rank === 0);
    const idle = (f: Fighter) => weeksIdle(f, t.currentWeek);
    const firstScore: Record<Exclude<AutoFillPreset, 'MATCHMAKER'>, (f: Fighter) => number> = {
      RANKING: (f) => -rankKey(f),
      STAR_POWER: (f) => f.popularity + (f.personality === 'TRASH_TALKER' || f.personality === 'VILLAIN' ? 8 : 0) + Math.max(0, f.record.streak) * 2,
      PROSPECTS: (f) => idle(f) * 2 + (f.age <= 26 ? Math.max(0, f.potential - ovr(f)) * 8 : 0),
    };
    const pairScore: Record<Exclude<AutoFillPreset, 'MATCHMAKER'>, (a: Fighter, b: Fighter) => number> = {
      RANKING: (a, b) => {
        const arch = classifyMatchup(a, b).archetype;
        return -Math.abs(rankKey(a) - rankKey(b)) - rankKey(b) * 0.1 + (arch === 'TITLE_ELIMINATOR' || arch === 'GATEKEEPER_TEST' || arch === 'CROSSROADS_FIGHT' ? 1.5 : 0);
      },
      STAR_POWER: (a, b) => calculateBoutHype(a, b, { isTitleFight: isTitle(a, b) }).total,
      PROSPECTS: (a, b) => -Math.abs(ovr(a) - ovr(b)) * 6 + idle(b) / 4 - (matchupThreats(a, b).length ? 20 : 0),
    };
    // 첫 선수 후보를 순서대로 보며 위계에 맞는 상대가 있는 조합을 찾음 (없으면 완화 기준)
    let a: Fighter | undefined;
    let b: Fighter | undefined;
    for (const lv of level === 0 ? ([0, 1] as const) : ([1] as const)) {
      // 체급 혼합: 카드에 적게 잡힌 체급의 선수부터 (같으면 프리셋 점수 순)
      const firstOrder = [...pool].sort((p, q) => (counts[p.weightClass] ?? 0) - (counts[q.weightClass] ?? 0) || firstScore[preset](q) - firstScore[preset](p));
      for (const x of firstOrder.slice(0, 12)) {
        const rest = pool.filter((f) => f.id !== x.id && f.weightClass === x.weightClass && fresh(x, f) && !pairSlotIssue(x, f, slot, ev.tier, lv) && !titleClash(t, ev, order, x, f));
        if (!rest.length) continue;
        a = x;
        b = rest.sort((p, q) => pairScore[preset](x, q) - pairScore[preset](x, p))[0];
        break;
      }
      if (a && b) break;
    }
    if (!a || !b) continue;
    try {
      t = setBout(t, eventId, order, a.id, b.id);
      filled++;
    } catch {
      /* 규칙 위반 슬롯은 건너뜀 */
    }
  }
  return { state: t, filled };
}

// ─────────────────────────────────────────────────────────────
// 3-1. 대회 통째로 위임 (일정 추천 → 매치메이커 편성 → 확정 → 보고)
// ─────────────────────────────────────────────────────────────

export interface DelegateResult {
  state: GameState;
  eventId: ID;
  filled: number;
  size: number;
  announced: boolean;
}

/** 수석 매치메이커에게 대회 하나를 통째로 맡김. announce=true면 다 채워졌을 때 대진 확정까지 */
export function delegateWholeEvent(state: GameState, opts: { announce?: boolean } = {}): DelegateResult {
  const mm = staffOf(state, 'MATCHMAKER');
  if (!mm) throw new Error('수석 매치메이커가 없습니다. 스태프 / 워룸에서 먼저 고용하세요');
  const rec = recommendSchedule(state);
  if ('error' in rec) throw new Error(rec.error);
  const before = new Set(state.upcomingEvents.map((e) => e.id));
  let s = applyScheduleRecommendation(state);
  const ev = s.upcomingEvents.find((e) => !before.has(e.id))!;
  const size = cardSize(ev.tier);
  const fill = matchmakerFill(s, ev.id);
  s = fill.state;
  const errors = validateEvent(s, findEvent(s, ev.id)!);
  const announced = Boolean(opts.announce ?? true) && errors.length === 0;
  if (announced) s = announceEvent(s, ev.id);
  const done = findEvent(s, ev.id)!;
  const name = (id: ID) => `${s.fighters[id]?.nameKo ?? id}${s.fighters[id]?.rank !== null && s.fighters[id] ? `(${rankLabel(s.fighters[id].rank)})` : ''}`;
  const lines = [...done.bouts]
    .sort((a, b) => a.order - b.order)
    .map((b) => {
      const n = fill.notes.find((x) => x.order === b.order);
      const tag = n?.kind ? MATCH_REC_KO[n.kind] : n ? '보충' : b.isTitleFight ? '타이틀 전선' : '기존';
      return `· ${SLOT_LABEL[slotForOrder(b.order)]}: ${name(b.fighterAId)} vs ${name(b.fighterBId)}${b.isTitleFight ? ' [타이틀전]' : ''} — ${tag}${n ? ` (${n.reason})` : ''}`;
    });
  const status = announced ? '대진 확정까지 마쳤습니다' : errors.length ? `${done.bouts.length}/${size}경기만 채웠습니다. 남은 슬롯은 직접 채운 뒤 확정해 주세요` : '편성까지 마쳤습니다. 검토 후 [대진 확정]을 눌러 주세요';
  pushInbox(s, {
    category: 'STAFF',
    sender: `수석 매치메이커 ${mm.nameKo}`,
    priority: 'NORMAL',
    title: `[대회 위임] ${done.name} ${announced ? '편성·확정 완료' : `편성 ${done.bouts.length}/${size}경기`}`,
    body: [
      `대표님, 맡겨 주신 ${done.name}(${weekLabel(s, done.week)}) ${status}.`,
      '',
      '일정 판단',
      ...rec.reasons.map((r) => `· ${r}`),
      '',
      '대진',
      ...lines,
      '',
      `사전 흥행도(Hype) ${done.hype.total}`,
    ].join('\n'),
    relatedFighterIds: done.bouts[0] ? [done.bouts[0].fighterAId, done.bouts[0].fighterBId] : [],
    relatedEventId: done.id,
  });
  return { state: s, eventId: done.id, filled: fill.filled, size, announced };
}

// ─────────────────────────────────────────────────────────────
// 4. 대회 주간 긴급 대체 후보 3인
// ─────────────────────────────────────────────────────────────

export interface ReplacementOption {
  fighter: Fighter;
  hypeBefore: number;
  hypeAfter: number;
  delta: number;
  note: string;
}

/** outId 대신 투입할 대체 선수 후보 (마지막 경기 3주 이상, 다른 대회 미배정, 같은 대회 미출전) */
export function emergencyReplacements(s: GameState, ev: FightEvent, bout: Bout, outId: ID, n = 3): ReplacementOption[] {
  const oppId = bout.fighterAId === outId ? bout.fighterBId : bout.fighterAId;
  const opp = s.fighters[oppId];
  const out = s.fighters[outId];
  const inCard = new Set(ev.bouts.filter((b) => b.status !== 'CANCELLED').flatMap((b) => [b.fighterAId, b.fighterBId]));
  const before = calculateEventHype(ev, s.fighters).total;
  const crisis = staffEffects(s).crisisSkill;
  const list = signedFighters(s)
    .filter((x) => x.status === 'ACTIVE' && x.weightClass === (bout.weightClass ?? out.weightClass) && !inCard.has(x.id) && x.rank !== 0 && canTakeShortNotice(x, ev.week) && !bookedElsewhere(s, ev.id, x.id))
    .map((x) => {
      const trial: FightEvent = {
        ...ev,
        bouts: ev.bouts.map((b) =>
          b.id === bout.id
            ? { ...b, fighterAId: b.fighterAId === outId ? x.id : b.fighterAId, fighterBId: b.fighterBId === outId ? x.id : b.fighterBId, isShortNotice: true, isTitleFight: b.isTitleFight && (x.rank === 0 || opp.rank === 0), isSuperfight: false, isInterimTitle: false, isUnification: false }
            : b,
        ),
      };
      const after = calculateEventHype(trial, s.fighters).total;
      const rematch = rematchInfo(s.fightHistory, x.id, oppId, ev.week)?.penalty ?? 0;
      const rankGap = Math.abs(rankKey(x) - rankKey(out));
      const balance = Math.abs(ovr(x) - ovr(opp));
      // 매치메이커 위기 대응이 높을수록 Hype·전력 균형까지 계산, 없으면 랭킹 근접순
      const score = -rankGap * (1 - crisis * 0.7) + crisis * (after - before) * 0.8 - crisis * balance * 4 - rematch;
      const note = [
        `${rankLabel(x.rank)} · 종합 ${ovr(x).toFixed(1)} (상대 ${ovr(opp).toFixed(1)})`,
        x.lastFightWeek !== null ? `마지막 경기 ${ev.week - x.lastFightWeek}주 전` : '',
        rematch ? '재대결 (Hype 감점)' : '',
      ]
        .filter(Boolean)
        .join(' · ');
      return { fighter: x, hypeBefore: before, hypeAfter: after, delta: after - before, note, score };
    })
    .sort((a, b) => b.score - a.score)
    .slice(0, n);
  return list.map(({ fighter, hypeBefore, hypeAfter, delta, note }) => ({ fighter, hypeBefore, hypeAfter, delta, note }));
}

export const replacementLabel = (o: ReplacementOption) => `긴급 대체 투입: ${o.fighter.nameKo} (${rankLabel(o.fighter.rank)} · 예상 Hype ${o.delta >= 0 ? '+' : ''}${o.delta})`;
