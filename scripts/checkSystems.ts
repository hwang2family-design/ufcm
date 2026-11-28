/**
 * 템플릿 모드 장기 플레이 시스템 검사 (API 호출 없음)
 * 1. 서사 템플릿: 미치환 변수·undefined 없음, 한 대회 안 중복 문장 없음, 상황별 문장 등장
 * 2. 미디어데이 스탠스 4종: 효과(인기도·사기·라이벌·평판·페널티 복구·난동 벌금)와 Hype 범위
 * 3~4. 3년 자동 운영: 훈련 캠프 성장/노쇠, 재계약 협상(수락·절충·포기), 컨텐더 시리즈, 은퇴, 출전 간격·경기 요청 운영
 * 5. 캘린더·대회 등급(PPV/파이트 나이트)·출전 간격·장기 미출전·경기 요청함·재대결·콜아웃 규칙
 * 실행: npm run check:systems
 */
import { loadBuiltinRoster } from '../src/data/roster';
import { loadFictionalFixture } from './fixtures';
import { createNewGame } from '../src/game/newGame';
import { activeEvent, announceEvent, cardSize, createEvent, defaultEventName, findEvent, hasHypePenalty, mediaBrawlers, runMediaDay, setBout, unavailableReason, validateEvent } from '../src/game/eventPlanner';
import { startFightNight } from '../src/game/fightNight';
import { advanceWeek } from '../src/game/weekly';
import { setTrainingFocus } from '../src/game/training';
import { signFighter } from '../src/game/signing';
import { rankedList, signedFighters } from '../src/game/core';
import { calculateEventHype, calculateRevenue, FINANCE_CONFIG, SLOT_WEIGHT, slotWeight, TIER_CARD } from '../src/engine/financeEngine';
import { canTakeShortNotice, getNextAvailableWeek, REST_CONFIG, restWeeksAfter } from '../src/engine/readiness';
import { haveFought, pickCalloutTarget, REMATCH_CONFIG, rematchInfo } from '../src/engine/matchHistory';
import { acceptBoutRequest, declineBoutRequest, generateBoutRequests, REQUEST_CONFIG } from '../src/game/boutRequests';
import { DEFAULT_START_DATE, weekLabel, weekToDateString } from '../src/game/calendar';
import { autoBook, autoPlayWeek, newStats, nextWeek } from './autoPlayer';
import { applyMedicalCare, fireStaff, hireStaff, scoutingCost, setAutoDelegate, STAFF_CONFIG, STAFF_ROLES, staffEffects, staffOf } from '../src/game/staff';
import { negotiationDemand, startPendingNegotiations } from '../src/game/contracts';
import { pendingDecisions } from '../src/game/core';
import { applyScheduleRecommendation, autoFillCard, delegateWholeEvent, emergencyReplacements, MATCH_REC_KO, recommendMatches, recommendSchedule, replacementLabel } from '../src/game/matchmaker';
import { pickAwards, yearEndAwards } from '../src/game/awards';
import { weeklyTraining } from '../src/engine/careerEngine';
import { createRng } from '../src/engine/rng';
import { STANCE_INFO } from '../src/game/narrativeTemplates';
import { overallRating } from '../src/engine/stats';
import { declareFinishBonus, finalizeFightNight } from '../src/game/fightNight';
import { americanOdds, arenaMomentum } from '../src/game/broadcast';
import { ARCHETYPE_INFO, classifyMatchup, matchupThreats } from '../src/game/archetypes';
import { negotiationAsk, negotiationSatisfaction, settleMainCardGuarantees, submitNegotiation } from '../src/game/negotiation';
import { faceoffTension, inFightWeek, pendingIncidentCards, WEIGH_IN_KO, weighInStatus } from '../src/game/fightWeek';
import { chooseInboxOption } from '../src/game/inbox';
import type { FightHistoryEntry, GameState, MediaStance, TrainingFocus } from '../src/types/game';


let checks = 0;
const ok = (cond: unknown, msg: string) => {
  checks++;
  if (!cond) {
    console.error('✗', msg);
    process.exit(1);
  }
};
const BAD = /\{\w+(:[^}]*)?\}|undefined|NaN|null/;

/** 회복/캠프 기간을 피하려고 12주 뒤에 대회를 잡고 랭킹 순으로 전 경기 편성 */
function bookCard(s: GameState, week = s.currentWeek + 12, tier: 'NUMBERED_PPV' | 'FIGHT_NIGHT' = 'NUMBERED_PPV'): GameState {
  const venues = s.venues.filter((v) => v.prestigeRequired <= s.promotion.prestige && (tier === 'NUMBERED_PPV' || v.capacity <= 15_000));
  const t = createEvent(s, { venueId: venues.at(-1)!.id, week, tier });
  return autoBook(t, t.upcomingEvents.find((e) => e.week === week)!.id);
}

for (const roster of ['ufc-lw', 'fixture'] as const) {
  let g = createNewGame(11, roster === 'ufc-lw' ? loadBuiltinRoster('ufc-lw') : loadFictionalFixture());
  g = bookCard(g);
  const ev = activeEvent(g)!;
  g = announceEvent(g, ev.id);
  const main = ev.bouts.find((b) => b.slot === 'MAIN_EVENT')!;
  const [c, d] = [g.fighters[main.fighterAId], g.fighters[main.fighterBId]].sort((x, y) => (x.rank ?? 99) - (y.rank ?? 99));
  for (const stance of Object.keys(STANCE_INFO) as MediaStance[]) {
    const r = runMediaDay(g, ev.id, undefined, stance);
    const m = r.upcomingEvents[0].mediaDay!;
    const texts = [m.headline, ...m.pressConference.map((l) => l.text), ...m.socialPosts.map((p) => p.text)];
    ok(texts.every((t) => t && !BAD.test(t)), `${roster}/${stance}: 미치환 변수 없음 → ${texts.find((t) => BAD.test(t))}`);
    ok(new Set(texts).size === texts.length, `${roster}/${stance}: 기자회견 문장 중복 없음`);
    ok(m.stance === stance && m.stanceEffects?.length, `${roster}/${stance}: 스탠스·효과 기록`);
    const brawl = mediaBrawlers(g, ev, stance).length * 3;
    ok(m.hypeBonus >= Math.max(3, STANCE_INFO[stance].range[0]) && m.hypeBonus <= STANCE_INFO[stance].range[1] + brawl, `${roster}/${stance}: Hype ${m.hypeBonus} 범위`);
    const C = r.fighters[c.id];
    const D = r.fighters[d.id];
    if (stance === 'PUSH_CHALLENGER') ok(D.popularity - d.popularity >= 2.9 && (C.morale <= c.morale - 2.9 || C.morale === 0), '도전자 띄우기: 인기도 +3, 챔피언 사기 -3');
    if (stance === 'STIR_RIVALRY') ok((C.rivalries[d.id] ?? 0) - (c.rivalries[d.id] ?? 0) >= 19.9 || (C.rivalries[d.id] ?? 0) === 100, '트래시토크: 라이벌 +20');
    if (stance === 'RESPECT_TITLE') ok(r.promotion.prestige - g.promotion.prestige >= 0.99 && C.morale >= c.morale + 2.9, '정통 타이틀전: 평판 +1, 사기 +3');
    console.log(`  [${roster}] ${STANCE_INFO[stance].name.padEnd(10)} Hype +${String(m.hypeBonus).padStart(2)} | ${m.headline} | ${m.stanceEffects!.join(' · ')}`);
  }
  // DAMAGE_CONTROL: 대체 선수 페널티 절반 복구
  const e2 = { ...ev, bouts: ev.bouts.map((b) => (b.slot === 'MAIN_EVENT' ? { ...b, isShortNotice: true } : b)) };
  const full = calculateEventHype(e2, g.fighters).penalties;
  const half = calculateEventHype({ ...e2, mediaDay: { stance: 'DAMAGE_CONTROL', hypeBonus: 0, pressConference: [], socialPosts: [], headline: '', source: 'TEMPLATE' } }, g.fighters).penalties;
  ok(full > 0 && Math.abs(half - full / 2) < 0.11, `여론 진화: 페널티 ${full} → ${half}`);
  ok(hasHypePenalty(e2), '대진 변경 감지');
}

