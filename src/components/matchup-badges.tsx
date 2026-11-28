'use client';

import { ShieldAlert } from 'lucide-react';
import type { Fighter } from '@/types/game';
import { ARCHETYPE_INFO, classifyMatchup, THREAT_KO, type MatchupProfile } from '@/game/archetypes';
import { cn } from '@/lib/utils';

/** 매치업 아키타입 배지 + 예상 흥행/명경기 포인트 + 상성 경고 */
export function MatchupBadges({ a, b, isTitleFight, profile, showStory = false, className }: { a?: Fighter; b?: Fighter; isTitleFight?: boolean; profile?: MatchupProfile; showStory?: boolean; className?: string }) {
  const p = profile ?? (a && b ? classifyMatchup(a, b, { isTitleFight }) : null);
  if (!p) return null;
  const info = p.archetype ? ARCHETYPE_INFO[p.archetype] : null;
  return (
    <span className={cn('inline-flex flex-wrap items-center gap-1.5', className)}>
      {info && (
        <span className={cn('rounded px-1.5 py-0.5 text-[11px] font-semibold', info.className)} title={`${info.desc}\n${p.storyline}`}>
          {info.label}
        </span>
      )}
      <span className="rounded bg-muted px-1.5 py-0.5 text-[11px] tabular text-muted-foreground" title="예상 흥행 포인트 / 예상 명경기 포인트 (0~100)">
        흥행 <b className="text-foreground">{p.hypePts}</b> · 명경기 <b className="text-foreground">{p.qualityPts}</b>
      </span>
      {p.threats.map((t) => (
        <span key={t.kind + t.victimId} className="inline-flex items-center gap-1 rounded bg-red-500/15 px-1.5 py-0.5 text-[11px] font-semibold text-red-300" title={t.text}>
          <ShieldAlert className="size-3" /> {THREAT_KO[t.kind]}
        </span>
      ))}
      {showStory && <span className="basis-full text-[11px] text-muted-foreground">{p.storyline}</span>}
    </span>
  );
}
