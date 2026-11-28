'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { FastForward, Loader2, Play, Receipt as ReceiptIcon, SkipForward, Sparkles, Swords, Trophy } from 'lucide-react';
import type { Bout, FightEvent, GameState, TurnLog } from '@/types/game';
import { useGameStore } from '@/store/gameStore';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Table, TBody, TD, TH, THead, TR } from '@/components/ui/table';
import { cn } from '@/lib/utils';
import { rankLabel, recordText, usd } from '@/game/core';
import { activeEvent, SLOT_LABEL } from '@/game/eventPlanner';
import { weekLabel, weekLabelShort } from '@/game/calendar';
import { TierBadge } from './event-screen';
import { eventToday } from '@/game/weekly';
import { resultLabel, resultTime } from '@/game/narrativeTemplates';
import { fmtTime } from '@/engine/matchSimulator';
import { FighterLink, RankChip } from '../fighter-bits';

const SPEEDS = [
  { label: '느리게', ms: 300 },
  { label: '보통', ms: 120 },
  { label: '빠르게', ms: 40 },
];

export function FightNightScreen() {
  const game = useGameStore((s) => s.game)!;
  const today = eventToday(game);
  const [showReceiptOf, setShowReceiptOf] = useState<string | null>(null);

  if (today?.status === 'LIVE') return <LiveEvent game={game} event={today} onFinalized={setShowReceiptOf} />;
  if (today) return <PreFight game={game} event={today} />;

  const receiptEvent = game.pastEvents.find((e) => e.id === showReceiptOf);
  return (
    <div className="space-y-4">
      <h1 className="text-lg font-bold">파이트 나이트</h1>
      {receiptEvent ? (
        <>
          <Button variant="ghost" size="sm" onClick={() => setShowReceiptOf(null)}>
            ← 대회 목록
          </Button>
          <EventReceipt game={game} event={receiptEvent} />
        </>
      ) : (
        <>
          <NextEventNotice game={game} />
          <Card>
            <CardHeader>
              <CardTitle>지난 대회</CardTitle>
            </CardHeader>
            <CardContent>
              {game.pastEvents.length === 0 ? (
                <p className="text-sm text-muted-foreground">아직 개최한 대회가 없습니다.</p>
              ) : (
                <Table>
                  <THead>
                    <TR className="hover:bg-transparent">
                      <TH>대회</TH>
                      <TH>날짜</TH>
                      <TH>메인 이벤트</TH>
                      <TH className="text-right">Hype</TH>
                      <TH className="text-right">순이익</TH>
                      <TH className="text-right">평판</TH>
                      <TH />
                    </TR>
                  </THead>
                  <TBody>
                    {game.pastEvents.map((e) => {
                      const main = e.bouts.find((b) => b.order === 0)!;
                      return (
                        <TR key={e.id}>
                          <TD className="font-medium">
                            <span className="flex items-center gap-1.5">
                              <TierBadge tier={e.tier} /> {e.name}
                            </span>
                          </TD>
                          <TD className="text-xs text-muted-foreground">{weekLabelShort(game, e.week)}</TD>
                          <TD>
                            {game.fighters[main.fighterAId].nameKo} vs {game.fighters[main.fighterBId].nameKo}
                          </TD>
                          <TD className="text-right tabular">{e.hype.total}</TD>
                          <TD className={cn('text-right tabular', (e.financials?.netProfit ?? 0) >= 0 ? 'text-success' : 'text-destructive')}>{usd(e.financials?.netProfit ?? 0)}</TD>
                          <TD className="text-right tabular">{e.financials?.prestigeChange}</TD>
                          <TD>
                            <Button variant="ghost" size="sm" onClick={() => setShowReceiptOf(e.id)}>
                              <ReceiptIcon /> 영수증
                            </Button>
                          </TD>
                        </TR>
                      );
                    })}
                  </TBody>
                </Table>
              )}
            </CardContent>
          </Card>
        </>
      )}
    </div>
  );
}

