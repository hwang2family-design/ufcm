/**
 * 경제 밸런스 확인: 단순한 자동 플레이어가 1년(52주) 운영
 * 실행: npm run sim:season [시즌 수]
 */
import { createNewGame } from '../src/game/newGame';
import { activeEvent, announceEvent, createEvent, hasHypePenalty, runMediaDay, setBout, setPrices } from '../src/game/eventPlanner';
import { advanceWeek, eventToday } from '../src/game/weekly';
import { chooseInboxOption } from '../src/game/inbox';
import { finalizeFightNight, startFightNight } from '../src/game/fightNight';
import { projectEventFinancials } from '../src/engine/financeEngine';
import { rankedList, usd } from '../src/game/core';
import type { GameState } from '../src/types/game';

const seasons = Number(process.argv[2] ?? 5);
const verbose = seasons === 1;

function planEvent(s: GameState): GameState {
  // 대회장별로 같은 카드를 만들어 예상 순이익이 가장 큰 곳 선택
  let best: { s: GameState; profit: number } | null = null;
  for (const v of s.venues.filter((x) => x.prestigeRequired <= s.promotion.prestige)) {
    let t = createEvent(s, { venueId: v.id, week: s.currentWeek + 3 });
    const ev = activeEvent(t)!;
    const pool = rankedList(t).filter((f) => f.status === 'ACTIVE');
    for (let order = 0; order < 4 && pool.length >= 2; order++) {
      const a = pool.shift()!;
      const b = pool.shift()!;
      if (order > 0 && (a.rank === 0 || b.rank === 0)) break;
      t = setBout(t, ev.id, order, a.id, b.id);
    }
    const e2 = activeEvent(t)!;
    if (e2.bouts.length < 4) return s;
    const proj = projectEventFinancials({ ...e2, mediaDay: { hypeBonus: 12, pressConference: [], socialPosts: [], headline: '', source: 'TEMPLATE' } }, t.fighters, v, t.promotion);
    if (!best || proj.expectedNetProfit > best.profit) best = { s: t, profit: proj.expectedNetProfit };
  }
  if (!best) return s;
  let t = best.s;
  const ev = activeEvent(t)!;
  t = setPrices(t, ev.id, { ppvPrice: 60 });
  t = announceEvent(t, ev.id);
  // 스탠스: 대진 변경이 있으면 여론 진화, 아니면 이벤트마다 돌아가며 사용
  const stances = ['PUSH_CHALLENGER', 'STIR_RIVALRY', 'RESPECT_TITLE'] as const;
  const stance = hasHypePenalty(ev) ? 'DAMAGE_CONTROL' : stances[t.pastEvents.length % 3];
  return runMediaDay(t, ev.id, undefined, stance);
}

const results: string[] = [];
for (let season = 0; season < seasons; season++) {
  let s = createNewGame(1000 + season);
  let events = 0;
  while (s.currentWeek < 52 && !s.gameOver) {
    if (!activeEvent(s)) s = planEvent(s);
    // 받은편지함: 항상 첫 번째 선택지
    for (const m of s.inbox.filter((x) => x.choices?.length && !x.resolvedChoiceId)) s = chooseInboxOption(s, m.id, m.choices![0].id);
    const today = eventToday(s);
    if (today) {
      s = startFightNight(s, today.id);
      const before = s.promotion.funds;
      s = finalizeFightNight(s, today.id);
      events++;
      const ev = s.pastEvents[0];
      const venue = s.venues.find((v) => v.id === ev.venueId)!;
      if (verbose) console.log(`W${String(s.currentWeek).padStart(2)} ${ev.name.padEnd(8)} ${venue.name.padEnd(12)} Hype ${String(ev.hype.total).padStart(3)} 순익 ${usd(s.promotion.funds - before).padStart(12)} → 자금 ${usd(s.promotion.funds).padStart(12)} 평판 ${s.promotion.prestige}`);
      continue;
    }
    s = advanceWeek(s);
  }
  results.push(`시즌 ${season + 1}: ${s.gameOver ?? '진행 중'} | 대회 ${events}회 | 자금 ${usd(s.promotion.funds)} | 평판 ${s.promotion.prestige} | OTT ${s.promotion.ottDealProgress}`);
}
console.log(results.join('\n'));
