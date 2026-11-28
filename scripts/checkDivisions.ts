/**
 * 3체급(페더급·라이트급·웰터급) 1단계 검사 (API 호출 없음)
 * 1. 세이브 v6(단일 체급) → v7 자동 마이그레이션
 * 2. 212명 통합 로스터: 체급별 인원, 중복 선수 없음, 지정 선수 체급 배치
 * 3. 체급별 챔피언·Top 15 · P4P Top 15
 * 4. 챔프 대 챔프 슈퍼파이트: 자격, Hype +20, PPV +25%, 실제 대회 정산 후 승자 두 벨트
 * 5. 더블 챔피언 32주 미방어 → 벨트 반납 압박 기사
 * 6. 체급 이동: 인접 체급만, 월장 보정, 랭킹 재배치
 * 7. 계체 실패 2회 → 월장 명령/권고/유지 선택지, 예약 이동
 * 8. 같은 체급 매칭: 매치메이커 자동 편성·추천, 다른 체급 대진 거부
 * 9. 1년 자동 운영 체급 불변식
 * 11. (15단계) 잠정 챔피언: 편성 조건 3종, 잠정 타이틀전 → IC, 통합 타이틀전(Hype +18·PPV +20%), 24주 미통합·공석 자동 승격, v7→v8 마이그레이션
 * 10. (2단계) PPV 더블 타이틀전, 혼합 자동 편성, 슈퍼파이트 추천·콜아웃 요청, RTU/TUF 개최 체급, DWCS 혼합
 * 실행: npm run check:divisions
 */
import { loadBuiltinRoster } from '../src/data/roster';
import { createNewGame } from '../src/game/newGame';
import { announceEvent, createEvent, findEvent, setBout } from '../src/game/eventPlanner';
import { finalizeFightNight, startFightNight } from '../src/game/fightNight';
import { advanceWeek } from '../src/game/weekly';
import { chooseInboxOption } from '../src/game/inbox';
import { migrateGameState } from '../src/game/migrate';
import { clone, signedFighters, SAVE_VERSION } from '../src/game/core';
import { autoFillCard, recommendMatches } from '../src/game/matchmaker';
import { acceptBoutRequest, generateBoutRequests, previewBoutRequest } from '../src/game/boutRequests';
import { activeSeason, coachCandidates, launchProgram } from '../src/game/programs';
import { calculateBoutHype, calculateRevenue } from '../src/engine/financeEngine';
import {
  applyPendingWeightClassMoves,
  applySuperfightResult,
  changeFighterWeightClass,
  championOf,
  computeP4P,
  fighterForBout,
  pairingClass,
  recordWeightMiss,
  relinquishPressure,
  superfightEligible,
  syncDivisions,
  WEIGHT_CLASS_CONFIG,
  WEIGHT_CLASSES,
  weightClassLabel,
} from '../src/game/weightClass';
import type { GameState, WeightClass } from '../src/types/game';
import { autoPlayWeek, newStats } from './autoPlayer';
import { applyInterimResults, INTERIM_CONFIG, interimTitleReason, maintainInterimChampions, setInterimTitle } from '../src/game/interim';
import type { Bout } from '../src/types/game';

let checks = 0;
const ok = (cond: unknown, msg: string) => {
  checks++;
  if (!cond) {
    console.error('✗', msg);
    process.exit(1);
  }
};
const contiguous = (s: GameState, wc: WeightClass) => {
  const ranks = signedFighters(s).filter((f) => f.weightClass === wc && f.rank !== null && f.rank > 0).map((f) => f.rank!).sort((a, b) => a - b);
  return ranks.every((r, i) => r === i + 1) && ranks.length === 15;
};
const bookedEvent = (s: GameState, weeksAhead = 12) => {
  const venue = s.venues.filter((v) => v.prestigeRequired <= s.promotion.prestige).at(-1)!;
  const t = createEvent(s, { venueId: venue.id, week: s.currentWeek + weeksAhead, tier: 'NUMBERED_PPV' });
  return { s: t, ev: t.upcomingEvents.find((e) => e.week === s.currentWeek + weeksAhead)! };
};

// ─── 0. 표시 헬퍼 ───────────────────────────────────────────
ok(weightClassLabel('FEATHERWEIGHT') === '페더급 (145 lb)', '체급 라벨: 페더급 (145 lb)');
ok(weightClassLabel('LIGHTWEIGHT') === '라이트급 (155 lb)' && weightClassLabel('WELTERWEIGHT') === '웰터급 (170 lb)', '체급 라벨: 라이트급·웰터급');
ok(SAVE_VERSION === 8, `세이브 버전 8 (${SAVE_VERSION})`);

// ─── 1. v6 → v7 마이그레이션 ─────────────────────────────────
{
  const g = createNewGame(5, loadBuiltinRoster('ufc-lw'));
  const { s: withEv, ev } = bookedEvent(g);
  const old = clone(withEv) as unknown as Record<string, unknown> & GameState;
  const missId = 'ufc-topuria';
  // 과거 대회 계체 실패 기록 1건 (weightCutMisses로 이어져야 함)
  old.pastEvents = [{ ...clone(ev), status: 'COMPLETED', incidents: [{ id: 'inc-x', type: 'MISSED_WEIGHT', boutId: 'b', fighterId: missId, description: '계체 1.5파운드 초과', resolution: 'CATCHWEIGHT', hypePenalty: 0 }] }];
  old.upcomingEvents = [];
  for (const k of ['champions', 'rankings', 'p4pRankings', 'titleReigns']) delete (old as Record<string, unknown>)[k];
  for (const f of Object.values(old.fighters)) {
    delete (f as Partial<typeof f>).titles;
    delete (f as Partial<typeof f>).weightCutMisses;
  }
  for (const e of old.pastEvents) for (const b of e.bouts) delete (b as Partial<typeof b>).weightClass;
  const m = migrateGameState(old, 6);
  ok(m.champions?.LIGHTWEIGHT === 'ufc-gaethje', `마이그레이션: 라이트급 챔피언 게이치 (${m.champions?.LIGHTWEIGHT})`);
  ok(m.champions.FEATHERWEIGHT === null && m.champions.WELTERWEIGHT === null, '마이그레이션: 운영하지 않는 체급은 공석');
  ok(m.rankings.LIGHTWEIGHT.length === 15 && m.rankings.FEATHERWEIGHT.length === 0, '마이그레이션: 라이트급 Top 15');
  ok(m.fighters['ufc-gaethje'].titles.join() === 'LIGHTWEIGHT', '마이그레이션: 챔피언 titles = [LIGHTWEIGHT]');
  ok(Object.values(m.fighters).every((f) => f.weightClass === 'LIGHTWEIGHT' && Array.isArray(f.titles)), '마이그레이션: 모든 선수 라이트급·titles 배열');
  ok(m.fighters[missId].weightCutMisses === 1, `마이그레이션: 과거 계체 실패 1회 반영 (${m.fighters[missId].weightCutMisses})`);
  ok(m.p4pRankings.length === 15, `마이그레이션: P4P 15명 (${m.p4pRankings.length})`);
  ok(m.titleReigns.LIGHTWEIGHT?.championId === 'ufc-gaethje', '마이그레이션: 라이트급 재위 기록');
  ok(m.pastEvents[0].bouts.every((b) => b.weightClass === 'LIGHTWEIGHT'), '마이그레이션: 지난 대회 경기 체급');
  // 단일 체급 게임: 계체 실패 2회여도 운영하지 않는 웰터급 월장 제안 없음
  const lw = clone(m);
  const before = lw.inbox.length;
  lw.fighters['ufc-tsarukyan'].weightCutMisses = 1;
  recordWeightMiss(lw, 'ufc-tsarukyan');
  ok(lw.fighters['ufc-tsarukyan'].weightCutMisses === 2 && lw.inbox.length === before, '단일 체급 게임: 없는 체급으로 월장 제안 안 함');
}

