/**
 * 파이트 나이트: 대회 시작(전 경기 시뮬레이션) → UI 재생 → 정산 확정
 */
import type { CommentaryResult, Fighter, GameState, ID } from '../types/game';
import { boutSeed, pickEventBonuses, SIM_CONFIG, simulateEvent, simulateFight } from '../engine/matchSimulator';
import { concludeEvent } from '../engine/financeEngine';
import { describeChanges } from '../engine/careerEngine';
import { deriveSeed } from '../engine/rng';
import { addLedger, clone, pushInbox, rankLabel, usd } from './core';
import { overallRating } from '../engine/stats';
import { applyMedicalCare, staffEffects, staffOf } from './staff';
import { newsAfterEvent } from './news';
import { findEvent, recalcEvent } from './eventPlanner';
import { isUpset, Phrasebook, templateCommentary, resultLabel } from './narrativeTemplates';
import { startPendingNegotiations } from './contracts';
import { settleMainCardGuarantees } from './negotiation';

/**
 * 대회 시작: 전 경기 시뮬레이션.
 * withTemplateCommentary=false(AI 모드)면 중계를 비워두고 AI가 채움
 */
export function startFightNight(state: GameState, eventId: ID, opts: { withTemplateCommentary?: boolean } = {}): GameState {
  const withTemplate = opts.withTemplateCommentary ?? true;
  const event = findEvent(state, eventId);
  if (!event) throw new Error('대회를 찾을 수 없습니다');
  if (event.week !== state.currentWeek) throw new Error('아직 대회 주차가 아닙니다');
  if (event.status === 'LIVE' || event.status === 'COMPLETED') return state;
  if (event.status === 'PLANNING') throw new Error('대진이 확정되지 않았습니다');

  const s = clone(state);
  const e = findEvent(s, eventId)!;
  // 결정하지 않은 돌발 변수는 경기 취소로 처리
  for (const inc of e.incidents.filter((i) => i.resolution === 'PENDING')) {
    inc.resolution = 'BOUT_CANCELLED';
    const b = e.bouts.find((x) => x.id === inc.boutId);
    if (b) b.status = 'CANCELLED';
  }
  // 부상 등으로 출전 불가가 된 선수의 경기는 취소
  for (const b of e.bouts) {
    if (b.status === 'SCHEDULED' && [b.fighterAId, b.fighterBId].some((id) => s.fighters[id].status !== 'ACTIVE')) b.status = 'CANCELLED';
  }
  recalcEvent(s, e);

  const sim = simulateEvent(e, s.fighters, deriveSeed(s.rngSeed, `event:${e.id}`), { keepTurnLogs: true });
  // 한 대회 안에서 같은 해설 문장이 반복되지 않도록 문장 장부를 공유
  const book = new Phrasebook();
  e.bouts = sim.bouts.map((b) => (b.result && withTemplate ? { ...b, commentary: templateCommentary(b, b.result, s.fighters, book, s.fightHistory) } : b));
  e.status = 'LIVE';
  return s;
}

/**
 * 프로모터 라이브 개입: [+$50,000 즉석 피니시 보너스 선언]
 * 지금 경기의 fromRound부터, 그리고 아직 시작하지 않은 메인 카드 경기 전체에 두 선수의 공격성·피니시 본능이 오릅니다.
 * 이미 지나간 라운드는 같은 시드로 그대로 재현되므로 화면에 나온 내용은 바뀌지 않습니다.
 * 보너스는 대상 경기에서 피니시가 나올 때마다 $50,000씩 정산 때 지급합니다.
 */
