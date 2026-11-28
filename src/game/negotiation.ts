/**
 * 실시간 계약 협상 테이블
 * 재계약(NEGOTIATING)·FA 영입 때 [기본 파이트머니 / 승리 수당 / PPV 수당(%) / 메인 카드 출전 보장]을 직접 제시하고,
 * 선수의 야망·연승·사기와 CBO 협상력으로 만족도(타결 확률)를 실시간 계산합니다.
 */
import type { Fighter, FighterContract, GameState, ID } from '../types/game';
import { clamp } from '../engine/rng';
import { clone, pushInbox, usd, weekRng } from './core';
import { hasOpenNegotiation, negotiationDemand } from './contracts';
import { staffEffects, staffOf } from './staff';
import { releaseToFreeAgency } from './inbox';
import { signFighter } from './signing';

export type NegotiationMode = 'RENEWAL' | 'FREE_AGENT';

export interface NegotiationOffer {
  fightMoney: number;
  winBonus: number;
  ppvSharePercent: number;
  /** 메인 카드 출전 보장 경기 수 (0~4) */
  mainCardGuarantee: number;
}

export const NEGOTIATION_CONFIG = {
  maxAttempts: 3,
  /** FA 협상 결렬 후 재협상까지 대기 주 */
  faLockWeeks: 4,
  maxGuarantee: 4,
  renewalFights: 4,
};

const round1k = (n: number) => Math.max(1000, Math.round(n / 1000) * 1000);

/** 선수(에이전트)의 요구 조건 */
export function negotiationAsk(s: GameState, f: Fighter, mode: NegotiationMode): NegotiationOffer {
  const eff = staffEffects(s);
  const wantsGuarantee = f.rank === 0 || (f.rank !== null && f.rank <= 5) || f.popularity >= 75 ? 3 : f.hiddenStats.ambition >= 15 || f.popularity >= 60 ? 2 : f.rank !== null ? 1 : 0;
  if (mode === 'RENEWAL') {
    const d = negotiationDemand(f, eff.contractDiscount);
    return { fightMoney: d.fightMoney!, winBonus: d.winBonus!, ppvSharePercent: d.ppvSharePercent ?? 0, mainCardGuarantee: wantsGuarantee };
  }
  return {
    fightMoney: round1k(f.contract.fightMoney * (1 - eff.contractDiscount)),
    winBonus: round1k(f.contract.winBonus * (1 - eff.contractDiscount)),
    ppvSharePercent: f.contract.ppvSharePercent,
    mainCardGuarantee: Math.max(wantsGuarantee, f.origin.startsWith('CROSSOVER') || f.origin === 'RIVAL_MMA' ? 2 : 0),
  };
}

export interface Satisfaction {
  /** 타결 확률 0~1 */
  chance: number;
  /** 만족도 게이지 0~100 */
  gauge: number;
  notes: string[];
}

/** 제시안에 대한 선수 만족도 = 타결 확률 */
export function negotiationSatisfaction(s: GameState, f: Fighter, offer: NegotiationOffer, mode: NegotiationMode): Satisfaction {
  const ask = negotiationAsk(s, f, mode);
  const cbo = staffOf(s, 'CBO');
  const notes: string[] = [];
  const money = (o: NegotiationOffer) => o.fightMoney + o.winBonus * 0.55;
  const ratio = money(offer) / Math.max(1, money(ask));
  const ambition = f.hiddenStats.ambition;
  const streak = Math.max(0, f.record.streak);
  // 야망이 크고 연승 중일수록 돈에 민감
  const greed = 2.3 + (ambition - 10) * 0.09 + Math.min(streak, 6) * 0.06 + (f.rank === 0 ? 0.3 : 0);
  let z = 2.0 + (ratio - 1) * greed * 3.2;
  const ppvDiff = offer.ppvSharePercent - ask.ppvSharePercent;
  z += ppvDiff * (ask.ppvSharePercent > 0 ? 0.32 : 0.12);
  const gDiff = offer.mainCardGuarantee - ask.mainCardGuarantee;
  z += gDiff * (gDiff < 0 ? 0.45 + (ambition >= 15 ? 0.15 : 0) : 0.18);
  z += (f.morale - 55) / 90;
  if (f.personality === 'GENTLEMAN') z += 0.25;
  if (f.personality === 'TRASH_TALKER' || f.personality === 'VILLAIN') z -= 0.2;
  if (cbo) z += (cbo.attributes.negotiation - 10) * 0.07;
  const attempts = f.negotiation?.attempts ?? 0;
  z -= attempts * 0.35;

  if (ratio >= 1.05) notes.push(`요구액보다 ${Math.round((ratio - 1) * 100)}% 많은 금액`);
  else if (ratio < 0.97) notes.push(`요구액의 ${Math.round(ratio * 100)}% 수준 (${ambition >= 15 ? '야망이 큰 선수라 민감' : '선수가 아쉬워함'})`);
  if (streak >= 3) notes.push(`${streak}연승 중이라 몸값 자신감`);
  if (ppvDiff < 0 && ask.ppvSharePercent > 0) notes.push(`PPV ${ask.ppvSharePercent}% 요구에 못 미침`);
  if (ppvDiff > 0) notes.push(`PPV 수당 +${ppvDiff}%p`);
  if (gDiff < 0) notes.push(`메인 카드 보장 ${ask.mainCardGuarantee}경기 요구에 못 미침`);
  if (gDiff > 0) notes.push(`메인 카드 보장 추가 +${gDiff}경기`);
  if (cbo) notes.push(`CBO ${cbo.nameKo} 협상력 ${cbo.attributes.negotiation}`);
  if (attempts) notes.push(`앞선 결렬 ${attempts}회로 인내심 감소`);
  const chance = Math.round(clamp(1 / (1 + Math.exp(-z)), 0.02, 0.98) * 100) / 100;
  return { chance, gauge: Math.round(chance * 100), notes };
}

