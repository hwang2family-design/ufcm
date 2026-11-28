/**
 * FM식 인게임 에디터 & 신규 파이터 생성기
 * - 기존 선수: 이름·국적·나이·인기도·사기·44개 능력치·히든 6종·선호 플레이·계약 조건을 즉시 수정
 * - 신규 선수: 원클릭 프리셋(타격 스페셜리스트·다게스탄 레슬러·주짓수 마스터·올라운더 유망주)으로 시작해
 *   로스터(소속) 또는 FA 풀에 투입
 */
import type { Fighter, FighterStats, FighterTrait, FightingStyle, GameState, HiddenStats, ID, Personality, FighterOrigin, SpecialistTag, StatKey, WeightClass } from '../types/game';
import { ALL_STAT_KEYS, areaOf, clamp20, clampStat, HIDDEN_KEYS, overallRating, SPECIALIST_TAGS, statCap, TRAITS } from '../engine/stats';
import { clone, newId } from './core';
import { refillRankings } from './contracts';
import { isWeightClass, syncDivisions } from './weightClass';

/** 에디터에서 다루는 선수 필드 */
export interface FighterDraft {
  name: string;
  nameKo: string;
  nickname: string;
  nationality: string;
  age: number;
  style: FightingStyle;
  personality: Personality;
  origin: FighterOrigin;
  popularity: number;
  morale: number;
  potential: number;
  stats: FighterStats;
  hiddenStats: HiddenStats;
  traits: FighterTrait[];
  heightCm: number;
  reachCm: number;
  fightMoney: number;
  winBonus: number;
  fightsRemaining: number;
  wins: number;
  losses: number;
  bio: string;
  /** 체급 (없으면 라이트급) */
  weightClass?: WeightClass;
  /** 스페셜리스트 종목: 지정하면 주특기 핵심 스탯을 21~25까지 올릴 수 있음 */
  specialistTag?: SpecialistTag;
}

export type CreatorPreset = 'STRIKER' | 'DAGESTAN' | 'JIUJITSU' | 'PROSPECT';

export const PRESET_INFO: Record<CreatorPreset, { name: string; desc: string }> = {
  STRIKER: { name: '타격 스페셜리스트', desc: '복싱·킥·파워·카운터 특화, 레슬링은 평범' },
  DAGESTAN: { name: '다게스탄 레슬러', desc: '체인 레슬링·탑 컨트롤·체력 괴물, 타격은 투박' },
  JIUJITSU: { name: '주짓수 마스터', desc: '서브미션·가드·스크램블 최상급, 타격 방어는 약점' },
  PROSPECT: { name: '올라운더 유망주', desc: '22세 · 전 영역 균형 · 잠재력 높음' },
};

const flatToStats = (flat: Partial<Record<StatKey, number>>, base: number, tag?: SpecialistTag): FighterStats => {
  const stats = { striking: {}, grappling: {}, mental: {}, physical: {} } as Record<string, Record<string, number>>;
  for (const k of ALL_STAT_KEYS) stats[areaOf(k)][k] = clampStat(flat[k] ?? base, statCap(tag, k));
  return stats as unknown as FighterStats;
};

const hidden = (h: Partial<HiddenStats> = {}): HiddenStats => ({ consistency: 12, importantMatches: 12, injuryProneness: 8, dirtiness: 5, mmaTranslation: 14, ambition: 14, ...h });

