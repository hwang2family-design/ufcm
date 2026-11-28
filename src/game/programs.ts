/**
 * 3대 등용문: DWCS(컨텐더 시리즈) · Road to UFC(8강 토너먼트) · TUF(디 얼티밋 파이터)
 *
 * - DWCS: 연 1시즌 5주. 매주 자동 생성 신예 + 플레이어가 초청한 저비용 FA로 4~5경기.
 *   화끈한 피니시(KO/SUB)나 명경기(퀄리티 75+) 승자만 [정식 계약 체결 ($12k/$12k)] 후보가 됨
 * - RTU: 연 1회 아시아·글로벌 신예 + 초청 FA 8명. 8강 → 4강 → 결승을 파이트 나이트 프릴림 특별 경기로 진행,
 *   기한 안에 파이트 나이트가 없으면 자체 녹화 경기로 진행. 우승자 정식 계약
 * - TUF: 12주 시즌. 라이벌 관계 톱 랭커 2명을 코치로 지명, 매주 갈등 기사, 12주차 피날레 파이트 나이트에서
 *   TUF 결승 + 코치 맞대결 동시 성사. 우승자 정식 계약
 *
 * 각 프로그램은 52주에 한 번 개막할 수 있습니다.
 */
import type { Bout, Fighter, GameState, ID, ProgramBout, ProgramKind, ProgramSeason, WeightClass } from '../types/game';
import { activeClasses } from './weightClass';
import { simulateFight, josa } from '../engine/matchSimulator';
import { deriveSeed, type Rng } from '../engine/rng';
import { overallRating } from '../engine/stats';
import { getNextAvailableWeek } from '../engine/readiness';
import { addLedger, clone, newId, pushInbox, rankLabel, recordText, signedFighters, usd, weekRng } from './core';
import { generateProspect } from './contenders';
import { pushNews } from './news';
import { staffEffects } from './staff';
import { bookedElsewhere, createEvent, FIGHT_NIGHT_MAX_CAPACITY, findEvent, MAX_UPCOMING_EVENTS, setBout } from './eventPlanner';
import { weekLabel } from './calendar';

export const PROGRAM_CONFIG = {
  DWCS: { weeks: 5, bouts: [4, 5] as const, launchCost: 120_000, weeklyCost: 45_000, weeklyRevenue: 25_000, offerQuality: 75 },
  RTU: { participants: 8, launchCost: 150_000, firstStageWeeks: 2, stageGap: 4, grace: 3, standaloneCost: 60_000 },
  TUF: { participants: 8, weeks: 12, launchCost: 400_000, weeklyCost: 70_000, weeklyRevenue: 55_000, finalePrestige: 2, rivalryPerWeek: 3 },
  /** 정식 계약 조건 */
  contract: { fightMoney: 12_000, winBonus: 12_000, fights: 4 },
  /** 초청 가능한 저비용 FA: 요구 파이트머니 상한 / 초청비 */
  inviteMaxFightMoney: 40_000,
  inviteCost: 5_000,
  /** 같은 프로그램 재개막 간격 */
  cooldownWeeks: 52,
} as const;

export const PROGRAM_INFO: Record<ProgramKind, { name: string; short: string; desc: string }> = {
  DWCS: { name: '데이나 화이트 컨텐더 시리즈', short: 'DWCS', desc: '5주 시즌 · 매주 4~5경기 · 피니시·명경기 승자에게 정식 계약 제안' },
  RTU: { name: 'Road to UFC', short: 'RTU', desc: '아시아·글로벌 신예 8강 토너먼트 · 파이트 나이트 프릴림에서 8강 → 4강 → 결승' },
  TUF: { name: '디 얼티밋 파이터', short: 'TUF', desc: '12주 시즌 · 라이벌 톱 랭커 2명이 코치 · 피날레에서 TUF 결승 + 코치 맞대결' },
};

const STAGES = ['8강', '4강', '결승'] as const;

export const programSeasons = (s: Pick<GameState, 'programs'>) => s.programs ?? [];
export const activeSeason = (s: Pick<GameState, 'programs'>, kind: ProgramKind) => programSeasons(s).find((x) => x.kind === kind && x.status === 'ACTIVE');
export const lastSeason = (s: Pick<GameState, 'programs'>, kind: ProgramKind) =>
  programSeasons(s)
    .filter((x) => x.kind === kind)
    .sort((a, b) => b.startWeek - a.startWeek)[0];

/** 개막 가능 여부 (불가하면 이유) */
export function launchBlock(s: GameState, kind: ProgramKind): string | null {
  if (activeSeason(s, kind)) return '이미 시즌이 진행 중입니다';
  const last = lastSeason(s, kind);
  if (last && s.currentWeek - last.startWeek < PROGRAM_CONFIG.cooldownWeeks) return `연 1회: ${weekLabel(s, last.startWeek + PROGRAM_CONFIG.cooldownWeeks)}부터 다시 열 수 있습니다`;
  const cost = PROGRAM_CONFIG[kind].launchCost;
  if (s.promotion.funds < cost) return `개막 비용 ${usd(cost)}가 부족합니다`;
  return null;
}