/** 지금 협상 테이블을 열 수 있는지 */
export function canNegotiate(s: GameState, f: Fighter, mode: NegotiationMode): string | null {
  if (mode === 'RENEWAL' && f.status !== 'NEGOTIATING') return '재계약 협상 중인 선수가 아닙니다';
  if (mode === 'FREE_AGENT') {
    if (f.status !== 'FREE_AGENT') return 'FA 선수가 아닙니다';
    if (f.negotiation?.lockedUntil && f.negotiation.lockedUntil > s.currentWeek) return `협상 결렬 후 ${f.negotiation.lockedUntil - s.currentWeek}주 동안 협상을 거부합니다`;
  }
  return null;
}

export interface NegotiationOutcome {
  state: GameState;
  accepted: boolean;
  chance: number;
  /** 협상 종료 (재계약 결렬 → FA, FA 결렬 → 4주 잠금) */
  ended: boolean;
  message: string;
}

/** 제시안 제출: 타결 확률로 판정 (같은 주 같은 시도는 결과가 같음) */
export function submitNegotiation(state: GameState, fighterId: ID, offer: NegotiationOffer, mode: NegotiationMode): NegotiationOutcome {
  const f0 = state.fighters[fighterId];
  if (!f0) throw new Error('선수를 찾을 수 없습니다');
  const why = canNegotiate(state, f0, mode);
  if (why) throw new Error(why);
  const o: NegotiationOffer = {
    fightMoney: round1k(offer.fightMoney),
    winBonus: round1k(offer.winBonus),
    ppvSharePercent: Math.round(clamp(offer.ppvSharePercent, 0, 20)),
    mainCardGuarantee: Math.round(clamp(offer.mainCardGuarantee, 0, NEGOTIATION_CONFIG.maxGuarantee)),
  };
  if (mode === 'FREE_AGENT' && state.promotion.funds < f0.contract.signingBonus) throw new Error(`서명 보너스 ${usd(f0.contract.signingBonus)}가 부족합니다`);
  const { chance } = negotiationSatisfaction(state, f0, o, mode);
  const attempts = f0.negotiation?.attempts ?? 0;
  const accepted = weekRng(state, `nego:${fighterId}:${attempts}:${o.fightMoney}:${o.winBonus}:${o.ppvSharePercent}:${o.mainCardGuarantee}`).chance(chance);
  const terms: Partial<FighterContract> = { fightMoney: o.fightMoney, winBonus: o.winBonus, ppvSharePercent: o.ppvSharePercent, mainCardGuarantee: o.mainCardGuarantee };
  const msgOf = (s: GameState) => s.inbox.find((m) => m.category === 'AGENT_DEMAND' && !m.resolvedChoiceId && m.choices?.some((c) => c.id === 'renew') && m.relatedFighterIds.includes(fighterId));

  if (accepted) {
    let s = clone(state);
    const f = s.fighters[fighterId];
    delete f.negotiation;
    if (mode === 'RENEWAL') {
      f.contract = { ...f.contract, ...terms, fightsRemaining: NEGOTIATION_CONFIG.renewalFights };
      f.status = f.injury ? 'INJURED' : 'ACTIVE';
      f.morale = clamp(f.morale + (chance < 0.5 ? 2 : 6), 0, 100);
      const m = msgOf(s);
      if (m) {
        m.resolvedChoiceId = 'negotiated';
        m.isRead = true;
      }
      pushInbox(s, {
        category: 'AGENT_DEMAND',
        sender: `${f.nameKo} 측 에이전트`,
        priority: 'LOW',
        title: `협상 타결: ${f.nameKo} 재계약`,
        body: `파이트머니 ${usd(o.fightMoney)} · 승리 수당 ${usd(o.winBonus)}${o.ppvSharePercent ? ` · PPV ${o.ppvSharePercent}%` : ''}${o.mainCardGuarantee ? ` · 메인 카드 보장 ${o.mainCardGuarantee}경기` : ''} · ${NEGOTIATION_CONFIG.renewalFights}경기 계약.`,
        relatedFighterIds: [f.id],
      });
    } else {
      f.contract = { ...f.contract, ...terms };
      s = signFighter(s, fighterId);
    }
    return { state: s, accepted: true, chance, ended: true, message: `${f0.nameKo} 측이 제시안을 받아들였습니다 (타결 확률 ${Math.round(chance * 100)}%)` };
  }

  const s = clone(state);
  const f = s.fighters[fighterId];
  const n = attempts + 1;
  f.morale = clamp(f.morale - 3, 0, 100);
  if (n < NEGOTIATION_CONFIG.maxAttempts) {
    f.negotiation = { attempts: n, week: s.currentWeek };
    return { state: s, accepted: false, chance, ended: false, message: `결렬 ${n}/${NEGOTIATION_CONFIG.maxAttempts}: ${f.nameKo} 측이 거절했습니다. 조건을 조정해 다시 제시할 수 있습니다` };
  }
  if (mode === 'RENEWAL') {
    const m = msgOf(s);
    if (m) {
      m.resolvedChoiceId = 'negotiation_failed';
      m.isRead = true;
    }
    delete f.negotiation;
    releaseToFreeAgency(s, fighterId);
    pushInbox(s, {
      category: 'AGENT_DEMAND',
      sender: `${f.nameKo} 측 에이전트`,
      priority: 'URGENT',
      title: `협상 결렬: ${f.nameKo} FA 시장행`,
      body: `협상 테이블에서 ${NEGOTIATION_CONFIG.maxAttempts}번 결렬됐습니다. ${f.nameKo}는 FA 시장으로 나갔습니다.`,
      relatedFighterIds: [f.id],
    });
    return { state: s, accepted: false, chance, ended: true, message: `${f.nameKo}와의 재계약이 최종 결렬됐습니다 (FA 시장행)` };
  }
  f.negotiation = { attempts: 0, week: s.currentWeek, lockedUntil: s.currentWeek + NEGOTIATION_CONFIG.faLockWeeks };
  return { state: s, accepted: false, chance, ended: true, message: `${f.nameKo} 측이 협상을 중단했습니다 (${NEGOTIATION_CONFIG.faLockWeeks}주 뒤 재협상 가능)` };
}