// ─── 2·3. 212명 로스터 · 체급별 랭킹 · P4P ───────────────────
const base = createNewGame(21, loadBuiltinRoster('ufc'));
{
  const all = Object.values(base.fighters);
  ok(all.length === 212, `통합 로스터 212명 (${all.length})`);
  const per = Object.fromEntries(WEIGHT_CLASSES.map((wc) => [wc, all.filter((f) => f.weightClass === wc)]));
  ok(per.FEATHERWEIGHT.length === 68 && per.LIGHTWEIGHT.length === 78 && per.WELTERWEIGHT.length === 66, '체급별 68 / 78 / 66명');
  ok((['FEATHERWEIGHT', 'LIGHTWEIGHT', 'WELTERWEIGHT'] as const).map((wc) => per[wc].filter((f) => f.status === 'FREE_AGENT').length).join('/') === '12/8/11', '체급별 FA 12 / 8 / 11명');
  ok(new Set(all.map((f) => f.name)).size === 212, '한 선수가 두 체급에 중복 등록되지 않음');
  const where = (name: string) => all.find((f) => f.name === name)?.weightClass;
  ok(where('Ilia Topuria') === 'LIGHTWEIGHT' && where('Max Holloway') === 'LIGHTWEIGHT', '토푸리아·할로웨이는 라이트급');
  ok(['Alexander Volkanovski', 'Diego Lopes', 'Movsar Evloev', 'Yair Rodriguez', 'Brian Ortega'].every((n) => where(n) === 'FEATHERWEIGHT'), '볼카노프스키·로페스·에블로예프·야이르·오르테가는 페더급');
  ok(['Belal Muhammad', 'Shavkat Rakhmonov', 'Leon Edwards', 'Jack Della Maddalena', 'Kamaru Usman', 'Ian Machado Garry', 'Sean Brady'].every((n) => where(n) === 'WELTERWEIGHT'), '벨랄·샤브캣·에드워즈·JDM·우스만·게리·브래디는 웰터급');
  ok(base.champions.FEATHERWEIGHT === 'ufc-volkanovski' && base.champions.LIGHTWEIGHT === 'ufc-gaethje' && base.champions.WELTERWEIGHT === 'ufc-makhachev', '체급별 챔피언: 볼카노프스키 / 게이치 / 마카체프');
  ok(WEIGHT_CLASSES.every((wc) => base.rankings[wc].length === 15 && contiguous(base, wc)), '체급별 독립 Top 15 (1~15위 연속)');
  ok(WEIGHT_CLASSES.every((wc) => base.rankings[wc].every((id) => base.fighters[id].weightClass === wc)), '랭킹에 다른 체급 선수 없음');
  ok(WEIGHT_CLASSES.every((wc) => base.titleReigns[wc]?.championId === base.champions[wc] && base.titleReigns[wc]!.defenses === 0), '체급별 타이틀 방어 기록');
  ok(base.p4pRankings.length === 15 && new Set(base.p4pRankings).size === 15, 'P4P Top 15 (중복 없음)');
  ok(['ufc-volkanovski', 'ufc-gaethje', 'ufc-makhachev'].every((id) => base.p4pRankings.slice(0, 8).includes(id)), `P4P 상위 8위 안에 세 챔피언 (${base.p4pRankings.slice(0, 8).map((id) => base.fighters[id].nameKo).join(', ')})`);
  ok(new Set(base.p4pRankings.map((id) => base.fighters[id].weightClass)).size === 3, 'P4P에 세 체급 선수 모두 포함');
  const next = advanceWeek(base);
  ok(next.p4pRankings.length === 15, '매주 P4P 갱신');
}

