'use client';

import { useEffect, useMemo, useState } from 'react';
import { DollarSign, FastForward, Flame, Loader2, Megaphone, Pause, Play, Receipt as ReceiptIcon, SkipForward, Sparkles, Swords, Trophy } from 'lucide-react';
import type { Bout, FightEvent, GameState, LiveCornerStats, TurnLog } from '@/types/game';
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
import { Progress } from '@/components/ui/progress';
import { MatchupBadges } from '../matchup-badges';
import { americanOdds, arenaMomentum, BONUS_CONFIG, DAMAGE_KO, damageLevel, liveClock, PHASE_KO, type DamageLevel } from '@/game/broadcast';

const SPEEDS = [
  { label: '느리게', ms: 500 },
  { label: '보통', ms: 220 },
  { label: '빠르게', ms: 60 },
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
            <MatchupBadges a={game.fighters[b.fighterAId]} b={game.fighters[b.fighterBId]} isTitleFight={b.isTitleFight} />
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
  const declareBonus = useGameStore((s) => s.declareFinishBonus);
  // 프릴림은 요약 리스트로 먼저 보여 주고, 재생·중계는 메인 카드 5경기 중심
  const bouts = useMemo(() => event.bouts.filter((b) => b.result && b.slot !== 'PRELIM').sort((a, b) => b.order - a.order), [event.bouts]);
  const prelims = useMemo(() => event.bouts.filter((b) => b.result && b.slot === 'PRELIM').sort((a, b) => b.order - a.order), [event.bouts]);
  const [boutIdx, setBoutIdx] = useState(0);
  const [logIdx, setLogIdx] = useState(0);
  const [playing, setPlaying] = useState(true);
  const bout = bouts[boutIdx];
  const logs = useMemo(() => bout?.result?.turnLogs ?? [], [bout]);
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
    // 탐색전 국면은 시계·통계만 빠르게 넘김
    const next = logs[logIdx];
    const wait = next && !next.highlight && !next.isKeyMoment ? Math.max(20, speed / 3) : speed;
    const t = setTimeout(() => setLogIdx((i) => Math.min(logs.length, i + 1)), wait);
    return () => clearTimeout(t);
  }, [playing, done, ready, speed, logs, logIdx]);

  const { now: momentum, lowInBout } = useMemo(() => arenaMomentum(event.hype.total, prelims, bouts, boutIdx, logIdx), [event.hype.total, prelims, bouts, boutIdx, logIdx]);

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
  const snap = [...shown].reverse().find((l) => l.snap)?.snap;
  const r = bout.result!;
  const round = cur?.round ?? 1;
  const opening = r.preFightProbA ?? 0.5;
  const probA = done ? (r.winnerId === fa.id ? 1 : r.winnerId === fb.id ? 0 : 0.5) : (snap?.probA ?? opening);
  const lb = event.liveFinishBonus;
  // 이번 경기 중 한 번이라도 열기가 기준 아래로 떨어지면 경기 끝까지 선택지를 유지
  const canBonus = !lb && ready && !done && lowInBout < BONUS_CONFIG.momentumThreshold && (round < bout.rounds || boutIdx < bouts.length - 1);
  const bonusOnBout = lb?.coveredBoutIds.includes(bout.id);

  return (
    <div className="space-y-3">
      {/* 상단 방송 바 */}
      <div className="flex flex-wrap items-center gap-3 rounded-lg border bg-black/60 px-4 py-2.5">
        <Badge variant="destructive" className="animate-pulse">
          LIVE
        </Badge>
        <div className="min-w-0">
          <div className="truncate text-sm font-bold">{event.name}</div>
          <div className="text-[11px] text-muted-foreground">
            {SLOT_LABEL[bout.slot]} · {bout.rounds}R{bout.isTitleFight ? ' · 타이틀전' : ''} · {boutIdx + 1}/{bouts.length}경기
          </div>
        </div>
        <div className="mx-auto flex items-center gap-3">
          <div className="rounded bg-primary px-2 py-1 text-sm font-black text-white">
            R{round}
            <span className="text-[10px] font-normal opacity-80">/{bout.rounds}</span>
          </div>
          <div className="w-20 text-center text-3xl font-black tabular">{fmtTime(done && r.method !== 'DECISION' && r.method !== 'DRAW' ? 300 - r.endTimeSec : liveClock(cur))}</div>
          <div className="text-[11px] text-muted-foreground">{cur?.phase ? PHASE_KO[cur.phase] : '경기 시작 전'}</div>
        </div>
        <OddsBlock name={fa.nameKo} p={probA} open={opening} color="red" />
        <OddsBlock name={fb.nameKo} p={1 - probA} open={1 - opening} color="blue" />
        <div className="w-40">
          <div className="flex justify-between text-[10px] text-muted-foreground">
            <span className="flex items-center gap-1">
              <Flame className="size-3" /> 관중 열기
            </span>
            <span className="tabular">{momentum}</span>
          </div>
          <Progress value={momentum} className="h-2" indicatorClassName={momentum >= 70 ? 'bg-amber-400' : momentum < BONUS_CONFIG.momentumThreshold ? 'bg-sky-500' : 'bg-primary'} />
        </div>
        <div className="flex gap-1">
          {SPEEDS.map((s) => (
            <Button key={s.ms} size="sm" variant={speed === s.ms ? 'secondary' : 'ghost'} onClick={() => setSpeed(s.ms)}>
              {s.label}
            </Button>
          ))}
          <Button size="sm" variant="ghost" onClick={() => setPlaying((p) => !p)} disabled={done || !ready}>
            {playing ? <Pause /> : <Play />}
          </Button>
          <Button size="sm" variant="outline" disabled={done || !ready} onClick={() => setLogIdx(logs.length)}>
            <FastForward /> 결과
          </Button>
        </div>
      </div>

      <div className="flex gap-1">
        {bouts.map((b, i) => (
          <span key={b.id} className={cn('rounded px-2 py-0.5 text-[11px]', i === boutIdx ? 'bg-primary text-white' : i < boutIdx ? 'bg-secondary text-muted-foreground' : 'bg-muted text-muted-foreground')}>
            {SLOT_LABEL[b.slot]}
            {event.liveFinishBonus?.coveredBoutIds.includes(b.id) && ' 💰'}
          </span>
        ))}
      </div>

      {prelims.length > 0 && boutIdx === 0 && logIdx === 0 && <PrelimSummary game={game} prelims={prelims} />}
      {!ready && <AiWait event={event} bout={bout} bouts={bouts} />}

      {canBonus && (
        <div className="flex flex-wrap items-center gap-3 rounded-lg border border-amber-400/50 bg-amber-400/10 px-4 py-3 text-sm">
          <Megaphone className="size-5 text-amber-300" />
          <div className="min-w-0 flex-1">
            <b className="text-amber-200">관중 열기가 식었습니다 (최저 {lowInBout})</b>
            <p className="text-xs text-muted-foreground">
              백스테이지에서 즉석 보너스를 걸면 {round < bout.rounds ? `이 경기 ${round + 1}라운드부터와 ` : ''}남은 메인 카드 경기 선수들의 공격성·피니시 본능이 오릅니다. 피니시 1건마다 {usd(BONUS_CONFIG.amount)} 지급 (대회당 1회).
            </p>
          </div>
          <Button className="bg-amber-500 text-black hover:bg-amber-400" onClick={() => declareBonus(event.id, bout.id, round + 1)}>
            <DollarSign /> +{usd(BONUS_CONFIG.amount)} 즉석 피니시 보너스 선언
          </Button>
        </div>
      )}
      {lb && bonusOnBout && !done && (
        <p className="text-xs text-amber-300">
          💰 즉석 피니시 보너스 적용 중{lb.boutId === bout.id ? ` (${lb.fromRound}라운드부터)` : ''}
        </p>
      )}

      {/* 중앙: 선수 실루엣 · 실시간 스탯 */}
      <Card className={cn(bout.slot === 'MAIN_EVENT' && 'border-primary/40')}>
        <CardContent className="grid gap-4 pt-4 lg:grid-cols-[1fr_minmax(280px,1.1fr)_1fr]">
          <FighterHud game={game} id={fa.id} s={snap?.a} color="red" />
          <LiveStatsTable a={snap?.a} b={snap?.b} />
          <FighterHud game={game} id={fb.id} s={snap?.b} color="blue" align="right" />
        </CardContent>
      </Card>

      {done && (
        <Card className="border-amber-400/40 bg-amber-400/5">
          <CardContent className="space-y-3 pt-4">
            <div className="flex flex-wrap items-center gap-4">
              <Trophy className="size-8 text-amber-300" />
              <div>
                <div className="text-xl font-black">{r.winnerId ? `${game.fighters[r.winnerId].nameKo} 승리!` : '무승부'}</div>
                <div className="text-sm text-muted-foreground">
                  {resultLabel(r)} · {resultTime(r)}
                </div>
              </div>
              <div className="flex flex-wrap gap-1">
                <Badge variant={r.qualityScore >= 80 ? 'success' : r.qualityScore <= 40 ? 'destructive' : 'secondary'}>퀄리티 {r.qualityScore}</Badge>
                {r.isFightOfTheNight && <Badge variant="warning">Fight of the Night</Badge>}
                {r.isPerformanceOfTheNight && <Badge variant="warning">Performance of the Night</Badge>}
                {r.stoppage === 'TKO_DOCTOR_STOPPAGE' && <Badge variant="destructive">닥터 스톱</Badge>}
                {r.deductions?.map((d, i) => (
                  <Badge key={i} variant="secondary">
                    감점: {game.fighters[d.fighterId].nameKo} {d.round}R
                  </Badge>
                ))}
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
            </div>
            {(r.method === 'DECISION' || r.method === 'DRAW') && <JudgesReveal key={bout.id} game={game} bout={bout} />}
          </CardContent>
        </Card>
      )}

      <div className="grid gap-4 lg:grid-cols-[1fr_340px]">
        <HighlightFeed game={game} bout={bout} shown={shown} />
        <SocialFeed bout={bout} done={done} />
      </div>
      {done && <FightStats game={game} bout={bout} />}
    </div>
  );
}

