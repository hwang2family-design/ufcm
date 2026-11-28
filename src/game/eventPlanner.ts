/**
 * 대회 편성: 대회 생성(PPV 10경기 / 파이트 나이트 8경기) → 슬롯 배치 → 검증 → 대진 확정
 */
import { interimPairIssue, interimSlotIssue, isUnificationPair } from './interim';
import type { Bout, BoutSlot, EventTier, FightEvent, GameState, ID, MediaDayResult, MediaStance } from '../types/game';
import { createRng, deriveSeed } from '../engine/rng';
import { mainEventRoles, STANCE_INFO, templateMediaDay } from './narrativeTemplates';
import { calculateBoutHype, calculateEventHype, TIER_CARD } from '../engine/financeEngine';
import { restLabel } from '../engine/readiness';
import { rematchInfo } from '../engine/matchHistory';
import { addLedger, clone, newId, pushInbox, usd } from './core';
import { pairingClass } from './weightClass';
import { HIERARCHY_CONFIG, prelimComplainers } from './cardHierarchy';

export const MIN_WEEKS_AHEAD = 2;
/** 계획표에 미리 잡을 수 있는 최대 주수 */
export const MAX_WEEKS_AHEAD = 30;
/** 계획표에 동시에 등록할 수 있는 미래 대회 수 */
export const MAX_UPCOMING_EVENTS = 6;
/** 파이트 나이트는 중소 경기장에서만 */
export const FIGHT_NIGHT_MAX_CAPACITY = 15_000;

/** 등급별 카드 크기 (PPV 10, 파이트 나이트 8) */
export const cardSize = (tier: EventTier = 'NUMBERED_PPV') => TIER_CARD[tier].size;
/** 하위 호환: 기본(PPV) 카드 크기 */
export const CARD_SIZE = TIER_CARD.NUMBERED_PPV.size;
/** 메인 카드 경기 수 (메인 + 코메인 + 메인카드 3) */
export const MAIN_CARD_SIZE = 5;

export const slotForOrder = (order: number): BoutSlot => (order === 0 ? 'MAIN_EVENT' : order === 1 ? 'CO_MAIN_EVENT' : order < MAIN_CARD_SIZE ? 'MAIN_CARD' : 'PRELIM');
export const SLOT_LABEL: Record<BoutSlot, string> = { MAIN_EVENT: '메인 이벤트', CO_MAIN_EVENT: '코메인 이벤트', MAIN_CARD: '메인 카드', PRELIM: '프릴림' };
export const isMainCard = (slot: BoutSlot) => slot !== 'PRELIM';
export const isFeatured = (slot: BoutSlot) => slot === 'MAIN_EVENT' || slot === 'CO_MAIN_EVENT';

export const findEvent = (s: GameState, eventId: ID) => s.upcomingEvents.find((e) => e.id === eventId);

/** 가장 가까운 예정 대회 */
export const activeEvent = (s: GameState): FightEvent | undefined => [...s.upcomingEvents].sort((a, b) => a.week - b.week)[0];

export function recalcEvent(s: GameState, event: FightEvent) {
  for (const b of event.bouts) {
    const fa = s.fighters[b.fighterAId];
    const fb = s.fighters[b.fighterBId];
    if (!fa || !fb) continue;
    // 최근 50주 재대결 → 팬 피로도 (경기 Hype와 대회 Hype 모두에 반영)
    const rm = b.status === 'COMPLETED' ? null : rematchInfo(s.fightHistory, fa.id, fb.id, event.week);
    if (rm?.penalty) b.rematchPenalty = rm.penalty;
    else delete b.rematchPenalty;
    b.baseHype = Math.max(0, Math.round(calculateBoutHype(fa, fb, b).total - (b.rematchPenalty ?? 0)));
  }
  event.hype = calculateEventHype(event, s.fighters);
}

