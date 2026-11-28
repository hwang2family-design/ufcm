/**
 * 실제 UFC 로스터 생성 도구 (체급 공용): 스타일 프로필 + 레벨(tier) + 나이 보정 + 개별 보정으로 44개 능력치를 만듭니다.
 * buildFullRoster.ts가 라이트급·페더급·웰터급 정의를 넘겨 JSON을 씁니다.
 */
import type { Fighter, FighterOrigin, FighterStats, FighterTrait, FightingStyle, HiddenStats, Personality, SpecialistTag, StatKey, WeightClass } from '../src/types/game';
import { ALL_STAT_KEYS, areaOf, clampStat, overallRating, statCap } from '../src/engine/stats';
import type { FighterSpec } from './rosterSpec';

export type Offsets = Partial<Record<StatKey, number>>;

/** 스타일 프로필: 레벨(tier) 대비 가감치 */
export const PROFILES: Record<string, Offsets> = {
  striker: {
    boxing: 1.5, combinations: 1.5, kicking: 1, punchPower: 1, headMovement: 0.5, blocking: 0.5, distanceControl: 1, footwork: 1,
    takedownOffense: -3, chainWrestling: -3, topControl: -2.5, guardPassing: -2.5, guardPlay: -2, submissionOffense: -3,
    clinchControl: -1.5, groundAndPound: -1, scrambling: -1,
  },
  brawler: { aggression: 3, heart: 3, chin: 2, punchPower: 2, killerInstinct: 2, headMovement: -2, blocking: -1, composure: -1, discipline: -1, distanceControl: -1 },
  kickboxer: { kicking: 3, kickPower: 2.5, feinting: 1.5, distanceControl: 1.5, footwork: 1.5, legDurability: 1, boxing: -0.5 },
  boxer: { boxing: 2.5, combinations: 2, handSpeed: 2, headMovement: 1.5, counterStriking: 1.5, kicking: -2, kickPower: -2 },
  counter: { counterStriking: 3, composure: 2, fightIQ: 1.5, headMovement: 1, aggression: -2, paceControl: 1 },
  wrestler: {
    takedownOffense: 3, chainWrestling: 3, topControl: 3, takedownDefense: 2, clinchControl: 2.5, cageEscape: 1.5, groundAndPound: 1.5,
    scrambling: 1, strength: 1.5, cardio: 1, boxing: -2, combinations: -2, kicking: -3, kickPower: -3, headMovement: -1.5,
    counterStriking: -2, guardPlay: -2, submissionOffense: -1, feinting: -1.5,
  },
  grappler: {
    submissionOffense: 4, guardPlay: 4, guardPassing: 2.5, submissionDefense: 2, scrambling: 1.5, flexibility: 3, topControl: 1,
    takedownOffense: -1, takedownDefense: -2.5, boxing: -2.5, combinations: -2.5, kicking: -2, punchPower: -2.5, kickPower: -2,
    headMovement: -2.5, blocking: -1.5, counterStriking: -2, chin: -1,
  },
  allround: { takedownDefense: 1, fightIQ: 1, adaptability: 1.5 },
  power: { punchPower: 3, killerInstinct: 2, explosiveness: 2, cardio: -1.5 },
  volume: { combinations: 2.5, cardio: 3, paceControl: 2.5, bodyWork: 1.5, punchPower: -1.5 },
  tall: { distanceControl: 2, kicking: 1, footwork: 0.5, strength: -0.5 },
  young: { fightIQ: -1.5, composure: -1, adaptability: -1, explosiveness: 1, cardio: 0.5 },
};

export interface Def {
  id: string;
  name: string;
  nameKo: string;
  nick: string;
  nat: string;
  age: number;
  h: number;
  r: number;
  stance?: 'ORTHODOX' | 'SOUTHPAW' | 'SWITCH';
  style: FightingStyle;
  pers: Personality;
  origin?: FighterOrigin;
  /** 타 종목 월드클래스 스페셜리스트: 지정하면 o(개별 보정)에서 주특기 핵심 스탯을 21~25로 줄 수 있음 */
  specialist?: SpecialistTag;
  rank: number | null;
  fa?: boolean;
  /** W, L, D, KO, SUB, DEC, streak */
  rec: [number, number, number, number, number, number, number];
  tier: number;
  prof: (keyof typeof PROFILES)[];
  o?: Offsets;
  hid?: Partial<HiddenStats>;
  traits?: FighterTrait[];
  pop: number;
  morale?: number;
  /** fightMoney, winBonus, ppv%, fightsRemaining, signingBonus */
  money: [number, number, number, number, number];
  bio: string;
  tags?: string[];
  ext?: Fighter['externalCareer'];
  scoutCost?: number;
  potential?: number;
}

