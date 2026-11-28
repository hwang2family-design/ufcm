/**
 * 재무 & 단체 운영 엔진 (순수 TypeScript, LLM 미사용)
 *
 * - Hype 계산 (경기별 → 대회 전체)
 * - PPV / 티켓 / 스폰서십 수익, 파이트머니·보너스·러닝개런티·대관료 지출
 * - 손익분기점 예측 (대회 편성 화면의 계산기용)
 * - 대회 정산, 단체 평판(Prestige) 변화
 * - 경기 후 선수 상태(전적, 인기도, 부상, 스카우팅 공개)와 랭킹 갱신
 */
import type {
  Bout,
  BoutSlot,
  EventTier,
  EventExpenses,
  EventFinancials,
  EventRevenue,
  Fighter,
  FighterPayout,
  FightEvent,
  FightHistoryEntry,
  HypeBreakdown,
  ID,
  InjuryInfo,
  LedgerEntry,
  Money,
  Promotion,
  RankingChange,
  Venue,
  Week,
} from '../types/game';
import { clamp, createRng, deriveSeed } from './rng';
import { developAfterFight, injuryRiskMultiplier, recoveryWeeks, type Development, type StatChange } from './careerEngine';

// ─────────────────────────────────────────────────────────────
// 설정값
// ─────────────────────────────────────────────────────────────

export const FINANCE_CONFIG = {
  /** Hype 100, Prestige 100, 기준가일 때의 PPV 구매 수 */
  ppvBaseBuys: 380_000,
  ppvReferencePrice: 60,
  ppvPriceElasticity: 1.3,
  /** 플랫폼 수수료를 뺀 단체 몫 */
  ppvNetShare: 0.5,
  ticketPriceElasticity: 1.4,
  /** 중계·현장 운영비 (11단계 경제 완화: 250k → 180k, 평판당 3k → 2.2k) */
  productionBase: 180_000,
  productionPerPrestige: 2_200,
  /** 아레나 대관료 배율 (11단계 경제 완화: 대관료 20% 인하) */
  venueRentalMult: 0.8,
  /** Hype 1당 지역 스폰서 수입 (11단계 경제 완화: 3k → 4.5k) */
  localSponsorPerHype: 4_500,
  /** 글로벌 마케팅 시설 레벨당 PPV 기본 판매량 증가 */
  marketingPpvPerLevel: 0.07,
  fightOfTheNightBonus: 50_000, // 선수 1인당
  performanceBonus: 50_000,
  shortNoticeHypePenalty: 6,
  cancelledHypePenalty: 8,
  /** 파이트 나이트 고정 중계권료: 평판 0 → $1,300,000, 평판 100 → $2,600,000 (11단계 경제 완화) */
  broadcastMin: 1_300_000,
  broadcastMax: 2_600_000,
  /** 더블 챔피언 슈퍼파이트: 경기 Hype +20, PPV 판매량 ×1.25 */
  superfightHype: 20,
  superfightPpvMult: 1.25,
  /** 정규 챔피언 vs 잠정 챔피언 통합 타이틀전 */
  unificationHype: 18,
  unificationPpvMult: 1.2,
} as const;

/** 대회 등급별 경기 수: 메인 카드 5 + 프릴림 (PPV 5 / 파이트 나이트 3) */
export const TIER_CARD: Record<EventTier, { size: number; prelims: number; label: string }> = {
  NUMBERED_PPV: { size: 10, prelims: 5, label: '넘버링 PPV' },
  FIGHT_NIGHT: { size: 8, prelims: 3, label: '파이트 나이트' },
};

/** Hype 슬롯 비중 (카드 전체 합 = 1.0): 메인 35%, 코메인 20%, 메인카드 3경기 30%, 프릴림 전체 15% */
export const SLOT_WEIGHT: Record<BoutSlot, number> = {
  MAIN_EVENT: 0.35,
  CO_MAIN_EVENT: 0.2,
  MAIN_CARD: 0.1,
  PRELIM: 0.15, // 프릴림 전체 합 → 경기당 = 0.15 / 프릴림 수
};

export function slotWeight(slot: BoutSlot, tier: EventTier = 'NUMBERED_PPV'): number {
  return slot === 'PRELIM' ? SLOT_WEIGHT.PRELIM / TIER_CARD[tier].prelims : SLOT_WEIGHT[slot];
}

/** 슬롯별 대진 변경 페널티 배율 */
const SLOT_PENALTY: Record<BoutSlot, number> = { MAIN_EVENT: 2, CO_MAIN_EVENT: 1, MAIN_CARD: 0.75, PRELIM: 0.4 };

