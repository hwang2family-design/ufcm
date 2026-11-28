/**
 * 난이도 & 샌드박스 모드
 * - 일반 모드: 기본 규칙 (자금이 바닥나면 파산)
 * - 샌드박스 모드: 자금 무한 (부족하면 자동 보충, 파산 없음), 쿨다운·부상 즉시 초기화,
 *   랭킹·계약·회복 기간을 무시하는 [드림 매치 강제 성사]
 */
import type { GameMode, GameState, ID } from '../types/game';
import { addLedger, clone, pushInbox, usd } from './core';
import { findEvent, setBout, slotForOrder } from './eventPlanner';
import { refillRankings } from './contracts';

export const SANDBOX_CONFIG = {
  /** 이 금액 아래로 내려가면 자동 보충 */
  floor: 20_000_000,
  /** 휴식 기간 초기화: 마지막 경기를 이 주수 전으로 (장기 미출전 경고 18주보다 짧게) */
  resetIdleWeeks: 17,
} as const;

export const isSandbox = (s: Pick<GameState, 'settings'>) => s.settings.gameMode === 'SANDBOX';

/** 샌드박스 자금 보충 (상태 직접 수정) */
export function sandboxTopUp(s: GameState) {
  if (!isSandbox(s) || s.promotion.funds >= SANDBOX_CONFIG.floor) return;
  addLedger(s, 'OTHER', SANDBOX_CONFIG.floor - s.promotion.funds, '샌드박스 모드 자금 보충');
}

export function setGameMode(state: GameState, mode: GameMode): GameState {
  const s = clone(state);
  s.settings.gameMode = mode;
  if (mode === 'SANDBOX') {
    if (s.gameOver === 'BANKRUPT') s.gameOver = null;
    sandboxTopUp(s);
  }
  pushInbox(s, {
    category: 'SYSTEM',
    sender: '비서실',
    priority: 'LOW',
    title: mode === 'SANDBOX' ? '샌드박스 모드 활성화' : '일반 모드로 전환',
    body:
      mode === 'SANDBOX'
        ? `자금이 ${usd(SANDBOX_CONFIG.floor)} 아래로 내려가면 자동으로 보충되고 파산하지 않습니다. 로스터 화면의 [쿨다운·부상 초기화]와 대회 편성 화면의 [드림 매치 강제 성사]를 쓸 수 있습니다.`
        : '일반 규칙으로 돌아왔습니다. 자금이 바닥나면 파산합니다.',
    relatedFighterIds: [],
  });
  return s;
}

/** 쿨다운·부상 즉시 초기화 (소속 선수 전원) */
export function sandboxResetAll(state: GameState): { state: GameState; count: number } {
  if (!isSandbox(state)) throw new Error('샌드박스 모드에서만 쓸 수 있습니다');
  const s = clone(state);
  let count = 0;
  for (const f of Object.values(s.fighters)) {
    if (f.status === 'FREE_AGENT' || f.status === 'RETIRED') continue;
    let touched = false;
    if (f.injury || f.status === 'INJURED') {
      f.injury = null;
      if (f.status === 'INJURED') f.status = 'ACTIVE';
      touched = true;
    }
    if (f.lastFightWeek !== null && s.currentWeek - f.lastFightWeek < SANDBOX_CONFIG.resetIdleWeeks) {
      f.lastFightWeek = s.currentWeek - SANDBOX_CONFIG.resetIdleWeeks;
      touched = true;
    }
    if (touched) count++;
  }
  return { state: s, count };
}

/**
 * [드림 매치 강제 성사]: 어떤 두 선수든 바로 대진에 넣음
 * FA·부상·협상 중·은퇴 고민 선수도 출전 가능 상태로 만들고, 회복 기간과 카드 위계는 무시합니다.
 * 은퇴한 선수는 복귀시킵니다 (랭킹 밖).
 */
export function forceDreamMatch(state: GameState, eventId: ID, order: number, aId: ID, bId: ID): GameState {
  if (!isSandbox(state)) throw new Error('샌드박스 모드에서만 쓸 수 있습니다');
  const ev = findEvent(state, eventId);
  if (!ev || ev.status !== 'PLANNING') throw new Error('편성 중인 대회에만 드림 매치를 넣을 수 있습니다');
  if (aId === bId) throw new Error('같은 선수끼리는 붙일 수 없습니다');
  let s = clone(state);
  for (const id of [aId, bId]) {
    const f = s.fighters[id];
    if (!f) throw new Error('없는 선수입니다');
    if (f.status === 'FREE_AGENT') {
      s.freeAgentIds = s.freeAgentIds.filter((x) => x !== id);
      f.contract = { ...f.contract, signingBonus: 0, fightsRemaining: Math.max(1, f.contract.fightsRemaining) };
      f.joinedWeek = s.currentWeek;
      f.scouting = { ...f.scouting, isScouted: true };
    }
    if (f.status === 'RETIRED') delete f.retirement;
    if (f.contract.fightsRemaining <= 0) f.contract = { ...f.contract, fightsRemaining: 1 };
    f.injury = null;
    f.status = 'ACTIVE';
    // 이 대회 다른 슬롯에 있으면 빼기 (다른 대회 배정은 그대로 막힘)
    const e = findEvent(s, eventId)!;
    e.bouts = e.bouts.filter((b) => b.order === order || (b.fighterAId !== id && b.fighterBId !== id));
  }
  refillRankings(s, s.fighters[aId].weightClass);
  s = setBout(s, eventId, order, aId, bId, { dreamMatch: true });
  const e = findEvent(s, eventId)!;
  const b = e.bouts.find((x) => x.order === order)!;
  // 메인 이벤트가 아니면 챔피언이 있어도 타이틀은 걸리지 않음, 메인이면 5라운드
  b.rounds = slotForOrder(order) === 'MAIN_EVENT' || b.isTitleFight ? 5 : 3;
  return s;
}