function OddsBlock({ name, p, open, color }: { name: string; p: number; open: number; color: 'red' | 'blue' }) {
  const moved = Math.abs(p - open) >= 0.08;
  return (
    <div className="text-center">
      <div className={cn('max-w-24 truncate text-[10px]', color === 'red' ? 'text-red-300' : 'text-sky-300')}>{name}</div>
      <div className={cn('text-lg font-black tabular', p >= 0.5 ? 'text-foreground' : 'text-muted-foreground')}>{p >= 0.995 ? 'WIN' : p <= 0.005 ? '—' : americanOdds(p)}</div>
      <div className={cn('text-[10px] tabular', moved ? 'text-amber-300' : 'text-muted-foreground')}>오픈 {americanOdds(open)}</div>
    </div>
  );
}

const LEVEL_FILL: Record<DamageLevel, string> = { OK: '#22c55e', CAUTION: '#f59e0b', DANGER: '#ef4444' };

/** 선수 패널: 부위별 데미지 실루엣 · 체력 · 출혈 */
function FighterHud({ game, id, s, color, align = 'left' }: { game: GameState; id: string; s?: LiveCornerStats; color: 'red' | 'blue'; align?: 'left' | 'right' }) {
  const f = game.fighters[id];
  const dmg = s?.damage ?? { HEAD: 0, BODY: 0, LEG: 0 };
  const lv = { HEAD: damageLevel('HEAD', dmg.HEAD), BODY: damageLevel('BODY', dmg.BODY), LEG: damageLevel('LEG', dmg.LEG) };
  return (
    <div className={cn('flex gap-3', align === 'right' && 'flex-row-reverse text-right')}>
      <svg viewBox="0 0 60 120" className="h-36 w-16 shrink-0" aria-label="부위별 데미지">
        <circle cx="30" cy="14" r="11" fill={LEVEL_FILL[lv.HEAD]} opacity="0.85" />
        {s && s.cut > 0 && <circle cx="36" cy="9" r={2 + s.cut} fill="#7f1d1d" />}
        <rect x="16" y="28" width="28" height="40" rx="6" fill={LEVEL_FILL[lv.BODY]} opacity="0.85" />
        <rect x="6" y="30" width="8" height="34" rx="4" fill="#64748b" opacity="0.6" />
        <rect x="46" y="30" width="8" height="34" rx="4" fill="#64748b" opacity="0.6" />
        <rect x="17" y="70" width="11" height="46" rx="5" fill={LEVEL_FILL[lv.LEG]} opacity="0.85" />
        <rect x="32" y="70" width="11" height="46" rx="5" fill={LEVEL_FILL[lv.LEG]} opacity="0.85" />
      </svg>
      <div className="min-w-0 flex-1 space-y-1.5">
        <div className={cn('flex items-center gap-2', align === 'right' && 'flex-row-reverse')}>
          <span className={cn('h-7 w-1.5 rounded', color === 'red' ? 'bg-red-500' : 'bg-sky-500')} />
          <RankChip rank={f.rank} />
          <div className="min-w-0">
            <div className="truncate text-base font-bold">{f.nameKo}</div>
            <div className="text-[11px] text-muted-foreground">{recordText(f)}</div>
          </div>
        </div>
        <div>
          <div className="flex justify-between text-[10px] text-muted-foreground">
            <span>체력</span>
            <span className="tabular">{s?.stamina ?? 100}</span>
          </div>
          <Progress value={s?.stamina ?? 100} className="h-1.5" indicatorClassName={(s?.stamina ?? 100) < 40 ? 'bg-red-500' : 'bg-success'} />
        </div>
        <div className={cn('flex flex-wrap gap-1 text-[10px]', align === 'right' && 'justify-end')}>
          {(['HEAD', 'BODY', 'LEG'] as const).map((k) => (
            <span key={k} className="rounded px-1.5 py-0.5" style={{ background: `${LEVEL_FILL[lv[k]]}26`, color: LEVEL_FILL[lv[k]] }}>
              {{ HEAD: '머리', BODY: '몸통', LEG: '다리' }[k]} {DAMAGE_KO[lv[k]]}
            </span>
          ))}
          {s && s.cut > 0 && <span className="rounded bg-red-900/40 px-1.5 py-0.5 text-red-300">출혈 {s.cut}단계</span>}
        </div>
      </div>
    </div>
  );
}

