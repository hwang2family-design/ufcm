'use client';

import { useState } from 'react';
import { Briefcase, UserMinus, UserPlus } from 'lucide-react';
import type { StaffAttributes, StaffMember, StaffRole } from '@/types/game';
import { useGameStore } from '@/store/gameStore';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { cn } from '@/lib/utils';
import { usd } from '@/game/core';
import { ATTR_KO, KEY_ATTR, STAFF_CONFIG, STAFF_ROLE_KO, STAFF_ROLES, staffEffects, weeklyStaffCost } from '@/game/staff';

/** 보직별 효과 요약 (이 스태프 한 명이 맡았을 때) */
function effectLines(role: StaffRole, m: StaffMember): string[] {
  const e = staffEffects({ staff: [m] });
  switch (role) {
    case 'CBO':
      return [`재계약 요구액 -${Math.round(e.contractDiscount * 100)}%`, `스폰서 수익 +${Math.round(e.sponsorBonus * 100)}%`, `절충안 성사 +${Math.round(e.counterBonus * 100)}%p`];
    case 'PI_DIRECTOR':
      return [`훈련 성장 x${e.growthMult.toFixed(2)}`, `부상 회복 -${Math.round(e.recoveryCut * 100)}%`];
    case 'HEAD_SCOUT':
      return [`스카우팅 비용 -${Math.round(e.scoutDiscount * 100)}%`, `유망주 능력 +${e.prospectBonus}`, ...(e.extraProspect ? ['시즌마다 유망주 +1명'] : [])];
    case 'MATCHMAKER':
      return [`분석 시뮬레이션 ${e.analysisSamples}회`, `추천 탐색 ${e.searchWidth}명`, `위기 대응 ${m.attributes.crisisManagement}`];
  }
}

function AttrBars({ a, role }: { a: StaffAttributes; role: StaffRole }) {
  return (
    <div className="grid grid-cols-2 gap-x-4 gap-y-1">
      {(Object.keys(ATTR_KO) as Array<keyof StaffAttributes>).map((k) => {
        const key = KEY_ATTR[role].includes(k);
        const v = a[k];
        return (
          <div key={k} className="flex items-center gap-2 text-xs">
            <span className={cn('w-16 shrink-0', key ? 'font-semibold text-foreground' : 'text-muted-foreground')}>{ATTR_KO[k]}</span>
            <div className="h-1.5 flex-1 overflow-hidden rounded bg-secondary">
              <div className={cn('h-full', v >= 16 ? 'bg-success' : v >= 11 ? 'bg-sky-400' : v >= 6 ? 'bg-warning' : 'bg-destructive')} style={{ width: `${(v / 20) * 100}%` }} />
            </div>
            <span className={cn('w-5 text-right tabular', key && 'font-bold')}>{v}</span>
          </div>
        );
      })}
    </div>
  );
}

