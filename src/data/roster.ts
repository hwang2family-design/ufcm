import type { Fighter, RosterFile, WeightClass } from '../types/game';
import { ALL_STAT_KEYS, getStat, HIDDEN_KEYS, isHiddenShape, isStatsShape, SPECIALIST_TAGS, statCap, TRAITS } from '../engine/stats';
import { isLegacyStats, upgradeLegacyFighter } from './legacyRoster';
import ufcRosterJson from './lightweightRoster.json';
import featherweightRosterJson from './featherweightRoster.json';
import welterweightRosterJson from './welterweightRoster.json';
import crossRivalriesJson from './crossRivalries.json';
import fictionalRosterJson from './fictionalLightweightRoster.json';

export const ROSTER_SCHEMA_VERSION = 2;

const STYLES = ['STRIKER', 'WRESTLER', 'BJJ_SPECIALIST', 'ALL_ROUNDER'];
const PERSONALITIES = ['TRASH_TALKER', 'GENTLEMAN', 'VILLAIN', 'VETERAN'];
const ORIGINS = ['HOMEGROWN', 'RIVAL_MMA', 'CROSSOVER_BOXING', 'CROSSOVER_WRESTLING'];
const STATUSES = ['ACTIVE', 'INJURED', 'SUSPENDED', 'FREE_AGENT', 'RETIRED'];
const WEIGHT_CLASSES: WeightClass[] = ['FEATHERWEIGHT', 'LIGHTWEIGHT', 'WELTERWEIGHT'];

const inRange = (v: unknown, min: number, max: number) => typeof v === 'number' && Number.isFinite(v) && v >= min && v <= max;
const isStat20 = (v: unknown) => inRange(v, 1, 20) && Number.isInteger(v);

/**
 * 구버전(6개 스탯 1~100) 로스터면 새 스키마로 자동 변환해서 돌려줌.
 * 새 스키마면 그대로 돌려줌.
 */
export function upgradeRoster(data: unknown): unknown {
  const roster = data as Partial<RosterFile> | null;
  if (!roster || typeof roster !== 'object' || !Array.isArray(roster.fighters)) return data;
  const legacy = roster.fighters.some((f) => isLegacyStats((f as Fighter)?.stats));
  const base = legacy ? roster.fighters.map(upgradeLegacyFighter) : roster.fighters;
  // 체급 필드 보정: 체급이 없으면 로스터 기본 체급(없으면 라이트급), 챔피언은 자기 체급 벨트 보유
  const fallback: WeightClass = WEIGHT_CLASSES.includes(roster.weightClass as WeightClass) ? (roster.weightClass as WeightClass) : 'LIGHTWEIGHT';
  const needsWc = base.some((f) => !f || !(f as Fighter).weightClass || !Array.isArray((f as Fighter).titles) || typeof (f as Fighter).weightCutMisses !== 'number');
  if (!legacy && !needsWc) return data;
  const fighters = base.map((f) => {
    if (!f || typeof f !== 'object') return f;
    const wc = (f as Fighter).weightClass ?? fallback;
    const titles = Array.isArray((f as Fighter).titles) ? (f as Fighter).titles : (f as Fighter).rank === 0 && (f as Fighter).status !== 'FREE_AGENT' ? [wc] : [];
    return { ...f, weightClass: wc, titles, weightCutMisses: typeof (f as Fighter).weightCutMisses === 'number' ? (f as Fighter).weightCutMisses : 0 };
  });
  return { ...roster, schemaVersion: ROSTER_SCHEMA_VERSION, fighters };
}

/**
 * 로스터 JSON(기본 데이터 또는 커스텀 모드)을 검사합니다. 빈 배열이면 통과.
 * (구버전 로스터는 parseRoster가 먼저 변환한 뒤 검사)
 */
