'use client';

import { useMemo, useState } from 'react';
import { Brain, Loader2, Lock, Megaphone, Sparkles, Trash2, X } from 'lucide-react';
import type { Bout, FightEvent, Fighter, GameState, MatchmakerBriefing, MediaDayResult, MediaStance } from '@/types/game';
import { useGameStore } from '@/store/gameStore';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input, NativeSelect } from '@/components/ui/input';
import { Progress } from '@/components/ui/progress';
import { cn } from '@/lib/utils';
import { rankedList, rankLabel, usd } from '@/game/core';
import { activeEvent, CARD_SIZE, hasHypePenalty, isAvailable, MAX_WEEKS_AHEAD, MIN_WEEKS_AHEAD, SLOT_LABEL, slotForOrder, validateEvent } from '@/game/eventPlanner';
import { projectEventFinancials } from '@/engine/financeEngine';
import { analyzeMatchup } from '@/engine/matchSimulator';
import { FighterLink, STYLE_KO } from '../fighter-bits';
import { mainEventRoles, STANCE_INFO } from '@/game/narrativeTemplates';

const STATUS_KO: Record<FightEvent['status'], string> = {
  PLANNING: '편성 중',
  ANNOUNCED: '대진 확정',
  MEDIA_DONE: '미디어데이 완료',
  FIGHT_WEEK: '대회 주간',
  LIVE: '진행 중',
  COMPLETED: '종료',
};

export function EventScreen() {
  const game = useGameStore((s) => s.game)!;
  const event = activeEvent(game);
  return event ? <EventPlanner game={game} event={event} /> : <CreateEvent game={game} />;
}

function CreateEvent({ game }: { game: GameState }) {
  const create = useGameStore((s) => s.createEvent);
  const [venueId, setVenueId] = useState(game.venues[0].id);
  const [week, setWeek] = useState(game.currentWeek + 3);
  const [name, setName] = useState('');

  return (
    <div className="max-w-4xl space-y-4">
      <div>
        <h1 className="text-lg font-bold">새 대회 개최</h1>
        <p className="mt-1 text-sm text-muted-foreground">대회장과 날짜를 고르면 4경기(메인 5R, 코메인·언더카드 3R) 카드를 짤 수 있습니다. 대회 1주 전까지 대진을 확정해야 합니다.</p>
      </div>
      <div className="grid gap-3 md:grid-cols-2">
        {game.venues.map((v) => {
          const locked = v.prestigeRequired > game.promotion.prestige;
          return (
            <button
              key={v.id}
              disabled={locked}
              onClick={() => setVenueId(v.id)}
              className={cn('rounded-lg border bg-card p-4 text-left transition-colors', venueId === v.id ? 'border-primary bg-primary/5' : 'hover:border-muted-foreground', locked && 'cursor-not-allowed opacity-40')}
            >
              <div className="flex items-center gap-2">
                <span className="font-semibold">{v.name}</span>
                <span className="text-xs text-muted-foreground">{v.city}</span>
                {locked && (
                  <Badge variant="outline" className="ml-auto">
                    <Lock className="mr-1 size-3" /> 평판 {v.prestigeRequired}
                  </Badge>
                )}
              </div>
              <div className="mt-2 grid grid-cols-3 gap-2 text-xs">
                <span>수용 {v.capacity.toLocaleString()}명</span>
                <span>대관료 {usd(v.rentalCost)}</span>
                <span>티켓 기준가 {usd(v.baseTicketPrice)}</span>
              </div>
            </button>
          );
        })}
      </div>
      <Card>
        <CardContent className="flex flex-wrap items-end gap-3 pt-4">
          <label className="w-40 text-xs">
            <span className="text-muted-foreground">개최 주차</span>
            <NativeSelect value={week} onChange={(e) => setWeek(Number(e.target.value))} className="mt-1">
              {Array.from({ length: MAX_WEEKS_AHEAD - MIN_WEEKS_AHEAD + 1 }, (_, i) => game.currentWeek + MIN_WEEKS_AHEAD + i).map((w) => (
                <option key={w} value={w}>
                  {w}주차 ({w - game.currentWeek}주 뒤)
                </option>
              ))}
            </NativeSelect>
          </label>
          <label className="w-64 text-xs">
            <span className="text-muted-foreground">대회명 (비우면 자동)</span>
            <Input value={name} onChange={(e) => setName(e.target.value)} placeholder={`${game.promotion.shortName} ${game.promotion.eventsHeld + 1}`} className="mt-1" />
          </label>
          <Button onClick={() => create(venueId, week, name)}>대회 만들기</Button>
        </CardContent>
      </Card>
    </div>
  );
}

