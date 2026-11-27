/**
 * 매치 시뮬레이터 — 15초 턴제 전투 엔진 (순수 TypeScript, LLM 미사용)
 *
 * 1라운드(5분) = 20턴. 매 턴 STANDING / CLINCH / GROUND 상태에서 한 선수가 행동하고,
 * 유효타·테이크다운·서브미션·부위별 데미지·체력 소모를 계산합니다.
 * 결과(FightResult)의 keyMoments는 4단계에서 LLM 중계 입력으로 사용됩니다.
 */
import type {
  BodyTarget,
  Bout,
  DecisionType,
  FightEvent,
  Fighter,
  FighterFightState,
  FightPosition,
  FightResult,
  FightStatLine,
  FinishMethod,
  ID,
  KeyMoment,
  KeyMomentType,
  MatchmakerBriefing,
  RoundScore,
  StyleMatchupTable,
  TurnActionType,
  TurnLog,
} from '../types/game';
import { clamp, createRng, deriveSeed, type Rng } from './rng';

// ─────────────────────────────────────────────────────────────
// 설정값 (밸런스 조정은 여기서)
// ─────────────────────────────────────────────────────────────

export const SIM_CONFIG = {
  turnsPerRound: 20,
  turnSeconds: 15,
  /** 아무 일도 일어나지 않는 탐색전 턴 비율 (서 있을 때) */
  idleChance: 0.15,
  /** 긴급 대체 선수 체력(cardio) 배율 */
  shortNoticeCardio: 0.85,
  /** 명경기/졸전 기준 */
  fotnQuality: 80,
  boringQuality: 40,
} as const;

/**
 * 스타일 상성: 공격자 스타일 → 상대 스타일 → 공격 효율 보정(%)
 * 타격가 < 레슬러 < 주짓떼로 < 타격가 의 가위바위보 구조, 올라운더는 중립
 */
export const STYLE_MATCHUP: StyleMatchupTable = {
  STRIKER: { STRIKER: 0, WRESTLER: -5, BJJ_SPECIALIST: 5, ALL_ROUNDER: 0 },
  WRESTLER: { STRIKER: 5, WRESTLER: 0, BJJ_SPECIALIST: -5, ALL_ROUNDER: 0 },
  BJJ_SPECIALIST: { STRIKER: -5, WRESTLER: 5, BJJ_SPECIALIST: 0, ALL_ROUNDER: 0 },
  ALL_ROUNDER: { STRIKER: 0, WRESTLER: 0, BJJ_SPECIALIST: 0, ALL_ROUNDER: 0 },
};

// ─────────────────────────────────────────────────────────────
// 내부 상태
// ─────────────────────────────────────────────────────────────

interface Combatant {
  f: Fighter;
  name: string;
  state: FighterFightState;
  line: FightStatLine;
  styleMod: number;
  cardio: number;
  /** 현재 라운드 채점용 점수 */
  roundPts: number;
  roundKnockdowns: number;
  roundTakedowns: number;
  roundsWon: number;
  wasKnockedDown: boolean;
  wasBehind: boolean;
}

interface Finish {
  winner: Combatant;
  loser: Combatant;
  method: FinishMethod;
  detail: string;
  elapsedSec: number;
}

interface Ctx {
  rng: Rng;
  a: Combatant;
  b: Combatant;
  position: FightPosition;
  top: Combatant | null; // GROUND일 때 위 포지션
  round: number;
  turn: number;
  clinchTurns: number;
  logs: TurnLog[];
  moments: KeyMoment[];
  finish: Finish | null;
  subDangers: number;
  bigStrikes: number;
  leadChanges: number;
  roundWinners: Array<'A' | 'B' | null>;
}

const opp = (ctx: Ctx, c: Combatant) => (c === ctx.a ? ctx.b : ctx.a);

function newCombatant(f: Fighter, opponent: Fighter, shortNotice: boolean): Combatant {
  return {
    f,
    name: f.nameKo || f.name,
    state: { fighterId: f.id, damage: { HEAD: 0, BODY: 0, LEG: 0 }, stamina: 100, knockdowns: 0 },
    line: {
      fighterId: f.id,
      significantStrikesLanded: 0,
      significantStrikesAttempted: 0,
      strikesByTarget: { HEAD: 0, BODY: 0, LEG: 0 },
      takedownsLanded: 0,
      takedownsAttempted: 0,
      submissionAttempts: 0,
      knockdowns: 0,
      controlTimeSec: 0,
    },
    styleMod: STYLE_MATCHUP[f.style][opponent.style],
    cardio: f.stats.cardio * (shortNotice ? SIM_CONFIG.shortNoticeCardio : 1),
    roundPts: 0,
    roundKnockdowns: 0,
    roundTakedowns: 0,
    roundsWon: 0,
    wasKnockedDown: false,
    wasBehind: false,
  };
}

// ─────────────────────────────────────────────────────────────
// 능력치 계산
// ─────────────────────────────────────────────────────────────

/** 체력 저하에 따른 효율 (0.55 ~ 1.0) */
const fatigue = (c: Combatant) => 0.55 + 0.45 * (c.state.stamina / 100);

/** 피로·부상·상성이 반영된 실전 스탯 */
function eff(c: Combatant, key: 'striking' | 'wrestling' | 'grappling'): number {
  let v = c.f.stats[key] * fatigue(c) * (1 + c.styleMod / 100);
  if (key === 'striking') {
    v *= 1 - Math.min(0.25, c.state.damage.LEG / 300) - Math.min(0.15, c.state.damage.HEAD / 600);
  }
  if (key === 'wrestling') v *= 1 - Math.min(0.2, c.state.damage.LEG / 400);
  return v;
}

const iq = (c: Combatant) => c.f.stats.fightIQ;

/** TKO가 선언되는 누적 안면 데미지 */
const tkoThreshold = (c: Combatant) => 85 + c.f.stats.chin * 0.7;

function drain(c: Combatant, amount: number) {
  const mult = 1.7 - c.cardio / 100;
  c.state.stamina = clamp(c.state.stamina - amount * mult - c.state.damage.BODY / 500, 0, 100);
}

