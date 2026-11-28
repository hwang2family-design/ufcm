'use client';

import { weekLabel, weekLabelShort } from '@/game/calendar';
import { useState } from 'react';
import { AlertTriangle, CheckCircle2 } from 'lucide-react';
import type { InboxCategory } from '@/types/game';
import { useGameStore } from '@/store/gameStore';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { cn } from '@/lib/utils';
import { FighterLink } from '../fighter-bits';

const CATEGORY: Record<InboxCategory, { label: string; variant: 'default' | 'secondary' | 'outline' | 'success' | 'warning' | 'destructive' | 'info' | 'violet' }> = {
  INJURY: { label: '부상', variant: 'destructive' },
  CALLOUT: { label: '콜아웃', variant: 'warning' },
  AGENT_DEMAND: { label: '에이전트', variant: 'violet' },
  FA_NEWS: { label: 'FA 시장', variant: 'success' },
  ROSTER_UNREST: { label: '불만', variant: 'warning' },
  FIGHT_WEEK: { label: '대회 주간', variant: 'destructive' },
  FINANCE: { label: '재무', variant: 'info' },
  MEDIA: { label: '미디어', variant: 'default' },
  TRAINING: { label: '훈련 캠프', variant: 'success' },
  CONTENDER_SERIES: { label: '컨텐더 시리즈', variant: 'violet' },
  SYSTEM: { label: '시스템', variant: 'secondary' },
};

export function InboxScreen() {
  const game = useGameStore((s) => s.game)!;
  const readMessage = useGameStore((s) => s.readMessage);
  const readAll = useGameStore((s) => s.readAll);
  const choose = useGameStore((s) => s.choose);
  const [selected, setSelected] = useState<string | null>(game.inbox[0]?.id ?? null);
  const [filter, setFilter] = useState<'all' | 'action'>('all');

  const list = game.inbox.filter((m) => filter === 'all' || (m.choices?.length && !m.resolvedChoiceId));
  const msg = game.inbox.find((m) => m.id === selected) ?? null;

  return (
    <div className="flex h-full flex-col gap-3">
      <div className="flex items-center gap-2">
        <h1 className="text-lg font-bold">받은편지함</h1>
        <div className="ml-4 flex gap-1">
          <Button size="sm" variant={filter === 'all' ? 'secondary' : 'ghost'} onClick={() => setFilter('all')}>
            전체
          </Button>
          <Button size="sm" variant={filter === 'action' ? 'secondary' : 'ghost'} onClick={() => setFilter('action')}>
            결정 필요 ({game.inbox.filter((m) => m.choices?.length && !m.resolvedChoiceId).length})
          </Button>
        </div>
        <Button size="sm" variant="ghost" className="ml-auto" onClick={readAll}>
          모두 읽음
        </Button>
      </div>

      <div className="grid min-h-0 flex-1 grid-cols-[minmax(280px,380px)_1fr] gap-3">
        <Card className="overflow-y-auto">
          {list.length === 0 && <p className="p-4 text-sm text-muted-foreground">메시지가 없습니다.</p>}
          {list.map((m) => {
            const c = CATEGORY[m.category];
            const needsAction = m.choices?.length && !m.resolvedChoiceId;
            return (
              <button
                key={m.id}
                onClick={() => {
                  setSelected(m.id);
                  readMessage(m.id);
                }}
                className={cn('flex w-full flex-col gap-1 border-b px-3 py-2.5 text-left transition-colors hover:bg-accent/60', selected === m.id && 'bg-accent')}
              >
                <div className="flex items-center gap-2">
                  {!m.isRead && <span className="size-2 rounded-full bg-primary" />}
                  <Badge variant={c.variant}>{c.label}</Badge>
                  {m.priority === 'URGENT' && <AlertTriangle className="size-3.5 text-warning" />}
                  <span className="ml-auto text-[11px] text-muted-foreground">{weekLabelShort(game, m.week)}</span>
                </div>
                <div className={cn('line-clamp-2 text-sm', !m.isRead ? 'font-semibold' : 'text-muted-foreground')}>{m.title}</div>
                {needsAction ? <span className="text-[11px] font-semibold text-warning">결정 필요{m.expiresWeek ? ` · ${weekLabelShort(game, m.expiresWeek)}까지` : ''}</span> : null}
              </button>
            );
          })}
        </Card>

        <Card className="overflow-y-auto p-6">
          {!msg ? (
            <p className="text-sm text-muted-foreground">메시지를 선택하세요.</p>
          ) : (
            <article className="max-w-2xl">
              <div className="flex items-center gap-2">
                <Badge variant={CATEGORY[msg.category].variant}>{CATEGORY[msg.category].label}</Badge>
                <span className="text-xs text-muted-foreground">
                  {msg.sender} · {weekLabel(game, msg.week)}
                </span>
              </div>
              <h2 className="mt-2 text-xl font-bold">{msg.title}</h2>
              <p className="mt-4 whitespace-pre-line text-sm leading-relaxed">{msg.body}</p>

              {msg.relatedFighterIds.length > 0 && (
                <div className="mt-4 flex flex-wrap gap-3 text-sm">
                  <span className="text-muted-foreground">관련 선수:</span>
                  {msg.relatedFighterIds.map((id) => game.fighters[id] && <FighterLink key={id} f={game.fighters[id]} showRank />)}
                </div>
              )}

              {msg.choices && msg.choices.length > 0 && (
                <div className="mt-6 space-y-2">
                  <h3 className="text-xs font-semibold uppercase text-muted-foreground">결정</h3>
                  {msg.choices.map((c) => {
                    const chosen = msg.resolvedChoiceId === c.id;
                    return (
                      <button
                        key={c.id}
                        disabled={!!msg.resolvedChoiceId}
                        onClick={() => choose(msg.id, c.id)}
                        className={cn(
                          'flex w-full items-start gap-3 rounded-md border p-3 text-left transition-colors',
                          msg.resolvedChoiceId ? (chosen ? 'border-success bg-success/10' : 'opacity-40') : 'hover:border-primary hover:bg-primary/5',
                        )}
                      >
                        {chosen && <CheckCircle2 className="mt-0.5 size-4 text-success" />}
                        <div>
                          <div className="text-sm font-semibold">{c.label}</div>
                          {c.description && <div className="mt-0.5 text-xs text-muted-foreground">{c.description}</div>}
                        </div>
                      </button>
                    );
                  })}
                </div>
              )}
            </article>
          )}
        </Card>
      </div>
    </div>
  );
}
