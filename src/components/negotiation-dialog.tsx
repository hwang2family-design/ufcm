'use client';

import { useMemo, useState } from 'react';
import { Handshake } from 'lucide-react';
import type { Fighter, GameState } from '@/types/game';
import { useGameStore } from '@/store/gameStore';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Progress } from '@/components/ui/progress';
import { cn } from '@/lib/utils';
import { rankLabel, usd } from '@/game/core';
import { canNegotiate, NEGOTIATION_CONFIG, negotiationAsk, negotiationSatisfaction, type NegotiationMode, type NegotiationOffer } from '@/game/negotiation';
import { staffOf } from '@/game/staff';

/** 실시간 계약 협상 테이블 (재계약·FA 영입) */
export function NegotiationDialog() {
  const table = useGameStore((s) => s.negotiationTable);
  const close = useGameStore((s) => s.closeNegotiation);
  const game = useGameStore((s) => s.game);
  const f = table && game ? game.fighters[table.fighterId] : null;
  return (
    <Dialog open={Boolean(f)} onOpenChange={(o) => !o && close()}>
      <DialogContent className="max-w-3xl">{f && game && table && <Table key={`${f.id}:${table.mode}`} game={game} f={f} mode={table.mode} />}</DialogContent>
    </Dialog>
  );
}

