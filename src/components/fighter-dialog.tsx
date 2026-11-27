'use client';

import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { Badge } from '@/components/ui/badge';
import { useGameStore } from '@/store/gameStore';
import { recordText, usd } from '@/game/core';
import { resultLabel } from '@/game/narrativeTemplates';
import { OriginBadge, PersonalityBadge, RankChip, STAT_KEYS, StatBar, StyleBadge } from './fighter-bits';

export function FighterDialog() {
  const id = useGameStore((s) => s.selectedFighterId);
  const select = useGameStore((s) => s.selectFighter);
  const game = useGameStore((s) => s.game);
  const f = id && game ? game.fighters[id] : null;

  return (
    <Dialog open={!!f} onOpenChange={(o) => !o && select(null)}>
      {f && game && (
        <DialogContent>
          <div className="flex items-start gap-3">
            <RankChip rank={f.rank} className="h-8 min-w-10 text-sm" />
            <div className="flex-1">
              <DialogTitle className="text-xl font-bold">
                {f.nameKo} <span className="text-base font-normal text-muted-foreground">“{f.nickname}”</span>
              </DialogTitle>
              <DialogDescription className="mt-1 flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
                <span>{f.name}</span>·<span>{f.nationality}</span>·<span>{f.age}세</span>·<span>{f.physical.heightCm}cm / 리치 {f.physical.reachCm}cm</span>
              </DialogDescription>
              <div className="mt-2 flex flex-wrap gap-1.5">
                <StyleBadge style={f.style} />
                <PersonalityBadge p={f.personality} />
                <OriginBadge origin={f.origin} />
                {f.status === 'INJURED' && <Badge variant="destructive">부상 ({f.injury?.description})</Badge>}
                {f.status === 'FREE_AGENT' && <Badge variant="outline">FA</Badge>}
              </div>
            </div>
          </div>

          <p className="mt-4 text-sm leading-relaxed text-muted-foreground">{f.bio}</p>

          <div className="mt-4 grid gap-6 md:grid-cols-2">
            <div className="space-y-2">
              <h4 className="text-xs font-semibold uppercase text-muted-foreground">능력치</h4>
              {STAT_KEYS.map((k) => (
                <StatBar key={k} f={f} k={k} />
              ))}
              {!f.scouting.isScouted && <p className="text-xs text-warning">빗금 표시는 스카우팅 전이라 추정 범위만 보이는 능력치입니다.</p>}
            </div>
            <div className="space-y-3 text-sm">
              <div>
                <h4 className="text-xs font-semibold uppercase text-muted-foreground">MMA 전적</h4>
                <p className="text-lg font-bold tabular">{recordText(f)}</p>
                <p className="text-xs text-muted-foreground">
                  KO {f.record.koWins} · 서브미션 {f.record.submissionWins} · 판정 {f.record.decisionWins} · {f.record.streak > 0 ? `${f.record.streak}연승` : f.record.streak < 0 ? `${-f.record.streak}연패` : '-'}
                </p>
                {f.externalCareer && (
                  <p className="mt-1 text-xs">
                    {f.externalCareer.title} · {f.externalCareer.organization} {f.externalCareer.wins}-{f.externalCareer.losses}
                    {f.externalCareer.note ? ` (${f.externalCareer.note})` : ''}
                  </p>
                )}
              </div>
              <div className="grid grid-cols-2 gap-2 text-xs">
                <Info label="인기도" value={f.popularity} />
                <Info label="사기" value={f.morale} />
                <Info label={f.status === 'FREE_AGENT' ? '요구 파이트머니' : '파이트머니'} value={usd(f.contract.fightMoney)} />
                <Info label="승리 수당" value={usd(f.contract.winBonus)} />
                <Info label="PPV 러닝개런티" value={`${f.contract.ppvSharePercent}%`} />
                <Info label={f.status === 'FREE_AGENT' ? '서명 보너스' : '잔여 경기'} value={f.status === 'FREE_AGENT' ? usd(f.contract.signingBonus) : `${f.contract.fightsRemaining}경기`} />
              </div>
              {Object.keys(f.rivalries).length > 0 && (
                <div>
                  <h4 className="text-xs font-semibold uppercase text-muted-foreground">라이벌</h4>
                  <ul className="mt-1 space-y-0.5 text-xs">
                    {Object.entries(f.rivalries)
                      .sort((a, b) => b[1] - a[1])
                      .map(([rid, v]) => (
                        <li key={rid} className="flex justify-between">
                          <button className="hover:underline" onClick={() => select(rid)}>
                            {game.fighters[rid]?.nameKo ?? rid}
                          </button>
                          <span className="text-warning tabular">원한 {v}</span>
                        </li>
                      ))}
                  </ul>
                </div>
              )}
            </div>
          </div>

          <History fighterId={f.id} />
        </DialogContent>
      )}
    </Dialog>
  );
}

function Info({ label, value }: { label: string; value: string | number }) {
  return (
    <div className="rounded border bg-background/40 px-2 py-1.5">
      <div className="text-muted-foreground">{label}</div>
      <div className="font-semibold tabular">{value}</div>
    </div>
  );
}

function History({ fighterId }: { fighterId: string }) {
  const game = useGameStore((s) => s.game)!;
  const fights = game.pastEvents.flatMap((e) => e.bouts.filter((b) => b.result && (b.fighterAId === fighterId || b.fighterBId === fighterId)).map((b) => ({ e, b })));
  if (!fights.length) return null;
  return (
    <div className="mt-5">
      <h4 className="text-xs font-semibold uppercase text-muted-foreground">단체 내 경기 기록</h4>
      <ul className="mt-1 space-y-1 text-xs">
        {fights.map(({ e, b }) => {
          const r = b.result!;
          const opp = game.fighters[b.fighterAId === fighterId ? b.fighterBId : b.fighterAId];
          const w = r.winnerId === fighterId ? '승' : r.winnerId ? '패' : '무';
          return (
            <li key={b.id} className="flex gap-2">
              <Badge variant={w === '승' ? 'success' : w === '패' ? 'destructive' : 'secondary'}>{w}</Badge>
              <span>vs {opp.nameKo}</span>
              <span className="text-muted-foreground">
                {resultLabel(r)} · {e.name}
              </span>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