// ─── 4. 슈퍼파이트 ───────────────────────────────────────────
{
  const volk = base.fighters['ufc-volkanovski'];
  const gaethje = base.fighters['ufc-gaethje'];
  ok(superfightEligible(base, volk) && superfightEligible(base, gaethje), '인기도 88+ 챔피언은 슈퍼파이트 자격');
  const fwNo1 = base.fighters[base.rankings.FEATHERWEIGHT[0]];
  ok('error' in pairingClass(base, fwNo1, base.fighters[base.rankings.LIGHTWEIGHT[2]]), '다른 체급 일반 대진은 불가');
  ok('error' in pairingClass(base, volk, base.fighters['ufc-makhachev']), '인접하지 않은 체급(페더↔웰터) 챔피언 슈퍼파이트 불가');
  const p = pairingClass(base, volk, gaethje);
  ok(!('error' in p) && p.superfight && p.weightClass === 'LIGHTWEIGHT', '페더↔라이트 챔피언 슈퍼파이트는 라이트급에서');

  const hypeSf = calculateBoutHype(volk, gaethje, { isTitleFight: true, isSuperfight: true }).total;
  const hypeNo = calculateBoutHype(volk, gaethje, { isTitleFight: true }).total;
  ok(Math.abs(hypeSf - hypeNo - WEIGHT_CLASS_CONFIG.superfightHype) < 0.51 || hypeSf === 100, `슈퍼파이트 Hype +20 (${hypeNo} → ${hypeSf})`);
  const venue = base.venues.at(-1)!;
  const r0 = calculateRevenue(80, base.promotion, venue, 70, 300, 'NUMBERED_PPV', false);
  const r1 = calculateRevenue(80, base.promotion, venue, 70, 300, 'NUMBERED_PPV', true);
  ok(Math.abs(r1.ppvBuys / r0.ppvBuys - 1.25) < 0.01, `슈퍼파이트 PPV 구매 +25% (${r0.ppvBuys} → ${r1.ppvBuys})`);

  // 실제 대회: 메인 이벤트 슈퍼파이트 → 정산 → 승자 두 벨트
  const booked0 = bookedEvent(base);
  const ev = booked0.ev;
  let s = booked0.s;
  let threw = false;
  try {
    setBout(s, ev.id, 2, volk.id, gaethje.id);
  } catch {
    threw = true;
  }
  ok(threw, '슈퍼파이트는 메인·코메인(PPV)에만');
  s = setBout(s, ev.id, 0, volk.id, gaethje.id);
  const main = findEvent(s, ev.id)!.bouts[0];
  ok(main.isSuperfight && main.isTitleFight && main.weightClass === 'LIGHTWEIGHT', '메인 이벤트 슈퍼파이트 편성 (타이틀전·라이트급)');
  s = autoFillCard(s, ev.id, 'MATCHMAKER').state;
  const card = findEvent(s, ev.id)!;
  ok(card.bouts.length >= 9, `나머지 카드 자동 편성 (${card.bouts.length}경기)`);
  ok(card.bouts.filter((b) => !b.isSuperfight).every((b) => s.fighters[b.fighterAId].weightClass === s.fighters[b.fighterBId].weightClass && b.weightClass === s.fighters[b.fighterAId].weightClass), '자동 편성은 모두 같은 체급끼리');
  s = announceEvent(s, ev.id);
  s = { ...s, currentWeek: card.week };
  s = startFightNight(s, ev.id);
  s = finalizeFightNight(s, ev.id);
  const done = s.pastEvents[0].bouts.find((b) => b.isSuperfight)!;
  const winnerId = done.result!.winnerId;
  if (winnerId) {
    const w = s.fighters[winnerId];
    const l = s.fighters[winnerId === volk.id ? gaethje.id : volk.id];
    console.log(`  슈퍼파이트: ${w.nameKo} 승 (${done.result!.method} ${done.result!.endRound}R) · Hype ${done.baseHype} · PPV ${s.pastEvents[0].financials!.revenue.ppvBuys.toLocaleString('en-US')}건 · P4P 1위 ${s.fighters[s.p4pRankings[0]].nameKo}`);
    if (w.id === volk.id) {
      // 도전자(페더급 챔피언) 승: 라이트급 벨트만 넘어와 더블 챔피언
      ok(w.titles.includes('FEATHERWEIGHT') && w.titles.includes('LIGHTWEIGHT'), `슈퍼파이트 승자 ${w.nameKo} 두 벨트 보유`);
      ok(s.champions.FEATHERWEIGHT === w.id && s.champions.LIGHTWEIGHT === w.id, '두 체급 챔피언 = 승자');
      ok(l.titles.length === 0 && l.rank === 1, `패자 ${l.nameKo}는 자기 체급 1위로 (${l.rank})`);
      ok(s.news.some((n) => n.category === 'TITLE' && n.headline.includes('더블 챔피언')), '더블 챔피언 탄생 기사');
      ok(s.inbox.some((m) => m.title.includes('챔피언 탄생')), '새 챔피언 받은편지함 알림 (체급명 포함)');
    } else {
      // 방어자(라이트급 챔피언) 승: 라이트급 벨트만 방어, 패한 도전자는 페더급 벨트 유지
      ok(w.titles.join() === 'LIGHTWEIGHT' && s.champions.LIGHTWEIGHT === w.id, `방어 성공 ${w.nameKo}: 라이트급 벨트만`);
      ok(l.titles.join() === 'FEATHERWEIGHT' && s.champions.FEATHERWEIGHT === l.id && l.rank === 0, `패자 ${l.nameKo}: 페더급 벨트 유지`);
      ok(s.news.some((n) => n.category === 'TITLE' && n.headline.includes('벨트 방어')), '벨트 방어 기사');
    }
    ok(contiguous(s, 'FEATHERWEIGHT') && contiguous(s, 'LIGHTWEIGHT'), '슈퍼파이트 후 두 체급 랭킹 연속');

    // ─── 5. 32주 미방어 → 반납 압박 (더블 챔피언 상태에서) ───
    const dcState = w.id === volk.id ? s : clone(s);
    if (w.id !== volk.id) applySuperfightResult(dcState, volk.id, volk.id, gaethje.id, dcState.currentWeek, 'LIGHTWEIGHT');
    const dw = dcState.fighters[volk.id];
    const secondary = WEIGHT_CLASSES.find((wc) => wc !== dw.weightClass && dw.titles.includes(wc))!;
    const p0 = clone(dcState);
    p0.currentWeek += WEIGHT_CLASS_CONFIG.relinquishPressureWeeks - 1;
    const n0 = p0.news.length;
    relinquishPressure(p0);
    ok(p0.news.length === n0, '31주 미방어: 압박 기사 없음');
    p0.currentWeek += 1;
    relinquishPressure(p0);
    ok(p0.news.length > n0 && p0.news.some((n) => n.headline.includes('반납 압박')), '32주 미방어: 벨트 반납 압박 기사');
    const n1 = p0.news.length;
    relinquishPressure(p0);
    ok(p0.news.length === n1, '압박 기사는 8주 간격으로만');
    ok(p0.titleReigns[secondary]?.championId === dw.id, '반납 압박만으로 벨트가 사라지지는 않음');
  } else {
    console.log('  (슈퍼파이트 무승부: 벨트 유지)');
    ok(s.champions.FEATHERWEIGHT === volk.id && s.champions.LIGHTWEIGHT === gaethje.id, '무승부면 각자 벨트 유지');
  }

  // 승패를 고정해서 슈퍼파이트 결과 반영을 직접 확인 (볼카노프스키 승)
  const d = clone(base);
  applySuperfightResult(d, volk.id, volk.id, gaethje.id, d.currentWeek, 'LIGHTWEIGHT');
  // 버그 회귀 방지: 방어자(윗 체급 챔피언) 승리 시 경기 체급 벨트만 방어, 도전자는 자기 벨트 유지
  {
    const e = clone(base);
    applySuperfightResult(e, gaethje.id, volk.id, gaethje.id, e.currentWeek, 'LIGHTWEIGHT');
    ok(e.fighters[gaethje.id].titles.join() === 'LIGHTWEIGHT' && e.champions.LIGHTWEIGHT === gaethje.id, '게이치 승(방어): 라이트급 벨트만 보유, 페더급 벨트 탈취 없음');
    ok(e.champions.FEATHERWEIGHT === volk.id && e.fighters[volk.id].titles.join() === 'FEATHERWEIGHT' && e.fighters[volk.id].rank === 0, '패한 도전자 볼카노프스키: 페더급 벨트·챔피언 지위 유지');
    ok((e.titleReigns.LIGHTWEIGHT?.defenses ?? 0) === (base.titleReigns.LIGHTWEIGHT?.defenses ?? 0) + 1, '방어 성공: 라이트급 방어 +1');
    // 경기 체급이 아닌 벨트는 절대 넘어가지 않음 (더블 챔피언이 지더라도 경기 체급 벨트만)
    const f = clone(d);
    applySuperfightResult(f, gaethje.id, volk.id, gaethje.id, f.currentWeek, 'LIGHTWEIGHT');
    ok(f.fighters[volk.id].titles.join() === 'FEATHERWEIGHT' && f.champions.LIGHTWEIGHT === gaethje.id && !f.fighters[gaethje.id].titles.includes('FEATHERWEIGHT'), '더블 챔피언이 라이트급 경기에서 져도 페더급 벨트는 유지');
  }
  ok(d.champions.LIGHTWEIGHT === volk.id && d.fighters[volk.id].titles.join() === 'FEATHERWEIGHT,LIGHTWEIGHT', '볼카노프스키 승: 페더급 + 라이트급 벨트');
  ok(d.fighters[gaethje.id].rank === 1 && d.rankings.LIGHTWEIGHT[0] === gaethje.id && contiguous(d, 'LIGHTWEIGHT'), '게이치는 라이트급 1위, 랭킹 연속');
  // 더블 챔피언의 라이트급 벨트 방어전: 라이트급 랭커와 타이틀전
  const lwChallenger = d.fighters[d.rankings.LIGHTWEIGHT[1]];
  const dp = pairingClass(d, d.fighters[volk.id], lwChallenger);
  ok(!('error' in dp) && dp.title && dp.weightClass === 'LIGHTWEIGHT' && !dp.superfight, '더블 챔피언 vs 라이트급 랭커 = 라이트급 타이틀전');
  // 라이트급 경기에 나서는 페더급 선수: 체격 열세 보정
  const up = fighterForBout(d.fighters[volk.id], 'LIGHTWEIGHT');
  ok(up.stats.physical.strength === d.fighters[volk.id].stats.physical.strength - 1, '윗 체급 경기: 힘 -1');
}

