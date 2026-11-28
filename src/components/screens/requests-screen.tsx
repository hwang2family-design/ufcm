'use client';

import { useMemo, useState } from 'react';
import { Check, HandMetal, X } from 'lucide-react';
import type { BoutRequest, GameState } from '@/types/game';
import { useGameStore } from '@/store/gameStore';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { cn } from '@/lib/utils';
import { rankLabel } from '@/game/core';
import { findEvent } from '@/game/eventPlanner';
import { previewBoutRequest, REQUEST_CONFIG, REQUEST_TYPE_KO } from '@/game/boutRequests';
import { MatchupBadges } from '../matchup-badges';
import { weekLabel, weekLabelShort } from '@/game/calendar';
import { weeksIdle } from '@/engine/readiness';
import { ClassFilter, ClassTag, FighterLink } from '../fighter-bits';
import { activeClasses } from '@/game/weightClass';
import type { WeightClass } from '@/types/game';
import { TierBadge } from './event-screen';

const TYPE_VARIANT: Record<BoutRequest['requestType'], 'warning' | 'info' | 'secondary' | 'violet'> = { CALLOUT: 'warning', RANK_UP: 'info', STAY_ACTIVE: 'secondary', SUPERFIGHT: 'violet' };

export function RequestsScreen() {
  const game = useGameStore((s) => s.game)!;
  const openEvent = useGameStore((s) => s.openEvent);
  const [tab, setTab] = useState<'PENDING' | 'DONE'>('PENDING');
  const [wc, setWc] = useState<WeightClass | 'ALL'>('ALL');
  const classes = activeClasses(game);
  const inClass = (r: BoutRequest) => {
    if (wc === 'ALL') return true;
    const ids = [r.fighterId, r.targetOpponentId].filter(Boolean) as string[];
    return ids.some((id) => game.fighters[id]?.weightClass === wc);
  };
  const all = (game.boutRequests ?? []).filter(inClass);
  const pending = all.filter((r) => r.status === 'PENDING');
  const done = all.filter((r) => r.status !== 'PENDING');
  const planning = game.upcomingEvents.filter((e) => e.status === 'PLANNING');
  const list = tab === 'PENDING' ? pending : done;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <h1 className="text-lg font-bold">경기 요청함</h1>
        <Button size="sm" variant={tab === 'PENDING' ? 'secondary' : 'ghost'} onClick={() => setTab('PENDING')}>
          미처리 ({pending.length})
        </Button>
        <Button size="sm" variant={tab === 'DONE' ? 'secondary' : 'ghost'} onClick={() => setTab('DONE')}>
          처리 기록 ({done.length})
        </Button>
        <ClassFilter value={wc} onChange={setWc} classes={classes} />
        <span className="ml-auto text-xs text-muted-foreground">
          수락: 빈 슬롯에 바로 대진 + 사기 +{REQUEST_CONFIG.acceptMorale}, Hype +{REQUEST_CONFIG.acceptHype} · 거절: 사기 {REQUEST_CONFIG.declineMorale}
        </span>
      </div>

      {!planning.length && tab === 'PENDING' && (
        <Card>
          <CardContent className="flex items-center gap-3 pt-4 text-sm text-muted-foreground">
            <HandMetal className="size-4" />
            편성 중인 대회가 없어 새 요청이 들어오지 않습니다. 대회 계획표에 대회를 등록하면 매주 2~4건씩 출전 요청이 옵니다.
            <Button size="sm" className="ml-auto" onClick={() => openEvent(null)}>
              대회 계획표 열기
            </Button>
          </CardContent>
        </Card>
      )}

      {list.length === 0 && planning.length > 0 && <p className="text-sm text-muted-foreground">{tab === 'PENDING' ? '아직 들어온 요청이 없습니다. 다음 주에 새 요청이 들어옵니다.' : '처리한 요청이 없습니다.'}</p>}

      <div className="grid gap-3 xl:grid-cols-2">
        {list.map((r) => (
          <RequestCard key={r.id} game={game} req={r} />
        ))}
      </div>
    </div>
  );
}

