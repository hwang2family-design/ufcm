/**
 * 은퇴 관리: 성향 기반 은퇴 고민 → RETIREMENT_PENDING → 프로모터 결정(승인 / 고별전 설득 / 파이트머니 인상 설득)
 * + 로스터 관리 리포트(방출 강력 추천 · 단두대 매치 · 은퇴 고려/만류 대상)
 * 강제 은퇴는 없습니다. 확률 공식은 engine/careerEngine.ts (retirementRisk · honorableRetirementChance · persuadeChance)
 */
import type { FightHistoryEntry, Fighter, GameState, ID, RetirementAction } from '../types/game';
import { greedOf, honorableRetirementChance, persuadeChance, retirementRisk } from '../engine/careerEngine';
import { createRng, deriveSeed } from '../engine/rng';
import { overallRating } from '../engine/stats';
import { clone, pushInbox, rankLabel, recordText, signedFighters, usd, weekRng } from './core';
import { refillRankings } from './contracts';
import { pushNews } from './news';
import { staffOf } from './staff';
import { josa } from '../engine/matchSimulator';

const clamp100 = (v: number) => Math.max(0, Math.min(100, Math.round(v * 10) / 10));
const norm = (v: number) => Math.max(0, Math.min(1, (v - 1) / 19));

export const ROSTER_MGMT_CONFIG = {
  /** 방출 추천: 연패 */
  cutLosingStreak: 3,
  /** 방출 추천: 고액 연봉 기준 / 지루한 경기 퀄리티 */
  cutHighPurse: 100_000,
  cutBoringQuality: 48,
  /** 은퇴 권유 거절 후 재권유 불가 기간 (주) */
  adviceCooldown: 12,
  adviceRefuseMorale: 8,
  /** 은퇴 결정 기한 (주) */
  decisionWeeks: 2,
  raisePercent: 25,
  farewellHype: 6,
} as const;

/** 단체 기록 기준 KO/TKO 패 (커리어 / 최근 3경기) */
export function koLossStats(history: FightHistoryEntry[], id: ID): { koLosses: number; recentKo: number } {
  const mine = history.filter((h) => h.fighterAId === id || h.fighterBId === id).sort((a, b) => a.week - b.week);
  const ko = (h: FightHistoryEntry) => h.method === 'KO_TKO' && h.winnerId !== null && h.winnerId !== id;
  return { koLosses: mine.filter(ko).length, recentKo: mine.slice(-3).filter(ko).length };
}

export const riskOf = (s: GameState, f: Fighter) => retirementRisk(f, koLossStats(s.fightHistory, f.id));

const bookedIds = (s: GameState) => new Set(s.upcomingEvents.flatMap((e) => e.bouts.filter((b) => b.status !== 'CANCELLED').flatMap((b) => [b.fighterAId, b.fighterBId])));

/** 매주: 은퇴를 고민하던 선수가 은퇴 의사를 밝힘 (대회에 잡힌 선수·협상 중·고별전 약속 선수 제외) */
export function retirementWatch(s: GameState) {
  const rng = weekRng(s, 'retirement-watch');
  const booked = bookedIds(s);
  for (const f of signedFighters(s)) {
    if ((f.status !== 'ACTIVE' && f.status !== 'INJURED') || booked.has(f.id) || f.retirement?.farewellFight) continue;
    const { weekly, factors } = riskOf(s, f);
    if (weekly <= 0 || !rng.chance(weekly)) continue;
    declareRetirement(s, f, factors.length ? factors.join(' · ') : '몸이 예전 같지 않다');
  }
}

