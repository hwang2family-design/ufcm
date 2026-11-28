'use client';

import type { Fighter, FighterOrigin, FighterTrait, FightingStyle, HiddenStatKey, Personality, SpecialistTag, StatArea, StatKey, WeightClass } from '@/types/game';
import { Badge } from '@/components/ui/badge';
import { cn } from '@/lib/utils';
import { rankLabel } from '@/game/core';
import { WEIGHT_CLASS_INFO, weightClassLabel } from '@/game/weightClass';
import { ALL_STAT_KEYS, AREA_KO, areaAverage, getStat, HIDDEN_KEYS, HIDDEN_KO, overallRating, SPECIALIST_INFO, STAT_AREAS, STAT_GROUPS, STAT_KO, STAT_NORMAL_MAX, TRAIT_KO, transcendentStats } from '@/engine/stats';
import { useGameStore } from '@/store/gameStore';

export const STYLE_KO: Record<FightingStyle, string> = { STRIKER: '타격가', WRESTLER: '레슬러', BJJ_SPECIALIST: '주짓떼로', ALL_ROUNDER: '올라운더' };
export const PERSONALITY_KO: Record<Personality, string> = { TRASH_TALKER: '트래시토커', GENTLEMAN: '신사', VILLAIN: '악동', VETERAN: '베테랑' };
export const ORIGIN_KO: Record<FighterOrigin, string> = { HOMEGROWN: '자체 육성', RIVAL_MMA: '타 단체 챔피언', CROSSOVER_BOXING: '복싱 스타', CROSSOVER_WRESTLING: '레슬링 스타' };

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

/** 매치 슬롯 체급 태그: LW / FW / WW, 슈퍼파이트면 CHAMP-CHAMP SUPERFIGHT */
export function ClassTag({ wc, superfight = false, className }: { wc?: WeightClass; superfight?: boolean; className?: string }) {
  if (superfight)
    return (
      <span className={cn('inline-flex items-center rounded bg-fuchsia-500/20 px-1.5 py-0.5 text-[10px] font-bold tracking-wide text-fuchsia-300', className)} title="챔피언 대 챔피언 슈퍼파이트">
        CHAMP-CHAMP SUPERFIGHT{wc ? ` · ${WEIGHT_CLASS_INFO[wc].short}` : ''}
      </span>
    );
  if (!wc) return null;
  return (
    <span className={cn('inline-flex items-center rounded border px-1.5 py-0.5 text-[10px] font-bold tracking-wide', CLASS_TONE[wc], className)} title={weightClassLabel(wc)}>
      {WEIGHT_CLASS_INFO[wc].short}
    </span>
  );
}

const CLASS_TONE: Record<WeightClass, string> = {
  FEATHERWEIGHT: 'border-sky-400/40 text-sky-300',
  LIGHTWEIGHT: 'border-emerald-400/40 text-emerald-300',
  WELTERWEIGHT: 'border-orange-400/40 text-orange-300',
};

/** 체급 필터 배지 (전체 / 145 / 155 / 170) */
export function ClassFilter({ value, onChange, classes, counts }: { value: WeightClass | 'ALL'; onChange: (v: WeightClass | 'ALL') => void; classes: WeightClass[]; counts?: Partial<Record<WeightClass | 'ALL', number>> }) {
  if (classes.length < 2) return null;
  const opts: (WeightClass | 'ALL')[] = ['ALL', ...classes];
  return (
    <div className="inline-flex overflow-hidden rounded-full border text-xs" role="group" aria-label="체급 필터">
      {opts.map((o) => (
        <button
          key={o}
          type="button"
          onClick={() => onChange(o)}
          title={o === 'ALL' ? '전 체급' : weightClassLabel(o)}
          className={cn('px-2.5 py-1 tabular', value === o ? 'bg-secondary font-semibold' : 'text-muted-foreground hover:bg-secondary/50')}
        >
          {o === 'ALL' ? '전체' : WEIGHT_CLASS_INFO[o].lbs}
          {counts?.[o] !== undefined && <span className="ml-1 text-muted-foreground">{counts[o]}</span>}
        </button>
      ))}
    </div>
  );
}

/** 체급 배지 (더블 챔피언이면 보유 벨트 체급 표시) */
export function WeightClassBadge({ f, short = false }: { f: Pick<Fighter, 'weightClass' | 'titles'>; short?: boolean }) {
  const belts = (f.titles ?? []).filter((t) => t !== f.weightClass);
  return (
    <span className="inline-flex items-center gap-1">
      <Badge variant="outline">{short ? WEIGHT_CLASS_INFO[f.weightClass].short : weightClassLabel(f.weightClass)}</Badge>
      {belts.map((t) => (
        <Badge key={t} variant="warning" title={`${weightClassLabel(t)} 챔피언 (더블 챔피언)`}>
          +{WEIGHT_CLASS_INFO[t].short} 벨트
        </Badge>
      ))}
    </span>
  );
}

