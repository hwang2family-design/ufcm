/**
 * 선수 경기 요청함 (BoutRequest)
 *
 * 매주 출전 가능(또는 4주 안에 복귀)한 소속 선수 2~4명이 계획표의 편성 중 대회에 출전을 요청합니다.
 * - CALLOUT: 특정 상대 지목 (이미 싸운 상대는 제외하는 스마트 콜아웃 규칙)
 * - RANK_UP: 연승·랭커가 랭킹을 끌어올릴 경기를 요구
 * - STAY_ACTIVE: 오래 쉰 선수가 경기 감각을 위해 출전 요구
 * - SUPERFIGHT: 2차 방어 이상 챔피언이 인접 체급 챔피언에게 챔프 대 챔프 슈퍼파이트 콜아웃 (메인·PPV 코메인)
 * 요청은 모두 같은 체급 안 상대 (슈퍼파이트만 인접 체급 챔피언).
 * 수락하면 빈 메인카드/프릴림 슬롯에 바로 대진이 잡히고(사기 +6, Hype +4), 거절하면 사기 -4.
 */
import type { BoutRequest, BoutSlot, Fighter, FightEvent, GameState, ID, Personality } from '../types/game';
import { clamp } from '../engine/rng';
import { calculateEventHype, calculateBoutHype } from '../engine/financeEngine';
import { getNextAvailableWeek, weeksIdle } from '../engine/readiness';
import { haveFought, pickCalloutTarget, rematchInfo } from '../engine/matchHistory';
import { overallRating } from '../engine/stats';
import { josa } from '../engine/matchSimulator';
import { clone, newId, rankLabel, signedFighters, weekRng } from './core';
import { prelimBlockReason } from './cardHierarchy';
import { bookedElsewhere, cardSize, findEvent, isAvailable, MAIN_CARD_SIZE, setBout, slotForOrder } from './eventPlanner';
import { weekLabelShort } from './calendar';
import { adjacentClass, pairingClass, superfightIssue, totalDefenses, WEIGHT_CLASS_CONFIG, weightClassKo } from './weightClass';

export const REQUEST_CONFIG = {
  perWeek: [2, 4] as const,
  acceptMorale: 6,
  acceptHype: 4,
  declineMorale: -4,
  /** 이 주수 안에 복귀하는 선수까지 요청 가능 */
  returnWithinWeeks: 4,
  maxPending: 12,
  keepResolved: 30,
  /** 슈퍼파이트 콜아웃: 이 방어 횟수 이상 챔피언만, 자격 챔피언 한 명당 주간 확률 */
  superfightDefenses: WEIGHT_CLASS_CONFIG.superfightDefenses,
  superfightChance: 0.3,
};

export const REQUEST_TYPE_KO: Record<BoutRequest['requestType'], string> = { CALLOUT: '상대 지목', RANK_UP: '랭킹 도약', STAY_ACTIVE: '경기 감각 유지', SUPERFIGHT: '챔프 대 챔프 슈퍼파이트' };

/** 슈퍼파이트 요청이 들어갈 타이틀 슬롯 (메인 이벤트, 넘버링 PPV는 코메인까지) */
export function openTitleSlots(event: FightEvent): number[] {
  const taken = new Set(event.bouts.map((b) => b.order));
  return [0, ...(event.tier === 'NUMBERED_PPV' ? [1] : [])].filter((o) => !taken.has(o));
}

/** 요청으로 채울 수 있는 빈 슬롯 (메인·코메인은 대표가 직접 편성) */
export function openRequestSlots(event: FightEvent): { order: number; slot: BoutSlot }[] {
  const taken = new Set(event.bouts.map((b) => b.order));
  const out: { order: number; slot: BoutSlot }[] = [];
  for (let o = 2; o < cardSize(event.tier); o++) if (!taken.has(o)) out.push({ order: o, slot: slotForOrder(o) });
  return out;
}

/** 수락 시 들어갈 슬롯: 희망 슬롯 우선, 없으면 다른 쪽 */
export function slotForRequest(event: FightEvent, preferred: BoutRequest['preferredSlot'], f?: Fighter): number | null {
  const open = openRequestSlots(event);
  const want = open.find((x) => (preferred === 'MAIN_CARD' ? x.order < MAIN_CARD_SIZE : x.order >= MAIN_CARD_SIZE));
  // 카드 위계: 랭킹 1~12위·고액 선수는 프릴림으로 보내지 않음
  const fallback = f && prelimBlockReason(f) ? open.find((x) => x.order < MAIN_CARD_SIZE) : open[0];
  return (want && !(f && prelimBlockReason(f) && want.order >= MAIN_CARD_SIZE) ? want : fallback)?.order ?? null;
}

