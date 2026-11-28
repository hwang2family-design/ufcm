'use client';

import { useMemo, useState } from 'react';
import { ArrowDownWideNarrow, ArrowUpNarrowWide, Eye, PenLine, Star } from 'lucide-react';
import { scoutingCost } from '@/game/staff';
import { activeClasses, WEIGHT_CLASS_INFO, WEIGHT_CLASSES, weightClassKo } from '@/game/weightClass';
import { ALL_STAT_KEYS, getStat, overallRating, STAT_KO } from '@/engine/stats';
import type { Fighter, StatKey, WeightClass } from '@/types/game';
import { useGameStore } from '@/store/gameStore';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader } from '@/components/ui/card';
import { NativeSelect } from '@/components/ui/input';
import { cn } from '@/lib/utils';
import { usd } from '@/game/core';
import { AreaSummary, ClassTag, OriginBadge, PersonalityBadge, SpecialistBadge, Stat20, StyleBadge, TraitBadges, TranscendChips, WeaknessChips } from '../fighter-bits';

type SortKey = 'OVR' | 'BEST' | 'punchPower' | 'boxing' | 'STRIKE_KICK' | 'takedownOffense' | 'submissionOffense' | 'POPULARITY' | 'AGE' | 'MONEY';

/** 경기력 관련 스탯 중 최고치 (쇼맨십·감량·자기 관리 제외) */
const SKIP_BEST = new Set<StatKey>(['showmanship', 'weightCut', 'naturalFitness']);
function bestStat(f: Fighter): { k: StatKey; v: number } {
  let best = { k: 'boxing' as StatKey, v: 0 };
  for (const k of ALL_STAT_KEYS) {
    if (SKIP_BEST.has(k)) continue;
    const v = getStat(f.stats, k);
    if (v > best.v) best = { k, v };
  }
  return best;
}

const SORTS: Record<SortKey, { label: string; value: (f: Fighter) => number; stat?: (f: Fighter) => { label: string; v: number } }> = {
  OVR: { label: '종합 능력치 (OVR)', value: (f) => overallRating(f.stats) },
  BEST: { label: '최고 보유 스탯', value: (f) => bestStat(f).v, stat: (f) => ({ label: STAT_KO[bestStat(f).k], v: bestStat(f).v }) },
  punchPower: { label: '펀치 파워', value: (f) => getStat(f.stats, 'punchPower'), stat: (f) => ({ label: '펀치 파워', v: getStat(f.stats, 'punchPower') }) },
  boxing: { label: '복싱', value: (f) => getStat(f.stats, 'boxing'), stat: (f) => ({ label: '복싱', v: getStat(f.stats, 'boxing') }) },
  STRIKE_KICK: {
    label: '킥/타격',
    value: (f) => Math.max(getStat(f.stats, 'kicking'), getStat(f.stats, 'kickPower'), getStat(f.stats, 'combinations')),
    stat: (f) => {
      const ks: StatKey[] = ['kicking', 'kickPower', 'combinations'];
      const k = ks.reduce((a, b) => (getStat(f.stats, b) > getStat(f.stats, a) ? b : a));
      return { label: STAT_KO[k], v: getStat(f.stats, k) };
    },
  },
  takedownOffense: { label: '테이크다운 공격', value: (f) => getStat(f.stats, 'takedownOffense'), stat: (f) => ({ label: '테이크다운', v: getStat(f.stats, 'takedownOffense') }) },
  submissionOffense: { label: '서브미션', value: (f) => getStat(f.stats, 'submissionOffense'), stat: (f) => ({ label: '서브미션', v: getStat(f.stats, 'submissionOffense') }) },
  POPULARITY: { label: '인기도', value: (f) => f.popularity },
  AGE: { label: '나이', value: (f) => f.age },
  MONEY: { label: '요구 파이트머니', value: (f) => f.contract.fightMoney },
};
const SORT_KEYS = Object.keys(SORTS) as SortKey[];
/** 나이·파이트머니는 기본 오름차순 (젊은 순·저렴한 순) */
const ASC_DEFAULT = new Set<SortKey>(['AGE', 'MONEY']);