function NextEventNotice({ game }: { game: GameState }) {
  const setScreen = useGameStore((s) => s.setScreen);
  const ev = activeEvent(game);
  return (
    <Card>
      <CardContent className="flex items-center gap-4 pt-4">
        <Swords className="size-8 text-muted-foreground" />
        {ev ? (
          <p className="text-sm">
            다음 대회 <b>{ev.name}</b>은 {weekLabel(game, ev.week)}입니다 ({ev.week - game.currentWeek}주 남음). 대회 주차가 되면 여기서 경기를 진행합니다.
          </p>
        ) : (
          <p className="text-sm">예정된 대회가 없습니다.</p>
        )}
        {!ev && (
          <Button className="ml-auto" onClick={() => setScreen('event')}>
            대회 편성하러 가기
          </Button>
        )}
      </CardContent>
    </Card>
  );
}

function PreFight({ game, event }: { game: GameState; event: FightEvent }) {
  const start = useGameStore((s) => s.startFightNight);
  const aiOn = useGameStore((s) => Boolean(s.aiStatus?.available && s.game?.settings.aiEnabled));
  const pending = event.incidents.filter((i) => i.resolution === 'PENDING').length;
  const venue = game.venues.find((v) => v.id === event.venueId)!;
  return (
    <div className="mx-auto max-w-3xl space-y-4">
      <div className="text-center">
        <p className="text-xs uppercase tracking-widest text-primary">Fight Night · {venue.name}</p>
        <h1 className="mt-1 text-3xl font-black">{event.name}</h1>
        <p className="mt-1 flex items-center justify-center gap-2 text-sm text-muted-foreground">
          <TierBadge tier={event.tier} /> {weekLabel(game, event.week)} · 사전 흥행도 {event.hype.total}
        </p>
      </div>
      <h2 className="text-xs font-bold uppercase tracking-wide text-muted-foreground">프릴림 (먼저 진행, 결과 요약)</h2>
      <div className="grid gap-1.5 sm:grid-cols-2">
        {[...event.bouts]
          .filter((b) => b.slot === 'PRELIM')
          .sort((a, b) => b.order - a.order)
          .map((b) => (
            <div key={b.id} className={cn('flex items-center gap-2 rounded-md border bg-card px-3 py-2 text-xs', b.status === 'CANCELLED' && 'opacity-40')}>
              <FighterLink f={game.fighters[b.fighterAId]} showRank />
              <span className="font-black text-muted-foreground">VS</span>
              <FighterLink f={game.fighters[b.fighterBId]} showRank />
              {b.isShortNotice && <Badge variant="warning">대체</Badge>}
              {b.status === 'CANCELLED' && <Badge variant="destructive">취소</Badge>}
            </div>
          ))}
      </div>
      <h2 className="pt-2 text-xs font-bold uppercase tracking-wide text-muted-foreground">메인 카드</h2>
      {[...event.bouts].filter((b) => b.slot !== 'PRELIM').sort((a, b) => a.order - b.order).map((b) => (
        <Card key={b.id} className={cn(b.status === 'CANCELLED' && 'opacity-40')}>
          <CardContent className="flex items-center gap-3 pt-4">
            <span className="w-24 text-xs font-bold text-primary">{SLOT_LABEL[b.slot]}</span>
            <FighterLink f={game.fighters[b.fighterAId]} showRank />
            <span className="text-xs font-black text-muted-foreground">VS</span>
            <FighterLink f={game.fighters[b.fighterBId]} showRank />
            <span className="ml-auto flex gap-1">
              {b.isTitleFight && <Badge className="bg-amber-400/20 text-amber-300">타이틀전</Badge>}
              {b.isShortNotice && <Badge variant="warning">긴급 대체</Badge>}
              {b.status === 'CANCELLED' && <Badge variant="destructive">취소</Badge>}
            </span>
          </CardContent>
        </Card>
      ))}
      {pending > 0 && <p className="text-center text-sm text-warning">결정하지 않은 돌발 상황 {pending}건은 경기 취소로 처리됩니다.</p>}
      <div className="text-center">
        <Button size="lg" onClick={() => start(event.id)}>
          <Play /> 대회 시작
        </Button>
        {aiOn && <p className="mt-2 text-xs text-violet-300">AI 모드: 메인 카드 경기마다 AI가 중계를 쓰고, 준비된 경기부터 시작합니다. 프릴림은 결과 요약으로 보여 줍니다.</p>}
      </div>
    </div>
  );
}