const inProgram = (s: GameState, id: ID) =>
  programSeasons(s).some((x) => (x.status === 'ACTIVE' && (x.participantIds.includes(id) || x.invitedIds.includes(id))) || x.offers.some((o) => o.fighterId === id && o.status === 'OPEN'));

/** 초청 가능한 저비용 FA */
export function inviteCandidates(s: GameState): Fighter[] {
  return s.freeAgentIds
    .map((id) => s.fighters[id])
    .filter((f) => f && f.status === 'FREE_AGENT' && f.contract.fightMoney <= PROGRAM_CONFIG.inviteMaxFightMoney && f.age <= 34 && !inProgram(s, f.id))
    .sort((a, b) => overallRating(b.stats) - overallRating(a.stats));
}

/** TUF 코치 후보: 랭킹 1~10위(챔피언 제외) 두 명, 피날레 주차에 출전 가능, 라이벌 수치가 높은 순 */
export function coachCandidates(s: GameState, finaleWeek = s.currentWeek + PROGRAM_CONFIG.TUF.weeks, weightClass?: WeightClass): Array<{ a: Fighter; b: Fighter; rivalry: number }> {
  const pool = signedFighters(s).filter(
    (f) => (!weightClass || f.weightClass === weightClass) && f.rank !== null && f.rank >= 1 && f.rank <= 10 && (f.status === 'ACTIVE' || f.status === 'INJURED') && getNextAvailableWeek(f, s.fightHistory) <= finaleWeek && !bookedElsewhere(s, '', f.id),
  );
  const out: Array<{ a: Fighter; b: Fighter; rivalry: number }> = [];
  for (let i = 0; i < pool.length; i++)
    for (let j = i + 1; j < pool.length; j++) {
      const [a, b] = [pool[i], pool[j]];
      if (a.weightClass !== b.weightClass) continue; // 코치 맞대결은 같은 체급끼리
      const rivalry = Math.max(a.rivalries[b.id] ?? 0, b.rivalries[a.id] ?? 0);
      out.push({ a, b, rivalry });
    }
  return out.sort((x, y) => y.rivalry - x.rivalry || x.a.rank! + x.b.rank! - (y.a.rank! + y.b.rank!)).slice(0, 5);
}

function makeParticipant(s: GameState, rng: Rng, kind: ProgramKind, asian = false, weightClass?: WeightClass): Fighter {
  let p = generateProspect(s, rng, staffEffects(s).prospectBonus, weightClass);
  for (let i = 0; asian && i < 6 && !['KOR', 'JPN'].includes(p.nationality); i++) {
    s.idCounter -= 1; // 버린 후보의 ID 재사용
    p = generateProspect(s, rng, staffEffects(s).prospectBonus, p.weightClass);
  }
  p.programOrigin = kind;
  p.bio = `${PROGRAM_INFO[kind].name} 참가자. ${p.bio.split('. ').slice(1).join('. ')}`;
  p.personaTags = [...(p.personaTags ?? []), PROGRAM_INFO[kind].short];
  s.fighters[p.id] = p;
  return p;
}

const newProgramBout = (s: GameState, season: ProgramSeason, stage: string, week: number, a: ID, b: ID): ProgramBout => ({
  id: newId(s, 'pb'),
  program: season.kind,
  seasonId: season.id,
  stage,
  week,
  fighterAId: a,
  fighterBId: b,
});

/** 같은 체급 안에서 전력이 비슷한 순서로 짝짓기 (1-2, 3-4 …) */
function pairUp(ids: ID[], s: GameState): Array<[ID, ID]> {
  const sorted = [...ids].sort((a, b) => overallRating(s.fighters[b].stats) - overallRating(s.fighters[a].stats));
  const out: Array<[ID, ID]> = [];
  const classes = [...new Set(sorted.map((id) => s.fighters[id].weightClass))];
  for (const wc of classes) {
    const group = sorted.filter((id) => s.fighters[id].weightClass === wc);
    for (let i = 0; i + 1 < group.length; i += 2) out.push([group[i], group[i + 1]]);
  }
  return out;
}

/** RTU 시즌 체급: 초청 FA가 가장 많은 체급, 없으면 운영 체급 중 하나 */
function pickSeasonClass(s: GameState, rng: Rng, invites: ID[]): WeightClass {
  const classes = activeClasses(s);
  if (classes.length <= 1) return classes[0] ?? 'LIGHTWEIGHT';
  const count = new Map<WeightClass, number>();
  for (const id of invites) count.set(s.fighters[id].weightClass, (count.get(s.fighters[id].weightClass) ?? 0) + 1);
  const best = [...count.entries()].sort((a, b) => b[1] - a[1])[0];
  return best ? best[0] : rng.pick(classes);
}

/** 토너먼트 시드 (1-8, 4-5, 2-7, 3-6) */
function seedBracket(ids: ID[], s: GameState): Array<[ID, ID]> {
  const sorted = [...ids].sort((a, b) => overallRating(s.fighters[b].stats) - overallRating(s.fighters[a].stats));
  const idx = [[0, 7], [3, 4], [1, 6], [2, 5]];
  return idx.filter(([a, b]) => sorted[a] && sorted[b]).map(([a, b]) => [sorted[a], sorted[b]]);
}