// 악동 난동: VILLAIN을 메인 이벤트에 넣고 시드를 바꿔가며 한 번은 발생해야 함
{
  let brawls = 0;
  for (let seed = 1; seed <= 12; seed++) {
    let g = createNewGame(seed, loadFictionalFixture());
    const villain = Object.values(g.fighters).find((f) => f.personality === 'VILLAIN' && f.status === 'ACTIVE' && f.rank !== null);
    const opp = rankedList(g).find((f) => f.id !== villain?.id && f.status === 'ACTIVE');
    if (!villain || !opp) continue;
    g = createEvent(g, { venueId: g.venues[0].id, week: g.currentWeek + 12 });
    const ev = activeEvent(g)!;
    g = setBout(g, ev.id, 0, villain.id, opp.id);
    g = autoBook(g, ev.id);
    g = announceEvent(g, ev.id);
    const r = runMediaDay(g, ev.id, undefined, 'STIR_RIVALRY');
    const m = r.upcomingEvents[0].mediaDay!;
    if (m.stanceEffects!.some((x) => x.includes('난동'))) {
      brawls++;
      ok(r.ledger.some((l) => l.category === 'FINE_INCOME' && l.description.includes('기자회견 난동')), '난동 벌금 장부 기록');
      ok(r.fighters[villain.id].morale < g.fighters[villain.id].morale, '난동 선수 사기 하락');
      ok(m.pressConference.some((l) => l.text.includes('난투극')), '대화록에 난투극 묘사');
    }
  }
  ok(brawls > 0, '악동 난동이 한 번 이상 발생');
  console.log(`  악동 난동 발생: ${brawls}/12 시드`);
}

// ─── 1. 중계 템플릿: 중복·상황별 문장 ─────────────────────────
{
  const tags: Record<string, RegExp> = {
    '복싱 챔프 KO/파워': /복싱 챔피언|세계 챔피언의 주먹|펀치로 끝냅니다|펀치 정확도/,
    '복서 그라운드 위기': /복싱 챔피언에게 가장 낯선|복서의 약점|복싱 글러브로는|그라운드는 완전히|MMA의 벽/,
    '레슬러 압박': /레슬링 세계 챔피언의 클래스|레슬링 챔피언의 시간|매트 위의 왕|체인 레슬링|숨 막히는 압박/,
    '레슬러 흔들림': /레슬러가 타격에서 밀리면|레슬러도 맞으면|레슬링 챔피언 .+ 타격에 흔들|태클 들어가려다/,
    카프킥: /카프킥/,
    '1R 블리츠': /1라운드 러시|블리츠/,
    레그락: /레그락|발목을 노립니다/,
    이변: /이변|언더독|예상을 완전히/,
    '타이틀 교체': /새로운 챔피언|벨트의 주인이|새 챔피언|왕좌가 무너/,
  };
  const seen: Record<string, number> = Object.fromEntries(Object.keys(tags).map((k) => [k, 0]));
  let events = 0;
  let lines = 0;
  for (let seed = 1; seed <= 40; seed++) {
    let g = createNewGame(seed, (seed % 2 ? loadBuiltinRoster('ufc-lw') : loadFictionalFixture()));
    // 카드를 매번 다르게: 랭킹 상위권을 섞어서 편성
    g = createEvent(g, { venueId: g.venues[0].id, week: g.currentWeek + 12, tier: seed % 3 ? 'NUMBERED_PPV' : 'FIGHT_NIGHT' });
    const ev = activeEvent(g)!;
    const pool = Object.values(g.fighters)
      .filter((f) => f.status === 'ACTIVE')
      .sort((a, b) => ((a.id.charCodeAt(a.id.length - 1) * seed) % 17) - ((b.id.charCodeAt(b.id.length - 1) * seed) % 17));
    const champ = pool.find((f) => f.rank === 0)!;
    const challenger = pool.find((f) => f.rank !== null && f.rank > 0 && f.rank <= 5)!;
    g = setBout(g, ev.id, 0, champ.id, challenger.id);
    const rest = pool.filter((f) => f.id !== champ.id && f.id !== challenger.id && f.rank !== 0);
    // 크로스오버(복싱·레슬링 챔피언 출신) FA를 영입해서 코메인에 배치
    const cross = Object.values(g.fighters).filter((f) => f.origin.startsWith('CROSSOVER') && f.status === 'FREE_AGENT');
    const x = cross[seed % Math.max(1, cross.length)];
    if (x) {
      g = { ...g, fighters: { ...g.fighters, [x.id]: { ...x, status: 'ACTIVE' } }, freeAgentIds: g.freeAgentIds.filter((id) => id !== x.id) };
      g = setBout(g, ev.id, 1, x.id, rest[seed % 5].id);
    }
    // 나머지 경기는 섞인 순서로 채움
    for (let o = 1; o < cardSize(ev.tier); o++) {
      const cur = activeEvent(g)!;
      if (cur.bouts.some((b) => b.order === o)) continue;
      const free = rest.filter((f) => !unavailableReason(g, cur, f.id, o));
      if (free.length >= 2) g = setBout(g, ev.id, o, free[0].id, free[1].id);
    }
    g = autoBook(g, ev.id);
    ok(activeEvent(g)!.bouts.length === cardSize(ev.tier), `${ev.tier} ${cardSize(ev.tier)}경기 편성`);
    g = announceEvent(g, ev.id);
    g = runMediaDay(g, ev.id, undefined, 'RESPECT_TITLE');
    g = { ...g, currentWeek: activeEvent(g)!.week };
    g = startFightNight(g, ev.id);
    const live = g.upcomingEvents[0];
    const texts = live.bouts.flatMap((b) => [...(b.commentary?.lines.map((l) => l.text) ?? []), ...(b.commentary?.socialPosts.map((p) => p.text) ?? [])]);
    ok(live.bouts.every((b) => !b.result || b.commentary), '모든 경기에 템플릿 중계');
    ok(texts.every((t) => !BAD.test(t)), `중계 미치환 변수 없음 → ${texts.find((t) => BAD.test(t))}`);
    // ROUND_END(엔진이 만든 라운드 요약)와 인터뷰 따옴표 문장을 제외한 해설 문장은 대회 안에서 중복 없음
    const dupCheck = texts.filter((t) => !/라운드 종료|^\d+라운드/.test(t));
    const dup = dupCheck.find((t, i) => dupCheck.indexOf(t) !== i);
    ok(!dup, `한 대회 안 중복 문장 없음 → ${dup}`);
    for (const [k, re] of Object.entries(tags)) if (texts.some((t) => re.test(t))) seen[k]++;
    events++;
    lines += texts.length;
  }
  console.log(`  중계 ${events}개 대회, 평균 ${Math.round(lines / events)}줄 · 상황별 문장 등장(대회 수): ${Object.entries(seen).map(([k, v]) => `${k} ${v}`).join(', ')}`);
  for (const k of ['카프킥', '레슬러 압박', '복서 그라운드 위기', '이변', '타이틀 교체']) ok(seen[k] > 0, `상황별 문장 등장: ${k}`);
}