export function ScoutingScreen() {
  const game = useGameStore((s) => s.game)!;
  const scout = useGameStore((s) => s.scout);
  const openNegotiation = useGameStore((s) => s.openNegotiation);
  const select = useGameStore((s) => s.selectFighter);
  const [tab, setTab] = useState<WeightClass | 'ALL'>('ALL');
  const [specOnly, setSpecOnly] = useState(false);
  const [sort, setSort] = useState<SortKey>('OVR');
  const [asc, setAsc] = useState(false);

  const allFas = useMemo(() => game.freeAgentIds.map((id) => game.fighters[id]).filter(Boolean), [game]);
  const active = activeClasses(game);
  const classes = WEIGHT_CLASSES.filter((wc) => active.includes(wc) || allFas.some((f) => f.weightClass === wc));
  const multi = classes.length > 1;
  const inTab = (f: Fighter) => tab === 'ALL' || f.weightClass === tab;
  const specCount = allFas.filter((f) => f.specialistTag && inTab(f)).length;
  const fas = allFas
    .filter((f) => inTab(f) && (!specOnly || f.specialistTag))
    .sort((a, b) => (SORTS[sort].value(a) - SORTS[sort].value(b)) * (asc ? 1 : -1) || overallRating(b.stats) - overallRating(a.stats));
  const pickSort = (k: SortKey) => {
    setSort(k);
    setAsc(ASC_DEFAULT.has(k));
  };

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-lg font-bold">FA 스카우팅 (영입 시장)</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          타 종목 스타는 인기와 주종목 능력이 최상급이지만 약점이 치명적입니다. 월드클래스 스페셜리스트는 주특기가 ★21~25 초월 등급이라 같은 숫자 차이보다 훨씬 크게 체감됩니다.
        </p>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <div className="inline-flex overflow-hidden rounded-lg border text-sm" role="tablist" aria-label="체급">
          {(['ALL', ...(multi ? classes : [])] as const).map((t) => {
            const n = t === 'ALL' ? allFas.length : allFas.filter((f) => f.weightClass === t).length;
            return (
              <button key={t} type="button" role="tab" aria-selected={tab === t} onClick={() => setTab(t)} className={cn('px-3 py-1.5', tab === t ? 'bg-primary font-semibold text-primary-foreground' : 'text-muted-foreground hover:bg-secondary')}>
                {t === 'ALL' ? '전체 FA' : `${weightClassKo(t)} (${WEIGHT_CLASS_INFO[t].lbs} lb)`}
                <span className={cn('ml-1.5 rounded-full px-1.5 text-[11px] tabular', tab === t ? 'bg-black/20' : 'bg-secondary')}>{n}</span>
              </button>
            );
          })}
        </div>
        <button
          type="button"
          aria-pressed={specOnly}
          onClick={() => setSpecOnly((x) => !x)}
          className={cn('inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-sm', specOnly ? 'border-amber-300/60 bg-gradient-to-r from-amber-400/20 to-violet-500/25 text-amber-100' : 'text-muted-foreground hover:bg-secondary')}
        >
          <Star className="size-3.5" /> 스페셜리스트만 보기 <span className="tabular text-xs">{specCount}</span>
        </button>
        <div className="ml-auto flex items-center gap-1.5 text-xs text-muted-foreground">
          정렬
          <NativeSelect value={sort} onChange={(e) => pickSort(e.target.value as SortKey)} className="h-8 w-40 text-xs">
            {SORT_KEYS.map((k) => (
              <option key={k} value={k}>
                {SORTS[k].label}
              </option>
            ))}
          </NativeSelect>
          <Button size="sm" variant="outline" onClick={() => setAsc((x) => !x)} title={asc ? '오름차순' : '내림차순'}>
            {asc ? <ArrowUpNarrowWide /> : <ArrowDownWideNarrow />} {asc ? '오름차순' : '내림차순'}
          </Button>
        </div>
      </div>

      {fas.length === 0 && (
        <p className="text-sm text-muted-foreground">{allFas.length ? (specOnly ? '조건에 맞는 스페셜리스트 FA가 없습니다.' : '이 체급의 FA 선수가 없습니다.') : '현재 FA 시장에 선수가 없습니다.'}</p>
      )}
      <div className="grid gap-4 lg:grid-cols-2">
        {fas.map((f) => {
          const sortStat = SORTS[sort].stat?.(f);
          return (
            <Card key={f.id} className={cn(f.specialistTag && 'border-amber-300/40 bg-gradient-to-br from-amber-400/[0.04] to-violet-500/[0.06]')}>
              <CardHeader className="flex-row items-start gap-3">
                <div className="flex-1">
                  <button className="text-left" onClick={() => select(f.id)}>
                    <div className="text-lg font-bold hover:underline">
                      {f.nameKo} <span className="text-sm font-normal text-muted-foreground">“{f.nickname}”</span>
                    </div>
                  </button>
                  <div className="mt-1 flex flex-wrap items-center gap-1.5">
                    {multi && <ClassTag wc={f.weightClass} />}
                    <SpecialistBadge tag={f.specialistTag} />
                    <OriginBadge origin={f.origin} />
                    <StyleBadge style={f.style} />
                    <PersonalityBadge p={f.personality} />
                    <span className="text-xs text-muted-foreground">
                      {f.nationality} · {f.age}세
                    </span>
                  </div>
                  {f.externalCareer && (
                    <p className="mt-2 text-xs">
                      <span className="font-semibold">{f.externalCareer.title}</span>
                      <span className="text-muted-foreground">
                        {' '}
                        · {f.externalCareer.organization} {f.externalCareer.wins}-{f.externalCareer.losses}
                        {f.externalCareer.note ? ` (${f.externalCareer.note})` : ''}
                      </span>
                    </p>
                  )}
                </div>
                <div className="space-y-1 text-right">
                  <div className="text-[11px] text-muted-foreground">인기도</div>
                  <div className="text-2xl font-black tabular text-primary">{f.popularity}</div>
                  {sortStat && (
                    <div className="text-[11px] text-muted-foreground">
                      {sortStat.label} <Stat20 v={sortStat.v} className="text-sm" />
                    </div>
                  )}
                </div>
              </CardHeader>
              <CardContent className="space-y-4">
                <div className="space-y-2">
                  <AreaSummary f={f} />
                  {(f.specialistTag || f.origin !== 'HOMEGROWN') && (
                    <div className="grid gap-2 sm:grid-cols-2">
                      <div className="space-y-1">
                        <div className="text-[11px] text-muted-foreground">초월 보유 스탯 (21~25)</div>
                        <TranscendChips f={f} /> {!f.specialistTag && <span className="text-[11px] text-muted-foreground">없음</span>}
                      </div>
                      <div className="space-y-1">
                        <div className="text-[11px] text-muted-foreground">치명적 약점</div>
                        <WeaknessChips f={f} />
                      </div>
                    </div>
                  )}
                  <TraitBadges traits={f.traits} />
                  {!f.scouting.isScouted && <p className="text-[11px] text-muted-foreground">히든 능력치(기복·적응력·부상 빈도 등)는 스카우팅 후 공개됩니다. 이름을 누르면 44개 능력치를 볼 수 있습니다.</p>}
                </div>
                <div className="grid grid-cols-4 gap-2 text-xs">
                  <Term label="서명 보너스" value={usd(f.contract.signingBonus)} />
                  <Term label="파이트머니" value={usd(f.contract.fightMoney)} />
                  <Term label="승리 수당" value={usd(f.contract.winBonus)} />
                  <Term label="PPV 러닝" value={`${f.contract.ppvSharePercent}% · ${f.contract.fightsRemaining}경기`} />
                </div>
                <div className="flex gap-2">
                  <Button variant="outline" size="sm" disabled={f.scouting.isScouted} onClick={() => scout(f.id)}>
                    <Eye /> {f.scouting.isScouted ? '스카우팅 완료' : `스카우팅 (${usd(scoutingCost(game, f.scouting.scoutingCost))})`}
                  </Button>
                  <Button size="sm" disabled={game.promotion.funds < f.contract.signingBonus} onClick={() => openNegotiation(f.id, 'FREE_AGENT')}>
                    <PenLine /> 협상 테이블 (서명 {usd(f.contract.signingBonus)})
                  </Button>
                </div>
              </CardContent>
            </Card>
          );
        })}
      </div>
    </div>
  );
}

function Term({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded border bg-background/40 px-2 py-1.5">
      <div className="text-muted-foreground">{label}</div>
      <div className="font-semibold tabular">{value}</div>
    </div>
  );
}