/** 프리셋 → 초안 (이름은 비워 둠) */
export function presetDraft(preset: CreatorPreset): FighterDraft {
  const common = { name: '', nameKo: '', nickname: '', bio: '', wins: 10, losses: 1, origin: 'HOMEGROWN' as FighterOrigin };
  switch (preset) {
    case 'STRIKER':
      return {
        ...common,
        nationality: 'USA',
        age: 27,
        style: 'STRIKER',
        personality: 'TRASH_TALKER',
        popularity: 45,
        morale: 75,
        potential: 16,
        stats: flatToStats({ boxing: 17, combinations: 16, kicking: 15, punchPower: 17, kickPower: 14, headMovement: 14, blocking: 13, counterStriking: 16, handSpeed: 16, footwork: 15, distanceControl: 15, killerInstinct: 15, takedownOffense: 7, chainWrestling: 6, topControl: 7, guardPassing: 7, submissionOffense: 6, guardPlay: 7, showmanship: 14 }, 11),
        hiddenStats: hidden({ importantMatches: 14 }),
        traits: ['COUNTER_SNIPER', 'CALF_KICK_SPECIALIST'],
        heightCm: 180,
        reachCm: 188,
        fightMoney: 40_000,
        winBonus: 40_000,
        fightsRemaining: 4,
      };
    case 'DAGESTAN':
      return {
        ...common,
        nationality: 'RUS',
        age: 26,
        style: 'WRESTLER',
        personality: 'GENTLEMAN',
        popularity: 35,
        morale: 80,
        potential: 17,
        stats: flatToStats({ takedownOffense: 18, takedownDefense: 17, chainWrestling: 18, clinchControl: 16, topControl: 18, groundAndPound: 15, guardPassing: 15, scrambling: 15, cardio: 18, strength: 16, paceControl: 15, heart: 16, discipline: 16, kicking: 7, kickPower: 7, combinations: 8, showmanship: 5 }, 11),
        hiddenStats: hidden({ consistency: 16, dirtiness: 2, ambition: 16 }),
        traits: ['LEVEL_CHANGE_OVERHAND', 'CLINCH_MAULER'],
        heightCm: 178,
        reachCm: 180,
        fightMoney: 30_000,
        winBonus: 30_000,
        fightsRemaining: 4,
      };
    case 'JIUJITSU':
      return {
        ...common,
        nationality: 'BRA',
        age: 29,
        style: 'BJJ_SPECIALIST',
        personality: 'VETERAN',
        popularity: 40,
        morale: 75,
        potential: 16,
        stats: flatToStats({ submissionOffense: 18, submissionDefense: 17, guardPlay: 18, guardPassing: 16, scrambling: 16, topControl: 14, flexibility: 17, composure: 15, fightIQ: 15, boxing: 9, combinations: 8, punchPower: 9, headMovement: 8, blocking: 9, takedownDefense: 10 }, 11),
        hiddenStats: hidden({ consistency: 14 }),
        traits: ['LEG_LOCK_HUNTER'],
        heightCm: 177,
        reachCm: 182,
        fightMoney: 30_000,
        winBonus: 30_000,
        fightsRemaining: 4,
      };
    case 'PROSPECT':
      return {
        ...common,
        nationality: 'KOR',
        age: 22,
        style: 'ALL_ROUNDER',
        personality: 'GENTLEMAN',
        popularity: 20,
        morale: 85,
        potential: 18,
        wins: 7,
        losses: 0,
        stats: flatToStats({ fightIQ: 10, composure: 10, adaptability: 13, explosiveness: 13, cardio: 13, showmanship: 9 }, 11),
        hiddenStats: hidden({ ambition: 18, mmaTranslation: 16, consistency: 11 }),
        traits: ['FIRST_ROUND_BLITZ'],
        heightCm: 178,
        reachCm: 183,
        fightMoney: 15_000,
        winBonus: 15_000,
        fightsRemaining: 4,
      };
  }
}

/** 기존 선수 → 초안 */
export function draftOf(f: Fighter): FighterDraft {
  return {
    name: f.name,
    nameKo: f.nameKo,
    nickname: f.nickname,
    nationality: f.nationality,
    age: f.age,
    style: f.style,
    personality: f.personality,
    origin: f.origin,
    popularity: f.popularity,
    morale: f.morale,
    potential: f.potential,
    stats: structuredClone(f.stats),
    hiddenStats: { ...f.hiddenStats },
    traits: [...f.traits],
    heightCm: f.physical.heightCm,
    reachCm: f.physical.reachCm,
    fightMoney: f.contract.fightMoney,
    winBonus: f.contract.winBonus,
    fightsRemaining: f.contract.fightsRemaining,
    wins: f.record.wins,
    losses: f.record.losses,
    bio: f.bio,
    weightClass: f.weightClass,
    ...(f.specialistTag ? { specialistTag: f.specialistTag } : {}),
  };
}

const int = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, Math.round(Number.isFinite(v) ? v : lo)));

/** 초안 값 정리 (범위 밖 값 보정). 문제가 있으면 throw */
export function sanitizeDraft(d: FighterDraft): FighterDraft {
  const nameKo = d.nameKo.trim();
  if (!nameKo) throw new Error('한글 이름을 입력해 주세요');
  const tag = d.specialistTag && SPECIALIST_TAGS.includes(d.specialistTag) ? d.specialistTag : undefined;
  const stats = flatToStats(Object.fromEntries(ALL_STAT_KEYS.map((k) => [k, (d.stats[areaOf(k)] as unknown as Record<string, number>)[k]])), 10, tag);
  const hs = Object.fromEntries(HIDDEN_KEYS.map((k) => [k, clamp20(d.hiddenStats[k] ?? 10)])) as unknown as HiddenStats;
  return {
    ...d,
    name: d.name.trim() || nameKo,
    nameKo,
    nickname: d.nickname.trim(),
    nationality: (d.nationality.trim() || 'USA').toUpperCase().slice(0, 3),
    age: int(d.age, 18, 50),
    popularity: int(d.popularity, 1, 100),
    morale: int(d.morale, 0, 100),
    potential: int(d.potential, 1, 20),
    stats,
    hiddenStats: hs,
    traits: [...new Set(d.traits.filter((t) => TRAITS.includes(t)))],
    heightCm: int(d.heightCm, 150, 215),
    reachCm: int(d.reachCm, 150, 230),
    fightMoney: int(d.fightMoney, 0, 10_000_000),
    winBonus: int(d.winBonus, 0, 10_000_000),
    fightsRemaining: int(d.fightsRemaining, 0, 12),
    wins: int(d.wins, 0, 99),
    losses: int(d.losses, 0, 99),
    weightClass: isWeightClass(d.weightClass) ? d.weightClass : 'LIGHTWEIGHT',
    specialistTag: tag,
  };
}

