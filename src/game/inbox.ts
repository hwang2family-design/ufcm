/**
 * 받은편지함 선택지 처리. InboxEffect를 해석해 GameState에 반영합니다.
 */
import type { GameState, ID, InboxEffect } from '../types/game';
import { addLedger, clone, pushInbox } from './core';
import { findEvent, recalcEvent } from './eventPlanner';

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
      case 'RELEASE_FIGHTER': {
        const f = s.fighters[e.fighterId];
        if (f) {
          f.status = 'FREE_AGENT';
          f.rank = null;
          if (!s.freeAgentIds.includes(f.id)) s.freeAgentIds.push(f.id);
          // 랭킹 빈자리 당기기
          const ranked = Object.values(s.fighters)
            .filter((x) => x.rank !== null && x.rank > 0 && x.weightClass === f.weightClass)
            .sort((x, y) => x.rank! - y.rank!);
          ranked.forEach((x, i) => (x.rank = i + 1));
        }
        break;
      }
      case 'RESOLVE_INCIDENT':
        resolveIncident(s, e.incidentId, e.resolution, e.replacementFighterId);
        break;
      case 'ADD_SPONSOR':
        if (!s.promotion.sponsors.some((sp) => sp.id === e.sponsor.id)) s.promotion.sponsors.push({ ...e.sponsor });
        break;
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

function resolveIncident(s: GameState, incidentId: ID, resolution: 'SHORT_NOTICE_REPLACEMENT' | 'CATCHWEIGHT' | 'BOUT_CANCELLED' | 'PENDING', replacementId?: ID) {
  for (const ev of s.upcomingEvents) {
    const inc = ev.incidents.find((i) => i.id === incidentId);
    if (!inc) continue;
    inc.resolution = resolution;
    const bout = ev.bouts.find((b) => b.id === inc.boutId);
    if (!bout) return;
    if (resolution === 'SHORT_NOTICE_REPLACEMENT' && replacementId) {
      const rep = s.fighters[replacementId];
      if (!rep || rep.status !== 'ACTIVE') {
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
