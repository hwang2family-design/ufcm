/**
 * 11단계 시스템 검사 (템플릿 모드)
 * 1. 카드 위계  2. 인게임 에디터·신규 파이터 생성  3. 등용문 DWCS·RTU·TUF
 * 4. 은퇴·로스터 관리  5. 관전 모드·보너스 수여식  6. 경제·PI 시설·샌드박스
 */
import { loadBuiltinRoster } from '../src/data/roster';
import { loadFictionalFixture } from './fixtures';
import { createNewGame } from '../src/game/newGame';
import { announceEvent, createEvent, findEvent, setBout } from '../src/game/eventPlanner';
import { finalizeFightNight, startFightNight } from '../src/game/fightNight';
import { rankedList, signedFighters } from '../src/game/core';
import { autoFillCard } from '../src/game/matchmaker';
import { autoPlayWeek, newStats, nextWeek, resolveAll } from './autoPlayer';
import { eligibleForSlot, prelimBlockReason } from '../src/game/cardHierarchy';
import { applyFighterEdit, createCustomFighter, draftOf, presetDraft, type CreatorPreset } from '../src/game/editor';
import { activeSeason, coachCandidates, launchProgram, PROGRAM_CONFIG, signProgramOffer } from '../src/game/programs';
import { applyRetirementDecision, declareRetirement, persuadeOdds, rosterReport } from '../src/game/retirement';
import { awardNightBonuses, viewModeOf } from '../src/game/fightNight';
import { facilityEffects, upgradeFacility } from '../src/game/facilities';
import { forceDreamMatch, sandboxResetAll, setGameMode } from '../src/game/sandbox';
import { projectEventFinancials } from '../src/engine/financeEngine';
import { retirementRisk } from '../src/engine/careerEngine';

let checks = 0;
const ok = (cond: unknown, msg: string) => {
  checks++;
  if (!cond) {
    console.error('✗', msg);
    process.exit(1);
  }
};

