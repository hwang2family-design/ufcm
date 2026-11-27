'use client';

import type { Fighter, FighterOrigin, FightingStyle, Personality, StatKey } from '@/types/game';
import { Badge } from '@/components/ui/badge';
import { cn } from '@/lib/utils';
import { rankLabel } from '@/game/core';
import { useGameStore } from '@/store/gameStore';

export const STYLE_KO: Record<FightingStyle, string> = { STRIKER: '타격가', WRESTLER: '레슬러', BJJ_SPECIALIST: '주짓떼로', ALL_ROUNDER: '올라운더' };
export const PERSONALITY_KO: Record<Personality, string> = { TRASH_TALKER: '트래시토커', GENTLEMAN: '신사', VILLAIN: '악동', VETERAN: '베테랑' };
export const ORIGIN_KO: Record<FighterOrigin, string> = { HOMEGROWN: '자체 육성', RIVAL_MMA: '타 단체 챔피언', CROSSOVER_BOXING: '복싱 스타', CROSSOVER_WRESTLING: '레슬링 스타' };
export const STAT_KO: Record<StatKey, string> = { striking: '타격', wrestling: '레슬링', grappling: '주짓수', cardio: '체력', chin: '맷집', fightIQ: '경기 운영' };
export const STAT_KEYS: StatKey[] = ['striking', 'wrestling', 'grappling', 'cardio', 'chin', 'fightIQ'];

export function StyleBadge({ style }: { style: FightingStyle }) {
  const v = style === 'STRIKER' ? 'destructive' : style === 'WRESTLER' ? 'info' : style === 'BJJ_SPECIALIST' ? 'violet' : 'secondary';
  return <Badge variant={v}>{STYLE_KO[style]}</Badge>;
}

export function PersonalityBadge({ p }: { p: Personality }) {
  return <Badge variant={p === 'TRASH_TALKER' || p === 'VILLAIN' ? 'warning' : 'outline'}>{PERSONALITY_KO[p]}</Badge>;
}

export function OriginBadge({ origin }: { origin: FighterOrigin }) {
  if (origin === 'HOMEGROWN') return null;
  return <Badge variant={origin === 'RIVAL_MMA' ? 'success' : 'default'}>{ORIGIN_KO[origin]}</Badge>;
}

export function RankChip({ rank, className }: { rank: number | null; className?: string }) {
  return (
    <span
      className={cn(
        'inline-flex h-6 min-w-8 items-center justify-center rounded px-1 text-xs font-bold tabular',
        rank === 0 ? 'bg-amber-400 text-black' : rank === null ? 'bg-muted text-muted-foreground' : 'bg-secondary',
        className,
      )}
    >
      {rankLabel(rank)}
    </span>
  );
}

export const statColor = (v: number) => (v >= 85 ? 'bg-emerald-400' : v >= 70 ? 'bg-lime-400' : v >= 50 ? 'bg-amber-400' : v >= 30 ? 'bg-orange-500' : 'bg-red-500');

/** 스탯 막대. 스카우팅 전 가려진 스탯은 추정 범위로 표시 */
export function StatBar({ f, k, compact = false }: { f: Fighter; k: StatKey; compact?: boolean }) {
  const hidden = !f.scouting.isScouted && f.scouting.hiddenStats.includes(k);
  const range = f.scouting.estimatedRanges?.[k];
  const v = f.stats[k];
  return (
    <div className={cn('flex items-center gap-2', compact ? 'text-xs' : 'text-sm')}>
      <span className="w-16 shrink-0 text-muted-foreground">{STAT_KO[k]}</span>
      <div className="relative h-2 flex-1 overflow-hidden rounded bg-muted">
        {hidden ? (
          range && <div className="absolute h-full bg-[repeating-linear-gradient(45deg,#555_0_4px,#333_4px_8px)]" style={{ left: `${range[0]}%`, width: `${range[1] - range[0]}%` }} />
        ) : (
          <div className={cn('h-full', statColor(v))} style={{ width: `${v}%` }} />
        )}
      </div>
      <span className="w-14 shrink-0 text-right font-semibold tabular">{hidden ? (range ? `${range[0]}~${range[1]}` : '??') : v}</span>
    </div>
  );
}

/** 클릭하면 선수 상세 모달이 열리는 이름 */
export function FighterLink({ f, className, showRank = false }: { f: Fighter; className?: string; showRank?: boolean }) {
  const select = useGameStore((s) => s.selectFighter);
  return (
    <button type="button" onClick={() => select(f.id)} className={cn('inline-flex items-center gap-1.5 text-left hover:underline', className)}>
      {showRank && <RankChip rank={f.rank} />}
      <span className="font-medium">{f.nameKo}</span>
    </button>
  );
}

export const overall = (f: Fighter) => Math.round(STAT_KEYS.reduce((s, k) => s + f.stats[k], 0) / STAT_KEYS.length);
