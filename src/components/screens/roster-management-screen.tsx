'use client';

import { useMemo, useState } from 'react';
import { Crown, Handshake, LogOut, Scissors, Skull, Sunset, TrendingUp } from 'lucide-react';
import type { GameState, WeightClass } from '@/types/game';
import { activeClasses } from '@/game/weightClass';
import { useGameStore } from '@/store/gameStore';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { cn } from '@/lib/utils';
import { recordText, usd } from '@/game/core';
import { persuadeOdds, ROSTER_MGMT_CONFIG, rosterReport, type RosterReportEntry } from '@/game/retirement';
import { ClassFilter, ClassTag, FighterLink } from '../fighter-bits';

const pct = (p: number) => `${Math.round(p * 100)}%`;

export function RosterManagementScreen() {
  const game = useGameStore((s) => s.game)!;
  const full = useMemo(() => rosterReport(game), [game]);
  const classes = activeClasses(game);
  const [wc, setWc] = useState<WeightClass | 'ALL'>('ALL');
  const report = useMemo(() => {
    if (wc === 'ALL') return full;
    const keep = (list: RosterReportEntry[]) => list.filter((e) => e.fighter.weightClass === wc);
    return { ...full, cut: keep(full.cut), lastChance: keep(full.lastChance), retirement: keep(full.retirement) };
  }, [full, wc]);
  const counts: Partial<Record<WeightClass | 'ALL', number>> = {};
  for (const c of ['ALL' as const, ...classes]) counts[c] = [...full.cut, ...full.lastChance, ...full.retirement].filter((e) => c === 'ALL' || e.fighter.weightClass === c).length;
  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-lg font-bold">로스터 관리</h1>
        <p className="text-xs text-muted-foreground">수석 매치메이커와 CBO가 매주 올리는 정리 리포트입니다. 강제 은퇴는 없고, 선수의 나이·연패·KO패·사기와 성향(야망·금전욕)에 따라 스스로 은퇴를 고민합니다.</p>
        {classes.length > 1 && (
          <div className="mt-2 flex items-center gap-2 text-xs text-muted-foreground">
            체급 <ClassFilter value={wc} onChange={setWc} classes={classes} counts={counts} />
          </div>
        )}
      </div>
      <div className="grid gap-4 xl:grid-cols-3">
        <Section icon={Scissors} title="방출 강력 추천" hint={`언랭커 ${ROSTER_MGMT_CONFIG.cutLosingStreak}연패 이상 · 고액 연봉 대비 지루한 경기`} tone="destructive" empty="방출할 만한 선수가 없습니다.">
          {report.cut.map((e) => (
            <CutRow key={e.fighter.id} game={game} e={e} />
          ))}
        </Section>
        <Section icon={Skull} title="단두대 매치 (Last Chance)" hint="2연패 중: 다음 경기가 생존전" tone="warning" empty="2연패 중인 선수가 없습니다.">
          {report.lastChance.map((e) => (
            <Row key={e.fighter.id} game={game} e={e} />
          ))}
        </Section>
        <Section icon={Sunset} title="은퇴 고려 · 만류 대상" hint="은퇴 의사를 밝힌 선수와 은퇴를 고민하는 선수" tone="info" empty="은퇴를 고민하는 선수가 없습니다.">
          {report.retirement.map((e) => (
            <RetirementRow key={e.fighter.id} game={game} e={e} />
          ))}
        </Section>
      </div>
    </div>
  );
}

function Section({ icon: Icon, title, hint, tone, empty, children }: { icon: typeof Crown; title: string; hint: string; tone: 'destructive' | 'warning' | 'info'; empty: string; children: React.ReactNode[] }) {
  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <Icon className={cn('size-4', tone === 'destructive' ? 'text-red-300' : tone === 'warning' ? 'text-warning' : 'text-sky-300')} /> {title}
          <Badge variant={tone}>{children.length}</Badge>
        </CardTitle>
        <p className="text-[11px] text-muted-foreground">{hint}</p>
      </CardHeader>
      <CardContent className="space-y-2">{children.length ? children : <p className="text-xs text-muted-foreground">{empty}</p>}</CardContent>
    </Card>
  );
}