/** 은퇴 의사 표명: RETIREMENT_PENDING + 받은편지함 결정 3택 */
export function declareRetirement(s: GameState, f: Fighter, reason: string) {
  if (f.status === 'RETIRED' || f.status === 'RETIREMENT_PENDING' || f.status === 'FREE_AGENT') return;
  f.status = 'RETIREMENT_PENDING';
  f.retirement = { ...f.retirement, declaredWeek: s.currentWeek, reason };
  const mm = staffOf(s, 'MATCHMAKER');
  const cbo = staffOf(s, 'CBO');
  const staff = { matchmaker: mm ? norm(mm.attributes.matchmaking) : 0, cbo: cbo ? norm(cbo.attributes.negotiation) : 0 };
  const pf = Math.round(persuadeChance(f, 'FAREWELL', staff) * 100);
  const pr = Math.round(persuadeChance(f, 'RAISE', staff) * 100);
  const raise = Math.round((f.contract.fightMoney * ROSTER_MGMT_CONFIG.raisePercent) / 100 / 1000) * 1000;
  pushInbox(s, {
    category: 'RETIREMENT',
    sender: `${f.nameKo} 측 에이전트`,
    priority: f.rank !== null || f.popularity >= 60 ? 'URGENT' : 'NORMAL',
    title: `[은퇴 의사] ${f.nameKo}(${rankLabel(f.rank)}, ${f.age}세) "이제 글러브를 벗으려 합니다"`,
    body:
      `${josa(f.nameKo, '이/가')} 은퇴 의사를 밝혔습니다. (${reason})\n` +
      `전적 ${recordText(f)} · 인기 ${Math.round(f.popularity)} · 야망 ${f.hiddenStats.ambition} · 금전욕(추정) ${greedOf(f)}\n\n` +
      `프로모터가 만류할 수 있습니다. 실패하면 그대로 은퇴합니다.\n` +
      `· 성대한 고별전: 설득 확률 약 ${pf}%${mm ? ` (수석 매치메이커 ${mm.nameKo})` : ''}. 성공하면 다음 경기를 고별전으로 치르고 은퇴 (경기 Hype +${ROSTER_MGMT_CONFIG.farewellHype})\n` +
      `· 파이트머니 ${ROSTER_MGMT_CONFIG.raisePercent}% 인상 보장: 설득 확률 약 ${pr}%${cbo ? ` (CBO ${cbo.nameKo})` : ''}. 성공하면 경기당 +${usd(raise)}로 현역 연장`,
    relatedFighterIds: [f.id],
    expiresWeek: s.currentWeek + ROSTER_MGMT_CONFIG.decisionWeeks,
    choices: [
      { id: 'farewell', label: '은퇴 재고 설득: 성대한 고별전 제안', description: `설득 확률 약 ${pf}%`, effects: [{ type: 'RETIREMENT_DECISION', fighterId: f.id, action: 'FAREWELL' }] },
      { id: 'raise', label: `은퇴 재고 설득: 파이트머니 ${ROSTER_MGMT_CONFIG.raisePercent}% 인상 보장`, description: `설득 확률 약 ${pr}% · 경기당 +${usd(raise)}`, effects: [{ type: 'RETIREMENT_DECISION', fighterId: f.id, action: 'RAISE' }] },
      { id: 'approve', label: '명예로운 은퇴 승인', description: '은퇴를 축하하고 떠나보냅니다.', effects: [{ type: 'RETIREMENT_DECISION', fighterId: f.id, action: 'APPROVE' }] },
    ],
  });
}

export const persuadeOdds = (s: GameState, f: Fighter, action: 'FAREWELL' | 'RAISE') => {
  const mm = staffOf(s, 'MATCHMAKER');
  const cbo = staffOf(s, 'CBO');
  return persuadeChance(f, action, { matchmaker: mm ? norm(mm.attributes.matchmaking) : 0, cbo: cbo ? norm(cbo.attributes.negotiation) : 0 });
};

