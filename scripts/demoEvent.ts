/**
 * 엔진 동작 확인용: 대회 하나를 편성 → 예측 → 시뮬레이션 → 정산 → 랭킹 갱신
 * 실행: npm run demo:event [시드]
 */
import { loadBuiltinRoster } from '../src/data/roster';
import { DEFAULT_VENUES } from '../src/data/venues';
import { simulateEvent, fmtTime } from '../src/engine/matchSimulator';
import { calculateEventHype, concludeEvent, projectEventFinancials } from '../src/engine/financeEngine';
import type { Bout, Fighter, FightEvent, Promotion } from '../src/types/game';

const seed = Number(process.argv[2] ?? 2026);
const fighters: Record<string, Fighter> = Object.fromEntries(loadBuiltinRoster('ufa-fictional').fighters.map((f) => [f.id, f]));
// 복싱 챔피언을 영입했다고 가정
fighters['fa-003'] = { ...fighters['fa-003'], status: 'ACTIVE' };

const bout = (id: string, order: number, a: string, b: string, title = false): Bout => ({
  id,
  order,
  fighterAId: a,
  fighterBId: b,
  isTitleFight: title,
  isShortNotice: false,
  baseHype: 0,
  weightClass: 'LIGHTWEIGHT',
  status: 'SCHEDULED',
  slot: order === 0 ? 'MAIN_EVENT' : order === 1 ? 'CO_MAIN_EVENT' : 'MAIN_CARD',
  rounds: order === 0 || title ? 5 : 3,
});

const promotion: Promotion = {
  name: 'Ultimate Fighting Alliance',
  shortName: 'UFA',
  funds: 10_000_000,
  prestige: 45,
  ottDealProgress: 0,
  sponsors: [{ id: 'sp-1', name: '아이언 에너지 드링크', perEventPayment: 250_000, minPrestige: 30, contractWeeksRemaining: 20 }],
  weeklyOverhead: 50_000,
  eventsHeld: 0,
};
const venue = DEFAULT_VENUES[1];

let event: FightEvent = {
  id: 'evt-001',
  name: 'UFA 1: 주누소프 vs 브룩스',
  week: 4,
  venueId: venue.id,
  status: 'ANNOUNCED',
  tier: 'NUMBERED_PPV', // 데모는 메인 카드 4경기만 (축약 카드)
  ppvPrice: 60,
  ticketPrice: 140,
  incidents: [],
  hype: { matchups: 0, rivalry: 0, starPower: 0, mediaDay: 0, penalties: 0, total: 0 },
  bouts: [
    bout('b1', 0, 'lw-001', 'lw-002', true),
    bout('b2', 1, 'fa-003', 'lw-014'), // 복서 데뷔전 vs 타격가 (보호 육성)
    bout('b3', 2, 'lw-005', 'lw-006'),
    bout('b4', 3, 'lw-004', 'lw-008'),
  ],
  mediaDay: { pressConference: [], socialPosts: [], hypeBonus: 15, headline: '', source: 'TEMPLATE' },
};
event = { ...event, hype: calculateEventHype(event, fighters) };

const usd = (n: number) => `$${Math.round(n).toLocaleString('en-US')}`;
const proj = projectEventFinancials(event, fighters, venue, promotion);
console.log(`■ ${event.name} @ ${venue.name}`);
console.log(
  `  Hype ${event.hype.total} (매치업 ${event.hype.matchups}, 라이벌 ${event.hype.rivalry}, 스타 ${event.hype.starPower}, 미디어 +${event.hype.mediaDay})`,
);
console.log(
  `  예상: 수익 ${usd(proj.totalRevenue)} / 지출 ${usd(proj.totalExpenses)} / 순익 ${usd(proj.expectedNetProfit)} | 손익분기 Hype ${proj.breakEvenHype}`,
);

const sim = simulateEvent(event, fighters, seed);
event = { ...event, bouts: sim.bouts };
console.log('\n■ 결과');
for (const b of event.bouts) {
  const r = b.result!;
  const w = r.winnerId ? fighters[r.winnerId].nameKo : '무승부';
  const tag = [r.isFightOfTheNight && 'FOTN', r.isPerformanceOfTheNight && 'POTN'].filter(Boolean).join(' ');
  console.log(
    `  [${b.slot}] ${fighters[b.fighterAId].nameKo} vs ${fighters[b.fighterBId].nameKo} → ${w} ${r.method} ${r.methodDetail ?? ''} R${r.endRound} ${fmtTime(r.endTimeSec)} | Q ${r.qualityScore} ${tag}`,
  );
}

const done = concludeEvent(event, fighters, venue, promotion, event.week, seed);
const fin = done.event.financials!;
console.log('\n■ 정산 영수증');
console.log(`  수익 ${usd(fin.totalRevenue)} = PPV ${usd(fin.revenue.ppv)} + 티켓 ${usd(fin.revenue.tickets)} + 스폰서 ${usd(fin.revenue.sponsorship)}`);
console.log(
  `  지출 ${usd(fin.totalExpenses)} = 파이트머니 ${usd(fin.expenses.fightPurses)} + 승리수당 ${usd(fin.expenses.winBonuses)} + PPV러닝 ${usd(fin.expenses.ppvRoyalties)} + 보너스 ${usd(fin.expenses.performanceBonuses)} + 대관 ${usd(fin.expenses.venueRental)} + 운영 ${usd(fin.expenses.production)}`,
);
fin.notes.forEach((n) => console.log(`  · ${n}`));
console.log(
  `  자금 ${usd(promotion.funds)} → ${usd(done.promotion.funds)} | 평판 ${promotion.prestige} → ${done.promotion.prestige} | OTT 진척 ${done.promotion.ottDealProgress}`,
);

console.log('\n■ 랭킹 변동');
const rk = (x: number | null) => (x === null ? '-' : x === 0 ? 'C' : String(x));
for (const c of done.rankingChanges) {
  console.log(`  ${done.fighters[c.fighterId].nameKo.padEnd(10)} ${rk(c.previousRank)} → ${rk(c.newRank)} (${c.reason})`);
}
for (const i of done.injuries) console.log(`  부상: ${done.fighters[i.fighterId].nameKo} - ${i.injury.description} ${i.injury.weeksOut}주`);
