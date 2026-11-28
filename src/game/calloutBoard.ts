/**
 * 대회 편성 화면의 [실시간 콜아웃 & 라이벌리 보드]
 * 선택한 대회 날짜에 두 선수 모두 출전 가능한 매치업만 모읍니다.
 *  ① 경기 요청함에서 특정 상대를 지목한 요청 (CALLOUT · SUPERFIGHT)
 *  ② 최근 대회 옥타곤 인터뷰 콜아웃 · 뉴스(SNS 도발) 콜아웃
 *  ③ 라이벌리 60 이상 매치업
 * [빈 슬롯에 즉시 배치]는 카드 위계에 맞는 가장 높은 빈 슬롯에 한 번에 등록합니다.
 */
import type { Fighter, FightEvent, GameState, ID, WeightClass } from '../types/game';
import { calculateBoutHype } from '../engine/financeEngine';
import { clamp } from '../engine/rng';
import { clone, signedFighters } from './core';
import { pairSlotIssue } from './cardHierarchy';
import { cardSize, findEvent, isAvailable, setBout, slotForOrder } from './eventPlanner';
import { cleanupBoutRequests, REQUEST_CONFIG } from './boutRequests';
import { pairingClass } from './weightClass';

export const CALLOUT_BOARD_CONFIG = {
  /** 이 주수 안의 옥타곤·뉴스 콜아웃만 */
  recentWeeks: 26,
  /** 라이벌리 매치업 기준 */
  rivalryMin: 60,
  /** 목록 최대 길이 */
  maxEntries: 40,
};

export type CalloutSource = 'REQUEST' | 'OCTAGON' | 'NEWS' | 'RIVALRY';
export const CALLOUT_SOURCE_KO: Record<CalloutSource, string> = { REQUEST: '경기 요청', OCTAGON: '옥타곤 콜아웃', NEWS: '뉴스 콜아웃', RIVALRY: '라이벌리' };

export interface CalloutBoardEntry {
  key: string;
  /** 지목한 선수 (라이벌리만 있으면 인기 높은 쪽) */
  callerId: ID;
  targetId: ID;
  sources: CalloutSource[];
  /** 대사 요약 */
  quote: string;
  /** 콜아웃이 나온 주 */
  week?: number;
  requestId?: ID;
  rivalry: number;
  weightClass: WeightClass;
  superfight: boolean;
  /** 이 대회에서 들어갈 슬롯 (없으면 null) */
  order: number | null;
  /** 예상 경기 Hype (0~100) */
  hype: number;
  /** 콜아웃·라이벌리로 얻는 추가 Hype (라이벌리 몫 + 요청 수락 보너스) */
  hypeBonus: number;
}

const pairKey = (a: ID, b: ID) => [a, b].sort().join('|');
const short = (t: string, n = 60) => (t.length > n ? `${t.slice(0, n - 1)}…` : t);
const PRIORITY: Record<CalloutSource, number> = { REQUEST: 0, OCTAGON: 1, NEWS: 2, RIVALRY: 3 };

/** 카드 위계에 맞는 가장 높은 빈 슬롯 (엄격 기준 → 완화 기준 순) */
export function bestOpenOrder(s: GameState, ev: FightEvent, a: Fighter, b: Fighter): number | null {
  const pairing = pairingClass(s, a, b);
  if ('error' in pairing) return null;
  const taken = new Set(ev.bouts.filter((x) => x.status !== 'CANCELLED').map((x) => x.order));
  const champion = (a.titles ?? []).length > 0 || b.titles?.length || a.rank === 0 || b.rank === 0;
  const open: number[] = [];
  for (let o = 0; o < cardSize(ev.tier); o++) {
    if (taken.has(o)) continue;
    const slot = slotForOrder(o);
    const titleSlot = slot === 'MAIN_EVENT' || (slot === 'CO_MAIN_EVENT' && ev.tier === 'NUMBERED_PPV');
    if ((champion || pairing.superfight) && !titleSlot) continue;
    if (pairing.title && titleSlot && ev.bouts.some((x) => x.isTitleFight && x.status !== 'CANCELLED' && (x.weightClass === pairing.weightClass || (x.isSuperfight && pairing.superfight)))) continue;
    open.push(o);
  }
  for (const level of [0, 1] as const) {
    const o = open.find((x) => pairSlotIssue(a, b, slotForOrder(x), ev.tier, level) === null);
    if (o !== undefined) return o;
  }
  return open[0] ?? null;
}

