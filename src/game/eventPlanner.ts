/**
 * 대회 편성: 대회 생성 → 4경기 슬롯 배치 → 검증 → 대진 확정
 */
import type { Bout, BoutSlot, FightEvent, GameState, ID, MediaDayResult, MediaStance } from '../types/game';
import { createRng, deriveSeed } from '../engine/rng';
import { mainEventRoles, STANCE_INFO, templateMediaDay } from './narrativeTemplates';
import { calculateBoutHype, calculateEventHype } from '../engine/financeEngine';
import { addLedger, clone, newId, pushInbox, usd } from './core';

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
const clampR = (v: number) => Math.max(0, Math.min(100, Math.round(v * 10) / 10));

/** 미디어데이 스탠스가 의미 있는지 (DAMAGE_CONTROL은 대체 선수·취소가 있을 때만 효과) */
export const hasHypePenalty = (e: FightEvent) => e.bouts.some((b) => b.status === 'CANCELLED' || b.isShortNotice);

/** 스탠스에 따라 기자회견 난동을 일으킬 선수 (STIR_RIVALRY + VILLAIN, 반칙 성향이 높을수록 확률↑ (20~60%), 결정적 RNG) */
export function mediaBrawlers(s: GameState, e: FightEvent, stance: MediaStance): ID[] {
  if (stance !== 'STIR_RIVALRY') return [];
  const rng = createRng(deriveSeed(s.rngSeed, `brawl:${e.id}`));
  const ids: ID[] = [];
  for (const b of e.bouts) {
    if (b.status === 'CANCELLED' || b.slot === 'UNDERCARD') continue;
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
