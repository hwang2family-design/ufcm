'use client';

import { NegotiationDialog } from './negotiation-dialog';
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { AlertTriangle, Briefcase, CalendarDays, ChevronRight, ClipboardList, Download, FlaskConical, HandMetal, Inbox, Newspaper, RotateCcw, Search, Settings, Sparkles, Swords, Tv, Upload, Users } from 'lucide-react';
import type { GameMode, GameState } from '@/types/game';
import { isSandbox } from '@/game/sandbox';
import { ProgramsScreen } from './screens/programs-screen';
import { RosterManagementScreen } from './screens/roster-management-screen';
import { useGameStore, type Screen } from '@/store/gameStore';
import { Button } from '@/components/ui/button';
import { Progress } from '@/components/ui/progress';
import { cn } from '@/lib/utils';
import { pendingDecisions, usd } from '@/game/core';
import { unreadNews } from '@/game/news';
import { StaffScreen } from './screens/staff-screen';
import { NewsScreen } from './screens/news-screen';
import { activeEvent } from '@/game/eventPlanner';
import { eventToday, OTT_GOAL } from '@/game/weekly';
import { FighterDialog } from './fighter-dialog';
import { InboxScreen } from './screens/inbox-screen';
import { RosterScreen } from './screens/roster-screen';
import { BUILTIN_ROSTERS } from '@/data/roster';
import { activeClasses, weightClassKo } from '@/game/weightClass';
import { ScoutingScreen } from './screens/scouting-screen';
import { EventScreen } from './screens/event-screen';
import { FightNightScreen } from './screens/fight-night-screen';
import { RequestsScreen } from './screens/requests-screen';
import { weekToDateString } from '@/game/calendar';

const MENU: Array<{ id: Screen; label: string; icon: typeof Inbox }> = [
  { id: 'inbox', label: '받은편지함', icon: Inbox },
  { id: 'roster', label: '로스터 & 랭킹', icon: Users },
  { id: 'rosterMgmt', label: '로스터 관리', icon: ClipboardList },
  { id: 'scouting', label: 'FA 스카우팅', icon: Search },
  { id: 'event', label: '대회 편성 & 미디어', icon: CalendarDays },
  { id: 'requests', label: '경기 요청함', icon: HandMetal },
  { id: 'programs', label: '컨텐더 / TUF', icon: Tv },
  { id: 'fightNight', label: '파이트 나이트', icon: Swords },
  { id: 'news', label: '뉴스 기사', icon: Newspaper },
  { id: 'staff', label: '스태프 / 워룸', icon: Briefcase },
];

export function GameShell() {
  // persist 미들웨어가 LocalStorage에서 복원한 뒤에 렌더 (서버 렌더와 불일치 방지)
  const mounted = useSyncExternalStore(
    (cb) => useGameStore.persist.onFinishHydration(cb),
    () => useGameStore.persist.hasHydrated(),
    () => false,
  );
  const game = useGameStore((s) => s.game);
  const checkAi = useGameStore((s) => s.checkAi);
  useEffect(() => {
    void checkAi();
  }, [checkAi]);

  if (!mounted) return <div className="grid h-full place-items-center text-muted-foreground">불러오는 중…</div>;
  if (!game) return <NewGameScreen />;
  return (
    <div className="flex h-full flex-col">
      <TopBar />
      <div className="flex min-h-0 flex-1">
        <Sidebar />
        <main className="min-w-0 flex-1 overflow-y-auto p-5">
          <CurrentScreen />
        </main>
      </div>
      <FighterDialog />
      <NegotiationDialog />
      <Toasts />
    </div>
  );
}