function LiveEvent({ game, event, onFinalized }: { game: GameState; event: FightEvent; onFinalized: (id: string) => void }) {
  const finalize = useGameStore((s) => s.finalizeFightNight);
  const speed = useGameStore((s) => s.game!.settings.simulationSpeedMs);
  const setSpeed = useGameStore((s) => s.setSpeed);
  // 프릴림은 요약 리스트로 먼저 보여 주고, 재생·중계는 메인 카드 5경기 중심
  const bouts = useMemo(() => event.bouts.filter((b) => b.result && b.slot !== 'PRELIM').sort((a, b) => b.order - a.order), [event.bouts]);
  const prelims = useMemo(() => event.bouts.filter((b) => b.result && b.slot === 'PRELIM').sort((a, b) => b.order - a.order), [event.bouts]);
  const [boutIdx, setBoutIdx] = useState(0);
  const [logIdx, setLogIdx] = useState(0);
  const [playing, setPlaying] = useState(true);
  const bout = bouts[boutIdx];
  const logs = bout?.result?.turnLogs ?? [];
  const done = logIdx >= logs.length;
  const allDone = done && boutIdx === bouts.length - 1;

  // AI 모드: AI 중계가 준비된 경기만 재생 (템플릿 중계를 먼저 보여주지 않음)
  const aiKnown = useGameStore((s) => s.aiStatus !== null);
  const aiMode = useGameStore((s) => Boolean(s.aiStatus?.available && s.game?.settings.aiEnabled));
  const ensureCommentary = useGameStore((s) => s.ensureCommentary);
  const fillTemplate = useGameStore((s) => s.fillTemplate);
  const ready = !bout || (aiMode ? bout.commentary?.source === 'AI' : Boolean(bout.commentary));
  useEffect(() => {
    if (!aiKnown) return;
    if (aiMode) ensureCommentary(event.id);
    else fillTemplate(event.id);
  }, [aiKnown, aiMode, event.id, ensureCommentary, fillTemplate]);

  useEffect(() => {
    if (!playing || done || !ready) return;
    const t = setInterval(() => setLogIdx((i) => Math.min(logs.length, i + 1)), speed);
    return () => clearInterval(t);
  }, [playing, done, ready, speed, logs.length]);

  if (!bout) {
    return (
      <div className="space-y-4 text-center">
        {prelims.length > 0 && <PrelimSummary game={game} prelims={prelims} />}
        <p className="text-sm text-muted-foreground">진행할 메인 카드 경기가 없습니다 (모두 취소).</p>
        <Button className="mt-4" onClick={() => (finalize(event.id), onFinalized(event.id))}>
          정산하기
        </Button>
      </div>
    );
  }

  const fa = game.fighters[bout.fighterAId];
  const fb = game.fighters[bout.fighterBId];
  const shown = logs.slice(0, logIdx);
  const cur = shown[shown.length - 1];
  const r = bout.result!;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <h1 className="text-lg font-bold">{event.name}</h1>
        <Badge variant="destructive" className="animate-pulse">
          LIVE
        </Badge>
        <div className="ml-4 flex gap-1">
          {bouts.map((b, i) => (
            <span key={b.id} className={cn('rounded px-2 py-1 text-[11px]', i === boutIdx ? 'bg-primary text-white' : i < boutIdx ? 'bg-secondary text-muted-foreground' : 'bg-muted text-muted-foreground')}>
              {SLOT_LABEL[b.slot]}
            </span>
          ))}
        </div>
        <div className="ml-auto flex gap-1">
          {SPEEDS.map((s) => (
            <Button key={s.ms} size="sm" variant={speed === s.ms ? 'secondary' : 'ghost'} onClick={() => setSpeed(s.ms)}>
              {s.label}
            </Button>
          ))}
          <Button size="sm" variant="outline" disabled={done || !ready} onClick={() => setLogIdx(logs.length)}>
            <FastForward /> 결과 보기
          </Button>
        </div>
      </div>

      {prelims.length > 0 && <PrelimSummary game={game} prelims={prelims} />}

      {!ready && <AiWait event={event} bout={bout} bouts={bouts} />}

      <Card className={cn(bout.slot === 'MAIN_EVENT' && 'border-primary/40')}>
        <CardContent className="pt-4">
          <div className="grid grid-cols-[1fr_auto_1fr] items-center gap-4">
            <Corner game={game} id={fa.id} logs={shown} color="red" />
            <div className="text-center">
              <div className="text-xs text-muted-foreground">
                {SLOT_LABEL[bout.slot]} · {bout.rounds}R{bout.isTitleFight ? ' · 타이틀전' : ''}
              </div>
              <div className="text-3xl font-black tabular">{cur ? `${cur.round}R ${fmtTime(cur.elapsedSec)}` : '1R 0:00'}</div>
              <div className="text-xs text-muted-foreground">{cur ? { STANDING: '스탠딩', CLINCH: '클린치', GROUND: '그라운드' }[cur.position] : '경기 시작 전'}</div>
            </div>
            <Corner game={game} id={fb.id} logs={shown} color="blue" align="right" />
          </div>
        </CardContent>
      </Card>

      {done && (
        <Card className="border-amber-400/40 bg-amber-400/5">
          <CardContent className="flex flex-wrap items-center gap-4 pt-4">
            <Trophy className="size-8 text-amber-300" />
            <div>
              <div className="text-xl font-black">{r.winnerId ? `${game.fighters[r.winnerId].nameKo} 승리!` : '무승부'}</div>
              <div className="text-sm text-muted-foreground">
                {resultLabel(r)} · {resultTime(r)} {r.decisionType && `(${r.methodDetail})`}
              </div>
            </div>
            <div className="flex gap-1">
              <Badge variant={r.qualityScore >= 80 ? 'success' : r.qualityScore <= 40 ? 'destructive' : 'secondary'}>퀄리티 {r.qualityScore}</Badge>
              {r.isFightOfTheNight && <Badge variant="warning">Fight of the Night</Badge>}
              {r.isPerformanceOfTheNight && <Badge variant="warning">Performance of the Night</Badge>}
            </div>
            <div className="ml-auto">
              {allDone ? (
                <Button onClick={() => (finalize(event.id), onFinalized(event.id))}>
                  <ReceiptIcon /> 대회 종료 & 정산
                </Button>
              ) : (
                <Button onClick={() => (setBoutIdx(boutIdx + 1), setLogIdx(0), setPlaying(true))}>
                  <SkipForward /> 다음 경기
                </Button>
              )}
            </div>
          </CardContent>
        </Card>
      )}

      <div className="grid gap-4 lg:grid-cols-[1fr_340px]">
        <PlayByPlay bout={bout} shown={shown} />
        <SocialFeed bout={bout} done={done} />
      </div>
      {done && <FightStats game={game} bout={bout} />}
    </div>
  );
}