export function createEvent(state: GameState, opts: { venueId: ID; week: number; name?: string; tier?: EventTier }): GameState {
  const tier = opts.tier ?? 'NUMBERED_PPV';
  if (state.upcomingEvents.length >= MAX_UPCOMING_EVENTS) throw new Error(`계획표에는 대회를 최대 ${MAX_UPCOMING_EVENTS}개까지 등록할 수 있습니다`);
  if (state.upcomingEvents.some((e) => e.week === opts.week)) throw new Error(`${opts.week}주차에는 이미 대회가 있습니다`);
  const venue = state.venues.find((v) => v.id === opts.venueId);
  if (!venue) throw new Error('대회장을 찾을 수 없습니다');
  if (venue.prestigeRequired > state.promotion.prestige) throw new Error(`이 대회장은 평판 ${venue.prestigeRequired} 이상이 필요합니다`);
  if (tier === 'FIGHT_NIGHT' && venue.capacity > FIGHT_NIGHT_MAX_CAPACITY) throw new Error('파이트 나이트는 중소 경기장(1만 5천 석 이하)에서만 열 수 있습니다');
  if (opts.week < state.currentWeek + MIN_WEEKS_AHEAD) throw new Error(`대회는 최소 ${MIN_WEEKS_AHEAD}주 뒤로 잡아야 합니다`);
  if (opts.week > state.currentWeek + MAX_WEEKS_AHEAD) throw new Error(`대회는 최대 ${MAX_WEEKS_AHEAD}주 뒤까지만 잡을 수 있습니다`);

  const s = clone(state);
  const event: FightEvent = {
    id: newId(s, 'evt'),
    name: opts.name?.trim() || defaultEventName(s, tier),
    week: opts.week,
    venueId: venue.id,
    status: 'PLANNING',
    tier,
    bouts: [],
    ppvPrice: 60,
    ticketPrice: venue.baseTicketPrice,
    hype: { matchups: 0, rivalry: 0, starPower: 0, mediaDay: 0, penalties: 0, total: 0 },
    incidents: [],
  };
  s.upcomingEvents.push(event);
  s.upcomingEvents.sort((a, b) => a.week - b.week);
  return s;
}

/** 자동 대회명: 넘버링 PPV는 "UFC 336", 파이트 나이트는 "UFC Fight Night 5" (기존 최대 번호 + 1) */
export function defaultEventName(s: GameState, tier: EventTier): string {
  const short = s.promotion.shortName;
  const prefix = tier === 'FIGHT_NIGHT' ? `${short} Fight Night ` : `${short} `;
  const all = [...s.pastEvents, ...s.upcomingEvents];
  let max = all.filter((e) => (e.tier ?? 'NUMBERED_PPV') === tier).length;
  for (const e of all) {
    if (!e.name.startsWith(prefix)) continue;
    const n = Number(e.name.slice(prefix.length).trim());
    if (Number.isInteger(n) && n > max) max = n;
  }
  return `${prefix}${max + 1}`;
}

/** 다른 예정 대회에 이미 잡힌 선수의 그 대회 (같은 대회 제외) */
export function bookedElsewhere(s: GameState, eventId: ID, fighterId: ID): FightEvent | undefined {
  return s.upcomingEvents.find((e) => e.id !== eventId && e.bouts.some((b) => b.status !== 'CANCELLED' && (b.fighterAId === fighterId || b.fighterBId === fighterId)));
}

/**
 * 선수가 이 대회에 출전할 수 없는 이유 (가능하면 null)
 * 부상·미계약·이미 배정·다른 대회 배정·회복/캠프 기간
 */
export function unavailableReason(s: GameState, event: FightEvent, fighterId: ID, ignoreOrder?: number): string | null {
  const f = s.fighters[fighterId];
  if (!f) return '없는 선수';
  if (f.status === 'INJURED') return `부상 (${f.injury ? Math.max(1, f.injury.sinceWeek + f.injury.weeksOut - s.currentWeek) : '?'}주)`;
  if (f.status !== 'ACTIVE') return f.status === 'NEGOTIATING' ? '재계약 협상 중' : '출전 불가';
  if (event.bouts.some((b) => b.order !== ignoreOrder && b.status !== 'CANCELLED' && (b.fighterAId === fighterId || b.fighterBId === fighterId))) return '이 대회에 배정됨';
  const other = bookedElsewhere(s, event.id, fighterId);
  if (other) return `${other.name} 출전 예정`;
  return restLabel(f, s.fightHistory, event.week, s.currentWeek);
}

/** 선수가 이 대회에 출전 가능한지 */
export const isAvailable = (s: GameState, event: FightEvent, fighterId: ID, ignoreOrder?: number): boolean => unavailableReason(s, event, fighterId, ignoreOrder) === null;

