/**
 * 13단계 검사: 초월 스탯(21~25) · 콜아웃 & 라이벌리 보드 (API 호출 없음)
 * 1. 엔진 환산: 1~20은 ×5 그대로, 21~25는 지수 가중 / OVR은 20점 스케일 유지
 * 2. 상한: 스페셜리스트 핵심 스탯만 25, 나머지는 20 (에디터·훈련·로스터 검증)
 * 3. 경기 체감: 펀치 파워·복싱 25/24 vs 19/19, 테이크다운 25 vs 19, 서브미션 25 vs 19 (같은 상대·같은 시드 400경기)
 * 4. 내장 로스터 스페셜리스트 3명 (임시 초월값)
 * 5. 콜아웃 & 라이벌리 보드: 요청 지목·옥타곤 콜아웃·뉴스 콜아웃·라이벌리 60+, 출전 가능 필터, 원클릭 배치
 * 실행: npm run check:stage13
 */
import { loadBuiltinRoster, validateRoster, ROSTER_SCHEMA_VERSION } from '../src/data/roster';
import { simulateFight } from '../src/engine/matchSimulator';
import { weeklyTraining } from '../src/engine/careerEngine';
import { createRng } from '../src/engine/rng';
import { engineStat, getStat, overallRating, SPECIALIST_INFO, STAT_MAX, statCap, transcendEdge, transcendentStats, withStat } from '../src/engine/stats';
import { draftOf, sanitizeDraft } from '../src/game/editor';
import type { Fighter, StatKey } from '../src/types/game';
import { createNewGame } from '../src/game/newGame';
import { createEvent, findEvent, setBout } from '../src/game/eventPlanner';
import { calloutBoard, placeCallout } from '../src/game/calloutBoard';
import { generateBoutRequests } from '../src/game/boutRequests';
import { newsCallout } from '../src/game/news';

let checks = 0;
const ok = (cond: unknown, msg: string) => {
  checks++;
  if (!cond) {
    console.error('✗', msg);
    process.exit(1);
  }
};
const clone = <T>(x: T): T => structuredClone(x);
const set = (f: Fighter, vals: Partial<Record<StatKey, number>>, tag?: Fighter['specialistTag']) => {
  const g = clone(f);
  if (tag) g.specialistTag = tag;
  for (const [k, v] of Object.entries(vals)) g.stats = withStat(g.stats, k as StatKey, v!, STAT_MAX);
  return g;
};

// ─── 1. 환산 · OVR ──────────────────────────────────────────
{
  ok([1, 10, 19, 20].every((v) => engineStat(v) === v * 5), '1~20 엔진 환산은 ×5 그대로 (기존 경기 결과 불변)');
  const curve = [20, 21, 22, 23, 24, 25].map(engineStat);
  ok(curve.every((v, i) => i === 0 || v > curve[i - 1]), '21~25 환산은 단조 증가');
  const steps = curve.slice(1).map((v, i) => v - curve[i]);
  ok(steps.every((d, i) => i === 0 || d > steps[i - 1]), `21~25 환산 증가 폭이 갈수록 커짐 (지수 가중: ${curve.map((v) => v.toFixed(0)).join(' → ')})`);
  ok(transcendEdge(19, 10) === 1 && transcendEdge(25, 19) > 1.25 && transcendEdge(25, 25) === 1, `초월 우위 배율 25 vs 19 = ${transcendEdge(25, 19).toFixed(2)}, 일반끼리 1`);

  const lw = loadBuiltinRoster('ufc').fighters;
  const sample = lw.filter((f) => !f.specialistTag).slice(0, 40);
  ok(sample.every((f) => overallRating(f.stats) <= 20), '일반 선수 OVR 1~20');
  const top = lw.find((f) => f.id === 'ufc-makhachev')!;
  const boosted = set(top, { submissionOffense: 25, takedownOffense: 25, chainWrestling: 25, topControl: 25 }, 'OLYMPIC_WRESTLING');
  ok(overallRating(boosted.stats) <= 20 && overallRating(boosted.stats) >= overallRating(top.stats), `OVR은 20 상한 유지 (${overallRating(top.stats)} → ${overallRating(boosted.stats)})`);
  const mid = lw.find((f) => f.rank === 10)!;
  const midT = set(mid, { boxing: 24, punchPower: 25 }, 'WORLD_BOXING');
  ok(overallRating(midT.stats) > overallRating(set(mid, { boxing: 20, punchPower: 20 }).stats), '20 초과분은 OVR 가산점으로 반영');
}