/** 요청에 상대가 없을 때 엔진이 고르는 상대: 출전 가능, 챔피언 제외, 최근 재대결 회피, 실력·랭킹이 비슷한 선수 */
export function findOpponent(s: GameState, event: FightEvent, f: Fighter, exclude: ID[] = [], prelim = false): Fighter | null {
  const myOvr = overallRating(f.stats);
  const myRank = f.rank ?? 18;
  const pool = signedFighters(s).filter(
    (x) => x.id !== f.id && !exclude.includes(x.id) && x.rank !== 0 && x.weightClass === f.weightClass && isAvailable(s, event, x.id) && !(prelim && prelimBlockReason(x)),
  );
  const score = (x: Fighter) =>
    Math.abs((x.rank ?? 18) - myRank) * 0.6 +
    Math.abs(overallRating(x.stats) - myOvr) * 2 +
    (rematchInfo(s.fightHistory, f.id, x.id, event.week)?.penalty ? 50 : haveFought(s.fightHistory, f.id, x.id) ? 4 : 0) -
    Math.min(10, (f.rivalries[x.id] ?? 0) / 10);
  return pool.sort((a, b) => score(a) - score(b))[0] ?? null;
}

// ─────────────────────────────────────────────────────────────
// 요청 대사
// ─────────────────────────────────────────────────────────────

const LINES: Record<Exclude<BoutRequest['requestType'], 'SUPERFIGHT'>, Record<Personality, string[]>> = {
  CALLOUT: {
    TRASH_TALKER: ['{T:을} 데려와요. {E}에서 망신 주고 싶어서 손이 근질거립니다.', '{T}? 맨날 SNS에서만 떠들죠. {E}에서 입 닫게 해 드리죠.'],
    VILLAIN: ['{T:와} 붙여 줘요. 관중이 야유할수록 더 세게 때릴 겁니다.', '{T}, 숨지 마. 대표님, {E}에 그놈 이름 넣어 주세요.'],
    GENTLEMAN: ['{T} 선수와 꼭 한번 겨뤄 보고 싶습니다. {E}라면 좋겠습니다.', '{T} 선수는 존경하는 상대입니다. 그래서 이겨 보고 싶습니다.'],
    VETERAN: ['{T:은} 아직 진짜 싸움을 모른다. {E}에서 가르쳐 주지.', '이 나이에 돌아갈 길은 없다. {T:와} 붙여 줘.'],
  },
  RANK_UP: {
    TRASH_TALKER: ['{n}연승 중인데 아직도 이 순위라니요? {E} 메인 카드에 넣어 주세요.', '랭킹 위로 올라갈 경기 주세요. 아무나 데려와도 됩니다.'],
    VILLAIN: ['위에 있는 놈들 다 끌어내릴 거예요. {E}에 자리 하나 주시죠.', '순위표에 내 이름이 너무 아래 있네. {E}에서 바로잡겠다.'],
    GENTLEMAN: ['기세가 좋을 때 한 걸음 더 나아가고 싶습니다. {E} 출전을 요청드립니다.', '랭킹을 올릴 기회를 주시면 실망시키지 않겠습니다.'],
    VETERAN: ['아직 타이틀 샷 노릴 힘 남아 있다. {E}에 넣어 줘.', '경험은 순위표에 안 찍히지. 결과로 보여 주겠다.'],
  },
  STAY_ACTIVE: {
    TRASH_TALKER: ['{w}주째 놀고 있어요! 팬들이 저 잊어버리겠습니다. {E} 아무 자리나 괜찮아요.', '이렇게 오래 쉬면 몸이 녹슬어요. {E}에 넣어 주세요.'],
    VILLAIN: ['{w}주 동안 아무도 못 때렸다. 누구든 상관없으니 붙여 줘.', '쉬는 건 지겨워. {E}에 자리 만들어.'],
    GENTLEMAN: ['{w}주째 경기가 없어 감각이 걱정됩니다. {E}에 출전할 수 있을까요?', '캠프는 이미 준비돼 있습니다. 불러만 주십시오.'],
    VETERAN: ['이 나이엔 쉬는 게 독이다. {E}에서 뛰게 해 줘.', '{w}주나 쉬었다. 링 러스트 생기기 전에 싸우고 싶다.'],
  },
};

