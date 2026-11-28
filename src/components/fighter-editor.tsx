'use client';

import { useState } from 'react';
import { Pencil, Save, UserPlus, X } from 'lucide-react';
import type { FighterOrigin, FighterTrait, FightingStyle, HiddenStatKey, Personality, SpecialistTag, StatKey, WeightClass } from '@/types/game';
import { adjacentClass, WEIGHT_CLASSES, weightClassLabel } from '@/game/weightClass';
import { useGameStore } from '@/store/gameStore';
import { Button } from '@/components/ui/button';
import { Input, NativeSelect } from '@/components/ui/input';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { cn } from '@/lib/utils';
import { AREA_KO, HIDDEN_KEYS, HIDDEN_KO, overallRating, SPECIALIST_INFO, SPECIALIST_TAGS, STAT_AREAS, STAT_GROUPS, STAT_KO, STAT_MAX, STAT_NORMAL_MAX, statCap, TRAIT_KO, TRAITS } from '@/engine/stats';
import { draftOf, presetDraft, PRESET_INFO, type CreatorPreset, type FighterDraft } from '@/game/editor';
import { ORIGIN_KO, PERSONALITY_KO, Stat20, stat20Class, STYLE_KO } from './fighter-bits';

const STYLES = Object.keys(STYLE_KO) as FightingStyle[];
const PERSONALITIES = Object.keys(PERSONALITY_KO) as Personality[];
const ORIGINS = Object.keys(ORIGIN_KO) as FighterOrigin[];

/** 숫자 입력 (1~20 능력치용 작은 칸, 스페셜리스트 핵심 스탯은 1~25) */
function NumCell({ label, value, onChange, min = 1, max = 20, wide = false, stat = false }: { label: string; value: number; onChange: (v: number) => void; min?: number; max?: number; wide?: boolean; stat?: boolean }) {
  const isStat = stat || max === STAT_NORMAL_MAX;
  return (
    <label className={cn('flex items-center justify-between gap-2 text-xs', wide && 'col-span-2')} title={max === STAT_MAX ? '스페셜리스트 핵심 스탯: 21~25 초월 등급까지 가능' : undefined}>
      <span className={cn('truncate', max === STAT_MAX ? 'text-amber-200' : 'text-muted-foreground')}>
        {label}
        {max === STAT_MAX && <span className="ml-0.5 text-[10px]">★</span>}
      </span>
      <input
        type="number"
        min={min}
        max={max}
        value={value}
        onChange={(e) => onChange(Number(e.target.value))}
        className={cn('h-7 rounded border border-input bg-transparent px-1.5 text-right text-xs tabular outline-none focus-visible:ring-2 focus-visible:ring-ring', max > 1000 ? 'w-28' : 'w-14', isStat && stat20Class(value), value > STAT_NORMAL_MAX && 'border-amber-300/60 bg-violet-500/10')}
      />
    </label>
  );
}

function Field({ label, children, className }: { label: string; children: React.ReactNode; className?: string }) {
  return (
    <label className={cn('space-y-1 text-xs', className)}>
      <span className="text-muted-foreground">{label}</span>
      {children}
    </label>
  );
}