// ─── 2. 상한 ─────────────────────────────────────────────────
{
  ok(statCap(undefined, 'punchPower') === 20 && statCap('WORLD_BOXING', 'punchPower') === 25 && statCap('WORLD_BOXING', 'takedownOffense') === 20, '상한: 스페셜리스트 핵심 스탯만 25');
  ok(Object.values(SPECIALIST_INFO).every((x) => x.core.length >= 5), '종목별 핵심 스탯 정의');
  const base = loadBuiltinRoster('ufc').fighters.find((f) => f.rank === 5 && f.weightClass === 'LIGHTWEIGHT')!;
  const d = draftOf(base);
  d.stats = withStat(d.stats, 'punchPower', 25, STAT_MAX);
  d.stats = withStat(d.stats, 'takedownOffense', 25, STAT_MAX);
  const plain = sanitizeDraft(d);
  ok(getStat(plain.stats, 'punchPower') === 20, '에디터: 스페셜리스트가 아니면 25 → 20');
  const boxer = sanitizeDraft({ ...d, specialistTag: 'WORLD_BOXING' });
  ok(getStat(boxer.stats, 'punchPower') === 25 && getStat(boxer.stats, 'takedownOffense') === 20, '에디터: 복싱 세계챔프는 펀치 파워 25 유지, 핵심 외 스탯은 20');

  const solo = { ...clone(base), rivalries: {} };
  const roster = { schemaVersion: ROSTER_SCHEMA_VERSION, name: 't', fighters: [set(solo, { punchPower: 23 })] };
  ok(validateRoster(roster).some((e) => e.includes('punchPower')), '로스터 검증: 태그 없는 21+ 스탯 거부');
  const roster2 = { ...roster, fighters: [set(solo, { punchPower: 23 }, 'WORLD_BOXING')] };
  ok(validateRoster(roster2).length === 0, '로스터 검증: 스페셜리스트 핵심 스탯 23 허용');

  // 훈련 52주: 일반 선수는 20을 넘지 않고, 초월 스탯은 깎이지 않음
  let spec = set(base, { boxing: 24, punchPower: 25 }, 'WORLD_BOXING');
  let norm = clone(base);
  const rng = createRng(77);
  norm = set(norm, { punchPower: 20, boxing: 20 });
  for (let w = 0; w < 52; w++) {
    spec = weeklyTraining(spec, rng, 3).fighter;
    norm = weeklyTraining(norm, rng, 3).fighter;
  }
  ok(transcendentStats(norm.stats).length === 0, '훈련: 일반 선수는 20을 넘지 않음');
  ok(getStat(spec.stats, 'punchPower') >= 24 && getStat(spec.stats, 'boxing') >= 23, `훈련: 초월 스탯 유지 (펀치 파워 ${getStat(spec.stats, 'punchPower')}, 복싱 ${getStat(spec.stats, 'boxing')})`);
}