/** 파이트 나이트 고정 중계권료 (평판 비례) */
export const broadcastRevenue = (prestige: number) =>
  Math.round(FINANCE_CONFIG.broadcastMin + (FINANCE_CONFIG.broadcastMax - FINANCE_CONFIG.broadcastMin) * (clamp(prestige, 0, 100) / 100));

const isFinish = (method: string) => method === 'KO_TKO' || method === 'SUBMISSION';
const isDebut = (f: Fighter) => f.record.wins + f.record.losses + f.record.draws === 0;

// ─────────────────────────────────────────────────────────────
// Hype
// ─────────────────────────────────────────────────────────────

export interface BoutHype {
  matchup: number;
  rivalry: number;
  starPower: number;
  total: number;
}

/** 경기 하나의 기본 Hype (0~100) */
export function calculateBoutHype(a: Fighter, b: Fighter, bout: Pick<Bout, 'isTitleFight'> & { isSuperfight?: boolean; isUnification?: boolean }): BoutHype {
  const popAvg = (a.popularity + b.popularity) / 2;
  const popMax = Math.max(a.popularity, b.popularity);
  let matchup = popAvg * 0.4 + popMax * 0.1;

  const ranks = [a.rank, b.rank];
  if (ranks.every((r) => r !== null && r <= 5)) matchup += 8;
  else if (ranks.every((r) => r !== null && r <= 10)) matchup += 4;
  for (const f of [a, b]) {
    if (f.personality === 'TRASH_TALKER' || f.personality === 'VILLAIN') matchup += 4;
    if (f.record.streak >= 5) matchup += 2;
  }

  const rivalry = Math.max(a.rivalries[b.id] ?? 0, b.rivalries[a.id] ?? 0) * 0.3;

  let starPower = 0;
  if (bout.isTitleFight) starPower += 15;
  for (const f of [a, b]) {
    if (isDebut(f) && (f.origin === 'CROSSOVER_BOXING' || f.origin === 'CROSSOVER_WRESTLING')) starPower += 10;
    else if (f.origin === 'RIVAL_MMA' && f.lastFightWeek === null) starPower += 6;
  }
  if (a.popularity >= 80 && b.popularity >= 80) starPower += 5;
  // 고별전 (은퇴 재고 설득으로 약속한 마지막 경기)
  if (a.retirement?.farewellFight || b.retirement?.farewellFight) starPower += 6;
  // 더블 챔피언 결정 슈퍼파이트
  if (bout.isSuperfight) starPower += FINANCE_CONFIG.superfightHype;
  // 정규 챔피언 vs 잠정 챔피언 통합 타이틀전
  if (bout.isUnification) starPower += FINANCE_CONFIG.unificationHype;

  const total = clamp(matchup + rivalry + starPower, 0, 100);
  return { matchup, rivalry, starPower, total };
}

/**
 * 대회 전체 사전 흥행도. 슬롯 비중(메인 35%, 코메인 20%, 메인카드 각 10%, 프릴림 합 15%)으로 경기 Hype를 합산.
 * 선수 요청 수락 보너스(+4/경기), 최근 50주 재대결 피로도(-18/경기, bout.rematchPenalty)도 반영
 */
export function calculateEventHype(event: Pick<FightEvent, 'bouts' | 'mediaDay'> & { tier?: EventTier }, fighters: Record<ID, Fighter>): HypeBreakdown {
  let matchups = 0;
  let rivalry = 0;
  let starPower = 0;
  let penalties = 0;
  let requests = 0;
  const tier = event.tier ?? 'NUMBERED_PPV';

  for (const bout of event.bouts) {
    const w = slotWeight(bout.slot, tier);
    if (bout.status === 'CANCELLED') {
      penalties += FINANCE_CONFIG.cancelledHypePenalty * (bout.slot === 'MAIN_EVENT' ? 2.5 : SLOT_PENALTY[bout.slot]);
      continue;
    }
    requests += bout.requestBonus ?? 0;
    penalties += bout.rematchPenalty ?? 0;
    const a = fighters[bout.fighterAId];
    const b = fighters[bout.fighterBId];
    if (!a || !b) continue;
    const h = calculateBoutHype(a, b, bout);
    matchups += h.matchup * w;
    rivalry += h.rivalry * w;
    starPower += h.starPower * w;
    if (bout.isShortNotice) penalties += FINANCE_CONFIG.shortNoticeHypePenalty * SLOT_PENALTY[bout.slot];
  }

  const mediaDay = event.mediaDay?.hypeBonus ?? 0;
  // 미디어데이 '여론 진화' 스탠스: 부상·대체 선수로 인한 페널티를 절반 복구
  if (event.mediaDay?.stance === 'DAMAGE_CONTROL') penalties /= 2;
  const total = clamp(Math.round(matchups + rivalry + starPower + mediaDay + requests - penalties), 0, 100);
  const r = (v: number) => Math.round(v * 10) / 10;
  return { matchups: r(matchups), rivalry: r(rivalry), starPower: r(starPower), mediaDay, requests, penalties: r(penalties), total };
}