/**
 * 시즌 개막. invitedIds = 플레이어가 초청한 저비용 FA, coachIds = TUF 코치 (없으면 자동 지명)
 */
export function launchProgram(state: GameState, kind: ProgramKind, invitedIds: ID[] = [], opts: { coachIds?: [ID, ID]; weightClass?: WeightClass } = {}): GameState {
  const block = launchBlock(state, kind);
  if (block) throw new Error(block);
  const okInvites = new Set(inviteCandidates(state).map((f) => f.id));
  const max = kind === 'DWCS' ? PROGRAM_CONFIG.DWCS.bouts[1] * 2 * PROGRAM_CONFIG.DWCS.weeks : PROGRAM_CONFIG[kind].participants;
  const invites = [...new Set(invitedIds)].filter((id) => okInvites.has(id)).slice(0, kind === 'DWCS' ? max : PROGRAM_CONFIG[kind].participants);
  let s = clone(state);
  const rng = weekRng(s, `program-launch:${kind}`);
  const season: ProgramSeason = {
    id: newId(s, 'prg'),
    kind,
    season: programSeasons(s).filter((x) => x.kind === kind).length + 1,
    startWeek: s.currentWeek,
    endWeek: s.currentWeek + (kind === 'DWCS' ? PROGRAM_CONFIG.DWCS.weeks : kind === 'TUF' ? PROGRAM_CONFIG.TUF.weeks : PROGRAM_CONFIG.RTU.firstStageWeeks + PROGRAM_CONFIG.RTU.stageGap * 2),
    status: 'ACTIVE',
    participantIds: [],
    invitedIds: invites,
    bouts: [],
    offers: [],
  };
  addLedger(s, 'OTHER', -PROGRAM_CONFIG[kind].launchCost - invites.length * PROGRAM_CONFIG.inviteCost, `${PROGRAM_INFO[kind].name} 시즌 ${season.season} 개막${invites.length ? ` (FA 초청 ${invites.length}명)` : ''}`);

  // TUF 코치를 먼저 정해 시즌 체급을 맞춤
  let coaches: [Fighter, Fighter] | null = null;
  if (kind === 'TUF') {
    if (opts.coachIds) {
      const [a, b] = opts.coachIds.map((id) => s.fighters[id]);
      if (!a || !b || a.id === b.id) throw new Error('코치 두 명을 골라 주세요');
      if (a.weightClass !== b.weightClass) throw new Error('TUF 코치는 같은 체급이어야 합니다 (피날레 맞대결)');
      if (opts.weightClass && a.weightClass !== opts.weightClass) throw new Error('TUF 코치는 개최 체급 선수여야 합니다');
      coaches = [a, b];
    } else {
      const c = coachCandidates(s, s.currentWeek + PROGRAM_CONFIG.TUF.weeks, opts.weightClass)[0];
      if (c) coaches = [c.a, c.b];
    }
    if (!coaches) throw new Error('피날레 주차에 맞붙을 수 있는 랭킹 1~10위 코치 후보가 없습니다');
  }

  if (kind === 'RTU' || kind === 'TUF') {
    if (opts.weightClass && !activeClasses(s).includes(opts.weightClass)) throw new Error('운영 중인 체급만 개최할 수 있습니다');
    const wc = kind === 'TUF' ? coaches![0].weightClass : opts.weightClass ?? pickSeasonClass(s, rng, invites);
    if (activeClasses(s).length > 1) season.weightClass = wc;
    const need = PROGRAM_CONFIG[kind].participants;
    // 시즌 체급이 아닌 초청 FA는 제외 (초청비는 환불)
    const ids = invites.filter((id) => s.fighters[id].weightClass === wc);
    const dropped = invites.length - ids.length;
    if (dropped) {
      season.invitedIds = ids;
      addLedger(s, 'OTHER', dropped * PROGRAM_CONFIG.inviteCost, `${PROGRAM_INFO[kind].name}: 다른 체급 초청 ${dropped}명 취소 (초청비 환불)`);
    }
    while (ids.length < need) ids.push(makeParticipant(s, rng, kind, kind === 'RTU', season.weightClass).id);
    season.participantIds = ids;
  }

  if (kind === 'RTU') {
    season.nextStageWeek = s.currentWeek + PROGRAM_CONFIG.RTU.firstStageWeeks;
    for (const [a, b] of seedBracket(season.participantIds, s)) season.bouts.push(newProgramBout(s, season, '8강', season.nextStageWeek, a, b));
  }

  if (kind === 'TUF') {
    const finaleWeek = s.currentWeek + PROGRAM_CONFIG.TUF.weeks;
    if (!coaches) throw new Error('피날레 주차에 맞붙을 수 있는 랭킹 1~10위 코치 후보가 없습니다');
    season.coachIds = [coaches[0].id, coaches[1].id];
    // 라이벌 관계가 약하면 시즌 시작과 함께 불꽃이 튐
    for (const [x, y] of [coaches, [coaches[1], coaches[0]]] as const) x.rivalries[y.id] = Math.max(x.rivalries[y.id] ?? 0, 40);
    // 팀 드래프트 (스네이크)
    const order = [...season.participantIds].sort((a, b) => overallRating(s.fighters[b].stats) - overallRating(s.fighters[a].stats));
    season.teams = {};
    order.forEach((id, i) => (season.teams![id] = coaches![[0, 1, 1, 0][i % 4]].id));
    // 8강: 팀 대항전 (A팀 n번 vs B팀 n번), 3~6주차에 한 경기씩
    const teamA = order.filter((id) => season.teams![id] === coaches![0].id);
    const teamB = order.filter((id) => season.teams![id] === coaches![1].id);
    teamA.forEach((a, i) => teamB[3 - i] && season.bouts.push(newProgramBout(s, season, '8강', s.currentWeek + 3 + i, a, teamB[3 - i])));
    // 피날레 파이트 나이트: 코치 맞대결 메인 이벤트
    if (s.upcomingEvents.length >= MAX_UPCOMING_EVENTS) throw new Error(`계획표가 가득 찼습니다 (최대 ${MAX_UPCOMING_EVENTS}개). TUF 피날레 대회를 잡을 수 없습니다`);
    const taken = new Set(s.upcomingEvents.map((e) => e.week));
    let fw = finaleWeek;
    while (taken.has(fw) && fw < finaleWeek + 4) fw++;
    if (taken.has(fw)) throw new Error('피날레 주차 근처에 이미 대회가 잡혀 있습니다');
    const venue = [...s.venues].filter((v) => v.prestigeRequired <= s.promotion.prestige && v.capacity <= FIGHT_NIGHT_MAX_CAPACITY).sort((a, b) => b.capacity - a.capacity)[0];
    if (!venue) throw new Error('피날레를 열 수 있는 경기장이 없습니다');
    const before = new Set(s.upcomingEvents.map((e) => e.id));
    s = createEvent(s, { venueId: venue.id, week: fw, tier: 'FIGHT_NIGHT', name: `${s.promotion.shortName} TUF ${season.season} Finale` });
    const ev = s.upcomingEvents.find((e) => !before.has(e.id))!;
    s = setBout(s, ev.id, 0, coaches[0].id, coaches[1].id);
    season.finaleEventId = ev.id;
    season.endWeek = fw;
    pushNews(s, {
      category: 'PROGRAM',
      headline: `TUF 시즌 ${season.season} 확정! 코치 ${coaches[0].nameKo}(${rankLabel(coaches[0].rank)}) vs ${coaches[1].nameKo}(${rankLabel(coaches[1].rank)})`,
      body: `${s.promotion.shortName}가 ${PROGRAM_INFO.TUF.name} 시즌 ${season.season}을 시작한다. 두 코치는 ${weekLabel(s, fw)} 피날레에서 직접 맞붙는다. 참가자 ${season.participantIds.length}명.`,
      relatedFighterIds: [...season.coachIds],
      relatedEventId: ev.id,
      vars: { A: s.fighters[teamA[0]]?.nameKo ?? '', B: coaches[1].nameKo },
    });
  }

  s.programs = [...programSeasons(s), season];
  pushInbox(s, {
    category: 'PROGRAMS',
    sender: `${PROGRAM_INFO[kind].short} 운영팀`,
    priority: 'NORMAL',
    title: `${PROGRAM_INFO[kind].name} 시즌 ${season.season} 개막`,
    body:
      kind === 'DWCS'
        ? `다음 주부터 ${PROGRAM_CONFIG.DWCS.weeks}주 동안 매주 ${PROGRAM_CONFIG.DWCS.bouts[0]}~${PROGRAM_CONFIG.DWCS.bouts[1]}경기를 녹화합니다. 피니시나 명경기를 펼친 승자에게만 정식 계약을 제안할 수 있습니다.${invites.length ? `\n초청 FA: ${invites.map((id) => s.fighters[id].nameKo).join(', ')}` : ''}`
        : kind === 'RTU'
          ? `참가자 8명: ${season.participantIds.map((id) => s.fighters[id].nameKo).join(', ')}\n8강은 ${weekLabel(s, season.nextStageWeek!)} 이후 첫 파이트 나이트 프릴림에서 열립니다 (${PROGRAM_CONFIG.RTU.grace}주 안에 파이트 나이트가 없으면 자체 녹화).`
          : `코치: ${season.coachIds!.map((id) => s.fighters[id].nameKo).join(' vs ')}\n피날레: ${findEvent(s, season.finaleEventId!)?.name} (${weekLabel(s, season.endWeek)}). 메인 이벤트는 코치 맞대결로 미리 잡아 두었습니다. 나머지 슬롯은 직접 채워 주세요.`,
    relatedFighterIds: kind === 'TUF' ? [...season.coachIds!] : season.participantIds.slice(0, 8),
  });
  return s;
}