// ─── 3. 경기 체감 ─────────────────────────────────────────────
{
  const all = loadBuiltinRoster('ufc').fighters;
  const opp = all.find((f) => f.weightClass === 'LIGHTWEIGHT' && f.rank === 8)!;
  const me = all.find((f) => f.weightClass === 'LIGHTWEIGHT' && f.rank === 9)!;
  const N = 400;
  const run = (a: Fighter) => {
    let wins = 0;
    let ko = 0;
    let sub = 0;
    let kd = 0;
    let td = 0;
    let tdAtt = 0;
    let landed = 0;
    for (let i = 0; i < N; i++) {
      const r = simulateFight({ id: `t${i}`, rounds: 3, isTitleFight: false }, a, opp, { seed: 9000 + i });
      const line = r.stats.find((x) => x.fighterId === a.id)!;
      if (r.winnerId === a.id) {
        wins++;
        if (r.method === 'KO_TKO') ko++;
        if (r.method === 'SUBMISSION') sub++;
      }
      kd += line.knockdowns;
      td += line.takedownsLanded;
      tdAtt += line.takedownsAttempted;
      landed += line.significantStrikesLanded;
    }
    return { win: wins / N, ko: ko / N, sub: sub / N, kd: kd / N, tdRate: td / Math.max(1, tdAtt), landed: landed / N };
  };
  const pct = (x: number) => `${Math.round(x * 100)}%`;

  const b19 = run(set(me, { boxing: 19, punchPower: 19 }));
  const b25 = run(set(me, { boxing: 24, punchPower: 25 }, 'WORLD_BOXING'));
  ok(b25.kd >= b19.kd * 1.6, `넉다운: 펀치 파워 25·복싱 24 → 경기당 ${b25.kd.toFixed(2)} (19/19: ${b19.kd.toFixed(2)})`);
  ok(b25.ko >= b19.ko + 0.1 && b25.win > b19.win, `KO 승률 ${pct(b19.ko)} → ${pct(b25.ko)}, 승률 ${pct(b19.win)} → ${pct(b25.win)}`);

  const w19 = run(set(me, { takedownOffense: 19, chainWrestling: 19 }));
  const w25 = run(set(me, { takedownOffense: 25, chainWrestling: 24 }, 'OLYMPIC_WRESTLING'));
  ok(w25.tdRate >= w19.tdRate + 0.1, `테이크다운 성공률 ${pct(w19.tdRate)} → ${pct(w25.tdRate)} (25 vs 19)`);

  const s19 = run(set(me, { submissionOffense: 19 }));
  const s25 = run(set(me, { submissionOffense: 25 }, 'ADCC_GRAPPLING'));
  ok(s25.sub > s19.sub, `서브미션 승률 ${pct(s19.sub)} → ${pct(s25.sub)} (25 vs 19)`);

  console.log(
    `  체감: KD ${b19.kd.toFixed(2)}→${b25.kd.toFixed(2)} · KO ${pct(b19.ko)}→${pct(b25.ko)} · TD ${pct(w19.tdRate)}→${pct(w25.tdRate)} · SUB ${pct(s19.sub)}→${pct(s25.sub)} (상대 ${opp.nameKo}, ${N}경기)`,
  );
}

// ─── 4. 내장 로스터 스페셜리스트 ─────────────────────────────
{
  const all = loadBuiltinRoster('ufc').fighters;
  const specs = all.filter((f) => f.specialistTag);
  ok(specs.length >= 3 && specs.every((f) => transcendentStats(f.stats).length >= 2 && f.status === 'FREE_AGENT'), `내장 스페셜리스트 FA ${specs.length}명: ${specs.map((f) => `${f.nameKo}(${transcendentStats(f.stats).map((x) => x.v).join('/')})`).join(', ')}`);
  ok(all.filter((f) => !f.specialistTag).every((f) => transcendentStats(f.stats).length === 0), '스페셜리스트가 아닌 선수는 21+ 스탯 없음');
}