function render(t: string, v: Record<string, string | number>): string {
  return t.replace(/\{(\w+)(?::(이|을|은|와))?\}/g, (_, k: string, j?: string) => {
    const val = String(v[k] ?? '');
    return j ? josa(val, j === '이' ? '이/가' : j === '을' ? '을/를' : j === '은' ? '은/는' : '와/과') : val;
  });
}

// ─────────────────────────────────────────────────────────────
// 주간 생성
// ─────────────────────────────────────────────────────────────

/** 매주: 오래된 요청 정리 → 새 요청 2~4건 */
export function generateBoutRequests(s: GameState) {
  s.boutRequests ??= [];
  cleanupBoutRequests(s);
  const events = s.upcomingEvents.filter((e) => e.status === 'PLANNING' && openRequestSlots(e).length > 0).sort((a, b) => a.week - b.week);
  if (!events.length) return;
  const pending = s.boutRequests.filter((r) => r.status === 'PENDING');
  if (pending.length >= REQUEST_CONFIG.maxPending) return;
  const rng = weekRng(s, 'bout-requests');
  const busy = new Set(pending.map((r) => r.fighterId));

  // 후보: 소속 선수 중 출전 가능하거나 4주 안에 복귀, 다른 대회 미배정
  const horizon = s.currentWeek + REQUEST_CONFIG.returnWithinWeeks;
  const candidates = signedFighters(s)
    // 챔피언은 메인 이벤트(타이틀전)만 가능하므로 요청 대상에서 제외
    .filter((f) => !busy.has(f.id) && f.rank !== 0 && (f.status === 'ACTIVE' || (f.status === 'INJURED' && f.injury && f.injury.sinceWeek + f.injury.weeksOut <= horizon)))
    .filter((f) => getNextAvailableWeek(f, s.fightHistory) <= horizon && !bookedElsewhere(s, '', f.id))
    .map((f) => ({ f, w: 1 + weeksIdle(f, s.currentWeek) / 6 + Math.max(0, f.record.streak) * 0.8 + f.hiddenStats.ambition / 8 + (f.rank !== null ? 1 : 0) + rng.float(0, 2) }))
    .sort((a, b) => b.w - a.w);

  const count = Math.min(rng.int(REQUEST_CONFIG.perWeek[0], REQUEST_CONFIG.perWeek[1]), REQUEST_CONFIG.maxPending - pending.length);
  let made = superfightCallouts(s, busy, horizon);
  for (const { f } of candidates) {
    if (made >= count) break;
    const ready = Math.max(getNextAvailableWeek(f, s.fightHistory), f.injury ? f.injury.sinceWeek + f.injury.weeksOut : -Infinity, s.currentWeek + 2);
    const event = events.find((e) => e.week >= ready && openRequestSlots(e).length > 0);
    if (!event) continue;
    const req = buildRequest(s, f, event, rng.chance(0.5));
    if (!req) continue;
    s.boutRequests.unshift(req);
    made++;
  }
}

const SUPERFIGHT_LINES: Record<Personality, string[]> = {
  TRASH_TALKER: ['{D}차 방어까지 했는데 이 체급엔 더 이길 사람이 없어요. {T}, {W} 벨트 걸고 나와. {E} 메인에서 두 벨트 다 가져갈게.', '{T}? {W} 챔피언이라고? 내 앞에선 그냥 도전자야. {E}에서 증명하죠.'],
  VILLAIN: ['벨트 하나로는 부족해. {T}, {W} 벨트까지 내가 가져간다. {E}로 잡아.', '{T}, 도망치지 마. {E}에서 챔피언끼리 결판 내자.'],
  GENTLEMAN: ['{D}차 방어를 마쳤습니다. 이제 {W} 챔피언 {T} 선수와 역사적인 경기를 하고 싶습니다. {E}는 어떨까요?', '{T} 선수는 존경하는 챔피언입니다. 두 벨트를 걸고 최고와 겨뤄 보고 싶습니다.'],
  VETERAN: ['커리어 마지막 퍼즐은 두 체급 석권이다. {T}, {E}에서 보자.', '{D}번 지켰다. 이제 {W}로 간다. {T:와} 붙여 줘.'],
};