// ─────────────────────────────────────────────────────────────
// 경기 시뮬레이션 · 결과 반영
// ─────────────────────────────────────────────────────────────

function simulateProgramBout(s: GameState, pb: ProgramBout) {
  const a = s.fighters[pb.fighterAId];
  const b = s.fighters[pb.fighterBId];
  const bout: Pick<Bout, 'id' | 'rounds' | 'isTitleFight' | 'shortNoticeFighterId'> & { slot: Bout['slot'] } = { id: pb.id, rounds: 3, isTitleFight: false, slot: 'PRELIM' };
  const r = simulateFight(bout, a, b, { seed: deriveSeed(s.rngSeed, `program:${pb.id}`), keepTurnLogs: false });
  const { turnLogs: _drop, ...rest } = r;
  void _drop;
  pb.result = rest;
}

/** 무승부·노콘테스트면 유효타가 많은 쪽이 다음 라운드 진출 */
export const advancer = (pb: ProgramBout): ID => {
  const r = pb.result!;
  if (r.winnerId) return r.winnerId;
  return r.stats[0].significantStrikesLanded >= r.stats[1].significantStrikesLanded ? pb.fighterAId : pb.fighterBId;
};

function applyRecord(s: GameState, pb: ProgramBout) {
  const r = pb.result!;
  for (const id of [pb.fighterAId, pb.fighterBId]) {
    const f = s.fighters[id];
    if (!f) continue;
    f.lastFightWeek = s.currentWeek;
    if (!r.winnerId) {
      f.record.draws += 1;
      f.record.streak = 0;
      continue;
    }
    if (r.winnerId === id) {
      f.record.wins += 1;
      if (r.method === 'KO_TKO') f.record.koWins += 1;
      else if (r.method === 'SUBMISSION') f.record.submissionWins += 1;
      else f.record.decisionWins += 1;
      f.record.streak = Math.max(0, f.record.streak) + 1;
      f.popularity = Math.min(100, f.popularity + (r.method === 'DECISION' ? 2 : 4));
    } else {
      f.record.losses += 1;
      f.record.streak = Math.min(0, f.record.streak) - 1;
    }
  }
}