export function validateRoster(data: unknown): string[] {
  const errors: string[] = [];
  const roster = data as Partial<RosterFile> | null;
  if (!roster || typeof roster !== 'object') return ['로스터가 객체가 아닙니다'];
  if (!Array.isArray(roster.fighters)) return ['fighters 배열이 없습니다'];

  const ids = new Set<string>();
  /** 체급별 랭킹 중복 검사 (체급:순위 → 선수) */
  const ranks = new Map<string, string>();

  for (const f of roster.fighters as Partial<Fighter>[]) {
    const tag = f?.id ?? '(id 없음)';
    if (typeof f?.id !== 'string' || !f.id) errors.push(`${tag}: id가 없습니다`);
    else if (ids.has(f.id)) errors.push(`${tag}: 중복 id`);
    else ids.add(f.id);

    if (typeof f.name !== 'string' || typeof f.nameKo !== 'string') errors.push(`${tag}: 이름 누락`);
    if (!STYLES.includes(f.style as string)) errors.push(`${tag}: 잘못된 style ${f.style}`);
    if (!PERSONALITIES.includes(f.personality as string)) errors.push(`${tag}: 잘못된 personality ${f.personality}`);
    if (!ORIGINS.includes(f.origin as string)) errors.push(`${tag}: 잘못된 origin ${f.origin}`);
    if (!STATUSES.includes(f.status as string)) errors.push(`${tag}: 잘못된 status ${f.status}`);
    if (!WEIGHT_CLASSES.includes(f.weightClass as WeightClass)) errors.push(`${tag}: 잘못된 weightClass ${f.weightClass}`);
    if (f.titles !== undefined && (!Array.isArray(f.titles) || f.titles.some((t) => !WEIGHT_CLASSES.includes(t)))) errors.push(`${tag}: titles는 체급 배열이어야 합니다`);
    if (!inRange(f.age, 16, 50)) errors.push(`${tag}: age 범위 오류`);
    if (!f.physical || !inRange(f.physical.heightCm, 140, 220) || !inRange(f.physical.reachCm, 140, 230)) errors.push(`${tag}: 신장/리치 오류`);

    if (!isStatsShape(f.stats)) errors.push(`${tag}: stats는 striking/grappling/mental/physical 4개 영역 44개 필드가 필요합니다`);
    else
      for (const k of ALL_STAT_KEYS) {
        const cap = statCap(f.specialistTag, k);
        const v = getStat(f.stats, k);
        if (!(inRange(v, 1, cap) && Number.isInteger(v)))
          errors.push(`${tag}: ${k}가 1~${cap} 정수가 아닙니다${v > 20 && cap === 20 ? ' (21~25는 specialistTag 선수의 주특기 핵심 스탯만 가능)' : ''}`);
      }
    if (f.specialistTag !== undefined && !SPECIALIST_TAGS.includes(f.specialistTag)) errors.push(`${tag}: 잘못된 specialistTag ${f.specialistTag} (${SPECIALIST_TAGS.join(' / ')})`);

    if (!isHiddenShape(f.hiddenStats)) errors.push(`${tag}: hiddenStats 6개 필드가 필요합니다`);
    else for (const k of HIDDEN_KEYS) if (!isStat20(f.hiddenStats[k])) errors.push(`${tag}: hiddenStats.${k}가 1~20 정수가 아닙니다`);

    if (!Array.isArray(f.traits)) errors.push(`${tag}: traits 배열이 없습니다`);
    else for (const t of f.traits) if (!TRAITS.includes(t)) errors.push(`${tag}: 잘못된 trait ${t}`);

    if (!isStat20(f.potential)) errors.push(`${tag}: potential은 1~20 정수`);
    if (!inRange(f.popularity, 1, 100)) errors.push(`${tag}: popularity 범위 오류`);
    if (!inRange(f.morale, 0, 100)) errors.push(`${tag}: morale 범위 오류`);

    if (f.rank !== null && f.rank !== undefined) {
      if (!Number.isInteger(f.rank) || f.rank < 0 || f.rank > 15) errors.push(`${tag}: rank는 0~15 또는 null`);
      else {
        const key = `${f.weightClass}:${f.rank}`;
        if (ranks.has(key)) errors.push(`${tag}: ${f.weightClass} rank ${f.rank}가 ${ranks.get(key)}와 중복`);
        else ranks.set(key, tag);
      }
    }

    const r = f.record;
    if (!r) errors.push(`${tag}: record 누락`);
    else if (r.koWins + r.submissionWins + r.decisionWins !== r.wins) errors.push(`${tag}: KO+서브미션+판정승 합계가 wins와 다릅니다`);

    if (!f.contract || !inRange(f.contract.fightMoney, 0, 1e8)) errors.push(`${tag}: contract 오류`);
    if (!f.scouting || typeof f.scouting.isScouted !== 'boolean') errors.push(`${tag}: scouting 오류`);
  }

  for (const f of roster.fighters as Fighter[]) {
    for (const [targetId, v] of Object.entries(f.rivalries ?? {})) {
      if (!ids.has(targetId)) errors.push(`${f.id}: 존재하지 않는 라이벌 ${targetId}`);
      if (!inRange(v, 0, 100)) errors.push(`${f.id}: 라이벌 수치 범위 오류 (${targetId})`);
    }
  }

  return errors;
}

