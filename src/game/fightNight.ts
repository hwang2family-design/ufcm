/**
 * 파이트 나이트: 대회 시작(전 경기 시뮬레이션) → UI 재생 → 정산 확정
 */
import type { CommentaryResult, GameState, ID } from '../types/game';
import { simulateEvent } from '../engine/matchSimulator';
import { concludeEvent } from '../engine/financeEngine';
import { describeChanges } from '../engine/careerEngine';
import { deriveSeed } from '../engine/rng';
import { clone, pushInbox, rankLabel, usd } from './core';
import { findEvent, recalcEvent } from './eventPlanner';
import { Phrasebook, templateCommentary, resultLabel } from './narrativeTemplates';
import { startPendingNegotiations } from './contracts';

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

  for (const i of done.injuries) {
    const f = s.fighters[i.fighterId];
    pushInbox(s, { category: 'INJURY', sender: '메디컬팀', priority: 'NORMAL', title: `${f.nameKo} 부상: ${i.injury.description}`, body: `${i.injury.weeksOut}주 동안 출전할 수 없습니다.`, relatedFighterIds: [f.id] });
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

  // 계약 경기를 모두 치른 선수는 즉시 재계약 협상 (NEGOTIATING)
  startPendingNegotiations(s);

  if (s.promotion.funds < 0) s.gameOver = 'BANKRUPT';
  return s;
}