export function StaffScreen() {
  const game = useGameStore((s) => s.game)!;
  const hire = useGameStore((s) => s.hireStaff);
  const fire = useGameStore((s) => s.fireStaff);
  const setAutoDelegate = useGameStore((s) => s.setAutoDelegate);
  const [confirmFire, setConfirmFire] = useState<string | null>(null);
  const cost = weeklyStaffCost(game);
  const delegate = game.staffSettings?.autoDelegateUnrankedRenewals ?? false;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end gap-3">
        <div>
          <h1 className="flex items-center gap-2 text-lg font-bold">
            <Briefcase className="size-5" /> 스태프 / 워룸
          </h1>
          <p className="text-xs text-muted-foreground">
            보직당 1명. 능력치(1~20)가 협상·육성·스카우팅·매치메이킹 로직에 그대로 반영됩니다. 고용 시 계약금은 주급 {STAFF_CONFIG.signingWeeks}주분, 해고 위약금은 남은 계약(최대 {STAFF_CONFIG.severanceWeeks}주분)입니다.
          </p>
        </div>
        <div className="ml-auto text-right text-sm">
          <div className="text-[11px] text-muted-foreground">스태프 주급 합계</div>
          <div className="font-bold tabular">
            {usd(cost)} / 주 <span className="text-xs font-normal text-muted-foreground">(연 {usd(cost * 52)})</span>
          </div>
        </div>
      </div>

      <div className="grid gap-4 xl:grid-cols-2">
        {STAFF_ROLES.map((role) => {
          const cur = game.staff.find((x) => x.role === role);
          const pool = game.staffPool.filter((x) => x.role === role).sort((a, b) => b.weeklySalary - a.weeklySalary);
          return (
            <Card key={role}>
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  {STAFF_ROLE_KO[role].name}
                  {!cur && <Badge variant="outline">공석</Badge>}
                </CardTitle>
                <CardDescription>{STAFF_ROLE_KO[role].desc}</CardDescription>
              </CardHeader>
              <CardContent className="space-y-4">
                {cur ? (
                  <div className="rounded-md border border-primary/40 bg-primary/5 p-3">
                    <div className="flex flex-wrap items-start gap-2">
                      <div>
                        <div className="font-bold">
                          {cur.nameKo} <span className="text-xs font-normal text-muted-foreground">{cur.name}</span>
                        </div>
                        <div className="text-xs text-primary">{cur.archetype}</div>
                      </div>
                      <div className="ml-auto text-right text-xs">
                        <div className="font-semibold tabular">{usd(cur.weeklySalary)} / 주</div>
                        <div className={cn('text-muted-foreground', cur.contractWeeks <= STAFF_CONFIG.renewalNoticeWeeks && 'text-warning')}>계약 {cur.contractWeeks}주 남음</div>
                      </div>
                    </div>
                    <p className="mt-2 text-xs text-muted-foreground">{cur.bio}</p>
                    <div className="mt-3">
                      <AttrBars a={cur.attributes} role={role} />
                    </div>
                    <div className="mt-3 flex flex-wrap gap-1.5">
                      {effectLines(role, cur).map((l) => (
                        <Badge key={l} variant="success">
                          {l}
                        </Badge>
                      ))}
                    </div>
                    {role === 'CBO' && (
                      <label className="mt-3 flex cursor-pointer items-center gap-2 rounded border bg-background/50 p-2 text-sm">
                        <input type="checkbox" className="size-4 accent-[var(--primary)]" checked={delegate} onChange={(e) => setAutoDelegate(e.target.checked)} />
                        <span>
                          <b>언랭커 재계약 CBO 자동 위임</b>
                          <span className="block text-xs text-muted-foreground">랭킹 밖 선수의 재계약은 CBO가 절충안부터 시도해 알아서 마무리하고 결과만 보고합니다 (응답 불필요).</span>
                        </span>
                      </label>
                    )}
                    <div className="mt-3 flex justify-end">
                      <Button
                        size="sm"
                        variant={confirmFire === cur.id ? 'destructive' : 'ghost'}
                        onClick={() => (confirmFire === cur.id ? (fire(cur.id), setConfirmFire(null)) : setConfirmFire(cur.id))}
                        onBlur={() => setConfirmFire(null)}
                      >
                        <UserMinus /> {confirmFire === cur.id ? `정말 해고? (위약금 ${usd(cur.weeklySalary * Math.min(cur.contractWeeks, STAFF_CONFIG.severanceWeeks))})` : '해고'}
                      </Button>
                    </div>
                  </div>
                ) : (
                  <p className="rounded-md border border-dashed p-3 text-sm text-muted-foreground">
                    {role === 'MATCHMAKER' ? '매치메이커가 없으면 대표가 직접 분석해 추천 정확도가 낮아집니다.' : '이 보직이 비어 있어 관련 보너스가 없습니다.'}
                  </p>
                )}

                <div className="space-y-2">
                  <div className="text-xs font-semibold text-muted-foreground">고용 가능 후보</div>
                  {pool.map((c) => {
                    const fee = c.weeklySalary * STAFF_CONFIG.signingWeeks;
                    return (
                      <div key={c.id} className="flex flex-wrap items-center gap-3 rounded-md border p-2.5">
                        <div className="min-w-0 flex-1">
                          <div className="text-sm font-semibold">
                            {c.nameKo} <span className="text-xs font-normal text-muted-foreground">· {c.archetype}</span>
                          </div>
                          <div className="mt-0.5 flex flex-wrap gap-x-3 text-[11px] text-muted-foreground">
                            {KEY_ATTR[role].map((k) => (
                              <span key={k}>
                                {ATTR_KO[k]} <b className="text-foreground tabular">{c.attributes[k]}</b>
                              </span>
                            ))}
                            <span className="text-success">{effectLines(role, c).slice(0, 2).join(' · ')}</span>
                          </div>
                        </div>
                        <div className="text-right text-xs tabular">
                          <div className="font-semibold">{usd(c.weeklySalary)} / 주</div>
                          <div className="text-muted-foreground">계약금 {usd(fee)}</div>
                        </div>
                        <Button size="sm" variant={cur ? 'outline' : 'default'} disabled={game.promotion.funds < fee} onClick={() => hire(c.id)}>
                          <UserPlus /> {cur ? '교체 고용' : '고용'}
                        </Button>
                      </div>
                    );
                  })}
                </div>
              </CardContent>
            </Card>
          );
        })}
      </div>
    </div>
  );
}