/**
 * 슬롯에 대진 배치. manual=true(플레이어가 직접 배치)면 카드 위계 위반 페널티:
 * 랭킹 1~8위를 프릴림에 넣으면 그 선수가 즉시 불만을 제기하고 사기 -12
 */
/**
 * opts.interim: 정규 챔피언 부재(장기 부상·타 체급 슈퍼파이트·28주 미방어) 체급의 Top 1~4위끼리 잠정 타이틀전으로 잡음
 * 정규 챔피언 vs 잠정 챔피언은 자동으로 통합 타이틀전
 */
export function setBout(state: GameState, eventId: ID, order: number, fighterAId: ID, fighterBId: ID, opts: { requestBonus?: number; manual?: boolean; dreamMatch?: boolean; interim?: boolean } = {}): GameState {
  const s = clone(state);
  const event = findEvent(s, eventId);
  if (!event || event.status !== 'PLANNING') throw new Error('편성 중인 대회가 아닙니다');
  if (order < 0 || order >= cardSize(event.tier)) throw new Error('없는 슬롯입니다');
  if (fighterAId === fighterBId) throw new Error('같은 선수끼리는 붙일 수 없습니다');
  for (const id of [fighterAId, fighterBId]) {
    const why = unavailableReason(s, event, id, order);
    // 드림 매치: 회복·캠프 기간은 무시 (다른 경기 중복 배정만 막음)
    if (why && !(opts.dreamMatch && !why.includes('배정') && !why.includes('출전 예정'))) throw new Error(`${s.fighters[id]?.nameKo ?? id} 선수는 출전할 수 없습니다: ${why}`);
  }
  const slot = slotForOrder(order);
  const pairing = pairingClass(s, s.fighters[fighterAId], s.fighters[fighterBId], { dreamMatch: opts.dreamMatch });
  if ('error' in pairing) throw new Error(pairing.error);
  const champion = [fighterAId, fighterBId].some((id) => (s.fighters[id].titles ?? []).length > 0 || s.fighters[id].rank === 0);
  // 타이틀전·슈퍼파이트: 메인 이벤트, 넘버링 PPV는 코메인까지 (다른 체급 = 더블 타이틀전)
  const titleSlot = slot === 'MAIN_EVENT' || (slot === 'CO_MAIN_EVENT' && event.tier === 'NUMBERED_PPV');
  if (champion && !titleSlot && !opts.dreamMatch) throw new Error('챔피언은 메인 이벤트(넘버링 PPV는 코메인까지) 타이틀전에만 배정할 수 있습니다');
  if (pairing.superfight && !titleSlot) throw new Error('슈퍼파이트는 메인 이벤트(넘버링 PPV는 코메인까지)로만 잡을 수 있습니다');
  const prev = event.bouts.find((b) => b.order === order);
  let isInterimTitle = false;
  if (opts.interim && !pairing.title && !pairing.superfight) {
    const issue = interimPairIssue(s, s.fighters[fighterAId], s.fighters[fighterBId]) ?? interimSlotIssue(event, { order, slot, weightClass: pairing.weightClass });
    if (issue) throw new Error(issue);
    isInterimTitle = true;
  }
  const isTitleFight = (pairing.title && titleSlot) || isInterimTitle;
  const isUnification = isTitleFight && !pairing.superfight && !isInterimTitle && isUnificationPair(s, s.fighters[fighterAId], s.fighters[fighterBId], pairing.weightClass);
  if (isTitleFight) {
    const clash = event.bouts.find((b) => b.order !== order && b.isTitleFight && b.status !== 'CANCELLED' && (b.weightClass === pairing.weightClass || (b.isSuperfight && pairing.superfight)));
    if (clash) throw new Error(`이 대회에는 이미 ${clash.isSuperfight ? '슈퍼파이트가' : '같은 체급 타이틀전이'} 있습니다`);
  }
  const bout: Bout = {
    id: newId(s, 'bout'),
    slot,
    order,
    fighterAId,
    fighterBId,
    isTitleFight,
    rounds: slot === 'MAIN_EVENT' || isTitleFight ? 5 : 3,
    isShortNotice: false,
    baseHype: 0,
    ...(opts.requestBonus ? { requestBonus: opts.requestBonus } : {}),
    ...(opts.dreamMatch ? { dreamMatch: true } : {}),
    weightClass: pairing.weightClass,
    ...(pairing.superfight && isTitleFight ? { isSuperfight: true } : {}),
    ...(isInterimTitle ? { isInterimTitle: true } : {}),
    ...(isUnification ? { isUnification: true } : {}),
    status: 'SCHEDULED',
  };
  event.bouts = event.bouts.filter((b) => b.order !== order).concat(bout).sort((a, b) => a.order - b.order);
  // 카드 위계 위반: 톱 랭커를 프릴림에 수동 배치
  if (opts.manual) {
    const already = new Set(prev ? [prev.fighterAId, prev.fighterBId] : []);
    for (const f of prelimComplainers([s.fighters[fighterAId], s.fighters[fighterBId]], slot).filter((x) => !already.has(x.id))) {
      f.morale = Math.max(0, f.morale - HIERARCHY_CONFIG.prelimComplaintMorale);
      pushInbox(s, {
        category: 'ROSTER_UNREST',
        sender: `${f.nameKo} 측 에이전트`,
        priority: 'URGENT',
        title: `[항의] 랭킹 ${f.rank}위 ${f.nameKo}, 프릴림 배정에 격분`,
        body: `"랭킹 ${f.rank}위를 언더카드에 세운다고? 이건 모욕입니다." ${f.nameKo}가 ${event.name} 프릴림 배정에 공개적으로 불만을 터뜨렸습니다. 사기 -${HIERARCHY_CONFIG.prelimComplaintMorale} (현재 ${Math.round(f.morale)}).\n메인 카드(랭킹 4~15위) 슬롯으로 옮기는 것을 권합니다.`,
        relatedFighterIds: [f.id],
        relatedEventId: event.id,
      });
    }
  }
  recalcEvent(s, event);
  return s;
}

