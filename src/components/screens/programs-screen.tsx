'use client';

import { useMemo, useState } from 'react';
import { Check, GraduationCap, Play, Trophy, Tv, Users, X } from 'lucide-react';
import type { GameState, ID, ProgramBout, ProgramKind, ProgramSeason, WeightClass } from '@/types/game';
import { useGameStore } from '@/store/gameStore';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { cn } from '@/lib/utils';
import { usd } from '@/game/core';
import { overallRating } from '@/engine/stats';
import { weekLabel, weekLabelShort } from '@/game/calendar';
import { findEvent } from '@/game/eventPlanner';
import { activeSeason, advancer, coachCandidates, inviteCandidates, lastSeason, launchBlock, PROGRAM_CONFIG, PROGRAM_INFO, PROGRAM_STAGES, programBoutLine } from '@/game/programs';
import { ClassTag, FighterLink, RankChip, Stat20 } from '../fighter-bits';
import { activeClasses, WEIGHT_CLASS_INFO, weightClassKo, weightClassLabel } from '@/game/weightClass';

const KINDS: ProgramKind[] = ['DWCS', 'RTU', 'TUF'];
const ICON: Record<ProgramKind, typeof Tv> = { DWCS: Tv, RTU: GraduationCap, TUF: Users };

export function ProgramsScreen() {
  const game = useGameStore((s) => s.game)!;
  const [tab, setTab] = useState<ProgramKind>('DWCS');
  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-lg font-bold">컨텐더 / TUF · 3대 등용문</h1>
        <p className="text-xs text-muted-foreground">신예 유망주와 저비용 FA를 발굴하는 프로그램입니다. 프로그램마다 1년(52주)에 한 시즌 열 수 있습니다.</p>
      </div>
      <div className="grid gap-3 md:grid-cols-3">
        {KINDS.map((k) => {
          const Icon = ICON[k];
          const act = activeSeason(game, k);
          const last = lastSeason(game, k);
          return (
            <button key={k} type="button" onClick={() => setTab(k)} className={cn('rounded-lg border p-3 text-left transition-colors', tab === k ? 'border-primary bg-primary/10' : 'bg-card hover:bg-secondary')}>
              <div className="flex items-center gap-2">
                <Icon className="size-4 text-primary" />
                <b className="text-sm">{PROGRAM_INFO[k].name}</b>
                {act ? <Badge variant="success">시즌 {act.season} 진행 중</Badge> : last ? <Badge variant="secondary">시즌 {last.season} 종료</Badge> : <Badge variant="outline">개막 전</Badge>}
              </div>
              <p className="mt-1 text-[11px] text-muted-foreground">{PROGRAM_INFO[k].desc}</p>
            </button>
          );
        })}
      </div>
      <ProgramPanel key={tab} game={game} kind={tab} />
    </div>
  );
}

function ProgramPanel({ game, kind }: { game: GameState; kind: ProgramKind }) {
  const act = activeSeason(game, kind);
  const last = lastSeason(game, kind);
  const shown = act ?? last;
  return (
    <div className="space-y-4">
      {!act && <LaunchCard game={game} kind={kind} />}
      {shown && <SeasonView game={game} season={shown} />}
    </div>
  );
}