export function declareFinishBonus(state: GameState, eventId: ID, boutId: ID, fromRound: number, opts: { withTemplateCommentary?: boolean } = {}): GameState {
  const event = findEvent(state, eventId);
  if (!event || event.status !== 'LIVE') throw new Error('진행 중인 대회가 아닙니다');
  if (event.liveFinishBonus) throw new Error('즉석 피니시 보너스는 대회당 한 번만 선언할 수 있습니다');
  const cur = event.bouts.find((b) => b.id === boutId);
  if (!cur?.result || cur.slot === 'PRELIM') throw new Error('메인 카드 경기에서만 선언할 수 있습니다');
  const later = event.bouts.filter((b) => b.result && b.slot !== 'PRELIM' && b.order < cur.order);
  const curCovered = fromRound <= cur.rounds && cur.result.endRound >= fromRound;
  if (!curCovered && !later.length) throw new Error('보너스를 적용할 남은 라운드가 없습니다');

  const s = clone(state);
  const e = findEvent(s, eventId)!;
  const eventSeed = deriveSeed(s.rngSeed, `event:${e.id}`);
  const covered: ID[] = [];
  const resim = (b: (typeof e.bouts)[number], from: number) => {
    const r = simulateFight(b, s.fighters[b.fighterAId], s.fighters[b.fighterBId], { seed: boutSeed(eventSeed, e.id, b.id), keepTurnLogs: true, finishBonusFromRound: from });
    b.result = r;
    delete b.commentary;
    covered.push(b.id);
  };
  if (curCovered) resim(e.bouts.find((b) => b.id === boutId)!, fromRound);
  for (const b of e.bouts.filter((x) => later.some((l) => l.id === x.id))) resim(b, 1);
  e.bouts = pickEventBonuses(e.bouts, s.fighters).bouts;
  if (opts.withTemplateCommentary ?? true) {
    const book = new Phrasebook(e.bouts.flatMap((b) => b.commentary?.lines.map((l) => l.text) ?? []));
    for (const b of e.bouts) if (b.result && !b.commentary) b.commentary = templateCommentary(b, b.result, s.fighters, book, s.fightHistory);
  }
  e.liveFinishBonus = { boutId, fromRound, coveredBoutIds: covered, amount: SIM_CONFIG.finishBonus };
  return s;
}

/** 템플릿 모드로 바꿨을 때, 중계가 비어 있는 경기에 템플릿 중계를 채움 */
export function fillTemplateCommentary(state: GameState, eventId: ID): GameState {
  const e = findEvent(state, eventId);
  if (!e || e.status !== 'LIVE' || e.bouts.every((b) => !b.result || b.commentary)) return state;
  const s = clone(state);
  const ev = findEvent(s, eventId)!;
  const book = new Phrasebook(ev.bouts.flatMap((b) => [...(b.commentary?.lines.map((l) => l.text) ?? []), ...(b.commentary?.socialPosts.map((p) => p.text) ?? [])]));
  for (const b of ev.bouts) if (b.result && !b.commentary) b.commentary = templateCommentary(b, b.result, s.fighters, book, s.fightHistory);
  return s;
}

/** 경기 중계를 AI 결과로 설정. 이미 정산된 대회면 무시 */
export function setBoutCommentary(state: GameState, eventId: ID, boutId: ID, commentary: CommentaryResult): GameState {
  const s = clone(state);
  const e = findEvent(s, eventId);
  if (!e || e.status !== 'LIVE') return state;
  const b = e.bouts.find((x) => x.id === boutId);
  if (b) b.commentary = commentary;
  return s;
}