/** 프로그램 경기 결과 한 줄 */
export function programBoutLine(s: Pick<GameState, 'fighters'>, pb: ProgramBout): string {
  const a = s.fighters[pb.fighterAId];
  const b = s.fighters[pb.fighterBId];
  if (!pb.result) return `${a?.nameKo} vs ${b?.nameKo}`;
  const r = pb.result;
  const how = r.method === 'KO_TKO' ? `${r.endRound}R KO/TKO` : r.method === 'SUBMISSION' ? `${r.endRound}R 서브미션` : r.method === 'DECISION' ? '판정' : '무승부';
  const w = r.winnerId ? s.fighters[r.winnerId]?.nameKo : null;
  return `${a?.nameKo} vs ${b?.nameKo} → ${w ? `${w} ${how}승` : how} (퀄리티 ${r.qualityScore})`;
}

const isOfferWorthy = (pb: ProgramBout) => Boolean(pb.result?.winnerId && (pb.result.method === 'KO_TKO' || pb.result.method === 'SUBMISSION' || pb.result.qualityScore >= PROGRAM_CONFIG.DWCS.offerQuality));

function signContract(s: GameState, f: Fighter, kind: ProgramKind) {
  const c = PROGRAM_CONFIG.contract;
  f.status = 'ACTIVE';
  f.contract = { fightMoney: c.fightMoney, winBonus: c.winBonus, ppvSharePercent: 0, fightsRemaining: c.fights, signingBonus: 0 };
  f.joinedWeek = s.currentWeek;
  f.scouting = { ...f.scouting, isScouted: true };
  f.morale = Math.min(100, f.morale + 10);
  f.programOrigin = f.programOrigin ?? kind;
  s.freeAgentIds = s.freeAgentIds.filter((id) => id !== f.id);
}

/** 시즌 종료: 계약 못 딴 참가자는 FA 시장으로 */
function completeSeason(s: GameState, season: ProgramSeason) {
  season.status = 'COMPLETED';
  season.endWeek = s.currentWeek;
  for (const id of new Set([...season.participantIds, ...season.invitedIds])) {
    const f = s.fighters[id];
    if (f && f.status === 'FREE_AGENT' && !s.freeAgentIds.includes(id)) s.freeAgentIds.push(id);
  }
}

// ─────────────────────────────────────────────────────────────
// DWCS
// ─────────────────────────────────────────────────────────────