export const K = 1000;

function hash(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return h >>> 0;
}
/** 결정적 노이즈 -1, 0, +1 */
const noise = (id: string, k: string) => (hash(id + ':' + k) % 5) - 2 >= 1 ? 1 : (hash(id + ':' + k) % 5) - 2 <= -1 ? -1 : 0;
const clamp = (v: number) => Math.max(1, Math.min(20, Math.round(v)));

const SHOWMANSHIP: Record<Personality, number> = { TRASH_TALKER: 15, VILLAIN: 14, GENTLEMAN: 8, VETERAN: 9 };

export function buildStats(d: Def, spec?: FighterSpec): FighterStats {
  const flat: Record<string, number> = {};
  for (const k of ALL_STAT_KEYS) {
    let v = d.tier;
    for (const p of d.prof) v += PROFILES[p][k] ?? 0;
    flat[k] = v;
  }
  flat.showmanship = SHOWMANSHIP[d.pers] + (d.pop >= 80 ? 2 : 0);
  flat.weightCut = 13;
  flat.naturalFitness = 13;
  flat.discipline -= 1;
  // 나이 보정: 30대 중반 이후 운동 능력 하락, 경험치 상승
  if (d.age >= 35) {
    const a = d.age - 34;
    flat.explosiveness -= a * 0.5;
    flat.handSpeed -= a * 0.4;
    flat.footwork -= a * 0.3;
    flat.cardio -= Math.max(0, a - 1) * 0.3;
    flat.chin -= Math.max(0, a - 1) * 0.3;
    flat.naturalFitness -= a * 0.4;
  }
  if (d.age >= 30) {
    flat.fightIQ += Math.min(2, (d.age - 29) * 0.3);
    flat.composure += Math.min(2, (d.age - 29) * 0.3);
  }
  for (const k of ALL_STAT_KEYS) flat[k] = clamp(flat[k] + noise(d.id, k));
  for (const [k, v] of Object.entries(d.o ?? {})) if ((ALL_STAT_KEYS as string[]).includes(k)) flat[k] = clampStat(v as number, statCap(d.specialist, k as StatKey));
  // 사용자 지정 값은 마지막에 그대로
  for (const [k, v] of Object.entries(spec?.stats ?? {})) flat[k] = v as number;

  const stats = { striking: {}, grappling: {}, mental: {}, physical: {} } as Record<string, Record<string, number>>;
  for (const k of ALL_STAT_KEYS) stats[areaOf(k)][k] = flat[k];
  return stats as unknown as FighterStats;
}

export function buildHidden(d: Def, spec?: FighterSpec): HiddenStats {
  const native = !d.origin || d.origin === 'HOMEGROWN' || d.origin === 'RIVAL_MMA';
  const h: HiddenStats = {
    consistency: 12 + noise(d.id, 'cons'),
    importantMatches: 12 + noise(d.id, 'big'),
    injuryProneness: 8 + noise(d.id, 'inj') + (d.age >= 36 ? 2 : 0),
    dirtiness: 5 + noise(d.id, 'dirty') + (d.pers === 'VILLAIN' ? 3 : 0),
    mmaTranslation: native ? 16 + noise(d.id, 'mma') : 12,
    ambition: (d.age <= 28 ? 16 : d.age >= 36 ? 11 : 13) + noise(d.id, 'amb'),
    ...d.hid,
  };
  return { ...h, ...spec?.hidden };
}

