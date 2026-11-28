/**
 * 템플릿 모드 장기 플레이 시스템 검사 (API 호출 없음)
 * 1. 서사 템플릿: 미치환 변수·undefined 없음, 한 대회 안 중복 문장 없음, 상황별 문장 등장
 * 2. 미디어데이 스탠스 4종: 효과(인기도·사기·라이벌·평판·페널티 복구·난동 벌금)와 Hype 범위
 * 3~4. 3년 자동 운영: 훈련 캠프 성장/노쇠, 재계약 협상(수락·절충·포기), 컨텐더 시리즈, 은퇴
 * 실행: npm run check:systems
 */
import { loadBuiltinRoster } from '../src/data/roster';
import { createNewGame } from '../src/game/newGame';
import { activeEvent, announceEvent, createEvent, hasHypePenalty, mediaBrawlers, runMediaDay, setBout } from '../src/game/eventPlanner';
import { finalizeFightNight, startFightNight } from '../src/game/fightNight';
import { advanceWeek, eventToday } from '../src/game/weekly';
import { chooseInboxOption } from '../src/game/inbox';
import { setTrainingFocus } from '../src/game/training';
import { signFighter } from '../src/game/signing';
import { rankedList, signedFighters } from '../src/game/core';
import { calculateEventHype } from '../src/engine/financeEngine';
import { STANCE_INFO } from '../src/game/narrativeTemplates';
import { overallRating } from '../src/engine/stats';
import type { GameState, MediaStance, TrainingFocus } from '../src/types/game';

let checks = 0;
const ok = (cond: unknown, msg: string) => {
  checks++;
  if (!cond) {
    console.error('✗', msg);
    process.exit(1);
  }
};
const BAD = /\{\w+(:[^}]*)?\}|undefined|NaN|null/;

function bookCard(s: GameState, week = s.currentWeek + 3): GameState {
  let t = createEvent(s, { venueId: s.venues.filter((v) => v.prestigeRequired <= s.promotion.prestige).at(-1)!.id, week });
  const ev = activeEvent(t)!;
  const pool = rankedList(t).filter((f) => f.status === 'ACTIVE');
  for (let order = 0; order < 4 && pool.length >= 2; order++) {
    const a = pool.shift()!;
    const b = pool.shift()!;
    if (order > 0 && (a.rank === 0 || b.rank === 0)) break;
    t = setBout(t, ev.id, order, a.id, b.id);
  }
  return t;
}

