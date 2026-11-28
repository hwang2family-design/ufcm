/**
 * 경제 밸런스 확인: 단순한 자동 플레이어(scripts/autoPlayer.ts)가 1년(52주) 운영
 * 넘버링 PPV(10경기) / 파이트 나이트(8경기) 혼합, 경기 요청 수락, 출전 간격 반영
 * 실행: npm run sim:season [시즌 수] [로스터 ID]
 */
import { createNewGame } from '../src/game/newGame';
import { loadBuiltinRoster } from '../src/data/roster';
import { usd } from '../src/game/core';
import { autoPlayWeek, newStats } from './autoPlayer';

const seasons = Number(process.argv[2] ?? 5);
const rosterId = (process.argv[3] ?? 'ufc-lw') as 'ufc-lw' | 'ufa-fictional';
const verbose = seasons === 1;

const results: string[] = [];
for (let season = 0; season < seasons; season++) {
  let s = createNewGame(1000 + season, loadBuiltinRoster(rosterId));
  const st = newStats();
  let lastPast = 0;
  while (s.currentWeek < 52 && !s.gameOver) {
    const before = s.promotion.funds;
    s = autoPlayWeek(s, st);
    if (verbose && s.pastEvents.length > lastPast) {
      lastPast = s.pastEvents.length;
      const ev = s.pastEvents[0];
      const venue = s.venues.find((v) => v.id === ev.venueId)!;
      console.log(
        `W${String(ev.week).padStart(2)} ${ev.name.padEnd(18)} ${ev.tier === 'FIGHT_NIGHT' ? 'FN ' : 'PPV'} ${venue.name.padEnd(12)} Hype ${String(ev.hype.total).padStart(3)} 순익 ${usd(ev.financials!.netProfit).padStart(12)} → 자금 ${usd(s.promotion.funds - (s.promotion.funds - before) + (s.promotion.funds - before)).padStart(12)} 평판 ${s.promotion.prestige}`,
      );
    }
  }
  results.push(
    `시즌 ${season + 1}: ${s.gameOver ?? '진행 중'} | 대회 ${st.events}회 (PPV ${st.ppv}, FN ${st.fightNight}, 취소 ${st.cancelledPlans}) | 요청 수락 ${st.requestsAccepted} | 자금 ${usd(s.promotion.funds)} | 평판 ${s.promotion.prestige} | OTT ${s.promotion.ottDealProgress}`,
  );
}
console.log(results.join('\n'));