// ─── 3·4. 3년 자동 운영 ───────────────────────────────────────
{
  const FOCI: TrainingFocus[] = ['BALANCED', 'STRIKING_DEFENSE', 'TAKEDOWN_DEFENSE', 'GROUND_GAME', 'CONDITIONING'];
  let s = createNewGame(2024, loadBuiltinRoster('ufc-lw'));
  signedFighters(s).forEach((f, i) => (s = setTrainingFocus(s, f.id, FOCI[i % FOCI.length])));
  const startOvr = Object.fromEntries(Object.values(s.fighters).map((f) => [f.id, { ovr: overallRating(f.stats), age: f.age, pot: f.potential }]));
  const stat = { negotiations: 0, renew: 0, counter: 0, release: 0, contender: 0, prospects: 0, retired: 0, training: 0, events: 0 };
  let choiceIdx = 0;
  const seenMsgs = new Map<string, string>();
  const signedProspects = new Set<string>();
  const prospectStart = new Map<string, number>();
  const startFa = s.freeAgentIds.length;
  const auto = newStats();
  const choose = (m: { category: string; choices?: { id: string }[] }) => {
    if (m.category === 'AGENT_DEMAND' && m.choices!.some((c) => c.id === 'counter')) {
      stat.negotiations++;
      const pick = ['renew', 'counter', 'release'][choiceIdx++ % 3];
      stat[pick as 'renew' | 'counter' | 'release']++;
      return pick;
    }
    return m.choices![0].id;
  };
  let requestsSeen = 0;
  const requestIds = new Set<string>();
  while (s.currentWeek < 156 && s.gameOver !== 'BANKRUPT') {
    if (s.gameOver === 'OTT_DEAL_SIGNED') s = { ...s, gameOver: null }; // 승리 조건 달성 후에도 계속 운영해서 장기 시스템 확인
    // 로스터가 줄면 FA 영입 (컨텐더 시리즈 유망주 우선)
    while (signedFighters(s).length < 45) {
      const fa = s.freeAgentIds
        .map((id) => s.fighters[id])
        .filter((f) => f.contract.signingBonus <= s.promotion.funds * 0.1)
        .sort((a, b) => Number(b.id.startsWith('cs')) - Number(a.id.startsWith('cs')) || overallRating(b.stats) - overallRating(a.stats))[0];
      if (!fa) break;
      s = signFighter(s, fa.id);
      if (fa.id.startsWith('cs')) signedProspects.add(fa.id);
    }
    const week = s.currentWeek;
    s = autoPlayWeek(s, auto, { choose });
    if (s.currentWeek === week) continue; // 대회날 (같은 주에 한 번 더)
    for (const r of s.boutRequests) {
      if (requestIds.has(r.id)) continue;
      requestIds.add(r.id);
      requestsSeen++;
    }
    for (const id of Object.keys(s.fighters)) if (id.startsWith('cs') && !prospectStart.has(id)) prospectStart.set(id, overallRating(s.fighters[id].stats));
    for (const m of s.inbox) if (m.category === 'CONTENDER_SERIES' || m.category === 'TRAINING') seenMsgs.set(m.id, m.category);
  }
  stat.events = auto.events;
  // 출전 간격: 연속 경기 사이 휴식 = 9~12주(일반) / 14~16주(KO 패·혈전), 대체 투입은 3주 이상
  const shortNotice = new Set(s.pastEvents.flatMap((e) => e.bouts.filter((b) => b.isShortNotice).map((b) => b.id)));
  const byFighter = new Map<string, FightHistoryEntry[]>();
  for (const h of s.fightHistory) for (const id of [h.fighterAId, h.fighterBId]) byFighter.set(id, [...(byFighter.get(id) ?? []), h]);
  let gaps = 0;
  for (const [id, hs] of byFighter) {
    const sorted = [...hs].sort((a, b) => a.week - b.week);
    for (let i = 1; i < sorted.length; i++) {
      const gap = sorted[i].week - sorted[i - 1].week;
      const need = restWeeksAfter(id, sorted[i - 1], sorted[i - 1].week);
      gaps++;
      ok(gap >= need || (shortNotice.has(sorted[i].boutId) && gap >= REST_CONFIG.shortNoticeMin), `${s.fighters[id]?.nameKo}: ${sorted[i - 1].week}→${sorted[i].week}주 (필요 ${need}주)`);
    }
  }
  const rematches = s.pastEvents.flatMap((e) => e.bouts).filter((b) => b.rematchPenalty).length;
  console.log(`  출전 간격 검사 ${gaps}건 통과 · 대회 ${auto.events}회 (PPV ${auto.ppv}, FN ${auto.fightNight}, 무산 ${auto.cancelledPlans}) · 경기 요청 ${requestsSeen}건 (수락 ${auto.requestsAccepted}) · 재대결 페널티 ${rematches}경기`);
  ok(auto.events >= 24, `3년간 대회 24회 이상 (${auto.events}회)`);
  ok(auto.fightNight > 0 && auto.ppv > 0, 'PPV·파이트 나이트 모두 개최');
  ok(requestsSeen >= 156, `경기 요청이 매주 생성 (${requestsSeen}건)`);
  stat.contender = [...seenMsgs.values()].filter((c) => c === 'CONTENDER_SERIES').length;
  stat.training = [...seenMsgs.values()].filter((c) => c === 'TRAINING').length;
  stat.prospects = Object.keys(s.fighters).filter((id) => id.startsWith('cs')).length;
  stat.retired = Object.values(s.fighters).filter((f) => f.status === 'RETIRED').length;
  const negotiating = Object.values(s.fighters).filter((f) => f.status === 'NEGOTIATING');
  ok(s.gameOver !== 'BANKRUPT' && s.currentWeek >= 156, `3년 운영 중 파산 없음 (${s.gameOver}, ${s.currentWeek}주)`);
  ok(stat.contender >= 10, `컨텐더 시리즈 12주마다 (${stat.contender}회)`);
  ok(stat.prospects >= stat.contender * 2 && stat.prospects <= stat.contender * 3, `유망주 시즌당 2~3명 (${stat.contender}회, ${stat.prospects}명)`);
  ok(stat.negotiations > 0 && stat.counter > 0 && stat.release > 0, '재계약 협상 3가지 선택지 모두 실행');
  ok(negotiating.every((f) => s.inbox.some((m) => m.category === 'AGENT_DEMAND' && !m.resolvedChoiceId && m.relatedFighterIds.includes(f.id))), '협상 중 선수는 모두 미결 협상 메일 보유');
  ok(stat.training >= 30, `훈련 캠프 리포트 4주마다 (${stat.training}회)`);
  const ranks = rankedList(s).map((f) => f.rank).filter((r) => r !== null);
  ok(ranks.filter((r) => r === 0).length <= 1 && ranks.filter((r) => r !== 0).every((r, i) => r === i + 1), `랭킹 1..N 연속 번호 (${ranks.join(",")})`);
  // 성장·노쇠: 젊은 선수 평균은 올라가고, 34세+ 평균은 내려감
  const delta = (pred: (a: number) => boolean) => {
    const xs = Object.values(s.fighters).filter((f) => startOvr[f.id] && pred(startOvr[f.id].age) && f.status !== 'RETIRED');
    return xs.length ? xs.reduce((a, f) => a + overallRating(f.stats) - startOvr[f.id].ovr, 0) / xs.length : 0;
  };
  const young = delta((a) => a <= 26);
  const old = delta((a) => a >= 34);
  ok(young > old, `젊은 선수 성장(${young.toFixed(2)}) > 노장 변화(${old.toFixed(2)})`);
  const overPot = Object.values(s.fighters).filter((f) => startOvr[f.id] && (f.origin === 'HOMEGROWN' || f.origin === 'RIVAL_MMA') && overallRating(f.stats) > Math.max(startOvr[f.id].pot, startOvr[f.id].ovr) + 0.6);
  ok(overPot.length === 0, `MMA 선수는 잠재력 한도 안에서 성장 (${overPot.map((f) => f.nameKo).join(', ')})`);
  // 강제 은퇴 없음: 확률 은퇴라 나이 분포는 넓지만 대부분 노장, 20대 중반 이하는 드묾
  const retiredList = Object.values(s.fighters).filter((f) => f.status === 'RETIRED');
  const retiredAges = retiredList.map((f) => f.age);
  const veteranShare = retiredAges.length ? retiredAges.filter((a) => a >= 33).length / retiredAges.length : 1;
  const youngRetired = retiredList.filter((f) => f.age < 27);
  ok(veteranShare >= 0.7 && youngRetired.length <= 2, `은퇴는 대부분 33세+ (${Math.round(veteranShare * 100)}% · ${retiredAges.join(',')}) · 26세 이하 ${youngRetired.map((f) => `${f.nameKo} ${f.age}세 ${f.retirement?.reason ?? f.status}`).join(', ') || '없음'}`);
  console.log(
    `  3년 운영: 소속 ${signedFighters(s).length}명 · 랭커 ${ranks.length}명 · 대회 ${stat.events}회 · 재계약 협상 ${stat.negotiations}건(수락 ${stat.renew}/절충 ${stat.counter}/포기 ${stat.release}) · 컨텐더 시리즈 ${stat.contender}회 · 유망주 ${stat.prospects}명 · 은퇴 ${stat.retired}명 · FA ${startFa}→${s.freeAgentIds.length}`,
  );
  const grown = [...signedProspects].map((id) => overallRating(s.fighters[id].stats) - prospectStart.get(id)!);
  ok(grown.length > 0 && grown.reduce((a, b) => a + b, 0) / grown.length > 0, '영입한 유망주 평균 성장');
  console.log(`  영입 유망주 ${grown.length}명 평균 OVR ${grown.length ? (grown.reduce((a, b) => a + b, 0) / grown.length >= 0 ? '+' : '') : ''}${grown.length ? (grown.reduce((a, b) => a + b, 0) / grown.length).toFixed(2) : '-'}`);
  console.log(`  OVR 변화: 26세 이하 ${young >= 0 ? '+' : ''}${young.toFixed(2)}, 34세 이상 ${old >= 0 ? '+' : ''}${old.toFixed(2)}`);
  // 뉴스·어워드·긴급 대체 (3년 운영 결과)
  const newsTexts = s.news.flatMap((n) => [n.headline, n.body, ...n.comments.map((c) => c.text)]);
  ok(newsTexts.every((x) => x && !BAD.test(x)), `뉴스 미치환 변수 없음 → ${newsTexts.find((x) => BAD.test(x))}`);
  ok(s.news.every((n) => n.comments.length >= 2 && n.comments.length <= 3), '기사마다 베스트 댓글 2~3개');
  const newsCats = new Set(s.news.map((n) => n.category));
  ok(['EVENT_RESULT', 'CALLOUT', 'AWARDS'].every((c) => newsCats.has(c as never)), `뉴스 카테고리 (${[...newsCats].join(', ')})`);
  ok(s.awards.length === 2 && s.awards.every((a) => a.entries.length >= 3), `연말 어워드 2회 (${s.awards.map((a) => `${a.year}년차 ${a.entries.length}부문`).join(', ')})`);
  const fwMsgs = s.inbox.filter((m) => m.category === 'FIGHT_WEEK' && m.choices?.some((c) => c.id.startsWith('rep-')));
  ok(fwMsgs.every((m) => m.choices!.filter((c) => c.id.startsWith('rep-')).length <= 3 && m.choices!.filter((c) => c.id.startsWith('rep-')).every((c) => c.label.startsWith('긴급 대체 투입:'))), '대회 주간 긴급 대체 선택지 최대 3개');
  console.log(`  뉴스 ${s.news.length}건 (${[...newsCats].join(', ')}) · 어워드 ${s.awards.map((a) => a.entries.map((e) => `${e.kind}:${e.summary.split(' ')[0]}`).join(' ')).join(' / ')} · 긴급 대체 메일 ${fwMsgs.length}건`);
}