export function clearBout(state: GameState, eventId: ID, order: number): GameState {
  const s = clone(state);
  const event = findEvent(s, eventId);
  if (!event || event.status !== 'PLANNING') return state;
  event.bouts = event.bouts.filter((b) => b.order !== order);
  recalcEvent(s, event);
  return s;
}

export function setPrices(state: GameState, eventId: ID, prices: { ppvPrice?: number; ticketPrice?: number }): GameState {
  const s = clone(state);
  const event = findEvent(s, eventId);
  if (!event || event.status === 'LIVE' || event.status === 'COMPLETED') return state;
  if (prices.ppvPrice !== undefined) event.ppvPrice = Math.max(10, Math.min(150, Math.round(prices.ppvPrice)));
  if (prices.ticketPrice !== undefined) event.ticketPrice = Math.max(20, Math.min(1000, Math.round(prices.ticketPrice)));
  return s;
}

export function validateEvent(s: GameState, event: FightEvent): string[] {
  const errors: string[] = [];
  const size = cardSize(event.tier);
  if (event.bouts.length !== size) errors.push(`${TIER_CARD[event.tier ?? 'NUMBERED_PPV'].label} 카드 ${size}경기를 모두 채워야 합니다 (현재 ${event.bouts.length}개)`);
  const ids = event.bouts.flatMap((b) => [b.fighterAId, b.fighterBId]);
  if (new Set(ids).size !== ids.length) errors.push('한 선수가 두 경기에 배정되어 있습니다');
  for (const b of event.bouts) {
    for (const id of [b.fighterAId, b.fighterBId]) {
      const why = unavailableReason(s, event, id, b.order);
      if (why && !(b.dreamMatch && !why.includes('배정') && !why.includes('출전 예정'))) errors.push(`${s.fighters[id]?.nameKo ?? id}: ${why}`);
    }
  }
  const titleSlot = (b: Bout) => b.slot === 'MAIN_EVENT' || (b.slot === 'CO_MAIN_EVENT' && event.tier === 'NUMBERED_PPV');
  const champInUndercard = event.bouts.some((b) => !b.dreamMatch && !titleSlot(b) && [b.fighterAId, b.fighterBId].some((id) => s.fighters[id]?.rank === 0 || (s.fighters[id]?.titles ?? []).length > 0));
  for (const b of event.bouts) {
    if (b.dreamMatch || b.status === 'CANCELLED') continue;
    const fa = s.fighters[b.fighterAId];
    const fb = s.fighters[b.fighterBId];
    if (fa && fb && fa.weightClass !== fb.weightClass && 'error' in pairingClass(s, fa, fb)) errors.push(`${fa.nameKo} vs ${fb.nameKo}: 체급이 다릅니다`);
  }
  if (champInUndercard) errors.push('챔피언은 메인 이벤트(넘버링 PPV는 코메인까지) 타이틀전에만 배정할 수 있습니다');
  return errors;
}

