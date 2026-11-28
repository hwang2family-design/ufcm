/**
 * 주차 진행: 고정비, 부상 회복, 스폰서, 대회 주간 돌발 변수, 랜덤 이벤트(콜아웃, 에이전트 요구, 불만), 게임 오버 판정
 */
import type { FightEvent, FightWeekIncident, GameState, InboxChoice } from '../types/game';
import { tickInjuries } from '../engine/financeEngine';
import { describeChanges, missedWeightChance, recoveryWeeks, TRAINING_KO, trainingInjuryChance, weeklyTraining } from '../engine/careerEngine';
import { addLedger, clone, newId, pendingDecisions, pushInbox, rankLabel, signedFighters, usd, weekRng } from './core';
import { applyMedicalCare, staffEffects, staffOf, staffWeekly } from './staff';
import { emergencyReplacements, replacementLabel } from './matchmaker';
import { newsCallout, newsIncident } from './news';
import { yearEndAwards } from './awards';
import { recalcEvent } from './eventPlanner';
import { expireInbox } from './inbox';
import { startPendingNegotiations } from './contracts';
import { seasonCycle } from './contenders';
import { retirementWatch } from './retirement';
import { facilityEffects, facilityUpkeep } from './facilities';
import { isSandbox, sandboxTopUp } from './sandbox';
import { programsWeekly } from './programs';
import { generateBoutRequests } from './boutRequests';
import { bookedElsewhere } from './eventPlanner';
import { REST_CONFIG, weeksIdle } from '../engine/readiness';
import { pickCalloutTarget } from '../engine/matchHistory';
import { weekLabelShort } from './calendar';
import { applyPendingWeightClassMoves, computeP4P, recordWeightMiss, relinquishPressure, syncDivisions } from './weightClass';
import { maintainInterimChampions } from './interim';

/** 훈련 캠프 리포트 주기 (주) */
export const TRAINING_REPORT_WEEKS = 4;

export const OTT_GOAL = 100;

/** 이번 주가 대회 당일인데 아직 치르지 않은 대회 */
export const eventToday = (s: GameState): FightEvent | undefined =>
  s.upcomingEvents.find((e) => e.week === s.currentWeek && e.status !== 'COMPLETED');