/** 2차 방어 이상 챔피언의 인접 체급 챔피언 슈퍼파이트 콜아웃 (만든 요청 수) */
function superfightCallouts(s: GameState, busy: Set<ID>, horizon: number): number {
  const events = s.upcomingEvents.filter((e) => e.status === 'PLANNING' && openTitleSlots(e).length > 0).sort((a, b) => a.week - b.week);
  if (!events.length) return 0;
  const rng = weekRng(s, 'superfight-callouts');
  const pendingSf = s.boutRequests.filter((r) => r.status === 'PENDING' && r.requestType === 'SUPERFIGHT');
  let made = 0;
  for (const f of signedFighters(s).filter((x) => x.rank === 0 && (x.titles ?? []).length > 0).sort((a, b) => a.id.localeCompare(b.id))) {
    if (busy.has(f.id) || totalDefenses(s, f.id) < REQUEST_CONFIG.superfightDefenses) continue;
    if (f.status !== 'ACTIVE' || bookedElsewhere(s, '', f.id) || getNextAvailableWeek(f, s.fightHistory) > horizon) continue;
    if (!rng.chance(REQUEST_CONFIG.superfightChance)) continue;
    const targets = (['UP', 'DOWN'] as const)
      .map((d) => adjacentClass(f.weightClass, d))
      .map((wc) => (wc ? signedFighters(s).find((x) => x.weightClass === wc && x.rank === 0) : undefined))
      .filter((x): x is Fighter => !!x && !busy.has(x.id) && !bookedElsewhere(s, '', x.id) && !superfightIssue(s, f, x))
      .filter((x) => !pendingSf.some((r) => [r.fighterId, r.targetOpponentId].includes(x.id)))
      .sort((a, b) => b.popularity - a.popularity);
    const target = targets[0];
    if (!target) continue;
    const ready = Math.max(getNextAvailableWeek(f, s.fightHistory), getNextAvailableWeek(target, s.fightHistory), s.currentWeek + 2);
    const event = events.find((e) => e.week >= ready && openTitleSlots(e).length > 0);
    if (!event) continue;
    s.boutRequests.unshift({
      id: newId(s, 'req'),
      week: s.currentWeek,
      fighterId: f.id,
      targetEventId: event.id,
      targetOpponentId: target.id,
      preferredSlot: 'TITLE_SLOT',
      requestType: 'SUPERFIGHT',
      message: render(rngPick(SUPERFIGHT_LINES[f.personality], f.id + event.id), { T: target.nameKo, E: event.name, D: totalDefenses(s, f.id), W: weightClassKo(target.weightClass) }),
      status: 'PENDING',
    });
    busy.add(f.id);
    busy.add(target.id);
    made++;
  }
  return made;
}

function buildRequest(s: GameState, f: Fighter, event: FightEvent, coin: boolean): BoutRequest | null {
  const idle = weeksIdle(f, s.currentWeek);
  const callout = pickCalloutTarget(f, s.fighters, s.fightHistory);
  const target = callout && callout.target.rank !== 0 && isAvailable(s, event, callout.target.id) ? callout.target : null;
  const loud = f.personality === 'TRASH_TALKER' || f.personality === 'VILLAIN';
  const type: BoutRequest['requestType'] =
    target && (loud || (f.rivalries[target.id] ?? 0) > 0 || f.record.streak >= 2 || coin)
      ? 'CALLOUT'
      : idle >= 16 || (f.record.streak <= 0 && f.rank === null)
        ? 'STAY_ACTIVE'
        : 'RANK_UP';
  const big = (f.rank !== null && f.rank <= 15) || f.popularity >= 55;
  let preferred: BoutRequest['preferredSlot'] = big ? 'MAIN_CARD' : 'PRELIM';
  const open = openRequestSlots(event);
  if (!open.some((x) => (preferred === 'MAIN_CARD' ? x.order < MAIN_CARD_SIZE : x.order >= MAIN_CARD_SIZE))) preferred = preferred === 'MAIN_CARD' ? 'PRELIM' : 'MAIN_CARD';
  // 카드 위계: 톱 랭커는 프릴림 출전 요청을 하지 않음
  if (preferred === 'PRELIM' && prelimBlockReason(f)) return null;
  const message = render(rngPick(LINES[type][f.personality], f.id + event.id), {
    T: target?.nameKo ?? '',
    E: event.name,
    n: Math.max(0, f.record.streak),
    w: idle,
  });
  return {
    id: newId(s, 'req'),
    week: s.currentWeek,
    fighterId: f.id,
    targetEventId: event.id,
    targetOpponentId: type === 'CALLOUT' && target ? target.id : null,
    preferredSlot: preferred,
    requestType: type,
    message,
    status: 'PENDING',
  };
}