/** 프릴림 결과 요약: 한 줄씩, 누르면 경기 로그·통계 */
function PrelimSummary({ game, prelims }: { game: GameState; prelims: Bout[] }) {
  const [open, setOpen] = useState<string | null>(null);
  const opened = prelims.find((b) => b.id === open);
  return (
    <Card>
      <CardHeader className="pb-2">
        <CardTitle className="text-sm">프릴림 결과 ({prelims.length}경기) · 눌러서 상세 로그 보기</CardTitle>
      </CardHeader>
      <CardContent className="space-y-1">
        {prelims.map((b) => {
          const r = b.result!;
          const w = r.winnerId ? game.fighters[r.winnerId] : null;
          const l = r.loserId ? game.fighters[r.loserId] : null;
          return (
            <button
              key={b.id}
              type="button"
              onClick={() => setOpen(open === b.id ? null : b.id)}
              className={cn('flex w-full items-center gap-2 rounded px-2 py-1.5 text-left text-xs hover:bg-muted/40', open === b.id && 'bg-muted/40')}
            >
              <span className="w-28 truncate font-semibold">{w ? w.nameKo : '무승부'}</span>
              <span className="text-muted-foreground">{w ? `def. ${l?.nameKo}` : `${game.fighters[b.fighterAId].nameKo} vs ${game.fighters[b.fighterBId].nameKo}`}</span>
              <span className="ml-auto text-muted-foreground">
                {resultLabel(r)} · {resultTime(r)}
              </span>
              <Badge variant={r.qualityScore >= 80 ? 'success' : r.qualityScore <= 40 ? 'destructive' : 'secondary'}>Q {r.qualityScore}</Badge>
              {r.isFightOfTheNight && <Badge variant="warning">FOTN</Badge>}
            </button>
          );
        })}
        {opened && (
          <div className="space-y-3 pt-2">
            <PlayByPlay bout={opened} shown={opened.result?.turnLogs ?? []} />
            <FightStats game={game} bout={opened} />
          </div>
        )}
      </CardContent>
    </Card>
  );
}