export function advanceWeek(state: GameState): GameState {
  if (state.gameOver) return state;
  if (eventToday(state)) throw new Error('오늘은 대회날입니다. 파이트 나이트를 먼저 진행하세요');
  const pending = pendingDecisions(state).length;
  if (pending) throw new Error(`응답이 필요한 메시지가 ${pending}건 있습니다. 받은편지함에서 먼저 결정해 주세요`);

  const s = clone(state);
  s.currentWeek += 1;

  // 1. 고정비
  addLedger(s, 'WEEKLY_OVERHEAD', -s.promotion.weeklyOverhead, '주간 운영비 (사무실·현장 인력)');
  // 1-1. 경영진·스태프 주급, 계약 만료 관리
  staffWeekly(s);
  // 1-2. PI 시설 유지비
  const upkeep = facilityUpkeep(s);
  if (upkeep > 0) addLedger(s, 'WEEKLY_OVERHEAD', -upkeep, '퍼포먼스 인스티튜트 시설 유지비');

  // 2. 부상 회복
  const inj = tickInjuries(s.fighters, s.currentWeek);
  s.fighters = inj.fighters;
  for (const id of inj.recovered) {
    pushInbox(s, { category: 'INJURY', sender: '메디컬팀', priority: 'LOW', title: `${s.fighters[id].nameKo} 부상 회복`, body: '훈련에 복귀했습니다. 대진 편성이 가능합니다.', relatedFighterIds: [id] });
  }

  // 2-1. 새해: 모든 선수 나이 +1 (52주마다)
  if (s.currentWeek > 1 && (s.currentWeek - 1) % 52 === 0) {
    for (const f of Object.values(s.fighters)) f.age += 1;
  }
  // 2-1-1. 연말 어워드 (52주마다)
  yearEndAwards(s);

  // 2-2. 훈련 캠프: 소속 선수 주간 훈련 (성장·크로스오버 적응·노쇠화)
  trainingCamp(s);

  // 3. 스폰서 계약 기간
  for (const sp of s.promotion.sponsors) sp.contractWeeksRemaining -= 1;
  for (const sp of s.promotion.sponsors.filter((x) => x.contractWeeksRemaining === 0)) {
    pushInbox(s, { category: 'FINANCE', sender: '영업팀', priority: 'NORMAL', title: `스폰서 계약 종료: ${sp.name}`, body: '스폰서 계약이 만료되었습니다.', relatedFighterIds: [] });
  }
  s.promotion.sponsors = s.promotion.sponsors.filter((x) => x.contractWeeksRemaining > 0);

  // 4. 대회 일정
  for (const ev of s.upcomingEvents) {
    if (ev.week - 1 === s.currentWeek) {
      if (ev.status === 'PLANNING') {
        s.upcomingEvents = s.upcomingEvents.filter((x) => x.id !== ev.id);
        s.promotion.prestige = Math.max(0, s.promotion.prestige - 3);
        pushInbox(s, { category: 'MEDIA', sender: '홍보팀', priority: 'URGENT', title: `${ev.name} 무산`, body: '대회 1주 전까지 대진을 확정하지 못해 대회가 취소되었습니다. 평판 -3.', relatedFighterIds: [] });
        continue;
      }
      ev.status = 'FIGHT_WEEK';
      rollIncidents(s, ev);
    }
    if (ev.week === s.currentWeek) {
      pushInbox(s, { category: 'FIGHT_WEEK', sender: '대회 운영팀', priority: 'URGENT', title: `오늘은 ${ev.name} 대회날!`, body: '[파이트 나이트] 메뉴에서 대회를 시작하세요.', relatedFighterIds: [], relatedEventId: ev.id });
    }
  }

  // 5. 랜덤 이벤트
  randomEvents(s);

  // 5-1. 계약 만료 선수 재계약 협상 (경기 직후 놓친 선수 포함)
  startPendingNegotiations(s);

  // 5-2. 12주마다 시즌 순환: 컨텐더 시리즈 유망주 충원 + 노장 은퇴
  seasonCycle(s);

  // 5-2-1. 성향 기반 은퇴 고민 (강제 은퇴 없음: 은퇴 의사 → 프로모터 결정)
  retirementWatch(s);

  // 5-2-2. 등용문 프로그램 (DWCS · Road to UFC · TUF)
  programsWeekly(s);

  // 5-3. 장기 미출전(Ring Rust): 24주 이상 못 뛴 선수 사기 하락 + 출전 요구
  ringRust(s);

  // 5-4. 선수 경기 요청: 계획표의 편성 중 대회에 2~4건
  generateBoutRequests(s);

  // 6. 기한 지난 결정
  expireInbox(s);

  // 6-1. 체급: 예약된 체급 이동 → 챔피언·랭킹 동기화 → P4P (주간) → 더블 챔피언 벨트 반납 압박
  applyPendingWeightClassMoves(s);
  syncDivisions(s);
  s.p4pRankings = computeP4P(s);
  relinquishPressure(s);
  maintainInterimChampions(s);

  // 7. 게임 오버 (샌드박스: 자금 자동 보충, 파산 없음)
  sandboxTopUp(s);
  if (s.promotion.funds < 0 && !isSandbox(s)) {
    s.gameOver = 'BANKRUPT';
    pushInbox(s, { category: 'FINANCE', sender: '이사회', priority: 'URGENT', title: '파산', body: `운영 자금이 바닥났습니다 (${usd(s.promotion.funds)}). 게임 오버.`, relatedFighterIds: [] });
  } else if (s.promotion.ottDealProgress >= OTT_GOAL && s.promotion.prestige >= 90) {
    s.gameOver = 'OTT_DEAL_SIGNED';
    pushInbox(s, { category: 'FINANCE', sender: '이사회', priority: 'URGENT', title: 'OTT 독점 중계권 계약 체결!', body: '거대 OTT 플랫폼과 독점 중계 계약을 맺었습니다. 축하합니다, 목표 달성입니다!', relatedFighterIds: [] });
  }
  return s;
}

// ─────────────────────────────────────────────────────────────
// 대회 주간 돌발 변수
// ─────────────────────────────────────────────────────────────

const INJURY_REASONS = ['훈련 중 무릎 부상', '스파링 중 안와 골절', '허리 디스크 악화', '갈비뼈 골절', '손목 인대 파열'];