/** 은퇴 결정 적용 (상태 직접 수정: 받은편지함 효과와 로스터 관리 탭이 공유) */
export function applyRetirementDecision(s: GameState, fighterId: ID, action: RetirementAction): { retired: boolean; message: string } {
  const f = s.fighters[fighterId];
  if (!f || f.status !== 'RETIREMENT_PENDING') return { retired: false, message: '은퇴 의사를 밝힌 선수가 아닙니다' };
  // 같은 선수의 미결 은퇴 메시지는 이 결정으로 처리
  for (const m of s.inbox) {
    if (m.resolvedChoiceId || !m.choices?.some((c) => c.effects.some((e) => e.type === 'RETIREMENT_DECISION' && e.fighterId === fighterId))) continue;
    const c = m.choices.find((x) => x.effects.some((e) => e.type === 'RETIREMENT_DECISION' && e.action === action));
    if (c) m.resolvedChoiceId = c.id;
    m.isRead = true;
  }
  if (action === 'APPROVE') {
    retireFighter(s, f, 'HONOR');
    return { retired: true, message: `${f.nameKo}의 명예로운 은퇴를 승인했습니다` };
  }
  const rng = createRng(deriveSeed(s.rngSeed, `persuade:${f.id}:${s.currentWeek}:${action}`));
  const p = persuadeOdds(s, f, action);
  f.retirement = { ...f.retirement, persuaded: (f.retirement?.persuaded ?? 0) + 1 };
  if (!rng.chance(p)) {
    retireFighter(s, f, 'PERSUADE_FAILED');
    return { retired: true, message: `설득 실패: ${f.nameKo}가 은퇴를 결심했습니다 (확률 ${Math.round(p * 100)}%)` };
  }
  f.status = f.injury ? 'INJURED' : 'ACTIVE';
  delete f.retirement.declaredWeek;
  if (action === 'FAREWELL') {
    f.retirement.farewellFight = true;
    f.morale = clamp100(f.morale + 6);
    pushInbox(s, {
      category: 'RETIREMENT',
      sender: '홍보팀',
      priority: 'NORMAL',
      title: `${f.nameKo}, 고별전 약속 "마지막으로 한 번 더"`,
      body: `${josa(f.nameKo, '이/가')} 성대한 고별전 제안을 받아들였습니다. 다음 경기를 마치면 명예 은퇴합니다. 고별전은 경기 Hype +${ROSTER_MGMT_CONFIG.farewellHype}.`,
      relatedFighterIds: [f.id],
    });
    return { retired: false, message: `설득 성공: ${f.nameKo}가 고별전을 치르기로 했습니다` };
  }
  const old = f.contract.fightMoney;
  const mult = 1 + ROSTER_MGMT_CONFIG.raisePercent / 100;
  f.contract = { ...f.contract, fightMoney: Math.round((old * mult) / 1000) * 1000, winBonus: Math.round((f.contract.winBonus * mult) / 1000) * 1000 };
  f.morale = clamp100(f.morale + 8);
  delete f.retirement;
  pushInbox(s, {
    category: 'RETIREMENT',
    sender: 'CBO 실',
    priority: 'NORMAL',
    title: `${f.nameKo} 현역 연장: 파이트머니 ${usd(old)} → ${usd(f.contract.fightMoney)}`,
    body: `${josa(f.nameKo, '이/가')} 인상된 조건을 받아들이고 은퇴를 번복했습니다.`,
    relatedFighterIds: [f.id],
  });
  return { retired: false, message: `설득 성공: ${f.nameKo} 파이트머니 ${ROSTER_MGMT_CONFIG.raisePercent}% 인상, 현역 연장` };
}

export function decideRetirement(state: GameState, fighterId: ID, action: RetirementAction): { state: GameState; message: string } {
  const s = clone(state);
  const r = applyRetirementDecision(s, fighterId, action);
  if (r.message.includes('아닙니다')) throw new Error(r.message);
  return { state: s, message: r.message };
}

type RetireKind = 'HONOR' | 'PERSUADE_FAILED' | 'ADVISED' | 'FAREWELL_DONE';

