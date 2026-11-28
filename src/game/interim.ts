/**
 * 잠정 챔피언(Interim Champion) & 타이틀 통합전
 * - 정규 챔피언이 ① 12주 이상 장기 부상 ② 다른 체급 슈퍼파이트 출전(확정) ③ 28주 이상 미방어이고
 *   잠정 챔피언이 없으면, Top 1~4위 컨텐더끼리 잠정 타이틀전을 잡을 수 있음
 * - 잠정 타이틀전 승자 = 잠정 챔피언(IC), 랭킹 1위 자리에 IC로 표시
 * - 정규 챔피언 vs 잠정 챔피언 = 통합 타이틀전 (Hype +18, PPV +20%), 승자가 유일한 챔피언
 * - 정규 챔피언이 복귀 가능한데 24주 이상 통합전이 없거나, 벨트를 반납(공석)하면 IC가 정규 챔피언으로 승격
 * 순수 함수 규칙: state를 직접 바꾸는 함수는 이름에 apply/maintain, 바깥 API는 clone 후 반환
 */
import type { Bout, FightEvent, Fighter, GameState, ID, WeightClass } from '../types/game';
import { clone, signedFighters } from './core';
import { pushNews } from './news';
import { championOf, emptyDivisionRecord, syncDivisions, WEIGHT_CLASSES, weightClassKo, weightClassLabel } from './weightClass';
import { josa } from '../engine/matchSimulator';

export const INTERIM_CONFIG = {
  /** 정규 챔피언 남은 부상 기간이 이 주수 이상이면 잠정 타이틀전 허용 */
  injuryWeeks: 12,
  /** 이 체급 타이틀 방어전을 이 주수 이상 안 치르면 잠정 타이틀전 허용 */
  idleWeeks: 28,
  /** 정규 챔피언이 복귀 가능한데 이 주수 이상 통합전이 없으면 IC 자동 승격 */
  autoPromoteWeeks: 24,
  /** 잠정 타이틀전 자격: 랭킹 1~N위 */
  contenderMaxRank: 4,
} as const;

const isBooked = (b: Bout) => b.status !== 'CANCELLED' && !b.result;
const upcomingBouts = (s: GameState, excludeEventId?: ID) =>
  s.upcomingEvents.filter((e) => e.id !== excludeEventId && e.status !== 'COMPLETED').flatMap((e) => e.bouts.filter(isBooked).map((b) => ({ e, b })));

export const interimOf = (s: Pick<GameState, 'interimChampions'>, wc: WeightClass): ID | null => s.interimChampions?.[wc] ?? null;
export const isInterimChampion = (s: Pick<GameState, 'interimChampions'>, f: Pick<Fighter, 'id' | 'weightClass'>) => interimOf(s, f.weightClass) === f.id;

export function injuryWeeksLeft(s: GameState, f: Fighter): number {
  if (f.status !== 'INJURED' || !f.injury) return 0;
  return Math.max(0, f.injury.sinceWeek + f.injury.weeksOut - s.currentWeek);
}

/**
 * 이 체급에서 잠정 타이틀전을 잡을 수 있는 사유 (불가면 null)
 * excludeEventId: 지금 편성 중인 대회 (그 대회의 슈퍼파이트도 사유로 셈)
 */
export function interimTitleReason(s: GameState, wc: WeightClass): string | null {
  if (interimOf(s, wc)) return null;
  const champ = championOf(s, wc);
  if (!champ) return null; // 공석은 정규 타이틀 결정전 (잠정 아님)
  const bouts = upcomingBouts(s);
  // 이미 이 체급 방어전이 잡혀 있으면 잠정 타이틀 불필요
  if (bouts.some(({ b }) => b.isTitleFight && !b.isInterimTitle && b.weightClass === wc && (b.fighterAId === champ.id || b.fighterBId === champ.id))) return null;
  const inj = injuryWeeksLeft(s, champ);
  if (inj >= INTERIM_CONFIG.injuryWeeks) return `챔피언 ${champ.nameKo} 장기 부상 (${inj}주)`;
  const sf = bouts.find(({ b }) => b.isSuperfight && b.weightClass !== wc && (b.fighterAId === champ.id || b.fighterBId === champ.id));
  if (sf) return `챔피언 ${champ.nameKo} ${weightClassKo(sf.b.weightClass)} 슈퍼파이트 출전 (${sf.e.name})`;
  const reign = s.titleReigns?.[wc];
  const idle = reign ? s.currentWeek - reign.lastTitleFightWeek : 0;
  if (reign && reign.championId === champ.id && idle >= INTERIM_CONFIG.idleWeeks) return `챔피언 ${champ.nameKo} ${idle}주째 방어전 없음`;
  return null;
}