// ─── 5. 캘린더·대회 등급·출전 간격·경기 요청·재대결·콜아웃 ──────────
{
  // 캘린더
  ok(weekToDateString(DEFAULT_START_DATE, 1) === '2026. 11. 28', `1주차 = 2026. 11. 28 (${weekToDateString(DEFAULT_START_DATE, 1)})`);
  ok(weekToDateString(DEFAULT_START_DATE, 2) === '2026. 12. 05', '2주차 = 2026. 12. 05');
  ok(weekToDateString(DEFAULT_START_DATE, 6) === '2027. 01. 02', '6주차 = 2027. 01. 02 (해 넘김)');
  ok(weekLabel({ startDate: DEFAULT_START_DATE }, 1) === '2026. 11. 28 · 1주차', '날짜 · 주차 표기');

  // 대회 등급: 카드 크기와 슬롯 가중치 합 1.0
  ok(TIER_CARD.NUMBERED_PPV.size === 10 && TIER_CARD.NUMBERED_PPV.prelims === 5, 'PPV = 메인 5 + 프릴림 5');
  ok(TIER_CARD.FIGHT_NIGHT.size === 8 && TIER_CARD.FIGHT_NIGHT.prelims === 3, '파이트 나이트 = 메인 5 + 프릴림 3');
  for (const tier of ['NUMBERED_PPV', 'FIGHT_NIGHT'] as const) {
    const orders = Array.from({ length: TIER_CARD[tier].size }, (_, i) => i);
    const sum = orders.reduce((acc, o) => acc + slotWeight(o === 0 ? 'MAIN_EVENT' : o === 1 ? 'CO_MAIN_EVENT' : o < 5 ? 'MAIN_CARD' : 'PRELIM', tier), 0);
    ok(Math.abs(sum - 1) < 1e-9, `${tier} 슬롯 가중치 합 1.0 (${sum})`);
  }
  ok(SLOT_WEIGHT.MAIN_EVENT === 0.35 && SLOT_WEIGHT.CO_MAIN_EVENT === 0.2, '메인 35% · 코메인 20%');
  let g = createNewGame(77, loadBuiltinRoster('ufc-lw'));
  const venue = g.venues[1];
  const fnRev = calculateRevenue(60, g.promotion, venue, 60, venue.baseTicketPrice, 'FIGHT_NIGHT');
  const ppvRev = calculateRevenue(60, g.promotion, venue, 60, venue.baseTicketPrice, 'NUMBERED_PPV');
  ok(fnRev.ppv === 0 && fnRev.broadcast! >= FINANCE_CONFIG.broadcastMin && fnRev.broadcast! <= FINANCE_CONFIG.broadcastMax, `파이트 나이트: PPV 없음, 중계권료 $${fnRev.broadcast}`);
  ok(ppvRev.ppv > 0 && !ppvRev.broadcast, 'PPV: PPV 수익, 중계권료 없음');
  const big = [...g.venues].sort((x, y) => y.capacity - x.capacity)[0];
  let threw = false;
  try {
    createEvent({ ...g, promotion: { ...g.promotion, prestige: 100 } }, { venueId: big.id, week: 10, tier: 'FIGHT_NIGHT' });
  } catch {
    threw = true;
  }
  ok(threw || big.capacity <= 15_000, '파이트 나이트는 대형 경기장 불가');

  // 다중 대회 계획표 + 대회명 번호
  g = createEvent(g, { venueId: venue.id, week: 8, tier: 'NUMBERED_PPV' });
  g = createEvent(g, { venueId: venue.id, week: 12, tier: 'FIGHT_NIGHT' });
  g = createEvent(g, { venueId: venue.id, week: 16, tier: 'NUMBERED_PPV' });
  ok(g.upcomingEvents.length === 3 && g.upcomingEvents.map((e) => e.week).join() === '8,12,16', '여러 대회 동시 계획 (주차순)');
  const names = g.upcomingEvents.map((e) => e.name);
  ok(new Set(names).size === names.length && names[2] === `${g.promotion.shortName} 2`, `대회명 중복 없음 (${names.join(', ')})`);
  ok(defaultEventName(g, 'FIGHT_NIGHT') === `${g.promotion.shortName} Fight Night 2`, '파이트 나이트 번호');

  // 출전 간격: 시작 시 -18~-2주 전 마지막 경기, 회복 중이면 정상 편성 불가
  const active = signedFighters(g).filter((f) => f.status === 'ACTIVE');
  ok(active.every((f) => f.lastFightWeek !== null && f.lastFightWeek >= -18 && f.lastFightWeek <= -2), '시작 시 마지막 경기 -18~-2주');
  const resting = active.find((f) => getNextAvailableWeek(f, g.fightHistory) > 8);
  const ev8 = g.upcomingEvents[0];
  const why = resting ? unavailableReason(g, ev8, resting.id) : null;
  ok(why?.startsWith('회복/캠프 중'), `회복 중 선수는 출전 불가 (${why})`);
  for (let i = 0; i < 200; i++) {
    const nrm = restWeeksAfter(`f${i}`, { week: 10, winnerId: 'x', method: 'DECISION', qualityScore: 50 }, 10);
    const ko = restWeeksAfter(`f${i}`, { week: 10, winnerId: 'x', method: 'KO_TKO', qualityScore: 50 }, 10);
    const war = restWeeksAfter('x', { week: 10 + i, winnerId: 'x', method: 'DECISION', qualityScore: 85 }, 10 + i);
    ok(nrm >= 9 && nrm <= 12 && ko >= 14 && ko <= 16 && war >= 14 && war <= 16, '휴식 9~12주 / KO 패·혈전 14~16주');
  }
  const f0 = { ...active[0], lastFightWeek: 5 };
  ok(!canTakeShortNotice(f0, 7) && canTakeShortNotice(f0, 8), '긴급 대체는 마지막 경기 3주 후부터');

  // 장기 미출전: 24주 이상 → 사기 하락 + 불만 메일
  let idle = createNewGame(78, loadBuiltinRoster('ufc-lw'));
  const lazy = signedFighters(idle).find((f) => f.status === 'ACTIVE' && f.rank !== 0)!;
  idle = { ...idle, fighters: { ...idle.fighters, [lazy.id]: { ...lazy, lastFightWeek: -22, morale: 70 } } };
  for (let i = 0; i < 4; i++) idle = nextWeek(idle);
  ok(idle.fighters[lazy.id].morale < 70, `24주+ 미출전 사기 하락 (70 → ${idle.fighters[lazy.id].morale})`);
  ok(idle.inbox.some((m) => m.category === 'AGENT_DEMAND' && m.relatedFighterIds.includes(lazy.id)), '장기 미출전 불만 메일');

  // 경기 요청함
  let rq = createNewGame(79, loadBuiltinRoster('ufc-lw'));
  rq = createEvent(rq, { venueId: venue.id, week: 10, tier: 'NUMBERED_PPV' });
  rq = createEvent(rq, { venueId: venue.id, week: 14, tier: 'FIGHT_NIGHT' });
  rq = nextWeek(rq);
  const reqs = rq.boutRequests.filter((x) => x.status === 'PENDING');
  ok(reqs.length >= REQUEST_CONFIG.perWeek[0] && reqs.length <= REQUEST_CONFIG.perWeek[1], `주간 경기 요청 2~4건 (${reqs.length}건)`);
  ok(reqs.every((x) => rq.fighters[x.fighterId].rank !== 0 && rq.upcomingEvents.some((e) => e.id === x.targetEventId)), '요청은 계획된 대회 대상 (챔피언 제외)');
  ok(reqs.every((x) => !x.targetOpponentId || !haveFought(rq.fightHistory, x.fighterId, x.targetOpponentId)), '지목 상대는 미대결 선수');
  ok(reqs.every((x) => x.message && !BAD.test(x.message)), '요청 메시지 치환 완료');
  const acc = reqs[0];
  const moraleBefore = rq.fighters[acc.fighterId].morale;
  const hypeBefore = rq.upcomingEvents.find((e) => e.id === acc.targetEventId)!.hype.total;
  const ra = acceptBoutRequest(rq, acc.id);
  const placed = ra.upcomingEvents.find((e) => e.id === acc.targetEventId)!;
  const bout = placed.bouts.find((b) => b.fighterAId === acc.fighterId || b.fighterBId === acc.fighterId);
  ok(bout && bout.requestBonus === REQUEST_CONFIG.acceptHype && bout.order >= 2, '수락 → 빈 슬롯 배치 + Hype 보너스');
  ok(Math.abs(ra.fighters[acc.fighterId].morale - Math.min(100, moraleBefore + REQUEST_CONFIG.acceptMorale)) < 0.01, '수락 사기 +6');
  ok((placed.hype.requests ?? 0) > 0 && placed.hype.total > hypeBefore, `Hype 상승 (${hypeBefore} → ${placed.hype.total})`);
  ok(ra.boutRequests.find((x) => x.id === acc.id)!.status === 'ACCEPTED', '수락 상태');
  if (reqs[1]) {
    const m0 = rq.fighters[reqs[1].fighterId].morale;
    const rd = declineBoutRequest(rq, reqs[1].id);
    ok(Math.abs(rd.fighters[reqs[1].fighterId].morale - Math.max(0, m0 + REQUEST_CONFIG.declineMorale)) < 0.01 && rd.boutRequests.find((x) => x.id === reqs[1].id)!.status === 'DECLINED', '거절 사기 -4');
  }
  const reqTypes = new Set<string>();
  for (let i = 0; i < 6; i++) {
    rq = nextWeek(rq);
    for (const x of rq.boutRequests) reqTypes.add(x.requestType);
  }
  ok(generateBoutRequests !== undefined, '요청 생성기');
  console.log(`  경기 요청 유형: ${[...reqTypes].join(', ')} · 누적 ${rq.boutRequests.length}건`);

  // 재대결 페널티 (50주) + 예외 (타이틀전 무승부·스플릿)
  const [a, b] = rankedList(g).filter((f) => f.rank !== 0);
  const hist = (over: Partial<FightHistoryEntry>): FightHistoryEntry[] => [
    { eventId: 'e', boutId: 'x', week: 1, fighterAId: a.id, fighterBId: b.id, winnerId: a.id, method: 'DECISION', endRound: 3, isTitleFight: false, qualityScore: 60, decisionType: 'UNANIMOUS', ...over },
  ];
  ok(rematchInfo(hist({}), a.id, b.id, 30)?.penalty === REMATCH_CONFIG.hypePenalty, '50주 안 재대결 Hype -18');
  ok(rematchInfo(hist({}), a.id, b.id, 52) === null, '50주 지나면 페널티 없음');
  ok(rematchInfo(hist({ isTitleFight: true, decisionType: 'SPLIT' }), a.id, b.id, 30)?.penalty === 0, '타이틀전 스플릿 판정 재대결 예외');
  ok(rematchInfo(hist({ isTitleFight: true, method: 'DRAW', winnerId: null }), a.id, b.id, 30)?.penalty === 0, '타이틀전 무승부 재대결 예외');
  let rg: GameState = { ...g, fightHistory: hist({ week: g.currentWeek }) };
  rg = { ...rg, fighters: { ...rg.fighters, [a.id]: { ...a, lastFightWeek: -30 }, [b.id]: { ...b, lastFightWeek: -30 } } };
  const evId = rg.upcomingEvents[2].id;
  rg = setBout(rg, evId, 2, a.id, b.id);
  const rev = rg.upcomingEvents.find((e) => e.id === evId)!;
  ok(rev.bouts[0].rematchPenalty === REMATCH_CONFIG.hypePenalty, '편성 시 재대결 페널티 기록');
  ok(calculateEventHype(rev, rg.fighters).penalties > 0, '대회 Hype 감점 반영');

  // 콜아웃: 이미 싸운 상대 제외, ① 1~4계단 위 랭커
  const caller = rankedList(g).find((f) => f.rank === 8)!;
  const up = rankedList(g).filter((f) => f.rank !== null && f.rank >= 4 && f.rank <= 7);
  const fought: FightHistoryEntry[] = up.slice(0, 2).map((o, i) => ({ ...hist({})[0], boutId: `c${i}`, fighterAId: caller.id, fighterBId: o.id, winnerId: caller.id }));
  const pick = pickCalloutTarget(caller, g.fighters, fought)!;
  ok(pick.reason === 'RANK_UP' && pick.target.rank! >= 4 && pick.target.rank! <= 7, `콜아웃 ① 1~4계단 위 (${pick.target.nameKo} ${pick.target.rank}위)`);
  ok(!fought.some((h) => h.fighterBId === pick.target.id), '콜아웃은 이미 싸운 상대 제외');
  const allUp = up.map((o, i) => ({ ...hist({})[0], boutId: `d${i}`, fighterAId: caller.id, fighterBId: o.id }));
  const pick2 = pickCalloutTarget(caller, g.fighters, allUp);
  ok(!pick2 || (pick2.reason !== 'RANK_UP' && !haveFought(allUp, caller.id, pick2.target.id)), `위 랭커와 모두 싸웠으면 ②외부 스타/③라이벌 (${pick2?.reason})`);

  // 파이트 나이트 전체 흐름: 8경기 편성 → 경기
  let n = createNewGame(80, loadBuiltinRoster('ufc-lw'));
  n = bookCard(n, n.currentWeek + 12, 'FIGHT_NIGHT');
  const fe = activeEvent(n)!;
  ok(fe.bouts.length === 8, `파이트 나이트 8경기 (${fe.bouts.length})`);
  n = announceEvent(n, fe.id);
  n = { ...n, currentWeek: fe.week };
  n = startFightNight(n, fe.id);
  ok(n.upcomingEvents[0].bouts.filter((x) => x.result).length === 8, '8경기 모두 결과');
}

