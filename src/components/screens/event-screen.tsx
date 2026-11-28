'use client';

import { interimPairIssue, interimSlotIssue, interimTitleReason } from '@/game/interim';
import { useMemo, useState } from 'react';
import { Brain, Briefcase, ChevronDown, ChevronRight, Flame, FlaskConical, Loader2, Lock, Megaphone, Plus, Scale, Siren, Sparkles, Trash2, Tv, Wand2, X, Zap } from 'lucide-react';
import { CALLOUT_BOARD_CONFIG, CALLOUT_SOURCE_KO, calloutBoard, type CalloutSource } from '@/game/calloutBoard';
import { pairSlotIssue, prelimComplainers, slotRuleText } from '@/game/cardHierarchy';
import { isSandbox } from '@/game/sandbox';
import { activeClasses, pairingClass, WEIGHT_CLASS_INFO, weightClassLabel } from '@/game/weightClass';
import { programStageNote } from '@/game/programs';
import { faceoffTension, inFightWeek, pendingIncidentCards, WEIGH_IN_KO, weighInStatus, type WeighIn } from '@/game/fightWeek';
import type { Bout, EventTier, FightEvent, Fighter, GameState, MatchmakerBriefing, MediaDayResult, MediaStance, WeightClass } from '@/types/game';
import { useGameStore } from '@/store/gameStore';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input, NativeSelect } from '@/components/ui/input';
import { Progress } from '@/components/ui/progress';
import { cn } from '@/lib/utils';
import { rankedList, rankLabel, usd } from '@/game/core';
import { cardSize, defaultEventName, FIGHT_NIGHT_MAX_CAPACITY, hasHypePenalty, MAIN_CARD_SIZE, MAX_UPCOMING_EVENTS, unavailableReason, MAX_WEEKS_AHEAD, MIN_WEEKS_AHEAD, SLOT_LABEL, slotForOrder, validateEvent } from '@/game/eventPlanner';
import { broadcastRevenue, FINANCE_CONFIG, projectEventFinancials, TIER_CARD } from '@/engine/financeEngine';
import { rematchInfo } from '@/engine/matchHistory';
import { weekLabel, weekLabelShort, weekToShortDate } from '@/game/calendar';
import { analyzeMatchup } from '@/engine/matchSimulator';
import { ClassFilter, ClassTag, FighterLink, STYLE_KO } from '../fighter-bits';
import { MatchupBadges } from '../matchup-badges';
import { mainEventRoles, STANCE_INFO } from '@/game/narrativeTemplates';
import { AUTO_FILL_KO, MATCH_REC_KO, matchmakerName, recommendMatches, recommendSchedule, type AutoFillPreset, type MatchRecKind } from '@/game/matchmaker';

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
  const selectedId = useGameStore((s) => s.selectedEventId);
  const openEvent = useGameStore((s) => s.openEvent);
  const [creating, setCreating] = useState(false);
  const events = [...game.upcomingEvents].sort((a, b) => a.week - b.week);
  const selected = creating ? null : (events.find((e) => e.id === selectedId) ?? events[0] ?? null);
  return (
    <div className="space-y-4">
      <Roadmap
        game={game}
        events={events}
        selectedId={selected?.id ?? null}
        creating={creating || !events.length}
        onSelect={(id) => {
          setCreating(false);
          openEvent(id);
        }}
        onAdd={() => setCreating(true)}
      />
      {selected ? <EventPlanner key={selected.id} game={game} event={selected} /> : <CreateEvent game={game} onDone={() => setCreating(false)} />}
    </div>
  );
}

const TIER_INFO: Record<EventTier, { desc: string; badge: string }> = {
  NUMBERED_PPV: { desc: '메인 카드 5 + 프릴림 5 = 10경기. PPV 판매 + 대형 아레나 입장권 + 스폰서십.', badge: 'bg-amber-400/20 text-amber-300' },
  FIGHT_NIGHT: { desc: '메인 카드 5 + 프릴림 3 = 8경기. PPV 대신 평판 비례 고정 중계권료 + 중소 경기장. 유망주·언랭커 육성용.', badge: 'bg-sky-500/20 text-sky-300' },
};

export function TierBadge({ tier }: { tier: EventTier }) {
  return <Badge className={TIER_INFO[tier ?? 'NUMBERED_PPV'].badge}>{TIER_CARD[tier ?? 'NUMBERED_PPV'].label}</Badge>;
}