// ─── 6. 체급 이동 ────────────────────────────────────────────
{
  const topuria = base.fighters['ufc-topuria'];
  const down = changeFighterWeightClass(base, topuria.id, 'FEATHERWEIGHT');
  ok(down.fighters[topuria.id].weightClass === 'FEATHERWEIGHT' && down.fighters[topuria.id].rank === 8, `LW 1위 → 페더급 8위로 재배치 (${down.fighters[topuria.id].rank})`);
  ok(contiguous(down, 'FEATHERWEIGHT') && contiguous(down, 'LIGHTWEIGHT'), '이동 후 두 체급 랭킹 연속');
  const pimblett = base.fighters['ufc-pimblett'];
  const upState = changeFighterWeightClass({ ...base, fighters: { ...base.fighters, [pimblett.id]: { ...pimblett, weightCutMisses: 2 } } }, pimblett.id, 'WELTERWEIGHT');
  const pm = upState.fighters[pimblett.id];
  ok(pm.weightClass === 'WELTERWEIGHT' && pm.rank === 10, `LW 5위 월장 → 웰터급 10위 (${pm.rank})`);
  ok(pm.weightCutMisses === 0, '월장: 계체 실패 기록 초기화');
  ok(pm.stats.physical.chin === Math.min(20, pimblett.stats.physical.chin + 1) && pm.stats.physical.cardio === Math.min(20, pimblett.stats.physical.cardio + 1), '월장: 맷집 +1 · 체력 +1');
  const unranked = base.fighters[signedFighters(base).find((f) => f.weightClass === 'LIGHTWEIGHT' && f.rank === null)!.id];
  ok(changeFighterWeightClass(base, unranked.id, 'WELTERWEIGHT').fighters[unranked.id].rank === null, '랭킹 밖 선수는 새 체급에서도 랭킹 밖');
  const champMove = changeFighterWeightClass(base, 'ufc-gaethje', 'WELTERWEIGHT');
  ok(champMove.champions.LIGHTWEIGHT !== 'ufc-gaethje' && champMove.champions.LIGHTWEIGHT !== null && champMove.fighters['ufc-gaethje'].titles.length === 0, '챔피언이 체급을 옮기면 벨트 반납, 1위 승계');
  let err = '';
  try {
    changeFighterWeightClass(base, 'ufc-volkanovski', 'WELTERWEIGHT');
  } catch (e) {
    err = (e as Error).message;
  }
  ok(err.includes('인접'), '인접하지 않은 체급으로는 이동 불가');
  const { s: booked, ev } = bookedEvent(base);
  const lw3 = base.rankings.LIGHTWEIGHT[3];
  const lw4 = base.rankings.LIGHTWEIGHT[4];
  const b2 = setBout(booked, ev.id, 2, lw3, lw4);
  err = '';
  try {
    changeFighterWeightClass(b2, lw3, 'WELTERWEIGHT');
  } catch (e) {
    err = (e as Error).message;
  }
  ok(err.includes('대회'), '대회에 잡힌 선수는 체급 이동 불가');

  // ─── 7. 계체 실패 2회 → 월장 선택지 ───
  const w = clone(base);
  const target = w.rankings.LIGHTWEIGHT[6];
  w.fighters[target].weightCutMisses = 1;
  recordWeightMiss(w, target);
  const msg = w.inbox.find((m) => m.choices?.some((c) => c.effects.some((e) => e.type === 'WEIGHT_CLASS_CHANGE' && e.fighterId === target)));
  ok(msg && msg.priority === 'URGENT' && msg.choices!.map((c) => c.id).join() === 'order,advise,keep', '계체 실패 2회: 강제 월장 / 권고 / 유지 선택지');
  recordWeightMiss(w, target);
  ok(w.inbox.filter((m) => m.choices?.some((c) => c.effects.some((e) => e.type === 'WEIGHT_CLASS_CHANGE' && e.fighterId === target))).length === 1, '같은 선수 월장 선택지는 한 번만');
  const ordered = chooseInboxOption(w, msg!.id, 'order');
  ok(ordered.fighters[target].weightClass === 'WELTERWEIGHT' && ordered.fighters[target].weightCutMisses === 0, '강제 월장 명령: 웰터급 이동 + 계체 기록 초기화');
  ok(ordered.fighters[target].morale <= w.fighters[target].morale - 5 + 0.01, '강제 월장 명령: 사기 -5');
  const kept = chooseInboxOption(w, msg!.id, 'keep');
  ok(kept.fighters[target].weightClass === 'LIGHTWEIGHT', '현 체급 유지 선택');
  const advised = chooseInboxOption(w, msg!.id, 'advise');
  ok(['LIGHTWEIGHT', 'WELTERWEIGHT'].includes(advised.fighters[target].weightClass), '월장 권고: 선수 판단에 따라 이동 또는 거절');
  // 대회에 잡힌 선수: 경기 후 자동 이동 예약
  const withEv = createEvent(w, { venueId: w.venues.filter((v) => v.prestigeRequired <= w.promotion.prestige).at(-1)!.id, week: w.currentWeek + 12, tier: 'NUMBERED_PPV' });
  const evId = withEv.upcomingEvents.at(-1)!.id;
  const bk = setBout(withEv, evId, 3, target, w.rankings.LIGHTWEIGHT[7]);
  const pend = chooseInboxOption(bk, msg!.id, 'order');
  ok(pend.fighters[target].weightClass === 'LIGHTWEIGHT' && pend.fighters[target].pendingWeightClass === 'WELTERWEIGHT', '대회에 잡힌 선수: 경기 후 월장 예약');
  const after = clone(pend);
  after.upcomingEvents = after.upcomingEvents.filter((e) => e.id !== evId);
  applyPendingWeightClassMoves(after);
  ok(after.fighters[target].weightClass === 'WELTERWEIGHT' && !after.fighters[target].pendingWeightClass, '경기를 마치면 예약된 월장 실행');
}

