/**
 * 계약 만료 → 재계약 협상.
 * 계약 경기를 모두 치른 소속 선수는 바로 방출되지 않고 NEGOTIATING 상태가 되며,
 * 에이전트가 받은편지함으로 인상된 조건을 요구합니다. (수락 / 15% 삭감 절충안 / 포기)
 */
import type { Fighter, FighterContract, GameState, InboxChoice, WeightClass } from '../types/game';
import { titleHeldFromOtherClass } from './weightClass';
import { clamp } from '../engine/rng';
import { overallRating } from '../engine/stats';
import { pushInbox, rankLabel, signedFighters, usd, weekRng } from './core';
import { staffEffects, staffOf } from './staff';

const round1k = (n: number) => Math.max(1000, Math.round(n / 1000) * 1000);

/** 에이전트 요구 조건: 인기도·연승·야망·랭킹에 따라 인상 (discount = CBO 협상력 할인율) */
export function negotiationDemand(f: Fighter, discount = 0): Partial<FighterContract> {
  const streak = Math.max(0, f.record.streak);
  const rankBonus = f.rank === 0 ? 0.35 : f.rank !== null && f.rank <= 5 ? 0.2 : f.rank !== null ? 0.08 : 0;
  const raise = 1 + f.popularity / 250 + Math.min(streak, 6) * 0.05 + (f.hiddenStats.ambition - 10) * 0.02 + rankBonus;
  const fightMoney = round1k(f.contract.fightMoney * Math.max(1.05, raise) * (1 - discount));
  const winBonus = round1k(Math.max(f.contract.winBonus * (1 - discount), fightMoney) * (streak >= 3 ? 1.1 : 1));
  // 스타·챔피언은 PPV 러닝개런티를 요구
  let ppv = f.contract.ppvSharePercent;
  if (f.rank === 0 || f.popularity >= 75) ppv = Math.min(15, ppv + (f.rank === 0 ? 2 : 1) + (f.hiddenStats.ambition >= 16 ? 1 : 0));
  return { fightMoney, winBonus, ppvSharePercent: ppv, fightsRemaining: 4 };
}

/** 15% 삭감 절충안이 받아들여질 확률 */
export function counterOfferChance(f: Fighter): number {
  let p = 0.72 - (f.hiddenStats.ambition - 10) * 0.035 - f.popularity / 300 + (f.morale - 50) / 220 - Math.max(0, f.record.streak) * 0.02;
  if (f.personality === 'GENTLEMAN') p += 0.08;
  if (f.personality === 'VETERAN' && f.age >= 34) p += 0.1;
  if (f.personality === 'TRASH_TALKER' || f.personality === 'VILLAIN') p -= 0.08;
  if (f.rank === 0) p -= 0.1;
  return Math.round(clamp(p, 0.12, 0.9) * 100) / 100;
}

export const hasOpenNegotiation = (s: GameState, fighterId: string) =>
  s.inbox.some((m) => m.category === 'AGENT_DEMAND' && !m.resolvedChoiceId && m.choices?.some((c) => c.id === 'renew') && m.relatedFighterIds.includes(fighterId));