/** 랭킹 칩: C(챔피언) · IC(잠정 챔피언) · #n · NR. id를 주면 잠정 챔피언 여부를 확인 */
export function RankChip({ rank, id, className }: { rank: number | null; id?: string; className?: string }) {
  const interim = useGameStore((s) => (id ? Object.values(s.game?.interimChampions ?? {}).includes(id) : false));
  return (
    <span
      className={cn(
        'inline-flex h-6 min-w-8 items-center justify-center rounded px-1 text-xs font-bold tabular',
        rank === 0 ? 'bg-amber-400 text-black' : interim ? 'bg-orange-400 text-black' : rank === null ? 'bg-muted text-muted-foreground' : 'bg-secondary',
        className,
      )}
      title={interim ? '잠정 챔피언 (Interim Champion)' : undefined}
    >
      {interim && rank !== 0 ? 'IC' : rankLabel(rank)}
    </span>
  );
}

/** FM 색상: 1~5 어두운 회색, 6~10 밝은 회색, 11~15 하늘색, 16~17 에메랄드, 18~20 골드 */
export function stat20Class(v: number): string {
  if (v > STAT_NORMAL_MAX) return v >= 23 ? 'text-amber-200 font-black' : 'text-violet-300 font-black';
  if (v >= 18) return 'text-amber-400 font-extrabold';
  if (v >= 16) return 'text-emerald-400 font-bold';
  if (v >= 11) return 'text-sky-400 font-semibold';
  if (v >= 6) return 'text-zinc-300';
  return 'text-zinc-500';
}

export function Stat20({ v, className }: { v: number; className?: string }) {
  const text = Number.isInteger(v) ? v : v.toFixed(1);
  if (v > STAT_NORMAL_MAX)
    return (
      <span
        title="초월 등급 (21~25): 타 종목 월드클래스 스페셜리스트의 주특기"
        className={cn('inline-flex items-center gap-0.5 rounded bg-gradient-to-r from-amber-400/25 to-violet-500/30 px-1 tabular ring-1 ring-amber-300/40', stat20Class(Math.round(v)), className)}
      >
        <span className="text-[0.8em]">★</span>
        {text}
      </span>
    );
  return <span className={cn('tabular', stat20Class(Math.round(v)), className)}>{text}</span>;
}

/** 스페셜리스트 종목 배지 (예: ★ 복싱 세계챔프) */
export function SpecialistBadge({ tag, className }: { tag?: SpecialistTag; className?: string }) {
  if (!tag || !SPECIALIST_INFO[tag]) return null;
  return (
    <span
      title={`타 종목 월드클래스 스페셜리스트: ${SPECIALIST_INFO[tag].core.map((k) => STAT_KO[k]).join('·')}이(가) 21~25 초월 등급까지 가능`}
      className={cn('inline-flex items-center gap-1 rounded-md bg-gradient-to-r from-amber-400/25 to-violet-500/30 px-1.5 py-0.5 text-[11px] font-bold text-amber-100 ring-1 ring-amber-300/40', className)}
    >
      ★ {SPECIALIST_INFO[tag].ko}
    </span>
  );
}

/** 초월(21~25) 스탯 칩: "펀치 파워 25" */
export function TranscendChips({ f, limit = 4 }: { f: Pick<Fighter, 'stats'>; limit?: number }) {
  const list = transcendentStats(f.stats).slice(0, limit);
  if (!list.length) return null;
  return (
    <div className="flex flex-wrap gap-1">
      {list.map(({ k, v }) => (
        <span key={k} className="inline-flex items-center gap-1 rounded bg-gradient-to-r from-amber-400/20 to-violet-500/25 px-1.5 py-0.5 text-[11px] ring-1 ring-amber-300/40">
          <span className="text-amber-100/80">{STAT_KO[k]}</span>
          <b className={cn('tabular', stat20Class(v))}>★{v}</b>
        </span>
      ))}
    </div>
  );
}

/** 치명적 약점 스탯 칩 (경기력 관련 스탯 중 6 이하, 낮은 순) */
export function WeaknessChips({ f, limit = 3, max = 6 }: { f: Pick<Fighter, 'stats'>; limit?: number; max?: number }) {
  const skip = new Set<StatKey>(['showmanship', 'weightCut', 'naturalFitness']);
  const list = ALL_STAT_KEYS.filter((k) => !skip.has(k))
    .map((k) => ({ k, v: getStat(f.stats, k) }))
    .filter((x) => x.v <= max)
    .sort((a, b) => a.v - b.v)
    .slice(0, limit);
  if (!list.length) return null;
  return (
    <div className="flex flex-wrap gap-1">
      {list.map(({ k, v }) => (
        <span key={k} className="inline-flex items-center gap-1 rounded bg-red-500/10 px-1.5 py-0.5 text-[11px] ring-1 ring-red-400/30" title="치명적 약점">
          <span className="text-red-200/80">{STAT_KO[k]}</span>
          <b className="tabular text-red-300">{v}</b>
        </span>
      ))}
    </div>
  );
}