/** 대회 계획표: 향후 30주 캘린더 스트립 + 등록된 대회 카드 */
function Roadmap({
  game,
  events,
  selectedId,
  creating,
  onSelect,
  onAdd,
}: {
  game: GameState;
  events: FightEvent[];
  selectedId: string | null;
  creating: boolean;
  onSelect: (id: string) => void;
  onAdd: () => void;
}) {
  const weeks = Array.from({ length: 31 }, (_, i) => game.currentWeek + i);
  const byWeek = new Map(events.map((e) => [e.week, e]));
  const full = events.length >= MAX_UPCOMING_EVENTS;
  const [recOpen, setRecOpen] = useState(false);
  const [delegateOpen, setDelegateOpen] = useState(false);
  const [delegateAnnounce, setDelegateAnnounce] = useState(true);
  const delegate = useGameStore((s) => s.delegateEvent);
  const createRecommended = useGameStore((s) => s.createRecommendedEvent);
  const rec = useMemo(() => (recOpen ? recommendSchedule(game) : null), [recOpen, game]);
  const mm = matchmakerName(game);
  return (
    <Card>
      <CardHeader className="pb-2">
        <CardTitle className="flex items-center gap-2">
          대회 계획표
          <span className="text-xs font-normal text-muted-foreground">
            {events.length}/{MAX_UPCOMING_EVENTS}개 등록 · 오늘 {weekLabel(game, game.currentWeek)}
          </span>
          <Button
            size="sm"
            className="ml-auto"
            variant={delegateOpen ? 'secondary' : 'outline'}
            disabled={full}
            onClick={() => {
              setDelegateOpen((v) => !v);
              setRecOpen(false);
            }}
          >
            <Briefcase /> 매치메이커에게 대회 통째로 맡기기
          </Button>
          <Button
            size="sm"
            variant={recOpen ? 'secondary' : 'outline'}
            disabled={full}
            onClick={() => {
              setRecOpen((v) => !v);
              setDelegateOpen(false);
            }}
          >
            <Wand2 /> 수석 매치메이커 대회 일정 추천
          </Button>
          <Button size="sm" variant={creating ? 'secondary' : 'default'} disabled={full} onClick={onAdd} title={full ? `최대 ${MAX_UPCOMING_EVENTS}개까지 등록할 수 있습니다` : undefined}>
            <Plus /> 새 대회 일정 추가
          </Button>
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-3">
        {delegateOpen && (
          <div className="flex flex-wrap items-center gap-3 rounded-md border border-violet-400/40 bg-violet-500/10 p-3 text-sm">
            <Briefcase className="size-4 text-violet-300" />
            <div className="min-w-0 flex-1">
              <div className="font-semibold text-violet-100">{mm ? `수석 매치메이커 ${mm}에게 다음 대회를 통째로 맡깁니다` : '수석 매치메이커가 없습니다'}</div>
              <p className="text-xs text-muted-foreground">
                {mm
                  ? '일정·등급·경기장 결정 → 타이틀전 배치 → 슬롯마다 추천 3안 중 위치에 맞는 안으로 전 경기 편성 → (선택) 대진 확정. 결과 보고서는 받은편지함으로 옵니다.'
                  : '스태프 / 워룸에서 매치메이커를 고용하면 대회 하나를 통째로 맡길 수 있습니다.'}
              </p>
            </div>
            {mm && (
              <>
                <label className="flex items-center gap-1.5 text-xs text-muted-foreground">
                  <input type="checkbox" checked={delegateAnnounce} onChange={(e) => setDelegateAnnounce(e.target.checked)} className="accent-primary" />
                  대진 확정까지 맡기기
                </label>
                <Button
                  size="sm"
                  onClick={() => {
                    delegate(delegateAnnounce);
                    setDelegateOpen(false);
                  }}
                >
                  <Briefcase /> 맡기기
                </Button>
              </>
            )}
          </div>
        )}
        {recOpen && rec && (
          <div className="rounded-md border border-violet-400/40 bg-violet-500/10 p-3 text-sm">
            <div className="mb-1 flex items-center gap-2 text-xs font-semibold text-violet-200">
              <Wand2 className="size-3.5" /> {mm ? `수석 매치메이커 ${mm}의 제안` : '매치메이커 공석 · 대표 직접 분석 (스태프 / 워룸에서 고용)'}
            </div>
            {'error' in rec ? (
              <p className="text-warning">{rec.error}</p>
            ) : (
              <div className="flex flex-wrap items-start gap-4">
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2">
                    <TierBadge tier={rec.tier} />
                    <b>{rec.name}</b>
                    <span className="text-muted-foreground">{weekLabel(game, rec.week)}</span>
                  </div>
                  <ul className="mt-1.5 list-disc space-y-0.5 pl-5 text-xs text-muted-foreground">
                    {rec.reasons.map((r) => (
                      <li key={r}>{r}</li>
                    ))}
                  </ul>
                </div>
                <Button
                  size="sm"
                  onClick={() => {
                    createRecommended();
                    setRecOpen(false);
                  }}
                >
                  <Plus /> 이 일정으로 등록
                </Button>
              </div>
            )}
          </div>
        )}
        <div className="flex gap-0.5 overflow-x-auto pb-1">
          {weeks.map((w) => {
            const e = byWeek.get(w);
            return (
              <button
                key={w}
                type="button"
                disabled={!e}
                onClick={() => e && onSelect(e.id)}
                title={e ? `${e.name} · ${weekLabel(game, w)}` : weekLabel(game, w)}
                className={cn(
                  'flex h-12 min-w-9 flex-1 flex-col items-center justify-center rounded border text-[10px] tabular',
                  e ? (e.tier === 'FIGHT_NIGHT' ? 'border-sky-500/50 bg-sky-500/15 text-sky-200' : 'border-amber-400/50 bg-amber-400/15 text-amber-200') : 'border-transparent bg-background/40 text-muted-foreground',
                  e && e.id === selectedId && 'ring-2 ring-primary',
                  w === game.currentWeek && 'border-primary/60',
                )}
              >
                <span>{weekToShortDate(game.startDate, w, game.currentWeek)}</span>
                <span className="font-bold">{e ? (e.tier === 'FIGHT_NIGHT' ? 'FN' : 'PPV') : w === game.currentWeek ? '오늘' : ''}</span>
              </button>
            );
          })}
        </div>
        {events.length > 0 && (
          <div className="grid gap-2 md:grid-cols-3 xl:grid-cols-6">
            {events.map((e) => {
              const size = cardSize(e.tier);
              const main = e.bouts.find((b) => b.order === 0);
              return (
                <button
                  key={e.id}
                  type="button"
                  onClick={() => onSelect(e.id)}
                  className={cn('rounded-md border p-2.5 text-left text-xs transition-colors', e.id === selectedId ? 'border-primary bg-primary/10' : 'hover:bg-muted/40')}
                >
                  <div className="flex items-center gap-1.5">
                    <TierBadge tier={e.tier} />
                    <span className="ml-auto text-muted-foreground">D-{e.week - game.currentWeek}주</span>
                  </div>
                  <div className="mt-1 truncate text-sm font-semibold">{e.name}</div>
                  <div className="text-muted-foreground">{weekLabelShort(game, e.week)}</div>
                  <div className="mt-1 truncate">{main ? `${game.fighters[main.fighterAId]?.nameKo} vs ${game.fighters[main.fighterBId]?.nameKo}` : '메인 이벤트 미정'}</div>
                  <div className="mt-1 flex justify-between text-muted-foreground">
                    <span>
                      대진 {e.bouts.length}/{size} · {STATUS_KO[e.status]}
                    </span>
                    <span className="tabular">Hype {e.hype.total}</span>
                  </div>
                </button>
              );
            })}
          </div>
        )}
      </CardContent>
    </Card>
  );
}