function rollIncidents(s: GameState, ev: FightEvent) {
  const rng = weekRng(s, `incident:${ev.id}`);

  for (const bout of ev.bouts) {
    if (bout.status !== 'SCHEDULED') continue;
    for (const fid of [bout.fighterAId, bout.fighterBId]) {
      const f = s.fighters[fid];
      // 훈련 부상: injuryProneness, 계체 실패: weightCut (careerEngine)
      const type = rng.chance(trainingInjuryChance(f) * facilityEffects(s.promotion.facilities).injuryMult) ? 'INJURY' : rng.chance(missedWeightChance(f)) ? 'MISSED_WEIGHT' : null;
      if (!type) continue;
      const opponent = s.fighters[fid === bout.fighterAId ? bout.fighterBId : bout.fighterAId];
      const incident: FightWeekIncident = {
        id: newId(s, 'inc'),
        type,
        boutId: bout.id,
        fighterId: fid,
        description: type === 'INJURY' ? rng.pick(INJURY_REASONS) : `계체 ${rng.float(0.5, 2.5).toFixed(1)}파운드 초과`,
        resolution: 'PENDING',
        finePercent: type === 'MISSED_WEIGHT' ? 20 : undefined,
        hypePenalty: 0,
      };
      ev.incidents.push(incident);
      if (type === 'MISSED_WEIGHT') recordWeightMiss(s, fid); // 누적 2회+ → 월장 명령/권고 선택지

      if (type === 'INJURY') {
        f.status = 'INJURED';
        f.injury = { description: incident.description, weeksOut: recoveryWeeks(rng.int(3, 8), f), sinceWeek: s.currentWeek };
        applyMedicalCare(s, f.id); // PI 감독 메디컬
      }
      // 수석 매치메이커의 긴급 대체 후보 3인 (마지막 경기 후 3주+, 다른 대회 미배정, 예상 Hype 변화 계산)
      const reps = emergencyReplacements(s, ev, bout, fid, 3);
      const mm = staffOf(s, 'MATCHMAKER');
      const repChoices: InboxChoice[] = reps.map((o) => ({
        id: `rep-${o.fighter.id}`,
        label: replacementLabel(o),
        description: `${o.note}. 준비 기간이 짧아 체력이 떨어진 상태로 싸웁니다.`,
        effects: [{ type: 'RESOLVE_INCIDENT', incidentId: incident.id, resolution: 'SHORT_NOTICE_REPLACEMENT', replacementFighterId: o.fighter.id }],
      }));
      const choices: InboxChoice[] =
        type === 'INJURY'
          ? [...repChoices, { id: 'cancel', label: '경기 취소', description: '이 경기를 카드에서 뺍니다.', effects: [{ type: 'RESOLVE_INCIDENT', incidentId: incident.id, resolution: 'BOUT_CANCELLED' }] }]
          : [
              {
                id: 'catch',
                label: '캐치웨이트로 강행 (벌금 20%)',
                description: '파이트머니 20%를 벌금으로 걷고 경기를 진행합니다. 타이틀전이면 벨트는 걸리지 않습니다.',
                effects: [{ type: 'RESOLVE_INCIDENT', incidentId: incident.id, resolution: 'CATCHWEIGHT' }],
              },
              ...repChoices,
              { id: 'cancel', label: '경기 취소', effects: [{ type: 'RESOLVE_INCIDENT', incidentId: incident.id, resolution: 'BOUT_CANCELLED' }] },
            ];
      const mmLine = reps.length
        ? `\n${mm ? `수석 매치메이커 ${mm.nameKo}` : '매치메이킹 팀'}이 출전 가능한 대체 후보 ${reps.length}명을 골랐습니다.`
        : '\n지금 투입할 수 있는 대체 선수가 없습니다.';
      newsIncident(s, ev, f, opponent, type, incident.description);

      pushInbox(s, {
        category: 'FIGHT_WEEK',
        sender: type === 'INJURY' ? '메디컬팀' : '체중 관리팀',
        priority: 'URGENT',
        title: type === 'INJURY' ? `[긴급] ${f.nameKo} 부상 이탈: ${incident.description}` : `[긴급] ${f.nameKo} 계체 실패`,
        body:
          type === 'INJURY'
            ? `${ev.name}의 ${f.nameKo} vs ${opponent.nameKo} 경기가 위기입니다. 대체 선수를 투입할지, 경기를 취소할지 결정해 주세요.${mmLine}`
            : `${f.nameKo}가 ${incident.description}했습니다. ${opponent.nameKo} 측은 일단 경기를 받겠다는 입장입니다. 캐치웨이트로 강행하거나 ${f.nameKo} 대신 대체 선수를 넣을 수 있습니다.${mmLine}`,
        relatedFighterIds: [fid, opponent.id],
        relatedEventId: ev.id,
        expiresWeek: ev.week - 1,
        choices,
      });
      break; // 한 경기에 돌발 변수는 하나만
    }
  }
  recalcEvent(s, ev);
}

// ─────────────────────────────────────────────────────────────
// 훈련 캠프
// ─────────────────────────────────────────────────────────────