function runDwcsWeek(s: GameState, season: ProgramSeason) {
  const ep = s.currentWeek - season.startWeek;
  const rng = weekRng(s, `dwcs:${season.id}`);
  const n = rng.int(PROGRAM_CONFIG.DWCS.bouts[0], PROGRAM_CONFIG.DWCS.bouts[1]);
  const fought = new Set(season.bouts.flatMap((b) => [b.fighterAId, b.fighterBId]));
  const invites = season.invitedIds.filter((id) => !fought.has(id) && s.fighters[id]?.status === 'FREE_AGENT').slice(0, n * 2);
  const ids = [...invites];
  // 체급별로 짝이 맞도록: 홀수로 남은 체급에 같은 체급 유망주 한 명씩, 나머지는 두 명씩 같은 체급
  const multi = activeClasses(s).length > 1;
  if (multi) {
    for (const wc of new Set(invites.map((id) => s.fighters[id].weightClass))) {
      if (invites.filter((id) => s.fighters[id].weightClass === wc).length % 2) ids.push(makeParticipant(s, rng, 'DWCS', false, wc).id);
    }
  }
  while (ids.length < n * 2) {
    const p = makeParticipant(s, rng, 'DWCS');
    ids.push(p.id);
    if (multi && ids.length < n * 2 + 1) ids.push(makeParticipant(s, rng, 'DWCS', false, p.weightClass).id);
  }
  season.participantIds.push(...ids.filter((id) => !season.participantIds.includes(id)));
  const bouts = pairUp(ids, s).map(([a, b]) => newProgramBout(s, season, `${ep}주차`, s.currentWeek, a, b));
  for (const pb of bouts) {
    simulateProgramBout(s, pb);
    applyRecord(s, pb);
    season.bouts.push(pb);
    if (isOfferWorthy(pb)) {
      const r = pb.result!;
      season.offers.push({
        fighterId: r.winnerId!,
        boutId: pb.id,
        reason: r.method === 'KO_TKO' ? `${r.endRound}R KO/TKO 피니시` : r.method === 'SUBMISSION' ? `${r.endRound}R 서브미션 피니시` : `명경기 판정승 (퀄리티 ${r.qualityScore})`,
        status: 'OPEN',
      });
    }
  }
  addLedger(s, 'OTHER', PROGRAM_CONFIG.DWCS.weeklyRevenue - PROGRAM_CONFIG.DWCS.weeklyCost, `DWCS 시즌 ${season.season} ${ep}주차 녹화 (중계 수입 - 제작비)`);
  const offers = season.offers.filter((o) => bouts.some((b) => b.id === o.boutId));
  pushInbox(s, {
    category: 'PROGRAMS',
    sender: 'DWCS 운영팀',
    priority: offers.length ? 'NORMAL' : 'LOW',
    title: `DWCS 시즌 ${season.season} ${ep}주차: ${bouts.length}경기, 계약 후보 ${offers.length}명`,
    body: bouts.map((b) => `• ${programBoutLine(s, b)}`).join('\n') + (offers.length ? `\n\n[컨텐더 / TUF] 탭에서 ${offers.map((o) => s.fighters[o.fighterId].nameKo).join(', ')}의 정식 계약 여부를 결정하세요.` : '\n\n이번 주는 계약을 줄 만한 화끈한 승자가 없었습니다.'),
    relatedFighterIds: offers.map((o) => o.fighterId),
  });
  if (ep >= PROGRAM_CONFIG.DWCS.weeks) completeSeason(s, season);
}

/** DWCS 정식 계약 체결 */
export function signProgramOffer(state: GameState, seasonId: ID, fighterId: ID): GameState {
  const s = clone(state);
  const season = programSeasons(s).find((x) => x.id === seasonId);
  const offer = season?.offers.find((o) => o.fighterId === fighterId && o.status === 'OPEN');
  const f = s.fighters[fighterId];
  if (!season || !offer || !f || f.status !== 'FREE_AGENT') throw new Error('계약할 수 있는 후보가 아닙니다');
  signContract(s, f, season.kind);
  offer.status = 'SIGNED';
  pushNews(s, {
    category: 'PROGRAM',
    headline: `${f.nameKo}, ${PROGRAM_INFO[season.kind].short}에서 ${s.promotion.shortName} 계약 따냈다`,
    body: `${josa(f.nameKo, '이/가')} ${offer.reason}로 대표의 눈도장을 받았다. ${recordText(f)}, ${f.age}세.`,
    relatedFighterIds: [f.id],
    vars: { A: f.nameKo },
  });
  return s;
}

export function passProgramOffer(state: GameState, seasonId: ID, fighterId: ID): GameState {
  const s = clone(state);
  const offer = programSeasons(s).find((x) => x.id === seasonId)?.offers.find((o) => o.fighterId === fighterId && o.status === 'OPEN');
  if (!offer) return state;
  offer.status = 'PASSED';
  const f = s.fighters[fighterId];
  if (f && f.status === 'FREE_AGENT' && !s.freeAgentIds.includes(f.id)) s.freeAgentIds.push(f.id);
  return s;
}

// ─────────────────────────────────────────────────────────────
// RTU · TUF 토너먼트 진행
// ─────────────────────────────────────────────────────────────

/** 지금 단계의 경기 (결과 없는 것) */
const openStage = (season: ProgramSeason) => season.bouts.filter((b) => !b.result);

