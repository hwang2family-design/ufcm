'use client';

import { useState } from 'react';
import { scoutingCost } from '@/game/staff';
import { activeClasses } from '@/game/weightClass';
import type { WeightClass } from '@/types/game';

import { Eye, PenLine } from 'lucide-react';
import { useGameStore } from '@/store/gameStore';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader } from '@/components/ui/card';
import { usd } from '@/game/core';
import { AreaSummary, ClassFilter, ClassTag, OriginBadge, PersonalityBadge, StyleBadge, TraitBadges } from '../fighter-bits';

export function ScoutingScreen() {
  const game = useGameStore((s) => s.game)!;
  const scout = useGameStore((s) => s.scout);
  const openNegotiation = useGameStore((s) => s.openNegotiation);
  const select = useGameStore((s) => s.selectFighter);
  const allFas = game.freeAgentIds.map((id) => game.fighters[id]).filter(Boolean);
  const classes = activeClasses(game);
  const multi = classes.length > 1;
  const [wc, setWc] = useState<WeightClass | 'ALL'>('ALL');
  const fas = wc === 'ALL' ? allFas : allFas.filter((f) => f.weightClass === wc);
  const counts: Partial<Record<WeightClass | 'ALL', number>> = { ALL: allFas.length };
  for (const c of classes) counts[c] = allFas.filter((f) => f.weightClass === c).length;

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-lg font-bold">FA 스카우팅 (영입 시장)</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          타 종목 스타는 인기와 주종목 능력이 최상급이지만 약점이 치명적입니다. 상성이 유리한 상대로 보호하며 키울지, 강자와 붙여 승부를 걸지는 대표님 몫입니다.
        </p>
        {multi && (
          <div className="mt-2 flex items-center gap-2 text-xs text-muted-foreground">
            체급 <ClassFilter value={wc} onChange={setWc} classes={classes} counts={counts} />
          </div>
        )}
      </div>
      {fas.length === 0 && <p className="text-sm text-muted-foreground">{allFas.length ? '이 체급의 FA 선수가 없습니다.' : '현재 FA 시장에 선수가 없습니다.'}</p>}
      <div className="grid gap-4 lg:grid-cols-2">
        {fas.map((f) => (
          <Card key={f.id}>
            <CardHeader className="flex-row items-start gap-3">
              <div className="flex-1">
                <button className="text-left" onClick={() => select(f.id)}>
                  <div className="text-lg font-bold hover:underline">
                    {f.nameKo} <span className="text-sm font-normal text-muted-foreground">“{f.nickname}”</span>
                  </div>
                </button>
                <div className="mt-1 flex flex-wrap gap-1.5">
                  {multi && <ClassTag wc={f.weightClass} />}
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
              <div className="text-right">
                <div className="text-[11px] text-muted-foreground">인기도</div>
                <div className="text-2xl font-black tabular text-primary">{f.popularity}</div>
              </div>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="space-y-2">
                <AreaSummary f={f} />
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
        ))}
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
