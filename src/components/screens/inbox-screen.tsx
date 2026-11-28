'use client';

import { weekLabel, weekLabelShort } from '@/game/calendar';
import { useEffect, useRef, useState } from 'react';
import { AlertTriangle, CalendarDays, CheckCircle2, Handshake } from 'lucide-react';
import type { InboxCategory, InboxMessage } from '@/types/game';
import { negotiationTarget } from '@/game/negotiation';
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
  STAFF: { label: '스태프', variant: 'info' },
  AWARDS: { label: '어워드', variant: 'warning' },
  RETIREMENT: { label: '은퇴', variant: 'destructive' },
  PROGRAMS: { label: '컨텐더 / TUF', variant: 'violet' },
  SYSTEM: { label: '시스템', variant: 'secondary' },
};

/** 중요 탭: 결재가 필요한 건, 긴급, 재무·어워드·미디어·대회 주간, 스태프 보고 */
const isKey = (m: InboxMessage) =>
  Boolean(m.choices?.length && !m.resolvedChoiceId) ||
  m.priority === 'URGENT' ||
  m.category === 'FINANCE' ||
  m.category === 'AWARDS' ||
  m.category === 'MEDIA' ||
  m.category === 'FIGHT_WEEK' ||
  (m.category === 'STAFF' && m.priority !== 'LOW');

export function InboxScreen() {
  const game = useGameStore((s) => s.game)!;
  const readAll = useGameStore((s) => s.readAll);
  const choose = useGameStore((s) => s.choose);
  const stored = useGameStore((s) => s.selectedMessageId);
  const selectMessage = useGameStore((s) => s.selectMessage);
  const focusPending = useGameStore((s) => s.focusPending);
  const [filter, setFilter] = useState<'key' | 'all' | 'action'>('key');
  const openNegotiation = useGameStore((s) => s.openNegotiation);
  const openEvent = useGameStore((s) => s.openEvent);
  const selected = stored && game.inbox.some((m) => m.id === stored) ? stored : (game.inbox[0]?.id ?? null);
  const pending = game.inbox.filter((m) => m.choices?.length && !m.resolvedChoiceId);

  const list = game.inbox.filter((m) => (filter === 'all' ? true : filter === 'key' ? isKey(m) || m.id === stored : m.choices?.length && !m.resolvedChoiceId));
  const keyCount = game.inbox.filter((m) => isKey(m) && !m.isRead).length;
  const msg = game.inbox.find((m) => m.id === selected) ?? null;
  // 필수 응답 버튼으로 들어오면 선택한 메시지가 보이도록 스크롤
  const listRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    listRef.current?.querySelector(`[data-id="${selected}"]`)?.scrollIntoView({ block: 'nearest' });
  }, [selected]);

  return (
    <div className="flex h-full flex-col gap-3">
      <div className="flex items-center gap-2">
        <h1 className="text-lg font-bold">받은편지함</h1>
        <div className="ml-4 flex gap-1">
          <Button size="sm" variant={filter === 'key' ? 'secondary' : 'ghost'} onClick={() => setFilter('key')} title="결재가 필요한 건과 재무·어워드·미디어·대회 주간 등 중요 소식">
            결재·중요{keyCount ? ` (${keyCount})` : ''}
          </Button>
          <Button size="sm" variant={filter === 'all' ? 'secondary' : 'ghost'} onClick={() => setFilter('all')}>
            전체
          </Button>
          <Button size="sm" variant={filter === 'action' ? 'secondary' : 'ghost'} onClick={() => setFilter('action')}>
            결정 필요 ({pending.length})
          </Button>
        </div>
        <Button size="sm" variant="ghost" className="ml-auto" onClick={readAll}>
          모두 읽음
        </Button>
      </div>

      {pending.length > 0 && (
        <div className="flex items-center gap-3 rounded-md border border-warning/50 bg-warning/10 px-4 py-2 text-sm">
          <AlertTriangle className="size-4 text-warning" />
          <span>
            <b>응답이 필요한 메시지 {pending.length}건</b> · 모두 결정해야 다음 주로 넘어갈 수 있습니다.
          </span>
          {(!msg || !pending.some((m) => m.id === msg.id)) && (
            <Button size="sm" variant="outline" className="ml-auto" onClick={focusPending}>
              다음 미응답 메시지 →
            </Button>
          )}
        </div>
      )}

      <div className="grid min-h-0 flex-1 grid-cols-[minmax(280px,380px)_1fr] gap-3">
        <Card className="overflow-y-auto" ref={listRef}>
          {list.length === 0 && <p className="p-4 text-sm text-muted-foreground">메시지가 없습니다.</p>}
          {list.map((m) => {
            const c = CATEGORY[m.category];
            const needsAction = m.choices?.length && !m.resolvedChoiceId;
            return (
              <button
                key={m.id}
                data-id={m.id}
                onClick={() => selectMessage(m.id)}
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

              {negotiationTarget(game, msg.id) && (
                <div className="mt-6 flex flex-wrap items-center gap-3 rounded-md border border-violet-400/40 bg-violet-500/10 p-3 text-sm">
                  <Handshake className="size-5 text-violet-300" />
                  <span className="min-w-0 flex-1">파이트머니·승리 수당·PPV 수당·메인 카드 보장을 직접 조절하며 만족도를 보고 협상하세요.</span>
                  <Button size="sm" onClick={() => openNegotiation(negotiationTarget(game, msg.id)!, 'RENEWAL')}>
                    <Handshake /> 협상 테이블 열기
                  </Button>
                </div>
              )}
              {msg.resolvedChoiceId === 'negotiated' && <p className="mt-6 flex items-center gap-2 text-sm text-success"><CheckCircle2 className="size-4" /> 협상 테이블에서 타결했습니다.</p>}
              {msg.resolvedChoiceId === 'negotiation_failed' && <p className="mt-6 text-sm text-red-300">협상 테이블에서 최종 결렬됐습니다.</p>}
              {msg.category === 'FIGHT_WEEK' && msg.relatedEventId && game.upcomingEvents.some((e) => e.id === msg.relatedEventId) && (
                <Button size="sm" variant="outline" className="mt-4" onClick={() => openEvent(msg.relatedEventId!)}>
                  <CalendarDays /> 파이트 위크 스테이지에서 보기
                </Button>
              )}

              {msg.choices && msg.choices.length > 0 && (
                <div className="mt-6 space-y-2">
                  <h3 className="text-xs font-semibold uppercase text-muted-foreground">{negotiationTarget(game, msg.id) ? '빠른 결정' : '결정'}</h3>
                  {msg.choices.map((c) => {
                    const chosen = msg.resolvedChoiceId === c.id;
                    return (
                      <button
                        key={c.id}
                        disabled={!!msg.resolvedChoiceId}
                        onClick={() => {
                          choose(msg.id, c.id);
                          // 남은 미응답이 있으면 다음 메시지로 이동
                          if (pending.length > 1) setTimeout(focusPending, 0);
                        }}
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
