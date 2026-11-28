'use client';

import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { Badge } from '@/components/ui/badge';
import { useGameStore } from '@/store/gameStore';
import { recordText, usd } from '@/game/core';
import { resultLabel } from '@/game/narrativeTemplates';
import { Lock, Pencil } from 'lucide-react';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { InGameEditor } from './fighter-editor';
import { PROGRAM_INFO } from '@/game/programs';
import { scoutReport, TRAINING_KO, TRAINING_PLANS } from '@/engine/careerEngine';
import { STAT_KO } from '@/engine/stats';
import { cn } from '@/lib/utils';
import type { Fighter, StatKey, TrainingFocus } from '@/types/game';
import { overallRating } from '@/engine/stats';
import { getNextAvailableWeek, REST_CONFIG, weeksIdle } from '@/engine/readiness';
import { weekLabel, weekToDateString } from '@/game/calendar';
import { HiddenStatList, OriginBadge, PersonalityBadge, RankChip, SpecialistBadge, Stat20, StatGrid, StyleBadge, TraitBadges, TranscendChips, WeightClassBadge } from './fighter-bits';
import { adjacentClass, superfightEligible, WEIGHT_CLASS_CONFIG, weightClassKo, weightClassLabel } from '@/game/weightClass';
import type { GameState, WeightClass } from '@/types/game';

