/**
 * 시뮬레이션 스크립트용 단순 자동 플레이어
 * - 계획표에 대회를 2개까지 4주 간격으로 등록 (출전 가능 선수가 많으면 넘버링 PPV, 적으면 파이트 나이트, 모자라면 대기)
 * - 매주 경기 요청 수락 → 남은 슬롯은 랭킹 순으로 자동 편성 (최근 재대결 회피) → 다 차면 확정·미디어데이
 * - 대회날이면 파이트 나이트 진행, 아니면 다음 주
 */
import type { EventTier, GameState, InboxMessage, MediaStance } from '../src/types/game';
import {
  announceEvent,
  cancelEvent,
  cardSize,
  createEvent,
  findEvent,
  hasHypePenalty,
  isAvailable,
  runMediaDay,
  setBout,
  slotForOrder,
} from '../src/game/eventPlanner';
import { eligibleForSlot } from '../src/game/cardHierarchy';
import { advanceWeek, eventToday } from '../src/game/weekly';
import { chooseInboxOption } from '../src/game/inbox';
import { finalizeFightNight, startFightNight } from '../src/game/fightNight';
import { acceptBoutRequest, previewBoutRequest } from '../src/game/boutRequests';
import { rankedList, signedFighters } from '../src/game/core';
import { rematchInfo } from '../src/engine/matchHistory';
import { getNextAvailableWeek } from '../src/engine/readiness';

export interface AutoStats {
  events: number;
  ppv: number;
  fightNight: number;
  cancelledPlans: number;
  requestsAccepted: number;
  boutsBooked: number;
}

export const newStats = (): AutoStats => ({ events: 0, ppv: 0, fightNight: 0, cancelledPlans: 0, requestsAccepted: 0, boutsBooked: 0 });

/** 빈 슬롯을 랭킹 순으로 채움 (메인은 챔피언 우선, 최근 재대결 회피) */
export function autoBook(s: GameState, eventId: string): GameState {
  let t = s;
  const tier = findEvent(t, eventId)!.tier;
  const size = cardSize(tier);
  // 파이트 나이트는 PPV 수익이 없으니 고액 파이트머니 스타는 넘버링 대회로 아껴둠
  const affordable = (id: string) => tier !== 'FIGHT_NIGHT' || (t.fighters[id].contract?.fightMoney ?? 0) <= 150_000;
  for (let order = 0; order < size; order++) {
    const ev = findEvent(t, eventId)!;
    if (ev.bouts.some((b) => b.order === order)) continue;
    const pool = rankedList(t).filter((f) => isAvailable(t, ev, f.id, order) && (order === 0 || f.rank !== 0) && affordable(f.id) && eligibleForSlot(f, slotForOrder(order), tier, 1));
    if (pool.length < 2) break;
    const a = pool[0];
    const same = pool.slice(1).filter((x) => x.weightClass === a.weightClass);
    if (!same.length) continue;
    const b = same.find((x) => !rematchInfo(t.fightHistory, a.id, x.id, ev.week)?.penalty) ?? same[0];
    try {
      t = setBout(t, eventId, order, a.id, b.id);
    } catch {
      break;
    }
  }
  return t;
}

/** 결정이 필요한 메시지를 모두 처리 (기본: 첫 번째 선택지). 필수 응답이 남아 있으면 주간 진행이 막히므로 */
export function resolveAll(s: GameState, choose?: (m: InboxMessage) => string): GameState {
  for (let guard = 0; guard < 5; guard++) {
    const pending = s.inbox.filter((x) => x.choices?.length && !x.resolvedChoiceId);
    if (!pending.length) break;
    for (const m of pending) s = chooseInboxOption(s, m.id, choose?.(m) ?? m.choices![0].id);
  }
  return s;
}

/** 필수 응답을 처리하고 다음 주로 */
export const nextWeek = (s: GameState, choose?: (m: InboxMessage) => string) => advanceWeek(resolveAll(s, choose));

const STANCES: MediaStance[] = ['PUSH_CHALLENGER', 'STIR_RIVALRY', 'RESPECT_TITLE'];

