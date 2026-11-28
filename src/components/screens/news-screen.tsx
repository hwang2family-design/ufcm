'use client';

import { useState } from 'react';
import { Heart, MessageSquare, Newspaper } from 'lucide-react';
import type { NewsCategory } from '@/types/game';
import { useGameStore } from '@/store/gameStore';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { cn } from '@/lib/utils';
import { NEWS_CATEGORY_KO } from '@/game/news';
import { weekLabel, weekLabelShort } from '@/game/calendar';
import { FighterLink } from '../fighter-bits';

const VARIANT: Record<NewsCategory, 'default' | 'secondary' | 'outline' | 'success' | 'warning' | 'destructive' | 'info' | 'violet'> = {
  EVENT_RESULT: 'info',
  TITLE: 'warning',
  CALLOUT: 'violet',
  SIGNING: 'success',
  INJURY: 'destructive',
  WEIGHT_MISS: 'destructive',
  AWARDS: 'warning',
  BUSINESS: 'secondary',
  RETIREMENT: 'default',
  PROGRAM: 'violet',
  BONUS: 'success',
};

export function NewsScreen() {
  const game = useGameStore((s) => s.game)!;
  const readNews = useGameStore((s) => s.readNews);
  const [cat, setCat] = useState<NewsCategory | 'ALL'>('ALL');
  const [selected, setSelected] = useState<string | null>(null);
  const news = game.news ?? [];
  const list = news.filter((n) => cat === 'ALL' || n.category === cat);
  const article = news.find((n) => n.id === selected) ?? list[0] ?? null;
  const cats = (Object.keys(NEWS_CATEGORY_KO) as NewsCategory[]).filter((c) => news.some((n) => n.category === c));
  const unread = news.filter((n) => !n.isRead).length;

  const open = (id: string) => {
    setSelected(id);
    readNews(id);
  };

  return (
    <div className="flex h-full flex-col gap-3">
      <div className="flex flex-wrap items-center gap-2">
        <h1 className="flex items-center gap-2 text-lg font-bold">
          <Newspaper className="size-5" /> MMA 뉴스
        </h1>
        <div className="ml-4 flex flex-wrap gap-1">
          <Button size="sm" variant={cat === 'ALL' ? 'secondary' : 'ghost'} onClick={() => setCat('ALL')}>
            전체 <span className="text-muted-foreground tabular">{news.length}</span>
          </Button>
          {cats.map((c) => (
            <Button key={c} size="sm" variant={cat === c ? 'secondary' : 'ghost'} onClick={() => setCat(c)}>
              {NEWS_CATEGORY_KO[c]} <span className="text-muted-foreground tabular">{news.filter((n) => n.category === c).length}</span>
            </Button>
          ))}
        </div>
        <Button size="sm" variant="ghost" className="ml-auto" disabled={!unread} onClick={() => readNews('ALL')}>
          모두 읽음 {unread > 0 && `(${unread})`}
        </Button>
      </div>

      {news.length === 0 ? (
        <Card className="p-8 text-center text-sm text-muted-foreground">
          아직 기사가 없습니다. 대회를 치르거나 FA 스타를 영입하면 MMA 매체들이 기사를 씁니다.
        </Card>
      ) : (
        <div className="grid min-h-0 flex-1 grid-cols-[minmax(300px,420px)_1fr] gap-3">
          <Card className="overflow-y-auto">
            {list.map((n) => (
              <button
                key={n.id}
                onClick={() => open(n.id)}
                className={cn('flex w-full flex-col gap-1 border-b px-3 py-2.5 text-left transition-colors hover:bg-accent/60', article?.id === n.id && 'bg-accent')}
              >
                <div className="flex items-center gap-2">
                  {!n.isRead && <span className="size-2 rounded-full bg-sky-400" />}
                  <Badge variant={VARIANT[n.category]}>{NEWS_CATEGORY_KO[n.category]}</Badge>
                  <span className="text-[11px] text-muted-foreground">{n.outlet}</span>
                  <span className="ml-auto text-[11px] text-muted-foreground">{weekLabelShort(game, n.week)}</span>
                </div>
                <div className={cn('line-clamp-2 text-sm', !n.isRead ? 'font-semibold' : 'text-muted-foreground')}>{n.headline}</div>
              </button>
            ))}
          </Card>

          <Card className="overflow-y-auto p-6">
            {article && (
              <article className="max-w-2xl">
                <div className="flex items-center gap-2">
                  <Badge variant={VARIANT[article.category]}>{NEWS_CATEGORY_KO[article.category]}</Badge>
                  <span className="text-xs font-semibold">{article.outlet}</span>
                  <span className="text-xs text-muted-foreground">· {weekLabel(game, article.week)}</span>
                </div>
                <h2 className="mt-3 text-2xl font-black leading-snug">{article.headline}</h2>
                <p className="mt-4 whitespace-pre-line text-sm leading-relaxed">{article.body}</p>
                {article.relatedFighterIds.length > 0 && (
                  <div className="mt-4 flex flex-wrap gap-3 text-sm">
                    <span className="text-muted-foreground">관련 선수:</span>
                    {article.relatedFighterIds.map((id) => game.fighters[id] && <FighterLink key={id} f={game.fighters[id]} showRank />)}
                  </div>
                )}
                <div className="mt-6 border-t pt-4">
                  <h3 className="flex items-center gap-1.5 text-xs font-semibold text-muted-foreground">
                    <MessageSquare className="size-3.5" /> 베스트 댓글
                  </h3>
                  <ul className="mt-2 space-y-2">
                    {article.comments.map((c, i) => (
                      <li key={i} className="rounded-md border bg-background/40 px-3 py-2 text-sm">
                        <div className="flex items-center gap-2 text-xs">
                          <span className="font-semibold">{c.author}</span>
                          {i === 0 && <Badge variant="warning">BEST</Badge>}
                          <span className="ml-auto flex items-center gap-1 text-muted-foreground tabular">
                            <Heart className="size-3" /> {c.likes.toLocaleString('en-US')}
                          </span>
                        </div>
                        <p className="mt-1">{c.text}</p>
                      </li>
                    ))}
                  </ul>
                </div>
              </article>
            )}
          </Card>
        </div>
      )}
    </div>
  );
}