export function announceEvent(state: GameState, eventId: ID): GameState {
  const event = findEvent(state, eventId);
  if (!event || event.status !== 'PLANNING') throw new Error('편성 중인 대회가 아닙니다');
  const errors = validateEvent(state, event);
  if (errors.length) throw new Error(errors.join('\n'));

  const s = clone(state);
  const e = findEvent(s, eventId)!;
  e.status = 'ANNOUNCED';
  recalcEvent(s, e);
  const main = e.bouts[0];
  pushInbox(s, {
    category: 'MEDIA',
    sender: '홍보팀',
    priority: 'NORMAL',
    title: `${e.name} 대진 발표 완료`,
    body: `메인 이벤트 ${s.fighters[main.fighterAId].nameKo} vs ${s.fighters[main.fighterBId].nameKo}${main.isTitleFight ? ' (타이틀전)' : ''}.\n현재 사전 흥행도(Hype)는 ${e.hype.total}입니다. 대회 전주 전까지 미디어데이를 열어 분위기를 띄우세요.`,
    relatedFighterIds: [main.fighterAId, main.fighterBId],
    relatedEventId: e.id,
  });
  return s;
}

/** 편성 중 대회 취소 (확정 후 취소는 평판 하락) */
export function cancelEvent(state: GameState, eventId: ID): GameState {
  const s = clone(state);
  const event = findEvent(s, eventId);
  if (!event || event.status === 'LIVE' || event.status === 'COMPLETED') return state;
  if (event.status !== 'PLANNING') {
    s.promotion.prestige = Math.max(0, s.promotion.prestige - 3);
    pushInbox(s, {
      category: 'MEDIA',
      sender: '홍보팀',
      priority: 'URGENT',
      title: `${event.name} 전격 취소`,
      body: '확정된 대회를 취소하면서 팬들과 언론의 비판이 쏟아지고 있습니다. 단체 평판이 3 하락했습니다.',
      relatedFighterIds: [],
    });
  }
  s.upcomingEvents = s.upcomingEvents.filter((e) => e.id !== eventId);
  return s;
}

/** 미디어데이: 대진 확정 후 대회 전까지 1회. result를 주지 않으면 템플릿으로 생성 */
const clampR = (v: number) => Math.max(0, Math.min(100, Math.round(v * 10) / 10));

/** 미디어데이 스탠스가 의미 있는지 (DAMAGE_CONTROL은 대체 선수·취소가 있을 때만 효과) */
export const hasHypePenalty = (e: FightEvent) => e.bouts.some((b) => b.status === 'CANCELLED' || b.isShortNotice);

/** 스탠스에 따라 기자회견 난동을 일으킬 선수 (STIR_RIVALRY + VILLAIN, 반칙 성향이 높을수록 확률↑ (20~60%), 결정적 RNG) */
export function mediaBrawlers(s: GameState, e: FightEvent, stance: MediaStance): ID[] {
  if (stance !== 'STIR_RIVALRY') return [];
  const rng = createRng(deriveSeed(s.rngSeed, `brawl:${e.id}`));
  const ids: ID[] = [];
  for (const b of e.bouts) {
    if (b.status === 'CANCELLED' || !isFeatured(b.slot)) continue;
    for (const id of [b.fighterAId, b.fighterBId]) {
      const f = s.fighters[id];
      if (f?.personality === 'VILLAIN' && rng.chance(0.2 + f.hiddenStats.dirtiness / 50)) ids.push(id);
    }
  }
  return ids.slice(0, 1);
}

/**
 * 미디어데이 개최. stance = 프로모터의 기자회견 운영 방향
 * - PUSH_CHALLENGER: 도전자 인기도 +3, 챔피언(상위 랭커) 사기 -3, Hype +8~14
 * - STIR_RIVALRY: 메인 이벤트 라이벌 +20, Hype +12~22, 악동 난동 시 벌금·사기 변동
 * - RESPECT_TITLE: 단체 평판 +1, 메인 이벤트 두 선수 사기 +3, Hype +6~12
 * - DAMAGE_CONTROL: 부상·대체 선수 Hype 페널티 절반 복구
 */