/** 선수 편집 폼 (인게임 에디터 · 신규 파이터 생성기 공용) */
export function FighterEditorForm({ draft, onChange, classSelect = true }: { draft: FighterDraft; onChange: (d: FighterDraft) => void; classSelect?: boolean }) {
  const set = <K extends keyof FighterDraft>(k: K, v: FighterDraft[K]) => onChange({ ...draft, [k]: v });
  const setStat = (area: keyof FighterDraft['stats'], k: StatKey, v: number) => onChange({ ...draft, stats: { ...draft.stats, [area]: { ...draft.stats[area], [k]: v } } });
  const setHidden = (k: HiddenStatKey, v: number) => onChange({ ...draft, hiddenStats: { ...draft.hiddenStats, [k]: v } });
  const toggleTrait = (t: FighterTrait) => set('traits', draft.traits.includes(t) ? draft.traits.filter((x) => x !== t) : [...draft.traits, t]);
  const ovr = overallRating(draft.stats);
  return (
    <div className="space-y-4">
      <div className="grid gap-2 sm:grid-cols-4">
        <Field label="한글 이름">
          <Input value={draft.nameKo} onChange={(e) => set('nameKo', e.target.value)} placeholder="예: 김태양" />
        </Field>
        <Field label="영문 이름">
          <Input value={draft.name} onChange={(e) => set('name', e.target.value)} placeholder="Kim Tae-yang" />
        </Field>
        <Field label="별명">
          <Input value={draft.nickname} onChange={(e) => set('nickname', e.target.value)} placeholder="The Storm" />
        </Field>
        <Field label="국적 (3자리 코드)">
          <Input value={draft.nationality} maxLength={3} onChange={(e) => set('nationality', e.target.value.toUpperCase())} />
        </Field>
        {classSelect && (
        <Field label="체급">
          <NativeSelect value={draft.weightClass ?? 'LIGHTWEIGHT'} onChange={(e) => set('weightClass', e.target.value as WeightClass)}>
            {WEIGHT_CLASSES.map((x) => (
              <option key={x} value={x}>
                {weightClassLabel(x)}
              </option>
            ))}
          </NativeSelect>
        </Field>
        )}
        <Field label="스타일">
          <NativeSelect value={draft.style} onChange={(e) => set('style', e.target.value as FightingStyle)}>
            {STYLES.map((x) => (
              <option key={x} value={x}>
                {STYLE_KO[x]}
              </option>
            ))}
          </NativeSelect>
        </Field>
        <Field label="성격">
          <NativeSelect value={draft.personality} onChange={(e) => set('personality', e.target.value as Personality)}>
            {PERSONALITIES.map((x) => (
              <option key={x} value={x}>
                {PERSONALITY_KO[x]}
              </option>
            ))}
          </NativeSelect>
        </Field>
        <Field label="스페셜리스트 (초월 21~25)">
          <NativeSelect value={draft.specialistTag ?? ''} onChange={(e) => set('specialistTag', (e.target.value || undefined) as SpecialistTag | undefined)}>
            <option value="">없음 (일반 1~20)</option>
            {SPECIALIST_TAGS.map((x) => (
              <option key={x} value={x}>
                {SPECIALIST_INFO[x].ko}
              </option>
            ))}
          </NativeSelect>
        </Field>
        <Field label="출신">
          <NativeSelect value={draft.origin} onChange={(e) => set('origin', e.target.value as FighterOrigin)}>
            {ORIGINS.map((x) => (
              <option key={x} value={x}>
                {ORIGIN_KO[x]}
              </option>
            ))}
          </NativeSelect>
        </Field>
        <div className="rounded-md border bg-background/40 px-3 py-1.5 text-xs">
          <div className="text-muted-foreground">종합 (실시간)</div>
          <div className="text-lg">
            <Stat20 v={ovr} />
          </div>
        </div>
      </div>

      <div className="grid gap-x-4 gap-y-1.5 rounded-lg border bg-background/30 p-3 sm:grid-cols-4">
        <NumCell label="나이" value={draft.age} min={18} max={50} onChange={(v) => set('age', v)} />
        <NumCell label="인기도" value={draft.popularity} min={1} max={100} onChange={(v) => set('popularity', v)} />
        <NumCell label="사기" value={draft.morale} min={0} max={100} onChange={(v) => set('morale', v)} />
        <NumCell label="잠재력" value={draft.potential} onChange={(v) => set('potential', v)} />
        <NumCell label="키 (cm)" value={draft.heightCm} min={150} max={215} onChange={(v) => set('heightCm', v)} />
        <NumCell label="리치 (cm)" value={draft.reachCm} min={150} max={230} onChange={(v) => set('reachCm', v)} />
        <NumCell label="승" value={draft.wins} min={0} max={99} onChange={(v) => set('wins', v)} />
        <NumCell label="패" value={draft.losses} min={0} max={99} onChange={(v) => set('losses', v)} />
      </div>

      <div className="grid gap-x-4 gap-y-1.5 rounded-lg border bg-background/30 p-3 sm:grid-cols-3">
        <h4 className="text-xs font-semibold uppercase text-muted-foreground sm:col-span-3">계약 조건</h4>
        <NumCell label="파이트머니 ($)" value={draft.fightMoney} min={0} max={10_000_000} onChange={(v) => set('fightMoney', v)} />
        <NumCell label="승리 수당 ($)" value={draft.winBonus} min={0} max={10_000_000} onChange={(v) => set('winBonus', v)} />
        <NumCell label="잔여 경기" value={draft.fightsRemaining} min={0} max={12} onChange={(v) => set('fightsRemaining', v)} />
      </div>

      <div className="grid grid-cols-2 gap-x-5 gap-y-3 rounded-lg border bg-background/30 p-3 lg:grid-cols-4">
        {STAT_AREAS.map((area) => (
          <div key={area} className="space-y-1">
            <h4 className="text-xs font-semibold uppercase text-muted-foreground">{AREA_KO[area]}</h4>
            {STAT_GROUPS[area].map((k) => (
              <NumCell key={k} stat label={STAT_KO[k]} max={statCap(draft.specialistTag, k)} value={(draft.stats[area] as unknown as Record<string, number>)[k]} onChange={(v) => setStat(area, k, v)} />
            ))}
          </div>
        ))}
      </div>

      <div className="grid gap-4 md:grid-cols-2">
        <div className="space-y-1 rounded-lg border bg-background/30 p-3">
          <h4 className="text-xs font-semibold uppercase text-muted-foreground">히든 능력치</h4>
          {HIDDEN_KEYS.map((k) => (
            <NumCell key={k} label={HIDDEN_KO[k]} value={draft.hiddenStats[k]} onChange={(v) => setHidden(k, v)} />
          ))}
        </div>
        <div className="space-y-2 rounded-lg border bg-background/30 p-3">
          <h4 className="text-xs font-semibold uppercase text-muted-foreground">선호 플레이 (Traits)</h4>
          <div className="flex flex-wrap gap-1.5">
            {TRAITS.map((t) => (
              <button
                key={t}
                type="button"
                title={TRAIT_KO[t].desc}
                onClick={() => toggleTrait(t)}
                className={cn('rounded-full border px-2.5 py-1 text-[11px] transition-colors', draft.traits.includes(t) ? 'border-primary bg-primary/20 text-primary' : 'text-muted-foreground hover:bg-secondary')}
              >
                {TRAIT_KO[t].name}
              </button>
            ))}
          </div>
          <Field label="소개">
            <textarea value={draft.bio} onChange={(e) => set('bio', e.target.value)} rows={3} className="w-full rounded-md border border-input bg-transparent px-2 py-1.5 text-xs outline-none focus-visible:ring-2 focus-visible:ring-ring" />
          </Field>
        </div>
      </div>
    </div>
  );
}