export function FighterDialog() {
  const id = useGameStore((s) => s.selectedFighterId);
  const select = useGameStore((s) => s.selectFighter);
  const game = useGameStore((s) => s.game);
  const f = id && game ? game.fighters[id] : null;
  const [editing, setEditing] = useState<string | null>(null);

  return (
    <Dialog open={!!f} onOpenChange={(o) => !o && select(null)}>
      {f && game && (
        <DialogContent className="max-w-4xl">
          <div className="flex items-start gap-3">
            <RankChip rank={f.rank} id={f.id} className="h-8 min-w-10 text-sm" />
            <div className="flex-1">
              <DialogTitle className="text-xl font-bold">
                {f.nameKo} <span className="text-base font-normal text-muted-foreground">“{f.nickname}”</span>
              </DialogTitle>
              <DialogDescription className="mt-1 flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
                <span>{f.name}</span>·<span>{f.nationality}</span>·<span>{f.age}세</span>·<span>{f.physical.heightCm}cm / 리치 {f.physical.reachCm}cm</span>
              </DialogDescription>
              <div className="mt-2 flex flex-wrap gap-1.5">
                <WeightClassBadge f={f} />
                {(f.weightCutMisses ?? 0) > 0 && <Badge variant={f.weightCutMisses >= WEIGHT_CLASS_CONFIG.forcedMoveMisses ? 'destructive' : 'warning'}>계체 실패 {f.weightCutMisses}회</Badge>}
                {f.pendingWeightClass && <Badge variant="info">다음 경기 후 {weightClassKo(f.pendingWeightClass)} 이동 예정</Badge>}
                {f.rank === 0 && f.status !== 'FREE_AGENT' && superfightEligible(game, f) && <Badge className="bg-fuchsia-500/20 text-fuchsia-300">슈퍼파이트 자격</Badge>}
                <StyleBadge style={f.style} />
                <PersonalityBadge p={f.personality} />
                <OriginBadge origin={f.origin} />
                <SpecialistBadge tag={f.specialistTag} />
                {f.status === 'INJURED' && <Badge variant="destructive">부상 ({f.injury?.description})</Badge>}
                {f.status === 'FREE_AGENT' && <Badge variant="outline">FA</Badge>}
                {f.status === 'NEGOTIATING' && <Badge variant="warning">재계약 협상 중{f.injury ? ` · 부상 (${f.injury.description})` : ''}</Badge>}
                {f.status === 'RETIRED' && <Badge variant="secondary">은퇴</Badge>}
                {f.status === 'RETIREMENT_PENDING' && <Badge variant="destructive">은퇴 의사 표명</Badge>}
                {f.retirement?.farewellFight && <Badge variant="warning">고별전 예정</Badge>}
                {f.programOrigin && <Badge variant="violet">{PROGRAM_INFO[f.programOrigin].short} 출신</Badge>}
                {f.edited && <Badge variant="outline">에디터 수정</Badge>}
              </div>
              <div className="mt-2 space-y-1.5">
                <TranscendChips f={f} limit={6} />
                <TraitBadges traits={f.traits} />
              </div>
            </div>
            <div className="pr-6 text-right">
              <Button size="sm" variant={editing === f.id ? 'secondary' : 'outline'} className="mb-1" onClick={() => setEditing(editing === f.id ? null : f.id)}>
                <Pencil /> 인게임 에디터
              </Button>
              <div className="text-[11px] text-muted-foreground">종합 / 잠재력</div>
              <div className="text-2xl">
                <Stat20 v={overallRating(f.stats)} /> <span className="text-sm text-muted-foreground">/</span> <Stat20 v={f.potential} className="text-lg" />
              </div>
            </div>
          </div>

          {editing === f.id && <InGameEditor key={f.id} fighterId={f.id} onClose={() => setEditing(null)} />}

          <p className="mt-4 text-sm leading-relaxed text-muted-foreground">{f.bio}</p>

          <div className="mt-4 rounded-lg border bg-background/30 p-3">
            <StatGrid f={f} />
          </div>

          {f.status !== 'FREE_AGENT' && f.status !== 'RETIRED' && <TrainingCamp f={f} />}

          {f.status !== 'RETIRED' && <WeightClassMove game={game} f={f} />}

          <div className="mt-4 rounded-lg border bg-background/30 p-3">
            <h4 className="mb-2 flex items-center gap-1.5 text-xs font-semibold uppercase text-muted-foreground">
              히든 능력치 & 스카우트 총평 {!f.scouting.isScouted && <Lock className="size-3" />}
            </h4>
            {f.scouting.isScouted ? (
              <div className="space-y-2">
                <HiddenStatList f={f} />
                <p className="text-xs leading-relaxed text-muted-foreground">{scoutReport(f)}</p>
              </div>
            ) : (
              <p className="text-xs text-warning">스카우팅하거나 우리 단체에서 한 경기를 치르면 기복·큰 경기 강심장·부상 빈도·반칙 성향·MMA 적응력·야망과 스카우트 총평이 공개됩니다.</p>
            )}
          </div>

          <div className="mt-4 grid gap-6 md:grid-cols-2">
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
                {f.status !== 'FREE_AGENT' && f.status !== 'RETIRED' && <Readiness f={f} />}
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

/** 다음 출전 가능일 + 미출전 주수 */
function Readiness({ f }: { f: Fighter }) {
  const game = useGameStore((s) => s.game)!;
  const next = getNextAvailableWeek(f, game.fightHistory);
  const idle = weeksIdle(f, game.currentWeek);
  const ready = next <= game.currentWeek;
  return (
    <>
      <Info label="출전 가능" value={ready ? '지금 가능' : `${weekToDateString(game.startDate, next)} (${next - game.currentWeek}주 후)`} />
      <Info label="마지막 경기 후" value={f.lastFightWeek === null && !f.joinedWeek ? '-' : `${idle}주${idle >= REST_CONFIG.ringRustWeeks ? ' ⚠ 장기 미출전' : ''}`} />
    </>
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
                {resultLabel(r)} · {e.name} · {weekLabel(game, e.week)}
              </span>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

const FOCUS_ORDER: TrainingFocus[] = ['BALANCED', 'STRIKING_DEFENSE', 'TAKEDOWN_DEFENSE', 'GROUND_GAME', 'CONDITIONING'];

/** 훈련 캠프: 집중 과제 선택 + 이번 과제의 대상 스탯과 나이별 안내 */
function TrainingCamp({ f }: { f: Fighter }) {
  const setFocus = useGameStore((s) => s.setTrainingFocus);
  const focus = f.trainingFocus ?? 'BALANCED';
  const targets = focus === 'BALANCED' ? [] : (Object.keys(TRAINING_PLANS[focus]) as StatKey[]);
  const crossover = f.origin === 'CROSSOVER_BOXING' || f.origin === 'CROSSOVER_WRESTLING';
  const notes: string[] = [];
  if (f.age <= 30) notes.push(`${f.age}세: 잠재력 ${f.potential}까지 매주 성장합니다 (야망이 높을수록 빠름).`);
  else if (f.age < 34) notes.push(`${f.age}세: 성장은 멈췄지만 아직 노쇠화도 없습니다.`);
  else notes.push(`${f.age}세 베테랑: 자기 관리가 낮을수록 피지컬이 서서히 떨어집니다. 컨디셔닝 과제면 노쇠가 늦춰집니다.`);
  if (crossover) notes.push('크로스오버 선수: MMA 적응력에 비례해 약한 방어 스탯(테이크다운·서브미션·타격 방어)이 빠르게 오릅니다. 맞는 방어 과제를 고르면 더 빨라집니다.');
  return (
    <div className="mt-4 rounded-lg border bg-background/30 p-3">
      <h4 className="mb-2 text-xs font-semibold uppercase text-muted-foreground">훈련 캠프 · 집중 과제</h4>
      <div className="flex flex-wrap gap-1.5">
        {FOCUS_ORDER.map((k) => (
          <button
            key={k}
            title={TRAINING_KO[k].desc}
            onClick={() => setFocus(f.id, k)}
            className={cn('rounded-md border px-2.5 py-1 text-xs transition-colors', focus === k ? 'border-primary bg-primary/20 font-semibold text-foreground' : 'text-muted-foreground hover:bg-muted')}
          >
            {TRAINING_KO[k].name}
          </button>
        ))}
      </div>
      <p className="mt-2 text-xs text-muted-foreground">
        {TRAINING_KO[focus].desc}
        {targets.length > 0 && <> 대상: {targets.map((k) => STAT_KO[k]).join(' · ')}</>}
      </p>
      <ul className="mt-1 space-y-0.5 text-[11px] text-muted-foreground">
        {notes.map((n) => (
          <li key={n}>• {n}</li>
        ))}
      </ul>
    </div>
  );
}

/** 체급 이동 (인접 체급만, 대회에 잡힌 선수 불가) */
function WeightClassMove({ game, f }: { game: GameState; f: Fighter }) {
  const change = useGameStore((s) => s.changeWeightClass);
  const [confirm, setConfirm] = useState<WeightClass | null>(null);
  const classes = new Set(Object.values(game.fighters).map((x) => x.weightClass));
  const targets = (['DOWN', 'UP'] as const).map((d) => ({ d, wc: adjacentClass(f.weightClass, d) })).filter((x): x is { d: 'DOWN' | 'UP'; wc: WeightClass } => !!x.wc && classes.has(x.wc));
  if (!targets.length) return null;
  const booked = game.upcomingEvents.some((e) => e.bouts.some((b) => b.status !== 'CANCELLED' && (b.fighterAId === f.id || b.fighterBId === f.id)));
  return (
    <div className="mt-4 rounded-lg border bg-background/30 p-3 text-xs">
      <h4 className="mb-2 font-semibold uppercase text-muted-foreground">체급 이동</h4>
      <p className="mb-2 leading-relaxed text-muted-foreground">
        인접 체급으로만 옮길 수 있습니다. 월장하면 계체 실패 기록이 초기화되고 맷집·체력 +1. 랭킹은 기존 위상에 따라 새 체급 #8~#15 또는 랭킹 밖으로 재배치됩니다.
        {f.rank === 0 && ` 챔피언이 옮기면 ${weightClassKo(f.weightClass)} 벨트는 공석이 됩니다.`}
      </p>
      <div className="flex flex-wrap items-center gap-2">
        {targets.map(({ d, wc }) =>
          confirm === wc ? (
            <span key={wc} className="flex items-center gap-1">
              <Button size="sm" variant="destructive" onClick={() => (change(f.id, wc), setConfirm(null))}>
                {weightClassLabel(wc)}으로 이동 확정
              </Button>
              <Button size="sm" variant="ghost" onClick={() => setConfirm(null)}>
                취소
              </Button>
            </span>
          ) : (
            <Button key={wc} size="sm" variant="outline" disabled={booked} onClick={() => setConfirm(wc)}>
              {d === 'UP' ? '▲ 월장' : '▼ 체급 하향'}: {weightClassLabel(wc)}
            </Button>
          ),
        )}
        {booked && <span className="text-warning">대회에 잡힌 경기를 마친 뒤 옮길 수 있습니다</span>}
      </div>
    </div>
  );
}