/** 44개 능력치를 타격/그래플링/멘탈/피지컬 4단 그리드로 */
export function StatGrid({ f }: { f: Fighter }) {
  return (
    <div className="grid grid-cols-2 gap-x-5 gap-y-4 lg:grid-cols-4">
      {STAT_AREAS.map((area) => (
        <div key={area}>
          <div className="mb-1 flex items-baseline justify-between border-b pb-1">
            <h4 className="text-xs font-semibold uppercase text-muted-foreground">{AREA_KO[area]}</h4>
            <Stat20 v={Math.round(areaAverage(f.stats, area) * 10) / 10} className="text-xs" />
          </div>
          <table className="w-full text-xs">
            <tbody>
              {STAT_GROUPS[area].map((k) => (
                <tr key={k}>
                  <td className={cn('py-[3px]', getStat(f.stats, k) > STAT_NORMAL_MAX ? 'font-semibold text-amber-200' : 'text-muted-foreground')}>{STAT_KO[k]}</td>
                  <td className="py-[3px] text-right text-sm">
                    <Stat20 v={getStat(f.stats, k)} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ))}
    </div>
  );
}

/** 목록용 요약: 영역 평균 4개 + 종합 */
export function AreaSummary({ f, className }: { f: Fighter; className?: string }) {
  return (
    <div className={cn('grid grid-cols-5 gap-1 text-center text-[11px]', className)}>
      {STAT_AREAS.map((area: StatArea) => (
        <div key={area} className="rounded border bg-background/40 px-1 py-1">
          <div className="text-muted-foreground">{AREA_KO[area]}</div>
          <Stat20 v={Math.round(areaAverage(f.stats, area) * 10) / 10} className="text-sm" />
        </div>
      ))}
      <div className="rounded border border-primary/40 bg-primary/5 px-1 py-1">
        <div className="text-muted-foreground">종합</div>
        <Stat20 v={overallRating(f.stats)} className="text-sm" />
      </div>
    </div>
  );
}

/** 한 선수의 대표 스탯 몇 개 (목록 카드용) */
export function KeyStats({ f, keys }: { f: Fighter; keys: StatKey[] }) {
  return (
    <div className="flex flex-wrap gap-x-3 gap-y-0.5 text-xs">
      {keys.map((k) => (
        <span key={k}>
          <span className="text-muted-foreground">{STAT_KO[k]}</span> <Stat20 v={getStat(f.stats, k)} />
        </span>
      ))}
    </div>
  );
}

export function TraitBadges({ traits }: { traits: FighterTrait[] }) {
  if (!traits.length) return null;
  return (
    <div className="flex flex-wrap gap-1">
      {traits.map((t) => (
        <span key={t} title={TRAIT_KO[t].desc} className="cursor-help rounded border border-violet-400/40 bg-violet-500/10 px-1.5 py-0.5 text-[11px] text-violet-200">
          {TRAIT_KO[t].name}
        </span>
      ))}
    </div>
  );
}

/** 히든 스탯: 부상 빈도·반칙 성향은 낮을수록 좋으므로 색을 뒤집어 표시 */
const INVERTED = new Set<HiddenStatKey>(['injuryProneness', 'dirtiness']);
export function HiddenStatList({ f }: { f: Fighter }) {
  return (
    <div className="grid grid-cols-2 gap-x-4 gap-y-1 text-xs sm:grid-cols-3">
      {HIDDEN_KEYS.map((k) => (
        <div key={k} className="flex justify-between gap-2">
          <span className="text-muted-foreground">{HIDDEN_KO[k]}</span>
          <span className={cn('tabular text-sm', stat20Class(INVERTED.has(k) ? 21 - f.hiddenStats[k] : f.hiddenStats[k]))}>{f.hiddenStats[k]}</span>
        </div>
      ))}
    </div>
  );
}

/** 클릭하면 선수 상세 모달이 열리는 이름 */
export function FighterLink({ f, className, showRank = false }: { f: Fighter; className?: string; showRank?: boolean }) {
  const select = useGameStore((s) => s.selectFighter);
  return (
    <button type="button" onClick={() => select(f.id)} className={cn('inline-flex items-center gap-1.5 text-left hover:underline', className)}>
      {showRank && <RankChip rank={f.rank} id={f.id} />}
      <span className="font-medium">{f.nameKo}</span>
    </button>
  );
}

export const overall = (f: Fighter) => overallRating(f.stats);