// ─── 6. 스태프·매치메이커 추천·뉴스·필수 응답·긴급 대체·어워드 ───────────
{
  // 스태프
  let g = createNewGame(90, loadBuiltinRoster('ufc-lw'));
  ok(g.staff.length === 1 && g.staff[0].role === 'MATCHMAKER', '시작 스태프: 신예 매치메이커 1명');
  ok(STAFF_ROLES.every((r) => g.staffPool.filter((x) => x.role === r).length >= 3), '보직별 후보 3~4명');
  ok([...g.staff, ...g.staffPool].every((m) => Object.values(m.attributes).every((v) => v >= 1 && v <= 20)), '스태프 능력치 1~20');
  const funds0 = g.promotion.funds;
  g = hireStaff(g, 'st-cbo-fiske');
  ok(staffOf(g, 'CBO')?.id === 'st-cbo-fiske' && Math.round(funds0 - g.promotion.funds) === 12_000 * STAFF_CONFIG.signingWeeks, 'CBO 고용 + 계약금');
  const eff = staffEffects(g);
  ok(eff.contractDiscount > 0.1 && eff.sponsorBonus > 0.1, `CBO 효과: 재계약 할인 ${eff.contractDiscount}, 스폰서 +${eff.sponsorBonus}`);
  const ranked = rankedList(g).find((f) => f.rank === 3)!;
  ok(negotiationDemand(ranked, eff.contractDiscount).fightMoney! < negotiationDemand(ranked).fightMoney!, 'CBO 할인으로 요구 파이트머니 감소');
  // 언랭커 자동 위임
  g = setAutoDelegate(g, true);
  const nr = signedFighters(g).find((f) => f.rank === null && f.status === 'ACTIVE')!;
  const rk = signedFighters(g).find((f) => f.rank !== null && f.rank > 0 && f.status === 'ACTIVE')!;
  const neg = structuredClone(g);
  neg.fighters[nr.id].contract.fightsRemaining = 0;
  neg.fighters[rk.id].contract.fightsRemaining = 0;
  startPendingNegotiations(neg);
  ok(neg.fighters[nr.id].status === 'ACTIVE' && neg.fighters[nr.id].contract.fightsRemaining === 4, '언랭커 재계약 CBO 자동 위임');
  ok(neg.inbox.some((m) => m.category === 'STAFF' && m.title.includes('[자동 위임]') && !m.choices), '자동 위임 보고 (응답 불필요)');
  ok(neg.fighters[rk.id].status === 'NEGOTIATING' && pendingDecisions(neg).some((m) => m.relatedFighterIds.includes(rk.id)), '랭커는 직접 협상');
  // 필수 응답: 결정 안 한 메시지가 있으면 주간 진행 불가
  let blocked = false;
  try {
    advanceWeek(neg);
  } catch (e) {
    blocked = /응답이 필요한 메시지/.test((e as Error).message);
  }
  ok(blocked, '필수 응답 메시지가 있으면 advanceWeek 차단');
  ok(nextWeek(neg).currentWeek === neg.currentWeek + 1, '응답 후 주간 진행');
  // 주급·해고
  const w = nextWeek(g);
  ok(w.ledger.some((l) => l.category === 'STAFF_SALARY' && l.description.startsWith('스태프 주급') && l.amount === -(3_000 + 12_000)), '스태프 주급 지급');
  const fired = fireStaff(g, 'st-cbo-fiske');
  ok(!staffOf(fired, 'CBO') && fired.staffPool.some((x) => x.id === 'st-cbo-fiske') && fired.promotion.funds < g.promotion.funds, '해고 + 위약금');
  // 계약 만료 4주 전 재계약 메일
  let ct = structuredClone(g);
  ct.staff.find((x) => x.role === 'CBO')!.contractWeeks = STAFF_CONFIG.renewalNoticeWeeks + 1;
  ct = nextWeek(ct);
  ok(ct.inbox.some((m) => m.category === 'STAFF' && m.choices?.some((c) => c.id === 'renew')), '스태프 계약 만료 전 재계약 메일');
  // PI 감독: 성장 배수·회복 단축
  g = hireStaff(hireStaff(g, 'st-pi-brennan'), 'st-sc-sokolov');
  const e2 = staffEffects(g);
  ok(e2.growthMult > 1.3 && e2.recoveryCut > 0.2, `PI 감독: 성장 x${e2.growthMult}, 회복 -${Math.round(e2.recoveryCut * 100)}%`);
  const young = signedFighters(g).filter((f) => f.age <= 25 && f.potential - overallRating(f.stats) > 1.5)[0];
  if (young) {
    const grow = (mult: number) => {
      let f = young;
      const rng = createRng(5);
      for (let i = 0; i < 52; i++) f = weeklyTraining(f, rng, mult).fighter;
      return overallRating(f.stats);
    };
    ok(grow(e2.growthMult) >= grow(1), `PI 감독 육성 보너스 (${grow(1).toFixed(2)} → ${grow(e2.growthMult).toFixed(2)})`);
  }
  const inj = structuredClone(g);
  inj.fighters[rk.id].injury = { description: 'x', weeksOut: 10, sinceWeek: inj.currentWeek };
  applyMedicalCare(inj, rk.id);
  ok(inj.fighters[rk.id].injury!.weeksOut < 10, `메디컬 회복 단축 (10 → ${inj.fighters[rk.id].injury!.weeksOut}주)`);
  // 수석 스카우트: 비용 할인·유망주 추가
  ok(scoutingCost(g, 15_000) < 15_000 * 0.6, `스카우팅 비용 할인 ($15,000 → $${scoutingCost(g, 15_000)})`);
  const fa0 = g.freeAgentIds.length;
  let sc = { ...g, currentWeek: 11 };
  sc = nextWeek(sc);
  ok(sc.freeAgentIds.length - fa0 >= 3, `스카우트 15+: 컨텐더 시리즈 유망주 3~4명 (${sc.freeAgentIds.length - fa0}명)`);

  // 매치메이커: 일정 추천 → 생성
  let m = createNewGame(91, loadBuiltinRoster('ufc-lw'));
  const rec = recommendSchedule(m);
  ok(!('error' in rec) && rec.reasons.length >= 3, `대회 일정 추천 (${'error' in rec ? rec.error : `${rec.tier} ${rec.week}주차`})`);
  m = applyScheduleRecommendation(m);
  const recEv = m.upcomingEvents[0];
  ok(recEv && !('error' in rec) && recEv.week === rec.week && recEv.tier === rec.tier, '추천 일정으로 대회 생성');
  if (!('error' in rec) && rec.titleFight) ok(recEv.bouts[0]?.isTitleFight, 'PPV 추천은 타이틀전 메인 이벤트 자동 배정');
  // 슬롯별 매치 추천 3종
  const t0 = Date.now();
  const recs = recommendMatches(m, recEv.id, 2);
  const ms = Date.now() - t0;
  ok(recs.length === 3 && new Set(recs.map((r) => r.kind)).size === 3, `매치 추천 3종 (${recs.map((r) => r.kind).join(',')})`);
  ok(new Set(recs.map((r) => [r.aId, r.bId].sort().join())).size === 3, '추천 대진 중복 없음');
  for (const r of recs) {
    ok(!rematchInfo(m.fightHistory, r.aId, r.bId, recEv.week)?.penalty, '추천은 재대결 아님');
    ok(r.winProbA >= 0 && r.winProbA <= 1 && r.reason.length > 0, '추천 사유·승률');
    const applied = setBout(m, recEv.id, 2, r.aId, r.bId);
    ok(findEvent(applied, recEv.id)!.hype.total === r.eventHypeAfter, '추천 적용 시 예상 Hype 일치');
  }
  const prot = recs.find((r) => r.kind === 'PROTECT');
  if (prot) ok(prot.winProbA >= 0.45, `보호 육성: 유망주 승률 ${Math.round(prot.winProbA * 100)}%`);
  console.log(`  매치 추천 ${ms}ms: ${recs.map((r) => `[${MATCH_REC_KO[r.kind]}] ${m.fighters[r.aId].nameKo} vs ${m.fighters[r.bId].nameKo} (${r.reason})`).join(' / ')}`);
  // 빈 슬롯 자동 편성 프리셋 3종
  for (const preset of ['RANKING', 'STAR_POWER', 'PROSPECTS'] as const) {
    const r = autoFillCard(m, recEv.id, preset);
    const fe = findEvent(r.state, recEv.id)!;
    ok(fe.bouts.length === cardSize(fe.tier) && validateEvent(r.state, fe).length === 0, `자동 편성 ${preset}: ${fe.bouts.length}경기, 검증 통과`);
    ok(fe.bouts.every((b) => !b.rematchPenalty), `자동 편성 ${preset}: 재대결 없음`);
    if (preset === 'RANKING') ok(fe.bouts[0].isTitleFight, '정석 랭킹순: 메인은 타이틀전');
  }
  // 매치메이커 판단 편성 (슬롯 위치별 추천안)
  {
    const t1 = Date.now();
    const r = autoFillCard(m, recEv.id, 'MATCHMAKER');
    const fe = findEvent(r.state, recEv.id)!;
    ok(fe.bouts.length === cardSize(fe.tier) && validateEvent(r.state, fe).length === 0, `자동 편성 MATCHMAKER: ${fe.bouts.length}경기, 검증 통과 (${Date.now() - t1}ms)`);
    ok(fe.bouts.every((b) => !b.rematchPenalty), '자동 편성 MATCHMAKER: 재대결 없음');
    ok((r.notes ?? []).filter((n) => n.kind).length >= Math.ceil(r.filled / 2), `매치메이커 추천안 사용 ${(r.notes ?? []).filter((n) => n.kind).length}/${r.filled}`);
  }
  // 대회 통째로 위임
  {
    const g0 = createNewGame(93, loadBuiltinRoster('ufc-lw'));
    const inbox0 = g0.inbox.length;
    const d = delegateWholeEvent(g0);
    const de = findEvent(d.state, d.eventId)!;
    ok(d.state.upcomingEvents.length === g0.upcomingEvents.length + 1, '위임: 대회 1개 생성');
    ok(d.announced ? de.status === 'ANNOUNCED' && de.bouts.length === d.size : de.status === 'PLANNING', `위임: ${d.announced ? '전 경기 편성·확정' : `편성 ${de.bouts.length}/${d.size}`}`);
    const report = d.state.inbox.find((x) => x.title.startsWith('[대회 위임]'));
    ok(d.state.inbox.length > inbox0 && Boolean(report) && report!.body.includes('메인 이벤트') && !/undefined|NaN/.test(report!.body), '위임: 받은편지함 보고서');
    const d2 = delegateWholeEvent(g0, { announce: false });
    ok(findEvent(d2.state, d2.eventId)!.status === 'PLANNING', '위임(확정 제외): 편성 중 상태 유지');
    const noMm = fireStaff(g0, staffOf(g0, 'MATCHMAKER')!.id);
    let threw = false;
    try {
      delegateWholeEvent(noMm);
    } catch {
      threw = true;
    }
    ok(threw, '매치메이커 없으면 위임 불가');
    console.log(`  위임 보고서: ${report?.title}`);
  }

  // 긴급 대체 후보 3인
  let fw = createNewGame(92, loadBuiltinRoster('ufc-lw'));
  fw = bookCard(fw, fw.currentWeek + 12);
  const fev = activeEvent(fw)!;
  const target = fev.bouts[3];
  const reps = emergencyReplacements(fw, fev, target, target.fighterAId);
  ok(reps.length === 3, `긴급 대체 후보 3명 (${reps.length})`);
  const card = new Set(fev.bouts.flatMap((b) => [b.fighterAId, b.fighterBId]));
  ok(reps.every((o) => !card.has(o.fighter.id) && o.fighter.rank !== 0), '대체 후보는 이 카드 밖 선수');
  ok(reps.every((o) => /^긴급 대체 투입: .+ \((#\d+|NR) · 예상 Hype [+-]\d+\)$/.test(replacementLabel(o))), `버튼 문구 (${reps[0] && replacementLabel(reps[0])})`);

  // 어워드 (가상 기록으로 선정 규칙 확인)
  const aw = structuredClone(fw);
  const [p1, p2, p3] = rankedList(aw).filter((f) => f.rank !== 0);
  const H = (o: Partial<FightHistoryEntry>): FightHistoryEntry => ({ eventId: 'e', boutId: 'b', week: 10, fighterAId: p1.id, fighterBId: p2.id, winnerId: p1.id, method: 'DECISION', endRound: 3, isTitleFight: false, qualityScore: 60, ...o });
  aw.fightHistory = [
    H({ boutId: 'b1', qualityScore: 95 }),
    H({ boutId: 'b2', fighterBId: p3.id, method: 'KO_TKO', endRound: 1, endTimeSec: 12 }),
    H({ boutId: 'b3', fighterAId: p3.id, fighterBId: p2.id, winnerId: p3.id, upsetScore: 14 }),
  ];
  const picks = pickAwards(aw, 1, 52);
  const kinds = Object.fromEntries(picks.map((x) => [x.kind, x]));
  ok(kinds.FIGHTER?.fighterIds[0] === p1.id && kinds.FIGHT?.boutId === 'b1' && kinds.FINISH?.boutId === 'b2' && kinds.UPSET?.boutId === 'b3', '어워드 4부문 선정');
  const awd = { ...aw, currentWeek: 53 };
  const popBefore = awd.fighters[p1.id].popularity;
  const prestigeBefore = awd.promotion.prestige;
  yearEndAwards(awd);
  ok(awd.awards.length === 1 && awd.awards[0].entries.length === 4, '53주차 어워드 기록');
  ok(awd.fighters[p1.id].popularity === Math.min(100, popBefore + 5) && Math.abs(awd.promotion.prestige - Math.min(100, prestigeBefore + 2)) < 0.01, '수상자 인기도 +5, 평판 +2');
  ok(awd.news.some((n) => n.category === 'AWARDS') && awd.inbox.some((x) => x.category === 'AWARDS'), '어워드 뉴스·받은편지함 공지');
}

// ─── 7. 국면 엔진 생중계·즉석 보너스·아키타입·협상 테이블·파이트 위크 ───────────
{
  // 7-1. 라이브 배당률 표기
  ok(americanOdds(220 / 320) === '-220' && americanOdds(100 / 290) === '+190', `배당률 표기 (${americanOdds(220 / 320)}, ${americanOdds(100 / 290)})`);

  // 7-2. 대회 생중계 + 즉석 피니시 보너스
  let g = createNewGame(301, loadBuiltinRoster('ufc-lw'));
  g = bookCard(g);
  const ev0 = activeEvent(g)!;
  g = announceEvent(g, ev0.id);
  while (g.currentWeek < ev0.week) g = nextWeek(g);
  g = startFightNight(g, ev0.id);
  const live = findEvent(g, ev0.id)!;
  const mains = live.bouts.filter((b) => b.result && b.slot !== 'PRELIM').sort((a, b) => b.order - a.order);
  const prelims = live.bouts.filter((b) => b.result && b.slot === 'PRELIM');
  const mom = arenaMomentum(live.hype.total, prelims, mains, 0, 10);
  ok(mom.now >= 0 && mom.now <= 100 && mom.lowInBout <= mom.now + 100, `관중 열기 범위 (${mom.now})`);
  ok(mains.every((b) => b.result!.turnLogs!.some((l) => l.snap) && b.result!.preFightProbA !== undefined), '메인 카드 국면 스냅샷·오프닝 배당');
  const first = mains[0];
  const before = JSON.stringify(first.result!.turnLogs!.filter((l) => l.round < 2));
  const lb = declareFinishBonus(g, live.id, first.id, 2);
  const lbEv = findEvent(lb, live.id)!;
  const after = lbEv.bouts.find((b) => b.id === first.id)!;
  ok(lbEv.liveFinishBonus && lbEv.liveFinishBonus.coveredBoutIds.length >= mains.length - 1, `즉석 보너스 적용 경기 ${lbEv.liveFinishBonus?.coveredBoutIds.length}`);
  if (first.result!.endRound >= 2) ok(JSON.stringify(after.result!.turnLogs!.filter((l) => l.round < 2)) === before, '이미 본 라운드는 그대로 재현');
  ok(lbEv.bouts.filter((b) => lbEv.liveFinishBonus!.coveredBoutIds.includes(b.id)).every((b) => b.commentary), '보너스 경기 템플릿 중계 재생성');
  let twice = false;
  try {
    declareFinishBonus(lb, live.id, first.id, 2);
  } catch {
    twice = true;
  }
  ok(twice, '즉석 보너스는 대회당 1회');
  const fundsBefore = lb.promotion.funds;
  const fin = finalizeFightNight(lb, live.id);
  const bonusLedger = fin.ledger.filter((l) => l.description.includes('즉석 피니시 보너스'));
  const finishes = lbEv.bouts.filter((b) => lbEv.liveFinishBonus!.coveredBoutIds.includes(b.id) && (b.result?.method === 'KO_TKO' || b.result?.method === 'SUBMISSION')).length;
  ok(bonusLedger.length === finishes && bonusLedger.every((l) => l.amount === -50_000), `피니시 ${finishes}건 → 보너스 지급 ${bonusLedger.length}건`);
  ok(Number.isFinite(fin.promotion.funds - fundsBefore), '정산 완료');

  // 7-3. 매치업 아키타입 & 상성 위험
  const m = createNewGame(302, loadBuiltinRoster('ufc-lw'));
  const ranked = rankedList(m);
  const champ = ranked.find((f) => f.rank === 0)!;
  const top = ranked.filter((f) => f.rank !== null && f.rank >= 1 && f.rank <= 4);
  ok(classifyMatchup(champ, top[0]).archetype === 'TITLE_FIGHT', '챔피언전 = 타이틀전');
  const [x1, x2] = [structuredClone(top[0]), structuredClone(top[1])];
  x1.record.streak = 3;
  x2.record.streak = 2;
  x1.rivalries[x2.id] = 0;
  x2.rivalries[x1.id] = 0;
  ok(classifyMatchup(x1, x2).archetype === 'TITLE_ELIMINATOR', '연승 중 톱4끼리 = 도전자 결정전');
  x1.rivalries[x2.id] = 75;
  ok(classifyMatchup(x1, x2).archetype === 'GRUDGE_MATCH', '라이벌리 60+ = 악연 매치');
  const c1 = structuredClone(ranked.find((f) => f.rank === 6)!);
  const c2 = structuredClone(ranked.find((f) => f.rank === 8)!);
  c1.record.streak = -1;
  c2.record.streak = -2;
  c1.rivalries[c2.id] = 0;
  c2.rivalries[c1.id] = 0;
  ok(classifyMatchup(c1, c2).archetype === 'CROSSROADS_FIGHT', '직전 패배 상위 랭커끼리 = 갈림길');
  const vet = structuredClone(ranked.find((f) => f.rank === 13)!);
  vet.age = Math.max(vet.age, 32);
  const riser = structuredClone(Object.values(m.fighters).find((f) => f.rank === null && f.status === 'ACTIVE')!);
  riser.record.streak = 4;
  riser.rivalries[vet.id] = 0;
  vet.rivalries[riser.id] = 0;
  ok(classifyMatchup(riser, vet).archetype === 'GATEKEEPER_TEST', '3연승+ 신예 vs 10~15위 베테랑 = 게이트키퍼');
  const boxer = Object.values(m.fighters).find((f) => f.origin === 'CROSSOVER_BOXING');
  if (boxer) {
    const b2 = structuredClone(boxer);
    b2.stats.grappling.takedownDefense = 4;
    const wrestler = structuredClone([...Object.values(m.fighters)].sort((p, q) => q.stats.grappling.takedownOffense - p.stats.grappling.takedownOffense)[0]);
    wrestler.stats.grappling.takedownOffense = Math.max(wrestler.stats.grappling.takedownOffense, 15);
    const th = matchupThreats(b2, wrestler);
    ok(th.some((t) => t.kind === 'TAKEDOWN' && t.victimId === b2.id), `크로스오버 복서 상성 경고 (${th.map((t) => t.text).join(', ')})`);
  }
  // 보호 육성 추천은 상성 위험 대진을 내지 않음
  let mm = applyScheduleRecommendation(m);
  const mev = mm.upcomingEvents[0];
  for (const order of [2, 5, 7]) {
    for (const r of recommendMatches(mm, mev.id, order)) {
      ok(r.archetype === null || ARCHETYPE_INFO[r.archetype] !== undefined, '추천 아키타입');
      if (r.kind === 'PROTECT') ok(r.threats.length === 0 || !matchupThreats(mm.fighters[r.aId], mm.fighters[r.bId]).some((t) => t.victimId === r.aId), '보호 육성: 보호 대상 상성 위험 없음');
    }
  }
  mm = autoFillCard(mm, mev.id, 'PROSPECTS').state;
  ok(findEvent(mm, mev.id)!.bouts.length > 0, '아키타입 반영 자동 편성');

  // 7-4. 계약 협상 테이블
  let n = createNewGame(303, loadBuiltinRoster('ufc-lw'));
  const target = rankedList(n).find((f) => f.rank !== null && f.rank >= 3)!;
  n.fighters[target.id].contract.fightsRemaining = 0;
  n = structuredClone(n);
  startPendingNegotiations(n);
  const nf = n.fighters[target.id];
  ok(nf.status === 'NEGOTIATING', '계약 소진 → 협상 중');
  const ask = negotiationAsk(n, nf, 'RENEWAL');
  const low = negotiationSatisfaction(n, nf, { ...ask, fightMoney: ask.fightMoney * 0.7, winBonus: ask.winBonus * 0.7 }, 'RENEWAL');
  const mid = negotiationSatisfaction(n, nf, ask, 'RENEWAL');
  const high = negotiationSatisfaction(n, nf, { ...ask, fightMoney: ask.fightMoney * 1.3, winBonus: ask.winBonus * 1.3 }, 'RENEWAL');
  ok(low.chance < mid.chance && mid.chance < high.chance, `만족도 단조 증가 (${low.gauge} < ${mid.gauge} < ${high.gauge})`);
  const lessGuarantee = negotiationSatisfaction(n, nf, { ...ask, mainCardGuarantee: 0 }, 'RENEWAL');
  if (ask.mainCardGuarantee > 0) ok(lessGuarantee.chance < mid.chance, '메인 카드 보장 축소 시 만족도 하락');
  // 거절만 나오는 조건으로 3번 → FA
  let fail = n;
  let ended = false;
  for (let i = 0; i < 3 && !ended; i++) {
    const r = submitNegotiation(fail, target.id, { fightMoney: 1000, winBonus: 1000, ppvSharePercent: 0, mainCardGuarantee: 0 }, 'RENEWAL');
    ok(!r.accepted, '헐값 제시는 거절');
    fail = r.state;
    ended = r.ended;
  }
  ok(ended && fail.fighters[target.id].status === 'FREE_AGENT', '3회 결렬 → FA 시장행');
  ok(fail.inbox.some((x) => x.resolvedChoiceId === 'negotiation_failed'), '협상 메일 결렬 처리 (필수 응답 해제)');
  // 후한 조건 → 타결
  let deal = n;
  let accepted = false;
  for (let i = 0; i < 3 && !accepted; i++) {
    const r = submitNegotiation(deal, target.id, { ...ask, fightMoney: ask.fightMoney * 1.6, winBonus: ask.winBonus * 1.6, ppvSharePercent: ask.ppvSharePercent + 3, mainCardGuarantee: 4 }, 'RENEWAL');
    deal = r.state;
    accepted = r.accepted;
  }
  ok(accepted && deal.fighters[target.id].status !== 'NEGOTIATING' && deal.fighters[target.id].contract.mainCardGuarantee === 4, '후한 조건 → 재계약 타결, 메인 카드 보장 4경기');
  ok(pendingDecisions(deal).every((x) => !x.relatedFighterIds.includes(target.id)), '타결 후 협상 메일 해제');
  // 메인 카드 보장 위반
  const gs = structuredClone(deal);
  const morale0 = gs.fighters[target.id].morale;
  settleMainCardGuarantees(gs, [{ slot: 'PRELIM', fighterAId: target.id, fighterBId: champ.id, status: 'COMPLETED' }], '테스트 대회');
  ok(gs.fighters[target.id].morale === Math.max(0, morale0 - 8) && gs.inbox[0].title.includes('메인 카드 보장'), '보장 선수 프릴림 배정 → 사기 -8·항의');
  settleMainCardGuarantees(gs, [{ slot: 'MAIN_CARD', fighterAId: target.id, fighterBId: champ.id, status: 'COMPLETED' }], '테스트 대회');
  ok(gs.fighters[target.id].contract.mainCardGuarantee === 3, '메인 카드 출전 시 보장 1경기 차감');
  // FA 영입 협상
  const fa = n.freeAgentIds.map((id) => n.fighters[id]).find((f) => f.contract.signingBonus <= n.promotion.funds)!;
  let sg = n;
  let signed = false;
  for (let i = 0; i < 3 && !signed; i++) {
    const r = submitNegotiation(sg, fa.id, { ...negotiationAsk(sg, fa, 'FREE_AGENT'), fightMoney: fa.contract.fightMoney * 1.5, winBonus: fa.contract.winBonus * 1.5, mainCardGuarantee: 4 }, 'FREE_AGENT');
    sg = r.state;
    signed = r.accepted;
  }
  ok(signed && sg.fighters[fa.id].status === 'ACTIVE' && !sg.freeAgentIds.includes(fa.id), `FA 협상 영입 (${fa.nameKo})`);

  // 7-5. 파이트 위크 스테이지
  let w = createNewGame(304, loadBuiltinRoster('ufc-lw'));
  w = bookCard(w);
  const wev = activeEvent(w)!;
  w = announceEvent(w, wev.id);
  let found = false;
  for (let seed = 0; seed < 30 && !found; seed++) {
    let t = structuredClone(w);
    t.rngSeed = 1000 + seed;
    while (t.currentWeek < wev.week - 1) t = nextWeek(t);
    const te = findEvent(t, wev.id)!;
    ok(inFightWeek(t, te), '대회 1주 전 = 파이트 위크');
    const st = te.bouts.map((b) => weighInStatus(te, b, b.fighterAId, true));
    ok(st.every((x) => x in WEIGH_IN_KO), '계체 현황 표시');
    ok(te.bouts.every((b) => faceoffTension(t, te, b).value >= 0 && faceoffTension(t, te, b).value <= 100), '페이스오프 긴장도 범위');
    const cards = pendingIncidentCards(t, te);
    if (!cards.length) continue;
    found = true;
    const card = cards[0];
    ok(card.message && card.replacements.length >= 1 && card.replacements.length <= 3, `돌발 카드: 대체 후보 ${card.replacements.length}명`);
    const chosen = chooseInboxOption(t, card.message!.id, (card.replacements[0] ?? card.others[0]).id);
    ok(findEvent(chosen, wev.id)!.incidents.find((i) => i.id === card.incident.id)!.resolution !== 'PENDING', '스테이지 카드에서 즉시 교체 → 돌발 해결');
  }
  ok(found, '파이트 위크 돌발 상황 표본');
  console.log(`  즉석 보너스: 적용 ${lbEv.liveFinishBonus!.coveredBoutIds.length}경기, 피니시 ${finishes}건 · 협상 만족도 ${low.gauge}/${mid.gauge}/${high.gauge}%`);
}


console.log(`✓ 템플릿 모드 시스템 검사 ${checks}개 통과`);
