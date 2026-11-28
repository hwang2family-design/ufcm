'use client';

import { Crown } from 'lucide-react';
import { useGameStore } from '@/store/gameStore';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Table, TBody, TD, TH, THead, TR } from '@/components/ui/table';
import { rankedList, rankLabel, recordText, usd } from '@/game/core';
import { cn } from '@/lib/utils';
import { AreaSummary, OriginBadge, overall, PersonalityBadge, RankChip, Stat20, StyleBadge, TraitBadges } from '../fighter-bits';

export function RosterScreen() {
  const game = useGameStore((s) => s.game)!;
  const select = useGameStore((s) => s.selectFighter);
  const roster = rankedList(game);
  const champ = roster.find((f) => f.rank === 0);
  const lastEventId = game.pastEvents[0]?.id;
  const changes = lastEventId ? game.rankingChanges.filter((c) => c.eventId === lastEventId) : [];

  return (
    <div className="space-y-4">
      <h1 className="text-lg font-bold">로스터 & 랭킹 · 라이트급</h1>

      <div className="grid gap-4 xl:grid-cols-[1fr_320px]">
        <Card>
          <Table>
            <THead>
              <TR className="hover:bg-transparent">
                <TH className="w-12">랭킹</TH>
                <TH>선수</TH>
                <TH>스타일</TH>
                <TH>성격</TH>
                <TH className="text-right">종합</TH>
                <TH className="text-right">전적</TH>
                <TH className="text-right">연승</TH>
                <TH className="text-right">인기</TH>
                <TH className="text-right">사기</TH>
                <TH className="text-right">파이트머니</TH>
                <TH className="text-right">잔여</TH>
                <TH>상태</TH>
              </TR>
            </THead>
            <TBody>
              {roster.map((f) => (
                <TR key={f.id} className={cn('cursor-pointer', f.rank === 0 && 'bg-amber-400/5')} onClick={() => select(f.id)}>
                  <TD>
                    <RankChip rank={f.rank} />
                  </TD>
                  <TD>
                    <div className="flex items-center gap-2">
                      <span className="font-medium">{f.nameKo}</span>
                      <span className="text-xs text-muted-foreground">{f.nickname}</span>
                      <OriginBadge origin={f.origin} />
                    </div>
                  </TD>
                  <TD>
                    <StyleBadge style={f.style} />
                  </TD>
                  <TD>
                    <PersonalityBadge p={f.personality} />
                  </TD>
                  <TD className="text-right">
                    <Stat20 v={overall(f)} />
                  </TD>
                  <TD className="text-right tabular">{recordText(f)}</TD>
                  <TD className={cn('text-right tabular', f.record.streak > 0 ? 'text-success' : f.record.streak < 0 ? 'text-destructive' : '')}>
                    {f.record.streak > 0 ? `W${f.record.streak}` : f.record.streak < 0 ? `L${-f.record.streak}` : '-'}
                  </TD>
                  <TD className="text-right tabular">{f.popularity}</TD>
                  <TD className={cn('text-right tabular', f.morale < 40 && 'text-destructive')}>{f.morale}</TD>
                  <TD className="text-right tabular">{usd(f.contract.fightMoney)}</TD>
                  <TD className={cn('text-right tabular', f.contract.fightsRemaining === 0 && 'text-warning')}>{f.contract.fightsRemaining}</TD>
                  <TD>
                    {f.status === 'NEGOTIATING' ? (
                      <Badge variant="warning">재계약 협상</Badge>
                    ) : f.status === 'INJURED' ? (
                      <Badge variant="destructive">부상 {f.injury ? `${f.injury.weeksOut - (game.currentWeek - f.injury.sinceWeek)}주` : ''}</Badge>
                    ) : (
                      <Badge variant="success">출전 가능</Badge>
                    )}
                  </TD>
                </TR>
              ))}
            </TBody>
          </Table>
        </Card>

        <div className="space-y-4">
          {champ && (
            <Card className="border-amber-400/40">
              <CardHeader>
                <CardTitle className="flex items-center gap-2 text-amber-300">
                  <Crown className="size-4" /> 라이트급 챔피언
                </CardTitle>
              </CardHeader>
              <CardContent className="space-y-2">
                <button className="text-left" onClick={() => select(champ.id)}>
                  <div className="text-lg font-bold hover:underline">{champ.nameKo}</div>
                  <div className="text-xs text-muted-foreground">
                    “{champ.nickname}” · {recordText(champ)} · {champ.record.streak}연승
                  </div>
                </button>
                <AreaSummary f={champ} />
                <TraitBadges traits={champ.traits} />
              </CardContent>
            </Card>
          )}
          <Card>
            <CardHeader>
              <CardTitle>최근 랭킹 변동</CardTitle>
            </CardHeader>
            <CardContent>
              {changes.length === 0 ? (
                <p className="text-xs text-muted-foreground">아직 대회가 열리지 않았습니다.</p>
              ) : (
                <ul className="space-y-1 text-sm">
                  {changes.map((c) => {
                    const f = game.fighters[c.fighterId];
                    const up = (c.newRank ?? 99) < (c.previousRank ?? 99);
                    const down = (c.newRank ?? 99) > (c.previousRank ?? 99);
                    return (
                      <li key={c.fighterId} className="flex items-center gap-2">
                        <span className="w-24 truncate">{f.nameKo}</span>
                        <span className="tabular text-muted-foreground">
                          {rankLabel(c.previousRank)} → {rankLabel(c.newRank)}
                        </span>
                        <span className={cn('ml-auto text-xs', up ? 'text-success' : down ? 'text-destructive' : 'text-muted-foreground')}>{up ? '▲' : down ? '▼' : '='}</span>
                      </li>
                    );
                  })}
                </ul>
              )}
            </CardContent>
          </Card>
        </div>
      </div>
    </div>
  );
}