function RequestCard({ game, req }: { game: GameState; req: BoutRequest }) {
  const accept = useGameStore((s) => s.acceptRequest);
  const decline = useGameStore((s) => s.declineRequest);
  const openEvent = useGameStore((s) => s.openEvent);
  const f = game.fighters[req.fighterId];
  const event = findEvent(game, req.targetEventId);
  const target = req.targetOpponentId ? game.fighters[req.targetOpponentId] : null;
  const preview = useMemo(() => (req.status === 'PENDING' ? previewBoutRequest(game, req) : null), [game, req]);
  if (!f) return null;
  const idle = weeksIdle(f, game.currentWeek);
  const streak = f.record.streak;
  const delta = preview ? preview.hypeAfter - preview.hypeBefore : 0;

  return (
    <Card className={cn(req.status !== 'PENDING' && 'opacity-70')}>
      <CardHeader className="pb-2">
        <CardTitle className="flex flex-wrap items-center gap-2 text-base">
          <FighterLink f={f} showRank />
          <Badge variant={TYPE_VARIANT[req.requestType]}>{REQUEST_TYPE_KO[req.requestType]}</Badge>
          <Badge variant="outline">{req.preferredSlot === 'TITLE_SLOT' ? '메인 이벤트 희망' : req.preferredSlot === 'MAIN_CARD' ? '메인 카드 희망' : '프릴림 희망'}</Badge>
          {activeClasses(game).length > 1 && <ClassTag wc={target && req.requestType === 'SUPERFIGHT' ? undefined : f.weightClass} superfight={req.requestType === 'SUPERFIGHT'} />}
          {req.status !== 'PENDING' && <Badge variant={req.status === 'ACCEPTED' ? 'success' : 'destructive'}>{req.status === 'ACCEPTED' ? '수락' : '거절'}</Badge>}
          <span className="ml-auto text-xs font-normal text-muted-foreground">{weekLabelShort(game, req.week)} 접수</span>
        </CardTitle>
        <CardDescription className="flex flex-wrap gap-x-3 text-xs">
          <span>{rankLabel(f.rank)}</span>
          <span>
            {f.record.wins}-{f.record.losses}-{f.record.draws}
          </span>
          <span className={streak >= 3 ? 'text-success' : streak <= -2 ? 'text-red-300' : ''}>{streak > 0 ? `${streak}연승` : streak < 0 ? `${-streak}연패` : '연속 기록 없음'}</span>
          <span className={idle >= 18 ? 'text-warning' : ''}>미출전 {idle}주</span>
          <span>사기 {Math.round(f.morale)}</span>
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-3 text-sm">
        <p className="rounded-md border-l-2 border-primary/60 bg-background/40 px-3 py-2 italic">“{req.message}”</p>
        <div className="grid grid-cols-2 gap-2 text-xs">
          <div className="rounded border bg-background/40 px-2 py-1.5">
            <div className="text-muted-foreground">희망 대회</div>
            {event ? (
              <button className="flex items-center gap-1.5 font-semibold hover:underline" onClick={() => openEvent(event.id)}>
                <TierBadge tier={event.tier} /> {event.name}
              </button>
            ) : (
              <span className="text-muted-foreground">대회 없음</span>
            )}
            {event && <div className="text-muted-foreground">{weekLabel(game, event.week)}</div>}
          </div>
          <div className="rounded border bg-background/40 px-2 py-1.5">
            <div className="text-muted-foreground">{target ? '지목 상대' : '상대'}</div>
            {preview?.opponent ? (
              <span className="font-semibold">
                <FighterLink f={preview.opponent} showRank />
                {!target && <span className="ml-1 font-normal text-muted-foreground">(엔진 추천)</span>}
              </span>
            ) : target ? (
              <FighterLink f={target} showRank />
            ) : (
              <span className="text-muted-foreground">-</span>
            )}
          </div>
        </div>
        {preview && !preview.error && (
          <div className="flex flex-wrap items-center gap-3 text-xs">
            <span>
              예상 Hype{' '}
              <span className="font-semibold tabular">
                {preview.hypeBefore} → {preview.hypeAfter}
              </span>{' '}
              <span className={cn('tabular', delta >= 0 ? 'text-success' : 'text-red-300')}>
                ({delta >= 0 ? '+' : ''}
                {delta})
              </span>
            </span>
            <span className="text-muted-foreground">경기 Hype {preview.boutHype}</span>
          </div>
        )}
        {preview?.opponent && !preview.error && <MatchupBadges a={f} b={preview.opponent} showStory />}
        {preview?.warning && <p className="text-xs text-warning">⚠ {preview.warning}</p>}
        {preview?.error && <p className="text-xs text-red-300">수락 불가: {preview.error}</p>}
        {req.status === 'PENDING' && (
          <div className="flex gap-2">
            <Button size="sm" disabled={Boolean(preview?.error)} onClick={() => accept(req.id)}>
              <Check /> 수락 및 대진 배치
            </Button>
            <Button size="sm" variant="ghost" onClick={() => decline(req.id)}>
              <X /> 거절
            </Button>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