// ─────────────────────────────────────────────────────────────
// 수익 예측
// ─────────────────────────────────────────────────────────────

/** PPV 판매량 = 사전 Hype × 단체 Prestige 비례, 가격이 비쌀수록 감소 */
export function estimatePpvBuys(hype: number, prestige: number, ppvPrice: Money, marketingLevel = 1): number {
  const c = FINANCE_CONFIG;
  const buys =
    c.ppvBaseBuys *
    Math.pow(clamp(hype, 0, 100) / 100, 2.2) *
    (0.25 + 0.75 * (clamp(prestige, 0, 100) / 100)) *
    Math.pow(c.ppvReferencePrice / Math.max(1, ppvPrice), c.ppvPriceElasticity) *
    (1 + (clamp(marketingLevel, 1, 5) - 1) * c.marketingPpvPerLevel);
  return Math.round(buys);
}

export function estimateTicketSales(venue: Venue, hype: number, prestige: number, ticketPrice: Money): number {
  const demand =
    Math.pow(clamp(hype, 0, 100) / 100, 1.2) *
    (0.7 + 0.8 * (clamp(prestige, 0, 100) / 100)) *
    Math.pow(venue.baseTicketPrice / Math.max(1, ticketPrice), FINANCE_CONFIG.ticketPriceElasticity);
  return Math.round(venue.capacity * clamp(demand, 0, 1));
}

export function calculateSponsorship(promotion: Pick<Promotion, 'sponsors' | 'prestige' | 'facilities'>, hype: number): Money {
  const contracted = promotion.sponsors
    .filter((s) => s.contractWeeksRemaining > 0 && s.minPrestige <= promotion.prestige)
    .reduce((sum, s) => sum + s.perEventPayment, 0);
  return Math.round(contracted + hype * FINANCE_CONFIG.localSponsorPerHype);
}

/** 취소되지 않은 슈퍼파이트가 있으면 PPV 판매량 +25% */
const hasSuperfight = (bouts: Bout[]) => bouts.some((b) => b.isSuperfight && b.status !== 'CANCELLED');
/** 취소되지 않은 통합 타이틀전이 있으면 PPV 판매량 +20% */
const hasUnification = (bouts: Bout[]) => bouts.some((b) => b.isUnification && b.status !== 'CANCELLED');

export function calculateRevenue(
  hype: number,
  promotion: Pick<Promotion, 'sponsors' | 'prestige' | 'facilities'>,
  venue: Venue,
  ppvPrice: Money,
  ticketPrice: Money,
  tier: EventTier = 'NUMBERED_PPV',
  superfight = false,
  unification = false,
): EventRevenue {
  // 파이트 나이트: PPV 대신 평판 비례 고정 중계권료
  const ppvBuys =
    tier === 'FIGHT_NIGHT' ? 0 : Math.round(estimatePpvBuys(hype, promotion.prestige, ppvPrice, promotion.facilities?.marketing ?? 1) * (superfight ? FINANCE_CONFIG.superfightPpvMult : 1) * (unification ? FINANCE_CONFIG.unificationPpvMult : 1));
  const ticketsSold = estimateTicketSales(venue, hype, promotion.prestige, ticketPrice);
  return {
    broadcast: tier === 'FIGHT_NIGHT' ? broadcastRevenue(promotion.prestige) : 0,
    ppvBuys,
    ppv: Math.round(ppvBuys * ppvPrice * FINANCE_CONFIG.ppvNetShare),
    ticketsSold,
    tickets: ticketsSold * ticketPrice,
    sponsorship: calculateSponsorship(promotion, hype),
  };
}

const productionCost = (prestige: number) =>
  FINANCE_CONFIG.productionBase + Math.round(prestige) * FINANCE_CONFIG.productionPerPrestige;

// ─────────────────────────────────────────────────────────────
// 손익분기점 계산기 (대회 편성 화면)
// ─────────────────────────────────────────────────────────────

export interface EventProjection {
  hype: HypeBreakdown;
  revenue: EventRevenue;
  /** 승리 수당 = 두 선수 평균으로 가정한 예상 지출 */
  expenses: EventExpenses;
  totalRevenue: Money;
  totalExpenses: Money;
  expectedNetProfit: Money;
  /** 이 Hype 이상이면 흑자. 100으로도 안 되면 null */
  breakEvenHype: number | null;
}