/** 잠정 타이틀전 대진 자격: 같은 체급 Top 1~4위 두 명, 체급 조건 충족 (불가면 이유) */
export function interimPairIssue(s: GameState, a: Fighter, b: Fighter): string | null {
  if (a.weightClass !== b.weightClass) return '잠정 타이틀전은 같은 체급끼리만';
  const wc = a.weightClass;
  const top = (f: Fighter) => f.rank !== null && f.rank >= 1 && f.rank <= INTERIM_CONFIG.contenderMaxRank;
  if (!top(a) || !top(b)) return `잠정 타이틀전은 랭킹 1~${INTERIM_CONFIG.contenderMaxRank}위 컨텐더끼리만`;
  if (interimOf(s, wc)) return `${weightClassKo(wc)}에는 이미 잠정 챔피언이 있습니다`;
  if (!interimTitleReason(s, wc)) return `${weightClassKo(wc)} 정규 챔피언이 활동 중이라 잠정 타이틀전을 걸 수 없습니다`;
  return null;
}

/** 정규 챔피언 vs 잠정 챔피언 (통합 타이틀전) */
export function isUnificationPair(s: GameState, a: Fighter, b: Fighter, wc: WeightClass): boolean {
  const ic = interimOf(s, wc);
  const c = s.champions?.[wc] ?? championOf(s, wc)?.id ?? null;
  return !!ic && !!c && ((a.id === ic && b.id === c) || (a.id === c && b.id === ic));
}

/** 편성 화면 [잠정 타이틀전으로 지정] 토글 */
export function setInterimTitle(state: GameState, eventId: ID, order: number, on: boolean): GameState {
  const s = clone(state);
  const ev = s.upcomingEvents.find((e) => e.id === eventId);
  if (!ev || ev.status !== 'PLANNING') throw new Error('편성 중인 대회가 아닙니다');
  const b = ev.bouts.find((x) => x.order === order);
  if (!b) throw new Error('빈 슬롯입니다');
  if (!on) {
    if (!b.isInterimTitle) return state;
    b.isInterimTitle = false;
    b.isTitleFight = false;
    b.rounds = b.slot === 'MAIN_EVENT' ? 5 : 3;
    return s;
  }
  if (b.isInterimTitle) return state;
  const issue = interimPairIssue(s, s.fighters[b.fighterAId], s.fighters[b.fighterBId]) ?? interimSlotIssue(ev, b);
  if (issue) throw new Error(issue);
  b.isInterimTitle = true;
  b.isTitleFight = true;
  b.rounds = 5;
  return s;
}

/** 잠정 타이틀전도 타이틀전 슬롯(메인 이벤트, 넘버링 PPV는 코메인까지)에서만, 같은 체급 타이틀전은 한 대회에 하나 */
export function interimSlotIssue(ev: FightEvent, b: Pick<Bout, 'order' | 'slot' | 'weightClass'>): string | null {
  const titleSlot = b.slot === 'MAIN_EVENT' || (b.slot === 'CO_MAIN_EVENT' && ev.tier === 'NUMBERED_PPV');
  if (!titleSlot) return '잠정 타이틀전은 메인 이벤트(넘버링 PPV는 코메인까지)에서만';
  if (ev.bouts.some((x) => x.order !== b.order && x.isTitleFight && x.status !== 'CANCELLED' && x.weightClass === b.weightClass)) return '이 대회에는 이미 같은 체급 타이틀전이 있습니다';
  return null;
}

/** 잠정 챔피언을 랭킹 1위 자리로 (기존 1위부터 한 칸씩) */
function seatAtOne(s: GameState, f: Fighter) {
  if (f.rank === 1) return;
  const old = f.rank;
  for (const x of signedFighters(s))
    if (x.id !== f.id && x.weightClass === f.weightClass && x.rank !== null && x.rank >= 1 && (old === null || x.rank < old)) x.rank = x.rank + 1 > 15 ? null : x.rank + 1;
  f.rank = 1;
}

function crownInterim(s: GameState, wc: WeightClass, id: ID) {
  s.interimChampions[wc] = id;
  s.interimSinceWeek[wc] = s.currentWeek;
  seatAtOne(s, s.fighters[id]);
}

function clearInterim(s: GameState, wc: WeightClass) {
  s.interimChampions[wc] = null;
  s.interimSinceWeek[wc] = null;
}