function LaunchCard({ game, kind }: { game: GameState; kind: ProgramKind }) {
  const launch = useGameStore((s) => s.launchProgram);
  const block = launchBlock(game, kind);
  const classes = activeClasses(game);
  const multi = classes.length > 1;
  const hosted = multi && (kind === 'RTU' || kind === 'TUF');
  const [hostPick, setHostPick] = useState<WeightClass>(classes.includes('LIGHTWEIGHT') ? 'LIGHTWEIGHT' : (classes[0] ?? 'LIGHTWEIGHT'));
  const host = classes.includes(hostPick) ? hostPick : (classes[0] ?? 'LIGHTWEIGHT');
  const allCandidates = useMemo(() => inviteCandidates(game), [game]);
  const candidates = hosted ? allCandidates.filter((f) => f.weightClass === host) : allCandidates;
  const coaches = kind === 'TUF' ? coachCandidates(game, undefined, hosted ? host : undefined) : [];
  const [invites, setInvites] = useState<ID[]>([]);
  const [coachIdx, setCoachIdx] = useState(0);
  const pickHost = (wc: WeightClass) => {
    setHostPick(wc);
    setInvites((xs) => xs.filter((id) => game.fighters[id]?.weightClass === wc));
    setCoachIdx(0);
  };
  const max = kind === 'DWCS' ? 10 : PROGRAM_CONFIG[kind].participants;
  const cost = PROGRAM_CONFIG[kind].launchCost + invites.length * PROGRAM_CONFIG.inviteCost;
  const toggle = (id: ID) => setInvites((xs) => (xs.includes(id) ? xs.filter((x) => x !== id) : xs.length < max ? [...xs, id] : xs));
  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <Play className="size-4" /> {PROGRAM_INFO[kind].name} 시즌 개막
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-3 text-sm">
        <ul className="list-disc space-y-0.5 pl-5 text-xs text-muted-foreground">
          {kind === 'DWCS' && (
            <>
              {multi && <li>매주 {classes.map((wc) => WEIGHT_CLASS_INFO[wc].short).join('·')} 체급이 섞여 녹화됩니다. 경기는 같은 체급끼리만 짝지어지고, 계약한 선수는 자기 체급 로스터로 들어갑니다.</li>}
              <li>개막 다음 주부터 {PROGRAM_CONFIG.DWCS.weeks}주 동안 매주 {PROGRAM_CONFIG.DWCS.bouts[0]}~{PROGRAM_CONFIG.DWCS.bouts[1]}경기를 녹화합니다. 초청한 FA가 먼저 출전하고, 나머지는 자동 생성 신예입니다.</li>
              <li>KO·서브미션 피니시나 퀄리티 {PROGRAM_CONFIG.DWCS.offerQuality}+ 명경기 승자만 [정식 계약 체결 ($12k/$12k)] 후보가 됩니다. 판정승만으로는 계약을 못 땁니다.</li>
              <li>주간 제작비 {usd(PROGRAM_CONFIG.DWCS.weeklyCost)} · 중계 수입 {usd(PROGRAM_CONFIG.DWCS.weeklyRevenue)}</li>
            </>
          )}
          {kind === 'RTU' && (
            <>
              <li>아시아·글로벌 신예와 초청 FA 8명의 8강 토너먼트입니다. 각 단계는 예정 주차 이후 첫 파이트 나이트의 프릴림 특별 경기로 열립니다.</li>
              <li>{PROGRAM_CONFIG.RTU.grace}주 안에 파이트 나이트가 없으면 자체 녹화({usd(PROGRAM_CONFIG.RTU.standaloneCost)})로 진행합니다. 우승자는 정식 계약.</li>
            </>
          )}
          {kind === 'TUF' && (
            <>
              <li>라이벌 관계의 톱 랭커 2명을 코치로 지명하고, 참가자 8명을 두 팀으로 나눕니다. 매주 뉴스 탭에 코치 갈등 기사가 나고 라이벌 수치가 오릅니다.</li>
              <li>{PROGRAM_CONFIG.TUF.weeks}주차 피날레 파이트 나이트를 자동으로 등록해 메인 이벤트에 코치 맞대결을 잡고, 프릴림에서 TUF 결승을 엽니다.</li>
              <li>주간 제작비 {usd(PROGRAM_CONFIG.TUF.weeklyCost)} · 방영 수입 {usd(PROGRAM_CONFIG.TUF.weeklyRevenue)} · 우승자 정식 계약 · 피날레 후 평판 +{PROGRAM_CONFIG.TUF.finalePrestige}</li>
            </>
          )}
        </ul>

        {hosted && (
          <div className="space-y-1.5">
            <h4 className="text-xs font-semibold uppercase text-muted-foreground">개최 체급</h4>
            <div className="flex flex-wrap gap-1.5" role="radiogroup" aria-label="개최 체급">
              {classes.map((wc) => (
                <button key={wc} type="button" role="radio" aria-checked={host === wc} onClick={() => pickHost(wc)} className={cn('rounded-md border px-3 py-1.5 text-xs', host === wc ? 'border-primary bg-primary/10 font-semibold' : 'hover:bg-secondary')}>
                  {weightClassLabel(wc)}
                  <span className="ml-1.5 text-muted-foreground">FA {allCandidates.filter((f) => f.weightClass === wc).length}</span>
                </button>
              ))}
            </div>
            <p className="text-[11px] text-muted-foreground">
              {kind === 'RTU' ? `${weightClassKo(host)} 유망주와 초청 FA만으로 8강 토너먼트를 엽니다.` : `${weightClassKo(host)} 랭커 두 명이 코치를 맡고, 참가자도 모두 ${weightClassKo(host)} 선수입니다.`} 우승자는 {weightClassKo(host)} 로스터로 계약합니다.
            </p>
          </div>
        )}

        {kind === 'TUF' && (
          <div className="space-y-1.5">
            <h4 className="text-xs font-semibold uppercase text-muted-foreground">코치 지명 (피날레 주차에 출전 가능한 랭킹 1~10위)</h4>
            {coaches.length === 0 ? (
              <p className="text-xs text-warning">지금은 {hosted ? `${weightClassKo(host)}에서 ` : ''}피날레에 맞붙을 수 있는 코치 후보가 없습니다.</p>
            ) : (
              <div className="grid gap-1.5 md:grid-cols-2">
                {coaches.map((c, i) => (
                  <button key={c.a.id + c.b.id} type="button" onClick={() => setCoachIdx(i)} className={cn('flex items-center gap-2 rounded-md border px-3 py-2 text-left text-xs', coachIdx === i ? 'border-primary bg-primary/10' : 'hover:bg-secondary')}>
                    <RankChip rank={c.a.rank} id={c.a.id} /> {c.a.nameKo} <span className="font-black text-muted-foreground">VS</span> <RankChip rank={c.b.rank} id={c.b.id} /> {c.b.nameKo}
                    <span className={cn('ml-auto', c.rivalry >= 40 ? 'text-warning' : 'text-muted-foreground')}>라이벌 {Math.round(c.rivalry)}</span>
                  </button>
                ))}
              </div>
            )}
          </div>
        )}

        <div className="space-y-1.5">
          <h4 className="text-xs font-semibold uppercase text-muted-foreground">
            저비용 FA 초청 (요구 파이트머니 {usd(PROGRAM_CONFIG.inviteMaxFightMoney)} 이하 · 1명당 {usd(PROGRAM_CONFIG.inviteCost)}) {invites.length}/{max}
          </h4>
          {candidates.length === 0 ? (
            <p className="text-xs text-muted-foreground">초청할 수 있는 {hosted ? `${weightClassKo(host)} ` : ''}저비용 FA가 없습니다. 참가자는 모두 자동 생성 신예로 채웁니다.</p>
          ) : (
            <div className="grid max-h-56 gap-1 overflow-y-auto pr-1 md:grid-cols-2">
              {candidates.map((f) => (
                <label key={f.id} className={cn('flex cursor-pointer items-center gap-2 rounded border px-2 py-1.5 text-xs', invites.includes(f.id) ? 'border-primary bg-primary/10' : 'hover:bg-secondary')}>
                  <input type="checkbox" checked={invites.includes(f.id)} onChange={() => toggle(f.id)} />
                  {multi && <ClassTag wc={f.weightClass} />}
                  <FighterLink f={f} />
                  <span className="text-muted-foreground">{f.age}세 · {f.record.wins}-{f.record.losses}</span>
                  <span className="ml-auto">
                    종합 <Stat20 v={overallRating(f.stats)} />
                  </span>
                </label>
              ))}
            </div>
          )}
        </div>

        <div className="flex items-center gap-3 border-t pt-3">
          {block ? <span className="text-xs text-warning">{block}</span> : <span className="text-xs text-muted-foreground">개막 비용 {usd(cost)}</span>}
          <Button className="ml-auto" disabled={Boolean(block) || (kind === 'TUF' && !coaches.length)} onClick={() => launch(kind, invites, kind === 'TUF' && coaches[coachIdx] ? [coaches[coachIdx].a.id, coaches[coachIdx].b.id] : undefined, hosted ? host : undefined)}>
            <Play /> 시즌 개막
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}

