import type { Fighter, RosterFile, StatKey } from '../types/game';
import defaultRosterJson from './lightweightRoster.json';

const STAT_KEYS: StatKey[] = ['striking', 'wrestling', 'grappling', 'cardio', 'chin', 'fightIQ'];
const STYLES = ['STRIKER', 'WRESTLER', 'BJJ_SPECIALIST', 'ALL_ROUNDER'];
const PERSONALITIES = ['TRASH_TALKER', 'GENTLEMAN', 'VILLAIN', 'VETERAN'];
const ORIGINS = ['HOMEGROWN', 'RIVAL_MMA', 'CROSSOVER_BOXING', 'CROSSOVER_WRESTLING'];
const STATUSES = ['ACTIVE', 'INJURED', 'SUSPENDED', 'FREE_AGENT', 'RETIRED'];

const inRange = (v: unknown, min: number, max: number) =>
  typeof v === 'number' && Number.isFinite(v) && v >= min && v <= max;

/**
 * 로스터 JSON(기본 데이터 또는 커스텀 모드)을 검사합니다.
 * 빈 배열이면 통과. 모드 로더와 테스트에서 같이 사용합니다.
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

    for (const k of STAT_KEYS) {
      if (!inRange(f.stats?.[k], 1, 100)) errors.push(`${tag}: stats.${k}가 1~100 범위가 아닙니다`);
    }
    if (!inRange(f.popularity, 1, 100)) errors.push(`${tag}: popularity 범위 오류`);
    if (!inRange(f.potential, 1, 100)) errors.push(`${tag}: potential 범위 오류`);

    if (f.rank !== null && f.rank !== undefined) {
      if (!Number.isInteger(f.rank) || f.rank < 0 || f.rank > 15) errors.push(`${tag}: rank는 0~15 또는 null`);
      else if (ranks.has(f.rank)) errors.push(`${tag}: rank ${f.rank}가 ${ranks.get(f.rank)}와 중복`);
      else ranks.set(f.rank, tag);
    }

    const r = f.record;
    if (r && r.koWins + r.submissionWins + r.decisionWins !== r.wins) {
      errors.push(`${tag}: KO+서브미션+판정승 합계가 wins와 다릅니다`);
    }

    for (const key of f.scouting?.hiddenStats ?? []) {
      if (!STAT_KEYS.includes(key)) errors.push(`${tag}: hiddenStats에 잘못된 키 ${key}`);
    }
  }

  // 라이벌리 대상이 실제 존재하는지
  for (const f of roster.fighters as Fighter[]) {
    for (const [targetId, v] of Object.entries(f.rivalries ?? {})) {
      if (!ids.has(targetId)) errors.push(`${f.id}: 존재하지 않는 라이벌 ${targetId}`);
      if (!inRange(v, 0, 100)) errors.push(`${f.id}: 라이벌 수치 범위 오류 (${targetId})`);
    }
  }

  return errors;
}

/** 검사 후 RosterFile 타입으로 반환. 오류가 있으면 throw */
export function parseRoster(data: unknown): RosterFile {
  const errors = validateRoster(data);
  if (errors.length) throw new Error(`로스터 오류:\n- ${errors.join('\n- ')}`);
  return data as RosterFile;
}

/** 기본 내장 라이트급 로스터 */
export function loadDefaultRoster(): RosterFile {
  // JSON import는 문자열 리터럴 타입이 string으로 넓어지므로 검사 후 캐스팅
  return parseRoster(defaultRosterJson as unknown);
}