function LiveStatsTable({ a, b }: { a?: LiveCornerStats; b?: LiveCornerStats }) {
  const rows: Array<[string, (s?: LiveCornerStats) => string]> = [
    ['유효타', (s) => (s ? `${s.sigHead + s.sigBody + s.sigLeg}/${s.sigAttempted}` : '0/0')],
    ['머리', (s) => String(s?.sigHead ?? 0)],
    ['몸통', (s) => String(s?.sigBody ?? 0)],
    ['다리', (s) => String(s?.sigLeg ?? 0)],
    ['다운', (s) => String(s?.knockdowns ?? 0)],
    ['테이크다운', (s) => (s ? `${s.takedowns}/${s.takedownAttempts}` : '0/0')],
    ['컨트롤', (s) => fmtTime(s?.controlSec ?? 0)],
  ];
  return (
    <div className="rounded-md border bg-background/40 px-3 py-2">
      {rows.map(([k, f]) => (
        <div key={k} className="grid grid-cols-[1fr_auto_1fr] items-center gap-3 py-0.5 text-sm">
          <span className="text-right font-semibold tabular text-red-200">{f(a)}</span>
          <span className="w-16 text-center text-[11px] text-muted-foreground">{k}</span>
          <span className="font-semibold tabular text-sky-200">{f(b)}</span>
        </div>
      ))}
    </div>
  );
}