/** 수익 합계 (중계권 + PPV + 티켓 + 스폰서) */
export const revenueTotal = (r: EventRevenue) => (r.broadcast ?? 0) + r.ppv + r.tickets + r.sponsorship;

export function projectEventFinancials(
  event: Pick<FightEvent, 'bouts' | 'mediaDay' | 'ppvPrice' | 'ticketPrice'> & { tier?: EventTier },
  fighters: Record<ID, Fighter>,
  venue: Venue,
  promotion: Pick<Promotion, 'sponsors' | 'prestige' | 'facilities'>,
): EventProjection {
  const hype = calculateEventHype(event, fighters);
  const active = event.bouts.filter((b) => b.status !== 'CANCELLED');

  const fixed = (h: number) => {
    const revenue = calculateRevenue(h, promotion, venue, event.ppvPrice, event.ticketPrice, event.tier, hasSuperfight(event.bouts), hasUnification(event.bouts));
    let fightPurses = 0;
    let winBonuses = 0;
    let ppvRoyalties = 0;
    for (const bout of active) {
      const pair = [fighters[bout.fighterAId], fighters[bout.fighterBId]].filter(Boolean);
      for (const f of pair) {
        fightPurses += f.contract.fightMoney;
        winBonuses += f.contract.winBonus / 2;
        ppvRoyalties += (revenue.ppv * f.contract.ppvSharePercent) / 100;
      }
    }
    const expenses: EventExpenses = {
      fightPurses,
      winBonuses: Math.round(winBonuses),
      ppvRoyalties: Math.round(ppvRoyalties),
      // 보너스 1~2개 정도 나온다고 가정
      performanceBonuses: FINANCE_CONFIG.fightOfTheNightBonus * 2 + FINANCE_CONFIG.performanceBonus,
      venueRental: Math.round(venue.rentalCost * FINANCE_CONFIG.venueRentalMult),
      production: productionCost(promotion.prestige),
    };
    const totalRevenue = revenueTotal(revenue);
    const totalExpenses = Object.values(expenses).reduce((s, v) => s + v, 0);
    return { revenue, expenses, totalRevenue, totalExpenses, net: totalRevenue - totalExpenses };
  };

  const now = fixed(hype.total);
  let breakEvenHype: number | null = null;
  for (let h = 0; h <= 100; h++) {
    if (fixed(h).net >= 0) {
      breakEvenHype = h;
      break;
    }
  }

  return {
    hype,
    revenue: now.revenue,
    expenses: now.expenses,
    totalRevenue: now.totalRevenue,
    totalExpenses: now.totalExpenses,
    expectedNetProfit: now.net,
    breakEvenHype,
  };
}

// ─────────────────────────────────────────────────────────────
// 대회 정산
// ─────────────────────────────────────────────────────────────

const won = (n: number) => `$${Math.round(n).toLocaleString('en-US')}`;

/**
 * 경기가 끝난 대회(bouts[].result 채워짐)를 정산합니다.
 * hype는 대회 전에 계산해 둔 event.hype.total을 사용합니다.
 */