function Head({ e }: { e: RosterReportEntry }) {
  const f = e.fighter;
  const multi = useGameStore((s) => (s.game ? activeClasses(s.game).length > 1 : false));
  return (
    <div className="flex flex-wrap items-center gap-2">
      {multi && <ClassTag wc={f.weightClass} />}
      <FighterLink f={f} showRank />
      <span className="text-[11px] text-muted-foreground">
        {f.age}세 · {recordText(f)} · {usd(f.contract.fightMoney)} · 사기 {Math.round(f.morale)}
      </span>
      {f.status === 'RETIREMENT_PENDING' && <Badge variant="destructive">은퇴 의사 표명</Badge>}
      {f.retirement?.farewellFight && <Badge variant="violet">고별전 예정</Badge>}
    </div>
  );
}

function Reasons({ e }: { e: RosterReportEntry }) {
  return (
    <ul className="mt-1 space-y-0.5 text-[11px] text-muted-foreground">
      {e.reasons.map((r) => (
        <li key={r}>• {r}</li>
      ))}
    </ul>
  );
}

function Row({ e }: { game: GameState; e: RosterReportEntry }) {
  return (
    <div className="rounded-md border px-3 py-2">
      <Head e={e} />
      <Reasons e={e} />
    </div>
  );
}

function CutRow({ e }: { game: GameState; e: RosterReportEntry }) {
  const release = useGameStore((s) => s.releaseFighter);
  const [confirm, setConfirm] = useState(false);
  return (
    <div className="rounded-md border border-destructive/30 px-3 py-2">
      <Head e={e} />
      <Reasons e={e} />
      <div className="mt-2 flex justify-end">
        <Button size="sm" variant={confirm ? 'destructive' : 'secondary'} onClick={() => (confirm ? release(e.fighter.id) : setConfirm(true))} onBlur={() => setConfirm(false)}>
          <LogOut /> {confirm ? '정말 방출? (FA 시장으로)' : '방출 실행'}
        </Button>
      </div>
    </div>
  );
}

function RetirementRow({ game, e }: { game: GameState; e: RosterReportEntry }) {
  const decide = useGameStore((s) => s.decideRetirement);
  const advise = useGameStore((s) => s.adviseRetirement);
  const f = e.fighter;
  const pending = f.status === 'RETIREMENT_PENDING';
  const cooldown = f.retirement?.refusedAdviceWeek !== undefined && game.currentWeek - f.retirement.refusedAdviceWeek < ROSTER_MGMT_CONFIG.adviceCooldown;
  return (
    <div className={cn('rounded-md border px-3 py-2', pending && 'border-destructive/40 bg-destructive/5')}>
      <Head e={e} />
      <Reasons e={e} />
      {!pending && e.risk !== undefined && <p className="mt-1 text-[11px] text-sky-300">이번 주 은퇴 고민 확률 {(e.risk * 100).toFixed(1)}%</p>}
      <div className="mt-2 flex flex-wrap justify-end gap-1.5">
        {pending ? (
          <>
            <Button size="sm" variant="secondary" onClick={() => decide(f.id, 'FAREWELL')} title="성공하면 다음 경기를 고별전으로 치르고 은퇴 (Hype 보너스)">
              <Crown /> 은퇴 재고 설득: 성대한 고별전 ({pct(persuadeOdds(game, f, 'FAREWELL'))})
            </Button>
            <Button size="sm" variant="secondary" onClick={() => decide(f.id, 'RAISE')} title="성공하면 파이트머니·승리 보너스 25% 인상 후 현역 연장">
              <TrendingUp /> 은퇴 재고 설득: 파이트머니 +{ROSTER_MGMT_CONFIG.raisePercent}% ({pct(persuadeOdds(game, f, 'RAISE'))})
            </Button>
            <Button size="sm" onClick={() => decide(f.id, 'APPROVE')}>
              <Handshake /> 명예로운 은퇴 승인
            </Button>
          </>
        ) : (
          <Button size="sm" variant="ghost" disabled={cooldown || (f.status !== 'ACTIVE' && f.status !== 'INJURED')} onClick={() => advise(f.id)} title={cooldown ? '최근 권유를 거절해 한동안 다시 권할 수 없습니다' : '수락하면 바로 은퇴, 거절하면 사기 하락'}>
            <Sunset /> 은퇴 권유 {e.adviceChance !== undefined && `(수락 ${pct(e.adviceChance)})`}
          </Button>
        )}
      </div>
    </div>
  );
}
