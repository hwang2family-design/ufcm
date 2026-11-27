'use client';

/**
 * Zustand 스토어: UI와 게임 로직(src/game/*)을 잇는 얇은 계층.
 * 모든 액션은 순수 함수에 현재 상태를 넘기고 결과로 교체할 뿐, 계산은 하지 않습니다.
 * persist 미들웨어로 LocalStorage에 자동 저장되고, JSON 세이브 파일로 내보내기/불러오기를 지원합니다.
 */
import { create } from 'zustand';
import { createJSONStorage, persist } from 'zustand/middleware';
import type { GameState, ID, RosterFile, SaveFile } from '../types/game';
import { SAVE_VERSION } from '../game/core';
import { createNewGame } from '../game/newGame';
import { announceEvent, cancelEvent, clearBout, createEvent, runMediaDay, setBout, setPrices } from '../game/eventPlanner';
import { advanceWeek } from '../game/weekly';
import { chooseInboxOption, markAllRead, markRead } from '../game/inbox';
import { scoutFighter, signFighter } from '../game/signing';
import { finalizeFightNight, startFightNight } from '../game/fightNight';
import { parseRoster } from '../data/roster';

export type Screen = 'inbox' | 'roster' | 'scouting' | 'event' | 'fightNight';

interface Toast {
  id: number;
  kind: 'error' | 'info';
  text: string;
}

interface GameStore {
  game: GameState | null;
  screen: Screen;
  selectedFighterId: ID | null;
  toasts: Toast[];

  setScreen(screen: Screen): void;
  selectFighter(id: ID | null): void;
  dismissToast(id: number): void;

  newGame(roster?: unknown): void;
  exportSave(): string;
  importSave(json: string): void;
  resetGame(): void;

  nextWeek(): void;
  // 받은편지함
  readMessage(id: ID): void;
  readAll(): void;
  choose(messageId: ID, choiceId: ID): void;
  // 영입
  scout(fighterId: ID): void;
  sign(fighterId: ID): void;
  // 대회 편성
  createEvent(venueId: ID, week: number, name?: string): void;
  setBout(eventId: ID, order: number, a: ID, b: ID): void;
  clearBout(eventId: ID, order: number): void;
  setPrices(eventId: ID, prices: { ppvPrice?: number; ticketPrice?: number }): void;
  announce(eventId: ID): void;
  cancelEvent(eventId: ID): void;
  mediaDay(eventId: ID): void;
  // 파이트 나이트
  startFightNight(eventId: ID): void;
  finalizeFightNight(eventId: ID): void;
  setSpeed(ms: number): void;
}

let toastSeq = 0;

export const useGameStore = create<GameStore>()(
  persist(
    (set, get) => {
      /** 순수 함수 실행. 실패하면 상태는 그대로 두고 에러 토스트 */
      const run = (fn: (g: GameState) => GameState, ok?: string) => {
        const g = get().game;
        if (!g) return;
        try {
          const next = fn(g);
          set({ game: next });
          if (ok) pushToast('info', ok);
        } catch (e) {
          pushToast('error', e instanceof Error ? e.message : String(e));
        }
      };
      const pushToast = (kind: Toast['kind'], text: string) => {
        const id = ++toastSeq;
        set((st) => ({ toasts: [...st.toasts, { id, kind, text }] }));
        setTimeout(() => get().dismissToast(id), 4000);
      };

      return {
        game: null,
        screen: 'inbox',
        selectedFighterId: null,
        toasts: [],

        setScreen: (screen) => set({ screen }),
        selectFighter: (id) => set({ selectedFighterId: id }),
        dismissToast: (id) => set((st) => ({ toasts: st.toasts.filter((t) => t.id !== id) })),

        newGame: (roster) => {
          try {
            const r: RosterFile | undefined = roster ? parseRoster(roster) : undefined;
            set({ game: createNewGame(undefined, r), screen: 'inbox' });
          } catch (e) {
            pushToast('error', e instanceof Error ? e.message : String(e));
          }
        },
        exportSave: () => {
          const g = get().game;
          const save: SaveFile = { format: 'mma-promoter-save', saveVersion: SAVE_VERSION, savedAt: new Date().toISOString(), state: g! };
          return JSON.stringify(save);
        },
        importSave: (json) => {
          try {
            const data = JSON.parse(json) as SaveFile;
            if (data.format !== 'mma-promoter-save' || !data.state) throw new Error('세이브 파일 형식이 아닙니다');
            if (data.saveVersion > SAVE_VERSION) throw new Error('더 새로운 버전의 세이브입니다');
            set({ game: data.state, screen: 'inbox' });
            pushToast('info', `${data.state.currentWeek}주차 세이브를 불러왔습니다`);
          } catch (e) {
            pushToast('error', e instanceof Error ? e.message : '세이브를 읽을 수 없습니다');
          }
        },
        resetGame: () => set({ game: null, screen: 'inbox' }),

        nextWeek: () => run(advanceWeek),
        readMessage: (id) => run((g) => markRead(g, id)),
        readAll: () => run(markAllRead),
        choose: (m, c) => run((g) => chooseInboxOption(g, m, c)),
        scout: (id) => run((g) => scoutFighter(g, id), '스카우팅 리포트가 도착했습니다'),
        sign: (id) => run((g) => signFighter(g, id), '영입 완료!'),
        createEvent: (venueId, week, name) => run((g) => createEvent(g, { venueId, week, name })),
        setBout: (e, o, a, b) => run((g) => setBout(g, e, o, a, b)),
        clearBout: (e, o) => run((g) => clearBout(g, e, o)),
        setPrices: (e, p) => run((g) => setPrices(g, e, p)),
        announce: (e) => run((g) => announceEvent(g, e), '대진이 확정되었습니다'),
        cancelEvent: (e) => run((g) => cancelEvent(g, e)),
        mediaDay: (e) => run((g) => runMediaDay(g, e)),
        startFightNight: (e) => run((g) => startFightNight(g, e)),
        finalizeFightNight: (e) => run((g) => finalizeFightNight(g, e), '대회 정산이 완료되었습니다'),
        setSpeed: (ms) => run((g) => ({ ...g, settings: { ...g.settings, simulationSpeedMs: ms } })),
      };
    },
    {
      name: 'mma-promoter-save',
      version: SAVE_VERSION,
      storage: createJSONStorage(() => localStorage),
      partialize: (st) => ({ game: st.game, screen: st.screen }),
    },
  ),
);