/** 단계가 끝났으면 다음 단계 대진 생성 / 결승이면 우승자 계약 */
function advanceTournament(s: GameState, season: ProgramSeason) {
  if (openStage(season).length) return;
  const last = STAGES.filter((st) => season.bouts.some((b) => b.stage === st)).pop();
  if (!last) return;
  const winners = season.bouts.filter((b) => b.stage === last).map(advancer);
  if (last === '결승') {
    const champ = s.fighters[winners[0]];
    season.winnerId = champ.id;
    signContract(s, champ, season.kind);
    if (season.kind === 'TUF') s.promotion.prestige = Math.min(100, s.promotion.prestige + PROGRAM_CONFIG.TUF.finalePrestige);
    pushNews(s, {
      category: 'PROGRAM',
      headline: `${PROGRAM_INFO[season.kind].name} 시즌 ${season.season} 우승: ${champ.nameKo}! ${s.promotion.shortName} 정식 계약`,
      body: `${josa(champ.nameKo, '이/가')} 토너먼트를 제패하고 정식 계약을 따냈다 (${recordText(champ)}).${season.kind === 'TUF' && season.teams ? ` 소속 팀 코치: ${s.fighters[season.teams[champ.id]]?.nameKo}.` : ''}`,
      relatedFighterIds: [champ.id],
      vars: { A: champ.nameKo },
    });
    pushInbox(s, {
      category: 'PROGRAMS',
      sender: `${PROGRAM_INFO[season.kind].short} 운영팀`,
      priority: 'NORMAL',
      title: `${PROGRAM_INFO[season.kind].short} 시즌 ${season.season} 우승자 ${champ.nameKo} 정식 계약 ($12k/$12k)`,
      body: `${josa(champ.nameKo, '이/가')} 우승했습니다. 로스터에 합류했고, 나머지 참가자는 FA 시장으로 나갑니다.`,
      relatedFighterIds: [champ.id],
    });
    completeSeason(s, season);
    return;
  }
  const next = STAGES[STAGES.indexOf(last) + 1];
  const pairs: Array<[ID, ID]> = [];
  for (let i = 0; i + 1 < winners.length; i += 2) pairs.push([winners[i], winners[i + 1]]);
  if (season.kind === 'RTU') {
    season.nextStageWeek = s.currentWeek + PROGRAM_CONFIG.RTU.stageGap;
    for (const [a, b] of pairs) season.bouts.push(newProgramBout(s, season, next, season.nextStageWeek, a, b));
  } else {
    // TUF: 4강은 8·9주차 에피소드, 결승은 피날레
    pairs.forEach(([a, b], i) => season.bouts.push(newProgramBout(s, season, next, next === '결승' ? season.endWeek : season.startWeek + 8 + i, a, b)));
  }
}

function runBoutsNow(s: GameState, season: ProgramSeason, bouts: ProgramBout[], label: string) {
  for (const pb of bouts) {
    simulateProgramBout(s, pb);
    applyRecord(s, pb);
  }
  pushInbox(s, {
    category: 'PROGRAMS',
    sender: `${PROGRAM_INFO[season.kind].short} 운영팀`,
    priority: 'LOW',
    title: `${PROGRAM_INFO[season.kind].short} 시즌 ${season.season} ${label}`,
    body: bouts.map((b) => `• [${b.stage}] ${programBoutLine(s, b)}`).join('\n'),
    relatedFighterIds: bouts.flatMap((b) => (b.result?.winnerId ? [b.result.winnerId] : [])),
  });
  advanceTournament(s, season);
}

const TUF_DRAMA = [
  '{A} 코치와 {B} 코치가 훈련장 복도에서 언성을 높였다. 제작진이 둘을 떼어 놓느라 진땀을 뺐다.',
  '{A} 코치가 {B} 팀 선수의 감량 방식을 공개적으로 조롱했다. {B} 코치는 "피날레에서 갚겠다"고 응수.',
  '팀 선정 신경전: {B} 코치가 {A} 팀 에이스를 두고 "과대평가"라며 도발했다.',
  '{A}·{B} 두 코치가 식당에서 마주쳤다. 30초 침묵 끝에 {A} 코치가 먼저 자리를 떴다.',
  '{B} 코치가 SNS에 {A} 코치의 옛 패배 영상을 올렸다. {A} 코치는 "케이지에서 대답하겠다".',
  '{A} 팀 선수가 이기자 {A} 코치가 {B} 코치 쪽을 향해 손가락질 세리머니. 하우스 분위기 최악.',
];

function tufWeekly(s: GameState, season: ProgramSeason) {
  const [aId, bId] = season.coachIds!;
  const a = s.fighters[aId];
  const b = s.fighters[bId];
  const ep = s.currentWeek - season.startWeek;
  addLedger(s, 'OTHER', PROGRAM_CONFIG.TUF.weeklyRevenue - PROGRAM_CONFIG.TUF.weeklyCost, `TUF 시즌 ${season.season} ${ep}화 방영 (중계 수입 - 제작비)`);
  if (a && b) {
    a.rivalries[b.id] = Math.min(100, (a.rivalries[b.id] ?? 0) + PROGRAM_CONFIG.TUF.rivalryPerWeek);
    b.rivalries[a.id] = Math.min(100, (b.rivalries[a.id] ?? 0) + PROGRAM_CONFIG.TUF.rivalryPerWeek);
    if (ep < PROGRAM_CONFIG.TUF.weeks) {
      const rng = weekRng(s, `tuf-drama:${season.id}`);
      const [x, y] = rng.chance(0.5) ? [a, b] : [b, a];
      pushNews(s, {
        category: 'PROGRAM',
        headline: `[TUF ${season.season} ${ep}화] ${x.nameKo} vs ${y.nameKo}, 코치 갈등 폭발`,
        body: rng.pick(TUF_DRAMA).replaceAll('{A}', x.nameKo).replaceAll('{B}', y.nameKo) + ` (라이벌 수치 ${Math.round(Math.max(a.rivalries[b.id] ?? 0, b.rivalries[a.id] ?? 0))})`,
        relatedFighterIds: [a.id, b.id],
        relatedEventId: season.finaleEventId,
        vars: { A: x.nameKo, B: y.nameKo },
      });
    }
  }
  const due = season.bouts.filter((pb) => !pb.result && pb.stage !== '결승' && pb.week <= s.currentWeek);
  if (due.length) runBoutsNow(s, season, due, `${ep}화 하우스 경기`);
  // 피날레가 무산됐거나 지나갔으면 결승을 자체 녹화
  const finale = season.finaleEventId ? findEvent(s, season.finaleEventId) : undefined;
  const final = season.bouts.find((pb) => pb.stage === '결승' && !pb.result);
  if (final && !finale && s.currentWeek > season.endWeek) runBoutsNow(s, season, [final], '결승 (피날레 무산, 자체 녹화)');
}