/** 대회 하나에 대한 콜아웃 & 라이벌리 보드 */
export function calloutBoard(s: GameState, eventId: ID): CalloutBoardEntry[] {
  const ev = findEvent(s, eventId);
  if (!ev || ev.status !== 'PLANNING') return [];
  const map = new Map<string, Omit<CalloutBoardEntry, 'weightClass' | 'superfight' | 'order' | 'hype' | 'hypeBonus' | 'rivalry'>>();
  const add = (callerId: ID, targetId: ID, source: CalloutSource, quote: string, week?: number, requestId?: ID) => {
    if (callerId === targetId) return;
    const key = pairKey(callerId, targetId);
    const cur = map.get(key);
    if (!cur) {
      map.set(key, { key, callerId, targetId, sources: [source], quote, week, requestId });
      return;
    }
    if (!cur.sources.includes(source)) cur.sources.push(source);
    // 대사·지목 방향은 우선순위 높은 출처 (요청 > 옥타곤 > 뉴스 > 라이벌리)
    if (PRIORITY[source] < Math.min(...cur.sources.filter((x) => x !== source).map((x) => PRIORITY[x]))) Object.assign(cur, { callerId, targetId, quote, week });
    if (requestId) cur.requestId = requestId;
  };

  // ① 경기 요청함: 특정 상대 지목
  for (const r of s.boutRequests ?? []) {
    if (r.status !== 'PENDING' || !r.targetOpponentId) continue;
    add(r.fighterId, r.targetOpponentId, 'REQUEST', short(r.message), r.week, r.id);
  }
  // ② 최근 옥타곤 콜아웃 · 뉴스 콜아웃
  const since = s.currentWeek - CALLOUT_BOARD_CONFIG.recentWeeks;
  for (const pe of s.pastEvents) {
    if (pe.week < since) continue;
    for (const b of pe.bouts) {
      const c = b.commentary?.callout;
      if (c) add(c.fighterId, c.targetId, 'OCTAGON', short(c.text), pe.week);
    }
  }
  for (const n of s.news ?? []) {
    if (n.category !== 'CALLOUT' || n.week < since || n.relatedFighterIds.length < 2) continue;
    const q = /"([^"]+)"/.exec(n.body)?.[1] ?? n.headline;
    add(n.relatedFighterIds[0], n.relatedFighterIds[1], 'NEWS', short(q), n.week);
  }
  // ③ 라이벌리 60+
  const signed = signedFighters(s);
  const signedIds = new Set(signed.map((f) => f.id));
  for (const f of signed)
    for (const [oid, v] of Object.entries(f.rivalries)) {
      if (v < CALLOUT_BOARD_CONFIG.rivalryMin || !signedIds.has(oid)) continue;
      const o = s.fighters[oid];
      const [caller, target] = f.popularity >= o.popularity ? [f, o] : [o, f];
      if (!map.has(pairKey(f.id, oid))) add(caller.id, target.id, 'RIVALRY', `라이벌리 ${Math.round(v)}: ${short(caller.personaTags?.[0] ?? '서로를 의식하는 앙숙', 30)}`);
      else add(caller.id, target.id, 'RIVALRY', '');
    }

  const out: CalloutBoardEntry[] = [];
  for (const e of map.values()) {
    const a = s.fighters[e.callerId];
    const b = s.fighters[e.targetId];
    if (!a || !b || !isAvailable(s, ev, a.id) || !isAvailable(s, ev, b.id)) continue;
    const pairing = pairingClass(s, a, b);
    if ('error' in pairing) continue;
    const order = bestOpenOrder(s, ev, a, b);
    const slot = order === null ? null : slotForOrder(order);
    const titleSlot = slot === 'MAIN_EVENT' || (slot === 'CO_MAIN_EVENT' && ev.tier === 'NUMBERED_PPV');
    const isTitleFight = pairing.title && titleSlot;
    const h = calculateBoutHype(a, b, { isTitleFight, isSuperfight: pairing.superfight && isTitleFight });
    const requestBonus = e.requestId ? REQUEST_CONFIG.acceptHype : 0;
    out.push({
      ...e,
      rivalry: Math.max(a.rivalries[b.id] ?? 0, b.rivalries[a.id] ?? 0),
      weightClass: pairing.weightClass,
      superfight: pairing.superfight,
      order,
      hype: Math.round(clamp(h.total + requestBonus, 0, 100)),
      hypeBonus: Math.round(h.rivalry + requestBonus),
    });
  }
  return out
    .sort((x, y) => Number(y.order !== null) - Number(x.order !== null) || PRIORITY[x.sources.reduce((m, v) => (PRIORITY[v] < PRIORITY[m] ? v : m))] - PRIORITY[y.sources.reduce((m, v) => (PRIORITY[v] < PRIORITY[m] ? v : m))] || y.hype - x.hype)
    .slice(0, CALLOUT_BOARD_CONFIG.maxEntries);
}

/**
 * [빈 슬롯에 즉시 배치]: 보드 항목을 이 대회의 가장 알맞은 빈 슬롯에 등록.
 * 경기 요청에서 온 매치업이면 요청 수락으로 처리(사기 +6, Hype +4)합니다.
 */
export function placeCallout(state: GameState, eventId: ID, callerId: ID, targetId: ID): { state: GameState; order: number } {
  const ev = findEvent(state, eventId);
  if (!ev || ev.status !== 'PLANNING') throw new Error('편성 중인 대회가 아닙니다');
  const entry = calloutBoard(state, eventId).find((e) => e.key === pairKey(callerId, targetId));
  if (!entry) throw new Error('이 대회에 잡을 수 없는 매치업입니다 (출전 불가 또는 체급 불일치)');
  if (entry.order === null) throw new Error('이 매치업이 들어갈 빈 슬롯이 없습니다');
  let s = setBout(state, eventId, entry.order, entry.callerId, entry.targetId, entry.requestId ? { requestBonus: REQUEST_CONFIG.acceptHype } : {});
  if (entry.requestId) {
    s = clone(s);
    const r = s.boutRequests.find((x) => x.id === entry.requestId);
    if (r && r.status === 'PENDING') {
      r.status = 'ACCEPTED';
      const f = s.fighters[r.fighterId];
      f.morale = clamp(f.morale + REQUEST_CONFIG.acceptMorale, 0, 100);
    }
    cleanupBoutRequests(s);
  }
  return { state: s, order: entry.order };
}
