/**
 * 엔진 불변 조건 검사 (테스트 프레임워크 없이 실행)
 * 실행: npm run check:engine
 */
import { loadBuiltinRoster } from '../src/data/roster';
import { loadFictionalFixture } from './fixtures';
import { DEFAULT_VENUES } from '../src/data/venues';
import { grapplePts, impactPts, SIM_CONFIG, simulateEvent, simulateFight } from '../src/engine/matchSimulator';
import { calculateEventHype, concludeEvent, FINANCE_CONFIG, slotWeight, TIER_CARD } from '../src/engine/financeEngine';
import { slotForOrder } from '../src/game/eventPlanner';
import { createRng, deriveSeed } from '../src/engine/rng';
import type { Bout, Fighter, FightEvent, Promotion } from '../src/types/game';

let checks = 0;
const assert = (cond: unknown, msg: string) => {
  checks++;
  if (!cond) throw new Error(`검사 실패: ${msg}`);
};

const base: Record<string, Fighter> = Object.fromEntries(loadFictionalFixture().fighters.map((f) => [f.id, f]));
const ids = Object.keys(base);

// 1. 같은 시드 = 같은 결과
{
  const bout = { id: 'det', rounds: 5 as const, isTitleFight: true };
  const r1 = simulateFight(bout, base['lw-001'], base['lw-002'], { seed: 123, keepTurnLogs: true });
  const r2 = simulateFight(bout, base['lw-001'], base['lw-002'], { seed: 123, keepTurnLogs: true });
  assert(JSON.stringify(r1) === JSON.stringify(r2), '같은 시드는 같은 결과를 내야 합니다');
}

// 1-1. 채점 기준: 데미지 > 컨트롤 (데미지 없는 4분 컨트롤 + 테이크다운 1회 < 유효타 8개)
{
  const zero = { head: 0, body: 0, leg: 0, dmg: 0, kd: 0, deepSub: 0, td: 0, ctrl: 0 };
  const striker = { ...zero, head: 5, body: 2, leg: 1, dmg: 18 };
  const blanket = { ...zero, td: 1, ctrl: 240 };
  assert(impactPts(striker) + grapplePts(striker) > impactPts(blanket) + grapplePts(blanket) * 1.3, '무의미한 컨트롤은 유효 데미지를 이기지 못함 (컨트롤 후한 부심 기준으로도)');
  const gnp = { ...zero, td: 2, ctrl: 200, head: 6, dmg: 16 };
  assert(impactPts(gnp) + grapplePts(gnp) > impactPts(striker) + grapplePts(striker), '파운딩 데미지를 동반한 컨트롤은 점수가 됨');
}

// 1-2. 즉석 피니시 보너스: 적용 라운드 전까지는 경기 기록이 그대로 재현됨
{
  const bout = { id: 'bonus', rounds: 5 as const, isTitleFight: false };
  let checked = 0;
  for (let seed = 1; seed < 400 && checked < 30; seed++) {
    const r0 = simulateFight(bout, base['lw-003'], base['lw-004'], { seed, keepTurnLogs: true });
    if (r0.endRound < 3) continue;
    const r1 = simulateFight(bout, base['lw-003'], base['lw-004'], { seed, keepTurnLogs: true, finishBonusFromRound: 3 });
    const pre = (r: typeof r0) => JSON.stringify(r.turnLogs!.filter((l) => l.round < 3));
    assert(pre(r0) === pre(r1), '보너스 이전 라운드 기록 동일');
    assert(r1.finishBonusFromRound === 3, '보너스 라운드 기록');
    checked++;
  }
  assert(checked >= 10, '보너스 재현성 표본');
}

// 2. 단일 경기 결과 불변 조건
const rng = createRng(99);
for (let i = 0; i < 3000; i++) {
  const a = base[rng.pick(ids)];
  let b = base[rng.pick(ids)];
  while (b.id === a.id) b = base[rng.pick(ids)];
  const rounds = rng.chance(0.3) ? 5 : 3;
  const r = simulateFight({ id: `t${i}`, rounds, isTitleFight: false }, a, b, { seed: deriveSeed(1, i), keepTurnLogs: true });
  assert(r.winnerId === null || r.winnerId === a.id || r.winnerId === b.id, '승자는 두 선수 중 하나');
  assert((r.winnerId === null) === (r.method === 'DRAW'), '승자 없음 = 무승부');
  assert(r.endRound >= 1 && r.endRound <= rounds, '종료 라운드 범위');
  assert(r.endTimeSec >= 1 && r.endTimeSec <= 300, '종료 시간 범위');
  assert(r.qualityScore >= 1 && r.qualityScore <= 100, '퀄리티 범위');
  if (r.method === 'DECISION' || r.method === 'DRAW') {
    assert(r.scorecards.length === rounds * 3, '판정은 심판 3명 × 전 라운드 채점');
    assert(r.endRound === rounds && r.endTimeSec === 300, '판정은 마지막 라운드 종료');
  }
  for (const s of r.stats) assert(s.significantStrikesLanded <= s.significantStrikesAttempted, '적중 ≤ 시도');
  assert(r.turnLogs!.every((t) => t.turn >= 1 && t.elapsedSec >= 0 && t.elapsedSec <= 300), '국면 번호 ≥ 1, 경과 시간 0~300초');
  {
    // 국면 스냅샷: 라운드마다 시계가 300 → 0(또는 피니시 시점)으로 줄어듦
    const snaps = r.turnLogs!.filter((t) => t.snap);
    assert(snaps.length > 0 && r.turnLogs!.every((t) => t.phase), '모든 기록에 국면, 국면마다 스냅샷');
    for (let i = 1; i < snaps.length; i++) if (snaps[i].round === snaps[i - 1].round) assert(snaps[i].snap!.clock <= snaps[i - 1].snap!.clock, '시계는 줄어들기만 함');
    for (const t of r.turnLogs!.filter((x) => x.durationSec !== undefined)) {
      const [lo, hi] = SIM_CONFIG.phaseSec[t.phase!];
      assert(t.durationSec! >= 1 && t.durationSec! <= hi, `국면 길이 범위 (${t.phase} ${t.durationSec}s, ${lo}~${hi})`);
    }
    assert(snaps.every((t) => t.snap!.probA >= 0 && t.snap!.probA <= 1), '라이브 승률 0~1');
    if (r.method === 'DECISION' || r.method === 'DRAW') assert(snaps[snaps.length - 1].snap!.clock === 0, '판정 경기는 마지막 라운드 0:00까지');
  }
  assert(r.keyMoments.some((m) => m.type === 'FINISH'), 'FINISH 키 모먼트 포함');
}

