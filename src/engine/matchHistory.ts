/**
 * 맞대결 기록 기반 규칙
 * - 재대결(리매치) 팬 피로도: 최근 50주 안에 싸운 두 선수를 다시 붙이면 Hype -18
 *   (예외: 직전 맞대결이 타이틀전 무승부 또는 타이틀전 스플릿 판정)
 * - 스마트 콜아웃: 이미 싸운 상대는 빼고 ① 1~4계단 위 미대결 랭커 ② 미대결 외부 영입 스타 ③ 미대결 라이벌 순으로 지목
 */
import type { Fighter, FightHistoryEntry, ID, Week } from '../types/game';

export const REMATCH_CONFIG = { windowWeeks: 50, hypePenalty: 18 } as const;

const involves = (h: FightHistoryEntry, a: ID, b: ID) => (h.fighterAId === a && h.fighterBId === b) || (h.fighterAId === b && h.fighterBId === a);

/** 두 선수의 가장 최근 맞대결 */
export function lastMeeting(history: FightHistoryEntry[], a: ID, b: ID): FightHistoryEntry | null {
  for (let i = history.length - 1; i >= 0; i--) if (involves(history[i], a, b)) return history[i];
  return null;
}

export const haveFought = (history: FightHistoryEntry[], a: ID, b: ID) => history.some((h) => involves(h, a, b));

/** 이 선수와 싸운 적 있는 상대 ID */
export function opponentsOf(history: FightHistoryEntry[], id: ID): Set<ID> {
  const out = new Set<ID>();
  for (const h of history) {
    if (h.fighterAId === id) out.add(h.fighterBId);
    else if (h.fighterBId === id) out.add(h.fighterAId);
  }
  return out;
}

export interface RematchInfo {
  weeksAgo: number;
  /** 직전이 타이틀전 무승부/스플릿 → 재대결 명분이 있어 페널티 면제 */
  exempt: boolean;
  /** 적용되는 Hype 페널티 (0 또는 18) */
  penalty: number;
  warning: string;
}

/** 최근 50주 안의 재대결이면 정보 반환, 아니면 null */
export function rematchInfo(history: FightHistoryEntry[] | undefined, a: ID, b: ID, week: Week): RematchInfo | null {
  if (!history?.length) return null;
  const last = lastMeeting(history, a, b);
  if (!last) return null;
  const weeksAgo = week - last.week;
  if (weeksAgo > REMATCH_CONFIG.windowWeeks) return null;
  const exempt = last.isTitleFight && (last.method === 'DRAW' || last.decisionType === 'SPLIT');
  return {
    weeksAgo,
    exempt,
    penalty: exempt ? 0 : REMATCH_CONFIG.hypePenalty,
    warning: exempt
      ? `${weeksAgo}주 전 타이틀전이 ${last.method === 'DRAW' ? '무승부' : '스플릿 판정'}으로 끝나 재대결 명분이 있습니다 (팬 피로도 페널티 없음)`
      : `${weeksAgo}주 전에 이미 맞붙은 재대결입니다. 팬 피로도로 Hype -${REMATCH_CONFIG.hypePenalty}`,
  };
}

export type CalloutReason = 'RANK_UP' | 'OUTSIDE_STAR' | 'RIVAL';

/**
 * 콜아웃 대상 선정: 이미 싸운 상대와 exclude는 제외
 * ① 자신보다 1~4계단 높은 미대결 랭커 (챔피언이면 1~4위, 랭킹 외면 12~15위)
 * ② 아직 싸우지 않은 타 단체·크로스오버 영입 스타
 * ③ 라이벌 수치가 있지만 맞붙은 적 없는 같은 체급 선수
 */
export function pickCalloutTarget(
  caller: Fighter,
  fighters: Record<ID, Fighter>,
  history: FightHistoryEntry[],
  exclude: ID[] = [],
): { target: Fighter; reason: CalloutReason } | null {
  const fought = opponentsOf(history, caller.id);
  const pool = Object.values(fighters).filter(
    (f) => f.id !== caller.id && !exclude.includes(f.id) && !fought.has(f.id) && f.weightClass === caller.weightClass && f.status === 'ACTIVE',
  );
  const riv = (f: Fighter) => Math.max(caller.rivalries[f.id] ?? 0, f.rivalries[caller.id] ?? 0);

  const myRank = caller.rank;
  const [lo, hi] = myRank === null ? [12, 15] : myRank === 0 ? [1, 4] : [Math.max(0, myRank - 4), myRank - 1];
  const rankUp = pool
    .filter((f) => f.rank !== null && f.rank >= lo && f.rank <= hi && f.rank !== myRank)
    .sort((x, y) => riv(y) - riv(x) || x.rank! - y.rank!);
  if (rankUp.length) return { target: rankUp[0], reason: 'RANK_UP' };

  const stars = pool.filter((f) => f.origin !== 'HOMEGROWN').sort((x, y) => y.popularity - x.popularity);
  if (stars.length) return { target: stars[0], reason: 'OUTSIDE_STAR' };

  const rivals = pool.filter((f) => riv(f) > 0).sort((x, y) => riv(y) - riv(x));
  if (rivals.length) return { target: rivals[0], reason: 'RIVAL' };
  return null;
}

/** AI 프롬프트용 콜아웃 후보 목록 (같은 규칙, 최대 n명) */
export function calloutCandidates(caller: Fighter, fighters: Record<ID, Fighter>, history: FightHistoryEntry[], exclude: ID[] = [], n = 4): Fighter[] {
  const out: Fighter[] = [];
  const ex = [...exclude];
  for (let i = 0; i < n; i++) {
    const p = pickCalloutTarget(caller, fighters, history, ex);
    if (!p) break;
    out.push(p.target);
    ex.push(p.target.id);
  }
  return out;
}