// ─── 5. 콜아웃 & 라이벌리 보드 ────────────────────────────────
{
  let g = createNewGame(21, loadBuiltinRoster('ufc'));
  const venue = g.venues.filter((v) => v.prestigeRequired <= g.promotion.prestige).at(-1)!;
  g = createEvent(g, { venueId: venue.id, week: g.currentWeek + 8, tier: 'NUMBERED_PPV' });
  const ev = g.upcomingEvents.at(-1)!;
  const board0 = calloutBoard(g, ev.id);
  ok(board0.length > 0 && board0.every((e) => e.sources.includes('RIVALRY') && e.rivalry >= 60), `라이벌리 60+ 매치업 ${board0.length}건 (예: ${board0.slice(0, 2).map((e) => `${g.fighters[e.callerId].nameKo}-${g.fighters[e.targetId].nameKo}`).join(', ')})`);
  ok(board0.every((e) => e.weightClass && (e.superfight || g.fighters[e.callerId].weightClass === g.fighters[e.targetId].weightClass)), '보드: 같은 체급 또는 챔프 대 챔프만');

  // 뉴스 콜아웃(SNS 도발)과 요청 지목
  const lw = g.rankings.LIGHTWEIGHT;
  const [c1, t1] = [g.fighters[lw[6]], g.fighters[lw[4]]];
  newsCallout(g, c1, t1, '너는 내 상대가 안 된다');
  let withReq = clone(g);
  for (let k = 0; k < 30 && !withReq.boutRequests.some((r) => r.status === 'PENDING' && r.requestType === 'CALLOUT' && r.targetOpponentId); k++) {
    withReq = clone(g);
    withReq.rngSeed = g.rngSeed + k * 131;
    generateBoutRequests(withReq);
  }
  const req = withReq.boutRequests.find((r) => r.status === 'PENDING' && r.requestType === 'CALLOUT' && r.targetOpponentId);
  const board = calloutBoard(withReq, ev.id);
  const news = board.find((e) => e.sources.includes('NEWS') && e.callerId === c1.id && e.targetId === t1.id);
  ok(news && news.quote.includes('상대가 안 된다') && news.order !== null, `뉴스 콜아웃 → 보드 (${c1.nameKo} → ${t1.nameKo}, ${(news?.order ?? 0) + 1}번 슬롯, Hype +${news?.hypeBonus})`);
  if (req) {
    const re = board.find((e) => e.requestId === req.id);
    const reachable = re !== undefined;
    ok(!reachable || (re.sources.includes('REQUEST') && re.hypeBonus >= 4), `경기 요청 지목 → 보드 (${withReq.fighters[req.fighterId].nameKo} → ${withReq.fighters[req.targetOpponentId!].nameKo}${reachable ? '' : ', 이 대회 출전 불가'})`);
  }

  // 원클릭 배치
  const placed = placeCallout(withReq, ev.id, news!.callerId, news!.targetId);
  const bout = findEvent(placed.state, ev.id)!.bouts.find((b) => b.order === placed.order)!;
  ok(bout && [bout.fighterAId, bout.fighterBId].sort().join() === [c1.id, t1.id].sort().join(), `[빈 슬롯에 즉시 배치] → ${placed.order + 1}번 슬롯 등록`);
  ok(!calloutBoard(placed.state, ev.id).some((e) => e.callerId === c1.id || e.targetId === c1.id), '배치한 선수는 보드에서 빠짐');
  if (req && board.some((e) => e.requestId === req.id)) {
    const r = board.find((e) => e.requestId === req.id)!;
    const acc = placeCallout(withReq, ev.id, r.callerId, r.targetId);
    ok(acc.state.boutRequests.find((x) => x.id === req.id)?.status === 'ACCEPTED' && findEvent(acc.state, ev.id)!.bouts.some((b) => b.requestBonus), '요청 매치업 배치 = 요청 수락 (Hype 보너스)');
  }
  // 다른 대회에 잡힌 선수는 제외
  const other = createEvent(withReq, { venueId: venue.id, week: withReq.currentWeek + 5, tier: 'FIGHT_NIGHT' });
  const oev = other.upcomingEvents.find((e) => e.week === withReq.currentWeek + 5)!;
  const booked = setBout(other, oev.id, 5, c1.id, g.fighters[g.rankings.LIGHTWEIGHT[12]].id);
  ok(!calloutBoard(booked, ev.id).some((e) => e.callerId === c1.id || e.targetId === c1.id), '다른 대회에 잡힌 선수는 보드에서 제외');
}

console.log(`✓ 13단계 검사 ${checks}개 통과`);