// ─────────────────────────────────────────────────────────────
// 11단계: 카드 위계 · 에디터 · 등용문 · 은퇴 · 인터미션/보너스 · 경제·시설·샌드박스
// ─────────────────────────────────────────────────────────────
{
  // [1] 카드 위계: 자동 편성 프릴림에 랭킹 1~12위·챔피언·고액 연봉 없음, 메인 이벤트는 위계 충족
  let h = createNewGame(7, loadBuiltinRoster('ufc-lw'));
  h = createEvent(h, { venueId: h.venues[0].id, week: 14, tier: 'NUMBERED_PPV' });
  const hev = h.upcomingEvents[0];
  h = autoFillCard(h, hev.id, 'MATCHMAKER').state;
  const hb = findEvent(h, hev.id)!.bouts;
  const prelimFs = hb.filter((b) => b.slot === 'PRELIM').flatMap((b) => [h.fighters[b.fighterAId], h.fighters[b.fighterBId]]);
  ok(prelimFs.length > 0 && prelimFs.every((f) => !prelimBlockReason(f)), `자동 편성 프릴림에 랭커 1~12위·고액 연봉 없음 (${prelimFs.filter((f) => prelimBlockReason(f)).map((f) => `${f.nameKo}#${f.rank}`).join(', ') || '통과'})`);
  const main = hb.find((b) => b.order === 0)!;
  ok([h.fighters[main.fighterAId], h.fighters[main.fighterBId]].some((f) => eligibleForSlot(f, 'MAIN_EVENT', 'NUMBERED_PPV', 0)), 'PPV 메인 이벤트는 챔피언·1~3위·슈퍼스타 포함');
  const coMain = hb.find((b) => b.order === 1)!;
  ok([h.fighters[coMain.fighterAId], h.fighters[coMain.fighterBId]].some((f) => f.rank !== null && f.rank <= 6) || coMain.isTitleFight, '코메인은 랭킹 1~6위 컨텐더 포함');
  // 수동으로 랭킹 1~8위를 프릴림에 넣으면 사기 -12 + 긴급 불만
  let pm = createNewGame(8, loadBuiltinRoster('ufc-lw'));
  pm = createEvent(pm, { venueId: pm.venues[0].id, week: 14, tier: 'NUMBERED_PPV' });
  const pev = pm.upcomingEvents[0];
  const r3 = rankedList(pm).find((f) => f.rank === 3)!;
  const opp = rankedList(pm).find((f) => f.rank === 14) ?? rankedList(pm).filter((f) => f.rank === null)[0];
  const before = r3.morale;
  pm = setBout(pm, pev.id, 9, r3.id, opp.id, { manual: true });
  ok(Math.round(before - pm.fighters[r3.id].morale) === 12, `랭킹 3위 프릴림 배치 → 사기 -12 (${before} → ${pm.fighters[r3.id].morale})`);
  ok(pm.inbox.some((m) => m.category === 'ROSTER_UNREST' && m.priority === 'URGENT' && m.relatedFighterIds.includes(r3.id)), '랭커 프릴림 배치 → 즉시 불만 메일');

  // [2] 에디터 · 생성기
  let ed = createNewGame(9, loadBuiltinRoster('ufc-lw'));
  const target = rankedList(ed)[2];
  const d = draftOf(target);
  d.nameKo = '테스트 수정';
  d.stats.striking.punchPower = 20;
  d.hiddenStats.ambition = 1;
  d.fightMoney = 77_000;
  ed = applyFighterEdit(ed, target.id, d);
  const edited = ed.fighters[target.id];
  ok(edited.nameKo === '테스트 수정' && edited.stats.striking.punchPower === 20 && edited.hiddenStats.ambition === 1 && edited.contract.fightMoney === 77_000 && edited.edited, '인게임 에디터: 이름·능력치·히든·계약 수정');
  const presets: CreatorPreset[] = ['STRIKER', 'DAGESTAN', 'JIUJITSU', 'PROSPECT'];
  for (const [i, pr] of presets.entries()) {
    const r = createCustomFighter(ed, { ...presetDraft(pr), nameKo: `신규 ${pr}`, name: `New ${pr}` }, i % 2 ? 'FA' : 'ROSTER');
    ed = r.state;
    const nf = ed.fighters[r.id];
    ok(nf && (i % 2 ? ed.freeAgentIds.includes(r.id) && nf.status === 'FREE_AGENT' : nf.status === 'ACTIVE'), `신규 파이터 생성 프리셋 ${pr} → ${i % 2 ? 'FA' : '로스터'}`);
  }
  const dag = presetDraft('DAGESTAN');
  ok(dag.stats.grappling.takedownOffense >= 15 && dag.style === 'WRESTLER', '다게스탄 레슬러 프리셋: 레슬링 특화');

  // [3] 등용문: DWCS 5주 · 주 4~5경기 · 피니시/명경기 승자만 계약 후보
  let pg = createNewGame(10, loadBuiltinRoster('ufc-lw'));
  pg.promotion.funds += 5_000_000;
  pg = launchProgram(pg, 'DWCS', []);
  for (let i = 0; i < 7; i++) pg = nextWeek(pg);
  const dw = pg.programs!.find((x) => x.kind === 'DWCS')!;
  const perWeek = [...new Set(dw.bouts.map((b) => b.week))].map((w) => dw.bouts.filter((b) => b.week === w).length);
  ok(dw.status === 'COMPLETED' && perWeek.length === PROGRAM_CONFIG.DWCS.weeks && perWeek.every((n) => n >= 4 && n <= 5), `DWCS ${perWeek.length}주 · 주별 ${perWeek.join('/')}경기`);
  ok(dw.offers.every((o) => { const b = dw.bouts.find((x) => x.id === o.boutId)!; return b.result!.method !== 'DECISION' || b.result!.qualityScore >= PROGRAM_CONFIG.DWCS.offerQuality; }), `DWCS 계약 후보는 피니시·명경기 승자만 (${dw.offers.length}명)`);
  const offer = dw.offers.find((o) => o.status === 'OPEN');
  if (offer) {
    pg = signProgramOffer(pg, dw.id, offer.fighterId);
    const sf = pg.fighters[offer.fighterId];
    ok(sf.status === 'ACTIVE' && sf.contract.fightMoney === 12_000 && sf.contract.winBonus === 12_000, 'DWCS 정식 계약 $12k/$12k');
  }
  // RTU 8강 → 4강 → 결승 · TUF 12주 + 피날레
  let rt = createNewGame(11, loadBuiltinRoster('ufc-lw'));
  rt.promotion.funds += 8_000_000;
  rt = launchProgram(rt, 'RTU', []);
  const coaches = coachCandidates(rt);
  ok(coaches.length > 0, `TUF 코치 후보 (${coaches.length}쌍)`);
  rt = launchProgram(rt, 'TUF', [], { coachIds: [coaches[0].a.id, coaches[0].b.id] });
  const tuf0 = activeSeason(rt, 'TUF')!;
  const finale = findEvent(rt, tuf0.finaleEventId!)!;
  const fm = finale.bouts.find((b) => b.order === 0)!;
  ok(finale.tier === 'FIGHT_NIGHT' && finale.week === tuf0.endWeek && [fm.fighterAId, fm.fighterBId].sort().join() === [...tuf0.coachIds!].sort().join(), 'TUF 피날레 파이트 나이트 + 코치 맞대결 메인 이벤트');
  const rstats = newStats();
  for (let i = 0; i < 30; i++) rt = autoPlayWeek(rt, rstats, { maxPlanned: 2, leadWeeks: 5, spacing: 3 });
  const rtu = rt.programs!.find((x) => x.kind === 'RTU')!;
  const tuf = rt.programs!.find((x) => x.kind === 'TUF')!;
  ok(rtu.status === 'COMPLETED' && rtu.winnerId && rtu.bouts.length === 7 && rt.fighters[rtu.winnerId].status !== 'FREE_AGENT', `RTU 8강 토너먼트 7경기 → 우승자 계약 (${rtu.status}, ${rtu.bouts.length}경기)`);
  ok(tuf.status === 'COMPLETED' && tuf.winnerId && rt.fighters[tuf.winnerId].status !== 'FREE_AGENT', `TUF 시즌 종료 → 우승자 계약 (${tuf.status})`);
  const tufNews = rt.news.filter((n) => n.category === 'PROGRAM').length;
  ok(tufNews >= 10, `등용문·코치 갈등 뉴스 매주 (${tufNews}건)`);
  ok(rt.pastEvents.some((e) => e.programBouts?.length), 'RTU·TUF 경기가 파이트 나이트 프릴림에서 진행');

  // [4] 은퇴: 강제 은퇴 없음 · 성향 반영 · 설득
  const rs = createNewGame(12, loadBuiltinRoster('ufc-lw'));
  const vet = structuredClone(rankedList(rs).find((f) => f.rank !== null && f.rank > 5)!);
  vet.age = 38;
  vet.record = { ...vet.record, streak: -4 };
  vet.morale = 25;
  const lowAmb = { ...vet, hiddenStats: { ...vet.hiddenStats, ambition: 3 } };
  const highAmb = { ...vet, hiddenStats: { ...vet.hiddenStats, ambition: 19 } };
  const young = { ...vet, age: 24, record: { ...vet.record, streak: 0 }, morale: 70 };
  ok(retirementRisk(lowAmb, { koLosses: 3, recentKo: 2 }).weekly > retirementRisk(highAmb, { koLosses: 3, recentKo: 2 }).weekly * 1.5, '야망 높으면 은퇴 확률 크게 감소');
  ok(retirementRisk(young, { koLosses: 0, recentKo: 0 }).weekly === 0, '젊고 무난한 선수는 은퇴 고민 없음');
  const rd = structuredClone(rs);
  const rf = rd.fighters[vet.id];
  declareRetirement(rd, rf, '테스트');
  ok(rf.status === 'RETIREMENT_PENDING' && rd.inbox.some((m) => m.category === 'RETIREMENT' && m.choices?.length === 3), '은퇴 의사 → RETIREMENT_PENDING + 3택 메일');
  ok(rosterReport(rd).retirement.some((e) => e.fighter.id === vet.id), '로스터 관리: 은퇴 고려 목록');
  const pf = persuadeOdds(rd, rf, 'FAREWELL');
  const pr = persuadeOdds(rd, rf, 'RAISE');
  ok(pf > 0 && pf < 1 && pr > 0 && pr < 1, `설득 확률 (고별전 ${Math.round(pf * 100)}% · 인상 ${Math.round(pr * 100)}%)`);
  const ap = structuredClone(rd);
  applyRetirementDecision(ap, vet.id, 'APPROVE');
  ok(ap.fighters[vet.id].status === 'RETIRED' && ap.news.some((n) => n.category === 'RETIREMENT'), '명예로운 은퇴 승인 → 은퇴 + 기사');
  let persuaded = 0;
  for (let seed = 0; seed < 20; seed++) {
    const t = structuredClone(rd);
    t.rngSeed = 500 + seed;
    const money = t.fighters[vet.id].contract.fightMoney;
    const r = applyRetirementDecision(t, vet.id, 'RAISE');
    if (!r.retired) {
      persuaded++;
      ok(t.fighters[vet.id].status !== 'RETIREMENT_PENDING' && t.fighters[vet.id].contract.fightMoney >= Math.round((money * 1.25) / 1000) * 1000 - 1000, '인상 설득 성공 → 파이트머니 +25%, 현역 복귀');
    }
  }
  ok(persuaded > 0 && persuaded < 20, `인상 설득 성공 ${persuaded}/20 (확률 반영)`);
  const cutG = structuredClone(rs);
  const cutF = cutG.fighters[rankedList(cutG).find((f) => f.rank === null)?.id ?? signedFighters(cutG).find((f) => f.rank === null)!.id];
  cutF.record = { ...cutF.record, streak: -3 };
  ok(rosterReport(cutG).cut.some((e) => e.fighter.id === cutF.id), '로스터 관리: 언랭커 3연패 → 방출 강력 추천');

  // [5] 인터미션 기본값 · 보너스 수여식
  let bn = createNewGame(13, loadBuiltinRoster('ufc-lw'));
  bn = createEvent(bn, { venueId: bn.venues[0].id, week: 14, tier: 'NUMBERED_PPV' });
  const bev = bn.upcomingEvents[0];
  bn = autoFillCard(bn, bev.id, 'MATCHMAKER').state;
  bn = announceEvent(bn, bev.id);
  while (bn.currentWeek < bev.week) bn = nextWeek(bn);
  bn = resolveAll(bn);
  bn = startFightNight(bn, bev.id);
  const live = findEvent(bn, bev.id)!;
  ok(live.bouts.filter((b) => b.slot !== 'PRELIM').every((b) => viewModeOf(live, b) === 'DETAILED') && live.bouts.filter((b) => b.slot === 'PRELIM').every((b) => viewModeOf(live, b) === 'AUTO'), '관전 기본값: 메인 카드 상세 관전 · 프릴림 자동 진행');
  const finished = live.bouts.filter((b) => b.result && b.result.winnerId);
  const lowQ = [...finished].sort((a, b) => a.result!.qualityScore - b.result!.qualityScore);
  const fotnB = lowQ[0];
  const potnIds = lowQ.slice(1, 3).map((b) => b.result!.winnerId!);
  const moraleBefore = Object.fromEntries([fotnB.fighterAId, fotnB.fighterBId, ...potnIds].map((id) => [id, bn.fighters[id].morale]));
  const fundsBefore = bn.promotion.funds;
  bn = awardNightBonuses(bn, bev.id, fotnB.id, potnIds);
  bn = finalizeFightNight(bn, bev.id);
  const pe = bn.pastEvents.find((e) => e.id === bev.id)!;
  ok(pe.bouts.filter((b) => b.result?.isFightOfTheNight).map((b) => b.id).join() === fotnB.id, '플레이어가 고른 경기가 Fight of the Night');
  ok(pe.bouts.filter((b) => b.result?.isPerformanceOfTheNight).length === 2, 'Performance of the Night 2명');
  ok([fotnB.fighterAId, ...potnIds].every((id) => bn.fighters[id].morale >= Math.min(100, moraleBefore[id]) - 8), '수상자 사기 상승 반영 (경기 결과 사기 변동 포함)');
  ok(bn.news.some((n) => n.category === 'BONUS'), '보너스 수상 헤드라인 기사');
  ok(fundsBefore !== bn.promotion.funds, '보너스 포함 정산');

  // [6] 경제: 10경기 파이트 나이트 기본 흑자 · PI 시설 · 샌드박스
  let ec = createNewGame(14, loadFictionalFixture());
  ec = createEvent(ec, { venueId: 'venue-02', week: 14, tier: 'FIGHT_NIGHT' });
  const fev = ec.upcomingEvents[0];
  ec = autoFillCard(ec, fev.id, 'MATCHMAKER').state;
  const fe = findEvent(ec, fev.id)!;
  const proj = projectEventFinancials(fe, ec.fighters, ec.venues.find((v) => v.id === fe.venueId)!, ec.promotion);
  ok(fe.bouts.length >= 8 && proj.expectedNetProfit > 0, `${fe.bouts.length}경기 파이트 나이트 예상 흑자 (${proj.expectedNetProfit})`);
  let fc = structuredClone(ec);
  fc.promotion.funds = 10_000_000;
  fc = upgradeFacility(fc, 'marketing');
  fc = upgradeFacility(fc, 'training');
  ok(fc.promotion.facilities!.marketing === 2 && fc.promotion.funds === 10_000_000 - 800_000, 'PI 시설 업그레이드 비용 차감');
  ok(facilityEffects(fc.promotion.facilities).ppvMult > 1 && facilityEffects(fc.promotion.facilities).growthMult > 1, 'PI 시설 효과 (PPV·성장)');
  let sb = setGameMode(structuredClone(ec), 'SANDBOX');
  sb.promotion.funds = -5_000_000;
  sb = nextWeek(sb);
  ok(sb.gameOver !== 'BANKRUPT' && sb.promotion.funds >= 20_000_000, `샌드박스: 파산 없음 · 자금 보충 (${sb.promotion.funds})`);
  const inj = signedFighters(sb)[0];
  sb.fighters[inj.id].injury = { description: '테스트', weeksOut: 8, sinceWeek: sb.currentWeek };
  sb.fighters[inj.id].status = 'INJURED';
  const reset = sandboxResetAll(sb);
  ok(reset.count > 0 && reset.state.fighters[inj.id].injury === null && reset.state.fighters[inj.id].status === 'ACTIVE', `샌드박스 쿨다운·부상 초기화 (${reset.count}명)`);
  sb = reset.state;
  const fa = sb.freeAgentIds[0];
  const champ = rankedList(sb).find((f) => f.rank === 0)!;
  sb = forceDreamMatch(sb, fev.id, 0, champ.id, fa);
  const dm = findEvent(sb, fev.id)!.bouts.find((b) => b.order === 0)!;
  ok(dm.dreamMatch && [dm.fighterAId, dm.fighterBId].includes(fa) && sb.fighters[fa].status === 'ACTIVE', '드림 매치 강제 성사 (FA 포함)');
  ok(setGameMode(sb, 'NORMAL').settings.gameMode === 'NORMAL', '샌드박스 → 일반 모드 전환');
  console.log(`  11단계: DWCS 계약 후보 ${dw.offers.length}명 · RTU 우승 ${rt.fighters[rtu.winnerId!].nameKo} · TUF 우승 ${rt.fighters[tuf.winnerId!].nameKo} · 등용문 뉴스 ${tufNews}건 · 설득 ${persuaded}/20 · FN 예상 순이익 ${proj.expectedNetProfit}`);
}


console.log(`✓ 11단계 시스템 검사 ${checks}개 통과`);