function Table({ game, f, mode }: { game: GameState; f: Fighter; mode: NegotiationMode }) {
  const submit = useGameStore((s) => s.submitOffer);
  const close = useGameStore((s) => s.closeNegotiation);
  const ask = useMemo(() => negotiationAsk(game, f, mode), [game, f, mode]);
  const [offer, setOffer] = useState<NegotiationOffer>(() => ({ ...ask, fightMoney: Math.round((ask.fightMoney * 0.9) / 1000) * 1000, winBonus: Math.round((ask.winBonus * 0.9) / 1000) * 1000 }));
  const [result, setResult] = useState<{ accepted: boolean; ended: boolean; message: string } | null>(null);
  const sat = negotiationSatisfaction(game, f, offer, mode);
  const blocked = canNegotiate(game, f, mode);
  const cbo = staffOf(game, 'CBO');
  const attempts = f.negotiation?.attempts ?? 0;
  const set = (k: keyof NegotiationOffer, v: number) => setOffer((o) => ({ ...o, [k]: v }));
  const fmMax = Math.max(ask.fightMoney * 1.6, 20_000);
  const wbMax = Math.max(ask.winBonus * 1.6, 20_000);
  const step = (max: number) => (max > 400_000 ? 5000 : 1000);
  const tone = sat.gauge >= 70 ? 'bg-success' : sat.gauge >= 40 ? 'bg-amber-400' : 'bg-red-500';

  return (
    <div className="space-y-4">
      <div>
        <DialogTitle className="flex items-center gap-2 text-xl font-bold">
          <Handshake className="size-5 text-primary" /> 협상 테이블: {f.nameKo}
        </DialogTitle>
        <DialogDescription className="text-xs text-muted-foreground">
          {mode === 'RENEWAL' ? '재계약' : `FA 영입 (서명 보너스 ${usd(f.contract.signingBonus)})`} · {rankLabel(f.rank)} · {f.record.wins}-{f.record.losses}
          {f.record.streak >= 2 ? ` · ${f.record.streak}연승` : ''} · 야망 {f.hiddenStats.ambition} · 사기 {Math.round(f.morale)}
          {cbo ? ` · CBO ${cbo.nameKo} 배석` : ' · CBO 없음'}
        </DialogDescription>
      </div>

      <div className="grid gap-4 md:grid-cols-[1fr_220px]">
        <div className="space-y-3">
          <Slider label="기본 파이트머니" value={offer.fightMoney} min={Math.round(ask.fightMoney * 0.5)} max={fmMax} step={step(fmMax)} ask={ask.fightMoney} fmt={usd} onChange={(v) => set('fightMoney', v)} />
          <Slider label="승리 수당" value={offer.winBonus} min={Math.round(ask.winBonus * 0.4)} max={wbMax} step={step(wbMax)} ask={ask.winBonus} fmt={usd} onChange={(v) => set('winBonus', v)} />
          <Slider label="PPV 수당" value={offer.ppvSharePercent} min={0} max={Math.max(10, ask.ppvSharePercent + 5)} step={1} ask={ask.ppvSharePercent} fmt={(v) => `${v}%`} onChange={(v) => set('ppvSharePercent', v)} />
          <Slider label="메인 카드 출전 보장" value={offer.mainCardGuarantee} min={0} max={NEGOTIATION_CONFIG.maxGuarantee} step={1} ask={ask.mainCardGuarantee} fmt={(v) => `${v}경기`} onChange={(v) => set('mainCardGuarantee', v)} />
          <p className="text-[11px] text-muted-foreground">메인 카드 보장을 받은 선수를 프릴림에 넣으면 사기가 떨어지고 에이전트가 항의합니다.</p>
        </div>
        <div className="space-y-2 rounded-md border bg-background/40 p-3">
          <div className="text-xs text-muted-foreground">선수 만족도 (타결 확률)</div>
          <div className="text-4xl font-black tabular">{sat.gauge}%</div>
          <Progress value={sat.gauge} className="h-2.5" indicatorClassName={tone} />
          <ul className="space-y-0.5 text-[11px] text-muted-foreground">
            {sat.notes.map((n) => (
              <li key={n}>· {n}</li>
            ))}
          </ul>
          <div className="pt-1 text-[11px] text-muted-foreground">
            결렬 {attempts}/{NEGOTIATION_CONFIG.maxAttempts} · {NEGOTIATION_CONFIG.maxAttempts}번 결렬되면 {mode === 'RENEWAL' ? 'FA 시장으로 떠남' : `${NEGOTIATION_CONFIG.faLockWeeks}주 협상 거부`}
          </div>
        </div>
      </div>

      {result && <p className={cn('rounded-md px-3 py-2 text-sm', result.accepted ? 'bg-success/10 text-success' : 'bg-red-500/10 text-red-300')}>{result.message}</p>}
      {blocked && !result?.ended && <p className="text-sm text-warning">{blocked}</p>}

      <div className="flex flex-wrap items-center gap-2">
        <Button variant="ghost" size="sm" onClick={() => setOffer(ask)}>
          요구 조건 그대로
        </Button>
        <span className="text-xs text-muted-foreground">
          요구: {usd(ask.fightMoney)} / {usd(ask.winBonus)} / PPV {ask.ppvSharePercent}% / 보장 {ask.mainCardGuarantee}경기
        </span>
        <div className="ml-auto flex gap-2">
          {result?.ended ? (
            <Button onClick={close}>닫기</Button>
          ) : (
            <>
              <Button variant="ghost" onClick={close}>
                나중에
              </Button>
              <Button disabled={Boolean(blocked)} onClick={() => setResult(submit(offer))}>
                <Handshake /> 이 조건으로 제시
              </Button>
            </>
          )}
        </div>
      </div>
    </div>
  );
}

function Slider({ label, value, min, max, step, ask, fmt, onChange }: { label: string; value: number; min: number; max: number; step: number; ask: number; fmt: (v: number) => string; onChange: (v: number) => void }) {
  const pct = max > min ? ((ask - min) / (max - min)) * 100 : 0;
  return (
    <label className="block space-y-1">
      <div className="flex justify-between text-sm">
        <span>{label}</span>
        <span className={cn('font-semibold tabular', value < ask ? 'text-amber-300' : value > ask ? 'text-success' : '')}>{fmt(value)}</span>
      </div>
      <div className="relative">
        <input type="range" min={min} max={max} step={step} value={value} onChange={(e) => onChange(Number(e.target.value))} className="w-full accent-primary" />
        <span className="pointer-events-none absolute -top-1 h-4 w-0.5 bg-sky-400" style={{ left: `calc(${pct}% )` }} title="요구 조건" />
      </div>
      <div className="flex justify-between text-[10px] text-muted-foreground">
        <span>{fmt(min)}</span>
        <span className="text-sky-300">요구 {fmt(ask)}</span>
        <span>{fmt(max)}</span>
      </div>
    </label>
  );
}