/** 구버전이면 변환 → 검사 → RosterFile 반환. 오류가 있으면 throw */
export function parseRoster(data: unknown): RosterFile {
  const upgraded = upgradeRoster(data);
  const errors = validateRoster(upgraded);
  if (errors.length) throw new Error(`로스터 오류:\n- ${errors.slice(0, 30).join('\n- ')}${errors.length > 30 ? `\n- 외 ${errors.length - 30}건` : ''}`);
  return upgraded as RosterFile;
}

export interface BuiltinRoster {
  id: string;
  name: string;
  description: string;
  load: () => RosterFile;
}

/**
 * 실제 UFC 3체급 통합 로스터 (페더급 55 + 라이트급 70 + 웰터급 55 = 180명).
 * 체급별 JSON을 합치고 체급 간 원한 관계(crossRivalries.json)를 적용합니다.
 */
function loadUfcMultiDivision(): RosterFile {
  const parts = [featherweightRosterJson, ufcRosterJson, welterweightRosterJson].map((j) => parseRoster(j as unknown));
  const fighters: Fighter[] = parts.flatMap((p) => p.fighters.map((f) => ({ ...f, rivalries: { ...f.rivalries } })));
  const byId = new Map(fighters.map((f) => [f.id, f]));
  for (const [a, b, v] of crossRivalriesJson as [string, string, number][]) {
    const fa = byId.get(a);
    const fb = byId.get(b);
    if (!fa || !fb) continue;
    fa.rivalries[b] = Math.max(fa.rivalries[b] ?? 0, v);
    fb.rivalries[a] = Math.max(fb.rivalries[a] ?? 0, v);
  }
  return parseRoster({
    schemaVersion: ROSTER_SCHEMA_VERSION,
    name: 'UFC 3체급 실제 로스터 (2026년 11월)',
    author: parts[1].author,
    organization: parts[1].organization,
    weightClass: 'LIGHTWEIGHT',
    weightClasses: [...WEIGHT_CLASSES],
    fighters,
  });
}

/** 내장 로스터 목록 (첫 번째가 기본값) */
export const BUILTIN_ROSTERS: BuiltinRoster[] = [
  {
    id: 'ufc',
    name: 'UFC 3체급 (2026년 11월)',
    description: '페더급 · 라이트급 · 웰터급 실제 선수 180명 · 챔피언 볼카노프스키 / 게이치 / 마카체프',
    load: loadUfcMultiDivision,
  },
  {
    id: 'ufc-lw',
    name: 'UFC 라이트급 단일 체급 (2026년 11월)',
    description: '실제 선수 70명 (현역 65 · FA 5) · 챔피언 저스틴 게이치',
    load: () => parseRoster(ufcRosterJson as unknown),
  },
  {
    id: 'ufa-fictional',
    name: 'UFA 가상 라이트급',
    description: '가상의 선수 20명 + 육성 선수 (소속 40명까지 자동 보충)',
    load: () => parseRoster(fictionalRosterJson as unknown),
  },
];

/** 기본 내장 로스터 (UFC 3체급) */
export function loadDefaultRoster(): RosterFile {
  return BUILTIN_ROSTERS[0].load();
}

export function loadBuiltinRoster(id: string): RosterFile {
  return (BUILTIN_ROSTERS.find((r) => r.id === id) ?? BUILTIN_ROSTERS[0]).load();
}