function aggression(c: Combatant): number {
  let a = 0;
  if (c.f.personality === 'TRASH_TALKER' || c.f.personality === 'VILLAIN') a += 5;
  if (c.f.style === 'STRIKER') a += 4;
  if (c.f.personality === 'VETERAN') a -= 2;
  return a;
}

// ─────────────────────────────────────────────────────────────
// 기록 헬퍼
// ─────────────────────────────────────────────────────────────

/** 한국어 조사 처리: josa('브룩스', '이/가') → '브룩스가' */
export function josa(word: string, pair: '이/가' | '을/를' | '은/는' | '와/과' | '으로/로'): string {
  const [withBatchim, without] = pair.split('/');
  const code = word.charCodeAt(word.length - 1) - 0xac00;
  if (code < 0 || code > 11171) return `${word}${without}`;
  const jong = code % 28;
  if (pair === '으로/로' && (jong === 0 || jong === 8)) return `${word}로`; // ㄹ 받침은 '로'
  return `${word}${jong === 0 ? without : withBatchim}`;
}

const elapsed = (ctx: Ctx) => ctx.turn * SIM_CONFIG.turnSeconds;

function log(
  ctx: Ctx,
  attacker: Combatant | null,
  action: TurnActionType,
  description: string,
  opts: { target?: BodyTarget; landed?: boolean; damage?: number; key?: boolean } = {},
) {
  ctx.logs.push({
    round: ctx.round,
    turn: ctx.turn,
    elapsedSec: elapsed(ctx),
    position: ctx.position,
    attackerId: attacker?.f.id ?? null,
    action,
    target: opts.target,
    landed: opts.landed ?? false,
    damageDealt: Math.round((opts.damage ?? 0) * 10) / 10,
    description,
    isKeyMoment: opts.key ?? false,
  });
}

function moment(ctx: Ctx, type: KeyMomentType, c: Combatant, description: string, sec = elapsed(ctx)) {
  ctx.moments.push({ round: ctx.round, elapsedSec: sec, type, fighterId: c.f.id, description });
}

function setFinish(ctx: Ctx, winner: Combatant, method: FinishMethod, detail: string) {
  const sec = (ctx.turn - 1) * SIM_CONFIG.turnSeconds + ctx.rng.int(1, SIM_CONFIG.turnSeconds);
  ctx.finish = { winner, loser: opp(ctx, winner), method, detail, elapsedSec: sec };
  const label = method === 'KO_TKO' ? 'KO/TKO' : '서브미션';
  moment(ctx, 'FINISH', winner, `${ctx.round}라운드 ${fmtTime(sec)}, ${winner.name}의 ${detail} ${label} 승`, sec);
}