// ─── 8. 같은 체급 매칭 ───────────────────────────────────────
{
  const { s, ev } = bookedEvent(base);
  for (const order of [0, 2, 6]) {
    const recs = recommendMatches(s, ev.id, order);
    ok(recs.length > 0 && recs.every((r) => s.fighters[r.aId].weightClass === s.fighters[r.bId].weightClass), `매치 추천 ${order + 1}번 슬롯: 같은 체급끼리 (${recs.length}안)`);
  }
  let err = '';
  try {
    setBout(s, ev.id, 3, base.rankings.FEATHERWEIGHT[5], base.rankings.WELTERWEIGHT[5]);
  } catch (e) {
    err = (e as Error).message;
  }
  ok(err.includes('체급이 다릅니다'), '다른 체급 대진은 직접 편성도 거부');
  const filled = autoFillCard(s, ev.id, 'RANKING').state;
  ok(findEvent(filled, ev.id)!.bouts.every((b) => filled.fighters[b.fighterAId].weightClass === filled.fighters[b.fighterBId].weightClass), '랭킹순 자동 편성도 같은 체급끼리');
  // 동기화는 멱등
  const sy = clone(base);
  syncDivisions(sy);
  ok(JSON.stringify(sy.rankings) === JSON.stringify(base.rankings) && JSON.stringify(computeP4P(sy)) === JSON.stringify(base.p4pRankings), '체급 동기화·P4P 재계산은 멱등');
  ok(championOf(base, 'WELTERWEIGHT')?.id === 'ufc-makhachev', 'championOf');
}

// ─── 9. 1년 자동 운영: 체급 불변식 ───────────────────────────
{
  let g = createNewGame(33, loadBuiltinRoster('ufc'));
  const st = newStats();
  while (g.currentWeek < 52 && !g.gameOver) g = autoPlayWeek(g, st);
  ok(st.events >= 8, `1년 자동 운영 대회 ${st.events}회`);
  ok(WEIGHT_CLASSES.every((wc) => g.champions[wc] && contiguous(g, wc)), '1년 뒤에도 체급별 챔피언 + 1~15위 연속');
  ok(WEIGHT_CLASSES.every((wc) => g.rankings[wc].every((id, i) => g.fighters[id].rank === i + 1 && g.fighters[id].weightClass === wc)), 'rankings ⇔ 선수 rank 일치');
  const cross = g.pastEvents.flatMap((e) => e.bouts).filter((b) => b.status !== 'CANCELLED' && !b.isSuperfight && !b.dreamMatch && g.fighters[b.fighterAId].weightClass !== g.fighters[b.fighterBId].weightClass);
  ok(cross.length === 0 || cross.every((b) => b.weightClass), `다른 체급 일반 경기 없음 (체급 이동 선수 제외 ${cross.length}건)`);
  const perClass = WEIGHT_CLASSES.map((wc) => g.pastEvents.flatMap((e) => e.bouts).filter((b) => b.weightClass === wc && b.result).length);
  ok(perClass.every((n) => n >= 10), `세 체급 모두 경기 진행 (${perClass.join(' / ')})`);
  ok(g.p4pRankings.length === 15, '1년 뒤 P4P 15명');
  console.log(`  1년 운영: 대회 ${st.events}회 · 체급별 경기 ${perClass.join(' / ')} · 챔피언 ${WEIGHT_CLASSES.map((wc) => g.fighters[g.champions[wc]!].nameKo).join(' / ')} · P4P 1위 ${g.fighters[g.p4pRankings[0]].nameKo}`);
}

