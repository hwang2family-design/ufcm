'use client';

/**
 * Zustand 스토어: UI와 게임 로직(src/game/*)을 잇는 얇은 계층.
 * 모든 액션은 순수 함수에 현재 상태를 넘기고 결과로 교체할 뿐, 계산은 하지 않습니다.
 * persist 미들웨어로 LocalStorage에 자동 저장되고, JSON 세이브 파일로 내보내기/불러오기를 지원합니다.
 */
import { create } from 'zustand';
import { createJSONStorage, persist } from 'zustand/middleware';
import type { EventTier, FacilityKey, GameMode, GameState, ID, MediaStance, ProgramKind, RetirementAction, RosterFile, SaveFile, TrainingFocus, ViewMode } from '../types/game';
import { applyFighterEdit, createCustomFighter, type FighterDraft } from '../game/editor';
import { launchProgram, passProgramOffer, signProgramOffer } from '../game/programs';
import { adviseRetirement, decideRetirement, releaseFighter } from '../game/retirement';
import { upgradeFacility, FACILITY_INFO } from '../game/facilities';
import { forceDreamMatch, sandboxResetAll, setGameMode } from '../game/sandbox';
import { setTrainingFocus } from '../game/training';
import { acceptBoutRequest, declineBoutRequest } from '../game/boutRequests';
import { placeCallout } from '../game/calloutBoard';
import { setInterimTitle } from '../game/interim';
import { pendingDecisions, SAVE_VERSION } from '../game/core';
import { fireStaff, hireStaff, setAutoDelegate } from '../game/staff';
import { applyScheduleRecommendation, autoFillCard, AUTO_FILL_KO, delegateWholeEvent, type AutoFillPreset } from '../game/matchmaker';
import { markNewsRead } from '../game/news';
import { createNewGame } from '../game/newGame';
import { announceEvent, cancelEvent, clearBout, createEvent, mediaBrawlers, runMediaDay, setBout, setPrices, slotForOrder, SLOT_LABEL } from '../game/eventPlanner';
import { advanceWeek } from '../game/weekly';
import { chooseInboxOption, markAllRead, markRead } from '../game/inbox';
import { scoutFighter, signFighter } from '../game/signing';
import { submitNegotiation, type NegotiationMode, type NegotiationOffer } from '../game/negotiation';
import { awardNightBonuses, declareFinishBonus, fillTemplateCommentary, finalizeFightNight, setBoutCommentary, setViewMode, startFightNight } from '../game/fightNight';
import { parseRoster } from '../data/roster';
import { migrateGameState } from '../game/migrate';
import { changeFighterWeightClass, weightClassLabel } from '../game/weightClass';
import type { WeightClass } from '../types/game';
import type { AiStatus } from '../ai/protocol';
import { buildCommentaryRequest, buildMediaDayRequest, fetchAiStatus, generateCommentary, generateMediaDay, type MediaDayDraft } from '../ai/client';

