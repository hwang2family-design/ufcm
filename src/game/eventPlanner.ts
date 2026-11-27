/**
 * 대회 편성: 대회 생성 → 4경기 슬롯 배치 → 검증 → 대진 확정
 */
import type { Bout, BoutSlot, FightEvent, GameState, ID, MediaDayResult } from '../types/game';
import { deriveSeed } from '../engine/rng';
import { templateMediaDay } from './narrativeTemplates';
import { calculateBoutHype, calculateEventHype } from '../engine/financeEngine';
import { clone, newId, pushInbox } from './core';

export const CARD_SIZE = 4;
export const MIN_WEEKS_AHEAD = 2;
export const MAX_WEEKS_AHEAD = 10;

export const slotForOrder = (order: number): BoutSlot => (order === 0 ? 'MAIN_EVENT' : order === 1 ? 'CO_MAIN_EVENT' : 'UNDERCARD');
export const SLOT_LABEL: Record<BoutSlot, string> = { MAIN_EVENT: '메인 이벤트', CO_MAIN_EVENT: '코메인 이벤트', UNDERCARD: '언더카드' };

export const findEvent = (s: GameState, eventId: ID) => s.upcomingEvents.find((e) => e.id === eventId);

/** 지금 편성 중이거나 예정된 대회 (프로토타입은 한 번에 하나) */
export const activeEvent = (s: GameState): FightEvent | undefined => s.upcomingEvents[0];

export function recalcEvent(s: GameState, event: FightEvent) {
  for (const b of event.bouts) {
    const fa = s.fighters[b.fighterAId];
    const fb = s.fighters[b.fighterBId];
    if (fa && fb) b.baseHype = Math.round(calculateBoutHype(fa, fb, b).total);
  }
  event.hype = calculateEventHype(event, s.fighters);
}

export function createEvent(state: GameState, opts: { venueId: ID; week: number; name?: string }): GameState {
  if (activeEvent(state)) throw new Error('이미 예정된 대회가 있습니다');
  const venue = state.venues.find((v) => v.id === opts.venueId);
  if (!venue) throw new Error('대회장을 찾을 수 없습니다');
  if (venue.prestigeRequired > state.promotion.prestige) throw new Error(`이 대회장은 평판 ${venue.prestigeRequired} 이상이 필요합니다`);
  if (opts.week < state.currentWeek + MIN_WEEKS_AHEAD) throw new Error(`대회는 최소 ${MIN_WEEKS_AHEAD}주 뒤로 잡아야 합니다`);

  const s = clone(state);
  const number = s.promotion.eventsHeld + 1;
  const event: FightEvent = {
    id: newId(s, 'evt'),
    name: opts.name?.trim() || `${s.promotion.shortName} ${number}`,
    week: opts.week,
    venueId: venue.id,
    status: 'PLANNING',
    bouts: [],
    ppvPrice: 60,
    ticketPrice: venue.baseTicketPrice,
    hype: { matchups: 0, rivalry: 0, starPower: 0, mediaDay: 0, penalties: 0, total: 0 },
    incidents: [],
  };
  s.upcomingEvents.push(event);
  return s;
}

/** 선수가 이 대회에 출전 가능한지 (부상·미계약·다른 슬롯 배정 제외) */
export function isAvailable(s: GameState, event: FightEvent, fighterId: ID, ignoreOrder?: number): boolean {
  const f = s.fighters[fighterId];
  if (!f || f.status !== 'ACTIVE') return false;
  return !event.bouts.some((b) => b.order !== ignoreOrder && b.status !== 'CANCELLED' && (b.fighterAId === fighterId || b.fighterBId === fighterId));
}

export function setBout(state: GameState, eventId: ID, order: number, fighterAId: ID, fighterBId: ID): GameState {
  const s = clone(state);
  const event = findEvent(s, eventId);
  if (!event || event.status !== 'PLANNING') throw new Error('편성 중인 대회가 아닙니다');
  if (fighterAId === fighterBId) throw new Error('같은 선수끼리는 붙일 수 없습니다');
  for (const id of [fighterAId, fighterBId]) {
    if (!isAvailable(s, event, id, order)) throw new Error(`${s.fighters[id]?.nameKo ?? id} 선수는 출전할 수 없습니다`);
  }
  const champion = [fighterAId, fighterBId].some((id) => s.fighters[id].rank === 0);
  const slot = slotForOrder(order);
  const isTitleFight = champion && slot === 'MAIN_EVENT';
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
    status: 'SCHEDULED',
  };
  event.bouts = event.bouts.filter((b) => b.order !== order).concat(bout).sort((a, b) => a.order - b.order);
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
  if (event.bouts.length !== CARD_SIZE) errors.push(`경기 ${CARD_SIZE}개를 모두 채워야 합니다 (현재 ${event.bouts.length}개)`);
  const ids = event.bouts.flatMap((b) => [b.fighterAId, b.fighterBId]);
  if (new Set(ids).size !== ids.length) errors.push('한 선수가 두 경기에 배정되어 있습니다');
  for (const id of ids) {
    const f = s.fighters[id];
    if (!f || f.status !== 'ACTIVE') errors.push(`${f?.nameKo ?? id}: 출전 불가 상태`);
  }
  const champInUndercard = event.bouts.some((b) => b.slot !== 'MAIN_EVENT' && [b.fighterAId, b.fighterBId].some((id) => s.fighters[id]?.rank === 0));
  if (champInUndercard) errors.push('챔피언은 메인 이벤트(타이틀전)에만 배정할 수 있습니다');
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
export function runMediaDay(state: GameState, eventId: ID, result?: MediaDayResult): GameState {
  const event = findEvent(state, eventId);
  if (!event || (event.status !== 'ANNOUNCED' && event.status !== 'FIGHT_WEEK')) throw new Error('대진 확정 후에만 미디어데이를 열 수 있습니다');
  if (event.mediaDay) throw new Error('이미 미디어데이를 진행했습니다');
  const s = clone(state);
  const e = findEvent(s, eventId)!;
  // Hype 보너스는 항상 엔진(템플릿 계산: 성격·라이벌 기반)이 정함. AI는 대사와 반응 텍스트만 담당
  const engine = templateMediaDay(e.bouts, s.fighters, deriveSeed(s.rngSeed, `media:${e.id}`));
  const media = result ? { ...result, hypeBonus: engine.hypeBonus } : engine;
  e.mediaDay = { ...media, hypeBonus: Math.max(5, Math.min(25, Math.round(media.hypeBonus))) };
  if (e.status === 'ANNOUNCED') e.status = 'MEDIA_DONE';
  recalcEvent(s, e);
  pushInbox(s, {
    category: 'MEDIA',
    sender: '홍보팀',
    priority: 'NORMAL',
    title: `미디어데이 결과: ${e.mediaDay.headline}`,
    body: `기자회견 화제성으로 사전 흥행도가 +${e.mediaDay.hypeBonus} 올랐습니다. 현재 Hype ${e.hype.total}.`,
    relatedFighterIds: [],
    relatedEventId: e.id,
  });
  return s;
}
