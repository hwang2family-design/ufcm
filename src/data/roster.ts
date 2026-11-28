import type { Fighter, RosterFile } from '../types/game';
import { ALL_STAT_KEYS, getStat, HIDDEN_KEYS, isHiddenShape, isStatsShape, TRAITS } from '../engine/stats';
import { isLegacyStats, upgradeLegacyFighter } from './legacyRoster';
import ufcRosterJson from './lightweightRoster.json';
import fictionalRosterJson from './fictionalLightweightRoster.json';

export const ROSTER_SCHEMA_VERSION = 2;

const STYLES = ['STRIKER', 'WRESTLER', 'BJJ_SPECIALIST', 'ALL_ROUNDER'];
const PERSONALITIES = ['TRASH_TALKER', 'GENTLEMAN', 'VILLAIN', 'VETERAN'];
const ORIGINS = ['HOMEGROWN', 'RIVAL_MMA', 'CROSSOVER_BOXING', 'CROSSOVER_WRESTLING'];
const STATUSES = ['ACTIVE', 'INJURED', 'SUSPENDED', 'FREE_AGENT', 'RETIRED'];

const inRange = (v: unknown, min: number, max: number) => typeof v === 'number' && Number.isFinite(v) && v >= min && v <= max;
const isStat20 = (v: unknown) => inRange(v, 1, 20) && Number.isInteger(v);

/**
 * 구버전(6개 스탯 1~100) 로스터면 새 스키마로 자동 변환해서 돌려줌.
 * 새 스키마면 그대로 돌려줌.
 */
export function upgradeRoster(data: unknown): unknown {
  const roster = data as Partial<RosterFile> | null;
  if (!roster || typeof roster !== 'object' || !Array.isArray(roster.fighters)) return data;
  if (!roster.fighters.some((f) => isLegacyStats((f as Fighter)?.stats))) return data;
  return { ...roster, schemaVersion: ROSTER_SCHEMA_VERSION, fighters: roster.fighters.map(upgradeLegacyFighter) };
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
  const ranks = new Map<number, string>();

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
    if (!inRange(f.age, 16, 50)) errors.push(`${tag}: age 범위 오류`);
    if (!f.physical || !inRange(f.physical.heightCm, 140, 220) || !inRange(f.physical.reachCm, 140, 230)) errors.push(`${tag}: 신장/리치 오류`);

    if (!isStatsShape(f.stats)) errors.push(`${tag}: stats는 striking/grappling/mental/physical 4개 영역 44개 필드가 필요합니다`);
    else for (const k of ALL_STAT_KEYS) if (!isStat20(getStat(f.stats, k))) errors.push(`${tag}: ${k}가 1~20 정수가 아닙니다`);

    if (!isHiddenShape(f.hiddenStats)) errors.push(`${tag}: hiddenStats 6개 필드가 필요합니다`);
    else for (const k of HIDDEN_KEYS) if (!isStat20(f.hiddenStats[k])) errors.push(`${tag}: hiddenStats.${k}가 1~20 정수가 아닙니다`);

    if (!Array.isArray(f.traits)) errors.push(`${tag}: traits 배열이 없습니다`);
    else for (const t of f.traits) if (!TRAITS.includes(t)) errors.push(`${tag}: 잘못된 trait ${t}`);

    if (!isStat20(f.potential)) errors.push(`${tag}: potential은 1~20 정수`);
    if (!inRange(f.popularity, 1, 100)) errors.push(`${tag}: popularity 범위 오류`);
    if (!inRange(f.morale, 0, 100)) errors.push(`${tag}: morale 범위 오류`);

    if (f.rank !== null && f.rank !== undefined) {
      if (!Number.isInteger(f.rank) || f.rank < 0 || f.rank > 15) errors.push(`${tag}: rank는 0~15 또는 null`);
      else if (ranks.has(f.rank)) errors.push(`${tag}: rank ${f.rank}가 ${ranks.get(f.rank)}와 중복`);
      else ranks.set(f.rank, tag);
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

/** 내장 로스터 목록 (첫 번째가 기본값) */
export const BUILTIN_ROSTERS: BuiltinRoster[] = [
  {
    id: 'ufc-lw',
    name: 'UFC 라이트급 (2026년 11월)',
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

/** 기본 내장 라이트급 로스터 */
export function loadDefaultRoster(): RosterFile {
  return BUILTIN_ROSTERS[0].load();
}

export function loadBuiltinRoster(id: string): RosterFile {
  return (BUILTIN_ROSTERS.find((r) => r.id === id) ?? BUILTIN_ROSTERS[0]).load();
}