export function settleEvent(
  event: FightEvent,
  fighters: Record<ID, Fighter>,
  venue: Venue,
  promotion: Pick<Promotion, 'sponsors' | 'prestige' | 'facilities'>,
): EventFinancials {
  const hype = event.hype.total;
  const tier = event.tier ?? 'NUMBERED_PPV';
  const revenue = calculateRevenue(hype, promotion, venue, event.ppvPrice, event.ticketPrice, tier, hasSuperfight(event.bouts), hasUnification(event.bouts));
  const payouts: FighterPayout[] = [];
  const notes: string[] = [];

  for (const bout of event.bouts) {
    const r = bout.result;
    if (bout.status === 'CANCELLED' || !r) continue;
    for (const id of [bout.fighterAId, bout.fighterBId]) {
      const f = fighters[id];
      if (!f) continue;
      const winBonus = r.winnerId === id ? f.contract.winBonus : 0;
      const ppvRoyalty = Math.round((revenue.ppv * f.contract.ppvSharePercent) / 100);
      let performanceBonus = 0;
      if (r.isFightOfTheNight) performanceBonus += FINANCE_CONFIG.fightOfTheNightBonus;
      if (r.isPerformanceOfTheNight && r.winnerId === id) performanceBonus += FINANCE_CONFIG.performanceBonus;
      payouts.push({
        fighterId: id,
        boutId: bout.id,
        fightMoney: f.contract.fightMoney,
        winBonus,
        ppvRoyalty,
        performanceBonus,
        total: f.contract.fightMoney + winBonus + ppvRoyalty + performanceBonus,
      });
    }
    if (r.isFightOfTheNight) notes.push(`Fight of the Night: ${fighters[bout.fighterAId]?.nameKo} vs ${fighters[bout.fighterBId]?.nameKo} (퀄리티 ${r.qualityScore})`);
    if (r.isPerformanceOfTheNight && r.winnerId) notes.push(`Performance of the Night: ${fighters[r.winnerId]?.nameKo}`);
  }

  const sum = (k: keyof Omit<FighterPayout, 'fighterId' | 'boutId'>) => payouts.reduce((s, p) => s + p[k], 0);
  const expenses: EventExpenses = {
    fightPurses: sum('fightMoney'),
    winBonuses: sum('winBonus'),
    ppvRoyalties: sum('ppvRoyalty'),
    performanceBonuses: sum('performanceBonus'),
    venueRental: Math.round(venue.rentalCost * FINANCE_CONFIG.venueRentalMult),
    production: productionCost(promotion.prestige),
  };

  const totalRevenue = revenueTotal(revenue);
  const totalExpenses = Object.values(expenses).reduce((s, v) => s + v, 0);
  const netProfit = totalRevenue - totalExpenses;
  const prestige = calculatePrestigeChange(event, hype, netProfit);

  notes.unshift(
    tier === 'FIGHT_NIGHT' ? `파이트 나이트 중계권료 ${won(revenue.broadcast ?? 0)}` : `PPV ${revenue.ppvBuys.toLocaleString('en-US')}건 판매 (${won(revenue.ppv)})`,
    `관중 ${revenue.ticketsSold.toLocaleString('en-US')} / ${venue.capacity.toLocaleString('en-US')}명 (${won(revenue.tickets)})`,
  );
  notes.push(...prestige.reasons);
  notes.push(netProfit >= 0 ? `순이익 ${won(netProfit)}` : `순손실 ${won(-netProfit)}`);

  return {
    eventId: event.id,
    payouts,
    revenue,
    expenses,
    totalRevenue,
    totalExpenses,
    netProfit,
    prestigeChange: prestige.change,
    notes,
  };
}

/**
 * 평판 변화:
 * - 퀄리티 80↑ 명경기: +2 (메인 이벤트 +3)
 * - 퀄리티 40↓ 졸전: -(0.5 + Hype/40) × 슬롯 비중 → 기대가 컸을수록 크게 하락
 * - 피니시 1회당 +0.5
 * - 흥행 대박(Hype 80↑), 흑자/큰 적자
 */
export function calculatePrestigeChange(
  event: Pick<FightEvent, 'bouts'>,
  hype: number,
  netProfit: Money,
): { change: number; reasons: string[] } {
  const reasons: string[] = [];
  let change = 0;
  const slotPenalty: Record<BoutSlot, number> = { MAIN_EVENT: 1, CO_MAIN_EVENT: 0.75, MAIN_CARD: 0.5, PRELIM: 0.25 };
  const slotBonus: Record<BoutSlot, number> = { MAIN_EVENT: 3, CO_MAIN_EVENT: 2, MAIN_CARD: 1, PRELIM: 0.5 };

  for (const bout of event.bouts) {
    const r = bout.result;
    if (!r) continue;
    if (r.qualityScore >= 80) {
      const v = slotBonus[bout.slot];
      change += v;
      reasons.push(`명경기 (${slotKo(bout.slot)}, 퀄리티 ${r.qualityScore}): 평판 +${v}`);
    } else if (r.qualityScore <= 40) {
      const v = Math.round((0.5 + hype / 40) * slotPenalty[bout.slot] * 10) / 10;
      change -= v;
      reasons.push(`졸전 (${slotKo(bout.slot)}, 퀄리티 ${r.qualityScore}): 평판 -${v}`);
    }
  }
  // 피니시: 메인 카드 0.5, 프릴림 0.25
  const finished = event.bouts.filter((b) => b.result && isFinish(b.result.method) && b.result.qualityScore > 40);
  const finishBonus = finished.reduce((a, b) => a + (b.slot === 'PRELIM' ? 0.25 : 0.5), 0);
  if (finished.length > 0) {
    change += finishBonus;
    reasons.push(`피니시 ${finished.length}회: 평판 +${finishBonus}`);
  }
  if (hype >= 80) {
    change += 1;
    reasons.push('흥행 대박 (Hype 80 이상): 평판 +1');
  } else if (hype >= 65) change += 0.5;
  if (netProfit > 2_000_000) change += 1;
  else if (netProfit > 0) change += 0.5;
  else if (netProfit < -1_000_000) {
    change -= 1;
    reasons.push('대규모 적자: 평판 -1');
  }
  return { change: Math.round(clamp(change, -10, 10) * 10) / 10, reasons };
}