export type Screen = 'inbox' | 'roster' | 'rosterMgmt' | 'scouting' | 'event' | 'requests' | 'fightNight' | 'programs' | 'staff' | 'news';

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
  /** 대회 계획표에서 편집 중인 대회 (null = 가장 가까운 대회) */
  selectedEventId: ID | null;
  /** 받은편지함에서 선택한 메시지 */
  selectedMessageId: ID | null;
  toasts: Toast[];

  // AI (저장하지 않는 런타임 상태)
  aiStatus: AiStatus | null;
  /** 미디어데이 생성 중일 때 지금까지 받은 내용 */
  mediaDraft: { eventId: ID; draft: MediaDayDraft } | null;
  /** AI 모드에서 미디어데이 생성 실패 (템플릿으로 대체하지 않고 다시 시도하게 함) */
  mediaError: { eventId: ID; message: string } | null;
  /** 경기별 AI 중계 생성 상태와 실패 사유 */
  commentaryJobs: Record<ID, AiJobStatus>;
  commentaryErrors: Record<ID, string>;
  checkAi(): Promise<void>;
  setAiEnabled(on: boolean): void;
  /** AI 모드인지 (서버에 키가 있고 설정에서 AI를 선택). AI 모드면 AI 결과만 사용 */
  aiActive(): boolean;
  /** LIVE 대회에서 AI 중계가 없는 경기의 생성을 시작 (이미 진행 중이면 무시) */
  ensureCommentary(eventId: ID): void;
  retryCommentary(eventId: ID, boutId: ID): void;
  /** 템플릿 모드에서 중계가 비어 있는 경기를 템플릿으로 채움 */
  fillTemplate(eventId: ID): void;

  setScreen(screen: Screen): void;
  selectFighter(id: ID | null): void;
  /** 계획표에서 대회 선택 후 대회 편성 화면으로 이동 */
  openEvent(id: ID | null): void;
  dismissToast(id: number): void;
  selectMessage(id: ID | null): void;
  /** 필수 응답: 받은편지함으로 이동해 가장 먼저 처리할 미응답 메시지를 선택 */
  focusPending(): void;

  newGame(roster?: unknown, mode?: GameMode): void;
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
  setTrainingFocus(id: ID, focus: TrainingFocus): void;
  sign(fighterId: ID): void;
  // 대회 편성
  createEvent(venueId: ID, week: number, name?: string, tier?: EventTier): void;
  setBout(eventId: ID, order: number, a: ID, b: ID, interim?: boolean): void;
  /** [잠정 타이틀전으로 지정] 토글 */
  setInterimTitle(eventId: ID, order: number, on: boolean): void;
  clearBout(eventId: ID, order: number): void;
  setPrices(eventId: ID, prices: { ppvPrice?: number; ticketPrice?: number }): void;
  announce(eventId: ID): void;
  cancelEvent(eventId: ID): void;
  mediaDay(eventId: ID, stance?: MediaStance): Promise<void>;
  /** 수석 매치메이커 추천 일정으로 대회 생성 */
  createRecommendedEvent(): void;
  autoFill(eventId: ID, preset: AutoFillPreset): void;
  /** 수석 매치메이커에게 대회 하나를 통째로 위임 (일정·편성·확정·보고) */
  delegateEvent(announce: boolean): void;
  // 스태프 / 워룸
  hireStaff(id: ID): void;
  fireStaff(id: ID): void;
  setAutoDelegate(on: boolean): void;
  // 뉴스
  readNews(id: ID | 'ALL'): void;
  // 경기 요청함
  acceptRequest(requestId: ID): void;
  /** 콜아웃 & 라이벌리 보드: 매치업을 빈 슬롯에 즉시 배치 */
  placeCallout(eventId: ID, callerId: ID, targetId: ID): void;
  declineRequest(requestId: ID): void;
  // 파이트 나이트
  startFightNight(eventId: ID): void;
  finalizeFightNight(eventId: ID): void;
  /** 계약 협상 테이블 (재계약·FA 영입) */
  negotiationTable: { fighterId: ID; mode: NegotiationMode } | null;
  openNegotiation(fighterId: ID, mode: NegotiationMode): void;
  closeNegotiation(): void;
  /** 제시안 제출. 결과 문구를 반환 (모달에 표시) */
  submitOffer(offer: NegotiationOffer): { accepted: boolean; ended: boolean; message: string } | null;
  /** 생중계 중 [+$50,000 즉석 피니시 보너스 선언] */
  declareFinishBonus(eventId: ID, boutId: ID, fromRound: number): void;
  setSpeed(ms: number): void;
  /** 관전 모드 (상세 관전 = 라운드 인터미션 정지 / 자동 진행) */
  setViewMode(eventId: ID, boutIds: ID[], mode: ViewMode): void;
  /** 오늘 밤의 보너스 수여 후 정산 */
  awardBonusesAndFinalize(eventId: ID, fotnBoutId: ID | null, potnFighterIds: ID[]): void;
  // 인게임 에디터
  editFighter(id: ID, draft: FighterDraft): boolean;
  createFighter(draft: FighterDraft, dest: 'ROSTER' | 'FA'): ID | null;
  // 등용문
  launchProgram(kind: ProgramKind, invites: ID[], coachIds?: [ID, ID], weightClass?: WeightClass): void;
  signProgramOffer(seasonId: ID, fighterId: ID): void;
  passProgramOffer(seasonId: ID, fighterId: ID): void;
  // 로스터 관리 · 은퇴
  decideRetirement(fighterId: ID, action: RetirementAction): void;
  adviseRetirement(fighterId: ID): void;
  releaseFighter(fighterId: ID): void;
  changeWeightClass(fighterId: ID, to: WeightClass): void;
  // 시설 · 모드
  upgradeFacility(key: FacilityKey): void;
  setGameMode(mode: GameMode): void;
  sandboxReset(): void;
  forceDreamMatch(eventId: ID, order: number, a: ID, b: ID): void;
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
        selectedEventId: null,
        selectedMessageId: null,
        toasts: [],
        aiStatus: null,
        mediaDraft: null,
        mediaError: null,
        commentaryJobs: {},
        negotiationTable: null,
        commentaryErrors: {},

        checkAi: async () => {
          const aiStatus = await fetchAiStatus();
          set({ aiStatus });
        },
        setAiEnabled: (on) => {
          run((g) => ({ ...g, settings: { ...g.settings, aiEnabled: on } }), on ? 'AI 모드: AI가 쓴 내용만 사용합니다' : '템플릿 모드로 전환했습니다');
          const live = get().game?.upcomingEvents.find((e) => e.status === 'LIVE');
          set({ mediaError: null, ...(on ? {} : { commentaryJobs: {}, commentaryErrors: {} }) });
          if (!live) return;
          if (on) get().ensureCommentary(live.id);
          else run((g) => fillTemplateCommentary(g, live.id)); // 템플릿 모드에선 비어 있는 중계를 템플릿으로 채움
        },
        aiActive: () => Boolean(get().aiStatus?.available && get().game?.settings.aiEnabled),

        ensureCommentary: (eventId) => {
          const g = get().game;
          const event = g?.upcomingEvents.find((x) => x.id === eventId);
          if (!g || !event || event.status !== 'LIVE' || !get().aiActive()) return;
          // 재생 순서(메인카드 → 메인)대로 생성. AI 모드에서는 AI 중계가 준비된 경기부터 재생
          const jobs = get().commentaryJobs;
          const queue = event.bouts
            // 프릴림은 결과 요약만 보여 주므로 AI 중계는 메인 카드에만 (호출 수 절약)
            .filter((b) => b.result && (b.slot !== 'PRELIM' || event.viewModes?.[b.id] === 'DETAILED') && b.commentary?.source !== 'AI' && jobs[b.id] !== 'pending')
            .sort((a, b) => b.order - a.order);
          if (!queue.length) return;
          set((st) => ({
            commentaryJobs: { ...st.commentaryJobs, ...Object.fromEntries(queue.map((b) => [b.id, 'pending' as AiJobStatus])) },
            commentaryErrors: Object.fromEntries(Object.entries(st.commentaryErrors).filter(([id]) => !queue.some((b) => b.id === id))),
          }));
          const worker = async () => {
            for (let b = queue.shift(); b; b = queue.shift()) {
              const req = buildCommentaryRequest(get().game!, b);
              let result = null;
              let error = '중계 요청을 만들 수 없습니다';
              // 무료 등급 요청 한도(429) 등을 고려해 잠깐 쉬었다가 최대 3번 시도. 템플릿으로 대체하지 않음
              for (let attempt = 0; req && attempt < 3 && !result; attempt++) {
                if (attempt) await new Promise((r) => setTimeout(r, attempt * 10_000));
                if (!get().aiActive()) return;
                const r = await generateCommentary(req, undefined);
                result = r.result;
                error = r.error ?? error;
              }
              if (result) run((st) => setBoutCommentary(st, eventId, b.id, result));
              set((st) => ({
                commentaryJobs: { ...st.commentaryJobs, [b.id]: result ? 'done' : 'failed' },
                commentaryErrors: result ? st.commentaryErrors : { ...st.commentaryErrors, [b.id]: error },
              }));
            }
          };
          // Gemini 무료 등급은 분당 요청 수가 적어 한 번에 하나씩, Claude는 2개씩 병렬
          const parallel = get().aiStatus?.provider === 'gemini' ? 1 : 2;
          void Promise.all(Array.from({ length: parallel }, worker));
        },
        fillTemplate: (eventId) => run((g) => fillTemplateCommentary(g, eventId)),
        retryCommentary: (eventId, boutId) => {
          set((st) => ({ commentaryJobs: { ...st.commentaryJobs, [boutId]: 'failed' } }));
          get().ensureCommentary(eventId);
        },

        setScreen: (screen) => set({ screen }),
        selectFighter: (id) => set({ selectedFighterId: id }),
        openEvent: (id) => set({ selectedEventId: id, screen: 'event' }),
        dismissToast: (id) => set((st) => ({ toasts: st.toasts.filter((t) => t.id !== id) })),
        selectMessage: (id) => {
          set({ selectedMessageId: id });
          if (id) get().readMessage(id);
        },
        focusPending: () => {
          const g = get().game;
          if (!g) return;
          // 긴급도 순: URGENT → 대회 주간 → 오래된 것부터
          const pending = pendingDecisions(g).sort((a, b) => Number(b.priority === 'URGENT') - Number(a.priority === 'URGENT') || a.week - b.week);
          set({ screen: 'inbox' });
          if (pending[0]) get().selectMessage(pending[0].id);
        },

        newGame: (roster, mode = 'NORMAL') => {
          try {
            const r: RosterFile | undefined = roster ? parseRoster(roster) : undefined;
            const g = createNewGame(undefined, r);
            set({ game: mode === 'SANDBOX' ? setGameMode(g, 'SANDBOX') : g, screen: 'inbox' });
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
            set({ game: migrateGameState(data.state, data.saveVersion ?? 1), screen: 'inbox' });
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
        setTrainingFocus: (id, focus) => run((g) => setTrainingFocus(g, id, focus)),
        sign: (id) => run((g) => signFighter(g, id), '영입 완료!'),
        createEvent: (venueId, week, name, tier) => {
          const before = new Set(get().game?.upcomingEvents.map((e) => e.id));
          run((g) => createEvent(g, { venueId, week, name, tier }), '계획표에 대회를 등록했습니다');
          const added = get().game?.upcomingEvents.find((e) => !before.has(e.id));
          if (added) set({ selectedEventId: added.id });
        },
        setBout: (e, o, a, b, interim) => run((g) => setBout(g, e, o, a, b, { manual: true, interim })),
        setInterimTitle: (e, o, on) => run((g) => setInterimTitle(g, e, o, on), on ? '잠정 타이틀전으로 지정했습니다' : '잠정 타이틀전 지정을 해제했습니다'),
        clearBout: (e, o) => run((g) => clearBout(g, e, o)),
        setPrices: (e, p) => run((g) => setPrices(g, e, p)),
        announce: (e) => run((g) => announceEvent(g, e), '대진이 확정되었습니다'),
        cancelEvent: (e) => {
          run((g) => cancelEvent(g, e));
          if (get().selectedEventId === e) set({ selectedEventId: null });
        },
        createRecommendedEvent: () => {
          const before = new Set(get().game?.upcomingEvents.map((e) => e.id));
          run(applyScheduleRecommendation, '수석 매치메이커 추천 일정으로 대회를 등록했습니다');
          const added = get().game?.upcomingEvents.find((e) => !before.has(e.id));
          if (added) set({ selectedEventId: added.id });
        },
        autoFill: (eventId, preset) => {
          let filled = 0;
          run((g) => {
            const r = autoFillCard(g, eventId, preset);
            filled = r.filled;
            return r.state;
          });
          pushToast('info', filled ? `[${AUTO_FILL_KO[preset].name}] 빈 슬롯 ${filled}경기를 채웠습니다` : '채울 수 있는 선수 조합이 없습니다 (회복·부상·재대결 제외)');
        },
        delegateEvent: (announce) => {
          let result: { eventId: string; filled: number; size: number; announced: boolean; name: string } | null = null;
          run((g) => {
            const r = delegateWholeEvent(g, { announce });
            result = { eventId: r.eventId, filled: r.filled, size: r.size, announced: r.announced, name: r.state.upcomingEvents.find((e) => e.id === r.eventId)?.name ?? '' };
            return r.state;
          });
          const r = result as { eventId: string; filled: number; size: number; announced: boolean; name: string } | null;
          if (!r) return;
          set({ selectedEventId: r.eventId });
          pushToast('info', r.announced ? `${r.name}: 매치메이커가 일정·대진 편성·확정까지 마쳤습니다 (받은편지함 보고서)` : `${r.name}: 매치메이커가 편성했습니다. 검토 후 대진을 확정하세요 (받은편지함 보고서)`);
        },
        hireStaff: (id) => run((g) => hireStaff(g, id), '스태프를 고용했습니다'),
        fireStaff: (id) => run((g) => fireStaff(g, id), '스태프와 계약을 해지했습니다'),
        setAutoDelegate: (on) => run((g) => setAutoDelegate(g, on), on ? '언랭커 재계약을 CBO에게 맡깁니다' : '언랭커 재계약도 직접 협상합니다'),
        readNews: (id) => run((g) => markNewsRead(g, id)),
        acceptRequest: (id) => run((g) => acceptBoutRequest(g, id), '요청을 수락해 대진을 잡았습니다'),
        placeCallout: (eventId, callerId, targetId) => {
          let msg = '';
          run((g) => {
            const r = placeCallout(g, eventId, callerId, targetId);
            msg = `${g.fighters[callerId]?.nameKo} vs ${g.fighters[targetId]?.nameKo}: ${SLOT_LABEL[slotForOrder(r.order)]} (${r.order + 1}번 슬롯)에 배치했습니다`;
            return r.state;
          });
          if (msg) pushToast('info', msg);
        },
        declineRequest: (id) => run((g) => declineBoutRequest(g, id)),
        mediaDay: async (eventId, stance = 'RESPECT_TITLE') => {
          const g = get().game;
          const event = g?.upcomingEvents.find((x) => x.id === eventId);
          if (!g || !event || get().mediaDraft) return;
          if (!get().aiStatus) await get().checkAi();
          if (!get().aiActive()) return run((st) => runMediaDay(st, eventId, undefined, stance));
          // AI 모드: AI가 쓴 기자회견만 사용. 실패하면 한 번 더 시도하고, 그래도 안 되면 오류와 재시도 버튼
          set({ mediaError: null });
          let result: Awaited<ReturnType<typeof generateMediaDay>>['result'] = null;
          let error: string | undefined;
          for (let attempt = 0; attempt < 2 && !result; attempt++) {
            if (attempt) await new Promise((r) => setTimeout(r, 10_000));
            set({ mediaDraft: { eventId, draft: { headline: '', pressConference: [], socialPosts: [] } } });
            ({ result, error } = await generateMediaDay(buildMediaDayRequest(g, event, stance, mediaBrawlers(g, event, stance)), (draft) => set({ mediaDraft: { eventId, draft } })));
          }
          set({ mediaDraft: null });
          if (result) {
            const final = result;
            run((st) => runMediaDay(st, eventId, final, stance), 'AI 미디어데이 완료');
          } else set({ mediaError: { eventId, message: error ?? '알 수 없는 오류' } });
        },
        startFightNight: (eventId) => {
          const ai = get().aiActive();
          // AI 모드에서는 템플릿 중계를 만들지 않음. 경기별 AI 중계가 준비되면 재생
          run((g) => startFightNight(g, eventId, { withTemplateCommentary: !ai }));
          if (ai) get().ensureCommentary(eventId);
        },
        finalizeFightNight: (e) => run((g) => finalizeFightNight(g, e), '대회 정산이 완료되었습니다'),
        openNegotiation: (fighterId, mode) => set({ negotiationTable: { fighterId, mode } }),
        closeNegotiation: () => set({ negotiationTable: null }),
        submitOffer: (offer) => {
          const g = get().game;
          const t = get().negotiationTable;
          if (!g || !t) return null;
          try {
            const r = submitNegotiation(g, t.fighterId, offer, t.mode);
            set({ game: r.state });
            pushToast(r.accepted ? 'info' : 'error', r.message);
            return { accepted: r.accepted, ended: r.ended, message: r.message };
          } catch (e) {
            const message = e instanceof Error ? e.message : String(e);
            pushToast('error', message);
            return { accepted: false, ended: false, message };
          }
        },
        declareFinishBonus: (eventId, boutId, fromRound) => {
          const ai = get().aiActive();
          run((g) => declareFinishBonus(g, eventId, boutId, fromRound, { withTemplateCommentary: !ai }), '백스테이지에서 즉석 피니시 보너스 $50,000를 선언했습니다! 선수들이 더 공격적으로 나섭니다');
          if (ai) {
            set((st) => ({ commentaryJobs: Object.fromEntries(Object.entries(st.commentaryJobs).filter(([id]) => !st.game?.upcomingEvents.find((e) => e.id === eventId)?.liveFinishBonus?.coveredBoutIds.includes(id))) }));
            get().ensureCommentary(eventId);
          }
        },
        setSpeed: (ms) => run((g) => ({ ...g, settings: { ...g.settings, simulationSpeedMs: ms } })),
        setViewMode: (eventId, boutIds, mode) => run((g) => setViewMode(g, eventId, boutIds, mode)),
        awardBonusesAndFinalize: (eventId, fotn, potn) => {
          const g = get().game;
          if (!g) return;
          try {
            const next = finalizeFightNight(awardNightBonuses(g, eventId, fotn, potn), eventId);
            set({ game: next });
            pushToast('info', '오늘 밤의 보너스를 수여하고 대회 정산을 마쳤습니다');
          } catch (e) {
            pushToast('error', e instanceof Error ? e.message : String(e));
          }
        },
        editFighter: (id, draft) => {
          const before = get().game;
          run((g) => applyFighterEdit(g, id, draft), '선수 정보를 저장했습니다');
          return get().game !== before;
        },
        createFighter: (draft, dest) => {
          let id: ID | null = null;
          run((g) => {
            const r = createCustomFighter(g, draft, dest);
            id = r.id;
            return r.state;
          }, dest === 'ROSTER' ? '신규 파이터를 로스터에 등록했습니다' : '신규 파이터를 FA 풀에 등록했습니다');
          return id;
        },
        launchProgram: (kind, invites, coachIds, weightClass) => run((g) => launchProgram(g, kind, invites, { ...(coachIds ? { coachIds } : {}), ...(weightClass ? { weightClass } : {}) }), '시즌을 개막했습니다'),
        signProgramOffer: (seasonId, fighterId) => run((g) => signProgramOffer(g, seasonId, fighterId), '정식 계약을 체결했습니다'),
        passProgramOffer: (seasonId, fighterId) => run((g) => passProgramOffer(g, seasonId, fighterId)),
        decideRetirement: (fighterId, action) => {
          let msg = '';
          run((g) => {
            const r = decideRetirement(g, fighterId, action);
            msg = r.message;
            return r.state;
          });
          if (msg) pushToast('info', msg);
        },
        adviseRetirement: (fighterId) => {
          let msg = '';
          run((g) => {
            const r = adviseRetirement(g, fighterId);
            msg = r.message;
            return r.state;
          });
          if (msg) pushToast('info', msg);
        },
        releaseFighter: (fighterId) => run((g) => releaseFighter(g, fighterId), '방출했습니다. 선수는 FA 시장으로 나갑니다'),
        changeWeightClass: (fighterId, to) => run((g) => changeFighterWeightClass(g, fighterId, to), `${weightClassLabel(to)}으로 체급을 옮겼습니다`),
        upgradeFacility: (key) => run((g) => upgradeFacility(g, key), `${FACILITY_INFO[key].name} 시설을 업그레이드했습니다`),
        setGameMode: (mode) => run((g) => setGameMode(g, mode), mode === 'SANDBOX' ? '샌드박스 모드: 자금 무한, 초기화·드림 매치 해금' : '일반 모드로 전환했습니다'),
        sandboxReset: () => {
          let n = 0;
          run((g) => {
            const r = sandboxResetAll(g);
            n = r.count;
            return r.state;
          });
          pushToast('info', `쿨다운·부상을 초기화했습니다 (${n}명)`);
        },
        forceDreamMatch: (eventId, order, a, b) => run((g) => forceDreamMatch(g, eventId, order, a, b), '드림 매치를 강제로 성사시켰습니다!'),
      };
    },
    {
      name: 'mma-promoter-save',
      version: SAVE_VERSION,
      storage: createJSONStorage(() => localStorage),
      partialize: (st) => ({ game: st.game, screen: st.screen }),
      migrate: (persisted, version) => {
        const p = (persisted ?? {}) as { game?: GameState | null; screen?: Screen };
        try {
          return { ...p, game: p.game ? migrateGameState(p.game, version) : null };
        } catch {
          return { ...p, game: null };
        }
      },
    },
  ),
);