const STRIKES = new Set(['STRIKE', 'POWER_STRIKE', 'KICK', 'GROUND_AND_POUND', 'KNOCKDOWN']);

function Corner({ game, id, logs, color, align = 'left' }: { game: GameState; id: string; logs: TurnLog[]; color: 'red' | 'blue'; align?: 'left' | 'right' }) {
  const f = game.fighters[id];
  const landed = logs.filter((l) => l.attackerId === id && l.landed && STRIKES.has(l.action)).length;
  const dmg = logs.filter((l) => l.attackerId === id).reduce((s, l) => s + l.damageDealt, 0);
  const tds = logs.filter((l) => l.attackerId === id && l.landed && l.action === 'TAKEDOWN_ATTEMPT').length;
  return (
    <div className={cn('space-y-1', align === 'right' && 'text-right')}>
      <div className={cn('flex items-center gap-2', align === 'right' && 'flex-row-reverse')}>
        <span className={cn('h-8 w-1.5 rounded', color === 'red' ? 'bg-red-500' : 'bg-sky-500')} />
        <RankChip rank={f.rank} />
        <div>
          <div className="text-lg font-bold">{f.nameKo}</div>
          <div className="text-xs text-muted-foreground">
            “{f.nickname}” · {recordText(f)}
          </div>
        </div>
      </div>
      <div className="text-xs tabular text-muted-foreground">
        유효 공격 {landed} · 누적 데미지 {Math.round(dmg)} · 테이크다운 {tds}
      </div>
    </div>
  );
}