const slotKo = (s: BoutSlot) => (s === 'MAIN_EVENT' ? '메인' : s === 'CO_MAIN_EVENT' ? '코메인' : s === 'MAIN_CARD' ? '메인카드' : '프릴림');

// ─────────────────────────────────────────────────────────────
// 경기 후 선수 상태 갱신
// ─────────────────────────────────────────────────────────────

const INJURIES: ReadonlyArray<readonly [string, number, number]> = [
  ['안와골절', 8, 14],
  ['코뼈 골절', 4, 8],
  ['뇌진탕 증세 (의무 휴식)', 6, 10],
  ['갈비뼈 타박상', 3, 6],
  ['무릎 인대 염좌', 4, 10],
  ['손 골절', 6, 12],
  ['깊은 자상 (봉합)', 2, 4],
];

export interface FightAftermath {
  fighters: Record<ID, Fighter>;
  history: FightHistoryEntry[];
  injuries: Array<{ fighterId: ID; injury: InjuryInfo }>;
  /** 경기 후 성장·노쇠화로 능력치가 바뀐 선수 */
  developments: Array<{ fighterId: ID; changes: StatChange[]; reason: Development['reason'] }>;
}

/**
 * 전적, 연승/연패, 인기도, 사기, 계약 잔여 경기, 부상, 라이벌리를 갱신합니다.
 * 데뷔전을 치른 선수는 스카우팅 안개가 걷힙니다.
 */
export function applyFightResults(
  fighters: Record<ID, Fighter>,
  event: Pick<FightEvent, 'id' | 'bouts'>,
  week: Week,
  seed: number,
): FightAftermath {
  const next: Record<ID, Fighter> = { ...fighters };
  const history: FightHistoryEntry[] = [];
  const injuries: FightAftermath['injuries'] = [];
  const developments: FightAftermath['developments'] = [];
  const rng = createRng(deriveSeed(seed, `aftermath:${event.id}`));

  for (const bout of event.bouts) {
    const r = bout.result;
    if (bout.status === 'CANCELLED' || !r) continue;

    history.push({
      eventId: event.id,
      boutId: bout.id,
      week,
      fighterAId: bout.fighterAId,
      fighterBId: bout.fighterBId,
      winnerId: r.winnerId,
      method: r.method,
      endRound: r.endRound,
      isTitleFight: bout.isTitleFight,
      qualityScore: r.qualityScore,
      decisionType: r.decisionType,
    });

    for (const id of [bout.fighterAId, bout.fighterBId]) {
      const prev = next[id];
      if (!prev) continue;
      const opponentId = id === bout.fighterAId ? bout.fighterBId : bout.fighterAId;
      const f: Fighter = {
        ...prev,
        record: { ...prev.record },
        contract: { ...prev.contract, fightsRemaining: Math.max(0, prev.contract.fightsRemaining - 1) },
        rivalries: { ...prev.rivalries },
        scouting: { ...prev.scouting, isScouted: true },
        lastFightWeek: week,
      };
      const isWinner = r.winnerId === id;
      const isLoser = r.loserId === id;
      const finish = isFinish(r.method);
      let pop = 0;
      let morale = 0;

      if (isWinner) {
        f.record.wins++;
        if (r.method === 'KO_TKO') f.record.koWins++;
        else if (r.method === 'SUBMISSION') f.record.submissionWins++;
        else f.record.decisionWins++;
        f.record.streak = f.record.streak > 0 ? f.record.streak + 1 : 1;
        pop += 2 + (finish ? 3 : 0) + (bout.isTitleFight ? 4 : 0);
        morale += 6;
      } else if (isLoser) {
        f.record.losses++;
        f.record.streak = f.record.streak < 0 ? f.record.streak - 1 : -1;
        pop -= 1;
        // 거물 크로스오버 스타의 패배는 거품이 꺼짐
        if (prev.origin !== 'HOMEGROWN' && isDebut(prev)) pop -= 8;
        morale -= 8;
      } else {
        f.record.draws++;
        f.record.streak = 0;
      }
      if (r.qualityScore >= 80) pop += 2;
      if (r.isFightOfTheNight || (r.isPerformanceOfTheNight && isWinner)) morale += 4;

      // 라이벌리: 박빙 승부는 재대결 수요, 일방적 결과는 원한이 줄어듦
      const rivalryNow = f.rivalries[opponentId] ?? 0;
      if (r.method === 'DRAW' || r.decisionType === 'SPLIT') f.rivalries[opponentId] = clamp(rivalryNow + 25, 0, 100);
      else if (rivalryNow > 0) f.rivalries[opponentId] = clamp(rivalryNow - 15, 0, 100);
      if (f.rivalries[opponentId] === 0) delete f.rivalries[opponentId];

      // 부상
      const injuryChance = isLoser && r.method === 'KO_TKO' ? 0.65 : isLoser && r.method === 'SUBMISSION' ? 0.2 : r.endRound >= 3 && !finish ? 0.15 : 0.08;
      if (rng.chance(Math.min(0.9, injuryChance * injuryRiskMultiplier(prev)))) {
        const [description, min, max] = rng.pick(INJURIES);
        const injury: InjuryInfo = { description, weeksOut: recoveryWeeks(rng.int(min, max), prev), sinceWeek: week };
        f.injury = injury;
        f.status = 'INJURED';
        injuries.push({ fighterId: id, injury });
      }

      f.popularity = clamp(Math.round(prev.popularity + pop), 1, 100);
      f.morale = clamp(Math.round(prev.morale + morale), 0, 100);

      // 성장·노쇠화 (careerEngine)
      const dev = developAfterFight(f, rng, { won: isWinner, koLoss: isLoser && r.method === 'KO_TKO' });
      if (dev.changes.length) developments.push({ fighterId: id, changes: dev.changes, reason: dev.reason });
      next[id] = dev.fighter;
    }
  }

  return { fighters: next, history, injuries, developments };
}