const rngPick = <T,>(xs: T[], salt: string): T => {
  let h = 0;
  for (let i = 0; i < salt.length; i++) h = (h * 31 + salt.charCodeAt(i)) >>> 0;
  return xs[h % xs.length];
};

/** 처리할 수 없게 된 요청 정리 (대회 확정·취소, 슬롯 소진, 선수 배정·이탈) + 처리 기록은 최근 30건만 */
export function cleanupBoutRequests(s: GameState) {
  s.boutRequests ??= [];
  s.boutRequests = s.boutRequests.filter((r) => {
    if (r.status !== 'PENDING') return true;
    const e = findEvent(s, r.targetEventId);
    const f = s.fighters[r.fighterId];
    if (!e || e.status !== 'PLANNING' || !f || f.status === 'FREE_AGENT' || f.status === 'RETIRED' || f.status === 'NEGOTIATING') return false;
    if (r.requestType === 'SUPERFIGHT' ? openTitleSlots(e).length === 0 : openRequestSlots(e).length === 0) return false;
    if (s.upcomingEvents.some((x) => x.bouts.some((b) => b.status !== 'CANCELLED' && (b.fighterAId === f.id || b.fighterBId === f.id)))) return false;
    return true;
  });
  const resolved = s.boutRequests.filter((r) => r.status !== 'PENDING');
  if (resolved.length > REQUEST_CONFIG.keepResolved) {
    const drop = new Set(resolved.slice(REQUEST_CONFIG.keepResolved).map((r) => r.id));
    s.boutRequests = s.boutRequests.filter((r) => !drop.has(r.id));
  }
}

// ─────────────────────────────────────────────────────────────
// 수락 / 거절 / 미리보기
// ─────────────────────────────────────────────────────────────

export interface RequestPreview {
  order: number | null;
  opponent: Fighter | null;
  hypeBefore: number;
  hypeAfter: number;
  boutHype: number;
  warning?: string;
  error?: string;
}

/** 수락하면 어떤 대진이 잡히고 Hype가 얼마나 오르는지 (상태를 바꾸지 않음) */
export function previewBoutRequest(s: GameState, req: BoutRequest): RequestPreview {
  const event = findEvent(s, req.targetEventId);
  const f = s.fighters[req.fighterId];
  const none = { order: null, opponent: null, hypeBefore: event?.hype.total ?? 0, hypeAfter: event?.hype.total ?? 0, boutHype: 0 };
  if (!event || event.status !== 'PLANNING') return { ...none, error: '대회가 더 이상 편성 중이 아닙니다' };
  if (!f || !isAvailable(s, event, f.id)) return { ...none, error: `${f?.nameKo ?? '선수'}가 지금은 출전할 수 없습니다` };
  if (req.requestType === 'SUPERFIGHT') return previewSuperfight(s, event, req, f, none);
  const order = slotForRequest(event, req.preferredSlot === 'TITLE_SLOT' ? 'MAIN_CARD' : req.preferredSlot, f);
  if (order === null) return { ...none, error: prelimBlockReason(f) ? '빈 메인 카드 슬롯이 없습니다 (랭커는 프릴림에 넣을 수 없음)' : '빈 메인카드/프릴림 슬롯이 없습니다' };
  const prelim = order >= MAIN_CARD_SIZE;
  const named = req.targetOpponentId ? s.fighters[req.targetOpponentId] : null;
  const opponent = named && isAvailable(s, event, named.id) && !(prelim && prelimBlockReason(named)) ? named : findOpponent(s, event, f, [], prelim);
  if (!opponent) return { ...none, order, error: '맞붙일 수 있는 상대가 없습니다' };
  const rm = rematchInfo(s.fightHistory, f.id, opponent.id, event.week);
  const bout = {
    id: 'preview',
    slot: slotForOrder(order),
    order,
    fighterAId: f.id,
    fighterBId: opponent.id,
    isTitleFight: false,
    rounds: 3 as const,
    isShortNotice: false,
    baseHype: 0,
    requestBonus: REQUEST_CONFIG.acceptHype,
    ...(rm?.penalty ? { rematchPenalty: rm.penalty } : {}),
    weightClass: f.weightClass,
    status: 'SCHEDULED' as const,
  };
  const after = calculateEventHype({ ...event, bouts: [...event.bouts, bout] }, s.fighters);
  return {
    order,
    opponent,
    hypeBefore: event.hype.total,
    hypeAfter: after.total,
    boutHype: Math.round(calculateBoutHype(f, opponent, bout).total - (rm?.penalty ?? 0)),
    warning: named && opponent.id !== named.id ? `지목한 ${named.nameKo}는 출전할 수 없어 다른 상대를 배정합니다` : rm?.warning,
  };
}

