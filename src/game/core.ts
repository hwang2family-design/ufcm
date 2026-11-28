/**
 * 게임 로직 공통 도구.
 * src/game/* 함수는 모두 "GameState를 받아 새 GameState를 돌려주는" 순수 함수입니다.
 * (입력은 바꾸지 않고 내부에서 복사본을 수정) → UI(Zustand)와 분리되어 유니티 C#으로 옮기기 쉽습니다.
 */
import type { Fighter, FighterPersona, GameState, ID, InboxMessage, LedgerCategory, Money, Week } from '../types/game';
import { createRng, deriveSeed, type Rng } from '../engine/rng';

export const SAVE_VERSION = 7;

export function clone<T>(v: T): T {
  return structuredClone(v);
}

/** 상태 안의 카운터로 새 ID 발급 (상태를 직접 수정하므로 clone 후 사용) */
export function newId(s: GameState, prefix: string): ID {
  s.idCounter += 1;
  return `${prefix}-${String(s.idCounter).padStart(4, '0')}`;
}

/** 주차·용도별로 고정된 난수기 (같은 세이브에서 같은 결과) */
export function weekRng(s: GameState, salt: string): Rng {
  return createRng(deriveSeed(s.rngSeed, `${s.currentWeek}:${salt}`));
}

export function addLedger(s: GameState, category: LedgerCategory, amount: Money, description: string, relatedId?: ID) {
  s.promotion.funds += amount;
  s.ledger.push({ id: newId(s, 'led'), week: s.currentWeek, category, amount, description, relatedId });
}

export function pushInbox(s: GameState, msg: Omit<InboxMessage, 'id' | 'week' | 'isRead'> & { week?: Week }) {
  s.inbox.unshift({ ...msg, id: newId(s, 'msg'), week: msg.week ?? s.currentWeek, isRead: false });
}

/** 선택지가 있는데 아직 결정하지 않은 메시지 (FM식 필수 응답: 있으면 주간 진행 불가) */
export const pendingDecisions = (s: Pick<GameState, 'inbox'>) => s.inbox.filter((m) => m.choices?.length && !m.resolvedChoiceId);

export const signedFighters = (s: GameState) =>
  Object.values(s.fighters).filter((f) => f.status !== 'FREE_AGENT' && f.status !== 'RETIRED');

/** 소속 선수 랭킹 순 (weightClass를 주면 그 체급만, 없으면 전 체급) */
export const rankedList = (s: GameState, weightClass?: Fighter['weightClass']) =>
  signedFighters(s)
    .filter((f) => !weightClass || f.weightClass === weightClass)
    .sort((a, b) => (a.rank ?? 99) - (b.rank ?? 99) || b.popularity - a.popularity);

export const recordText = (f: Fighter) => `${f.record.wins}-${f.record.losses}-${f.record.draws}`;

export function toPersona(f: Fighter): FighterPersona {
  return {
    id: f.id,
    name: f.nameKo,
    nickname: f.nickname,
    personality: f.personality,
    style: f.style,
    origin: f.origin,
    rank: f.rank,
    record: recordText(f),
    popularity: f.popularity,
    bio: f.bio,
    personaTags: f.personaTags,
  };
}

export const usd = (n: number) => `${n < 0 ? '-' : ''}$${Math.abs(Math.round(n)).toLocaleString('en-US')}`;

export const rankLabel = (rank: number | null) => (rank === null ? 'NR' : rank === 0 ? 'C' : `#${rank}`);