function trainingCamp(s: GameState) {
  const rng = weekRng(s, 'training');
  const log = (s.trainingLog ??= {});
  const growth = staffEffects(s).growthMult * facilityEffects(s.promotion.facilities).growthMult; // PI 감독 육성 능력 × 훈련 시설
  for (const f of signedFighters(s)) {
    const r = weeklyTraining(f, rng, growth);
    s.fighters[f.id] = r.fighter;
    if (!r.changes.length) continue;
    const list = (log[f.id] ??= []);
    for (const c of r.changes) {
      const prev = list.find((x) => x.key === c.key);
      if (prev) prev.delta += c.delta;
      else list.push({ ...c });
    }
  }
  if (s.currentWeek % TRAINING_REPORT_WEEKS !== 0) return;
  const entries = Object.entries(log)
    .map(([id, changes]) => [id, changes.filter((c) => c.delta !== 0)] as const)
    .filter(([id, changes]) => changes.length && s.fighters[id]);
  s.trainingLog = {};
  if (!entries.length) return;
  const line = ([id, changes]: (typeof entries)[number]) => {
    const f = s.fighters[id];
    const up = changes.some((c) => c.delta > 0);
    const down = changes.some((c) => c.delta < 0);
    const tag = up && down ? '변화' : down ? '노쇠' : f.origin.startsWith('CROSSOVER') ? 'MMA 적응' : '성장';
    return `• ${f.nameKo} (${f.age}세, ${TRAINING_KO[f.trainingFocus ?? 'BALANCED'].name}) [${tag}] ${describeChanges(changes)}`;
  };
  pushInbox(s, {
    category: 'TRAINING',
    sender: '코칭 스태프',
    priority: 'LOW',
    title: `훈련 캠프 리포트 (${s.currentWeek - TRAINING_REPORT_WEEKS + 1}~${s.currentWeek}주차): ${entries.length}명 변화`,
    body: entries.map(line).join('\n') + '\n\n선수 상세 화면에서 집중 훈련 과제를 바꿀 수 있습니다.',
    relatedFighterIds: entries.map(([id]) => id),
  });
}

// ─────────────────────────────────────────────────────────────
// 랜덤 이벤트
// ─────────────────────────────────────────────────────────────