/** 매주 부상 회복 처리 */
export function tickInjuries(fighters: Record<ID, Fighter>, week: Week): { fighters: Record<ID, Fighter>; recovered: ID[] } {
  const next: Record<ID, Fighter> = { ...fighters };
  const recovered: ID[] = [];
  for (const f of Object.values(fighters)) {
    if (!f.injury) continue;
    if (week - f.injury.sinceWeek >= f.injury.weeksOut) {
      next[f.id] = { ...f, injury: null, status: f.status === 'INJURED' ? 'ACTIVE' : f.status };
      recovered.push(f.id);
    }
  }
  return { fighters: next, recovered };
}

// ─────────────────────────────────────────────────────────────
// 랭킹 갱신
// ─────────────────────────────────────────────────────────────

/**
 * 규칙
 * - 타이틀전: 도전자가 이기면 새 챔피언, 전 챔피언은 1위로. 방어 성공 시 도전자 하락
 * - 하위(또는 랭킹 외) 선수가 상위 선수를 이기면 그 자리를 차지, 패자는 한 칸 밀림 (피니시 패배면 한 칸 더)
 * - 상위 선수가 이기면 피니시일 때만 한 칸 상승, 패자는 한 칸 하락
 * - 15위 밖으로 밀리면 랭킹 외(null)
 */