// ─── 1·2. 미디어데이 스탠스 ───────────────────────────────────
for (const roster of ['ufc-lw', 'ufa-fictional'] as const) {
  let g = createNewGame(11, loadBuiltinRoster(roster));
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
    let g = createNewGame(seed, loadBuiltinRoster('ufa-fictional'));
    const villain = Object.values(g.fighters).find((f) => f.personality === 'VILLAIN' && f.status === 'ACTIVE' && f.rank !== null);
    const opp = rankedList(g).find((f) => f.id !== villain?.id && f.status === 'ACTIVE');
    if (!villain || !opp) continue;
    g = createEvent(g, { venueId: g.venues[0].id, week: g.currentWeek + 3 });
    const ev = activeEvent(g)!;
    g = setBout(g, ev.id, 0, villain.id, opp.id);
    const rest = rankedList(g).filter((f) => f.status === 'ACTIVE' && f.id !== villain.id && f.id !== opp.id);
    for (let o = 1; o < 4; o++) g = setBout(g, ev.id, o, rest[o * 2].id, rest[o * 2 + 1].id);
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
    let g = createNewGame(seed, loadBuiltinRoster(seed % 2 ? 'ufc-lw' : 'ufa-fictional'));
    // 카드를 매번 다르게: 랭킹 상위권을 섞어서 편성
    g = createEvent(g, { venueId: g.venues[0].id, week: g.currentWeek + 3 });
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
      rest.splice(2, 0, g.fighters[x.id]);
    }
    for (let o = 1; o < 4; o++) g = setBout(g, ev.id, o, rest[o * 2].id, rest[o * 2 + 1].id);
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
  while (s.currentWeek < 156 && s.gameOver !== 'BANKRUPT') {
    if (s.gameOver === 'OTT_DEAL_SIGNED') s = { ...s, gameOver: null }; // 승리 조건 달성 후에도 계속 운영해서 장기 시스템 확인
    if (!activeEvent(s)) {
      const t = bookCard(s);
      const ev = activeEvent(t)!;
      s = ev.bouts.length === 4 ? announceEvent(t, ev.id) : t;
      const e2 = activeEvent(s)!;
      if (e2.status === 'ANNOUNCED') s = runMediaDay(s, e2.id, undefined, hasHypePenalty(e2) ? 'DAMAGE_CONTROL' : (['PUSH_CHALLENGER', 'STIR_RIVALRY', 'RESPECT_TITLE'] as const)[s.pastEvents.length % 3]);
    }
    for (const m of s.inbox.filter((x) => x.choices?.length && !x.resolvedChoiceId)) {
      let pick = m.choices![0].id;
      if (m.category === 'AGENT_DEMAND' && m.choices!.some((c) => c.id === 'counter')) {
        stat.negotiations++;
        pick = ['renew', 'counter', 'release'][choiceIdx++ % 3];
        stat[pick as 'renew' | 'counter' | 'release']++;
      }
      s = chooseInboxOption(s, m.id, pick);
    }
    // 로스터가 줄면 FA 영입 (컨텐더 시리즈 유망주 우선)
    while (signedFighters(s).length < 30) {
      const fa = s.freeAgentIds
        .map((id) => s.fighters[id])
        .filter((f) => f.contract.signingBonus <= s.promotion.funds * 0.1)
        .sort((a, b) => Number(b.id.startsWith('cs')) - Number(a.id.startsWith('cs')) || overallRating(b.stats) - overallRating(a.stats))[0];
      if (!fa) break;
      s = signFighter(s, fa.id);
      if (fa.id.startsWith('cs')) signedProspects.add(fa.id);
    }
    const today = eventToday(s);
    if (today) {
      s = startFightNight(s, today.id);
      s = finalizeFightNight(s, today.id);
      stat.events++;
      continue;
    }
    s = advanceWeek(s);
    for (const id of Object.keys(s.fighters)) if (id.startsWith('cs') && !prospectStart.has(id)) prospectStart.set(id, overallRating(s.fighters[id].stats));
    for (const m of s.inbox) if (m.category === 'CONTENDER_SERIES' || m.category === 'TRAINING') seenMsgs.set(m.id, m.category);
  }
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
  const retiredAges = Object.values(s.fighters).filter((f) => f.status === 'RETIRED').map((f) => f.age);
  ok(retiredAges.every((a) => a >= 38), `은퇴는 38세 이상 (${retiredAges.join(',')})`);
  console.log(
    `  3년 운영: 소속 ${signedFighters(s).length}명 · 랭커 ${ranks.length}명 · 대회 ${stat.events}회 · 재계약 협상 ${stat.negotiations}건(수락 ${stat.renew}/절충 ${stat.counter}/포기 ${stat.release}) · 컨텐더 시리즈 ${stat.contender}회 · 유망주 ${stat.prospects}명 · 은퇴 ${stat.retired}명 · FA ${startFa}→${s.freeAgentIds.length}`,
  );
  const grown = [...signedProspects].map((id) => overallRating(s.fighters[id].stats) - prospectStart.get(id)!);
  ok(grown.length > 0 && grown.reduce((a, b) => a + b, 0) / grown.length > 0, '영입한 유망주 평균 성장');
  console.log(`  영입 유망주 ${grown.length}명 평균 OVR ${grown.length ? (grown.reduce((a, b) => a + b, 0) / grown.length >= 0 ? '+' : '') : ''}${grown.length ? (grown.reduce((a, b) => a + b, 0) / grown.length).toFixed(2) : '-'}`);
  console.log(`  OVR 변화: 26세 이하 ${young >= 0 ? '+' : ''}${young.toFixed(2)}, 34세 이상 ${old >= 0 ? '+' : ''}${old.toFixed(2)}`);
}

console.log(`✓ 템플릿 모드 시스템 검사 ${checks}개 통과`);