function EventPlanner({ game, event }: { game: GameState; event: FightEvent }) {
  const announce = useGameStore((s) => s.announce);
  const cancel = useGameStore((s) => s.cancelEvent);
  const mediaDay = useGameStore((s) => s.mediaDay);
  const mediaDraft = useGameStore((s) => (s.mediaDraft?.eventId === event.id ? s.mediaDraft.draft : null));
  const aiOn = useGameStore((s) => Boolean(s.aiStatus?.available && s.game?.settings.aiEnabled));
  const mediaError = useGameStore((s) => (s.mediaError?.eventId === event.id ? s.mediaError.message : null));
  const setAiEnabled = useGameStore((s) => s.setAiEnabled);
  const setPrices = useGameStore((s) => s.setPrices);
  const [confirmCancel, setConfirmCancel] = useState(false);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [stance, setStance] = useState<MediaStance>(() => (hasHypePenalty(event) ? 'DAMAGE_CONTROL' : 'RESPECT_TITLE'));
  const venue = game.venues.find((v) => v.id === event.venueId)!;
  const planning = event.status === 'PLANNING';
  const errors = validateEvent(game, event);
  const proj = useMemo(() => projectEventFinancials(event, game.fighters, venue, game.promotion), [event, game.fighters, venue, game.promotion]);
  const canMedia = (event.status === 'ANNOUNCED' || event.status === 'FIGHT_WEEK') && !event.mediaDay;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <h1 className="text-lg font-bold">{event.name}</h1>
        <Badge variant={planning ? 'warning' : 'success'}>{STATUS_KO[event.status]}</Badge>
        <span className="text-sm text-muted-foreground">
          {event.week}주차 (D-{event.week - game.currentWeek}) · {venue.name}, {venue.city}
        </span>
        <div className="ml-auto flex gap-2">
          {planning && (
            <Button disabled={errors.length > 0} onClick={() => announce(event.id)}>
              대진 확정
            </Button>
          )}
          {canMedia && (
            <Button disabled={Boolean(mediaDraft)} variant={pickerOpen ? 'secondary' : 'default'} onClick={() => setPickerOpen((v) => !v)}>
              {mediaDraft ? <Loader2 className="animate-spin" /> : <Megaphone />}
              {mediaDraft ? 'AI가 기자회견 작성 중…' : '미디어데이 개최'}
            </Button>
          )}
          {event.status !== 'LIVE' && (
            <Button variant={confirmCancel ? 'destructive' : 'ghost'} size="sm" onClick={() => (confirmCancel ? cancel(event.id) : setConfirmCancel(true))} onBlur={() => setConfirmCancel(false)}>
              <Trash2 /> {confirmCancel ? (planning ? '정말 취소?' : '취소 시 평판 -3, 진행?') : '대회 취소'}
            </Button>
          )}
        </div>
      </div>

      <div className="grid gap-4 xl:grid-cols-[1fr_360px]">
        <div className="space-y-3">
          {Array.from({ length: CARD_SIZE }, (_, order) => (
            <BoutSlotCard key={order} game={game} event={event} order={order} bout={event.bouts.find((b) => b.order === order)} />
          ))}
          {planning && errors.length > 0 && <p className="text-xs text-warning">{errors[0]}</p>}
          {canMedia && pickerOpen && !mediaDraft && (
            <StancePicker
              game={game}
              event={event}
              stance={stance}
              onChange={setStance}
              aiOn={aiOn}
              retry={Boolean(mediaError)}
              onRun={() => {
                setPickerOpen(false);
                void mediaDay(event.id, stance);
              }}
            />
          )}
          {mediaError && !mediaDraft && !event.mediaDay && (
            <Card className="border-destructive/40">
              <CardContent className="flex flex-wrap items-center gap-3 pt-4 text-sm">
                <span className="text-red-300">AI 기자회견 작성 실패: {mediaError}</span>
                <span className="text-xs text-muted-foreground">AI 모드에서는 템플릿으로 바꾸지 않습니다.</span>
                <div className="ml-auto flex gap-2">
                  <Button size="sm" onClick={() => void mediaDay(event.id, stance)}>
                    다시 시도
                  </Button>
                  <Button size="sm" variant="ghost" onClick={() => setAiEnabled(false)}>
                    템플릿 모드로 전환
                  </Button>
                </div>
              </CardContent>
            </Card>
          )}
          {event.mediaDay ? (
            <MediaDayPanel game={game} media={event.mediaDay} />
          ) : (
            mediaDraft && <MediaDayPanel game={game} media={{ ...mediaDraft, hypeBonus: 0, source: 'AI' }} streaming />
          )}
        </div>

        <div className="space-y-4">
          <Card>
            <CardHeader>
              <CardTitle>사전 흥행도 (Hype)</CardTitle>
            </CardHeader>
            <CardContent className="space-y-2">
              <div className="flex items-end gap-2">
                <span className="text-4xl font-black tabular text-primary">{proj.hype.total}</span>
                <span className="pb-1 text-xs text-muted-foreground">/ 100</span>
              </div>
              <Progress value={proj.hype.total} />
              <dl className="grid grid-cols-2 gap-x-4 gap-y-1 pt-2 text-xs">
                <Row k="매치업 (인기·랭킹)" v={proj.hype.matchups} />
                <Row k="라이벌리" v={proj.hype.rivalry} />
                <Row k="스타 파워" v={proj.hype.starPower} />
                <Row k="미디어데이" v={proj.hype.mediaDay} />
                <Row k="감점 (대체·취소)" v={-proj.hype.penalties} />
              </dl>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>손익 예상</CardTitle>
              <CardDescription>승리 수당은 평균, 보너스 2~3개 가정</CardDescription>
            </CardHeader>
            <CardContent className="space-y-3 text-xs">
              <div className="grid grid-cols-2 gap-2">
                <label>
                  <span className="text-muted-foreground">PPV 가격</span>
                  <Input type="number" value={event.ppvPrice} onChange={(e) => setPrices(event.id, { ppvPrice: Number(e.target.value) })} className="mt-1 h-8" />
                </label>
                <label>
                  <span className="text-muted-foreground">티켓 평균가</span>
                  <Input type="number" value={event.ticketPrice} onChange={(e) => setPrices(event.id, { ticketPrice: Number(e.target.value) })} className="mt-1 h-8" />
                </label>
              </div>
              <dl className="space-y-1">
                <Money k={`PPV ${proj.revenue.ppvBuys.toLocaleString()}건`} v={proj.revenue.ppv} />
                <Money k={`티켓 ${proj.revenue.ticketsSold.toLocaleString()}/${venue.capacity.toLocaleString()}석`} v={proj.revenue.tickets} />
                <Money k="스폰서십" v={proj.revenue.sponsorship} />
                <Money k="파이트머니" v={-proj.expenses.fightPurses} />
                <Money k="승리 수당 (예상)" v={-proj.expenses.winBonuses} />
                <Money k="PPV 러닝개런티" v={-proj.expenses.ppvRoyalties} />
                <Money k="보너스 (예상)" v={-proj.expenses.performanceBonuses} />
                <Money k="대관료" v={-proj.expenses.venueRental} />
                <Money k="운영·중계비" v={-proj.expenses.production} />
              </dl>
              <div className="flex justify-between border-t pt-2 text-sm font-bold">
                <span>예상 순이익</span>
                <span className={cn('tabular', proj.expectedNetProfit >= 0 ? 'text-success' : 'text-destructive')}>{usd(proj.expectedNetProfit)}</span>
              </div>
              <p className={cn('rounded px-2 py-1.5', proj.breakEvenHype !== null && proj.breakEvenHype <= proj.hype.total ? 'bg-success/10 text-success' : 'bg-destructive/10 text-red-300')}>
                손익분기 Hype: {proj.breakEvenHype ?? '100으로도 적자'}
                {proj.breakEvenHype !== null && ` (현재 ${proj.hype.total})`}
              </p>
            </CardContent>
          </Card>
        </div>
      </div>
    </div>
  );
}