/** 은퇴 처리 (랭킹 재정렬, 챔피언 공석 승계, 뉴스) */
export function retireFighter(s: GameState, f: Fighter, kind: RetireKind) {
  const wasChamp = f.rank === 0;
  const prevRank = f.rank;
  f.status = 'RETIRED';
  f.rank = null;
  f.retirement = { ...f.retirement, farewellFight: false };
  s.freeAgentIds = s.freeAgentIds.filter((id) => id !== f.id);
  refillRankings(s, f.weightClass);
  const how = { HONOR: '명예 은퇴', PERSUADE_FAILED: '은퇴 (설득 실패)', ADVISED: '은퇴 (프로모터 권유 수용)', FAREWELL_DONE: '고별전 후 은퇴' }[kind];
  pushNews(s, {
    category: 'RETIREMENT',
    headline: `${f.nameKo}(${rankLabel(prevRank)}) ${how}… 통산 ${recordText(f)}`,
    body: `${josa(f.nameKo, '이/가')} ${f.age}세에 글러브를 벗는다. KO ${f.record.koWins}회, 서브미션 ${f.record.submissionWins}회.${f.retirement?.reason ? ` 은퇴 이유: ${f.retirement.reason}.` : ''}`,
    relatedFighterIds: [f.id],
    vars: { F: f.nameKo },
  });
  if (wasChamp) {
    const champ = Object.values(s.fighters).find((x) => x.rank === 0 && x.weightClass === f.weightClass && x.status !== 'RETIRED' && x.status !== 'FREE_AGENT');
    if (champ) {
      pushInbox(s, {
        category: 'MEDIA',
        sender: '홍보팀',
        priority: 'URGENT',
        title: `챔피언 ${f.nameKo} 은퇴, ${champ.nameKo} 승계`,
        body: `${josa(f.nameKo, '이/가')} 벨트를 반납하고 은퇴했습니다. 1위였던 ${josa(champ.nameKo, '이/가')} 새 챔피언으로 인정됩니다. 첫 방어전 상대를 정해 주세요.`,
        relatedFighterIds: [champ.id, f.id],
      });
    }
  }
}

/**
 * 대회 정산 직후: 고별전을 치른 선수 은퇴 + 명예 은퇴 결심 (파이트 IQ↑ 금전욕↓, 큰 패배 또는 타이틀 방어 직후)
 * before = 경기 전 선수 상태 (챔피언 여부)
 */
export function postFightRetirements(s: GameState, history: FightHistoryEntry[], before: Record<ID, Fighter>, eventId: ID) {
  const rng = createRng(deriveSeed(s.rngSeed, `post-fight-retire:${eventId}`));
  for (const h of history) {
    for (const id of [h.fighterAId, h.fighterBId]) {
      const f = s.fighters[id];
      if (!f || f.status === 'RETIRED') continue;
      if (f.retirement?.farewellFight) {
        retireFighter(s, f, 'FAREWELL_DONE');
        pushInbox(s, { category: 'RETIREMENT', sender: '홍보팀', priority: 'NORMAL', title: `${f.nameKo} 고별전 종료, 명예 은퇴`, body: `${josa(f.nameKo, '이/가')} 약속대로 고별전을 마치고 은퇴했습니다.`, relatedFighterIds: [f.id] });
        continue;
      }
      if (f.status !== 'ACTIVE' && f.status !== 'INJURED') continue;
      const lost = h.winnerId !== null && h.winnerId !== id;
      const wasChamp = before[id]?.rank === 0;
      const bigLoss = lost && (h.method === 'KO_TKO' || (h.isTitleFight && wasChamp));
      const titleDefense = h.isTitleFight && wasChamp && h.winnerId === id;
      const p = honorableRetirementChance(f, { bigLoss, titleDefense });
      if (p > 0 && rng.chance(p)) declareRetirement(s, f, titleDefense ? '타이틀 방어 후 박수 칠 때 떠나고 싶다' : '큰 패배 후 몸과 마음을 정리하고 싶다');
    }
  }
}

/** 은퇴 권유 수락 확률 (나이·은퇴 고민 확률이 높을수록, 야망·금전욕이 낮을수록 수락) */
export function adviceAcceptChance(s: GameState, f: Fighter): number {
  const { weekly } = riskOf(s, f);
  const p = 0.12 + weekly * 6 + Math.max(0, f.age - 34) * 0.06 - (f.hiddenStats.ambition - 10) * 0.03 - (greedOf(f) - 10) * 0.03 + Math.max(0, -f.record.streak - 1) * 0.06;
  return Math.max(0.05, Math.min(0.9, p));
}