function PlayByPlay({ bout, shown }: { bout: Bout; shown: TurnLog[] }) {
  const ref = useRef<HTMLDivElement>(null);
  const cur = shown[shown.length - 1];
  const lines = (bout.commentary?.lines ?? []).filter((l) => cur && (l.round < cur.round || (l.round === cur.round && l.elapsedSec <= cur.elapsedSec)) && l.speaker !== 'OCTAGON_INTERVIEW');
  const finished = shown.length === (bout.result?.turnLogs?.length ?? 0);
  const interview = finished ? (bout.commentary?.lines ?? []).filter((l) => l.speaker === 'OCTAGON_INTERVIEW') : [];
  useEffect(() => {
    ref.current?.scrollTo({ top: 0 });
  }, [shown.length]);

  return (
    <Card>
      <CardHeader>
        <CardTitle>중계</CardTitle>
      </CardHeader>
      <CardContent className="grid gap-4 md:grid-cols-2">
        <div ref={ref} className="h-80 space-y-1 overflow-y-auto pr-2 text-xs">
          {[...shown].reverse().map((l, i) => (
            <p key={i} className={cn('flex gap-2', l.isKeyMoment ? 'font-semibold text-amber-200' : 'text-muted-foreground')}>
              <span className="w-12 shrink-0 tabular">
                {l.round}R {fmtTime(l.elapsedSec)}
              </span>
              <span>{l.description}</span>
            </p>
          ))}
        </div>
        <div className="h-80 space-y-2 overflow-y-auto text-sm">
          {[...interview, ...[...lines].reverse()].map((l, i) => (
            <p key={i} className={cn(l.speaker === 'OCTAGON_INTERVIEW' && 'rounded bg-primary/10 p-2')}>
              <span className="mr-1 text-xs font-bold text-primary">{l.speaker === 'PLAY_BY_PLAY' ? '캐스터' : l.speaker === 'COLOR' ? '해설' : '인터뷰'}</span>
              {l.text}
            </p>
          ))}
          <CommentarySource bout={bout} />
        </div>
      </CardContent>
    </Card>
  );
}

/** AI 모드에서 이 경기의 AI 중계를 기다리는 동안 표시 */
function AiWait({ event, bout, bouts }: { event: FightEvent; bout: Bout; bouts: Bout[] }) {
  const job = useGameStore((s) => s.commentaryJobs[bout.id]);
  const error = useGameStore((s) => s.commentaryErrors[bout.id]);
  const retry = useGameStore((s) => s.retryCommentary);
  const setAiEnabled = useGameStore((s) => s.setAiEnabled);
  const readyCount = bouts.filter((b) => b.commentary?.source === 'AI').length;
  const failed = job === 'failed';
  return (
    <Card className={cn(failed ? 'border-destructive/40' : 'border-violet-400/40 bg-violet-500/5')}>
      <CardContent className="flex flex-wrap items-center gap-3 pt-4 text-sm">
        {failed ? (
          <>
            <span className="text-red-300">AI 중계 작성 실패{error ? `: ${error}` : ''}</span>
            <span className="text-xs text-muted-foreground">AI 모드에서는 템플릿 중계로 바꾸지 않습니다.</span>
            <div className="ml-auto flex gap-2">
              <Button size="sm" onClick={() => retry(event.id, bout.id)}>
                다시 시도
              </Button>
              <Button size="sm" variant="ghost" onClick={() => setAiEnabled(false)}>
                템플릿 모드로 전환
              </Button>
            </div>
          </>
        ) : (
          <>
            <Loader2 className="size-4 animate-spin text-violet-300" />
            <span>AI가 이 경기 중계를 쓰는 중입니다. 준비되면 바로 시작합니다.</span>
            <span className="ml-auto text-xs text-muted-foreground tabular">
              준비된 경기 {readyCount}/{bouts.length}
            </span>
          </>
        )}
      </CardContent>
    </Card>
  );
}

function CommentarySource({ bout }: { bout: Bout }) {
  const job = useGameStore((s) => s.commentaryJobs[bout.id]);
  if (bout.commentary?.source === 'AI')
    return (
      <p className="flex items-center gap-1 text-[11px] text-violet-300">
        <Sparkles className="size-3" /> AI 중계 · 경기 내용과 결과는 시뮬레이션 엔진 기록 그대로
      </p>
    );
  if (job === 'pending')
    return (
      <p className="flex items-center gap-1 text-[11px] text-muted-foreground">
        <Loader2 className="size-3 animate-spin" /> AI 중계 작성 중…
      </p>
    );
  if (!bout.commentary) return null;
  return <p className="text-[11px] text-muted-foreground">기본 템플릿 중계</p>;
}