function SeasonView({ game, season }: { game: GameState; season: ProgramSeason }) {
  const sign = useGameStore((s) => s.signProgramOffer);
  const pass = useGameStore((s) => s.passProgramOffer);
  const finale = season.finaleEventId ? (findEvent(game, season.finaleEventId) ?? game.pastEvents.find((e) => e.id === season.finaleEventId)) : undefined;
  const offers = season.offers;
  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex flex-wrap items-center gap-2">
          <Trophy className="size-4" /> {PROGRAM_INFO[season.kind].name} 시즌 {season.season}
          {season.weightClass && <ClassTag wc={season.weightClass} />}
          <Badge variant={season.status === 'ACTIVE' ? 'success' : 'secondary'}>{season.status === 'ACTIVE' ? '진행 중' : '종료'}</Badge>
          <span className="text-xs font-normal text-muted-foreground">
            {weekLabelShort(game, season.startWeek)} 개막{season.status === 'ACTIVE' ? ` · ${weekLabelShort(game, season.endWeek)} 종료 예정` : ''}
          </span>
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-4 text-sm">
        {season.kind === 'TUF' && season.coachIds && (
          <div className="flex flex-wrap items-center gap-3 rounded-lg border border-primary/30 bg-primary/5 px-3 py-2">
            <span className="text-xs text-muted-foreground">코치</span>
            <FighterLink f={game.fighters[season.coachIds[0]]} showRank />
            <span className="font-black text-muted-foreground">VS</span>
            <FighterLink f={game.fighters[season.coachIds[1]]} showRank />
            <span className="text-xs text-warning">라이벌 {Math.round(game.fighters[season.coachIds[0]].rivalries[season.coachIds[1]] ?? 0)}</span>
            {finale && (
              <span className="ml-auto text-xs text-muted-foreground">
                피날레: {finale.name} ({weekLabel(game, finale.week)}) · 메인 이벤트 코치 맞대결
              </span>
            )}
          </div>
        )}
        {season.kind === 'RTU' && season.status === 'ACTIVE' && season.nextStageWeek !== undefined && (
          <p className="text-xs text-muted-foreground">
            다음 단계: {weekLabel(game, season.nextStageWeek)} 이후 첫 파이트 나이트 프릴림 (없으면 {weekLabelShort(game, season.nextStageWeek + PROGRAM_CONFIG.RTU.grace)}에 자체 녹화)
          </p>
        )}
        {season.winnerId && (
          <p className="flex items-center gap-2 text-sm">
            <Trophy className="size-4 text-amber-300" /> 우승 <FighterLink f={game.fighters[season.winnerId]} /> · 정식 계약 완료
          </p>
        )}

        {season.kind === 'DWCS' && (
          <div className="space-y-1.5">
            <h4 className="text-xs font-semibold uppercase text-muted-foreground">정식 계약 후보 (피니시·명경기 승자)</h4>
            {offers.length === 0 ? (
              <p className="text-xs text-muted-foreground">{season.status === 'ACTIVE' ? '아직 계약을 줄 만한 승자가 없습니다.' : '이번 시즌 계약 후보가 없었습니다.'}</p>
            ) : (
              offers.map((o) => {
                const f = game.fighters[o.fighterId];
                return (
                  <div key={o.fighterId + o.boutId} className="flex flex-wrap items-center gap-2 rounded-md border px-3 py-2 text-xs">
                    <FighterLink f={f} />
                    <span className="text-muted-foreground">
                      {f.age}세 · {f.record.wins}-{f.record.losses} · 종합 <Stat20 v={overallRating(f.stats)} /> / 잠재 <Stat20 v={f.potential} />
                    </span>
                    <Badge variant="warning">{o.reason}</Badge>
                    <span className="ml-auto flex gap-1">
                      {o.status === 'OPEN' ? (
                        <>
                          <Button size="sm" onClick={() => sign(season.id, o.fighterId)}>
                            <Check /> {game.promotion.shortName} 정식 계약 체결 ($12k/$12k)
                          </Button>
                          <Button size="sm" variant="ghost" onClick={() => pass(season.id, o.fighterId)}>
                            <X /> 보류
                          </Button>
                        </>
                      ) : (
                        <Badge variant={o.status === 'SIGNED' ? 'success' : 'secondary'}>{o.status === 'SIGNED' ? '계약 완료' : '계약 안 함'}</Badge>
                      )}
                    </span>
                  </div>
                );
              })
            )}
          </div>
        )}

        <BoutList game={game} season={season} />
      </CardContent>
    </Card>
  );
}