/** 인게임 에디터 저장 */
export function applyFighterEdit(state: GameState, id: ID, draft: FighterDraft): GameState {
  if (!state.fighters[id]) throw new Error('없는 선수입니다');
  const d = sanitizeDraft(draft);
  const s = clone(state);
  const f = s.fighters[id];
  const recordDelta = { wins: d.wins - f.record.wins, losses: d.losses - f.record.losses };
  Object.assign(f, {
    name: d.name,
    nameKo: d.nameKo,
    nickname: d.nickname,
    nationality: d.nationality,
    age: d.age,
    style: d.style,
    personality: d.personality,
    origin: d.origin,
    popularity: d.popularity,
    morale: d.morale,
    potential: Math.max(d.potential, Math.ceil(overallRating(d.stats))),
    stats: d.stats,
    hiddenStats: d.hiddenStats,
    traits: d.traits,
    bio: d.bio,
    edited: true,
  });
  if (d.specialistTag) f.specialistTag = d.specialistTag;
  else delete f.specialistTag;
  f.physical = { ...f.physical, heightCm: d.heightCm, reachCm: d.reachCm };
  f.contract = { ...f.contract, fightMoney: d.fightMoney, winBonus: d.winBonus, fightsRemaining: d.fightsRemaining };
  // 에디터 체급 변경: 인접 여부와 관계없이 바로 옮기고 벨트·랭킹은 정리 (경기 일정이 잡힌 선수는 불가)
  if (d.weightClass && d.weightClass !== f.weightClass) {
    if (s.upcomingEvents.some((e) => e.bouts.some((b) => b.status !== 'CANCELLED' && (b.fighterAId === f.id || b.fighterBId === f.id)))) throw new Error('대회에 잡힌 선수는 체급을 바꿀 수 없습니다');
    const from = f.weightClass;
    f.titles = (f.titles ?? []).filter((t) => t !== from);
    f.weightClass = d.weightClass;
    f.rank = (f.titles ?? []).includes(d.weightClass) ? 0 : null;
    if (f.status !== 'FREE_AGENT' && f.status !== 'RETIRED') {
      refillRankings(s, from);
      refillRankings(s, d.weightClass);
    }
    syncDivisions(s);
  }
  if (recordDelta.wins || recordDelta.losses) {
    f.record = { ...f.record, wins: d.wins, losses: d.losses, decisionWins: Math.max(0, d.wins - f.record.koWins - f.record.submissionWins) };
  }
  return s;
}

/** 신규 파이터 생성: 로스터(소속) 또는 FA 풀 */
export function createCustomFighter(state: GameState, draft: FighterDraft, dest: 'ROSTER' | 'FA'): { state: GameState; id: ID } {
  const d = sanitizeDraft(draft);
  const s = clone(state);
  const id = newId(s, 'cf');
  const ovr = overallRating(d.stats);
  const ko = Math.round(d.wins * (d.style === 'STRIKER' ? 0.6 : 0.3));
  const sub = Math.min(d.wins - ko, Math.round(d.wins * (d.style === 'BJJ_SPECIALIST' ? 0.6 : 0.2)));
  const f: Fighter = {
    id,
    name: d.name,
    nameKo: d.nameKo,
    nickname: d.nickname || 'Rookie',
    nationality: d.nationality,
    age: d.age,
    weightClass: d.weightClass ?? 'LIGHTWEIGHT',
    style: d.style,
    personality: d.personality,
    origin: d.origin,
    ...(d.specialistTag ? { specialistTag: d.specialistTag } : {}),
    stats: d.stats,
    hiddenStats: d.hiddenStats,
    traits: d.traits,
    potential: Math.max(d.potential, Math.ceil(ovr)),
    physical: { heightCm: d.heightCm, reachCm: d.reachCm, stance: 'ORTHODOX' },
    popularity: d.popularity,
    morale: d.morale,
    rank: null,
    record: { wins: d.wins, losses: d.losses, draws: 0, koWins: ko, submissionWins: sub, decisionWins: d.wins - ko - sub, streak: d.losses === 0 ? Math.min(d.wins, 5) : 1 },
    rivalries: {},
    contract: { fightMoney: d.fightMoney, winBonus: d.winBonus, ppvSharePercent: 0, fightsRemaining: Math.max(1, d.fightsRemaining), signingBonus: dest === 'FA' ? Math.round(d.fightMoney / 1000) * 1000 : 0 },
    status: dest === 'ROSTER' ? 'ACTIVE' : 'FREE_AGENT',
    injury: null,
    scouting: { isScouted: true, scoutingCost: 15_000 },
    lastFightWeek: null,
    ...(dest === 'ROSTER' ? { joinedWeek: s.currentWeek } : {}),
    bio: d.bio.trim() || `대표가 직접 발굴한 커스텀 파이터.`,
    personaTags: ['커스텀'],
    edited: true,
    titles: [],
    weightCutMisses: 0,
  };
  s.fighters[id] = f;
  if (dest === 'FA') s.freeAgentIds.push(id);
  else refillRankings(s, f.weightClass);
  syncDivisions(s);
  return { state: s, id };
}