function rtuWeekly(s: GameState, season: ProgramSeason) {
  if (season.nextStageWeek === undefined) return;
  const due = openStage(season);
  if (!due.length || s.currentWeek < season.nextStageWeek + PROGRAM_CONFIG.RTU.grace) return;
  addLedger(s, 'OTHER', -PROGRAM_CONFIG.RTU.standaloneCost, `Road to UFC ${due[0].stage} 자체 녹화 제작비`);
  runBoutsNow(s, season, due, `${due[0].stage} (파이트 나이트가 없어 자체 녹화)`);
}

/** 매주 (advanceWeek 안에서 호출) */
export function programsWeekly(s: GameState) {
  for (const season of programSeasons(s)) {
    if (season.status !== 'ACTIVE') continue;
    if (season.kind === 'DWCS' && s.currentWeek > season.startWeek) runDwcsWeek(s, season);
    else if (season.kind === 'RTU') rtuWeekly(s, season);
    else if (season.kind === 'TUF' && s.currentWeek > season.startWeek) tufWeekly(s, season);
  }
  // DWCS 계약 후보는 시즌 종료 4주 뒤 만료
  for (const season of programSeasons(s)) {
    if (season.kind !== 'DWCS' || season.status !== 'COMPLETED' || s.currentWeek - season.endWeek < 4) continue;
    for (const o of season.offers) if (o.status === 'OPEN') o.status = 'PASSED';
  }
}

// ─────────────────────────────────────────────────────────────
// 파이트 나이트 프릴림 특별 경기 (RTU 단계 · TUF 결승)
// ─────────────────────────────────────────────────────────────

/** 이 대회에서 치를 등용문 경기 (아직 붙이지 않은 것) */
export function pendingProgramBouts(s: GameState, eventId: ID): ProgramBout[] {
  const ev = findEvent(s, eventId);
  if (!ev || ev.tier !== 'FIGHT_NIGHT') return [];
  const out: ProgramBout[] = [];
  for (const season of programSeasons(s)) {
    if (season.status !== 'ACTIVE') continue;
    // RTU: 예정 주차 이후 '첫' 파이트 나이트에서만 (앞선 파이트 나이트가 있으면 그쪽에서 열림)
    const stageWeek = season.nextStageWeek;
    const earlier = stageWeek !== undefined && s.upcomingEvents.some((e) => e.id !== ev.id && e.tier === 'FIGHT_NIGHT' && e.week >= stageWeek && e.week < ev.week);
    if (season.kind === 'RTU' && stageWeek !== undefined && ev.week >= stageWeek && !earlier) out.push(...openStage(season));
    if (season.kind === 'TUF' && season.finaleEventId === ev.id) out.push(...season.bouts.filter((b) => b.stage === '결승' && !b.result));
  }
  return out;
}

/** 대회 시작 시 등용문 경기를 붙이고 시뮬레이션 (결과 반영은 정산 때) */
export function attachProgramBouts(s: GameState, eventId: ID) {
  const ev = findEvent(s, eventId)!;
  const list = pendingProgramBouts(s, eventId).map((pb) => ({ ...pb, eventId }));
  for (const pb of list) simulateProgramBout(s, pb);
  if (list.length) ev.programBouts = list;
}

/** 정산: 등용문 경기 결과를 시즌에 반영하고 다음 단계로 */
export function settleProgramBouts(s: GameState, programBouts: ProgramBout[] | undefined) {
  if (!programBouts?.length) return;
  const touched = new Set<ProgramSeason>();
  for (const pb of programBouts) {
    const season = programSeasons(s).find((x) => x.id === pb.seasonId);
    const target = season?.bouts.find((b) => b.id === pb.id);
    if (!season || !target || target.result || !pb.result) continue;
    target.result = pb.result;
    target.eventId = pb.eventId;
    target.week = s.currentWeek;
    applyRecord(s, target);
    touched.add(season);
  }
  for (const season of touched) advanceTournament(s, season);
}

/** 화면용: 이 대회에서 열릴 등용문 경기 설명 */
export function programStageNote(s: GameState, eventId: ID): string | null {
  const list = pendingProgramBouts(s, eventId);
  if (!list.length) return null;
  const byProgram = new Map<string, ProgramBout[]>();
  for (const pb of list) byProgram.set(`${PROGRAM_INFO[pb.program].short} ${pb.stage}`, [...(byProgram.get(`${PROGRAM_INFO[pb.program].short} ${pb.stage}`) ?? []), pb]);
  return [...byProgram.entries()].map(([k, v]) => `${k} ${v.length}경기`).join(' · ');
}

export const PROGRAM_STAGES = STAGES;