function BoutList({ game, season }: { game: GameState; season: ProgramSeason }) {
  const groups = new Map<string, ProgramBout[]>();
  const order = season.kind === 'DWCS' ? [...new Set(season.bouts.map((b) => b.stage))] : PROGRAM_STAGES.filter((st) => season.bouts.some((b) => b.stage === st));
  for (const b of season.bouts) groups.set(b.stage, [...(groups.get(b.stage) ?? []), b]);
  if (!season.bouts.length) return <p className="text-xs text-muted-foreground">아직 치른 경기가 없습니다. 다음 주부터 시작합니다.</p>;
  return (
    <div className="grid gap-3 md:grid-cols-2">
      {order.map((stage) => (
        <div key={stage} className="space-y-1 rounded-lg border bg-background/30 p-2.5">
          <h4 className="text-xs font-bold text-primary">{stage}</h4>
          {groups.get(stage)!.map((b) => {
            const team = season.teams;
            const winner = b.result ? advancer(b) : null;
            return (
              <div key={b.id} className="text-xs">
                {b.result ? (
                  <span className={cn(winner && 'text-foreground')}>{programBoutLine(game, b)}</span>
                ) : (
                  <span className="text-muted-foreground">
                    {game.fighters[b.fighterAId].nameKo} vs {game.fighters[b.fighterBId].nameKo} · {b.stage === '결승' && season.kind === 'TUF' ? '피날레' : weekLabelShort(game, b.week)} 예정
                  </span>
                )}
                {team && (
                  <span className="ml-1 text-[10px] text-muted-foreground">
                    ({game.fighters[team[b.fighterAId]]?.nameKo}팀 vs {game.fighters[team[b.fighterBId]]?.nameKo}팀)
                  </span>
                )}
                {b.eventId && <Badge variant="outline" className="ml-1">파이트 나이트 프릴림</Badge>}
              </div>
            );
          })}
        </div>
      ))}
    </div>
  );
}
