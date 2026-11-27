/**
 * 구버전(schemaVersion 1: 6개 스탯 1~100) 로스터·세이브를 1~20 스탯 체계로 자동 변환.
 * 옛 모드 로스터나 세이브 파일도 그대로 불러올 수 있게 하기 위한 것이며,
 * 변환 결과는 스타일·성격·출신을 반영한 추정치입니다. (정밀한 값은 로스터에서 직접 지정 권장)
 */
import type { Fighter, FighterStats, FighterTrait, HiddenStats } from '../types/game';
import { clamp20 } from '../engine/stats';

interface LegacyStats {
  striking: number;
  wrestling: number;
  grappling: number;
  cardio: number;
  chin: number;
  fightIQ: number;
}

export const isLegacyStats = (s: unknown): s is LegacyStats => !!s && typeof s === 'object' && typeof (s as LegacyStats).striking === 'number';

/** id 기반 결정적 노이즈 (-1, 0, +1) */
function noiseFn(id: string) {
  let h = 2166136261;
  for (let i = 0; i < id.length; i++) h = Math.imul(h ^ id.charCodeAt(i), 16777619);
  return (salt: number) => {
    let x = (h ^ Math.imul(salt + 1, 0x9e3779b1)) >>> 0;
    x = Math.imul(x ^ (x >>> 15), 0x2c1b3c6d) >>> 0;
    return ((x >>> 8) % 3) - 1;
  };
}

type LegacyFighter = Omit<Fighter, 'stats' | 'hiddenStats' | 'traits' | 'potential'> & { stats: LegacyStats; potential: number; hiddenStats?: unknown; traits?: FighterTrait[] };

export function convertLegacyStats(f: LegacyFighter): { stats: FighterStats; hiddenStats: HiddenStats; traits: FighterTrait[]; potential: number } {
  const n = noiseFn(f.id);
  const S = f.stats.striking / 5;
  const W = f.stats.wrestling / 5;
  const G = f.stats.grappling / 5;
  const C = f.stats.cardio / 5;
  const CH = f.stats.chin / 5;
  const IQ = f.stats.fightIQ / 5;
  const boxer = f.origin === 'CROSSOVER_BOXING';
  const wrestler = f.origin === 'CROSSOVER_WRESTLING';
  const p = f.personality;
  let i = 0;
  const v = (x: number) => clamp20(x + n(i++));

  const stats: FighterStats = {
    striking: {
      boxing: v(S + (boxer ? 1 : 0)),
      combinations: v(S - 0.5),
      kicking: boxer ? v(3) : v(S - (f.style === 'STRIKER' ? 0.5 : 1.5)),
      bodyWork: v(S - 1.5 + (boxer ? 2 : 0)),
      clinchStriking: v((S + W) / 2 - 0.5),
      groundAndPound: boxer ? v(4) : v((S + W) / 2 - 1),
      punchPower: v(S - 0.5),
      kickPower: boxer ? v(4) : v(S - 1),
      headMovement: v((S + IQ) / 2 - 1 + (boxer ? 2 : 0)),
      blocking: v((S + IQ) / 2 - 1),
      counterStriking: v((S + IQ) / 2 - 1.5 + (boxer ? 1.5 : 0)),
    },
    grappling: {
      takedownOffense: v(W),
      takedownDefense: boxer ? v(W) : v(W * 0.6 + S * 0.2 + IQ * 0.2),
      chainWrestling: v(W - 1),
      clinchControl: v(W * 0.7 + G * 0.3),
      cageEscape: v((W + G) / 2 - 0.5),
      topControl: v(W * 0.6 + G * 0.4),
      guardPassing: v(G * 0.6 + W * 0.4 - 0.5),
      guardPlay: v(G),
      scrambling: v((W + G) / 2),
      submissionOffense: v(G - 0.5),
      submissionDefense: boxer ? v(G) : v(G * 0.7 + W * 0.2 + IQ * 0.1),
    },
    mental: {
      aggression: v(11 + (p === 'TRASH_TALKER' || p === 'VILLAIN' ? 3 : 0) + (f.style === 'STRIKER' ? 2 : 0) - (p === 'VETERAN' ? 2 : 0)),
      composure: v(IQ * 0.6 + 4 + (p === 'VETERAN' ? 2 : p === 'GENTLEMAN' ? 1 : 0)),
      fightIQ: v(IQ),
      distanceControl: v((S + IQ) / 2 - 1),
      heart: v(CH * 0.5 + 7),
      adaptability: v(IQ - 1),
      killerInstinct: v(S * 0.5 + 6),
      paceControl: v((C + IQ) / 2 - 1),
      discipline: v(IQ - 1 + (p === 'GENTLEMAN' ? 2 : p === 'VILLAIN' ? -3 : 0)),
      feinting: v((S + IQ) / 2 - 2),
      showmanship: v(p === 'TRASH_TALKER' ? 16 : p === 'VILLAIN' ? 14 : p === 'GENTLEMAN' ? 8 : 7),
    },
    physical: {
      footwork: v((S + C) / 2 - 1),
      handSpeed: v(S - 1),
      explosiveness: v((S + W) / 2),
      strength: v(W * 0.6 + 5),
      cardio: v(C),
      chin: v(CH),
      bodyDurability: v((CH + C) / 2 - 1),
      legDurability: v(CH - 1),
      flexibility: v(G * 0.5 + 5),
      weightCut: v(p === 'VILLAIN' ? 9 : 13),
      naturalFitness: v(12 + (f.age < 28 ? 2 : f.age > 32 ? -2 : 0)),
    },
  };

  const hiddenStats: HiddenStats = {
    consistency: v(12 + (p === 'VETERAN' ? 3 : 0)),
    importantMatches: v(11 + (f.rank !== null && f.rank <= 3 ? 3 : 0)),
    injuryProneness: v(8),
    dirtiness: v(p === 'VILLAIN' ? 14 : 5),
    mmaTranslation: v(boxer || wrestler ? 13 : 12),
    ambition: v(p === 'TRASH_TALKER' ? 15 : f.age <= 26 ? 14 : 11),
  };

  const traits: FighterTrait[] = [];
  const pick = n(99) + 1; // 0,1,2
  if (f.style === 'STRIKER') traits.push((['CALF_KICK_SPECIALIST', 'COUNTER_SNIPER', 'FIRST_ROUND_BLITZ'] as const)[pick]);
  if (f.style === 'WRESTLER') traits.push(pick === 0 ? 'CLINCH_MAULER' : 'LEVEL_CHANGE_OVERHAND');
  if (f.style === 'BJJ_SPECIALIST' && pick !== 2) traits.push('LEG_LOCK_HUNTER');
  if ((p === 'TRASH_TALKER' || p === 'VILLAIN') && f.style === 'STRIKER') traits.push('BRAWL_WHEN_TIRED');

  return { stats, hiddenStats, traits: [...new Set(traits)], potential: clamp20(f.potential / 5) };
}

/** 구버전 선수 하나를 새 스키마로 */
export function upgradeLegacyFighter(raw: unknown): Fighter {
  const f = raw as LegacyFighter & { scouting: { isScouted: boolean; scoutingCost: number } };
  if (!isLegacyStats(f.stats)) return raw as Fighter;
  const { stats, hiddenStats, traits, potential } = convertLegacyStats(f);
  return {
    ...(f as unknown as Fighter),
    stats,
    hiddenStats,
    traits: f.traits ?? traits,
    potential,
    scouting: { isScouted: f.scouting?.isScouted ?? true, scoutingCost: f.scouting?.scoutingCost ?? 0 },
  };
}