/** 하이라이트 중계 피드: 탐색전은 건너뛰고 실제 공방·다운·서브미션 위기·피니시와 해설만 */
function HighlightFeed({ game, bout, shown }: { game: GameState; bout: Bout; shown: TurnLog[] }) {
  const cur = shown[shown.length - 1];
  const finished = shown.length === (bout.result?.turnLogs?.length ?? 0);
  const at = (round: number, sec: number) => round * 1000 + sec;
  const now = cur ? at(cur.round, cur.elapsedSec) : -1;
  const comments = (bout.commentary?.lines ?? [])
    .filter((l) => l.speaker !== 'OCTAGON_INTERVIEW' && (finished || at(l.round, l.elapsedSec) <= now))
    .map((l) => ({ k: at(l.round, l.elapsedSec), round: l.round, sec: l.elapsedSec, kind: l.speaker === 'PLAY_BY_PLAY' ? '캐스터' : '해설', text: l.text, key: false }));
  const plays = shown
    .filter((l) => l.highlight && (l.isKeyMoment || l.action === 'KNOCKDOWN' || l.action === 'SUBMISSION_ATTEMPT' || (l.landed && l.damageDealt >= 6)))
    .map((l) => ({ k: at(l.round, l.elapsedSec), round: l.round, sec: l.elapsedSec, kind: l.phase ? PHASE_KO[l.phase] : '', text: l.description, key: l.isKeyMoment }));
  const feed = [...plays, ...comments].sort((x, y) => y.k - x.k);
  const interview = finished ? (bout.commentary?.lines ?? []).filter((l) => l.speaker === 'OCTAGON_INTERVIEW') : [];
  void game;
  return (
    <Card>
      <CardHeader className="pb-2">
        <CardTitle className="flex items-center gap-2">
          하이라이트 중계 <span className="text-[11px] font-normal text-muted-foreground">탐색전은 시계와 기록만 넘어갑니다</span>
        </CardTitle>
      </CardHeader>
      <CardContent className="h-96 space-y-1.5 overflow-y-auto pr-2 text-sm">
        {interview.map((l, i) => (
          <p key={`iv${i}`} className="rounded bg-primary/10 p-2">
            <span className="mr-1 text-xs font-bold text-primary">인터뷰</span>
            {l.text}
          </p>
        ))}
        {feed.map((x, i) => (
          <p key={i} className={cn('flex gap-2', x.key ? 'font-semibold text-amber-200' : x.kind === '캐스터' || x.kind === '해설' ? '' : 'text-muted-foreground')}>
            <span className="w-16 shrink-0 text-[11px] tabular text-muted-foreground">
              {x.round}R {fmtTime(Math.max(0, 300 - x.sec))}
            </span>
            <span className={cn('w-14 shrink-0 text-[11px] font-bold', x.kind === '캐스터' || x.kind === '해설' ? 'text-primary' : 'text-muted-foreground')}>{x.kind}</span>
            <span>{x.text}</span>
          </p>
        ))}
        {!feed.length && <p className="text-xs text-muted-foreground">양 선수 탐색전 중…</p>}
        <CommentarySource bout={bout} />
      </CardContent>
    </Card>
  );
}