/** 로스터 관리 탭: 은퇴 권유 */
export function adviseRetirement(state: GameState, fighterId: ID): { state: GameState; message: string } {
  const f0 = state.fighters[fighterId];
  if (!f0 || (f0.status !== 'ACTIVE' && f0.status !== 'INJURED')) throw new Error('은퇴를 권유할 수 있는 소속 선수가 아닙니다');
  if (f0.retirement?.refusedAdviceWeek !== undefined && state.currentWeek - f0.retirement.refusedAdviceWeek < ROSTER_MGMT_CONFIG.adviceCooldown) throw new Error(`${f0.nameKo}는 최근 은퇴 권유를 거절했습니다. 한동안 다시 권할 수 없습니다`);
  if (bookedIds(state).has(fighterId)) throw new Error('대회에 잡힌 선수에게는 은퇴를 권유할 수 없습니다');
  const s = clone(state);
  const f = s.fighters[fighterId];
  const p = adviceAcceptChance(s, f);
  const rng = createRng(deriveSeed(s.rngSeed, `advise:${f.id}:${s.currentWeek}`));
  if (rng.chance(p)) {
    f.retirement = { ...f.retirement, reason: '프로모터와 상의 끝에 은퇴를 결정' };
    retireFighter(s, f, 'ADVISED');
    return { state: s, message: `${f.nameKo}가 은퇴 권유를 받아들였습니다 (확률 ${Math.round(p * 100)}%)` };
  }
  f.morale = clamp100(f.morale - ROSTER_MGMT_CONFIG.adviceRefuseMorale);
  f.retirement = { ...f.retirement, refusedAdviceWeek: s.currentWeek };
  pushInbox(s, {
    category: 'ROSTER_UNREST',
    sender: `${f.nameKo} 측 에이전트`,
    priority: 'NORMAL',
    title: `${f.nameKo}, 은퇴 권유에 반발 "아직 끝나지 않았다"`,
    body: `은퇴 권유를 거절했습니다. 사기 -${ROSTER_MGMT_CONFIG.adviceRefuseMorale}.`,
    relatedFighterIds: [f.id],
  });
  return { state: s, message: `${f.nameKo}가 은퇴 권유를 거절했습니다 (사기 -${ROSTER_MGMT_CONFIG.adviceRefuseMorale})` };
}

// ─────────────────────────────────────────────────────────────
// 로스터 관리 리포트 (수석 매치메이커 · CBO)
// ─────────────────────────────────────────────────────────────

export interface RosterReportEntry {
  fighter: Fighter;
  reasons: string[];
  /** 은퇴 고려 대상: 주간 은퇴 고민 확률 */
  risk?: number;
  /** 은퇴 권유 수락 확률 */
  adviceChance?: number;
}

export interface RosterReport {
  cut: RosterReportEntry[];
  lastChance: RosterReportEntry[];
  retirement: RosterReportEntry[];
}

/** 최근 경기 퀄리티 평균 (단체 기록) */
function recentQuality(history: FightHistoryEntry[], id: ID, n = 3): number | null {
  const mine = history.filter((h) => h.fighterAId === id || h.fighterBId === id).sort((a, b) => b.week - a.week).slice(0, n);
  return mine.length ? mine.reduce((a, h) => a + h.qualityScore, 0) / mine.length : null;
}