export function potentialOf(d: Def, ovr: number): number {
  if (d.potential) return d.potential;
  const bonus = d.age <= 25 ? 3 : d.age <= 27 ? 2.2 : d.age <= 29 ? 1.4 : d.age <= 32 ? 0.7 : 0.3;
  return Math.min(20, Math.max(Math.ceil(ovr), Math.round(ovr + bonus)));
}

/** 정의 → Fighter (체급 지정) */
export function buildFighters(defs: Def[], weightClass: WeightClass, specs?: Record<string, FighterSpec>): Fighter[] {
  return defs.map((d) => {
    const spec = specs?.[d.name];
    const stats = buildStats(d, spec);
    const ovr = overallRating(stats);
    const [W, L, D, ko, sub, dec, streak] = d.rec;
    if (ko + sub + dec !== W) throw new Error(`${d.name}: KO+SUB+DEC(${ko + sub + dec}) != W(${W})`);
    const traits = spec?.traits ?? d.traits ?? [];
    const [fightMoney, winBonus, ppv, fightsRemaining, signingBonus] = d.money;
    const f: Fighter = {
      id: d.id,
      name: d.name,
      nameKo: d.nameKo,
      nickname: d.nick,
      nationality: d.nat,
      age: d.age,
      weightClass,
      style: d.style,
      personality: d.pers,
      origin: d.origin ?? 'HOMEGROWN',
      ...(d.specialist ? { specialistTag: d.specialist } : {}),
      stats,
      hiddenStats: buildHidden(d, spec),
      traits,
      potential: potentialOf(d, ovr),
      physical: { heightCm: d.h, reachCm: d.r, stance: d.stance ?? 'ORTHODOX' },
      popularity: d.pop,
      morale: d.morale ?? (streak < 0 ? 60 : streak >= 3 ? 85 : 72),
      rank: d.rank,
      record: { wins: W, losses: L, draws: D, koWins: ko, submissionWins: sub, decisionWins: dec, streak },
      ...(d.ext ? { externalCareer: d.ext } : {}),
      rivalries: {},
      contract: { fightMoney, winBonus, ppvSharePercent: ppv, fightsRemaining, signingBonus },
      status: d.fa ? 'FREE_AGENT' : 'ACTIVE',
      injury: null,
      scouting: { isScouted: !d.fa, scoutingCost: d.scoutCost ?? (d.fa ? 50 * K : 0) },
      lastFightWeek: null,
      bio: d.bio,
      personaTags: d.tags ?? [],
      titles: d.rank === 0 && !d.fa ? [weightClass] : [],
      weightCutMisses: 0,
    };
    return f;
  });
}

/** 원한 관계 적용 (양방향) */
export function applyRivalries(fighters: Fighter[], rivalries: [string, string, number][]) {
  const byId = new Map(fighters.map((f) => [f.id, f]));
  for (const [a, b, v] of rivalries) {
    const fa = byId.get(a);
    const fb = byId.get(b);
    if (!fa || !fb) throw new Error(`rivalry ${a}-${b}: 선수 없음`);
    fa.rivalries[b] = Math.max(fa.rivalries[b] ?? 0, v);
    fb.rivalries[a] = Math.max(fb.rivalries[a] ?? 0, v);
  }
}

type Rec = Def['rec'];
/**
 * 간결한 정의 도우미 (페더급·웰터급): 공통 필드는 위치 인자로, 나머지는 extra로 받습니다.
 * money 기본값 = [대전료, 승리 보너스(=대전료), PPV%, 잔여 경기, 사이닝 0]
 */
export function def(
  id: string, name: string, nameKo: string, nick: string, nat: string, age: number, h: number, r: number,
  style: FightingStyle, pers: Personality, rank: number | null, rec: Rec, tier: number, prof: (keyof typeof PROFILES)[],
  pop: number, fightMoneyK: number, bio: string, extra: Partial<Def> = {},
): Def {
  const ppv = rank === 0 ? 4 : rank !== null && rank <= 2 && pop >= 70 ? 1 : 0;
  return {
    id, name, nameKo, nick, nat, age, h, r, style, pers, rank, rec, tier, prof, pop,
    money: [fightMoneyK * K, fightMoneyK * K, ppv, rank !== null && rank <= 5 ? 4 : 3, 0],
    bio, tags: [], ...extra,
  };
}