/** 부심 3인 채점표 순차 공개 */
function JudgesReveal({ game, bout }: { game: GameState; bout: Bout }) {
  const r = bout.result!;
  const [shown, setShown] = useState(0);
  useEffect(() => {
    if (shown >= 3) return;
    const t = setTimeout(() => setShown((n) => n + 1), 1100);
    return () => clearTimeout(t);
  }, [shown]);
  const fa = game.fighters[bout.fighterAId];
  const fb = game.fighters[bout.fighterBId];
  const rounds = Array.from({ length: bout.rounds }, (_, i) => i + 1);
  return (
    <div className="grid gap-2 md:grid-cols-3">
      {([1, 2, 3] as const).map((j) => {
        const cards = r.scorecards.filter((s) => s.judge === j);
        const ta = cards.reduce((t, s) => t + s.scoreA, 0);
        const tb = cards.reduce((t, s) => t + s.scoreB, 0);
        const open = shown >= j;
        return (
          <div key={j} className={cn('rounded-md border p-3 transition-opacity', open ? 'opacity-100' : 'opacity-40')}>
            <div className="text-[11px] text-muted-foreground">부심 {j}</div>
            {open ? (
              <>
                <div className="text-2xl font-black tabular">
                  {Math.max(ta, tb)}-{Math.min(ta, tb)}
                </div>
                <div className="text-xs">{ta === tb ? '무승부' : `${(ta > tb ? fa : fb).nameKo} 채점`}</div>
                <div className="mt-1 flex gap-1 text-[10px] tabular text-muted-foreground">
                  {rounds.map((rd) => {
                    const c = cards.find((s) => s.round === rd);
                    return c ? (
                      <span key={rd} className="rounded bg-muted px-1">
                        {rd}R {c.scoreA}-{c.scoreB}
                      </span>
                    ) : null;
                  })}
                </div>
              </>
            ) : (
              <div className="text-2xl font-black text-muted-foreground">??-??</div>
            )}
          </div>
        );
      })}
      {shown >= 3 && (
        <p className="text-sm md:col-span-3">
          {r.winnerId ? `${game.fighters[r.winnerId].nameKo}, ${r.decisionType === 'SPLIT' ? '스플릿' : r.decisionType === 'MAJORITY' ? '다수' : '만장일치'} 판정승!` : '판정 무승부!'}{' '}
          <span className="text-xs text-muted-foreground">(왼쪽 숫자 = {fa.nameKo})</span>
        </p>
      )}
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
            <HighlightFeed game={game} bout={opened} shown={opened.result?.turnLogs ?? []} />
            <FightStats game={game} bout={opened} />
          </div>
        )}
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