function Row({ k, v }: { k: string; v: number }) {
  return (
    <>
      <dt className="text-muted-foreground">{k}</dt>
      <dd className="text-right font-semibold tabular">{v > 0 ? `+${v}` : v}</dd>
    </>
  );
}

function Money({ k, v }: { k: string; v: number }) {
  return (
    <div className="flex justify-between">
      <dt className="text-muted-foreground">{k}</dt>
      <dd className={cn('tabular', v < 0 ? 'text-red-300' : '')}>{usd(v)}</dd>
    </div>
  );
}

function fighterOption(f: Fighter) {
  return `${rankLabel(f.rank)}  ${f.nameKo} · ${STYLE_KO[f.style]} · 인기 ${f.popularity}`;
}

function BoutSlotCard({ game, event, order, bout }: { game: GameState; event: FightEvent; order: number; bout?: Bout }) {
  const setBout = useGameStore((s) => s.setBout);
  const clearBout = useGameStore((s) => s.clearBout);
  const [a, setA] = useState(bout?.fighterAId ?? '');
  const [b, setB] = useState(bout?.fighterBId ?? '');
  const [briefing, setBriefing] = useState<MatchmakerBriefing | null>(null);
  const slot = slotForOrder(order);
  const planning = event.status === 'PLANNING';
  const roster = rankedList(game);
  const options = roster.filter((f) => isAvailable(game, event, f.id, order) && (slot === 'MAIN_EVENT' || f.rank !== 0));
  const fa = bout ? game.fighters[bout.fighterAId] : null;
  const fb = bout ? game.fighters[bout.fighterBId] : null;
  const incident = bout && event.incidents.find((i) => i.boutId === bout.id);

  const pick = (na: string, nb: string) => {
    setA(na);
    setB(nb);
    setBriefing(null);
    if (na && nb && na !== nb) setBout(event.id, order, na, nb);
  };

  return (
    <Card className={cn(slot === 'MAIN_EVENT' && 'border-primary/40', bout?.status === 'CANCELLED' && 'opacity-50')}>
      <CardContent className="space-y-3 pt-4">
        <div className="flex items-center gap-2">
          <span className="text-xs font-bold uppercase tracking-wide text-primary">{SLOT_LABEL[slot]}</span>
          <span className="text-xs text-muted-foreground">{bout?.rounds ?? (slot === 'MAIN_EVENT' ? 5 : 3)}라운드</span>
          {bout?.isTitleFight && <Badge className="bg-amber-400/20 text-amber-300">타이틀전</Badge>}
          {bout?.isShortNotice && <Badge variant="warning">긴급 대체</Badge>}
          {bout?.status === 'CANCELLED' && <Badge variant="destructive">취소됨</Badge>}
          {incident && incident.resolution === 'PENDING' && <Badge variant="destructive">돌발 상황: 받은편지함 확인</Badge>}
          {bout && <span className="ml-auto text-xs text-muted-foreground">경기 Hype {bout.baseHype}</span>}
        </div>

        {planning ? (
          <div className="grid grid-cols-[1fr_auto_1fr_auto] items-center gap-2">
            <NativeSelect value={a} onChange={(e) => pick(e.target.value, b)}>
              <option value="">선수 선택</option>
              {options.filter((f) => f.id !== b).map((f) => (
                <option key={f.id} value={f.id}>
                  {fighterOption(f)}
                </option>
              ))}
            </NativeSelect>
            <span className="text-sm font-black text-muted-foreground">VS</span>
            <NativeSelect value={b} onChange={(e) => pick(a, e.target.value)}>
              <option value="">선수 선택</option>
              {options.filter((f) => f.id !== a).map((f) => (
                <option key={f.id} value={f.id}>
                  {fighterOption(f)}
                </option>
              ))}
            </NativeSelect>
            <Button variant="ghost" size="icon" disabled={!bout} onClick={() => (clearBout(event.id, order), setA(''), setB(''), setBriefing(null))}>
              <X />
            </Button>
          </div>
        ) : (
          fa &&
          fb && (
            <div className="flex items-center gap-3 text-base">
              <FighterLink f={fa} showRank />
              <span className="text-sm font-black text-muted-foreground">VS</span>
              <FighterLink f={fb} showRank />
            </div>
          )
        )}

        {fa && fb && (
          <div>
            {!briefing ? (
              <Button
                variant="outline"
                size="sm"
                onClick={() => setBriefing(analyzeMatchup(fa, fb, bout!.rounds, { samples: 150, seed: game.rngSeed ^ game.currentWeek }))}
              >
                <Brain /> 매치메이커 분석
              </Button>
            ) : (
              <div className="rounded-md border bg-background/40 p-3 text-xs">
                <div className="mb-2 flex items-center gap-3">
                  <span className="w-20 truncate font-semibold">{fa.nameKo}</span>
                  <div className="relative h-2 flex-1 overflow-hidden rounded bg-sky-500/60">
                    <div className="h-full bg-primary" style={{ width: `${briefing.winProbabilityA * 100}%` }} />
                  </div>
                  <span className="w-20 truncate text-right font-semibold">{fb.nameKo}</span>
                </div>
                <div className="mb-2 flex justify-between tabular text-muted-foreground">
                  <span>{Math.round(briefing.winProbabilityA * 100)}%</span>
                  <span>
                    피니시 {briefing.finishChance}% · 졸전 위험 {briefing.boringRisk}%
                  </span>
                  <span>{Math.round((1 - briefing.winProbabilityA) * 100)}%</span>
                </div>
                <p className="leading-relaxed">{briefing.advice}</p>
                {briefing.warnings.map((w) => (
                  <p key={w} className="mt-1 text-warning">
                    ⚠ {w}
                  </p>
                ))}
              </div>
            )}
          </div>
        )}
      </CardContent>
    </Card>
  );
}