function SocialFeed({ bout, done }: { bout: Bout; done: boolean }) {
  return (
    <Card>
      <CardHeader>
        <CardTitle>실시간 SNS</CardTitle>
      </CardHeader>
      <CardContent className="space-y-2">
        {!done && <p className="text-xs text-muted-foreground">경기가 끝나면 팬 반응이 올라옵니다…</p>}
        {done &&
          (bout.commentary?.socialPosts ?? []).map((p) => (
            <div key={p.id} className="rounded-md border bg-background/40 p-2 text-xs">
              <div className="flex justify-between text-muted-foreground">
                <span>{p.authorHandle}</span>
                <span>♥ {p.likes.toLocaleString()}</span>
              </div>
              <p className={cn('mt-1', p.sentiment === 'NEGATIVE' && 'text-red-300')}>{p.text}</p>
            </div>
          ))}
      </CardContent>
    </Card>
  );
}

function FightStats({ game, bout }: { game: GameState; bout: Bout }) {
  const r = bout.result!;
  const rows: Array<[string, (i: 0 | 1) => string]> = [
    ['유효타 (적중/시도)', (i) => `${r.stats[i].significantStrikesLanded}/${r.stats[i].significantStrikesAttempted}`],
    ['안면 / 몸통 / 다리', (i) => `${r.stats[i].strikesByTarget.HEAD} / ${r.stats[i].strikesByTarget.BODY} / ${r.stats[i].strikesByTarget.LEG}`],
    ['테이크다운', (i) => `${r.stats[i].takedownsLanded}/${r.stats[i].takedownsAttempted}`],
    ['서브미션 시도', (i) => String(r.stats[i].submissionAttempts)],
    ['다운', (i) => String(r.stats[i].knockdowns)],
    ['컨트롤 타임', (i) => fmtTime(r.stats[i].controlTimeSec)],
  ];
  return (
    <Card>
      <CardHeader>
        <CardTitle>경기 기록</CardTitle>
      </CardHeader>
      <CardContent>
        <Table>
          <THead>
            <TR className="hover:bg-transparent">
              <TH className="text-right">{game.fighters[bout.fighterAId].nameKo}</TH>
              <TH className="text-center" />
              <TH>{game.fighters[bout.fighterBId].nameKo}</TH>
            </TR>
          </THead>
          <TBody>
            {rows.map(([k, f]) => (
              <TR key={k}>
                <TD className="text-right tabular">{f(0)}</TD>
                <TD className="text-center text-xs text-muted-foreground">{k}</TD>
                <TD className="tabular">{f(1)}</TD>
              </TR>
            ))}
          </TBody>
        </Table>
      </CardContent>
    </Card>
  );
}

