/**
 * 받은편지함 선택지 처리. InboxEffect를 해석해 GameState에 반영합니다.
 */
import type { GameState, ID, InboxEffect } from '../types/game';
import { addLedger, clone, pushInbox, usd, weekRng } from './core';
import { refillRankings } from './contracts';
import { findEvent, recalcEvent } from './eventPlanner';
import { applyRetirementDecision } from './retirement';
import { applyWeightClassDecision, WEIGHT_CLASS_CONFIG } from './weightClass';

const clamp100 = (v: number) => Math.max(0, Math.min(100, Math.round(v * 10) / 10));

export function applyEffects(s: GameState, effects: InboxEffect[], reason: string) {
  for (const e of effects) {
    switch (e.type) {
      case 'FUNDS':
        addLedger(s, 'OTHER', e.amount, reason);
        break;
      case 'PRESTIGE':
        s.promotion.prestige = clamp100(s.promotion.prestige + e.amount);
        break;
      case 'MORALE': {
        const f = s.fighters[e.fighterId];
        if (f) f.morale = clamp100(f.morale + e.amount);
        break;
      }
      case 'POPULARITY': {
        const f = s.fighters[e.fighterId];
        if (f) f.popularity = Math.max(1, clamp100(f.popularity + e.amount));
        break;
      }
      case 'RIVALRY': {
        const a = s.fighters[e.fighterId];
        const b = s.fighters[e.targetId];
        if (a && b) {
          a.rivalries[b.id] = clamp100((a.rivalries[b.id] ?? 0) + e.amount);
          b.rivalries[a.id] = clamp100((b.rivalries[a.id] ?? 0) + e.amount);
        }
        break;
      }
      case 'CONTRACT': {
        const f = s.fighters[e.fighterId];
        if (f) f.contract = { ...f.contract, ...e.changes };
        break;
      }
      case 'RELEASE_FIGHTER':
        releaseToFreeAgency(s, e.fighterId);
        break;
      case 'RENEW_CONTRACT': {
        const f = s.fighters[e.fighterId];
        if (f) {
          f.contract = { ...f.contract, ...e.changes };
          f.status = f.injury ? 'INJURED' : 'ACTIVE';
        }
        break;
      }
      case 'COUNTER_OFFER': {
        const f = s.fighters[e.fighterId];
        if (!f) break;
        if (weekRng(s, `counter:${f.id}`).chance(e.successChance)) {
          f.contract = { ...f.contract, ...e.changes };
          f.status = f.injury ? 'INJURED' : 'ACTIVE';
          f.morale = clamp100(f.morale - 3);
          pushInbox(s, {
            category: 'AGENT_DEMAND',
            sender: `${f.nameKo} 측 에이전트`,
            priority: 'NORMAL',
            title: `${f.nameKo} 절충안 수락`,
            body: `파이트머니 ${usd(f.contract.fightMoney)}, ${f.contract.fightsRemaining}경기 조건으로 재계약했습니다. 선수는 다소 아쉬워합니다 (사기 -3).`,
            relatedFighterIds: [f.id],
          });
        } else {
          releaseToFreeAgency(s, f.id);
          pushInbox(s, {
            category: 'AGENT_DEMAND',
            sender: `${f.nameKo} 측 에이전트`,
            priority: 'URGENT',
            title: `협상 결렬: ${f.nameKo} FA 시장행`,
            body: `에이전트가 절충안을 거절했습니다. ${f.nameKo}는 FA 시장으로 나갔습니다. 다시 데려오려면 서명 보너스를 내고 영입해야 합니다.`,
            relatedFighterIds: [f.id],
          });
        }
        break;
      }
      case 'RESOLVE_INCIDENT':
        resolveIncident(s, e.incidentId, e.resolution, e.replacementFighterId);
        break;
      case 'ADD_SPONSOR':
        if (!s.promotion.sponsors.some((sp) => sp.id === e.sponsor.id)) s.promotion.sponsors.push({ ...e.sponsor });
        break;
      case 'RENEW_STAFF': {
        const m = s.staff.find((x) => x.id === e.staffId);
        if (m) {
          m.weeklySalary = e.weeklySalary;
          m.contractWeeks = e.contractWeeks;
        }
        break;
      }
      case 'RELEASE_STAFF': {
        const m = s.staff.find((x) => x.id === e.staffId);
        if (m) {
          s.staff = s.staff.filter((x) => x.id !== m.id);
          s.staffPool.push(m);
        }
        break;
      }
      case 'RETIREMENT_DECISION':
        applyRetirementDecision(s, e.fighterId, e.action);
        break;
      case 'WEIGHT_CLASS_CHANGE': {
        const f = s.fighters[e.fighterId];
        // 권고: 야망 높은 선수일수록 현 체급 고집 (기본 55%, 야망 1당 ∓3%p)
        const accept = f ? Math.max(0.15, Math.min(0.9, WEIGHT_CLASS_CONFIG.adviseAcceptBase - (f.hiddenStats.ambition - 10) * 0.03)) : 0;
        const rng = weekRng(s, `wc-advise:${e.fighterId}`);
        applyWeightClassDecision(s, e.fighterId, e.to, e.mode, () => rng.chance(accept));
        break;
      }
      case 'EVENT_HYPE': {
        const ev = findEvent(s, e.eventId);
        if (ev) {
          ev.hype.penalties -= e.amount;
          recalcEvent(s, ev);
        }
        break;
      }
    }
  }
}