// ─── 10. 2단계: 대회 편성·요청·프로그램 연동 ────────────────
{
  const champ = (s: GameState, wc: WeightClass) => s.champions[wc]!;
  const top = (s: GameState, wc: WeightClass, n: number) => s.rankings[wc][n];
  const attempt = (fn: () => GameState) => {
    try {
      return { s: fn(), err: '' };
    } catch (e) {
      return { s: null, err: (e as Error).message };
    }
  };

  // PPV 더블 타이틀전: 메인 라이트급 + 코메인 웰터급
  {
    const { s, ev } = bookedEvent(base);
    let t = setBout(s, ev.id, 0, champ(s, 'LIGHTWEIGHT'), top(s, 'LIGHTWEIGHT', 0));
    t = setBout(t, ev.id, 1, champ(t, 'WELTERWEIGHT'), top(t, 'WELTERWEIGHT', 0));
    const bouts = findEvent(t, ev.id)!.bouts;
    ok(bouts.filter((b) => b.isTitleFight).length === 2 && new Set(bouts.map((b) => b.weightClass)).size === 2, 'PPV 메인+코메인 더블 타이틀전 (체급 2개)');
    const fn = createEvent(base, { venueId: base.venues[0].id, week: base.currentWeek + 10, tier: 'FIGHT_NIGHT' });
    const fnEv = fn.upcomingEvents.at(-1)!;
    const r = attempt(() => setBout(fn, fnEv.id, 1, champ(fn, 'FEATHERWEIGHT'), top(fn, 'FEATHERWEIGHT', 0)));
    ok(!r.s, `파이트 나이트 코메인에는 챔피언 불가 (${r.err})`);
    const r2 = attempt(() => setBout(t, ev.id, 2, champ(t, 'FEATHERWEIGHT'), top(t, 'FEATHERWEIGHT', 0)));
    ok(!r2.s, '타이틀전은 메인·코메인(PPV)에서만');
  }

  // 혼합 자동 편성: 세 체급 균형 + 같은 체급끼리
  {
    const { s, ev } = bookedEvent(base);
    for (const preset of ['MATCHMAKER', 'RANKING', 'STAR_POWER'] as const) {
      const out = autoFillCard(s, ev.id, preset).state;
      const bouts = findEvent(out, ev.id)!.bouts;
      const counts = WEIGHT_CLASSES.map((wc) => bouts.filter((b) => b.weightClass === wc).length);
      ok(bouts.length >= 10 && counts.every((n) => n >= 2) && Math.max(...counts) - Math.min(...counts) <= 3, `자동 편성(${preset}) 체급 혼합 FW/LW/WW = ${counts.join('/')}`);
      ok(bouts.every((b) => b.isSuperfight || out.fighters[b.fighterAId].weightClass === out.fighters[b.fighterBId].weightClass), `자동 편성(${preset}) 같은 체급 대진만 (슈퍼파이트 예외)`);
      const titles = bouts.filter((b) => b.isTitleFight);
      ok(titles.every((b) => b.order <= 1) && new Set(titles.map((b) => b.weightClass)).size === titles.length, `자동 편성(${preset}) 타이틀전 ${titles.length}개: 메인·코메인, 체급 중복 없음`);
    }
  }

  // 매치 추천: 메인 슬롯은 같은 체급 + 인접 체급 챔피언 슈퍼파이트만
  {
    const { s, ev } = bookedEvent(base);
    for (const order of [0, 1]) {
      const recs = recommendMatches(s, ev.id, order);
      const ok2 = recs.every((r) => {
        const [a, b] = [s.fighters[r.aId], s.fighters[r.bId]];
        if (a.weightClass === b.weightClass) return true;
        const p = pairingClass(s, a, b);
        return !('error' in p) && p.superfight;
      });
      ok(recs.length > 0 && ok2, `매치 추천 ${order + 1}번 슬롯: 같은 체급 또는 챔프 대 챔프 (${recs.length}안)`);
    }
  }

  // 슈퍼파이트 콜아웃 요청 → 미리보기 → 수락
  {
    let found: { s: GameState; id: string } | null = null;
    for (let k = 0; k < 40 && !found; k++) {
      const { s } = bookedEvent(base, 8);
      s.rngSeed = base.rngSeed + k * 7919;
      const lw = s.titleReigns.LIGHTWEIGHT!;
      lw.defenses = Math.max(lw.defenses, 2);
      generateBoutRequests(s);
      const r = s.boutRequests.find((x) => x.requestType === 'SUPERFIGHT');
      if (r) found = { s, id: r.id };
    }
    ok(found, '2차 방어 챔피언의 인접 체급 슈퍼파이트 콜아웃 요청 생성');
    if (found) {
      const req = found.s.boutRequests.find((x) => x.id === found!.id)!;
      const caller = found.s.fighters[req.fighterId];
      const target = found.s.fighters[req.targetOpponentId!];
      ok(caller.rank === 0 && target.rank === 0 && caller.weightClass !== target.weightClass && req.preferredSlot === 'TITLE_SLOT', `콜아웃: ${caller.nameKo} → ${target.nameKo} (메인 이벤트 희망)`);
      const pv = previewBoutRequest(found.s, req);
      ok(!pv.error && pv.order !== null && pv.order <= 1, `슈퍼파이트 요청 미리보기: ${pv.order! + 1}번 슬롯`);
      const acc = acceptBoutRequest(found.s, req.id);
      const bout = findEvent(acc, req.targetEventId)!.bouts.find((b) => b.order === pv.order)!;
      ok(bout.isSuperfight && bout.isTitleFight && bout.rounds === 5, '요청 수락 → 5라운드 챔프 대 챔프 슈퍼파이트 편성');
    }
  }

  // RTU / TUF 개최 체급 선택, DWCS 혼합
  {
    for (const wc of ['FEATHERWEIGHT', 'WELTERWEIGHT'] as const) {
      const g = clone(base);
      g.promotion.funds += 8_000_000;
      const rtu = launchProgram(g, 'RTU', [], { weightClass: wc });
      const season = activeSeason(rtu, 'RTU')!;
      ok(season.weightClass === wc && season.participantIds.every((id) => rtu.fighters[id].weightClass === wc), `RTU 개최 체급 ${weightClassLabel(wc)}: 참가자 8명 모두 같은 체급`);
      const coaches = coachCandidates(g, undefined, wc);
      ok(coaches.length > 0 && coaches.every((c) => c.a.weightClass === wc && c.b.weightClass === wc), `TUF ${weightClassLabel(wc)} 코치 후보 ${coaches.length}쌍`);
      const tuf = launchProgram(g, 'TUF', [], { weightClass: wc });
      const ts = activeSeason(tuf, 'TUF')!;
      ok(ts.weightClass === wc && [...ts.participantIds, ...ts.coachIds!].every((id) => tuf.fighters[id].weightClass === wc), `TUF 개최 체급 ${weightClassLabel(wc)}: 코치·참가자 모두 같은 체급`);
    }
    const g = clone(base);
    g.promotion.funds += 5_000_000;
    let d = launchProgram(g, 'DWCS', []);
    const dst = newStats();
    for (let i = 0; i < 7; i++) d = autoPlayWeek(d, dst);
    const dw = d.programs!.find((x) => x.kind === 'DWCS')!;
    const classesSeen = new Set(dw.bouts.map((b) => d.fighters[b.fighterAId].weightClass));
    ok(classesSeen.size === 3 && dw.bouts.every((b) => d.fighters[b.fighterAId].weightClass === d.fighters[b.fighterBId].weightClass), `DWCS 세 체급 혼합 (${dw.bouts.length}경기), 같은 체급끼리`);
    const signed = dw.offers.filter((o) => o.status === 'SIGNED').map((o) => d.fighters[o.fighterId]);
    ok(signed.every((f) => f.status !== 'FREE_AGENT' && WEIGHT_CLASSES.includes(f.weightClass)), `DWCS 계약 선수는 자기 체급 로스터로 (${signed.length}명)`);
  }
}