function randomEvents(s: GameState) {
  const rng = weekRng(s, 'random');
  const roster = signedFighters(s).filter((f) => f.status === 'ACTIVE');

  // 콜아웃: 이미 싸운 상대는 제외 (① 1~4계단 위 미대결 랭커 ② 미대결 영입 스타 ③ 미대결 라이벌)
  const talkers = roster.filter((f) => (f.personality === 'TRASH_TALKER' || f.personality === 'VILLAIN') && f.rank !== null);
  if (talkers.length && rng.chance(0.25)) {
    const caller = rng.pick(talkers);
    const pick = pickCalloutTarget(caller, s.fighters, s.fightHistory);
    if (pick) {
      const target = pick.target;
      const why = pick.reason === 'RANK_UP' ? '나를 피하고 있다' : pick.reason === 'OUTSIDE_STAR' ? '밖에서 온 스타라고 대접받는데, 진짜 실력은 내가 확인해 주지' : '우리 사이엔 정리할 게 남았다';
      newsCallout(s, caller, target, `${target.nameKo}, ${why}`);
      pushInbox(s, {
        category: 'CALLOUT',
        sender: 'SNS 모니터링',
        priority: 'NORMAL',
        title: `${caller.nameKo}, ${target.nameKo}에게 공개 도발`,
        body: `${caller.nameKo}(${rankLabel(caller.rank)})가 SNS에 "${target.nameKo}, ${why}. 대표님, 이 경기 잡아주세요"라고 올렸습니다. 두 선수는 아직 맞붙은 적이 없어 팬들의 기대가 큽니다.`,
        relatedFighterIds: [caller.id, target.id],
        expiresWeek: s.currentWeek + 2,
        choices: [
          { id: 'hype', label: '공개적으로 맞장구친다', description: '두 선수의 라이벌 관계가 깊어집니다.', effects: [{ type: 'RIVALRY', fighterId: caller.id, targetId: target.id, amount: 20 }, { type: 'MORALE', fighterId: caller.id, amount: 5 }, { type: 'POPULARITY', fighterId: caller.id, amount: 2 }] },
          { id: 'ignore', label: '반응하지 않는다', effects: [{ type: 'MORALE', fighterId: caller.id, amount: -3 }] },
        ],
      });
    }
  }

  // 사기 저하 불만
  const unhappy = roster.find((f) => f.morale < 35 && rng.chance(0.4));
  if (unhappy) {
    pushInbox(s, {
      category: 'AGENT_DEMAND',
      sender: `${unhappy.nameKo} 측 에이전트`,
      priority: 'NORMAL',
      title: `${unhappy.nameKo}, 단체에 대한 불만 토로`,
      body: `최근 대우에 불만이 많습니다 (사기 ${unhappy.morale}). 특별 보너스로 달래시겠습니까?`,
      relatedFighterIds: [unhappy.id],
      expiresWeek: s.currentWeek + 2,
      choices: [
        { id: 'bonus', label: '특별 보너스 $50,000', effects: [{ type: 'FUNDS', amount: -50_000 }, { type: 'MORALE', fighterId: unhappy.id, amount: 20 }] },
        { id: 'ignore', label: '무시한다', effects: [{ type: 'MORALE', fighterId: unhappy.id, amount: -5 }] },
      ],
    });
  }

  // 스폰서 제안
  if (s.currentWeek % 5 === 0 && rng.chance(0.6)) {
    const tier = s.promotion.prestige >= 70 ? 3 : s.promotion.prestige >= 45 ? 2 : 1;
    const names = ['블랙홀 스포츠웨어', '타이탄 프로틴', '네온 베팅', '스틸 모터스', '퀀텀 게이밍', '골드러시 맥주'];
    const name = rng.pick(names.filter((n) => !s.promotion.sponsors.some((sp) => sp.name === n)));
    if (name) {
      const pay = tier * 100_000 + rng.int(0, 5) * 10_000;
      const weeks = rng.pick([12, 16, 20]);
      const sponsor = { id: newId(s, 'sp'), name, perEventPayment: pay, minPrestige: 0, contractWeeksRemaining: weeks };
      pushInbox(s, {
        category: 'FINANCE',
        sender: '영업팀',
        priority: 'NORMAL',
        title: `스폰서 제안: ${name}`,
        body: `${name}가 대회당 ${usd(pay)}, ${weeks}주 계약을 제안했습니다.${name === '네온 베팅' ? ' 다만 도박 업체라 이미지에 약간 타격이 있습니다.' : ''}`,
        relatedFighterIds: [],
        expiresWeek: s.currentWeek + 2,
        choices: [
          {
            id: 'accept',
            label: '계약한다',
            effects: [{ type: 'ADD_SPONSOR', sponsor }, ...(name === '네온 베팅' ? [{ type: 'PRESTIGE' as const, amount: -1 }] : [])],
          },
          { id: 'decline', label: '거절한다', effects: [] },
        ],
      });
    }
  }
}

// ─────────────────────────────────────────────────────────────
// 장기 미출전 (Ring Rust)
// ─────────────────────────────────────────────────────────────

/** 다음 대회에 잡혀 있지 않은 채 24주 이상 쉰 선수: 매주 사기 -1, 24주째와 이후 8주마다 출전 요구 메일 */
function ringRust(s: GameState) {
  const limit = REST_CONFIG.ringRustWeeks;
  for (const f of signedFighters(s)) {
    if (f.status !== 'ACTIVE') continue;
    const idle = weeksIdle(f, s.currentWeek);
    if (idle < limit || bookedElsewhere(s, '', f.id)) continue;
    f.morale = Math.max(0, f.morale - 1);
    if ((idle - limit) % 8 !== 0) continue;
    const next = s.upcomingEvents.filter((e) => e.status === 'PLANNING').sort((a, b) => a.week - b.week)[0];
    pushInbox(s, {
      category: 'AGENT_DEMAND',
      sender: `${f.nameKo} 측 에이전트`,
      priority: idle >= limit + 16 ? 'URGENT' : 'NORMAL',
      title: `${f.nameKo}: "${idle}주째 경기가 없습니다" 출전 요구`,
      body:
        `${f.nameKo}(${rankLabel(f.rank)}, 사기 ${Math.round(f.morale)})가 ${idle}주째 경기를 뛰지 못해 불만이 큽니다. 경기 감각(링 러스트)도 걱정됩니다.\n` +
        (next ? `가장 가까운 편성 중 대회는 ${next.name} (${weekLabelShort(s, next.week)})입니다. 대진에 넣으면 불만이 풀립니다.` : '계획표에 새 대회를 등록하고 출전시켜 주세요.') +
        '\n대진이 잡힐 때까지 매주 사기가 조금씩 떨어집니다.',
      relatedFighterIds: [f.id],
      ...(next ? { relatedEventId: next.id } : {}),
    });
  }
}