/** 재생이 끝난 뒤 정산·랭킹·부상·콜아웃을 반영하고 대회를 과거 목록으로 옮김 */
export function finalizeFightNight(state: GameState, eventId: ID): GameState {
  const event = findEvent(state, eventId);
  if (!event || event.status !== 'LIVE') throw new Error('진행 중인 대회가 아닙니다');
  const venue = state.venues.find((v) => v.id === event.venueId)!;
  const done = concludeEvent(event, state.fighters, venue, state.promotion, state.currentWeek, state.rngSeed);

  const s = clone(state);
  s.fighters = done.fighters;
  s.promotion = done.promotion;
  // 어워드용: 종료 시각과 이변 지수 (경기 전 상태 기준)
  for (const h of done.history) {
    const r = done.event.bouts.find((b) => b.id === h.boutId)?.result;
    if (r) h.endTimeSec = r.endTimeSec;
    const w = h.winnerId ? state.fighters[h.winnerId] : null;
    const l = h.winnerId ? state.fighters[h.winnerId === h.fighterAId ? h.fighterBId : h.fighterAId] : null;
    h.upsetScore = w && l && isUpset(w, l) ? upsetScore(w, l) : 0;
  }
  s.fightHistory.push(...done.history);
  s.rankingChanges.push(...done.rankingChanges);
  for (const l of done.ledger) s.ledger.push(l);

  // 턴 로그는 세이브 용량을 위해 설정에 따라 제거
  const finished = clone(done.event);
  if (!s.settings.keepTurnLogs) finished.bouts.forEach((b) => b.result && delete b.result.turnLogs);
  s.upcomingEvents = s.upcomingEvents.filter((e) => e.id !== eventId);
  s.pastEvents.unshift(finished);

  const fin = finished.financials!;
  const lines = finished.bouts
    .filter((b) => b.result)
    .map((b) => {
      const r = b.result!;
      const w = r.winnerId ? s.fighters[r.winnerId].nameKo : '무승부';
      return `• ${s.fighters[b.fighterAId].nameKo} vs ${s.fighters[b.fighterBId].nameKo}: ${w} ${resultLabel(r)}${r.isFightOfTheNight ? ' [FOTN]' : ''}`;
    });
  pushInbox(s, {
    category: 'FINANCE',
    sender: '재무팀',
    priority: 'NORMAL',
    title: `${finished.name} 정산: ${fin.netProfit >= 0 ? '흑자' : '적자'} ${usd(fin.netProfit)}`,
    body: `${lines.join('\n')}\n\n수익 ${usd(fin.totalRevenue)} / 지출 ${usd(fin.totalExpenses)}\n평판 ${fin.prestigeChange >= 0 ? '+' : ''}${fin.prestigeChange}`,
    relatedFighterIds: [],
    relatedEventId: finished.id,
  });

  settleMainCardGuarantees(s, finished.bouts, finished.name);

  // 즉석 피니시 보너스 지급
  if (finished.liveFinishBonus) {
    const lb = finished.liveFinishBonus;
    const winners = finished.bouts.filter((b) => lb.coveredBoutIds.includes(b.id) && (b.result?.method === 'KO_TKO' || b.result?.method === 'SUBMISSION'));
    for (const b of winners) addLedger(s, 'EVENT_EXPENSE', -lb.amount, `${finished.name} 즉석 피니시 보너스: ${s.fighters[b.result!.winnerId!].nameKo}`, finished.id);
    fin.notes.push(winners.length ? `즉석 피니시 보너스 ${winners.length}건 -${usd(lb.amount * winners.length)}` : '즉석 피니시 보너스 선언 (피니시 없음, 지급 없음)');
  }

  // CBO 스폰서 영업 보너스
  const eff = staffEffects(s);
  const cbo = staffOf(s, 'CBO');
  if (cbo && eff.sponsorBonus > 0 && fin.revenue.sponsorship > 0) {
    const bonus = Math.round(fin.revenue.sponsorship * eff.sponsorBonus);
    addLedger(s, 'SPONSORSHIP', bonus, `${finished.name} CBO ${cbo.nameKo} 스폰서 영업 보너스 (+${Math.round(eff.sponsorBonus * 100)}%)`, finished.id);
    fin.notes.push(`CBO 스폰서 영업 보너스 +${usd(bonus)}`);
  }

  const pi = staffOf(s, 'PI_DIRECTOR');
  for (const i of done.injuries) {
    const before = s.fighters[i.fighterId].injury?.weeksOut ?? i.injury.weeksOut;
    applyMedicalCare(s, i.fighterId);
    const f = s.fighters[i.fighterId];
    const weeks = f.injury?.weeksOut ?? i.injury.weeksOut;
    pushInbox(s, {
      category: 'INJURY',
      sender: '메디컬팀',
      priority: 'NORMAL',
      title: `${f.nameKo} 부상: ${i.injury.description}`,
      body: `${weeks}주 동안 출전할 수 없습니다.${pi && weeks < before ? ` (PI 감독 ${pi.nameKo}의 재활 프로그램으로 ${before}주 → ${weeks}주)` : ''}`,
      relatedFighterIds: [f.id],
    });
  }

  // 성장·노쇠화 리포트 (한 통으로 묶음)
  if (done.developments.length) {
    const label = { GROWTH: '성장', CROSSOVER: 'MMA 적응', DECLINE: '노쇠', MIXED: '변화' } as const;
    pushInbox(s, {
      category: 'FA_NEWS',
      sender: '코칭 스태프',
      priority: 'LOW',
      title: `${finished.name} 이후 선수 능력치 변화 ${done.developments.length}명`,
      body: done.developments.map((d) => `• ${s.fighters[d.fighterId].nameKo} [${d.reason ? label[d.reason] : '변화'}] ${describeChanges(d.changes)}`).join('\n'),
      relatedFighterIds: done.developments.map((d) => d.fighterId),
    });
  }

  const titleChange = done.rankingChanges.find((c) => c.reason === 'TITLE_WON');
  if (titleChange) {
    pushInbox(s, { category: 'MEDIA', sender: '홍보팀', priority: 'URGENT', title: `새 챔피언 탄생: ${s.fighters[titleChange.fighterId].nameKo}`, body: '라이트급 왕좌의 주인이 바뀌었습니다!', relatedFighterIds: [titleChange.fighterId] });
  }

  for (const b of finished.bouts) {
    const c = b.commentary?.callout;
    if (!c) continue;
    const a = s.fighters[c.fighterId];
    const t = s.fighters[c.targetId];
    if (!a || !t) continue;
    a.rivalries[t.id] = Math.min(100, (a.rivalries[t.id] ?? 0) + 20);
    t.rivalries[a.id] = Math.min(100, (t.rivalries[a.id] ?? 0) + 20);
    pushInbox(s, {
      category: 'CALLOUT',
      sender: '옥타곤 인터뷰',
      priority: 'NORMAL',
      title: `${a.nameKo}의 옥타곤 콜아웃: "${c.text.length > 40 ? c.text.slice(0, 39) + '…' : c.text}"`,
      body: `${a.nameKo}(${rankLabel(a.rank)})가 승리 직후 ${t.nameKo}(${rankLabel(t.rank)})를 지목했습니다. 두 선수의 라이벌 수치가 올라갔습니다.`,
      relatedFighterIds: [a.id, t.id],
    });
  }

  // 뉴스 기사: 대회 결과·타이틀·콜아웃
  newsAfterEvent(s, finished, state.fighters);

  // 계약 경기를 모두 치른 선수는 즉시 재계약 협상 (NEGOTIATING)
  startPendingNegotiations(s);

  if (s.promotion.funds < 0) s.gameOver = 'BANKRUPT';
  return s;
}

/** 이변 지수: 패자가 종합 능력·랭킹에서 얼마나 앞섰는지 (1 이상) */
function upsetScore(w: Fighter, l: Fighter): number {
  let v = Math.max(0, overallRating(l.stats) - overallRating(w.stats)) * 10;
  if (l.rank === 0 && w.rank !== 0) v += 10;
  if (l.rank !== null) v += w.rank === null ? Math.max(0, 16 - l.rank) / 2 : Math.max(0, w.rank - l.rank) / 2;
  return Math.max(1, Math.round(v * 10) / 10);
}