/** 선수 상세 모달 안의 [인게임 에디터] */
export function InGameEditor({ fighterId, onClose }: { fighterId: string; onClose: () => void }) {
  const f = useGameStore((s) => s.game!.fighters[fighterId]);
  const save = useGameStore((s) => s.editFighter);
  const [draft, setDraft] = useState<FighterDraft>(() => draftOf(f));
  return (
    <div className="mt-4 space-y-3 rounded-lg border border-violet-400/40 bg-violet-500/5 p-3">
      <div className="flex items-center gap-2">
        <Pencil className="size-4 text-violet-300" />
        <b className="text-sm">인게임 에디터</b>
        <span className="text-xs text-muted-foreground">저장하면 바로 게임에 반영됩니다 (능력치 1~20, 스페셜리스트 핵심 스탯 ★ 1~25, 히든 1~20)</span>
        <div className="ml-auto flex gap-1">
          <Button size="sm" variant="ghost" onClick={onClose}>
            <X /> 취소
          </Button>
          <Button size="sm" onClick={() => save(fighterId, draft) && onClose()}>
            <Save /> 저장
          </Button>
        </div>
      </div>
      <WeightClassMoveRow fighterId={fighterId} />
      <FighterEditorForm draft={draft} onChange={setDraft} classSelect={false} />
    </div>
  );
}