export function rosterReport(s: GameState): RosterReport {
  const mm = staffOf(s, 'MATCHMAKER');
  const cbo = staffOf(s, 'CBO');
  const mmName = mm ? `매치메이커 ${mm.nameKo}` : '매치메이킹 팀';
  const cboName = cbo ? `CBO ${cbo.nameKo}` : '재무팀';
  const cut: RosterReportEntry[] = [];
  const lastChance: RosterReportEntry[] = [];
  const retirement: RosterReportEntry[] = [];
  for (const f of signedFighters(s)) {
    if (f.status === 'NEGOTIATING') continue;
    const losing = Math.max(0, -f.record.streak);
    const q = recentQuality(s.fightHistory, f.id);
    if (f.status === 'RETIREMENT_PENDING') {
      retirement.push({ fighter: f, reasons: [`은퇴 의사 표명 (${f.retirement?.reason ?? ''})`], risk: 1 });
      continue;
    }
    // 1. 방출 강력 추천
    const cutReasons: string[] = [];
    if (f.rank === null && losing >= ROSTER_MGMT_CONFIG.cutLosingStreak) cutReasons.push(`${mmName}: 언랭커 ${losing}연패, 다음 대진을 짤 명분이 없습니다`);
    if (f.rank === null && f.contract.fightMoney >= ROSTER_MGMT_CONFIG.cutHighPurse && q !== null && q < ROSTER_MGMT_CONFIG.cutBoringQuality)
      cutReasons.push(`${cboName}: 파이트머니 ${usd(f.contract.fightMoney)} 대비 최근 경기 퀄리티 평균 ${Math.round(q)} (지루한 경기력)`);
    if (cutReasons.length) cut.push({ fighter: f, reasons: cutReasons });
    // 2. 단두대 매치 (2연패, 다음 패배 시 방출 권고)
    else if (losing === 2 && f.rank === null) lastChance.push({ fighter: f, reasons: [`${mmName}: 2연패 중. 다음 경기에서 지면 방출을 권합니다`, `종합 ${overallRating(f.stats).toFixed(1)} · 사기 ${Math.round(f.morale)}`] });
    else if (losing === 2) lastChance.push({ fighter: f, reasons: [`${mmName}: 랭커지만 2연패. 다음 경기가 랭킹 생존전입니다`] });
    // 3. 은퇴 고려 (주간 확률 1% 이상)
    const { weekly, factors } = riskOf(s, f);
    if (weekly >= 0.01) retirement.push({ fighter: f, reasons: [`은퇴 고민 요인: ${factors.join(' · ')}`, `야망 ${f.hiddenStats.ambition} · 금전욕(추정) ${greedOf(f)}`], risk: weekly, adviceChance: adviceAcceptChance(s, f) });
  }
  const byRisk = (a: RosterReportEntry, b: RosterReportEntry) => (b.risk ?? 0) - (a.risk ?? 0);
  return { cut: cut.sort((a, b) => b.fighter.contract.fightMoney - a.fighter.contract.fightMoney), lastChance, retirement: retirement.sort(byRisk) };
}

/** 로스터 관리 탭: [방출 실행] */
export function releaseFighter(state: GameState, fighterId: ID): GameState {
  const f0 = state.fighters[fighterId];
  if (!f0 || f0.status === 'FREE_AGENT' || f0.status === 'RETIRED') throw new Error('방출할 수 있는 소속 선수가 아닙니다');
  if (bookedIds(state).has(fighterId)) throw new Error('대회에 잡힌 선수는 먼저 대진에서 빼야 방출할 수 있습니다');
  if (f0.rank === 0) throw new Error('챔피언은 방출할 수 없습니다');
  const s = clone(state);
  const f = s.fighters[fighterId];
  const wasRank = f.rank;
  f.status = 'FREE_AGENT';
  f.rank = null;
  f.contract = { ...f.contract, fightsRemaining: 4, signingBonus: Math.round(f.contract.fightMoney / 2000) * 1000 };
  if (!s.freeAgentIds.includes(f.id)) s.freeAgentIds.push(f.id);
  delete f.retirement;
  refillRankings(s, f.weightClass);
  pushNews(s, {
    category: 'BUSINESS',
    headline: `${s.promotion.shortName}, ${f.nameKo}(${rankLabel(wasRank)}) 방출… 통산 ${recordText(f)}`,
    body: `${josa(f.nameKo, '이/가')} ${s.promotion.shortName}와 결별했다. 최근 ${Math.max(0, -f.record.streak)}연패.`,
    relatedFighterIds: [f.id],
  });
  return s;
}
