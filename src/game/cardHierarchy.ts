/**
 * 카드 위계질서 (Card Hierarchy)
 * 슬롯마다 출전 자격 커트라인을 정해 톱 랭커가 프릴림에 추천·자동 편성되는 일을 막습니다.
 *
 * - MAIN_EVENT (PPV): 챔피언(타이틀전), 랭킹 1~3위, 인기도 85+ 슈퍼스타
 * - CO_MAIN_EVENT: 타이틀전(PPV: 메인과 다른 체급, 더블 타이틀전) 또는 랭킹 1~6위 컨텐더 포함 필수
 * - MAIN_CARD: 랭킹 4~15위, 또는 3연승+ 상승세 신예 vs 베테랑 문지기 (인기 70+ 스타 예외)
 * - PRELIM: 언랭커·신인·2연패+ 하위권, 랭킹 13~15위까지 (1~12위·고액 파이트머니 선수 제외)
 *
 * level 0 = 엄격(추천·자동 편성 1순위), level 1 = 완화(엄격 기준으로 슬롯을 못 채울 때: 위 슬롯은 출전 가능한 누구든).
 * 프릴림 제외 규칙(1~12위·고액 연봉·슈퍼스타)은 완화 단계에서도 그대로입니다.
 */
import type { BoutSlot, EventTier, Fighter } from '../types/game';

export const HIERARCHY_CONFIG = {
  /** PPV 메인 이벤트 슈퍼스타 인기도 */
  superstarPop: 85,
  /** PPV 메인 이벤트 랭킹 커트라인 (비타이틀전) */
  ppvMainMaxRank: 3,
  /** 타이틀 도전자 커트라인 */
  titleChallengerMaxRank: 5,
  /** 파이트 나이트 메인 이벤트 */
  fnMainMaxRank: 10,
  fnMainPop: 75,
  /** 코메인 컨텐더 커트라인 (PPV / 파이트 나이트) */
  coMainContenderRank: 6,
  fnCoMainContenderRank: 10,
  /** 메인 카드 랭킹 구간 */
  mainCardMinRank: 4,
  mainCardMaxRank: 15,
  /** 상승세 신예 (연승) */
  riserStreak: 3,
  /** 베테랑 문지기: 나이·승수 */
  gatekeeperAge: 30,
  gatekeeperWins: 14,
  /** 랭킹 밖이어도 메인 카드에 설 수 있는 스타 인기도 */
  starPop: 70,
  /** 프릴림 허용 최고 랭킹 (13~15위) */
  prelimMinRank: 13,
  /** 프릴림 제외 고액 파이트머니 */
  prelimHighPurse: 150_000,
  /** 수동으로 프릴림에 넣으면 불만을 터뜨리는 랭킹 (1~8위) */
  prelimComplaintRank: 8,
  prelimComplaintMorale: 12,
  /** 파이트 나이트(PPV 수익 없음) 자동 편성·추천은 이 파이트머니 이하 선수 우선 (흑자 유지) */
  fnPurseCap: 150_000,
} as const;

const C = HIERARCHY_CONFIG;
const ranked = (f: Fighter, lo: number, hi: number) => f.rank !== null && f.rank >= lo && f.rank <= hi;
export const isRiser = (f: Fighter) => f.record.streak >= C.riserStreak;
export const isGatekeeper = (f: Fighter) => f.age >= C.gatekeeperAge && f.record.wins >= C.gatekeeperWins;
export const isSuperstar = (f: Fighter) => f.popularity >= C.superstarPop;

/** 프릴림에 자동으로 넣으면 안 되는 선수 (랭킹 1~12위, 고액 파이트머니, 슈퍼스타, 챔피언) */
export function prelimBlockReason(f: Fighter): string | null {
  if (f.rank === 0) return '챔피언';
  if (f.rank !== null && f.rank < C.prelimMinRank) return `랭킹 ${f.rank}위 (프릴림은 13위 이하)`;
  if (f.contract.fightMoney >= C.prelimHighPurse) return `고액 파이트머니 $${Math.round(f.contract.fightMoney / 1000)}k`;
  if (isSuperstar(f)) return `슈퍼스타 (인기 ${Math.round(f.popularity)})`;
  return null;
}

/** 파이트 나이트 자동 편성·추천 예산 기준: 고액 스타는 넘버링 PPV용으로 아껴 둠 (위계 규칙과 별개, 완화 기준에서는 무시) */
export const fnBudgetOk = (f: Fighter, tier: EventTier) => tier === 'NUMBERED_PPV' || f.contract.fightMoney <= C.fnPurseCap;