function CurrentScreen() {
  const screen = useGameStore((s) => s.screen);
  switch (screen) {
    case 'inbox':
      return <InboxScreen />;
    case 'roster':
      return <RosterScreen />;
    case 'scouting':
      return <ScoutingScreen />;
    case 'event':
      return <EventScreen />;
    case 'requests':
      return <RequestsScreen />;
    case 'fightNight':
      return <FightNightScreen />;
    case 'staff':
      return <StaffScreen />;
    case 'news':
      return <NewsScreen />;
    case 'rosterMgmt':
      return <RosterManagementScreen />;
    case 'programs':
      return <ProgramsScreen />;
  }
}

function TopBar() {
  const game = useGameStore((s) => s.game)!;
  const nextWeek = useGameStore((s) => s.nextWeek);
  const setScreen = useGameStore((s) => s.setScreen);
  const focusPending = useGameStore((s) => s.focusPending);
  const pending = pendingDecisions(game).length;
  const today = eventToday(game);
  const ev = activeEvent(game);
  const p = game.promotion;

  return (
    <header className="flex h-14 shrink-0 items-center gap-5 whitespace-nowrap border-b bg-card px-4">
      <div className="flex min-w-0 items-center gap-2">
        <div className="grid size-8 shrink-0 place-items-center rounded bg-primary text-sm font-black text-white">{p.shortName}</div>
        <div className="min-w-0 leading-tight">
          <div className="max-w-52 truncate text-sm font-bold" title={p.name}>{p.name}</div>
          <div className="text-[11px] text-muted-foreground">{divisionLine(game)}</div>
        </div>
      </div>
      <Stat label="오늘" value={`${weekToDateString(game.startDate, game.currentWeek)} · ${game.currentWeek}주차`} />
      <Stat label="보유 자금" value={usd(p.funds)} className={p.funds < 1_000_000 ? 'text-destructive' : ''} />
      <div className="w-36">
        <div className="flex justify-between text-[11px] text-muted-foreground">
          <span>단체 평판</span>
          <span className="font-semibold text-foreground tabular">{p.prestige} / 100</span>
        </div>
        <Progress value={p.prestige} className="mt-1" />
      </div>
      <div className="w-36">
        <div className="flex justify-between text-[11px] text-muted-foreground">
          <span>OTT 중계권</span>
          <span className="font-semibold text-foreground tabular">{Math.round(p.ottDealProgress)}%</span>
        </div>
        <Progress value={(p.ottDealProgress / OTT_GOAL) * 100} className="mt-1" indicatorClassName="bg-sky-400" />
      </div>
      {ev && (
        <Stat
          label="다음 대회"
          value={ev.week === game.currentWeek ? `${ev.name} · 오늘!` : `${ev.name} · ${weekToDateString(game.startDate, ev.week).slice(6)} (D-${ev.week - game.currentWeek}주)`}
          className={ev.week === game.currentWeek ? 'text-primary' : ''}
        />
      )}
      <div className="ml-auto flex items-center gap-3">
        {isSandbox(game) && (
          <span className="flex items-center gap-1 rounded border border-fuchsia-400/40 bg-fuchsia-500/15 px-2 py-1 text-[11px] font-semibold text-fuchsia-200" title="자금 무한 · 파산 없음 · 쿨다운 초기화 · 드림 매치">
            <FlaskConical className="size-3.5" /> 샌드박스
          </span>
        )}
        <AiChip />
        <SettingsMenu />
        {game.gameOver ? (
          <span className="rounded bg-destructive/20 px-3 py-2 text-sm font-bold text-red-300">{game.gameOver === 'BANKRUPT' ? '파산 · 게임 오버' : 'OTT 계약 달성!'}</span>
        ) : today ? (
          <Button onClick={() => setScreen('fightNight')}>
            <Swords /> 파이트 나이트 진행
          </Button>
        ) : pending > 0 ? (
          // FM식 필수 응답: 결정이 남아 있으면 다음 주로 넘어갈 수 없음
          <Button className="bg-warning text-black hover:bg-warning/90" onClick={focusPending} title="결정이 필요한 메시지를 모두 처리해야 다음 주로 넘어갈 수 있습니다">
            <AlertTriangle /> 응답 필요 ({pending}건)
          </Button>
        ) : (
          <Button onClick={nextWeek}>
            다음 주 진행 <ChevronRight />
          </Button>
        )}
      </div>
    </header>
  );
}