const STANCE_ORDER: MediaStance[] = ['PUSH_CHALLENGER', 'STIR_RIVALRY', 'RESPECT_TITLE', 'DAMAGE_CONTROL'];

/** 미디어데이 스탠스 선택: 대표가 기자회견을 어떤 방향으로 끌고 갈지 */
function StancePicker({
  game,
  event,
  stance,
  onChange,
  onRun,
  aiOn,
  retry,
}: {
  game: GameState;
  event: FightEvent;
  stance: MediaStance;
  onChange: (s: MediaStance) => void;
  onRun: () => void;
  aiOn: boolean;
  retry: boolean;
}) {
  const roles = mainEventRoles(event.bouts, game.fighters);
  const penalty = hasHypePenalty(event);
  const villains = event.bouts
    .filter((b) => b.status !== 'CANCELLED' && b.slot !== 'UNDERCARD')
    .flatMap((b) => [game.fighters[b.fighterAId], game.fighters[b.fighterBId]])
    .filter((f) => f?.personality === 'VILLAIN');
  const note: Partial<Record<MediaStance, string>> = {
    PUSH_CHALLENGER: roles ? `도전자 ${roles.challenger.nameKo} ↑ / ${roles.champ.nameKo} 사기 ↓` : undefined,
    STIR_RIVALRY: villains.length ? `⚠ 악동 ${villains.map((f) => f.nameKo).join(', ')}: 난동 가능성` : '악동 성격 선수 없음 (난동 위험 낮음)',
    RESPECT_TITLE: roles ? `${roles.champ.nameKo}·${roles.challenger.nameKo} 사기 ↑` : undefined,
    DAMAGE_CONTROL: penalty ? '대체 선수·취소 경기 있음: 추천' : '대진 변경이 없어 효과 없음',
  };
  return (
    <Card className="border-primary/40">
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <Megaphone className="size-4" /> 미디어데이 운영 방향
        </CardTitle>
        <CardDescription>대표가 기자회견을 어떻게 끌고 갈지 고르세요. 선수 성격·특성과 함께 대화록과 SNS 반응에 바로 반영됩니다.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        <div className="grid gap-2 sm:grid-cols-2">
          {STANCE_ORDER.map((k) => {
            const info = STANCE_INFO[k];
            return (
              <button
                key={k}
                type="button"
                onClick={() => onChange(k)}
                className={cn('rounded-md border p-3 text-left text-xs transition-colors', stance === k ? 'border-primary bg-primary/10' : 'hover:bg-muted/40')}
              >
                <div className="flex items-center justify-between">
                  <span className="text-sm font-semibold">{info.name}</span>
                  <Badge variant={stance === k ? 'default' : 'secondary'}>
                    Hype +{info.range[0]}~{info.range[1]}
                  </Badge>
                </div>
                <p className="mt-1 text-muted-foreground">{info.desc}</p>
                {note[k] && <p className={cn('mt-1', note[k]!.startsWith('⚠') ? 'text-warning' : 'text-foreground/80')}>{note[k]}</p>}
              </button>
            );
          })}
        </div>
        <div className="flex justify-end">
          <Button onClick={onRun}>
            <Megaphone /> 미디어데이 개최{retry ? ' (다시 시도)' : ''}
            {aiOn ? ' · AI' : ''}
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}

function MediaDayPanel({ game, media: m, streaming = false }: { game: GameState; media: MediaDayResult; streaming?: boolean }) {
  const speaker = (id: string) => (id === 'HOST' ? '사회자' : id === 'PROMOTER' ? '대표' : (game.fighters[id]?.nameKo ?? id));
  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <Megaphone className="size-4" /> 미디어데이: {m.headline || '기자회견 진행 중…'}
          {streaming ? (
            <Badge variant="secondary" className="ml-auto">
              <Loader2 className="size-3 animate-spin" /> 생성 중
            </Badge>
          ) : (
            <Badge variant="success" className="ml-auto">
              Hype +{m.hypeBonus}
            </Badge>
          )}
        </CardTitle>
        <CardDescription className="flex items-center gap-1">
          {m.source === 'AI' ? (
            <>
              <Sparkles className="size-3 text-violet-300" /> AI가 쓴 기자회견 · Hype 보너스는 선수 성격과 라이벌 관계로 엔진이 계산
            </>
          ) : (
            '기본 템플릿 (AI 키가 없는 환경)'
          )}
        </CardDescription>
      </CardHeader>
      <CardContent className="grid gap-4 md:grid-cols-2">
        {m.stance && !streaming && (
          <div className="rounded-md border bg-background/40 p-2 text-xs md:col-span-2">
            <span className="font-semibold">대표 스탠스: {STANCE_INFO[m.stance].name}</span>
            {m.stanceEffects?.length ? <span className="text-muted-foreground"> · {m.stanceEffects.join(' · ')}</span> : null}
          </div>
        )}
        <div className="space-y-2 text-sm">
          {m.pressConference.map((l, i) => (
            <p key={i} className={cn(l.speakerId === 'HOST' || l.speakerId === 'PROMOTER' ? 'text-muted-foreground' : '')}>
              <span className="font-semibold">{speaker(l.speakerId)}:</span> {l.text}
            </p>
          ))}
        </div>
        <div className="space-y-2">
          {m.socialPosts.map((p) => (
            <div key={p.id} className="rounded-md border bg-background/40 p-2 text-xs">
              <div className="flex justify-between text-muted-foreground">
                <span>{p.authorHandle}</span>
                <span>♥ {p.likes.toLocaleString()}</span>
              </div>
              <p className="mt-1">{p.text}</p>
            </div>
          ))}
        </div>
      </CardContent>
    </Card>
  );
}