/** 선수 한 명이 이 슬롯 후보가 될 수 있는지 */
export function eligibleForSlot(f: Fighter, slot: BoutSlot, tier: EventTier = 'NUMBERED_PPV', level: 0 | 1 = 0): boolean {
  const ppv = tier === 'NUMBERED_PPV';
  switch (slot) {
    case 'MAIN_EVENT':
      if (f.rank === 0) return true;
      if (level === 0) return ppv ? ranked(f, 1, C.titleChallengerMaxRank) || isSuperstar(f) : ranked(f, 1, C.fnMainMaxRank) || f.popularity >= C.fnMainPop;
      return true;
    case 'CO_MAIN_EVENT':
      // 넘버링 PPV 코메인: 다른 체급 타이틀전(더블 타이틀전) 허용
      if (f.rank === 0) return ppv;
      if (level === 0) return ranked(f, 1, 15) || f.popularity >= C.starPop;
      return true;
    case 'MAIN_CARD':
      if (f.rank === 0) return false;
      if (level === 0) return ranked(f, C.mainCardMinRank, C.mainCardMaxRank) || isRiser(f) || isGatekeeper(f) || f.popularity >= C.starPop;
      return true;
    case 'PRELIM':
      return prelimBlockReason(f) === null;
  }
}

/** 두 선수 조합이 슬롯 위계에 맞는지 (맞지 않으면 이유) */
export function pairSlotIssue(a: Fighter, b: Fighter, slot: BoutSlot, tier: EventTier = 'NUMBERED_PPV', level: 0 | 1 = 0): string | null {
  const ppv = tier === 'NUMBERED_PPV';
  for (const f of [a, b]) if (!eligibleForSlot(f, slot, tier, level)) return `${f.nameKo}: ${slotRuleText(slot, tier)}`;
  if (level === 1) return null;
  const title = a.rank === 0 || b.rank === 0;
  switch (slot) {
    case 'MAIN_EVENT': {
      if (!ppv) return null;
      if (a.rank === 0 && b.rank === 0) return null; // 챔피언 대 챔피언 슈퍼파이트
      if (title) {
        const ch = a.rank === 0 ? b : a;
        return ranked(ch, 1, C.titleChallengerMaxRank) || isSuperstar(ch) ? null : `타이틀 도전자는 랭킹 1~${C.titleChallengerMaxRank}위 또는 슈퍼스타`;
      }
      return [a, b].every((f) => ranked(f, 1, C.ppvMainMaxRank) || isSuperstar(f)) ? null : `PPV 메인 이벤트는 랭킹 1~${C.ppvMainMaxRank}위 또는 인기 ${C.superstarPop}+ 슈퍼스타끼리`;
    }
    case 'CO_MAIN_EVENT': {
      if (a.rank === 0 && b.rank === 0) return null; // 슈퍼파이트
      if (title) {
        const ch = a.rank === 0 ? b : a;
        return ranked(ch, 1, C.titleChallengerMaxRank) || isSuperstar(ch) ? null : `타이틀 도전자는 랭킹 1~${C.titleChallengerMaxRank}위 또는 슈퍼스타`;
      }
      const top = ppv ? C.coMainContenderRank : C.fnCoMainContenderRank;
      return [a, b].some((f) => ranked(f, 1, top)) ? null : `코메인에는 랭킹 1~${top}위 컨텐더가 필요합니다`;
    }
    case 'MAIN_CARD': {
      const inBand = (f: Fighter) => ranked(f, C.mainCardMinRank, C.mainCardMaxRank);
      if (inBand(a) && inBand(b)) return null;
      if ([a, b].some((f) => f.popularity >= C.starPop)) return null;
      const [x, y] = [a, b];
      const riserVsGate = (r: Fighter, g: Fighter) => isRiser(r) && (inBand(g) || isGatekeeper(g));
      return riserVsGate(x, y) || riserVsGate(y, x) ? null : '메인 카드는 랭킹 4~15위끼리, 또는 3연승 신예 vs 랭커·베테랑 문지기';
    }
    case 'PRELIM':
      return null;
  }
}

export function slotRuleText(slot: BoutSlot, tier: EventTier = 'NUMBERED_PPV'): string {
  const ppv = tier === 'NUMBERED_PPV';
  switch (slot) {
    case 'MAIN_EVENT':
      return ppv ? `챔피언·랭킹 1~${C.ppvMainMaxRank}위·인기 ${C.superstarPop}+ 슈퍼스타` : `챔피언·랭킹 1~${C.fnMainMaxRank}위·인기 ${C.fnMainPop}+`;
    case 'CO_MAIN_EVENT':
      return `랭킹 1~${ppv ? C.coMainContenderRank : C.fnCoMainContenderRank}위 컨텐더 포함${ppv ? ' · 다른 체급 타이틀전 가능' : ''}`;
    case 'MAIN_CARD':
      return `랭킹 ${C.mainCardMinRank}~${C.mainCardMaxRank}위 또는 ${C.riserStreak}연승 신예 vs 문지기`;
    case 'PRELIM':
      return `언랭커·신인·하위권, 랭킹 ${C.prelimMinRank}~15위까지`;
  }
}

/** 수동 배치 시 불만을 터뜨릴 선수 (프릴림에 들어간 랭킹 1~8위) */
export const prelimComplainers = (fighters: Fighter[], slot: BoutSlot) =>
  slot === 'PRELIM' ? fighters.filter((f) => f.rank !== null && f.rank >= 1 && f.rank <= C.prelimComplaintRank) : [];