/** 방출·협상 결렬: FA 시장으로. 챔피언이었다면 1위가 챔피언을 승계하고 랭킹을 다시 채움 */
export function releaseToFreeAgency(s: GameState, fighterId: ID) {
  const f = s.fighters[fighterId];
  if (!f || f.status === 'FREE_AGENT' || f.status === 'RETIRED') return;
  const wasChampion = f.rank === 0;
  f.status = 'FREE_AGENT';
  f.rank = null;
  // FA 요구 조건: 현재 조건 유지 + 서명 보너스
  f.contract = { ...f.contract, fightsRemaining: 4, signingBonus: Math.max(f.contract.signingBonus, Math.round(f.contract.fightMoney / 1000) * 1000) };
  if (!s.freeAgentIds.includes(f.id)) s.freeAgentIds.push(f.id);
  refillRankings(s, f.weightClass);
  if (wasChampion) {
    const champ = Object.values(s.fighters).find((x) => x.rank === 0 && x.weightClass === f.weightClass && x.status !== 'FREE_AGENT' && x.status !== 'RETIRED');
    if (champ) {
      pushInbox(s, { category: 'MEDIA', sender: '홍보팀', priority: 'URGENT', title: `챔피언 공석: ${champ.nameKo} 승계`, body: `${f.nameKo}가 단체를 떠나 벨트가 공석이 되었습니다. 1위였던 ${champ.nameKo}가 챔피언으로 인정됩니다.`, relatedFighterIds: [champ.id, f.id] });
    }
  }
}

function resolveIncident(s: GameState, incidentId: ID, resolution: 'SHORT_NOTICE_REPLACEMENT' | 'CATCHWEIGHT' | 'BOUT_CANCELLED' | 'PENDING', replacementId?: ID) {
  for (const ev of s.upcomingEvents) {
    const inc = ev.incidents.find((i) => i.id === incidentId);
    if (!inc) continue;
    inc.resolution = resolution;
    const bout = ev.bouts.find((b) => b.id === inc.boutId);
    if (!bout) return;
    if (resolution === 'SHORT_NOTICE_REPLACEMENT' && replacementId) {
      const rep = s.fighters[replacementId];
      // 이미 다른 경기 대체로 투입됐거나(같은 대회 2경기 방지) 다른 대회에 잡힌 선수면 경기 취소
      const busy = s.upcomingEvents.some((e) =>
        e.bouts.some((b) => b.id !== bout.id && b.status !== 'CANCELLED' && (b.fighterAId === replacementId || b.fighterBId === replacementId)),
      );
      if (!rep || rep.status !== 'ACTIVE' || busy) {
        bout.status = 'CANCELLED';
        inc.resolution = 'BOUT_CANCELLED';
      } else {
        if (bout.fighterAId === inc.fighterId) bout.fighterAId = replacementId;
        else bout.fighterBId = replacementId;
        bout.isShortNotice = true;
        bout.shortNoticeFighterId = replacementId;
        inc.replacementFighterId = replacementId;
        if (bout.isTitleFight && ![bout.fighterAId, bout.fighterBId].some((id) => s.fighters[id].rank === 0)) bout.isTitleFight = false;
        rep.morale = clamp100(rep.morale + 5);
      }
    } else if (resolution === 'CATCHWEIGHT') {
      const f = s.fighters[inc.fighterId];
      const fine = Math.round((f.contract.fightMoney * (inc.finePercent ?? 20)) / 100);
      addLedger(s, 'FINE_INCOME', fine, `${f.nameKo} 계체 실패 벌금`, f.id);
      f.morale = clamp100(f.morale - 10);
      f.popularity = Math.max(1, f.popularity - 3);
      if (bout.isTitleFight) bout.isTitleFight = false; // 계체 실패 시 타이틀 박탈 (도전자 승리 시에도 벨트 없음)
    } else if (resolution === 'BOUT_CANCELLED') {
      bout.status = 'CANCELLED';
    }
    recalcEvent(s, ev);
    return;
  }
}

export function chooseInboxOption(state: GameState, messageId: ID, choiceId: ID): GameState {
  const s = clone(state);
  const msg = s.inbox.find((m) => m.id === messageId);
  if (!msg || msg.resolvedChoiceId) return state;
  const choice = msg.choices?.find((c) => c.id === choiceId);
  if (!choice) return state;
  msg.resolvedChoiceId = choice.id;
  msg.isRead = true;
  applyEffects(s, choice.effects, msg.title);
  return s;
}

export function markRead(state: GameState, messageId: ID): GameState {
  const msg = state.inbox.find((m) => m.id === messageId);
  if (!msg || msg.isRead) return state;
  const s = clone(state);
  s.inbox.find((m) => m.id === messageId)!.isRead = true;
  return s;
}

export function markAllRead(state: GameState): GameState {
  const s = clone(state);
  s.inbox.forEach((m) => (m.isRead = true));
  return s;
}

/** 기한이 지난 미결정 메시지는 마지막 선택지(기본값)로 처리 */
export function expireInbox(s: GameState) {
  for (const msg of s.inbox) {
    if (msg.choices?.length && !msg.resolvedChoiceId && msg.expiresWeek !== undefined && msg.expiresWeek < s.currentWeek) {
      const def = msg.choices[msg.choices.length - 1];
      msg.resolvedChoiceId = def.id;
      applyEffects(s, def.effects, msg.title);
      pushInbox(s, {
        category: 'SYSTEM',
        sender: '비서실',
        priority: 'LOW',
        title: `결정 기한 경과: ${msg.title}`,
        body: `기한 내에 결정하지 않아 "${def.label}"(으)로 처리했습니다.`,
        relatedFighterIds: msg.relatedFighterIds,
      });
    }
  }
}