/** 인게임 에디터: 현재 체급 + 인접 체급 이동 (랭킹 재배치·월장 보정 포함) */
function WeightClassMoveRow({ fighterId }: { fighterId: string }) {
  const game = useGameStore((s) => s.game!);
  const change = useGameStore((s) => s.changeWeightClass);
  const f = game.fighters[fighterId];
  const booked = game.upcomingEvents.some((e) => e.bouts.some((b) => b.status !== 'CANCELLED' && (b.fighterAId === f.id || b.fighterBId === f.id)));
  const targets = (['DOWN', 'UP'] as const).map((d) => ({ d, wc: adjacentClass(f.weightClass, d) })).filter((x): x is { d: 'DOWN' | 'UP'; wc: WeightClass } => !!x.wc);
  return (
    <div className="flex flex-wrap items-center gap-2 rounded-md border bg-background/40 px-3 py-2 text-xs">
      <span className="text-muted-foreground">체급</span>
      <b>{weightClassLabel(f.weightClass)}</b>
      {(f.titles ?? []).length > 0 && <span className="text-amber-300">벨트 {(f.titles ?? []).map((t) => weightClassLabel(t)).join(' · ')}</span>}
      <span className="ml-auto flex flex-wrap gap-1">
        {targets.map(({ d, wc }) => (
          <Button key={wc} size="sm" variant="outline" disabled={booked} onClick={() => change(f.id, wc)} title={booked ? '대회에 잡힌 경기를 마친 뒤 옮길 수 있습니다' : '인접 체급으로 즉시 이동 (랭킹 재배치)'}>
            {d === 'UP' ? '▲ 월장' : '▼ 하향'} → {weightClassLabel(wc)}
          </Button>
        ))}
      </span>
    </div>
  );
}

const PRESETS = Object.keys(PRESET_INFO) as CreatorPreset[];

/** 로스터 화면 [+ 신규 파이터 생성] */
export function FighterCreatorDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
  const create = useGameStore((s) => s.createFighter);
  const selectFighter = useGameStore((s) => s.selectFighter);
  const [preset, setPreset] = useState<CreatorPreset>('PROSPECT');
  const [draft, setDraft] = useState<FighterDraft>(() => presetDraft('PROSPECT'));
  const [dest, setDest] = useState<'ROSTER' | 'FA'>('ROSTER');
  const applyPreset = (p: CreatorPreset) => {
    setPreset(p);
    setDraft((d) => ({ ...presetDraft(p), name: d.name, nameKo: d.nameKo, nickname: d.nickname }));
  };
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-5xl">
        <DialogTitle className="flex items-center gap-2 text-lg font-bold">
          <UserPlus className="size-5" /> 신규 파이터 생성
        </DialogTitle>
        <DialogDescription className="text-xs text-muted-foreground">프리셋으로 시작한 뒤 능력치를 고치고, 로스터(바로 소속) 또는 FA 풀(영입 대상)로 보냅니다.</DialogDescription>
        <div className="mt-2 flex flex-wrap gap-2">
          {PRESETS.map((p) => (
            <button
              key={p}
              type="button"
              onClick={() => applyPreset(p)}
              className={cn('rounded-lg border px-3 py-2 text-left transition-colors', preset === p ? 'border-primary bg-primary/15' : 'hover:bg-secondary')}
            >
              <div className="text-sm font-semibold">{PRESET_INFO[p].name}</div>
              <div className="text-[11px] text-muted-foreground">{PRESET_INFO[p].desc}</div>
            </button>
          ))}
        </div>
        <div className="mt-3 max-h-[60vh] overflow-y-auto pr-1">
          <FighterEditorForm draft={draft} onChange={setDraft} />
        </div>
        <div className="mt-3 flex flex-wrap items-center gap-3 border-t pt-3">
          <span className="text-xs text-muted-foreground">투입할 곳</span>
          <div className="flex overflow-hidden rounded-full border text-xs">
            {(['ROSTER', 'FA'] as const).map((d) => (
              <button key={d} type="button" onClick={() => setDest(d)} className={cn('px-3 py-1', dest === d ? 'bg-secondary font-semibold' : 'text-muted-foreground')}>
                {d === 'ROSTER' ? '로스터 (바로 소속)' : 'FA 풀 (영입 대상)'}
              </button>
            ))}
          </div>
          <Button
            className="ml-auto"
            onClick={() => {
              const id = create(draft, dest);
              if (id) {
                onOpenChange(false);
                setDraft(presetDraft(preset));
                selectFighter(id);
              }
            }}
          >
            <UserPlus /> 생성
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