// 2-1. Hype 슬롯 비중 합 = 1.0 (PPV 10경기, 파이트 나이트 8경기)
for (const tier of ['NUMBERED_PPV', 'FIGHT_NIGHT'] as const) {
  const sum = Array.from({ length: TIER_CARD[tier].size }, (_, o) => slotWeight(slotForOrder(o), tier)).reduce((a, b) => a + b, 0);
  assert(Math.abs(sum - 1) < 1e-9, `${tier} 슬롯 비중 합 1.0 (${sum})`);
}

// 3. 대회 반복 → 랭킹·전적·자금 불변 조건
let fighters = { ...base };
let promotion: Promotion = {
  name: 'UFA', shortName: 'UFA', funds: 5_000_000, prestige: 40, ottDealProgress: 0, sponsors: [], weeklyOverhead: 0, eventsHeld: 0,
};
const venue = DEFAULT_VENUES[1];
for (let e = 0; e < 40; e++) {
  const pool = Object.values(fighters).filter((f) => f.status === 'ACTIVE');
  const shuffled = [...pool].sort(() => rng.next() - 0.5).slice(0, 8);
  if (shuffled.length < 8) {
    // 부상자가 많으면 모두 회복시키고 진행
    fighters = Object.fromEntries(Object.values(fighters).map((f) => [f.id, f.status === 'INJURED' ? { ...f, status: 'ACTIVE' as const, injury: null } : f]));
    continue;
  }
  const champ = pool.find((f) => f.rank === 0);
  const bouts: Bout[] = [0, 1, 2, 3].map((o) => ({
    id: `e${e}b${o}`,
    order: o,
    slot: o === 0 ? 'MAIN_EVENT' : o === 1 ? 'CO_MAIN_EVENT' : 'MAIN_CARD',
    fighterAId: shuffled[o * 2].id,
    fighterBId: shuffled[o * 2 + 1].id,
    isTitleFight: o === 0 && !!champ && (shuffled[0].id === champ.id || shuffled[1].id === champ.id),
    rounds: o === 0 ? 5 : 3,
    isShortNotice: false,
    baseHype: 0,
    weightClass: 'LIGHTWEIGHT',
    status: 'SCHEDULED',
  }));
  let event: FightEvent = {
    id: `evt-${e}`, name: `UFA ${e}`, week: e * 4, venueId: venue.id, status: 'ANNOUNCED', tier: e % 2 ? 'FIGHT_NIGHT' : 'NUMBERED_PPV', bouts, ppvPrice: 60, ticketPrice: 140, incidents: [],
    hype: { matchups: 0, rivalry: 0, starPower: 0, mediaDay: 0, penalties: 0, total: 0 },
  };
  event = { ...event, hype: calculateEventHype(event, fighters) };
  event = { ...event, bouts: simulateEvent(event, fighters, deriveSeed(5, e)).bouts };
  const done = concludeEvent(event, fighters, venue, promotion, event.week, deriveSeed(6, e));

  const fin = done.event.financials!;
  assert(done.promotion.funds === promotion.funds + fin.netProfit, '자금 = 이전 자금 + 순이익');
  assert(fin.payouts.length === 8, '선수 8명 모두 정산');
  if (event.tier === 'FIGHT_NIGHT') assert(fin.revenue.ppv === 0 && (fin.revenue.broadcast ?? 0) >= FINANCE_CONFIG.broadcastMin && (fin.revenue.broadcast ?? 0) <= FINANCE_CONFIG.broadcastMax, '파이트 나이트: PPV 없음, 중계권료 $1.3M~$2.6M');
  else assert(!fin.revenue.broadcast, 'PPV 대회: 중계권료 없음');
  assert(done.promotion.prestige >= 0 && done.promotion.prestige <= 100, '평판 범위');

  fighters = done.fighters;
  promotion = done.promotion;
  const ranks = Object.values(fighters).filter((f) => f.rank !== null).map((f) => f.rank!);
  assert(ranks.filter((r) => r === 0).length === 1, '챔피언은 정확히 1명');
  assert(new Set(ranks).size === ranks.length, '랭킹 중복 없음');
  assert(ranks.every((r) => r >= 0 && r <= 15), '랭킹 0~15');
  for (const f of Object.values(fighters)) {
    const r = f.record;
    assert(r.koWins + r.submissionWins + r.decisionWins === r.wins, `${f.id} 승리 방식 합계`);
  }
}

console.log(`엔진 검사 통과 (${checks.toLocaleString('en-US')}개 항목) · 최종 자금 $${promotion.funds.toLocaleString('en-US')}, 평판 ${promotion.prestige}`);