/** 협상 시작: NEGOTIATING 상태 + 에이전트 메일 (결정 기한 3주, 기한 지나면 재계약 포기) */
export function startNegotiation(s: GameState, fighterId: string) {
  const f = s.fighters[fighterId];
  if (!f || f.status === 'FREE_AGENT' || f.status === 'RETIRED' || f.status === 'RETIREMENT_PENDING' || hasOpenNegotiation(s, f.id)) return;
  const eff = staffEffects(s);
  const cbo = staffOf(s, 'CBO');
  const demand = negotiationDemand(f, eff.contractDiscount);
  const counter: Partial<FighterContract> = {
    ...demand,
    fightMoney: round1k(demand.fightMoney! * 0.85),
    winBonus: round1k(demand.winBonus! * 0.85),
  };
  const chance = Math.min(0.95, Math.round((counterOfferChance(f) + eff.counterBonus) * 100) / 100);
  // 언랭커 재계약 CBO 자동 위임: 절충안을 먼저 시도하고, 실패하면 요구 조건(CBO 할인 반영)으로 마무리
  if (cbo && s.staffSettings?.autoDelegateUnrankedRenewals && f.rank === null) {
    const won = weekRng(s, `cbo:${f.id}`).chance(chance);
    const terms = won ? counter : demand;
    f.contract = { ...f.contract, ...terms };
    f.status = f.injury ? 'INJURED' : 'ACTIVE';
    f.morale = Math.max(0, Math.min(100, f.morale + (won ? -2 : 5)));
    pushInbox(s, {
      category: 'STAFF',
      sender: `CBO ${cbo.nameKo}`,
      priority: 'LOW',
      title: `[자동 위임] ${f.nameKo} 재계약 완료 (${won ? '절충안 성사' : '요구 조건 수용'})`,
      body:
        `언랭커 재계약 자동 위임에 따라 ${cbo.nameKo}가 ${f.nameKo} 측과 협상했습니다.\n` +
        `조건: 파이트머니 ${usd(terms.fightMoney!)} · 승리 수당 ${usd(terms.winBonus!)} · ${terms.fightsRemaining}경기` +
        (eff.contractDiscount > 0 ? ` (CBO 협상력으로 요구액 ${Math.round(eff.contractDiscount * 100)}% 할인)` : '') +
        `\n자동 위임은 [스태프 / 워룸]에서 끌 수 있습니다.`,
      relatedFighterIds: [f.id],
    });
    return;
  }
  f.status = 'NEGOTIATING';
  const ppvText = (c: Partial<FighterContract>) => (c.ppvSharePercent ? `, PPV ${c.ppvSharePercent}%` : '');
  const choices: InboxChoice[] = [
    {
      id: 'renew',
      label: `요구 조건 수락 (${usd(demand.fightMoney!)})`,
      description: `파이트머니 ${usd(demand.fightMoney!)} · 승리 수당 ${usd(demand.winBonus!)}${ppvText(demand)} · 4경기. 사기가 오릅니다.`,
      effects: [{ type: 'RENEW_CONTRACT', fighterId: f.id, changes: demand }, { type: 'MORALE', fighterId: f.id, amount: 8 }],
    },
    {
      id: 'counter',
      label: `15% 삭감 절충안 (성사 ${Math.round(chance * 100)}%)`,
      description: `파이트머니 ${usd(counter.fightMoney!)} · 승리 수당 ${usd(counter.winBonus!)}${ppvText(counter)}. 실패하면 선수가 FA 시장으로 나갑니다.`,
      effects: [{ type: 'COUNTER_OFFER', fighterId: f.id, changes: counter, successChance: chance }],
    },
    {
      id: 'release',
      label: '재계약 포기 (FA 전환)',
      description: '선수가 FA 시장으로 나갑니다. 다른 선수에게 기회가 돌아갑니다.',
      effects: [{ type: 'RELEASE_FIGHTER', fighterId: f.id }],
    },
  ];
  const reasons: string[] = [];
  if (f.record.streak >= 3) reasons.push(`${f.record.streak}연승 중`);
  if (f.popularity >= 70) reasons.push(`인기도 ${f.popularity}`);
  if (f.rank !== null) reasons.push(`랭킹 ${rankLabel(f.rank)}`);
  if (f.hiddenStats.ambition >= 15) reasons.push('야망이 큰 선수');
  pushInbox(s, {
    category: 'AGENT_DEMAND',
    sender: `${f.nameKo} 측 에이전트`,
    priority: f.rank !== null && f.rank <= 5 ? 'URGENT' : 'NORMAL',
    title: `${f.nameKo} 재계약 협상 (계약 경기 소진)`,
    body:
      `${f.nameKo}의 계약 경기가 모두 끝났습니다. 협상이 끝날 때까지 대진에 넣을 수 없습니다.\n` +
      `현재: 파이트머니 ${usd(f.contract.fightMoney)} · 승리 수당 ${usd(f.contract.winBonus)}${ppvText(f.contract)}\n` +
      `요구: 파이트머니 ${usd(demand.fightMoney!)} · 승리 수당 ${usd(demand.winBonus!)}${ppvText(demand)} · 4경기\n` +
      (cbo && eff.contractDiscount > 0 ? `CBO ${cbo.nameKo}의 사전 협상으로 요구액이 ${Math.round(eff.contractDiscount * 100)}% 낮아졌습니다.\n` : '') +
      (reasons.length ? `에이전트 근거: ${reasons.join(', ')}.\n` : '') +
      '3주 안에 답하지 않으면 재계약을 포기한 것으로 처리됩니다.',
    relatedFighterIds: [f.id],
    expiresWeek: s.currentWeek + 3,
    choices,
  });
}

/** 계약 경기가 0인 소속 선수 전원 협상 시작 (경기 직후, 그리고 매주 누락 확인) */
export function startPendingNegotiations(s: GameState) {
  for (const f of signedFighters(s)) {
    if (f.contract.fightsRemaining > 0) continue;
    if (f.status !== 'ACTIVE' && f.status !== 'INJURED') continue;
    startNegotiation(s, f.id);
  }
}

/** 챔피언 공석이면 1위를 챔피언으로, 나머지 랭킹을 1~15로 다시 채움 */
export function refillRankings(s: GameState, weightClass: WeightClass | string) {
  const pool = signedFighters(s).filter((x) => x.weightClass === weightClass);
  const ranked = pool.filter((x) => x.rank !== null).sort((x, y) => x.rank! - y.rank!);
  // 더블 챔피언이 다른 체급에서 이 벨트를 갖고 있으면 1위를 자동 승격하지 않음
  // 승계 순서: 잠정 챔피언이 있으면 잠정 챔피언, 없으면 1위
  const heir = ranked.find((x) => x.id === s.interimChampions?.[weightClass as WeightClass]) ?? ranked[0];
  if (!ranked.some((x) => x.rank === 0) && ranked.length && !titleHeldFromOtherClass(s, weightClass as WeightClass)) heir.rank = 0;
  const contenders = ranked.filter((x) => x.rank !== 0);
  // 빈자리는 랭킹 밖 소속 선수 중 실력·인기 순으로 채움
  const unranked = pool.filter((x) => x.rank === null).sort((x, y) => overallRating(y.stats) * 5 + y.popularity / 10 - (overallRating(x.stats) * 5 + x.popularity / 10));
  while (contenders.length < 15 && unranked.length) contenders.push(unranked.shift()!);
  contenders.forEach((x, i) => (x.rank = i + 1 <= 15 ? i + 1 : null));
}
