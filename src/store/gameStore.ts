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
import { finalizeFightNight, setBoutCommentary, startFightNight } from '../game/fightNight';
import { parseRoster } from '../data/roster';
import type { AiStatus } from '../ai/protocol';
import { buildCommentaryRequest, buildMediaDayRequest, fetchAiStatus, generateCommentary, generateMediaDay, type MediaDayDraft } from '../ai/client';

export type Screen = 'inbox' | 'roster' | 'scouting' | 'event' | 'fightNight';

interface Toast {
  id: number;
  kind: 'error' | 'info';
  text: string;
}

export type AiJobStatus = 'pending' | 'done' | 'failed';

interface GameStore {
  game: GameState | null;
  screen: Screen;
  selectedFighterId: ID | null;
  toasts: Toast[];

  // AI (저장하지 않는 런타임 상태)
  aiStatus: AiStatus | null;
  /** 미디어데이 생성 중일 때 지금까지 받은 내용 */
  mediaDraft: { eventId: ID; draft: MediaDayDraft } | null;
  /** 경기별 AI 중계 생성 상태 */
  commentaryJobs: Record<ID, AiJobStatus>;
  checkAi(): Promise<void>;
  setAiEnabled(on: boolean): void;
  /** 지금 AI를 쓸 수 있는지 (서버에 키가 있고 설정에서 켜져 있음) */
  aiActive(): boolean;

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
  mediaDay(eventId: ID): Promise<void>;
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
        aiStatus: null,
        mediaDraft: null,
        commentaryJobs: {},

        checkAi: async () => {
          const aiStatus = await fetchAiStatus();
          set({ aiStatus });
        },
        setAiEnabled: (on) => run((g) => ({ ...g, settings: { ...g.settings, aiEnabled: on } }), on ? 'AI 생성을 켰습니다' : '템플릿 모드로 전환했습니다'),
        aiActive: () => Boolean(get().aiStatus?.available && get().game?.settings.aiEnabled),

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
        mediaDay: async (eventId) => {
          const g = get().game;
          const event = g?.upcomingEvents.find((x) => x.id === eventId);
          if (!g || !event || get().mediaDraft) return;
          if (!get().aiActive()) return run((st) => runMediaDay(st, eventId));
          set({ mediaDraft: { eventId, draft: { headline: '', pressConference: [], socialPosts: [] } } });
          const { result, error } = await generateMediaDay(buildMediaDayRequest(g, event), (draft) => set({ mediaDraft: { eventId, draft } }));
          set({ mediaDraft: null });
          if (result) run((st) => runMediaDay(st, eventId, result), 'AI 미디어데이 완료');
          else {
            pushToast('error', `AI 생성 실패 (${error}). 기본 템플릿으로 진행합니다`);
            run((st) => runMediaDay(st, eventId));
          }
        },
        startFightNight: (eventId) => {
          run((g) => startFightNight(g, eventId));
          const g = get().game;
          const event = g?.upcomingEvents.find((x) => x.id === eventId);
          if (!g || !event || event.status !== 'LIVE' || !get().aiActive()) return;
          // 재생 순서(언더카드 → 메인)대로 생성. 끝나는 대로 템플릿 중계를 교체
          // Gemini 무료 등급은 분당 요청 수가 적어 한 번에 하나씩, Claude는 2개씩 병렬
          const queue = event.bouts.filter((b) => b.result).sort((a, b) => b.order - a.order);
          set({ commentaryJobs: Object.fromEntries(queue.map((b) => [b.id, 'pending' as AiJobStatus])) });
          let failures = 0;
          const worker = async () => {
            for (let b = queue.shift(); b; b = queue.shift()) {
              const req = buildCommentaryRequest(g, b);
              const { result } = req ? await generateCommentary(req, b.commentary) : { result: null };
              if (result) run((st) => setBoutCommentary(st, eventId, b.id, result));
              else failures++;
              set((st) => ({ commentaryJobs: { ...st.commentaryJobs, [b.id]: result ? 'done' : 'failed' } }));
            }
          };
          const parallel = get().aiStatus?.provider === 'gemini' ? 1 : 2;
          void Promise.all(Array.from({ length: parallel }, worker)).then(() => {
            if (failures) pushToast('error', `AI 중계 ${failures}경기 생성 실패, 해당 경기는 기본 템플릿 중계를 씁니다`);
          });
        },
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