/** 최종 정산 영수증 */
export function EventReceipt({ game, event }: { game: GameState; event: FightEvent }) {
  const fin = event.financials;
  if (!fin) return null;
  const changes = game.rankingChanges.filter((c) => c.eventId === event.id);
  const line = (k: string, v: number) => (
    <div className="flex justify-between py-0.5">
      <span className="text-muted-foreground">{k}</span>
      <span className={cn('tabular', v < 0 && 'text-red-300')}>{usd(v)}</span>
    </div>
  );
  return (
    <div className="grid gap-4 xl:grid-cols-[380px_1fr]">
      <Card className="font-mono">
        <CardHeader>
          <CardTitle className="text-center text-base">{event.name} 정산 영수증</CardTitle>
          <p className="text-center text-xs text-muted-foreground">
            {event.week}주차 · Hype {event.hype.total}
          </p>
        </CardHeader>
        <CardContent className="text-xs">
          <p className="mb-1 font-bold">수익</p>
          {event.tier === 'FIGHT_NIGHT'
            ? line('파이트 나이트 중계권료', fin.revenue.broadcast ?? 0)
            : line(`PPV (${fin.revenue.ppvBuys.toLocaleString()}건 × ${usd(event.ppvPrice)} × 50%)`, fin.revenue.ppv)}
          {line(`티켓 (${fin.revenue.ticketsSold.toLocaleString()}석)`, fin.revenue.tickets)}
          {line('스폰서십', fin.revenue.sponsorship)}
          <p className="mb-1 mt-3 font-bold">지출</p>
          {line('기본 파이트머니', -fin.expenses.fightPurses)}
          {line('승리 수당', -fin.expenses.winBonuses)}
          {line('PPV 러닝개런티', -fin.expenses.ppvRoyalties)}
          {line('보너스 (FOTN/POTN)', -fin.expenses.performanceBonuses)}
          {line('대관료', -fin.expenses.venueRental)}
          {line('운영·중계비', -fin.expenses.production)}
          <div className="mt-3 flex justify-between border-t border-dashed pt-2 text-sm font-bold">
            <span>순이익</span>
            <span className={fin.netProfit >= 0 ? 'text-success' : 'text-destructive'}>{usd(fin.netProfit)}</span>
          </div>
          <div className="flex justify-between text-sm font-bold">
            <span>평판 변화</span>
            <span>
              {fin.prestigeChange >= 0 ? '+' : ''}
              {fin.prestigeChange}
            </span>
          </div>
          <ul className="mt-3 space-y-0.5 border-t border-dashed pt-2 text-muted-foreground">
            {fin.notes.map((n) => (
              <li key={n}>· {n}</li>
            ))}
          </ul>
        </CardContent>
      </Card>

      <div className="space-y-4">
        <Card>
          <CardHeader>
            <CardTitle>경기 결과</CardTitle>
          </CardHeader>
          <CardContent>
            <Table>
              <TBody>
                {[...event.bouts].sort((a, b) => a.order - b.order).map((b) => {
                  const r = b.result;
                  return (
                    <TR key={b.id}>
                      <TD className="text-xs text-primary">{SLOT_LABEL[b.slot]}</TD>
                      <TD>
                        {game.fighters[b.fighterAId].nameKo} vs {game.fighters[b.fighterBId].nameKo}
                      </TD>
                      <TD className="font-semibold">{r ? (r.winnerId ? game.fighters[r.winnerId].nameKo : '무승부') : '취소'}</TD>
                      <TD className="text-xs text-muted-foreground">{r && `${resultLabel(r)} · ${resultTime(r)}`}</TD>
                      <TD className="text-right">{r && <Badge variant={r.qualityScore >= 80 ? 'success' : r.qualityScore <= 40 ? 'destructive' : 'secondary'}>Q {r.qualityScore}</Badge>}</TD>
                    </TR>
                  );
                })}
              </TBody>
            </Table>
          </CardContent>
        </Card>
        <div className="grid gap-4 md:grid-cols-2">
          <Card>
            <CardHeader>
              <CardTitle>선수 정산</CardTitle>
            </CardHeader>
            <CardContent className="space-y-1 text-xs">
              {fin.payouts.map((p) => (
                <div key={p.fighterId} className="flex justify-between">
                  <span>{game.fighters[p.fighterId].nameKo}</span>
                  <span className="tabular">{usd(p.total)}</span>
                </div>
              ))}
            </CardContent>
          </Card>
          <Card>
            <CardHeader>
              <CardTitle>랭킹 변동</CardTitle>
            </CardHeader>
            <CardContent className="space-y-1 text-xs">
              {changes.map((c) => (
                <div key={c.fighterId} className="flex justify-between">
                  <span>{game.fighters[c.fighterId].nameKo}</span>
                  <span className="tabular text-muted-foreground">
                    {rankLabel(c.previousRank)} → {rankLabel(c.newRank)}
                  </span>
                </div>
              ))}
            </CardContent>
          </Card>
        </div>
      </div>
    </div>
  );
}