function previewSuperfight(s: GameState, event: FightEvent, req: BoutRequest, f: Fighter, none: RequestPreview): RequestPreview {
  const order = openTitleSlots(event)[0] ?? null;
  if (order === null) return { ...none, error: '메인 이벤트·코메인 슬롯이 이미 차 있습니다' };
  const opp = req.targetOpponentId ? s.fighters[req.targetOpponentId] : null;
  if (!opp || !isAvailable(s, event, opp.id)) return { ...none, order, error: `${opp?.nameKo ?? '상대 챔피언'}가 지금은 출전할 수 없습니다` };
  const p = pairingClass(s, f, opp);
  if ('error' in p || !p.superfight) return { ...none, order, opponent: opp, error: 'error' in p ? p.error : '슈퍼파이트 조건이 맞지 않습니다' };
  const bout = {
    id: 'preview',
    slot: slotForOrder(order),
    order,
    fighterAId: f.id,
    fighterBId: opp.id,
    isTitleFight: true,
    isSuperfight: true,
    rounds: 5 as const,
    isShortNotice: false,
    baseHype: 0,
    requestBonus: REQUEST_CONFIG.acceptHype,
    weightClass: p.weightClass,
    status: 'SCHEDULED' as const,
  };
  const after = calculateEventHype({ ...event, bouts: [...event.bouts, bout] }, s.fighters);
  return { order, opponent: opp, hypeBefore: event.hype.total, hypeAfter: after.total, boutHype: Math.round(calculateBoutHype(f, opp, bout).total) };
}

export function acceptBoutRequest(state: GameState, requestId: ID): GameState {
  const req = state.boutRequests?.find((r) => r.id === requestId);
  if (!req || req.status !== 'PENDING') throw new Error('처리할 수 없는 요청입니다');
  const p = previewBoutRequest(state, req);
  if (p.error || p.order === null || !p.opponent) throw new Error(p.error ?? '대진을 잡을 수 없습니다');
  let s = setBout(state, req.targetEventId, p.order, req.fighterId, p.opponent.id, { requestBonus: REQUEST_CONFIG.acceptHype });
  s = clone(s);
  const f = s.fighters[req.fighterId];
  f.morale = clamp(f.morale + REQUEST_CONFIG.acceptMorale, 0, 100);
  if (req.requestType === 'SUPERFIGHT') s.fighters[p.opponent.id].morale = clamp(s.fighters[p.opponent.id].morale + REQUEST_CONFIG.acceptMorale, 0, 100);
  const r = s.boutRequests.find((x) => x.id === requestId)!;
  r.status = 'ACCEPTED';
  // 상대도 이 경기로 출전이 정해졌으니 기존 요청은 정리
  cleanupBoutRequests(s);
  return s;
}

export function declineBoutRequest(state: GameState, requestId: ID): GameState {
  const s = clone(state);
  const r = s.boutRequests?.find((x) => x.id === requestId);
  if (!r || r.status !== 'PENDING') return state;
  r.status = 'DECLINED';
  const f = s.fighters[r.fighterId];
  if (f) f.morale = clamp(f.morale + REQUEST_CONFIG.declineMorale, 0, 100);
  return s;
}

/** 받은편지함/요청 카드용 한 줄 요약 */
export function requestSummary(s: GameState, r: BoutRequest): string {
  const f = s.fighters[r.fighterId];
  const e = findEvent(s, r.targetEventId);
  const t = r.targetOpponentId ? s.fighters[r.targetOpponentId] : null;
  return `${f?.nameKo ?? '?'}(${rankLabel(f?.rank ?? null)}) → ${e ? `${e.name} (${weekLabelShort(s, e.week)})` : '?'}${t ? ` vs ${t.nameKo}` : ''}`;
}