function CreateEvent({ game, onDone }: { game: GameState; onDone: () => void }) {
  const create = useGameStore((s) => s.createEvent);
  const [tier, setTier] = useState<EventTier>('NUMBERED_PPV');
  const [venueId, setVenueId] = useState(game.venues[0].id);
  const taken = new Set(game.upcomingEvents.map((e) => e.week));
  const weekOptions = Array.from({ length: MAX_WEEKS_AHEAD - MIN_WEEKS_AHEAD + 1 }, (_, i) => game.currentWeek + MIN_WEEKS_AHEAD + i).filter((w) => !taken.has(w));
  const [week, setWeek] = useState(weekOptions.find((w) => w >= game.currentWeek + 3) ?? weekOptions[0]);
  const [name, setName] = useState('');
  const venueOk = (v: GameState['venues'][number]) => v.prestigeRequired <= game.promotion.prestige && (tier !== 'FIGHT_NIGHT' || v.capacity <= FIGHT_NIGHT_MAX_CAPACITY);
  const venue = game.venues.find((v) => v.id === venueId);
  const canCreate = venue && venueOk(venue) && week !== undefined;

  return (
    <div className="max-w-4xl space-y-4">
      <div>
        <h1 className="text-lg font-bold">새 대회 일정 추가</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          등급·날짜·경기장을 정해 계획표에 등록합니다. 메인·코메인을 먼저 잡아 두고, 나머지 슬롯은 [경기 요청함]으로 들어오는 선수 요청을 받아 채울 수 있습니다. 대회 1주 전까지 대진을 확정해야 합니다.
        </p>
      </div>
      <div className="grid gap-3 md:grid-cols-2">
        {(['NUMBERED_PPV', 'FIGHT_NIGHT'] as EventTier[]).map((t) => (
          <button
            key={t}
            type="button"
            onClick={() => {
              setTier(t);
              if (t === 'FIGHT_NIGHT' && venue && venue.capacity > FIGHT_NIGHT_MAX_CAPACITY) setVenueId(game.venues[0].id);
            }}
            className={cn('rounded-lg border bg-card p-4 text-left transition-colors', tier === t ? 'border-primary bg-primary/5' : 'hover:border-muted-foreground')}
          >
            <div className="flex items-center gap-2">
              <TierBadge tier={t} />
              <span className="font-semibold">{TIER_CARD[t].size}경기</span>
              {t === 'FIGHT_NIGHT' && <span className="ml-auto text-xs text-muted-foreground">중계권료 {usd(broadcastRevenue(game.promotion.prestige))}</span>}
            </div>
            <p className="mt-2 text-xs text-muted-foreground">{TIER_INFO[t].desc}</p>
          </button>
        ))}
      </div>
      <div className="grid gap-3 md:grid-cols-2">
        {game.venues.map((v) => {
          const lockedPrestige = v.prestigeRequired > game.promotion.prestige;
          const tooBig = tier === 'FIGHT_NIGHT' && v.capacity > FIGHT_NIGHT_MAX_CAPACITY;
          const locked = lockedPrestige || tooBig;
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
                    <Lock className="mr-1 size-3" /> {lockedPrestige ? `평판 ${v.prestigeRequired}` : '파이트 나이트 불가 (대형)'}
                  </Badge>
                )}
              </div>
              <div className="mt-2 grid grid-cols-3 gap-2 text-xs">
                <span>수용 {v.capacity.toLocaleString()}명</span>
                <span>대관료 {usd(v.rentalCost * FINANCE_CONFIG.venueRentalMult)}</span>
                <span>티켓 기준가 {usd(v.baseTicketPrice)}</span>
              </div>
            </button>
          );
        })}
      </div>
      <Card>
        <CardContent className="flex flex-wrap items-end gap-3 pt-4">
          <label className="w-56 text-xs">
            <span className="text-muted-foreground">개최일</span>
            <NativeSelect value={week} onChange={(e) => setWeek(Number(e.target.value))} className="mt-1">
              {weekOptions.map((w) => (
                <option key={w} value={w}>
                  {weekLabel(game, w)} ({w - game.currentWeek}주 뒤)
                </option>
              ))}
            </NativeSelect>
          </label>
          <label className="w-64 text-xs">
            <span className="text-muted-foreground">대회명 (비우면 자동)</span>
            <Input value={name} onChange={(e) => setName(e.target.value)} placeholder={defaultEventName(game, tier)} className="mt-1" />
          </label>
          <Button
            disabled={!canCreate}
            onClick={() => {
              create(venueId, week, name, tier);
              onDone();
            }}
          >
            계획표에 등록
          </Button>
          {game.upcomingEvents.length > 0 && (
            <Button variant="ghost" onClick={onDone}>
              취소
            </Button>
          )}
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
  const autoFill = useGameStore((s) => s.autoFill);
  const [preset, setPreset] = useState<AutoFillPreset>('MATCHMAKER');
  const empty = cardSize(event.tier) - event.bouts.length;
  const programNote = event.tier === 'FIGHT_NIGHT' && event.status !== 'COMPLETED' ? programStageNote(game, event.id) : null;

  return (
    <div className="space-y-4">
      {inFightWeek(game, event) && <FightWeekStage game={game} event={event} />}
      <div className="flex flex-wrap items-center gap-3">
        <h1 className="text-lg font-bold">{event.name}</h1>
        <TierBadge tier={event.tier} />
        <Badge variant={planning ? 'warning' : 'success'}>{STATUS_KO[event.status]}</Badge>
        <span className="text-sm text-muted-foreground">
          {weekLabel(game, event.week)} (D-{event.week - game.currentWeek}주) · {venue.name}, {venue.city}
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

      {planning && empty > 0 && (
        <div className="flex flex-wrap items-center gap-2 rounded-md border border-violet-400/30 bg-violet-500/5 px-3 py-2 text-sm">
          <Wand2 className="size-4 text-violet-300" />
          <b>빈 슬롯 자동 편성</b>
          <span className="text-xs text-muted-foreground">빈 슬롯 {empty}개 · 회복/캠프·부상·다른 대회 배정·최근 50주 재대결은 자동으로 피합니다</span>
          <NativeSelect value={preset} onChange={(e) => setPreset(e.target.value as AutoFillPreset)} className="ml-auto h-8 w-52" title={AUTO_FILL_KO[preset].desc}>
            {(Object.keys(AUTO_FILL_KO) as AutoFillPreset[]).map((p) => (
              <option key={p} value={p}>
                {AUTO_FILL_KO[p].name}
              </option>
            ))}
          </NativeSelect>
          <Button size="sm" onClick={() => autoFill(event.id, preset)}>
            <Wand2 /> 빈 슬롯 채우기
          </Button>
          <span className="basis-full text-xs text-muted-foreground">{AUTO_FILL_KO[preset].desc}</span>
        </div>
      )}

      {planning && <CalloutBoardPanel game={game} event={event} />}

      <div className="grid gap-4 xl:grid-cols-[1fr_360px]">
        <div className="space-y-3">
          <h2 className="text-xs font-bold uppercase tracking-wide text-muted-foreground">메인 카드 · {MAIN_CARD_SIZE}경기</h2>
          {Array.from({ length: MAIN_CARD_SIZE }, (_, order) => (
            <BoutSlotCard key={order} game={game} event={event} order={order} bout={event.bouts.find((b) => b.order === order)} />
          ))}
          <h2 className="pt-2 text-xs font-bold uppercase tracking-wide text-muted-foreground">
            프릴림 · {cardSize(event.tier) - MAIN_CARD_SIZE}경기 {planning && <span className="font-normal normal-case">(경기 요청함에서 선수 요청을 수락하면 빈 슬롯이 자동으로 채워집니다)</span>}
          </h2>
          <div className="grid gap-3 lg:grid-cols-2">
            {Array.from({ length: cardSize(event.tier) - MAIN_CARD_SIZE }, (_, i) => MAIN_CARD_SIZE + i).map((order) => (
              <BoutSlotCard key={order} game={game} event={event} order={order} bout={event.bouts.find((b) => b.order === order)} compact />
            ))}
          </div>
          {programNote && (
            <p className="flex items-center gap-1.5 rounded-md border border-sky-400/30 bg-sky-400/5 px-3 py-2 text-xs text-sky-200">
              <Tv className="size-3.5" /> 이 파이트 나이트 프릴림에서 등용문 특별 경기가 열립니다: {programNote} (카드 수·손익과 별도)
            </p>
          )}
          {planning && isSandbox(game) && <DreamMatchPanel game={game} event={event} />}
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
                <Row k="선수 요청 수락" v={proj.hype.requests ?? 0} />
                <Row k="감점 (대체·취소·재대결)" v={-proj.hype.penalties} />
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
                {event.tier === 'FIGHT_NIGHT' ? (
                  <div>
                    <span className="text-muted-foreground">중계권료 (고정)</span>
                    <div className="mt-1 flex h-8 items-center rounded-md border px-2 tabular">{usd(proj.revenue.broadcast ?? 0)}</div>
                  </div>
                ) : (
                  <label>
                    <span className="text-muted-foreground">PPV 가격</span>
                    <Input type="number" value={event.ppvPrice} onChange={(e) => setPrices(event.id, { ppvPrice: Number(e.target.value) })} className="mt-1 h-8" />
                  </label>
                )}
                <label>
                  <span className="text-muted-foreground">티켓 평균가</span>
                  <Input type="number" value={event.ticketPrice} onChange={(e) => setPrices(event.id, { ticketPrice: Number(e.target.value) })} className="mt-1 h-8" />
                </label>
              </div>
              <dl className="space-y-1">
                {event.tier === 'FIGHT_NIGHT' ? <Money k="중계권료 (평판 비례)" v={proj.revenue.broadcast ?? 0} /> : <Money k={`PPV ${proj.revenue.ppvBuys.toLocaleString()}건`} v={proj.revenue.ppv} />}
                <Money k={`티켓 ${proj.revenue.ticketsSold.toLocaleString()}/${venue.capacity.toLocaleString()}석`} v={proj.revenue.tickets} />
                <Money k="스폰서십" v={proj.revenue.sponsorship} />
                <Money k="파이트머니" v={-proj.expenses.fightPurses} />
                <Money k="승리 수당 (예상)" v={-proj.expenses.winBonuses} />
                {event.tier !== 'FIGHT_NIGHT' && <Money k="PPV 러닝개런티" v={-proj.expenses.ppvRoyalties} />}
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

/** 출전할 수 없는 선수 (회복/캠프·부상·다른 대회) */
function BlockedOptions({ list }: { list: { f: Fighter; why: string | null }[] }) {
  if (!list.length) return null;
  return (
    <optgroup label="출전 불가">
      {list.map(({ f, why }) => (
        <option key={f.id} value={f.id} disabled>
          {rankLabel(f.rank)} {f.nameKo} · {why}
        </option>
      ))}
    </optgroup>
  );
}

function fighterOption(f: Fighter) {
  return `${rankLabel(f.rank)}  ${f.nameKo} · ${STYLE_KO[f.style]} · 인기 ${f.popularity}`;
}

function BoutSlotCard({ game, event, order, bout, compact = false }: { game: GameState; event: FightEvent; order: number; bout?: Bout; compact?: boolean }) {
  const setBout = useGameStore((s) => s.setBout);
  const setInterim = useGameStore((s) => s.setInterimTitle);
  const clearBout = useGameStore((s) => s.clearBout);
  const [selA, setA] = useState(bout?.fighterAId ?? '');
  const [selB, setB] = useState(bout?.fighterBId ?? '');
  // 자동 편성·추천·요청 수락으로 바뀐 대진도 반영
  const a = bout?.fighterAId ?? selA;
  const b = bout?.fighterBId ?? selB;
  const [briefing, setBriefing] = useState<MatchmakerBriefing | null>(null);
  const [recOpen, setRecOpen] = useState(false);
  const slot = slotForOrder(order);
  const planning = event.status === 'PLANNING';
  const roster = rankedList(game).filter((f) => slot === 'MAIN_EVENT' || (slot === 'CO_MAIN_EVENT' && event.tier === 'NUMBERED_PPV') || f.rank !== 0);
  const classes = activeClasses(game);
  const multi = classes.length > 1;
  const [classPick, setClassPick] = useState<WeightClass | 'ALL'>('ALL');
  // 출전 가능한 선수 먼저, 회복/캠프 중·다른 대회 배정 선수는 이유와 함께 비활성 표시
  const withReason = planning ? roster.map((f) => ({ f, why: unavailableReason(game, event, f.id, order) })) : [];
  const options = withReason.filter((x) => !x.why).map((x) => x.f);
  // 상대 선택지: 같은 체급 (메인 이벤트는 자격 있는 챔피언 대 챔피언 슈퍼파이트 포함)
  const compatible = (x: Fighter, otherId: string) => {
    const o = otherId ? game.fighters[otherId] : null;
    if (!o || o.id === x.id) return true;
    const p = pairingClass(game, x, o);
    return !('error' in p) && (!p.superfight || slot === 'MAIN_EVENT');
  };
  const optionList = (otherId: string) => {
    const list = options.filter((f) => f.id !== otherId && compatible(f, otherId) && (classPick === 'ALL' || f.weightClass === classPick || f.id === a || f.id === b));
    if (!multi) return list.map((f) => <option key={f.id} value={f.id}>{fighterOption(f)}</option>);
    return classes.map((wc) => {
      const inWc = list.filter((f) => f.weightClass === wc);
      return inWc.length ? (
        <optgroup key={wc} label={weightClassLabel(wc)}>
          {inWc.map((f) => (
            <option key={f.id} value={f.id}>
              {fighterOption(f)}
            </option>
          ))}
        </optgroup>
      ) : null;
    });
  };
  const blocked = withReason.filter((x) => x.why && x.why !== '이 대회에 배정됨');
  const rematch = bout && bout.status !== 'COMPLETED' ? rematchInfo(game.fightHistory, bout.fighterAId, bout.fighterBId, event.week) : null;
  const fa = bout ? game.fighters[bout.fighterAId] : null;
  const fb = bout ? game.fighters[bout.fighterBId] : null;
  const incident = bout && event.incidents.find((i) => i.boutId === bout.id);
  const complainers = fa && fb ? prelimComplainers([fa, fb], slot) : [];
  const hierarchyIssue = fa && fb ? pairSlotIssue(fa, fb, slot, event.tier, 0) : null;

  const pick = (na: string, nb: string, interim?: boolean) => {
    setA(na);
    setB(nb);
    setBriefing(null);
    if (na && nb && na !== nb) setBout(event.id, order, na, nb, interim);
  };
  // 잠정 타이틀전: 정규 챔피언 부재(장기 부상·타 체급 슈퍼파이트·28주 미방어) 체급의 Top 1~4위끼리
  const interimReady =
    planning && bout && fa && fb && !bout.isSuperfight && (bout.isInterimTitle || (!bout.isTitleFight && !interimPairIssue(game, fa, fb) && !interimSlotIssue(event, bout)));
  const interimWhy = fa && interimReady ? interimTitleReason(game, fa.weightClass) : null;

  return (
    <Card className={cn(slot === 'MAIN_EVENT' && 'border-primary/40', bout?.status === 'CANCELLED' && 'opacity-50')}>
      <CardContent className="space-y-3 pt-4">
        <div className="flex items-center gap-2">
          <span className="text-xs font-bold uppercase tracking-wide text-primary">{SLOT_LABEL[slot]}</span>
          <span className="text-xs text-muted-foreground">{bout?.rounds ?? (slot === 'MAIN_EVENT' ? 5 : 3)}라운드</span>
          {planning && !bout && <span className="truncate text-[11px] text-muted-foreground" title="카드 위계 기준">· {slotRuleText(slot, event.tier)}</span>}
          {bout?.dreamMatch && <Badge variant="violet">드림 매치</Badge>}
          {fa && fb && complainers.length > 0 && (
            <Badge variant="destructive" title="랭킹 1~8위를 프릴림에 배치하면 즉시 불만 표출, 사기 -12">
              ⚠ 랭커 프릴림 배치: {complainers.map((x) => x.nameKo).join(', ')} 불만
            </Badge>
          )}
          {fa && fb && !bout?.dreamMatch && !complainers.length && hierarchyIssue && (
            <Badge variant="outline" title={`카드 위계: ${slotRuleText(slot, event.tier)}`}>
              위계 밖 배치
            </Badge>
          )}
          {multi && bout?.weightClass && !bout.isSuperfight && <ClassTag wc={bout.weightClass} />}
          {bout?.isSuperfight && <ClassTag wc={bout.weightClass} superfight />}
          {bout?.isSuperfight && (
            <span className="text-[11px] text-fuchsia-300" title="챔피언 대 챔피언: Hype +20, PPV 구매 +25%. 승자는 두 벨트를 모두 가집니다">
              벨트 {[fa, fb].flatMap((x) => x?.titles ?? []).map((t) => WEIGHT_CLASS_INFO[t].short).join(' + ')}
            </span>
          )}
          {bout?.isTitleFight && !bout.isSuperfight && !bout.isInterimTitle && !bout.isUnification && <Badge className="bg-amber-400/20 text-amber-300">타이틀전</Badge>}
          {bout?.isInterimTitle && <Badge className="bg-orange-400/20 text-orange-300">잠정 타이틀전</Badge>}
          {bout?.isUnification && (
            <Badge className="bg-amber-400/30 text-amber-200" title="정규 챔피언 vs 잠정 챔피언: Hype +18, PPV 구매 +20%. 승자가 유일한 챔피언">
              통합 타이틀전 (TITLE UNIFICATION)
            </Badge>
          )}
          {bout?.isShortNotice && <Badge variant="warning">긴급 대체</Badge>}
          {bout?.status === 'CANCELLED' && <Badge variant="destructive">취소됨</Badge>}
          {incident && incident.resolution === 'PENDING' && <Badge variant="destructive">돌발 상황: 받은편지함 확인</Badge>}
          {bout?.requestBonus ? <Badge variant="info">선수 요청 +{bout.requestBonus}</Badge> : null}
          {slot === 'PRELIM' && [fa, fb].some((x) => (x?.contract.mainCardGuarantee ?? 0) > 0) && (
            <Badge variant="warning" title="메인 카드 보장 계약 선수가 프릴림에 배정되면 사기 -8, 에이전트 항의">
              메인 카드 보장 위반
            </Badge>
          )}
          {rematch && (
            <Badge variant={rematch.penalty ? 'destructive' : 'secondary'} title={rematch.warning}>
              {rematch.penalty ? `재대결 피로도 Hype -${rematch.penalty}` : '재대결 (명분 있음)'}
            </Badge>
          )}
          {bout && <span className="ml-auto text-xs text-muted-foreground">경기 Hype {bout.baseHype}</span>}
        </div>
        {fa && fb && <MatchupBadges a={fa} b={fb} isTitleFight={bout?.isTitleFight} showStory />}
        {interimReady && (
          <label className="flex w-fit cursor-pointer items-center gap-2 rounded-md border border-orange-400/40 bg-orange-400/5 px-2 py-1 text-xs">
            <input type="checkbox" className="accent-orange-400" checked={!!bout?.isInterimTitle} onChange={(e) => setInterim(event.id, order, e.target.checked)} />
            <span className="font-semibold text-orange-300">[잠정 타이틀전으로 지정]</span>
            {interimWhy && <span className="text-muted-foreground">{interimWhy}</span>}
          </label>
        )}

        {planning && multi && (
          <div className="flex items-center gap-2 text-xs text-muted-foreground">
            체급 <ClassFilter value={classPick} onChange={setClassPick} classes={classes} />
            {slot === 'MAIN_EVENT' || (slot === 'CO_MAIN_EVENT' && event.tier === 'NUMBERED_PPV') ? <span>챔피언끼리는 인접 체급 슈퍼파이트 가능</span> : null}
          </div>
        )}
        {planning ? (
          <div className="grid grid-cols-[1fr_auto_1fr_auto] items-center gap-2">
            <NativeSelect value={a} onChange={(e) => pick(e.target.value, b)}>
              <option value="">선수 선택</option>
              {optionList(b)}
              {a && !options.some((f) => f.id === a) && game.fighters[a] && <option value={a}>{fighterOption(game.fighters[a])}</option>}
              <BlockedOptions list={blocked} />
            </NativeSelect>
            <span className="text-sm font-black text-muted-foreground">VS</span>
            <NativeSelect value={b} onChange={(e) => pick(a, e.target.value)}>
              <option value="">선수 선택</option>
              {optionList(a)}
              {b && !options.some((f) => f.id === b) && game.fighters[b] && <option value={b}>{fighterOption(game.fighters[b])}</option>}
              <BlockedOptions list={blocked} />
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

        {planning && (
          <div>
            <Button variant={recOpen ? 'secondary' : 'outline'} size="sm" onClick={() => setRecOpen((v) => !v)}>
              <Wand2 /> 매치 추천
            </Button>
            {recOpen && <MatchRecs game={game} event={event} order={order} compact={compact} onApply={(x, y, interim) => (pick(x, y, interim), setRecOpen(false))} />}
          </div>
        )}

        {fa && fb && (
          <div>
            {!briefing ? (
              <Button
                variant="outline"
                size="sm"
                onClick={() => setBriefing(analyzeMatchup(fa, fb, bout!.rounds, { samples: compact ? 80 : 150, seed: game.rngSeed ^ game.currentWeek, history: game.fightHistory, week: event.week }))}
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

const REC_STYLE: Record<MatchRecKind, string> = {
  HYPE: 'border-amber-400/40 bg-amber-400/5',
  QUALITY: 'border-sky-400/40 bg-sky-400/5',
  PROTECT: 'border-emerald-400/40 bg-emerald-400/5',
};

/** 수석 매치메이커의 슬롯별 추천 3종 (흥행 극대화 / 명경기 보장 / 보호 육성) */
function MatchRecs({ game, event, order, compact, onApply }: { game: GameState; event: FightEvent; order: number; compact?: boolean; onApply: (a: string, b: string, interim?: boolean) => void }) {
  const recs = useMemo(() => recommendMatches(game, event.id, order), [game, event.id, order]);
  const mm = matchmakerName(game);
  if (!recs.length) return <p className="mt-2 text-xs text-muted-foreground">추천할 수 있는 대진이 없습니다 (출전 가능 선수 부족).</p>;
  return (
    <div className="mt-2 space-y-2">
      <p className="text-[11px] text-muted-foreground">{mm ? `수석 매치메이커 ${mm}의 분석` : '매치메이커 공석: 대표 직접 분석 (정확도 낮음)'}</p>
      <div className={cn('grid gap-2', !compact && 'lg:grid-cols-3')}>
        {recs.map((r) => {
          const fa = game.fighters[r.aId];
          const fb = game.fighters[r.bId];
          const d = r.eventHypeAfter - r.eventHypeBefore;
          return (
            <div key={r.kind} className={cn('flex flex-col gap-1.5 rounded-md border p-2.5 text-xs', REC_STYLE[r.kind])}>
              <div className="flex items-center gap-2">
                <Badge variant={r.kind === 'HYPE' ? 'warning' : r.kind === 'QUALITY' ? 'info' : 'success'}>{MATCH_REC_KO[r.kind]}</Badge>
                <span className="ml-auto tabular text-muted-foreground">경기 Hype {r.boutHype}</span>
              </div>
              <div className="text-sm font-semibold">
                {rankLabel(fa.rank)} {fa.nameKo} <span className="text-muted-foreground">vs</span> {rankLabel(fb.rank)} {fb.nameKo}
              </div>
              <MatchupBadges a={fa} b={fb} />
              <p className="leading-relaxed text-muted-foreground">{r.reason}</p>
              <div className="flex items-center gap-2">
                <div className="relative h-1.5 flex-1 overflow-hidden rounded bg-sky-500/60">
                  <div className="h-full bg-primary" style={{ width: `${r.winProbA * 100}%` }} />
                </div>
                <span className="tabular">{Math.round(r.winProbA * 100)}%</span>
              </div>
              <div className="flex justify-between tabular text-muted-foreground">
                <span>
                  대회 Hype {r.eventHypeBefore} → <b className="text-foreground">{r.eventHypeAfter}</b> <span className={d >= 0 ? 'text-success' : 'text-destructive'}>({d >= 0 ? '+' : ''}{d})</span>
                </span>
                <span>피니시 {r.finishChance}%</span>
              </div>
              {r.warning && <p className="text-warning">⚠ {r.warning}</p>}
              <Button size="sm" className="mt-auto" onClick={() => onApply(r.aId, r.bId, r.interim)}>
                {r.interim ? '잠정 타이틀전으로 적용' : '이 대진 적용'}
              </Button>
            </div>
          );
        })}
        {(['HYPE', 'QUALITY', 'PROTECT'] as MatchRecKind[])
          .filter((k) => !recs.some((r) => r.kind === k))
          .map((k) => (
            <div key={k} className="flex flex-col gap-1.5 rounded-md border border-dashed p-2.5 text-xs text-muted-foreground">
              <Badge variant="outline" className="self-start">
                {MATCH_REC_KO[k]}
              </Badge>
              <p>{k === 'PROTECT' ? '조건에 맞는 대진이 없습니다. (27세 이하·성장 여지가 있는 언랭커/하위 랭커가 60~88% 승률로 이길 만한 상대)' : '조건에 맞는 대진이 없습니다.'}</p>
            </div>
          ))}
      </div>
    </div>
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
    .filter((b) => b.status !== 'CANCELLED' && (b.slot === 'MAIN_EVENT' || b.slot === 'CO_MAIN_EVENT'))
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

const WEIGH_TONE: Record<WeighIn, string> = {
  PENDING: 'text-muted-foreground',
  MADE: 'text-success',
  MISSED: 'text-red-300',
  CATCHWEIGHT: 'text-amber-300',
  OUT: 'text-red-300',
  REPLACED: 'text-sky-300',
};

/** 파이트 위크 스테이지 카드: 계체량 현황 · 페이스오프 긴장도 · 긴급 대체 3인 즉시 교체 */
function FightWeekStage({ game, event }: { game: GameState; event: FightEvent }) {
  const choose = useGameStore((s) => s.choose);
  const cards = pendingIncidentCards(game, event);
  const dDay = event.week - game.currentWeek;
  const stage = event.status === 'FIGHT_WEEK' || dDay <= 0;
  const bouts = [...event.bouts].sort((a, b) => a.order - b.order);
  const made = bouts.filter((b) => b.status !== 'CANCELLED').flatMap((b) => [b.fighterAId, b.fighterBId].map((id) => weighInStatus(event, b, id, stage)));
  const passCount = made.filter((w) => w === 'MADE' || w === 'REPLACED' || w === 'CATCHWEIGHT').length;
  return (
    <Card className="border-red-500/40 bg-gradient-to-br from-red-500/10 to-transparent">
      <CardHeader className="pb-2">
        <CardTitle className="flex flex-wrap items-center gap-2">
          <Scale className="size-4 text-red-300" /> 파이트 위크 스테이지
          <Badge variant="destructive">{dDay <= 0 ? 'D-DAY' : `D-${dDay}주`}</Badge>
          <span className="text-xs font-normal text-muted-foreground">
            계체 통과 {passCount}/{made.length}명{cards.length ? ` · 미해결 돌발 ${cards.length}건` : ' · 돌발 상황 없음'}
          </span>
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-3">
        {cards.map(({ incident, message, replacements, others }) => {
          const f = game.fighters[incident.fighterId];
          const bout = event.bouts.find((b) => b.id === incident.boutId);
          return (
            <div key={incident.id} className="rounded-md border border-red-500/50 bg-red-500/10 p-3">
              <div className="flex flex-wrap items-center gap-2 text-sm">
                <Siren className="size-4 text-red-300" />
                <b>
                  {f?.nameKo} {incident.type === 'INJURY' ? '부상 이탈' : '계체 실패'}
                </b>
                <span className="text-xs text-muted-foreground">
                  {incident.description}
                  {bout && ` · ${SLOT_LABEL[bout.slot]}`}
                </span>
                <span className="ml-auto text-[11px] text-muted-foreground">수석 매치메이커 추천 대체 후보</span>
              </div>
              {!message && <p className="mt-2 text-xs text-muted-foreground">받은편지함의 결정 메시지를 찾을 수 없습니다.</p>}
              {message && (
                <div className="mt-2 grid gap-2 md:grid-cols-3">
                  {replacements.map((c) => {
                    const rid = c.effects.find((x) => x.type === 'RESOLVE_INCIDENT' && 'replacementFighterId' in x && x.replacementFighterId);
                    const rf = rid && rid.type === 'RESOLVE_INCIDENT' && rid.replacementFighterId ? game.fighters[rid.replacementFighterId] : null;
                    return (
                      <button
                        key={c.id}
                        type="button"
                        onClick={() => choose(message.id, c.id)}
                        className="flex flex-col gap-1 rounded-md border bg-card p-2.5 text-left text-xs transition-colors hover:border-primary hover:bg-primary/5"
                      >
                        <span className="text-[11px] font-semibold text-primary">즉시 교체</span>
                        <span className="text-sm font-bold">{rf ? `${rankLabel(rf.rank)} ${rf.nameKo}` : c.label}</span>
                        <span className="text-muted-foreground">{c.label.replace('긴급 대체 투입: ', '')}</span>
                        {c.description && <span className="text-[11px] text-muted-foreground">{c.description}</span>}
                      </button>
                    );
                  })}
                  {!replacements.length && <p className="text-xs text-muted-foreground md:col-span-3">지금 투입할 수 있는 대체 선수가 없습니다.</p>}
                  <div className="flex flex-wrap gap-2 md:col-span-3">
                    {others.map((c) => (
                      <Button key={c.id} size="sm" variant={c.id === 'cancel' ? 'ghost' : 'outline'} onClick={() => choose(message.id, c.id)} title={c.description}>
                        {c.label}
                      </Button>
                    ))}
                  </div>
                </div>
              )}
            </div>
          );
        })}

        <div className="grid gap-1.5 md:grid-cols-2">
          {bouts.map((b) => {
            const fa = game.fighters[b.fighterAId];
            const fb = game.fighters[b.fighterBId];
            const t = faceoffTension(game, event, b);
            const wa = weighInStatus(event, b, b.fighterAId, stage);
            const wb = weighInStatus(event, b, b.fighterBId, stage);
            return (
              <div key={b.id} className={cn('rounded-md border bg-background/40 px-3 py-2 text-xs', b.status === 'CANCELLED' && 'opacity-40')}>
                <div className="flex items-center gap-2">
                  <span className="w-16 shrink-0 text-[11px] font-bold text-primary">{SLOT_LABEL[b.slot]}</span>
                  <span className="truncate font-semibold">{fa?.nameKo}</span>
                  <span className={cn('shrink-0', WEIGH_TONE[wa])}>{WEIGH_IN_KO[wa]}</span>
                  <span className="text-muted-foreground">vs</span>
                  <span className="truncate font-semibold">{fb?.nameKo}</span>
                  <span className={cn('shrink-0', WEIGH_TONE[wb])}>{WEIGH_IN_KO[wb]}</span>
                </div>
                <div className="mt-1 flex items-center gap-2">
                  <span className="w-16 shrink-0 text-[10px] text-muted-foreground">페이스오프</span>
                  <Progress value={t.value} className="h-1.5 flex-1" indicatorClassName={t.value >= 75 ? 'bg-red-500' : t.value >= 50 ? 'bg-amber-400' : 'bg-sky-500'} />
                  <span className="w-24 shrink-0 text-right text-[10px] tabular text-muted-foreground">
                    {t.label} {t.value}
                  </span>
                </div>
              </div>
            );
          })}
        </div>
      </CardContent>
    </Card>
  );
}

/** 샌드박스: 어떤 두 선수든 (FA·부상·은퇴 포함) 쿨다운·계약·위계를 무시하고 강제로 붙임 */
function DreamMatchPanel({ game, event }: { game: GameState; event: FightEvent }) {
  const force = useGameStore((s) => s.forceDreamMatch);
  const [order, setOrder] = useState(0);
  const [a, setA] = useState('');
  const [b, setB] = useState('');
  const all = useMemo(() => Object.values(game.fighters).sort((x, y) => y.popularity - x.popularity), [game.fighters]);
  const tag = (f: Fighter) => (f.status === 'FREE_AGENT' ? ' [FA]' : f.status === 'RETIRED' ? ' [은퇴]' : f.status === 'INJURED' ? ' [부상]' : '');
  return (
    <Card className="border-fuchsia-400/40 bg-fuchsia-500/5">
      <CardHeader className="pb-2">
        <CardTitle className="flex items-center gap-2 text-sm">
          <FlaskConical className="size-4 text-fuchsia-300" /> 드림 매치 강제 성사 (샌드박스)
        </CardTitle>
        <CardDescription>FA·부상·은퇴 선수까지 아무나 두 명을 골라 휴식 기간·계약·카드 위계를 무시하고 원하는 슬롯에 붙입니다.</CardDescription>
      </CardHeader>
      <CardContent className="grid gap-2 md:grid-cols-[auto_1fr_auto_1fr_auto] md:items-center">
        <NativeSelect value={order} onChange={(e) => setOrder(Number(e.target.value))}>
          {Array.from({ length: cardSize(event.tier) }, (_, i) => (
            <option key={i} value={i}>
              {i + 1}번 · {SLOT_LABEL[slotForOrder(i)]}
            </option>
          ))}
        </NativeSelect>
        <NativeSelect value={a} onChange={(e) => setA(e.target.value)}>
          <option value="">선수 A</option>
          {all.filter((f) => f.id !== b).map((f) => (
            <option key={f.id} value={f.id}>
              {fighterOption(f)}
              {tag(f)}
            </option>
          ))}
        </NativeSelect>
        <span className="text-center text-sm font-black text-muted-foreground">VS</span>
        <NativeSelect value={b} onChange={(e) => setB(e.target.value)}>
          <option value="">선수 B</option>
          {all.filter((f) => f.id !== a).map((f) => (
            <option key={f.id} value={f.id}>
              {fighterOption(f)}
              {tag(f)}
            </option>
          ))}
        </NativeSelect>
        <Button disabled={!a || !b} className="bg-fuchsia-600 hover:bg-fuchsia-600/90" onClick={() => (force(event.id, order, a, b), setA(''), setB(''))}>
          <Sparkles /> 드림 매치 강제 성사
        </Button>
      </CardContent>
    </Card>
  );
}

const SOURCE_TONE: Record<CalloutSource, string> = {
  REQUEST: 'bg-amber-500/15 text-amber-300',
  OCTAGON: 'bg-red-500/15 text-red-300',
  NEWS: 'bg-sky-500/15 text-sky-300',
  RIVALRY: 'bg-violet-500/15 text-violet-300',
};

/** [실시간 콜아웃 & 라이벌리 보드]: 경기 요청 지목·옥타곤/뉴스 콜아웃·라이벌리 60+ 매치업을 이 대회 날짜 기준으로 모아 원클릭 배치 */
function CalloutBoardPanel({ game, event }: { game: GameState; event: FightEvent }) {
  const place = useGameStore((s) => s.placeCallout);
  const [open, setOpen] = useState(true);
  const [wc, setWc] = useState<WeightClass | 'ALL'>('ALL');
  const entries = useMemo(() => calloutBoard(game, event.id), [game, event.id]);
  const classes = activeClasses(game);
  const multi = classes.length > 1;
  const shown = entries.filter((e) => wc === 'ALL' || e.weightClass === wc);
  const counts: Partial<Record<WeightClass | 'ALL', number>> = { ALL: entries.length };
  for (const c of classes) counts[c] = entries.filter((e) => e.weightClass === c).length;
  return (
    <div className="rounded-md border border-red-400/30 bg-red-500/[0.04]">
      <div className="flex flex-wrap items-center gap-2 px-3 py-2 text-sm">
        <button type="button" onClick={() => setOpen((v) => !v)} className="flex items-center gap-1.5 font-semibold" aria-expanded={open}>
          {open ? <ChevronDown className="size-4" /> : <ChevronRight className="size-4" />}
          <Flame className="size-4 text-red-300" /> 실시간 콜아웃 & 라이벌리 보드
          <Badge variant="outline">{entries.length}</Badge>
        </button>
        <span className="text-xs text-muted-foreground">
          {weekLabelShort(game, event.week)} 기준, 둘 다 출전 가능한 매치업 · 경기 요청 지목 · 최근 {CALLOUT_BOARD_CONFIG.recentWeeks}주 옥타곤/뉴스 콜아웃 · 라이벌리 {CALLOUT_BOARD_CONFIG.rivalryMin}+
        </span>
        {open && multi && (
          <span className="ml-auto">
            <ClassFilter value={wc} onChange={setWc} classes={classes} counts={counts} />
          </span>
        )}
      </div>
      {open && (
        <div className="max-h-[360px] space-y-1.5 overflow-y-auto border-t border-red-400/20 px-3 py-2">
          {shown.length === 0 && <p className="py-2 text-xs text-muted-foreground">지금 이 대회에 바로 잡을 수 있는 콜아웃·라이벌 매치업이 없습니다.</p>}
          {shown.map((e) => {
            const a = game.fighters[e.callerId];
            const b = game.fighters[e.targetId];
            return (
              <div key={e.key} className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-md border bg-background/40 px-3 py-2 text-xs">
                <div className="flex flex-wrap items-center gap-1">
                  <ClassTag wc={e.weightClass} superfight={e.superfight} />
                  {e.sources.map((src) => (
                    <span key={src} className={cn('rounded px-1.5 py-0.5 text-[10px] font-semibold', SOURCE_TONE[src])}>
                      {CALLOUT_SOURCE_KO[src]}
                    </span>
                  ))}
                </div>
                <div className="flex min-w-0 flex-1 flex-wrap items-center gap-1.5 text-sm">
                  <FighterLink f={a} showRank />
                  <span className="text-[11px] text-muted-foreground">{e.sources.includes('REQUEST') || e.sources.includes('OCTAGON') || e.sources.includes('NEWS') ? '→ 지목' : 'vs'}</span>
                  <FighterLink f={b} showRank />
                  {e.rivalry > 0 && <span className={cn('text-[11px]', e.rivalry >= CALLOUT_BOARD_CONFIG.rivalryMin ? 'text-warning' : 'text-muted-foreground')}>라이벌 {Math.round(e.rivalry)}</span>}
                </div>
                <div className="text-right tabular">
                  <div>
                    Hype <b className="text-primary">+{e.hypeBonus}</b>
                  </div>
                  <div className="text-[11px] text-muted-foreground">경기 Hype {e.hype}</div>
                </div>
                <Button size="sm" disabled={e.order === null} onClick={() => place(event.id, e.callerId, e.targetId)} title={e.order === null ? '이 매치업이 들어갈 빈 슬롯이 없습니다' : `${SLOT_LABEL[slotForOrder(e.order)]} (${e.order + 1}번 슬롯)`}>
                  <Zap /> 빈 슬롯에 즉시 배치{e.order !== null && <span className="text-[10px] opacity-80">· {SLOT_LABEL[slotForOrder(e.order)]}</span>}
                </Button>
                {e.quote && <p className="basis-full truncate italic text-muted-foreground">“{e.quote}”</p>}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