export function runMediaDay(state: GameState, eventId: ID, result?: MediaDayResult, stance: MediaStance = 'RESPECT_TITLE'): GameState {
  const event = findEvent(state, eventId);
  if (!event || (event.status !== 'ANNOUNCED' && event.status !== 'FIGHT_WEEK')) throw new Error('대진 확정 후에만 미디어데이를 열 수 있습니다');
  if (event.mediaDay) throw new Error('이미 미디어데이를 진행했습니다');
  const s = clone(state);
  const e = findEvent(s, eventId)!;
  const brawlerIds = mediaBrawlers(s, e, stance);
  const roles = mainEventRoles(e.bouts, s.fighters);
  const effects: string[] = [];
  const pct = (v: number) => `${v > 0 ? '+' : ''}${v}`;

  // 1. 선수·단체 효과 (Hype 계산 전에 적용: 라이벌 수치가 Hype에 반영됨)
  if (roles) {
    const { champ: c, challenger: d } = roles;
    switch (stance) {
      case 'PUSH_CHALLENGER':
        d.popularity = Math.max(1, clampR(d.popularity + 3));
        c.morale = clampR(c.morale - 3);
        effects.push(`${d.nameKo} 인기도 ${pct(3)}`, `${c.nameKo} 사기 ${pct(-3)}`);
        break;
      case 'STIR_RIVALRY':
        c.rivalries[d.id] = clampR((c.rivalries[d.id] ?? 0) + 20);
        d.rivalries[c.id] = clampR((d.rivalries[c.id] ?? 0) + 20);
        effects.push(`${c.nameKo} ↔ ${d.nameKo} 라이벌 +20`);
        break;
      case 'RESPECT_TITLE':
        s.promotion.prestige = clampR(s.promotion.prestige + 1);
        c.morale = clampR(c.morale + 3);
        d.morale = clampR(d.morale + 3);
        effects.push('단체 평판 +1', `${c.nameKo}·${d.nameKo} 사기 +3`);
        break;
      case 'DAMAGE_CONTROL':
        effects.push(hasHypePenalty(e) ? '대진 변경 Hype 페널티 절반 복구' : '복구할 Hype 페널티 없음 (대진 변경 없음)');
        break;
    }
  }
  for (const id of brawlerIds) {
    const v = s.fighters[id];
    const bout = e.bouts.find((b) => b.fighterAId === id || b.fighterBId === id);
    const o = bout ? s.fighters[bout.fighterAId === id ? bout.fighterBId : bout.fighterAId] : null;
    const fine = Math.round(v.contract.fightMoney * 0.1);
    addLedger(s, 'FINE_INCOME', fine, `${v.nameKo} 기자회견 난동 벌금`, v.id);
    v.morale = clampR(v.morale - 6);
    if (o) o.morale = clampR(o.morale - 3);
    effects.push(`${v.nameKo} 난동: 벌금 ${usd(fine)}, 사기 -6${o ? ` / ${o.nameKo} 사기 -3` : ''}`);
  }

  // 2. Hype 보너스는 항상 엔진(템플릿 계산)이 정함. AI는 대사와 반응 텍스트만 담당
  const engine = templateMediaDay(e.bouts, s.fighters, deriveSeed(s.rngSeed, `media:${e.id}`), { stance, brawlerIds, eventName: e.name });
  const media = result ? { ...result, hypeBonus: engine.hypeBonus } : engine;
  e.mediaDay = { ...media, stance, stanceEffects: effects, hypeBonus: Math.max(3, Math.min(25, Math.round(media.hypeBonus))) };
  if (e.status === 'ANNOUNCED') e.status = 'MEDIA_DONE';
  recalcEvent(s, e);
  pushInbox(s, {
    category: 'MEDIA',
    sender: '홍보팀',
    priority: brawlerIds.length ? 'URGENT' : 'NORMAL',
    title: `미디어데이 결과: ${e.mediaDay.headline}`,
    body: `[${STANCE_INFO[stance].name}] 기자회견 화제성으로 사전 흥행도가 +${e.mediaDay.hypeBonus} 올랐습니다. 현재 Hype ${e.hype.total}.${effects.length ? `\n\n${effects.map((x) => `• ${x}`).join('\n')}` : ''}`,
    relatedFighterIds: roles ? [roles.champ.id, roles.challenger.id] : [],
    relatedEventId: e.id,
  });
  return s;
}