export function autoPlayWeek(
  s: GameState,
  stats: AutoStats,
  opts: { choose?: (m: InboxMessage) => string; maxPlanned?: number; leadWeeks?: number; spacing?: number } = {},
): GameState {
  // 1. 받은편지함 결정
  s = resolveAll(s, opts.choose);
  // 2. 대회날
  const today = eventToday(s);
  if (today) {
    if (today.status === 'PLANNING') {
      s = cancelEvent(s, today.id);
      stats.cancelledPlans++;
    } else {
      const tier = today.tier;
      s = startFightNight(s, today.id);
      s = finalizeFightNight(s, today.id);
      stats.events++;
      if (tier === 'FIGHT_NIGHT') stats.fightNight++;
      else stats.ppv++;
      return s;
    }
  }
  // 3. 계획표: 최대 maxPlanned개, leadWeeks 뒤
  const maxPlanned = opts.maxPlanned ?? 2;
  const lead = opts.leadWeeks ?? 5;
  const spacing = opts.spacing ?? 4;
  while (s.upcomingEvents.length < maxPlanned) {
    const lastWeek = Math.max(s.currentWeek, ...s.upcomingEvents.map((e) => e.week));
    const week = Math.max(s.currentWeek + lead, lastWeek + spacing);
    const booked = new Set(s.upcomingEvents.flatMap((e) => e.bouts.flatMap((b) => [b.fighterAId, b.fighterBId])));
    const reserved = s.upcomingEvents.reduce((n, e) => n + (cardSize(e.tier) - e.bouts.length) * 2, 0);
    const ready =
      signedFighters(s).filter((f) => f.status === 'ACTIVE' && !booked.has(f.id) && getNextAvailableWeek(f, s.fightHistory) <= week).length - reserved;
    const tier: EventTier | null = ready >= 24 ? 'NUMBERED_PPV' : ready >= 18 ? 'FIGHT_NIGHT' : null;
    if (!tier) break; // 선수가 모자라면 다음 주에 다시 계획
    const venues = s.venues.filter((v) => v.prestigeRequired <= s.promotion.prestige && (tier === 'NUMBERED_PPV' || v.capacity <= 15_000));
    const venue = tier === 'NUMBERED_PPV' ? venues[venues.length - 1] : venues.find((v) => v.id === 'venue-02') ?? venues[0];
    try {
      s = createEvent(s, { venueId: venue.id, week, tier });
    } catch {
      break;
    }
  }
  // 4. 경기 요청 수락 (가능한 것만)
  for (const r of (s.boutRequests ?? []).filter((x) => x.status === 'PENDING')) {
    const pv = previewBoutRequest(s, r);
    if (pv.error) continue;
    // 파이트 나이트에는 고액 파이트머니 선수 요청을 받지 않음 (PPV 수익이 없어 적자)
    const target = findEvent(s, r.targetEventId);
    const pricey = [r.fighterId, pv.opponent?.id].some((id) => id && (s.fighters[id].contract?.fightMoney ?? 0) > 150_000);
    if (target?.tier === 'FIGHT_NIGHT' && pricey) continue;
    try {
      s = acceptBoutRequest(s, r.id);
      stats.requestsAccepted++;
    } catch {
      /* 무시 */
    }
  }
  // 5. 마감 3주 전부터 자동 편성 → 다 차면 확정 + 미디어데이, 1주 전까지 못 채우면 취소
  for (const e of [...s.upcomingEvents]) {
    if (e.status !== 'PLANNING') continue;
    if (e.week - s.currentWeek > 3) continue;
    const before = e.bouts.length;
    s = autoBook(s, e.id);
    const ev = findEvent(s, e.id)!;
    stats.boutsBooked += ev.bouts.length - before;
    if (ev.bouts.length === cardSize(ev.tier)) {
      try {
        s = announceEvent(s, ev.id);
        const stance = hasHypePenalty(ev) ? 'DAMAGE_CONTROL' : STANCES[s.pastEvents.length % 3];
        s = runMediaDay(s, ev.id, undefined, stance);
      } catch (err) {
        if (process.env.AUTO_DEBUG) console.log(`W${s.currentWeek} ${ev.name} 확정 실패: ${(err as Error).message}`);
      }
    } else if (ev.week - s.currentWeek <= 1) {
      s = cancelEvent(s, ev.id);
      stats.cancelledPlans++;
    }
  }
  return nextWeek(s, opts.choose);
}