/** 상단 설정 메뉴: 게임 모드(일반/샌드박스)를 언제든 전환 */
function SettingsMenu() {
  const mode = useGameStore((s) => s.game?.settings.gameMode ?? 'NORMAL');
  const setGameMode = useGameStore((s) => s.setGameMode);
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => ref.current && !ref.current.contains(e.target as Node) && setOpen(false);
    document.addEventListener('mousedown', close);
    return () => document.removeEventListener('mousedown', close);
  }, [open]);
  return (
    <div ref={ref} className="relative">
      <Button variant="ghost" size="icon" aria-label="설정" title="설정" onClick={() => setOpen((v) => !v)}>
        <Settings />
      </Button>
      {open && (
        <div className="absolute right-0 top-11 z-50 w-72 whitespace-normal rounded-lg border bg-card p-3 shadow-xl">
          <h4 className="text-xs font-semibold uppercase text-muted-foreground">게임 모드</h4>
          <div className="mt-2 grid gap-1.5">
            {MODES.map((m) => (
              <button
                key={m.id}
                type="button"
                onClick={() => {
                  if (m.id !== mode) setGameMode(m.id);
                  setOpen(false);
                }}
                className={cn('rounded-md border px-3 py-2 text-left', m.id === mode ? 'border-primary bg-primary/10' : 'hover:bg-secondary')}
              >
                <div className="text-sm font-semibold">
                  {m.label} {m.id === mode && <span className="text-xs text-primary">· 사용 중</span>}
                </div>
                <div className="text-[11px] text-muted-foreground">{m.desc}</div>
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

const MODES: Array<{ id: GameMode; label: string; desc: string }> = [
  { id: 'NORMAL', label: '일반 모드', desc: '자금이 바닥나면 파산합니다. 부상·휴식 기간과 계약 규칙을 그대로 따릅니다.' },
  { id: 'SANDBOX', label: '샌드박스 모드', desc: '자금 무한(파산 없음), 쿨다운·부상 즉시 초기화, 어떤 두 선수든 [드림 매치 강제 성사].' },
];

/** AI / 템플릿 모드 선택. AI 모드면 AI가 쓰는 곳은 AI 결과만 사용 (템플릿 대체 없음) */
function AiChip() {
  const status = useGameStore((s) => s.aiStatus);
  const enabled = useGameStore((s) => s.game!.settings.aiEnabled);
  const setAiEnabled = useGameStore((s) => s.setAiEnabled);
  const available = Boolean(status?.available);
  const aiMode = available && enabled;
  const providerName = status?.provider === 'gemini' ? 'Gemini' : 'Claude';
  const aiTitle = !status
    ? 'AI 연결 확인 중'
    : available
      ? `${providerName} (${status.model}) 연결됨. AI 모드에서는 기자회견·중계·인터뷰·SNS·콜아웃을 AI만 씁니다.`
      : `AI 사용 불가: ${status.reason ?? '연결 안 됨'}. 로컬에서 .env.local에 GEMINI_API_KEY(무료)를 넣으면 선택할 수 있습니다.`;
  const seg = 'flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-40';
  return (
    <div className="flex overflow-hidden rounded-full border" role="radiogroup" aria-label="서사 생성 방식">
      <button
        type="button"
        role="radio"
        aria-checked={aiMode}
        title={aiTitle}
        disabled={!available}
        onClick={() => !aiMode && setAiEnabled(true)}
        className={cn(seg, aiMode ? 'bg-violet-500/25 text-violet-100' : 'text-muted-foreground hover:bg-secondary')}
      >
        <Sparkles className="size-3.5" /> AI
      </button>
      <button
        type="button"
        role="radio"
        aria-checked={!aiMode}
        title="기본 템플릿으로 기자회견과 중계를 만듭니다"
        onClick={() => aiMode && setAiEnabled(false)}
        className={cn(seg, 'border-l', !aiMode ? 'bg-secondary text-foreground' : 'text-muted-foreground hover:bg-secondary')}
      >
        템플릿
      </button>
    </div>
  );
}

function Stat({ label, value, className }: { label: string; value: string; className?: string }) {
  return (
    <div className="leading-tight">
      <div className="text-[11px] text-muted-foreground">{label}</div>
      <div className={cn('max-w-64 truncate text-sm font-bold tabular', className)} title={value}>{value}</div>
    </div>
  );
}

function Sidebar() {
  const game = useGameStore((s) => s.game)!;
  const screen = useGameStore((s) => s.screen);
  const setScreen = useGameStore((s) => s.setScreen);
  const unread = game.inbox.filter((m) => !m.isRead).length;
  const pending = game.inbox.filter((m) => m.choices?.length && !m.resolvedChoiceId).length;
  const requests = (game.boutRequests ?? []).filter((r) => r.status === 'PENDING').length;
  const news = unreadNews(game);

  return (
    <nav className="flex w-56 shrink-0 flex-col border-r bg-card/50 p-2">
      {MENU.map((m) => (
        <button
          key={m.id}
          onClick={() => setScreen(m.id)}
          className={cn(
            'flex items-center gap-3 rounded-md px-3 py-2.5 text-sm transition-colors',
            screen === m.id ? 'bg-primary/15 font-semibold text-primary' : 'text-muted-foreground hover:bg-accent hover:text-foreground',
          )}
        >
          <m.icon className="size-4" />
          <span className="flex-1 text-left">{m.label}</span>
          {m.id === 'inbox' && unread > 0 && <span className="rounded-full bg-primary px-1.5 text-[11px] font-bold text-white">{unread}</span>}
          {m.id === 'inbox' && pending > 0 && unread === 0 && <span className="rounded-full bg-warning px-1.5 text-[11px] font-bold text-black">{pending}</span>}
          {m.id === 'requests' && requests > 0 && <span className="rounded-full bg-warning px-1.5 text-[11px] font-bold text-black">{requests}</span>}
          {m.id === 'news' && news > 0 && <span className="rounded-full bg-sky-500 px-1.5 text-[11px] font-bold text-white">{news}</span>}
        </button>
      ))}
      <SaveMenu />
    </nav>
  );
}

function SaveMenu() {
  const exportSave = useGameStore((s) => s.exportSave);
  const importSave = useGameStore((s) => s.importSave);
  const resetGame = useGameStore((s) => s.resetGame);
  const week = useGameStore((s) => s.game?.currentWeek);
  const fileRef = useRef<HTMLInputElement>(null);
  const [confirmReset, setConfirmReset] = useState(false);

  const download = () => {
    const blob = new Blob([exportSave()], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `mma-promoter-week${week}.json`;
    a.click();
    URL.revokeObjectURL(a.href);
  };

  return (
    <div className="mt-auto space-y-1 border-t pt-2">
      <p className="px-3 text-[11px] text-muted-foreground">자동 저장됨 (브라우저)</p>
      <Button variant="ghost" size="sm" className="w-full justify-start" onClick={download}>
        <Download /> 세이브 내보내기
      </Button>
      <Button variant="ghost" size="sm" className="w-full justify-start" onClick={() => fileRef.current?.click()}>
        <Upload /> 세이브 불러오기
      </Button>
      <input
        ref={fileRef}
        type="file"
        accept="application/json"
        className="hidden"
        onChange={async (e) => {
          const file = e.target.files?.[0];
          if (file) importSave(await file.text());
          e.target.value = '';
        }}
      />
      <Button
        variant={confirmReset ? 'destructive' : 'ghost'}
        size="sm"
        className="w-full justify-start"
        onClick={() => (confirmReset ? resetGame() : setConfirmReset(true))}
        onBlur={() => setConfirmReset(false)}
      >
        <RotateCcw /> {confirmReset ? '정말 새로 시작?' : '새 게임'}
      </Button>
    </div>
  );
}

function NewGameScreen() {
  const newGame = useGameStore((s) => s.newGame);
  const importSave = useGameStore((s) => s.importSave);
  const saveRef = useRef<HTMLInputElement>(null);
  const modRef = useRef<HTMLInputElement>(null);
  const [mode, setMode] = useState<GameMode>('NORMAL');

  return (
    <div className="grid h-full place-items-center p-6">
      <div className="w-full max-w-lg rounded-xl border bg-card p-8 text-center">
        <div className="mx-auto grid size-14 place-items-center rounded-lg bg-primary text-xl font-black text-white">UFA</div>
        <h1 className="mt-4 text-2xl font-bold">MMA Promoter AI</h1>
        <p className="mt-2 text-sm text-muted-foreground">가상 격투기 단체 UFA의 대표가 되어 대진을 짜고, 스타를 영입하고, 흥행으로 OTT 중계권을 따내세요.</p>
        <div className="mt-6 grid grid-cols-2 gap-2 text-left">
          {MODES.map((m) => (
            <button key={m.id} type="button" onClick={() => setMode(m.id)} className={cn('rounded-md border px-3 py-2', mode === m.id ? 'border-primary bg-primary/10' : 'hover:bg-secondary')}>
              <div className="text-sm font-semibold">{m.label}</div>
              <div className="text-[11px] leading-snug text-muted-foreground">{m.desc}</div>
            </button>
          ))}
        </div>
        <div className="mt-3 flex flex-col gap-2">
          {BUILTIN_ROSTERS.map((r, i) => (
            <Button key={r.id} size="lg" variant={i === 0 ? 'default' : 'secondary'} className="h-auto flex-col gap-0 py-2" onClick={() => newGame(r.load(), mode)}>
              <span>새 게임 · {r.name}</span>
              <span className="text-xs font-normal opacity-75">{r.description}</span>
            </Button>
          ))}
          <Button variant="outline" onClick={() => saveRef.current?.click()}>
            <Upload /> 세이브 파일 불러오기
          </Button>
          <Button variant="ghost" size="sm" onClick={() => modRef.current?.click()}>
            커스텀 로스터(JSON 모드)로 시작
          </Button>
        </div>
        <input ref={saveRef} type="file" accept="application/json" className="hidden" onChange={async (e) => e.target.files?.[0] && importSave(await e.target.files[0].text())} />
        <input
          ref={modRef}
          type="file"
          accept="application/json"
          className="hidden"
          onChange={async (e) => {
            const file = e.target.files?.[0];
            if (!file) return;
            try {
              newGame(JSON.parse(await file.text()), mode);
            } catch {
              newGame({}, mode);
            }
          }}
        />
      </div>
      <Toasts />
    </div>
  );
}

function Toasts() {
  const toasts = useGameStore((s) => s.toasts);
  const dismiss = useGameStore((s) => s.dismissToast);
  return (
    <div className="fixed bottom-4 right-4 z-[60] flex w-80 flex-col gap-2">
      {toasts.map((t) => (
        <button
          key={t.id}
          onClick={() => dismiss(t.id)}
          className={cn('whitespace-pre-line rounded-md border px-4 py-3 text-left text-sm shadow-lg', t.kind === 'error' ? 'border-destructive/50 bg-red-950 text-red-200' : 'bg-card')}
        >
          {t.text}
        </button>
      ))}
    </div>
  );
}

/** 헤더 부제: 운영 체급 (예: "페더급 · 라이트급 · 웰터급") */
function divisionLine(game: GameState): string {
  const classes = activeClasses(game);
  return classes.length > 1 ? classes.map(weightClassKo).join(' · ') : `${weightClassKo(classes[0] ?? 'LIGHTWEIGHT')} 프로토타입`;
}