/** 받은편지함 메시지가 협상 테이블로 열 수 있는 재계약 건이면 선수 ID */
export const negotiationTarget = (s: GameState, messageId: ID): ID | null => {
  const m = s.inbox.find((x) => x.id === messageId);
  if (!m || m.resolvedChoiceId || m.category !== 'AGENT_DEMAND' || !m.choices?.some((c) => c.id === 'renew')) return null;
  const id = m.relatedFighterIds[0];
  return id && hasOpenNegotiation(s, id) && s.fighters[id]?.status === 'NEGOTIATING' ? id : null;
};

/** 메인 카드 보장 정산: 대회가 끝난 뒤 보장이 남은 선수 */
export function settleMainCardGuarantees(s: GameState, bouts: Array<{ slot: string; fighterAId: ID; fighterBId: ID; status: string }>, eventName: string) {
  for (const b of bouts) {
    if (b.status !== 'COMPLETED') continue;
    for (const id of [b.fighterAId, b.fighterBId]) {
      const f = s.fighters[id];
      const g = f?.contract.mainCardGuarantee ?? 0;
      if (!f || g <= 0) continue;
      if (b.slot !== 'PRELIM') f.contract.mainCardGuarantee = g - 1;
      else {
        f.morale = clamp(f.morale - 8, 0, 100);
        pushInbox(s, {
          category: 'AGENT_DEMAND',
          sender: `${f.nameKo} 측 에이전트`,
          priority: 'NORMAL',
          title: `${f.nameKo}: "메인 카드 보장 계약 위반" 항의`,
          body: `${eventName}에서 메인 카드 보장(${g}경기 남음)을 받은 ${f.nameKo}가 프릴림에 배정됐습니다. 사기 -8.`,
          relatedFighterIds: [f.id],
        });
      }
    }
  }
}