// ─── 11. 잠정 챔피언 & 타이틀 통합전 ────────────────────────
{
  const wc = 'LIGHTWEIGHT' as const;
  const champId = base.champions[wc]!;
  const top = (s: GameState, n: number) => s.rankings[wc][n - 1];
  const injure = (s: GameState, id: string, weeks: number) => {
    s.fighters[id] = { ...s.fighters[id], status: 'INJURED', injury: { description: '무릎 인대 파열', weeksOut: weeks, sinceWeek: s.currentWeek } };
  };
  const heal = (s: GameState, id: string) => {
    s.fighters[id] = { ...s.fighters[id], status: 'ACTIVE', injury: null };
  };
  const fakeResult = (b: Bout, winnerId: string): Bout => ({ ...b, status: 'COMPLETED', result: { winnerId, loserId: winnerId === b.fighterAId ? b.fighterBId : b.fighterAId } as Bout['result'] });
  ok(WEIGHT_CLASSES.every((w) => base.interimChampions[w] === null && base.interimSinceWeek[w] === null), '새 게임: 전 체급 잠정 챔피언 없음');
  ok(interimTitleReason(base, wc) === null, '챔피언이 활동 중이면 잠정 타이틀전 불가');
  {
    const { s, ev } = bookedEvent(base);
    let threw = false;
    try {
      setBout(s, ev.id, 0, top(s, 1), top(s, 2), { interim: true });
    } catch {
      threw = true;
    }
    ok(threw, '조건 미충족 체급은 잠정 타이틀전 편성 거부');
  }
  // 조건 ①: 12주 이상 장기 부상
  const inj = clone(base);
  injure(inj, champId, INTERIM_CONFIG.injuryWeeks - 1);
  ok(interimTitleReason(inj, wc) === null, '부상 11주: 잠정 타이틀전 불가');
  injure(inj, champId, 30);
  ok(interimTitleReason(inj, wc)?.includes('부상'), `부상 30주: 잠정 타이틀전 허용 (${interimTitleReason(inj, wc)})`);
  // 조건 ③: 28주 미방어
  {
    const idle = clone(base);
    idle.titleReigns[wc]!.lastTitleFightWeek = idle.currentWeek - INTERIM_CONFIG.idleWeeks;
    ok(interimTitleReason(idle, wc)?.includes('방어전 없음'), '28주 미방어: 잠정 타이틀전 허용');
  }
  // 조건 ②: 다른 체급 더블챔프 슈퍼파이트 확정
  {
    const { s, ev } = bookedEvent(base);
    const sf = setBout(s, ev.id, 0, base.champions.FEATHERWEIGHT!, champId);
    ok(findEvent(sf, ev.id)!.bouts[0].isSuperfight, '(준비) 페더↔라이트 슈퍼파이트 확정');
    ok(interimTitleReason(sf, 'FEATHERWEIGHT')?.includes('슈퍼파이트'), `페더급 챔피언이 라이트급 슈퍼파이트 출전 → 페더급 잠정 타이틀전 허용`);
    ok(interimTitleReason(sf, wc) === null, '경기가 열리는 라이트급은 잠정 타이틀 대상 아님');
  }
  // 편성: Top 1~4위만, 체크박스 토글
  const { s: e0, ev } = bookedEvent(inj);
  let t = setBout(e0, ev.id, 0, top(e0, 1), top(e0, 2), { interim: true });
  let main = findEvent(t, ev.id)!.bouts[0];
  ok(main.isInterimTitle && main.isTitleFight && main.rounds === 5 && !main.isUnification, '1위 vs 2위 잠정 타이틀전 편성 (5라운드)');
  t = setInterimTitle(t, ev.id, 0, false);
  main = findEvent(t, ev.id)!.bouts[0];
  ok(!main.isInterimTitle && !main.isTitleFight, '[잠정 타이틀전으로 지정] 해제');
  t = setInterimTitle(t, ev.id, 0, true);
  ok(findEvent(t, ev.id)!.bouts[0].isInterimTitle, '[잠정 타이틀전으로 지정] 다시 켜기');
  {
    let threw = false;
    try {
      setBout(e0, ev.id, 0, top(e0, 1), top(e0, 5), { interim: true });
    } catch {
      threw = true;
    }
    ok(threw, '5위는 잠정 타이틀전 불가 (Top 1~4)');
  }
  // 매치메이커 자동 추천: 세 체급 챔피언 모두 장기 부상이면 타이틀 슬롯 추천은 잠정 타이틀전
  {
    const all = clone(base);
    for (const w of WEIGHT_CLASSES) injure(all, all.champions[w]!, 30);
    const b2 = bookedEvent(all);
    const recs = recommendMatches(b2.s, b2.ev.id, 0);
    const r = recs.find((x) => x.interim);
    ok(r && b2.s.fighters[r.aId].rank! <= 4 && b2.s.fighters[r.bId].rank! <= 4 && r.reason.includes('잠정 타이틀전'), `매치메이커 잠정 타이틀전 추천 (${r?.reason.slice(0, 40)})`);
    const filled = autoFillCard(b2.s, b2.ev.id, 'MATCHMAKER').state;
    ok(findEvent(filled, b2.ev.id)!.bouts.some((x) => x.isInterimTitle), '수석 매치메이커 자동 편성에 잠정 타이틀전 포함');
  }
  // 실제 대회: 잠정 타이틀전 → IC 등록
  t = autoFillCard(t, ev.id, 'RANKING').state;
  t = announceEvent(t, ev.id);
  t = { ...t, currentWeek: findEvent(t, ev.id)!.week };
  t = finalizeFightNight(startFightNight(t, ev.id), ev.id);
  const ib = t.pastEvents[0].bouts.find((x) => x.isInterimTitle)!;
  let ic: GameState;
  if (ib.result?.winnerId) {
    const icId = ib.result.winnerId;
    ok(t.interimChampions[wc] === icId && t.fighters[icId].rank === 1 && t.champions[wc] === champId, `잠정 타이틀전 승자 ${t.fighters[icId].nameKo} = 잠정 챔피언(IC), 랭킹 1위 자리`);
    ok(contiguous(t, wc), '잠정 챔피언 등록 후 랭킹 연속');
    ok(t.news.some((n) => n.headline.includes('잠정 챔피언 등극')), '잠정 챔피언 등극 기사');
    ok(interimTitleReason(t, wc) === null, '잠정 챔피언이 있으면 또 잠정 타이틀전 불가');
    ic = t;
  } else {
    console.log('  (잠정 타이틀전 무승부: 결과 고정으로 이어서 확인)');
    ic = clone(t);
    applyInterimResults(ic, [fakeResult(ib, ib.fighterAId)], 'test');
  }
  const icId = ic.interimChampions[wc]!;
  // 통합 타이틀전: 정규 챔피언 복귀 후 C vs IC
  const back = clone(ic);
  heal(back, champId);
  const u = bookedEvent(back, 20);
  const ut = setBout(u.s, u.ev.id, 0, champId, icId);
  const ub = findEvent(ut, u.ev.id)!.bouts[0];
  ok(ub.isUnification && ub.isTitleFight && !ub.isInterimTitle && ub.rounds === 5, 'C vs IC = 통합 타이틀전 자동 지정');
  const hu = calculateBoutHype(ut.fighters[champId], ut.fighters[icId], { isTitleFight: true, isUnification: true }).total;
  const hn = calculateBoutHype(ut.fighters[champId], ut.fighters[icId], { isTitleFight: true }).total;
  ok(hu === 100 || Math.abs(hu - hn - 18) < 0.51, `통합 타이틀전 Hype +18 (${Math.round(hn)} → ${Math.round(hu)})`);
  const uv = back.venues[0];
  const rp0 = calculateRevenue(80, back.promotion, uv, 70, 300, 'NUMBERED_PPV', false, false);
  const rp1 = calculateRevenue(80, back.promotion, uv, 70, 300, 'NUMBERED_PPV', false, true);
  ok(Math.abs(rp1.ppvBuys / rp0.ppvBuys - 1.2) < 0.01, `통합 타이틀전 PPV 구매 +20% (${rp0.ppvBuys} → ${rp1.ppvBuys})`);
  for (const winner of [champId, icId]) {
    const r = clone(ut);
    applyInterimResults(r, [fakeResult(ub, winner)], 'test');
    ok(r.interimChampions[wc] === null && r.interimSinceWeek[wc] === null, `통합전 ${winner === champId ? '정규 챔피언' : '잠정 챔피언'} 승: 잠정 벨트 해제`);
  }
  ok(ut.fighters[champId].status === 'ACTIVE', '(준비) 정규 챔피언 복귀');
  // 24주 미통합 → IC 자동 승격 (통합전이 잡혀 있으면 승격 안 함)
  {
    const wait = clone(back);
    wait.currentWeek = (wait.interimSinceWeek[wc] ?? wait.currentWeek) + INTERIM_CONFIG.autoPromoteWeeks - 1;
    maintainInterimChampions(wait);
    ok(wait.interimChampions[wc] === icId, '23주: 아직 잠정 챔피언');
    const booked = clone(ut);
    booked.currentWeek = (booked.interimSinceWeek[wc] ?? booked.currentWeek) + INTERIM_CONFIG.autoPromoteWeeks + 2;
    maintainInterimChampions(booked);
    ok(booked.interimChampions[wc] === icId, '통합전이 잡혀 있으면 24주가 지나도 승격 보류');
    wait.currentWeek += 1;
    maintainInterimChampions(wait);
    ok(wait.champions[wc] === icId && wait.fighters[icId].rank === 0 && wait.interimChampions[wc] === null, '24주 미통합: IC → 정규 챔피언 자동 승격');
    ok(wait.fighters[champId].rank === 1 && !wait.fighters[champId].titles.includes(wc) && contiguous(wait, wc), '기존 챔피언은 벨트를 잃고 1위로');
    ok(wait.news.some((n) => n.headline.includes('정규 챔피언으로 승격')), '자동 승격 기사');
  }
  // 정규 챔피언 벨트 반납(공석) → IC 승격
  {
    const vac = clone(ic);
    vac.fighters[champId] = { ...vac.fighters[champId], status: 'FREE_AGENT' };
    syncDivisions(vac);
    maintainInterimChampions(vac);
    ok(vac.champions[wc] === icId && vac.interimChampions[wc] === null && vac.news.some((n) => n.headline.includes('정규 챔피언으로 승격')), '정규 챔피언 공석: IC 승격 + 기사');
  }
  // 장기 부상 중이면 24주가 지나도 자동 승격 없음
  {
    const still = clone(ic);
    injure(still, champId, 60);
    still.currentWeek += INTERIM_CONFIG.autoPromoteWeeks + 5;
    maintainInterimChampions(still);
    ok(still.interimChampions[wc] === icId, '정규 챔피언 부상 중: 24주가 지나도 IC 유지');
  }
  // 세이브 마이그레이션 v7 → v8
  {
    const old = clone(base) as Partial<GameState> & GameState;
    delete (old as Partial<GameState>).interimChampions;
    delete (old as Partial<GameState>).interimSinceWeek;
    const m = migrateGameState({ ...old, saveVersion: 7 }, 7);
    ok(m.saveVersion === 8 && WEIGHT_CLASSES.every((w) => m.interimChampions[w] === null && m.interimSinceWeek[w] === null), 'v7 세이브 → v8: interimChampions 기본값 { FW: null, LW: null, WW: null }');
    const keep = migrateGameState({ ...clone(ic), saveVersion: 7 }, 7);
    ok(keep.interimChampions[wc] === icId, '마이그레이션: 기존 잠정 챔피언 유지');
  }
}

console.log(`✓ 3체급 검사 ${checks}개 통과`);