export function updateRankings(
  fighters: Record<ID, Fighter>,
  bouts: Bout[],
  eventId?: ID,
): { fighters: Record<ID, Fighter>; changes: RankingChange[] } {
  const next: Record<ID, Fighter> = { ...fighters };
  const changes: RankingChange[] = [];
  // 슈퍼파이트는 게임 규칙(weightClass.ts applySuperfightResult)에서 따로 반영
  const boutClass = (b: Bout) => b.weightClass ?? fighters[b.fighterAId]?.weightClass;
  const weightClasses = new Set(bouts.filter((b) => !b.isSuperfight).map(boutClass).filter(Boolean));

  for (const wc of weightClasses) {
    const signed = Object.values(fighters).filter(
      (f) => f.weightClass === wc && f.status !== 'FREE_AGENT' && f.status !== 'RETIRED',
    );
    // 챔피언: 이 체급 rank 0, 없으면 다른 체급에서 이 벨트를 가진 더블 챔피언
    let champion: ID | null =
      signed.find((f) => f.rank === 0)?.id ??
      Object.values(fighters).find((f) => f.weightClass !== wc && f.status !== 'FREE_AGENT' && f.status !== 'RETIRED' && (f.titles ?? []).includes(wc))?.id ??
      null;
    const list: ID[] = signed
      .filter((f) => f.rank !== null && f.rank > 0)
      .sort((x, y) => (x.rank ?? 99) - (y.rank ?? 99))
      .map((f) => f.id);
    const reasons = new Map<ID, RankingChange['reason']>();

    const remove = (id: ID) => {
      const i = list.indexOf(id);
      if (i >= 0) list.splice(i, 1);
    };
    const moveDown = (id: ID, n: number) => {
      const i = list.indexOf(id);
      if (i < 0) return;
      list.splice(i, 1);
      list.splice(Math.min(list.length, i + n), 0, id);
    };

    // 언더카드부터 순서대로 반영
    const ordered = bouts
      .filter((b) => b.result && b.status !== 'CANCELLED' && !b.isSuperfight && boutClass(b) === wc)
      .sort((x, y) => y.order - x.order);

    for (const bout of ordered) {
      const r = bout.result!;
      if (!r.winnerId || !r.loserId) {
        reasons.set(bout.fighterAId, 'DRAW');
        reasons.set(bout.fighterBId, 'DRAW');
        continue;
      }
      const w = r.winnerId;
      const l = r.loserId;
      const finish = isFinish(r.method);

      if (bout.isTitleFight && (champion === w || champion === l)) {
        if (champion === l) {
          champion = w;
          remove(w);
          // 다른 체급에서 온 더블 챔피언이 지면 이 체급 랭킹에는 들어오지 않음
          if (fighters[l]?.weightClass === wc) list.unshift(l);
          reasons.set(w, 'TITLE_WON');
          reasons.set(l, 'TITLE_LOST');
        } else {
          moveDown(l, finish ? 2 : 1);
          reasons.set(w, 'TITLE_DEFENDED');
          reasons.set(l, 'LOSS');
        }
        continue;
      }

      reasons.set(w, 'WIN');
      reasons.set(l, 'LOSS');
      if (l === champion) {
        // 논타이틀 슈퍼파이트에서 챔피언을 이기면 1순위 도전자
        remove(w);
        list.unshift(w);
        continue;
      }

      const wi = list.indexOf(w);
      const li = list.indexOf(l);
      if (li >= 0 && (wi === -1 || wi > li)) {
        remove(w);
        list.splice(li, 0, w);
        if (finish) moveDown(l, 1);
      } else if (li >= 0) {
        if (finish && wi > 0) {
          list.splice(wi, 1);
          list.splice(wi - 1, 0, w);
        }
        moveDown(l, 1);
      } else if (wi === -1 && list.length < 15) {
        list.push(w);
      }
    }

    const ranked = list.slice(0, 15);
    for (const f of signed) {
      const newRank = f.id === champion ? 0 : ranked.includes(f.id) ? ranked.indexOf(f.id) + 1 : null;
      const reason = reasons.get(f.id);
      if (newRank !== f.rank || reason) {
        changes.push({ fighterId: f.id, previousRank: f.rank, newRank, reason: reason ?? 'SHIFTED', eventId });
      }
      if (newRank !== f.rank) next[f.id] = { ...(next[f.id] ?? f), rank: newRank };
    }
  }

  return { fighters: next, changes };
}

// ─────────────────────────────────────────────────────────────
// 대회 종료 일괄 처리 (스토어에서 한 번에 호출)
// ─────────────────────────────────────────────────────────────

export interface EventConclusion {
  event: FightEvent;
  fighters: Record<ID, Fighter>;
  promotion: Promotion;
  history: FightHistoryEntry[];
  rankingChanges: RankingChange[];
  injuries: FightAftermath['injuries'];
  developments: FightAftermath['developments'];
  ledger: LedgerEntry[];
}

/**
 * simulateEvent로 결과가 채워진 대회를 받아
 * 정산 → 선수 상태 → 랭킹 → 단체 자금/평판 순서로 반영한 새 상태를 돌려줍니다.
 * 정산은 경기 전 선수 계약 기준, 랭킹은 경기 후 상태 기준으로 계산합니다.
 */
export function concludeEvent(
  event: FightEvent,
  fighters: Record<ID, Fighter>,
  venue: Venue,
  promotion: Promotion,
  week: Week,
  seed: number,
): EventConclusion {
  const financials = settleEvent(event, fighters, venue, promotion);
  const aftermath = applyFightResults(fighters, event, week, seed);
  const ranking = updateRankings(aftermath.fighters, event.bouts, event.id);

  const prestige = clamp(Math.round((promotion.prestige + financials.prestigeChange) * 10) / 10, 0, 100);
  const ottDelta = clamp(financials.prestigeChange * 1.5 + financials.netProfit / 2_000_000, -5, 6);

  const ledger: LedgerEntry[] = [
    { id: `${event.id}-rev`, week, category: 'EVENT_REVENUE', amount: financials.totalRevenue, description: `${event.name} 수익`, relatedId: event.id },
    { id: `${event.id}-exp`, week, category: 'EVENT_EXPENSE', amount: -financials.totalExpenses, description: `${event.name} 지출`, relatedId: event.id },
  ];

  return {
    event: { ...event, status: 'COMPLETED', financials },
    fighters: ranking.fighters,
    promotion: {
      ...promotion,
      funds: promotion.funds + financials.netProfit,
      prestige,
      ottDealProgress: clamp(Math.round((promotion.ottDealProgress + ottDelta) * 10) / 10, 0, 100),
      eventsHeld: promotion.eventsHeld + 1,
    },
    history: aftermath.history,
    rankingChanges: ranking.changes,
    injuries: aftermath.injuries,
    developments: aftermath.developments,
    ledger,
  };
}