export function fmtTime(sec: number): string {
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${m}:${String(s).padStart(2, '0')}`;
}

// ─────────────────────────────────────────────────────────────
// 타격
// ─────────────────────────────────────────────────────────────

const STRIKE_NAMES = {
  STRIKE: ['원투 콤비네이션', '잽과 훅 연타', '바디-헤드 연타', '카운터 펀치'],
  POWER_STRIKE: ['오른손 스트레이트', '레프트 훅', '어퍼컷', '오버핸드 라이트'],
  KICK: ['헤드킥', '미들킥', '로우킥', '카프킥'],
  CLINCH: ['니킥', '팔꿈치', '더티 복싱'],
  GNP: ['파운딩', '엘보 파운딩', '해머피스트'],
} as const;

type StrikeKind = 'STRIKE' | 'POWER_STRIKE' | 'KICK' | 'CLINCH' | 'GNP';

function resolveStrike(ctx: Ctx, x: Combatant, kind: StrikeKind) {
  const { rng } = ctx;
  const y = opp(ctx, x);

  const offense = eff(x, 'striking') * 0.75 + iq(x) * 0.25;
  let defense: number;
  if (kind === 'GNP') defense = eff(y, 'grappling') * 0.5 + eff(y, 'wrestling') * 0.2 + iq(y) * 0.3;
  else if (kind === 'CLINCH') defense = eff(y, 'wrestling') * 0.4 + eff(y, 'striking') * 0.3 + iq(y) * 0.3;
  else defense = eff(y, 'striking') * 0.55 + iq(y) * 0.25 + y.state.stamina * 0.2;

  const baseLand = kind === 'POWER_STRIKE' ? 0.32 : kind === 'KICK' ? 0.4 : kind === 'GNP' ? 0.5 : 0.42;
  const land = clamp(baseLand + (offense - defense) / 150, 0.1, 0.8);

  const attempts = kind === 'STRIKE' ? rng.int(3, 5) : kind === 'GNP' ? rng.int(2, 4) : kind === 'CLINCH' ? rng.int(1, 3) : 1;
  const power = 0.5 + eff(x, 'striking') / 100;
  const [dMin, dMax] =
    kind === 'POWER_STRIKE' ? [6, 12] : kind === 'KICK' ? [4, 9] : kind === 'GNP' ? [2, 4.5] : kind === 'CLINCH' ? [2, 5] : [1.5, 3.5];

  const targetTable: ReadonlyArray<readonly [BodyTarget, number]> =
    kind === 'KICK'
      ? [['HEAD', 25], ['BODY', 30], ['LEG', 45]]
      : kind === 'GNP'
        ? [['HEAD', 85], ['BODY', 15], ['LEG', 0]]
        : kind === 'CLINCH'
          ? [['HEAD', 50], ['BODY', 45], ['LEG', 5]]
          : [['HEAD', 65], ['BODY', 25], ['LEG', 10]];

  const name =
    kind === 'CLINCH' && x.f.origin === 'CROSSOVER_BOXING' ? rng.pick(['더티 복싱', '숏 어퍼컷'] as const) : rng.pick(STRIKE_NAMES[kind]);
  const action: TurnActionType = kind === 'GNP' ? 'GROUND_AND_POUND' : kind === 'KICK' ? 'KICK' : kind === 'POWER_STRIKE' ? 'POWER_STRIKE' : 'STRIKE';

  let totalDmg = 0;
  let headDmg = 0;
  let landed = 0;
  let mainTarget: BodyTarget = 'HEAD';

  for (let i = 0; i < attempts; i++) {
    x.line.significantStrikesAttempted++;
    if (!rng.chance(land)) continue;
    const target = rng.weighted(targetTable);
    const dmg = rng.float(dMin, dMax) * power * (target === 'HEAD' ? 1 : 0.8);
    y.state.damage[target] = clamp(y.state.damage[target] + dmg, 0, 200);
    x.line.significantStrikesLanded++;
    x.line.strikesByTarget[target]++;
    if (target === 'BODY') drain(y, dmg * 0.4);
    if (target === 'HEAD') headDmg += dmg;
    totalDmg += dmg;
    landed++;
    mainTarget = target;
  }

  drain(x, kind === 'POWER_STRIKE' || kind === 'KICK' ? 1.6 : 1.1);
  x.roundPts += totalDmg + (headDmg > 0 ? headDmg * 0.2 : 0);

  if (landed === 0) {
    log(ctx, x, action, `${x.name}의 ${name}, ${josa(y.name, '이/가')} 피해냄`, { landed: false });
    return;
  }

  const big = headDmg >= 9;
  log(ctx, x, action, `${x.name}의 ${josa(name, '이/가')} ${y.name}에게 적중 (${landed}회)`, {
    target: mainTarget,
    landed: true,
    damage: totalDmg,
    key: big,
  });
  if (big) {
    ctx.bigStrikes++;
    moment(ctx, 'BIG_STRIKE', x, `${x.name}의 묵직한 ${josa(name, '이/가')} ${josa(y.name, '을/를')} 흔듦`);
  }

  if (headDmg > 0) checkKnockdown(ctx, x, y, headDmg, name, kind);
}

function checkKnockdown(ctx: Ctx, x: Combatant, y: Combatant, headDmg: number, name: string, kind: StrikeKind) {
  if (ctx.finish) return;
  const { rng } = ctx;
  const chin = y.f.stats.chin;
  const hd = y.state.damage.HEAD;

  // 누적 데미지 TKO (주로 파운딩·난타전)
  if (hd >= tkoThreshold(y)) {
    setFinish(ctx, x, 'KO_TKO', kind === 'GNP' ? '파운딩' : `${name} 연타`);
    log(ctx, x, action(kind), `레퍼리 스톱! ${josa(y.name, '이/가')} 더 이상 방어하지 못함`, { landed: true, key: true });
    return;
  }

  const chinFactor = Math.pow(100 / (chin + 20), 1.6);
  const pKD = clamp((headDmg / 20) * (0.03 + hd / 300) * chinFactor, 0, 0.6);
  if (!rng.chance(pKD)) return;

  if (ctx.position === 'GROUND') {
    // 그라운드에서는 넉다운 대신 위기 → 레퍼리 판단
    const pStop = clamp(0.25 + hd / 250 - (chin - 70) / 200, 0.05, 0.85);
    if (rng.chance(pStop)) {
      setFinish(ctx, x, 'KO_TKO', '파운딩');
      log(ctx, x, 'GROUND_AND_POUND', `${josa(y.name, '이/가')} 무방비로 맞자 레퍼리가 경기를 중단`, { landed: true, key: true });
    }
    return;
  }

  y.state.knockdowns++;
  x.line.knockdowns++;
  x.roundKnockdowns++;
  y.wasKnockedDown = true;
  x.roundPts += 14;
  y.state.damage.HEAD += 8;
  drain(y, 5);
  log(ctx, x, 'KNOCKDOWN', `${x.name}의 ${name}! ${y.name} 다운!`, { target: 'HEAD', landed: true, key: true });
  moment(ctx, 'KNOCKDOWN', x, `${x.name}의 ${name}에 ${josa(y.name, '이/가')} 쓰러짐`);

  const pFinish = clamp(0.22 + y.state.damage.HEAD / 220 + (iq(x) - 60) / 250 - (chin - 70) / 180, 0.1, 0.9);
  if (rng.chance(pFinish)) {
    setFinish(ctx, x, 'KO_TKO', name);
    return;
  }

  // 살아남음: 덮쳐서 파운딩하거나 다시 일으켜 세움
  const groundGame = x.f.stats.wrestling + x.f.stats.grappling;
  if (rng.chance(groundGame > x.f.stats.striking * 1.6 ? 0.75 : 0.45)) {
    ctx.position = 'GROUND';
    ctx.top = x;
    log(ctx, x, 'GROUND_AND_POUND', `${josa(x.name, '이/가')} 쓰러진 ${josa(y.name, '을/를')} 덮침`, { key: true });
  } else {
    log(ctx, y, 'STAND_UP', `${josa(y.name, '이/가')} 간신히 일어남`);
  }
}

const action = (kind: StrikeKind): TurnActionType =>
  kind === 'GNP' ? 'GROUND_AND_POUND' : kind === 'KICK' ? 'KICK' : kind === 'POWER_STRIKE' ? 'POWER_STRIKE' : 'STRIKE';

// ─────────────────────────────────────────────────────────────
// 레슬링 & 그라운드
// ─────────────────────────────────────────────────────────────

function resolveTakedown(ctx: Ctx, x: Combatant, fromClinch: boolean) {
  const { rng } = ctx;
  const y = opp(ctx, x);
  x.line.takedownsAttempted++;
  const p = clamp(
    0.3 + (eff(x, 'wrestling') - eff(y, 'wrestling') * 0.9 - iq(y) * 0.1) / 100 + (x.state.stamina - y.state.stamina) / 300 + (fromClinch ? 0.06 : 0),
    0.05,
    0.9,
  );
  drain(x, 2.6);
  drain(y, 1.4);

  if (rng.chance(p)) {
    x.line.takedownsLanded++;
    x.roundTakedowns++;
    x.roundPts += 4;
    ctx.position = 'GROUND';
    ctx.top = x;
    const name = fromClinch ? rng.pick(['바디락 테이크다운', '트립', '허리 던지기']) : rng.pick(['더블렉 태클', '싱글렉 태클', '하이크로치']);
    log(ctx, x, 'TAKEDOWN_ATTEMPT', `${x.name}의 ${name} 성공, ${josa(y.name, '을/를')} 눕힘`, { landed: true });
    if (x.roundTakedowns === 1) moment(ctx, 'TAKEDOWN', x, `${josa(x.name, '이/가')} ${josa(name, '으로/로')} ${josa(y.name, '을/를')} 바닥에 눕힘`);
  } else {
    y.roundPts += 1;
    log(ctx, y, 'TAKEDOWN_DEFENDED', `${josa(y.name, '이/가')} ${x.name}의 태클을 방어`);
    if (!fromClinch && rng.chance(0.35)) {
      ctx.position = 'CLINCH';
      ctx.clinchTurns = 0;
    }
  }
}

const SUBS_TOP = ['리어네이키드 초크', '암트라이앵글 초크', '기무라', '다스 초크', '암바'] as const;
const SUBS_BOTTOM = ['트라이앵글 초크', '암바', '길로틴 초크', '오모플라타', '힐훅'] as const;

function resolveSubmission(ctx: Ctx, x: Combatant, fromBottom: boolean) {
  const { rng } = ctx;
  const y = opp(ctx, x);
  x.line.submissionAttempts++;
  const name = rng.pick(fromBottom ? SUBS_BOTTOM : SUBS_TOP);
  const offense = eff(x, 'grappling');
  const defense = eff(y, 'grappling') * 0.8 + eff(y, 'wrestling') * 0.15 + iq(y) * 0.25;
  let p = 0.015 + (offense - defense) / 200 + (100 - y.state.stamina) / 1000 + y.state.damage.HEAD / 800;
  if (fromBottom) p *= 0.7;
  p = clamp(p, 0.005, 0.45);
  drain(x, 2.4);
  drain(y, 2.0);
  x.roundPts += 2;

  if (rng.chance(p)) {
    setFinish(ctx, x, 'SUBMISSION', name);
    log(ctx, x, 'SUBMISSION_ATTEMPT', `${x.name}의 ${name}! ${y.name} 탭!`, { landed: true, key: true });
    return;
  }

  if (p >= 0.08) {
    ctx.subDangers++;
    x.roundPts += 3;
    moment(ctx, 'SUBMISSION_DANGER', x, `${x.name}의 ${name}에 ${josa(y.name, '이/가')} 위기, 간신히 탈출`);
    log(ctx, y, 'SUBMISSION_ESCAPE', `${x.name}의 깊게 들어간 ${name}, ${josa(y.name, '이/가')} 버텨냄`, { key: true });
  } else {
    log(ctx, y, 'SUBMISSION_ESCAPE', `${x.name}의 ${name} 시도, ${josa(y.name, '이/가')} 어렵지 않게 빠져나옴`);
  }

  // 실패한 서브미션은 포지션을 내줄 수 있음
  if (!fromBottom && rng.chance(0.25)) {
    ctx.top = y;
    log(ctx, y, 'SWEEP', `${josa(y.name, '이/가')} 빈틈을 타 상위 포지션을 차지`);
  }
}

function groundTurn(ctx: Ctx) {
  const { rng } = ctx;
  const top = ctx.top!;
  const bottom = opp(ctx, top);

  // 위 포지션 선수의 컨트롤 시간
  top.line.controlTimeSec += SIM_CONFIG.turnSeconds;
  top.roundPts += 0.9;
  drain(bottom, 1.4);
  drain(top, 0.8);

  const pTopActs = clamp(0.62 + (eff(top, 'wrestling') - eff(bottom, 'grappling')) / 300, 0.4, 0.85);
  if (rng.chance(pTopActs)) {
    const gnp = 40 * ((top.f.stats.striking + top.f.stats.wrestling) / 140);
    const sub = 14 * Math.pow(top.f.stats.grappling / 80, 3) * (bottom.f.stats.grappling < top.f.stats.grappling ? 1.3 : 0.7);
    const hold = 28 * (top.f.stats.wrestling / 70) * (top.f.personality === 'VETERAN' ? 1.2 : 1);
    const choice = rng.weighted([
      ['GNP', gnp],
      ['SUB', sub],
      ['HOLD', hold],
    ] as const);
    if (choice === 'GNP') resolveStrike(ctx, top, 'GNP');
    else if (choice === 'SUB') resolveSubmission(ctx, top, false);
    else log(ctx, top, 'IDLE', `${josa(top.name, '이/가')} 상위 포지션에서 ${josa(bottom.name, '을/를')} 압박하며 컨트롤`);
    return;
  }

  // 하위 포지션 선수의 반격
  const wantsUp = bottom.f.stats.striking > top.f.stats.striking ? 1.5 : 1;
  const choice = rng.weighted([
    ['STAND', 35 * (bottom.f.stats.wrestling / 70) * wantsUp],
    ['SWEEP', 22 * (bottom.f.stats.grappling / 70)],
    ['SUB', 14 * Math.pow(bottom.f.stats.grappling / 80, 3)],
  ] as const);

  if (choice === 'SUB') {
    resolveSubmission(ctx, bottom, true);
  } else if (choice === 'SWEEP') {
    const p = clamp(0.25 + (eff(bottom, 'grappling') - eff(top, 'grappling')) / 150, 0.05, 0.7);
    drain(bottom, 1.8);
    if (rng.chance(p)) {
      ctx.top = bottom;
      bottom.roundPts += 2.5;
      log(ctx, bottom, 'SWEEP', `${bottom.name}의 스윕! 포지션 역전`, { landed: true });
    } else {
      log(ctx, bottom, 'SWEEP', `${bottom.name}의 스윕 시도가 막힘`);
    }
  } else {
    const p = clamp(
      0.25 + (eff(bottom, 'wrestling') - eff(top, 'wrestling')) / 120 + (bottom.state.stamina - top.state.stamina) / 300,
      0.05,
      0.75,
    );
    drain(bottom, 2.0);
    if (rng.chance(p)) {
      ctx.position = 'STANDING';
      ctx.top = null;
      bottom.roundPts += 1;
      log(ctx, bottom, 'STAND_UP', `${josa(bottom.name, '이/가')} 벽을 타고 일어남`, { landed: true });
    } else {
      log(ctx, bottom, 'STAND_UP', `${josa(bottom.name, '이/가')} 일어나려 하지만 ${josa(top.name, '이/가')} 다시 눌러놓음`);
    }
  }
}

// ─────────────────────────────────────────────────────────────
// 스탠딩 & 클린치
// ─────────────────────────────────────────────────────────────

function initiative(c: Combatant): number {
  return iq(c) * 0.4 + Math.max(eff(c, 'striking'), eff(c, 'wrestling')) * 0.4 + c.state.stamina * 0.2 + aggression(c);
}

function standingTurn(ctx: Ctx, x: Combatant) {
  const { rng } = ctx;
  const y = opp(ctx, x);
  const s = x.f.stats;
  const isBoxer = x.f.origin === 'CROSSOVER_BOXING';

  // 전략 판단: 서서 불리하면 레슬링으로, 그라운드가 위험하면 스탠딩 유지
  const standDisadvantage = (y.f.stats.striking - s.striking) / 100;
  const smart = iq(x) / 100;
  let tdWeight = 22 * Math.pow(s.wrestling / 70, 2) * (1 + Math.max(0, standDisadvantage) * 3 * smart);
  if (x.f.style === 'STRIKER') tdWeight *= 0.4;
  if (x.f.style === 'WRESTLER') tdWeight *= 1.6;
  if (y.f.stats.grappling - s.grappling > 15) tdWeight *= 1 - 0.5 * smart; // 주짓떼로 위에 올라가는 건 위험
  if (isBoxer) tdWeight = 0.5;

  const hurt = y.state.damage.HEAD > tkoThreshold(y) * 0.5;
  const choice = rng.weighted([
    ['STRIKE', 50 * (s.striking / 70)],
    ['POWER', 14 * (s.striking / 70) * (hurt ? 1 + smart * 1.5 : 1)],
    ['KICK', isBoxer ? 0 : x.f.style === 'WRESTLER' ? 5 : 12],
    ['TD', tdWeight],
    ['CLINCH', 9 * ((s.wrestling + s.grappling) / 140)],
    ['FEINT', 5],
  ] as const);

  switch (choice) {
    case 'STRIKE':
      return resolveStrike(ctx, x, 'STRIKE');
    case 'POWER':
      return resolveStrike(ctx, x, 'POWER_STRIKE');
    case 'KICK':
      return resolveStrike(ctx, x, 'KICK');
    case 'TD':
      return resolveTakedown(ctx, x, false);
    case 'CLINCH':
      ctx.position = 'CLINCH';
      ctx.clinchTurns = 0;
      drain(x, 1);
      return log(ctx, x, 'CLINCH_ENTRY', `${josa(x.name, '이/가')} ${josa(y.name, '을/를')} 케이지로 밀어붙이며 클린치`);
    default:
      drain(x, 0.4);
      return log(ctx, x, 'FEINT', `${x.name}의 페인트로 거리 싸움`);
  }
}

function clinchTurn(ctx: Ctx, x: Combatant) {
  const { rng } = ctx;
  const y = opp(ctx, x);
  ctx.clinchTurns++;
  if (ctx.clinchTurns >= 3) {
    ctx.position = 'STANDING';
    return log(ctx, null, 'CLINCH_BREAK', '레퍼리가 클린치를 떼어놓음');
  }
  const s = x.f.stats;
  const choice = rng.weighted([
    ['STRIKE', 30 * (s.striking / 70)],
    ['TRIP', x.f.origin === 'CROSSOVER_BOXING' ? 0.5 : 24 * Math.pow(s.wrestling / 70, 2)],
    ['BREAK', 18 * (s.striking > s.wrestling ? 1.6 : 0.7)],
  ] as const);
  if (choice === 'STRIKE') return resolveStrike(ctx, x, 'CLINCH');
  if (choice === 'TRIP') return resolveTakedown(ctx, x, true);
  ctx.position = 'STANDING';
  drain(x, 0.8);
  log(ctx, x, 'CLINCH_BREAK', `${josa(x.name, '이/가')} ${josa(y.name, '을/를')} 밀어내고 거리를 벌림`);
}

function runTurn(ctx: Ctx) {
  const { rng, a, b } = ctx;
  drain(a, 0.6);
  drain(b, 0.6);

  if (ctx.position === 'GROUND') return groundTurn(ctx);

  if (ctx.position === 'STANDING' && rng.chance(SIM_CONFIG.idleChance)) {
    return log(ctx, null, 'IDLE', '양 선수 탐색전, 큰 교환 없음');
  }

  const iA = initiative(a);
  const iB = initiative(b);
  const pA = clamp(0.5 + (iA / (iA + iB) - 0.5) * 1.5, 0.2, 0.8);
  const x = rng.chance(pA) ? a : b;

  if (ctx.position === 'CLINCH') return clinchTurn(ctx, x);
  standingTurn(ctx, x);

  // 타격 교환: 맞은 쪽이 바로 받아치는 카운터
  const last = ctx.logs[ctx.logs.length - 1];
  const y = opp(ctx, x);
  if (!ctx.finish && ctx.position === 'STANDING' && last && (last.action === 'STRIKE' || last.action === 'POWER_STRIKE' || last.action === 'KICK')) {
    const pCounter = clamp(0.3 + (y.f.stats.striking - 60) / 200 + (y.f.stats.fightIQ - 60) / 300, 0.1, 0.6);
    if (rng.chance(pCounter)) resolveStrike(ctx, y, 'STRIKE');
  }
}

// ─────────────────────────────────────────────────────────────
// 라운드 채점
// ─────────────────────────────────────────────────────────────

const JUDGE_BIAS: Record<1 | 2 | 3, { strike: number; grapple: number }> = {
  1: { strike: 1.15, grapple: 0.9 }, // 타격 중시
  2: { strike: 1.0, grapple: 1.0 },
  3: { strike: 0.9, grapple: 1.15 }, // 레슬링/컨트롤 중시
};

function scoreRound(ctx: Ctx, aStrikePts: number, bStrikePts: number): RoundScore[] {
  const { rng, a, b, round } = ctx;
  const scores: RoundScore[] = [];
  const aGrapple = a.roundPts - aStrikePts;
  const bGrapple = b.roundPts - bStrikePts;

  for (const judge of [1, 2, 3] as const) {
    const bias = JUDGE_BIAS[judge];
    const pa = (aStrikePts * bias.strike + aGrapple * bias.grapple) * (1 + rng.gaussian(0, 0.08));
    const pb = (bStrikePts * bias.strike + bGrapple * bias.grapple) * (1 + rng.gaussian(0, 0.08));
    const diff = pa - pb;
    let sa = 10;
    let sb = 10;
    if (Math.abs(diff) >= 0.5) {
      const winnerA = diff > 0;
      const kd = winnerA ? a.roundKnockdowns : b.roundKnockdowns;
      const loserKd = winnerA ? b.roundKnockdowns : a.roundKnockdowns;
      const dominant = (kd >= 2 && loserKd === 0) || (kd >= 1 && Math.abs(diff) > 35) || Math.abs(diff) > 55;
      if (winnerA) sb = dominant ? 8 : 9;
      else sa = dominant ? 8 : 9;
    }
    scores.push({ round, judge, scoreA: sa, scoreB: sb });
  }
  return scores;
}

// ─────────────────────────────────────────────────────────────
// 퀄리티 점수
// ─────────────────────────────────────────────────────────────

function calcQuality(ctx: Ctx, totalSec: number, isComeback: boolean): number {
  const { a, b, finish } = ctx;
  const minutes = Math.max(1, totalSec / 60);
  const sigPerMin = (a.line.significantStrikesLanded + b.line.significantStrikesLanded) / minutes;
  const knockdowns = a.line.knockdowns + b.line.knockdowns;
  const control = (a.line.controlTimeSec + b.line.controlTimeSec) / totalSec;

  let q = 25;
  q += Math.min(30, sigPerMin * 5);
  q += Math.min(24, knockdowns * 9);
  q += Math.min(12, ctx.subDangers * 4);
  q += Math.min(8, ctx.bigStrikes * 1.5);
  q += Math.min(9, ctx.leadChanges * 4.5);
  if (isComeback) q += 15;
  if (finish) {
    q += 14;
    if (ctx.round >= 3) q += 4; // 후반 피니시는 드라마틱
  } else {
    // 일방적인 판정은 감점
    const margin = Math.abs(a.roundsWon - b.roundsWon);
    if (margin === ctx.roundWinners.length && sigPerMin < 8) q -= 6;
  }
  if (control > 0.45) q -= Math.min(25, (control - 0.45) * 70); // 눕혀놓기만 하는 경기
  return Math.round(clamp(q, 5, 100));
}

// ─────────────────────────────────────────────────────────────
// 메인 API
// ─────────────────────────────────────────────────────────────

export interface SimulateOptions {
  seed: number;
  /** 전체 턴 로그를 결과에 포함 (실시간 중계 연출용) */
  keepTurnLogs?: boolean;
}

/** 경기 하나를 시뮬레이션합니다. bout.fighterAId / fighterBId 순서대로 a, b를 넘겨주세요 */
export function simulateFight(
  bout: Pick<Bout, 'id' | 'rounds' | 'isTitleFight' | 'shortNoticeFighterId'>,
  fighterA: Fighter,
  fighterB: Fighter,
  options: SimulateOptions,
): FightResult {
  const rng = createRng(options.seed);
  const ctx: Ctx = {
    rng,
    a: newCombatant(fighterA, fighterB, bout.shortNoticeFighterId === fighterA.id),
    b: newCombatant(fighterB, fighterA, bout.shortNoticeFighterId === fighterB.id),
    position: 'STANDING',
    top: null,
    round: 1,
    turn: 0,
    clinchTurns: 0,
    logs: [],
    moments: [],
    finish: null,
    subDangers: 0,
    bigStrikes: 0,
    leadChanges: 0,
    roundWinners: [],
  };
  const { a, b } = ctx;
  const scorecards: RoundScore[] = [];

  for (ctx.round = 1; ctx.round <= bout.rounds; ctx.round++) {
    ctx.position = 'STANDING';
    ctx.top = null;
    a.roundPts = b.roundPts = 0;
    a.roundKnockdowns = b.roundKnockdowns = 0;
    a.roundTakedowns = b.roundTakedowns = 0;
    const aStrikeStart = a.line.significantStrikesLanded;
    const bStrikeStart = b.line.significantStrikesLanded;
    const aDmgStart = b.state.damage.HEAD + b.state.damage.BODY + b.state.damage.LEG;
    const bDmgStart = a.state.damage.HEAD + a.state.damage.BODY + a.state.damage.LEG;

    for (ctx.turn = 1; ctx.turn <= SIM_CONFIG.turnsPerRound; ctx.turn++) {
      runTurn(ctx);
      if (ctx.finish) break;
    }
    if (ctx.finish) break;

    // 채점: 타격 점수(가한 데미지 + 유효타 수)와 그 외(레슬링·컨트롤·서브미션) 분리
    const aStrikePts = b.state.damage.HEAD + b.state.damage.BODY + b.state.damage.LEG - aDmgStart + (a.line.significantStrikesLanded - aStrikeStart) * 0.3;
    const bStrikePts = a.state.damage.HEAD + a.state.damage.BODY + a.state.damage.LEG - bDmgStart + (b.line.significantStrikesLanded - bStrikeStart) * 0.3;
    const roundScores = scoreRound(ctx, aStrikePts, bStrikePts);
    scorecards.push(...roundScores);

    const aJ = roundScores.filter((s) => s.scoreA > s.scoreB).length;
    const bJ = roundScores.filter((s) => s.scoreB > s.scoreA).length;
    const roundWinner = aJ > bJ ? a : bJ > aJ ? b : null;
    const prevLeader = a.roundsWon > b.roundsWon ? 'A' : b.roundsWon > a.roundsWon ? 'B' : null;
    if (roundWinner) roundWinner.roundsWon++;
    ctx.roundWinners.push(roundWinner === a ? 'A' : roundWinner === b ? 'B' : null);
    const leader = a.roundsWon > b.roundsWon ? 'A' : b.roundsWon > a.roundsWon ? 'B' : null;
    if (prevLeader && leader && prevLeader !== leader) ctx.leadChanges++;
    if (b.roundsWon > a.roundsWon) a.wasBehind = true;
    if (a.roundsWon > b.roundsWon) b.wasBehind = true;

    const roundSummary = roundWinner
      ? `${ctx.round}라운드 종료: ${roundWinner.name} 우세 (유효타 ${a.line.significantStrikesLanded - aStrikeStart}-${b.line.significantStrikesLanded - bStrikeStart})`
      : `${ctx.round}라운드 종료: 박빙`;
    ctx.moments.push({
      round: ctx.round,
      elapsedSec: 300,
      type: 'ROUND_END',
      fighterId: (roundWinner ?? a).f.id,
      description: roundSummary,
    });

    // 라운드 사이 회복
    for (const c of [a, b]) {
      const cap = 100 - ctx.round * 4 - c.state.damage.BODY / 5;
      c.state.stamina = clamp(c.state.stamina + 12 + c.cardio * 0.12, 0, cap);
      c.state.damage.HEAD *= 0.88;
    }
  }

  // ── 결과 정리 ──
  const lastRound = ctx.finish ? ctx.round : bout.rounds;
  const endTimeSec = ctx.finish ? ctx.finish.elapsedSec : 300;
  const totalSec = (lastRound - 1) * 300 + endTimeSec;

  let winner: Combatant | null = null;
  let method: FinishMethod;
  let decisionType: DecisionType | undefined;
  let methodDetail: string | undefined;

  if (ctx.finish) {
    winner = ctx.finish.winner;
    method = ctx.finish.method;
    methodDetail = ctx.finish.detail;
  } else {
    const judgeTotals = ([1, 2, 3] as const).map((j) => {
      const cards = scorecards.filter((s) => s.judge === j);
      return [cards.reduce((t, s) => t + s.scoreA, 0), cards.reduce((t, s) => t + s.scoreB, 0)] as const;
    });
    const aVotes = judgeTotals.filter(([x, y]) => x > y).length;
    const bVotes = judgeTotals.filter(([x, y]) => y > x).length;
    const draws = 3 - aVotes - bVotes;
    if (aVotes > bVotes && aVotes >= 2) winner = a;
    else if (bVotes > aVotes && bVotes >= 2) winner = b;

    if (winner) {
      method = 'DECISION';
      const votes = winner === a ? aVotes : bVotes;
      decisionType = votes === 3 ? 'UNANIMOUS' : draws === 1 ? 'MAJORITY' : 'SPLIT';
      methodDetail = judgeTotals.map(([x, y]) => (winner === a ? `${x}-${y}` : `${y}-${x}`)).join(', ');
    } else {
      method = 'DRAW';
      methodDetail = judgeTotals.map(([x, y]) => `${x}-${y}`).join(', ');
    }
  }

  const loser = winner ? opp(ctx, winner) : null;
  const isComeback = !!winner && (winner.wasKnockedDown || winner.wasBehind);
  if (isComeback && winner) {
    ctx.moments.push({
      round: lastRound,
      elapsedSec: endTimeSec,
      type: 'COMEBACK',
      fighterId: winner.f.id,
      description: `${winner.name}의 역전승! ${winner.wasKnockedDown ? '다운을 당하고도' : '라운드 열세를 딛고'} 승리를 가져감`,
    });
  }
  if (!ctx.finish) {
    ctx.moments.push({
      round: lastRound,
      elapsedSec: 300,
      type: 'FINISH',
      fighterId: (winner ?? a).f.id,
      description: winner
        ? `판정 결과 ${winner.name}의 ${decisionLabel(decisionType!)} 판정승 (${methodDetail})`
        : `판정 결과 무승부 (${methodDetail})`,
    });
  }

  const qualityScore = calcQuality(ctx, totalSec, isComeback);

  return {
    boutId: bout.id,
    winnerId: winner?.f.id ?? null,
    loserId: loser?.f.id ?? null,
    method,
    decisionType,
    methodDetail,
    endRound: lastRound,
    endTimeSec,
    scorecards,
    stats: [a.line, b.line],
    qualityScore,
    isFightOfTheNight: false,
    isPerformanceOfTheNight: false,
    keyMoments: ctx.moments,
    turnLogs: options.keepTurnLogs ? ctx.logs : undefined,
    seed: options.seed,
  };
}

export function decisionLabel(t: DecisionType): string {
  return t === 'UNANIMOUS' ? '만장일치' : t === 'SPLIT' ? '스플릿' : '다수';
}

// ─────────────────────────────────────────────────────────────
// 대회 단위 시뮬레이션 & 보너스 선정
// ─────────────────────────────────────────────────────────────

export interface EventSimulation {
  bouts: Bout[];
  fightOfTheNightBoutId: ID | null;
  performanceBoutIds: ID[];
}

/**
 * 대회의 모든 경기를 언더카드부터 순서대로 시뮬레이션하고
 * Fight of the Night(최고 퀄리티 ≥ 80) 1경기, Performance of the Night(인상적인 피니시) 최대 2경기를 선정합니다.
 */
export function simulateEvent(
  event: Pick<FightEvent, 'id' | 'bouts'>,
  fighters: Record<ID, Fighter>,
  seed: number,
  options: { keepTurnLogs?: boolean } = {},
): EventSimulation {
  const ordered = [...event.bouts].sort((x, y) => y.order - x.order);
  const done: Bout[] = ordered.map((bout) => {
    if (bout.status === 'CANCELLED') return bout;
    const fa = fighters[bout.fighterAId];
    const fb = fighters[bout.fighterBId];
    if (!fa || !fb) throw new Error(`경기 ${bout.id}: 선수 정보를 찾을 수 없습니다`);
    const result = simulateFight(bout, fa, fb, { seed: deriveSeed(seed, `${event.id}:${bout.id}`), keepTurnLogs: options.keepTurnLogs });
    return { ...bout, result, status: 'COMPLETED' as const };
  });

  const completed = done.filter((bt) => bt.result);
  const best = [...completed].sort((x, y) => y.result!.qualityScore - x.result!.qualityScore)[0];
  const fotn = best && best.result!.qualityScore >= SIM_CONFIG.fotnQuality ? best.id : null;

  const finishScore = (bt: Bout) => {
    const r = bt.result!;
    if (r.method !== 'KO_TKO' && r.method !== 'SUBMISSION') return -1;
    const loser = r.loserId ? fighters[r.loserId] : undefined;
    const loserRank = loser?.rank ?? 20;
    const speed = (6 - r.endRound) * 10 + (300 - r.endTimeSec) / 30;
    return speed + (20 - Math.min(20, loserRank)) + (bt.slot === 'MAIN_EVENT' ? 8 : 0);
  };
  const performances = completed
    .filter((bt) => finishScore(bt) >= 0 && bt.id !== fotn)
    .sort((x, y) => finishScore(y) - finishScore(x))
    .slice(0, 2)
    .map((bt) => bt.id);

  const bouts = done
    .map((bt) =>
      bt.result
        ? { ...bt, result: { ...bt.result, isFightOfTheNight: bt.id === fotn, isPerformanceOfTheNight: performances.includes(bt.id) } }
        : bt,
    )
    .sort((x, y) => x.order - y.order);

  return { bouts, fightOfTheNightBoutId: fotn, performanceBoutIds: performances };
}

// ─────────────────────────────────────────────────────────────
// 매치메이커 분석 (몬테카를로)
// ─────────────────────────────────────────────────────────────

const STYLE_KO: Record<Fighter['style'], string> = {
  STRIKER: '타격가',
  WRESTLER: '레슬러',
  BJJ_SPECIALIST: '주짓떼로',
  ALL_ROUNDER: '올라운더',
};

/**
 * 두 선수를 여러 번 가상 대결시켜 승률, 피니시율, 졸전 위험도를 계산합니다.
 * 문장(advice)은 템플릿이며, 4단계에서 AI 브리핑으로 대체할 수 있습니다.
 */
export function analyzeMatchup(
  a: Fighter,
  b: Fighter,
  rounds: 3 | 5,
  options: { samples?: number; seed?: number } = {},
): MatchmakerBriefing {
  const samples = options.samples ?? 200;
  const seed = options.seed ?? deriveSeed(0, `${a.id}-${b.id}`);
  let winsA = 0;
  let finishes = 0;
  let boring = 0;
  let lossesByWeakness = 0;

  for (let i = 0; i < samples; i++) {
    const r = simulateFight({ id: 'preview', rounds, isTitleFight: false }, a, b, { seed: deriveSeed(seed, i) });
    if (r.winnerId === a.id) winsA++;
    else if (r.winnerId === null) winsA += 0.5;
    if (r.method === 'KO_TKO' || r.method === 'SUBMISSION') finishes++;
    if (r.qualityScore <= SIM_CONFIG.boringQuality) boring++;
    if (r.method === 'SUBMISSION' && r.loserId && [a, b].find((f) => f.id === r.loserId)?.origin === 'CROSSOVER_BOXING') lossesByWeakness++;
  }

  const winProbabilityA = winsA / samples;
  const finishChance = Math.round((finishes / samples) * 100);
  const boringRisk = Math.round((boring / samples) * 100);
  const warnings: string[] = [];

  for (const [x, y] of [
    [a, b],
    [b, a],
  ] as const) {
    if (x.origin === 'CROSSOVER_BOXING' && y.stats.wrestling + y.stats.grappling > 140) {
      warnings.push(`${x.nameKo}: 그라운드 경험이 없는 복서에게 ${y.nameKo}의 레슬링/주짓수는 치명적입니다.`);
    }
    if (x.origin === 'CROSSOVER_WRESTLING' && y.stats.striking >= 85 && y.stats.wrestling >= 60) {
      warnings.push(`${x.nameKo}: 테이크다운을 버티는 강타자에게 서서 맞으면 위험합니다.`);
    }
    if (x.record.wins + x.record.losses === 0 && x.popularity >= 80) {
      warnings.push(`${x.nameKo}의 MMA 데뷔전입니다. 패배하면 투자금과 인기가 크게 흔들립니다.`);
    }
  }
  if (lossesByWeakness > samples * 0.3) warnings.push('서브미션 패배 가능성이 매우 높습니다.');

  const favorite = winProbabilityA >= 0.5 ? a : b;
  const favPct = Math.round(Math.max(winProbabilityA, 1 - winProbabilityA) * 100);
  const parts: string[] = [`${STYLE_KO[a.style]} ${a.nameKo} vs ${STYLE_KO[b.style]} ${b.nameKo}.`];
  parts.push(favPct >= 80 ? `${favorite.nameKo}의 일방적인 우세(${favPct}%)가 예상됩니다.` : favPct >= 60 ? `${josa(favorite.nameKo, '이/가')} 우세(${favPct}%)하지만 이변 가능성이 있습니다.` : `승부를 점치기 어려운 접전(${favPct}%)입니다.`);
  if (boringRisk >= 35) parts.push(`눕혀놓기 위주의 지루한 경기가 될 위험(${boringRisk}%)이 있습니다.`);
  else if (finishChance >= 60 && favPct >= 80) parts.push(`${josa(favorite === a ? b.nameKo : a.nameKo, '이/가')} 피니시당할 가능성이 큽니다 (피니시율 ${finishChance}%). 보호가 필요한 선수라면 피하세요.`);
  else if (finishChance >= 60) parts.push(`피니시 가능성 ${finishChance}%로 화끈한 경기가 기대됩니다.`);

  return {
    styleEdge: Math.round((winProbabilityA - 0.5) * 200),
    winProbabilityA: Math.round(winProbabilityA * 1000) / 1000,
    boringRisk,
    finishChance,
    warnings,
    advice: parts.join(' '),
    source: 'TEMPLATE',
  };
}