/** 대회 정산 뒤: 잠정 타이틀전 → IC 등록, 통합 타이틀전 → IC 해제 (updateRankings·syncDivisions 다음에 호출) */
export function applyInterimResults(s: GameState, bouts: Bout[], eventName: string) {
  ensureInterimState(s);
  for (const b of bouts) {
    if (!b.result || b.status === 'CANCELLED') continue;
    const wc = b.weightClass;
    const winner = b.result.winnerId ? s.fighters[b.result.winnerId] : null;
    const loser = b.result.loserId ? s.fighters[b.result.loserId] : null;
    if (b.isInterimTitle) {
      if (!winner || !loser) continue; // 무승부: 잠정 벨트 공석 유지
      crownInterim(s, wc, winner.id);
      pushNews(s, {
        category: 'TITLE',
        headline: `${winner.nameKo}, ${weightClassKo(wc)} 잠정 챔피언 등극!`,
        body: `${josa(winner.nameKo, '이/가')} ${eventName}에서 ${loser.nameKo}를 꺾고 ${weightClassLabel(wc)} 잠정 타이틀을 차지했다. 정규 챔피언 ${championOf(s, wc)?.nameKo ?? ''}와의 통합 타이틀전이 다음 과제다.`,
        relatedFighterIds: [winner.id, loser.id],
      });
    } else if (b.isUnification) {
      if (!winner || !loser) continue; // 무승부: 두 벨트 그대로
      clearInterim(s, wc);
      pushNews(s, {
        category: 'TITLE',
        headline: `${weightClassKo(wc)} 벨트 통합! ${winner.nameKo}, 유일한 챔피언으로`,
        body: `${josa(winner.nameKo, '이/가')} 통합 타이틀전에서 ${loser.nameKo}를 꺾고 ${weightClassLabel(wc)} 정규 벨트와 잠정 벨트를 하나로 합쳤다.`,
        relatedFighterIds: [winner.id, loser.id],
      });
    }
  }
  syncDivisions(s);
}

/** 매주(그리고 대회 정산 뒤): IC 유효성, 공석 승계, 24주 미통합 자동 승격 */
export function maintainInterimChampions(s: GameState) {
  ensureInterimState(s);
  for (const wc of WEIGHT_CLASSES) {
    const id = s.interimChampions[wc];
    if (!id) continue;
    const ic = s.fighters[id];
    const signed = ic && ic.status !== 'FREE_AGENT' && ic.status !== 'RETIRED';
    if (!signed || ic.weightClass !== wc) {
      clearInterim(s, wc);
      continue;
    }
    const champ = championOf(s, wc);
    if (ic.rank === 0 || champ?.id === ic.id) {
      // 정규 챔피언 은퇴·체급 이동 등으로 승계됨
      clearInterim(s, wc);
      announcePromotion(s, wc, ic, '정규 챔피언 자리가 비어');
      continue;
    }
    if (!champ) {
      promote(s, wc, ic, null);
      announcePromotion(s, wc, ic, '정규 챔피언이 벨트를 반납해');
      continue;
    }
    const since = s.interimSinceWeek[wc] ?? s.currentWeek;
    const champReady = champ.status === 'ACTIVE';
    const unificationBooked = upcomingBouts(s).some(({ b }) => b.isUnification && b.weightClass === wc);
    if (champReady && !unificationBooked && s.currentWeek - since >= INTERIM_CONFIG.autoPromoteWeeks) {
      promote(s, wc, ic, champ);
      announcePromotion(s, wc, ic, `${champ.nameKo}가 ${INTERIM_CONFIG.autoPromoteWeeks}주 넘게 통합전에 나서지 않아`);
    } else if (ic.rank !== 1) seatAtOne(s, ic);
  }
  syncDivisions(s);
}

/** IC → 정규 챔피언. 기존 챔피언은 이 체급 벨트를 잃고 (주 체급이면) 1위로 */
function promote(s: GameState, wc: WeightClass, ic: Fighter, champ: Fighter | null) {
  if (champ) {
    champ.titles = (champ.titles ?? []).filter((t) => t !== wc);
    if (champ.weightClass === wc && champ.rank === 0) champ.rank = ic.rank ?? 1;
  }
  ic.rank = 0;
  ic.titles = [...new Set([wc, ...(ic.titles ?? [])])];
  clearInterim(s, wc);
  syncDivisions(s);
}

function announcePromotion(s: GameState, wc: WeightClass, ic: Fighter, why: string) {
  pushNews(s, {
    category: 'TITLE',
    headline: `${ic.nameKo}, ${weightClassKo(wc)} 잠정 챔피언에서 정규 챔피언으로 승격`,
    body: `${why} ${josa(ic.nameKo, '이/가')} ${weightClassLabel(wc)} 정규 챔피언으로 공식 승격됐다.`,
    relatedFighterIds: [ic.id],
  });
}

export function ensureInterimState(s: GameState) {
  s.interimChampions ??= emptyDivisionRecord(() => null);
  s.interimSinceWeek ??= emptyDivisionRecord(() => null);
}

/** 체급별 잠정 타이틀전 상태 (편성 화면 안내용) */
export function interimStatus(s: GameState): { wc: WeightClass; interimId: ID | null; reason: string | null }[] {
  return WEIGHT_CLASSES.map((wc) => ({ wc, interimId: interimOf(s, wc), reason: interimTitleReason(s, wc) }));
}
