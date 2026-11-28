/**
 * 매치 시뮬레이터 — 15초 턴제 전투 엔진 (순수 TypeScript, LLM 미사용)
 *
 * 1라운드(5분) = 20턴. 매 턴 STANDING / CLINCH / GROUND 상태에서 한 선수가 행동하고,
 * 유효타·테이크다운·서브미션·부위별 데미지·체력 소모를 계산합니다.
 * 능력치는 FM 스타일 1~20(44개 가시 + 6개 히든 + Traits)이며 엔진 내부에서 ×5 해서 5~100으로 계산합니다.
 * 결과(FightResult)의 keyMoments는 4단계에서 LLM 중계 입력으로 사용됩니다.
 */
import type {
  FightHistoryEntry,
  BodyTarget,
  Bout,
  DecisionType,
  FightEvent,
  Fighter,
  FighterFightState,
  FighterTrait,
  FightPosition,
  FightResult,
  FightStatLine,
  FinishMethod,
  HiddenStats,
  ID,
  KeyMoment,
  KeyMomentType,
  MatchmakerBriefing,
  RoundScore,
  StatKey,
  StyleMatchupTable,
  TurnActionType,
  TurnLog,
} from '../types/game';
import { clamp, createRng, deriveSeed, type Rng } from './rng';
import { ALL_STAT_KEYS, getStat } from './stats';
import { rematchInfo } from './matchHistory';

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
  STRIKER: { STRIKER: 0, WRESTLER: -1, BJJ_SPECIALIST: 1, ALL_ROUNDER: 0 },
  WRESTLER: { STRIKER: 1, WRESTLER: 0, BJJ_SPECIALIST: -1, ALL_ROUNDER: 0 },
  BJJ_SPECIALIST: { STRIKER: -1, WRESTLER: 1, BJJ_SPECIALIST: 0, ALL_ROUNDER: 0 },
  ALL_ROUNDER: { STRIKER: 0, WRESTLER: 0, BJJ_SPECIALIST: 0, ALL_ROUNDER: 0 },
};

// ─────────────────────────────────────────────────────────────
// 내부 상태
// ─────────────────────────────────────────────────────────────

/** 1~20 스탯을 엔진 내부 5~100 스케일로 환산한 값 */
type Stat100 = Record<StatKey, number>;

interface Combatant {
  f: Fighter;
  name: string;
  /** 44개 스탯 ×5 */
  st: Stat100;
  /** 히든 스탯 (1~20 원본) */
  h: HiddenStats;
  traits: Set<FighterTrait>;
  state: FighterFightState;
  line: FightStatLine;
  styleMod: number;
  cardio: number;
  /** 경기 당일 컨디션 배율 (consistency, importantMatches) */
  form: number;
  /** 바디 데미지로 깎이는 체력 상한 */
  staminaCap: number;
  /** 페인트 성공으로 얻은 다음 공격 정확도 보너스 */
  feintEdge: number;
  /** 이번 라운드 감점 (반칙) */
  roundDeduction: number;
  fouls: number;
  /** 현재 라운드 채점용 점수 */
  roundPts: number;
  roundKnockdowns: number;
  roundTakedowns: number;
  roundsWon: number;
  wasKnockedDown: boolean;
  wasBehind: boolean;
  /** 직전 행동 (트레이트 연계용) */
  lastAction: TurnActionType | null;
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
  rounds: number;
  position: FightPosition;
  top: Combatant | null; // GROUND일 때 위 포지션
  /** 위 포지션 선수가 가드를 패스한 상태 */
  passed: boolean;
  /** 클린치를 주도하는 선수 */
  clinchHolder: Combatant | null;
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

function toStat100(f: Fighter): Stat100 {
  const out = {} as Stat100;
  for (const k of ALL_STAT_KEYS) out[k] = getStat(f.stats, k) * 5;
  return out;
}

function newCombatant(
  rng: Rng,
  f: Fighter,
  opponent: Fighter,
  bout: Pick<Bout, 'isTitleFight' | 'shortNoticeFighterId'> & { slot?: Bout['slot'] },
): Combatant {
  const st = toStat100(f);
  const h = f.hiddenStats;
  const shortNotice = bout.shortNoticeFighterId === f.id;
  // 경기 당일 컨디션: 기복(consistency)이 낮을수록 크게 흔들림, 큰 경기에서는 importantMatches 보정
  let form = 1 + clamp(rng.gaussian(0, 0.009 * (21 - h.consistency)), -0.15, 0.15);
  if (bout.isTitleFight || bout.slot === 'MAIN_EVENT') form += (h.importantMatches - 10) * 0.006;
  return {
    f,
    name: f.nameKo || f.name,
    st,
    h,
    traits: new Set(f.traits),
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
    cardio: st.cardio * (shortNotice ? SIM_CONFIG.shortNoticeCardio : 1),
    form,
    staminaCap: 100,
    feintEdge: 0,
    roundDeduction: 0,
    fouls: 0,
    roundPts: 0,
    roundKnockdowns: 0,
    roundTakedowns: 0,
    roundsWon: 0,
    wasKnockedDown: false,
    wasBehind: false,
    lastAction: null,
  };
}

// ─────────────────────────────────────────────────────────────
// 능력치 계산
// ─────────────────────────────────────────────────────────────

/** 체력 저하에 따른 효율 (0.55 ~ 1.0) */
const fatigue = (c: Combatant) => 0.55 + 0.45 * (c.state.stamina / 100);

/** 다리 데미지(카프킥 누적)로 인한 하체 스탯 저하 비율 */
const legPenalty = (c: Combatant) => Math.min(0.4, c.state.damage.LEG / 230);

const LEG_KEYS = new Set<StatKey>(['footwork', 'takedownDefense', 'explosiveness', 'kicking', 'kickPower', 'scrambling']);

/** 경기 중 실전 스탯 (5~100 스케일): 다리 부상, 헤드 데미지 반영 */
function v(c: Combatant, k: StatKey): number {
  let x = c.st[k];
  if (LEG_KEYS.has(k)) x *= 1 - legPenalty(c);
  return x;
}

const tired = (c: Combatant) => c.state.stamina < 40;

/** 공통 배율: 피로, 컨디션, 상성, 라운드별 트레이트·적응력 */
function mod(ctx: Ctx, c: Combatant, side: 'off' | 'def' = 'off'): number {
  let m = fatigue(c) * c.form * (1 + c.styleMod / 100);
  if (c.traits.has('FIRST_ROUND_BLITZ')) m *= ctx.round === 1 ? (side === 'off' ? 1.12 : 1.04) : ctx.round >= 3 ? 0.97 : 1;
  if (ctx.round >= 2) m *= 1 + ((c.st.adaptability - 50) / 100) * 0.04 * Math.min(ctx.round - 1, 2);
  if (c.traits.has('BRAWL_WHEN_TIRED') && tired(c)) m *= side === 'off' ? 1.06 : 0.88;
  return m;
}

/** 서서 싸울 때의 종합 타격력 (전술 판단용, 0~100) */
const standRating = (c: Combatant) =>
  v(c, 'boxing') * 0.25 + c.st.punchPower * 0.15 + v(c, 'kicking') * 0.1 + c.st.headMovement * 0.15 + c.st.blocking * 0.1 + v(c, 'footwork') * 0.1 + c.st.handSpeed * 0.1 + c.st.chin * 0.05;

/** 테이크다운 위협 (전술 판단용) */
const wrestleOff = (c: Combatant) => c.st.takedownOffense * 0.5 + v(c, 'explosiveness') * 0.2 + c.st.chainWrestling * 0.3;
const wrestleDef = (c: Combatant) => v(c, 'takedownDefense') * 0.6 + c.st.strength * 0.25 + v(c, 'footwork') * 0.15;

/** TKO가 선언되는 누적 안면 데미지 */
const tkoThreshold = (c: Combatant) => 95 + c.st.chin * 0.8 + c.st.heart * 0.2;

/** 체력 소모: cardio가 낮을수록, paceControl이 낮을수록(특히 5라운드) 많이 소모 */
function drain(ctx: Ctx, c: Combatant, amount: number) {
  let mult = 1.7 - c.cardio / 100;
  mult *= 1 - ((c.st.paceControl - 50) / 100) * (ctx.rounds === 5 ? 0.3 : 0.15);
  if (c.traits.has('FIRST_ROUND_BLITZ') && ctx.round === 1) mult *= 1.15;
  c.state.stamina = clamp(c.state.stamina - amount * mult - c.state.damage.BODY / 500, 0, c.staminaCap);
}

/** 주도권 성향: aggression 스탯 + 성격 */
function aggressionBias(c: Combatant): number {
  let a = (c.st.aggression - 50) / 6;
  if (c.f.personality === 'TRASH_TALKER' || c.f.personality === 'VILLAIN') a += 2;
  if (c.traits.has('BRAWL_WHEN_TIRED') && tired(c)) a += 4;
  return a;
}

/** 전술 판단력 (fightIQ, discipline) 0~1 */
const smartness = (c: Combatant) => (c.st.fightIQ * 0.6 + c.st.discipline * 0.4) / 100;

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
  if (attacker) attacker.lastAction = action;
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
  STRIKE: ['원투 콤비네이션', '잽과 훅 연타', '바디-헤드 연타', '쓰리 펀치 콤비네이션'],
  POWER_STRIKE: ['오른손 스트레이트', '레프트 훅', '어퍼컷', '오버핸드 라이트'],
  KICK: ['헤드킥', '미들킥', '로우킥', '카프킥'],
  CLINCH: ['니킥', '팔꿈치', '더티 복싱'],
  GNP: ['파운딩', '엘보 파운딩', '해머피스트'],
  COUNTER: ['카운터 훅', '카운터 스트레이트', '체크 훅'],
} as const;

type StrikeKind = 'STRIKE' | 'POWER_STRIKE' | 'KICK' | 'CLINCH' | 'GNP' | 'COUNTER';

const actionOf = (kind: StrikeKind): TurnActionType =>
  kind === 'GNP' ? 'GROUND_AND_POUND' : kind === 'KICK' ? 'KICK' : kind === 'POWER_STRIKE' ? 'POWER_STRIKE' : 'STRIKE';

/** 공격 종류별 공격·방어 수치, 정확도, 파워 */
function strikeProfile(ctx: Ctx, x: Combatant, y: Combatant, kind: StrikeKind) {
  const mx = mod(ctx, x, 'off');
  const my = mod(ctx, y, 'def');
  const headPenalty = 1 - Math.min(0.15, x.state.damage.HEAD / 600);
  let offense: number;
  let defense: number;
  let power: number;
  switch (kind) {
    case 'STRIKE':
      offense = v(x, 'boxing') * 0.55 + x.st.handSpeed * 0.25 + x.st.fightIQ * 0.1 + x.st.distanceControl * 0.1;
      defense = y.st.headMovement * 0.4 + y.st.blocking * 0.35 + v(y, 'footwork') * 0.15 + y.st.distanceControl * 0.1;
      power = x.st.punchPower * 0.6 + x.st.boxing * 0.4;
      break;
    case 'POWER_STRIKE':
    case 'COUNTER':
      offense = v(x, 'boxing') * 0.45 + x.st.handSpeed * 0.25 + x.st.punchPower * 0.15 + (kind === 'COUNTER' ? x.st.counterStriking * 0.15 : x.st.feinting * 0.15);
      defense = y.st.headMovement * 0.5 + y.st.blocking * 0.25 + y.st.distanceControl * 0.15 + v(y, 'footwork') * 0.1;
      power = x.st.punchPower;
      break;
    case 'KICK':
      offense = v(x, 'kicking') * 0.7 + x.st.distanceControl * 0.2 + x.st.feinting * 0.1;
      defense = y.st.blocking * 0.45 + v(y, 'footwork') * 0.3 + y.st.distanceControl * 0.25;
      power = v(x, 'kickPower');
      break;
    case 'CLINCH':
      offense = x.st.clinchStriking * 0.7 + x.st.clinchControl * 0.3;
      defense = y.st.clinchControl * 0.4 + y.st.blocking * 0.35 + y.st.cageEscape * 0.25;
      power = x.st.clinchStriking * 0.5 + x.st.strength * 0.5;
      break;
    case 'GNP':
      offense = x.st.groundAndPound * 0.6 + x.st.topControl * 0.25 + x.st.guardPassing * 0.15;
      defense = y.st.guardPlay * 0.45 + y.st.blocking * 0.3 + v(y, 'scrambling') * 0.25;
      power = x.st.groundAndPound * 0.5 + x.st.punchPower * 0.3 + x.st.strength * 0.2;
      break;
  }
  return { offense: offense * mx * headPenalty, defense: defense * my, power };
}

function resolveStrike(ctx: Ctx, x: Combatant, kind: StrikeKind) {
  const { rng } = ctx;
  const y = opp(ctx, x);
  const { offense, defense, power } = strikeProfile(ctx, x, y, kind);

  const baseLand = kind === 'POWER_STRIKE' ? 0.3 : kind === 'KICK' ? 0.4 : kind === 'GNP' ? 0.5 : kind === 'COUNTER' ? 0.42 : 0.4;
  let land = baseLand + (offense - defense) / 170 + x.feintEdge;
  if (kind === 'GNP' && ctx.passed) land += 0.08;
  if (kind === 'COUNTER' && x.traits.has('COUNTER_SNIPER')) land += 0.08;
  land = clamp(land, 0.08, 0.82);
  x.feintEdge = 0;

  // 연타 수: combinations (5~100) → STRIKE 2~6발
  const attempts =
    kind === 'STRIKE'
      ? clamp(Math.round(1.5 + x.st.combinations / 25 + rng.float(-0.6, 0.6)), 2, 6)
      : kind === 'GNP'
        ? rng.int(2, 4)
        : kind === 'CLINCH'
          ? rng.int(1, x.traits.has('CLINCH_MAULER') ? 4 : 3)
          : 1;
  const powerMult = 0.4 + power / 115;
  const [dMin, dMax] =
    kind === 'POWER_STRIKE' || kind === 'COUNTER' ? [6, 12] : kind === 'KICK' ? [4, 9] : kind === 'GNP' ? [2, 4.5] : kind === 'CLINCH' ? [2, 5] : [1.5, 3.5];

  // 공격 부위: bodyWork가 높을수록 몸통, 카프킥 장인은 다리 집중
  const bw = x.st.bodyWork;
  const calf = x.traits.has('CALF_KICK_SPECIALIST');
  const targetTable: ReadonlyArray<readonly [BodyTarget, number]> =
    kind === 'KICK'
      ? [['HEAD', 25 * (x.st.kicking / 70)], ['BODY', 25 + bw * 0.1], ['LEG', calf ? 80 : 40]]
      : kind === 'GNP'
        ? [['HEAD', 85], ['BODY', 15], ['LEG', 0]]
        : kind === 'CLINCH'
          ? [['HEAD', 55], ['BODY', 30 + bw * 0.15], ['LEG', 5]]
          : kind === 'COUNTER' || kind === 'POWER_STRIKE'
            ? [['HEAD', 85], ['BODY', 10 + bw * 0.1], ['LEG', 0]]
            : [['HEAD', 70 - bw * 0.15], ['BODY', 12 + bw * 0.25], ['LEG', 5]];

  const action = actionOf(kind);
  let totalDmg = 0;
  let headDmg = 0;
  let maxHit = 0;
  let landed = 0;
  let mainTarget: BodyTarget = 'HEAD';
  let usedCalf = false;

  for (let i = 0; i < attempts; i++) {
    x.line.significantStrikesAttempted++;
    if (!rng.chance(land)) continue;
    const target = rng.weighted(targetTable);
    let dmg = rng.float(dMin, dMax) * powerMult;
    if (target === 'BODY') dmg *= 1.2 - y.st.bodyDurability / 250;
    if (target === 'LEG') {
      dmg *= 1.25 - y.st.legDurability / 200;
      if (kind === 'KICK' && calf) {
        dmg *= 1.3;
        usedCalf = true;
      }
    }
    y.state.damage[target] = clamp(y.state.damage[target] + dmg, 0, 200);
    x.line.significantStrikesLanded++;
    x.line.strikesByTarget[target]++;
    if (target === 'BODY') {
      drain(ctx, y, dmg * 0.4);
      // 바디 공략: 체력 상한 자체를 깎음
      y.staminaCap = Math.max(45, y.staminaCap - dmg * (0.12 + bw / 350));
    }
    if (target === 'HEAD') {
      headDmg += dmg;
      maxHit = Math.max(maxHit, dmg);
    }
    totalDmg += dmg;
    landed++;
    mainTarget = target;
  }

  drain(ctx, x, kind === 'POWER_STRIKE' || kind === 'KICK' ? 1.6 : 1.1);
  x.roundPts += totalDmg + (headDmg > 0 ? headDmg * 0.2 : 0);

  let name: string =
    kind === 'CLINCH' && x.f.origin === 'CROSSOVER_BOXING' ? rng.pick(['더티 복싱', '숏 어퍼컷'] as const) : rng.pick(STRIKE_NAMES[kind]);
  if (kind === 'KICK' && usedCalf) name = '카프킥';
  if (kind === 'POWER_STRIKE' && x.traits.has('LEVEL_CHANGE_OVERHAND') && rng.chance(0.5)) name = '오버핸드 라이트';

  if (landed === 0) {
    log(ctx, x, action, `${x.name}의 ${name}, ${josa(y.name, '이/가')} 피해냄`, { landed: false });
    // 회피 직후 반격 (counterStriking)
    if (kind !== 'GNP' && kind !== 'COUNTER' && ctx.position !== 'GROUND' && !ctx.finish) {
      const pCounter = clamp((y.st.counterStriking - 35) / 160 + (y.traits.has('COUNTER_SNIPER') ? 0.12 : 0), 0.02, 0.55) * mod(ctx, y);
      if (rng.chance(pCounter)) resolveStrike(ctx, y, 'COUNTER');
    }
    return;
  }

  const big = headDmg >= 9;
  log(ctx, x, action, `${x.name}의 ${josa(name, '이/가')} ${y.name}에게 적중 (${landed}회)`, { target: mainTarget, landed: true, damage: totalDmg, key: big });
  if (big) {
    ctx.bigStrikes++;
    moment(ctx, 'BIG_STRIKE', x, `${x.name}의 묵직한 ${josa(name, '이/가')} ${josa(y.name, '을/를')} 흔듦`);
  }
  if (usedCalf && y.state.damage.LEG > 45 && y.state.damage.LEG - totalDmg <= 45) {
    moment(ctx, 'BIG_STRIKE', x, `누적된 카프킥에 ${y.name}의 다리가 무너지기 시작`);
  }

  if (headDmg > 0) checkKnockdown(ctx, x, y, maxHit, name, kind);
}

/** maxHit: 이번 공격에서 가장 강하게 들어간 안면 타격 한 방 (연타 총합이 아니라 한 방의 위력으로 다운 판정) */
function checkKnockdown(ctx: Ctx, x: Combatant, y: Combatant, maxHit: number, name: string, kind: StrikeKind) {
  if (ctx.finish) return;
  const { rng } = ctx;
  const chin = y.st.chin;
  const hd = y.state.damage.HEAD;

  // 누적 데미지 TKO (주로 파운딩·난타전)
  if (hd >= tkoThreshold(y)) {
    setFinish(ctx, x, 'KO_TKO', kind === 'GNP' ? '파운딩' : `${name} 연타`);
    log(ctx, x, actionOf(kind), `레퍼리 스톱! ${josa(y.name, '이/가')} 더 이상 방어하지 못함`, { landed: true, key: true });
    return;
  }

  const chinFactor = Math.pow(100 / (chin + 20), 1.3);
  const pKD = clamp(Math.pow(maxHit / 10, 2) * (0.03 + hd / 320) * chinFactor, 0, 0.5);
  if (!rng.chance(pKD)) return;

  if (ctx.position === 'GROUND') {
    // 그라운드에서는 넉다운 대신 위기 → 레퍼리 판단 (결정력 vs 침착함)
    const pStop = clamp(0.22 + hd / 250 - (chin - 70) / 200 + (x.st.killerInstinct - 50) / 300 - (y.st.composure - 50) / 400, 0.05, 0.85);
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
  drain(ctx, y, 5);
  log(ctx, x, 'KNOCKDOWN', `${x.name}의 ${name}! ${y.name} 다운!`, { target: 'HEAD', landed: true, key: true });
  moment(ctx, 'KNOCKDOWN', x, `${x.name}의 ${name}에 ${josa(y.name, '이/가')} 쓰러짐`);

  // 마무리: 결정력(killerInstinct) vs 맷집·침착함·투지
  const pFinish = clamp(
    0.24 + y.state.damage.HEAD / 220 + (x.st.killerInstinct - 55) / 220 - (chin - 70) / 180 - (y.st.composure - 50) / 350 - (y.st.heart - 50) / 400,
    0.08,
    0.9,
  );
  if (rng.chance(pFinish)) {
    setFinish(ctx, x, 'KO_TKO', name);
    return;
  }

  // 살아남음: 덮쳐서 파운딩하거나 다시 일으켜 세움
  const groundGame = (x.st.groundAndPound + x.st.topControl) / 2;
  const pPounce = clamp(0.3 + (groundGame - 50) / 150 + (x.st.killerInstinct - 50) / 250, 0.15, 0.85);
  if (rng.chance(pPounce)) {
    ctx.position = 'GROUND';
    ctx.top = x;
    ctx.passed = true;
    log(ctx, x, 'GROUND_AND_POUND', `${josa(x.name, '이/가')} 쓰러진 ${josa(y.name, '을/를')} 덮침`, { key: true });
  } else {
    log(ctx, y, 'STAND_UP', `${josa(y.name, '이/가')} 간신히 일어남`);
  }
}

// ─────────────────────────────────────────────────────────────
// 레슬링 & 그라운드
// ─────────────────────────────────────────────────────────────

function resolveTakedown(ctx: Ctx, x: Combatant, fromClinch: boolean, chain = false) {
  const { rng } = ctx;
  const y = opp(ctx, x);
  x.line.takedownsAttempted++;
  const off = (fromClinch ? x.st.clinchControl * 0.3 + wrestleOff(x) * 0.7 : wrestleOff(x)) * mod(ctx, x);
  const def = (fromClinch ? y.st.cageEscape * 0.3 + wrestleDef(y) * 0.7 : wrestleDef(y)) * mod(ctx, y, 'def');
  let p = 0.18 + (off - def) / 130 + (x.state.stamina - y.state.stamina) / 300 + (fromClinch ? 0.05 : 0);
  // 오버핸드로 시선을 올린 직후 레벨 체인지
  if (x.traits.has('LEVEL_CHANGE_OVERHAND') && x.lastAction === 'POWER_STRIKE') p += 0.14;
  if (chain) p *= 0.85;
  p = clamp(p, 0.04, 0.85);
  drain(ctx, x, chain ? 1.8 : 2.6);
  drain(ctx, y, 1.4);

  // 태클 순간 목을 내준 경우: 서브미션 능력자의 길로틴·다스 초크 반격
  const counterSub = clamp((y.st.submissionOffense - x.st.submissionDefense) / 220 + (y.st.guardPlay - 60) / 600, 0, 0.16);
  if (!chain && counterSub > 0 && rng.chance(counterSub)) {
    ctx.position = 'GROUND';
    ctx.top = x;
    ctx.passed = false;
    log(ctx, y, 'SUBMISSION_ATTEMPT', `${josa(y.name, '이/가')} 들어오는 ${x.name}의 목을 감아 길로틴을 노림`);
    return resolveSubmission(ctx, y, true, '길로틴 초크');
  }

  if (rng.chance(p)) {
    x.line.takedownsLanded++;
    x.roundTakedowns++;
    x.roundPts += 4;
    ctx.position = 'GROUND';
    ctx.top = x;
    ctx.passed = false;
    const name = chain
      ? rng.pick(['체인 레슬링으로 이어간 싱글렉', '백 테이크 후 트립', '다리 잡고 끝까지 쫓아가는 태클'])
      : fromClinch
        ? rng.pick(['바디락 테이크다운', '트립', '허리 던지기'])
        : x.traits.has('LEVEL_CHANGE_OVERHAND') && x.lastAction === 'POWER_STRIKE'
          ? '오버핸드 뒤 레벨 체인지 태클'
          : rng.pick(['더블렉 태클', '싱글렉 태클', '하이크로치']);
    log(ctx, x, 'TAKEDOWN_ATTEMPT', `${x.name}의 ${name} 성공, ${josa(y.name, '을/를')} 눕힘`, { landed: true });
    if (x.roundTakedowns === 1) moment(ctx, 'TAKEDOWN', x, `${josa(x.name, '이/가')} ${josa(name, '으로/로')} ${josa(y.name, '을/를')} 바닥에 눕힘`);
    return;
  }

  y.roundPts += 1;
  log(ctx, y, 'TAKEDOWN_DEFENDED', `${josa(y.name, '이/가')} ${x.name}의 태클을 방어`);
  // 체인 레슬링: 실패한 태클을 이어감
  if (!chain && rng.chance(clamp((x.st.chainWrestling - 30) / 140, 0, 0.5))) return resolveTakedown(ctx, x, fromClinch, true);
  if (!fromClinch && rng.chance(0.35)) {
    ctx.position = 'CLINCH';
    ctx.clinchHolder = x;
    ctx.clinchTurns = 0;
  }
}

const SUBS_TOP = ['리어네이키드 초크', '암트라이앵글 초크', '기무라', '다스 초크', '암바'] as const;
const SUBS_BOTTOM = ['트라이앵글 초크', '암바', '길로틴 초크', '오모플라타'] as const;
const LEG_LOCKS = ['힐훅', '니바', '토홀드', '카프 슬라이서'] as const;

function resolveSubmission(ctx: Ctx, x: Combatant, fromBottom: boolean, forced?: string) {
  const { rng } = ctx;
  const y = opp(ctx, x);
  x.line.submissionAttempts++;
  const legLock = !forced && x.traits.has('LEG_LOCK_HUNTER') && rng.chance(fromBottom ? 0.6 : 0.35);
  const name = forced ?? (legLock ? rng.pick(LEG_LOCKS) : rng.pick(fromBottom ? SUBS_BOTTOM : SUBS_TOP));
  const offense = x.st.submissionOffense * mod(ctx, x);
  // 레그락은 유연성 비중이 큼
  const defense = (y.st.submissionDefense * (legLock ? 0.55 : 0.7) + y.st.flexibility * (legLock ? 0.3 : 0.15) + y.st.composure * 0.15) * mod(ctx, y, 'def');
  let p = 0.02 + (offense - defense * 1.1) / 190 + (100 - y.state.stamina) / 1000 + y.state.damage.HEAD / 900;
  if (fromBottom) p *= 0.85;
  if (ctx.passed && !fromBottom) p *= 1.25;
  p = clamp(p, 0.004, 0.45);
  drain(ctx, x, 2.4);
  drain(ctx, y, 2.0);
  x.roundPts += 2;

  if (rng.chance(p)) {
    // 투지(heart)·침착함으로 마지막 순간 버팀
    const survive = clamp((y.st.heart - 50) / 260 + (y.st.composure - 50) / 400, 0, 0.3);
    if (!rng.chance(survive)) {
      setFinish(ctx, x, 'SUBMISSION', name);
      log(ctx, x, 'SUBMISSION_ATTEMPT', `${x.name}의 ${name}! ${y.name} 탭!`, { landed: true, key: true });
      return;
    }
    ctx.subDangers++;
    x.roundPts += 4;
    moment(ctx, 'SUBMISSION_DANGER', x, `${x.name}의 ${name}이 완전히 들어갔지만 ${josa(y.name, '이/가')} 투지로 버텨냄`);
    log(ctx, y, 'SUBMISSION_ESCAPE', `${josa(y.name, '이/가')} 탭 직전에서 ${x.name}의 ${josa(name, '을/를')} 풀어냄`, { key: true });
  } else if (p >= 0.08) {
    ctx.subDangers++;
    x.roundPts += 3;
    moment(ctx, 'SUBMISSION_DANGER', x, `${x.name}의 ${name}에 ${josa(y.name, '이/가')} 위기, 간신히 탈출`);
    log(ctx, y, 'SUBMISSION_ESCAPE', `${x.name}의 깊게 들어간 ${name}, ${josa(y.name, '이/가')} 버텨냄`, { key: true });
  } else {
    log(ctx, y, 'SUBMISSION_ESCAPE', `${x.name}의 ${name} 시도, ${josa(y.name, '이/가')} 어렵지 않게 빠져나옴`);
  }

  // 실패한 서브미션은 포지션을 내줄 수 있음 (스크램블)
  if (!ctx.finish && !fromBottom && rng.chance(clamp(0.15 + (y.st.scrambling - x.st.topControl) / 200, 0.05, 0.4))) {
    ctx.top = y;
    ctx.passed = false;
    log(ctx, y, 'SWEEP', `${josa(y.name, '이/가')} 빈틈을 타 상위 포지션을 차지`);
  } else if (!ctx.finish && legLock && rng.chance(0.4)) {
    ctx.position = 'STANDING';
    ctx.top = null;
    log(ctx, y, 'STAND_UP', `레그락이 풀리며 두 선수 모두 일어섬`);
  }
}

function groundTurn(ctx: Ctx) {
  const { rng } = ctx;
  const top = ctx.top!;
  const bottom = opp(ctx, top);

  // 위 포지션 선수의 컨트롤 시간
  top.line.controlTimeSec += SIM_CONFIG.turnSeconds;
  top.roundPts += ctx.passed ? 0.65 : 0.4;
  drain(ctx, bottom, 1.3);
  drain(ctx, top, 0.8);

  const control = (top.st.topControl * 0.6 + top.st.guardPassing * 0.2 + top.st.strength * 0.2) * mod(ctx, top);
  const guard = (bottom.st.guardPlay * 0.5 + v(bottom, 'scrambling') * 0.3 + bottom.st.cageEscape * 0.2) * mod(ctx, bottom, 'def');
  const pTopActs = clamp(0.58 + (control - guard) / 250, 0.35, 0.85);

  if (rng.chance(pTopActs)) {
    const gnp = 40 * (top.st.groundAndPound / 70) * (ctx.passed ? 1.2 : 0.9) * (0.8 + top.st.aggression / 250);
    const sub = 18 * Math.pow(top.st.submissionOffense / 80, 3) * (bottom.st.submissionDefense < top.st.submissionOffense ? 1.3 : 0.7);
    // 판정 우세 시 규율 있는 선수는 안전하게 눌러둠
    const leading = top.roundsWon > bottom.roundsWon || top.roundPts > bottom.roundPts + 8;
    const hold = 26 * (top.st.topControl / 70) * (leading ? 0.7 + top.st.discipline / 120 : 1);
    const pass = ctx.passed ? 0 : 22 * (top.st.guardPassing / 70);
    // 하위 포지션이 위험한 주짓떼로이고 서서 유리하면 일어나서 타격전으로 되돌림
    const danger = bottom.st.submissionOffense + bottom.st.guardPlay - (top.st.submissionDefense + top.st.guardPassing);
    const up = danger > 20 && standRating(top) > standRating(bottom) ? 30 * smartness(top) * (danger / 40) : 0;
    const choice = rng.weighted([
      ['GNP', gnp],
      ['SUB', sub],
      ['HOLD', hold],
      ['PASS', pass],
      ['UP', up],
    ] as const);
    if (choice === 'UP') {
      ctx.position = 'STANDING';
      ctx.top = null;
      ctx.passed = false;
      return log(ctx, top, 'STAND_UP', `${josa(top.name, '이/가')} 가드 안에 머물지 않고 일어나 ${josa(bottom.name, '을/를')} 세움`);
    }
    if (choice === 'GNP') return resolveStrike(ctx, top, 'GNP');
    if (choice === 'SUB') return resolveSubmission(ctx, top, false);
    if (choice === 'PASS') {
      const p = clamp(0.3 + (top.st.guardPassing - bottom.st.guardPlay) / 120, 0.08, 0.75);
      drain(ctx, top, 1.2);
      if (rng.chance(p)) {
        ctx.passed = true;
        top.roundPts += 1.5;
        return log(ctx, top, 'IDLE', `${josa(top.name, '이/가')} 가드를 패스하고 사이드 포지션을 잡음`, { landed: true });
      }
      return log(ctx, top, 'IDLE', `${top.name}의 가드 패스 시도, ${josa(bottom.name, '이/가')} 하프가드로 막음`);
    }
    return log(ctx, top, 'IDLE', `${josa(top.name, '이/가')} 상위 포지션에서 ${josa(bottom.name, '을/를')} 압박하며 컨트롤`);
  }

  // 하위 포지션 선수의 반격
  const wantsUp = standRating(bottom) > standRating(top) ? 1.4 : 1;
  const choice = rng.weighted([
    ['STAND', 34 * ((v(bottom, 'scrambling') + bottom.st.cageEscape) / 140) * wantsUp],
    ['SWEEP', 20 * (bottom.st.guardPlay / 70) * (ctx.passed ? 0.5 : 1)],
    ['SUB', 17 * Math.pow(bottom.st.submissionOffense / 80, 3) * (bottom.traits.has('LEG_LOCK_HUNTER') ? 1.8 : 1) * (ctx.passed ? 0.4 : 1)],
  ] as const);

  if (choice === 'SUB') return resolveSubmission(ctx, bottom, true);
  if (choice === 'SWEEP') {
    const p = clamp(0.22 + (bottom.st.guardPlay * mod(ctx, bottom) - top.st.topControl * mod(ctx, top, 'def')) / 140, 0.05, 0.65);
    drain(ctx, bottom, 1.8);
    if (rng.chance(p)) {
      ctx.top = bottom;
      ctx.passed = false;
      bottom.roundPts += 2.5;
      return log(ctx, bottom, 'SWEEP', `${bottom.name}의 스윕! 포지션 역전`, { landed: true });
    }
    return log(ctx, bottom, 'SWEEP', `${bottom.name}의 스윕 시도가 막힘`);
  }
  const escape = (v(bottom, 'scrambling') * 0.45 + bottom.st.cageEscape * 0.35 + v(bottom, 'explosiveness') * 0.2) * mod(ctx, bottom);
  const hold = (top.st.topControl * 0.7 + top.st.strength * 0.3) * mod(ctx, top, 'def');
  const p = clamp(0.34 + (escape - hold) / 90 + (bottom.state.stamina - top.state.stamina) / 300 - (ctx.passed ? 0.06 : 0), 0.08, 0.75);
  drain(ctx, bottom, 2.0);
  if (rng.chance(p)) {
    ctx.position = 'STANDING';
    ctx.top = null;
    ctx.passed = false;
    bottom.roundPts += 1;
    return log(ctx, bottom, 'STAND_UP', `${josa(bottom.name, '이/가')} 벽을 타고 일어남`, { landed: true });
  }
  log(ctx, bottom, 'STAND_UP', `${josa(bottom.name, '이/가')} 일어나려 하지만 ${josa(top.name, '이/가')} 다시 눌러놓음`);
}

// ─────────────────────────────────────────────────────────────
// 스탠딩 & 클린치
// ─────────────────────────────────────────────────────────────

/** 선제권: 핸드 스피드, 풋워크, 거리 조절, 페인트 + 공격성 */
function initiative(ctx: Ctx, c: Combatant): number {
  return (c.st.handSpeed * 0.25 + v(c, 'footwork') * 0.25 + c.st.distanceControl * 0.2 + c.st.feinting * 0.1 + c.st.fightIQ * 0.2) * mod(ctx, c) * 0.85 + c.state.stamina * 0.15 + aggressionBias(c);
}

function standingTurn(ctx: Ctx, x: Combatant) {
  const { rng } = ctx;
  const y = opp(ctx, x);
  const s = x.st;
  const isBoxer = x.f.origin === 'CROSSOVER_BOXING';
  const smart = smartness(x);

  // 전술 판단: 서서 불리하면 레슬링으로, 그라운드가 위험하면 스탠딩 유지
  const standEdge = (standRating(x) - standRating(y)) / 100; // +면 서서 유리
  const tdEdge = (wrestleOff(x) - wrestleDef(y)) / 100; // +면 태클이 잘 통함
  let tdWeight = 20 * Math.pow(s.takedownOffense / 70, 2) * (1 + Math.max(0, -standEdge) * 3 * smart) * (1 + tdEdge * 2 * smart);
  if (standEdge > 0.08) tdWeight *= 1 - 0.5 * smart; // 서서 이기고 있으면 굳이 눕히지 않음
  if (y.st.submissionOffense - s.submissionDefense > 25) tdWeight *= 1 - 0.5 * smart; // 주짓떼로 위에 올라가는 건 위험
  if (x.traits.has('LEVEL_CHANGE_OVERHAND') && x.lastAction === 'POWER_STRIKE') tdWeight *= 2.5;
  if (isBoxer && s.takedownOffense < 30) tdWeight = 0.3;

  const hurt = y.state.damage.HEAD > tkoThreshold(y) * 0.5;
  const killer = s.killerInstinct / 100;
  const brawling = x.traits.has('BRAWL_WHEN_TIRED') && tired(x);
  const strikeW = 46 * (s.boxing / 70) * (1 + Math.max(0, standEdge) * smart);
  let powerW = 13 * (s.punchPower / 70) * (hurt ? 1 + killer * 2 : 1) * (brawling ? 1.6 : 1);
  if (x.traits.has('LEVEL_CHANGE_OVERHAND')) powerW *= 1.2;
  const kickW = isBoxer && s.kicking < 30 ? 0 : 12 * (s.kicking / 70) * (x.traits.has('CALF_KICK_SPECIALIST') ? 1.6 : 1);
  const clinchW = 8 * ((s.clinchControl + s.clinchStriking) / 140) * (x.traits.has('CLINCH_MAULER') ? 2 : 1) * (x.traits.has('PHONE_BOOTH_BRAWLER') ? 1.3 : 1);
  const feintW = 5 * (s.feinting / 60);
  // 가드 풀: 서서 불리한 주짓떼로가 스스로 하위 포지션으로 끌어들임
  const pullW =
    s.guardPlay >= 75 && s.guardPlay + s.submissionOffense > (y.st.submissionDefense + y.st.guardPassing) * 1.15
      ? 6 * Math.pow(s.guardPlay / 80, 3) * (standEdge < 0 ? 1 + -standEdge * 5 : 0.3) * (0.5 + smart)
      : 0;

  // 규율이 낮으면 게임 플랜에서 벗어남 (가중치가 흔들림)
  const jitter = () => 1 + rng.gaussian(0, (1 - s.discipline / 100) * 0.45);
  const choice = rng.weighted([
    ['STRIKE', strikeW * jitter()],
    ['POWER', powerW * jitter()],
    ['KICK', kickW * jitter()],
    ['TD', brawling ? tdWeight * 0.3 : tdWeight * Math.max(0.2, jitter())],
    ['CLINCH', clinchW * jitter()],
    ['FEINT', feintW],
    ['PULL', pullW],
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
    case 'PULL': {
      drain(ctx, x, 0.6);
      ctx.position = 'GROUND';
      ctx.top = y;
      ctx.passed = false;
      y.roundPts += 0.5;
      return log(ctx, x, 'IDLE', `${josa(x.name, '이/가')} 가드를 당기며 ${josa(y.name, '을/를')} 그라운드로 끌어들임`);
    }
    case 'CLINCH': {
      const p = clamp(0.55 + (s.clinchControl - y.st.distanceControl) / 150, 0.2, 0.9);
      drain(ctx, x, 1);
      if (!rng.chance(p)) return log(ctx, x, 'CLINCH_ENTRY', `${josa(x.name, '이/가')} 붙으려 하지만 ${josa(y.name, '이/가')} 거리를 벌림`);
      ctx.position = 'CLINCH';
      ctx.clinchHolder = x;
      ctx.clinchTurns = 0;
      return log(ctx, x, 'CLINCH_ENTRY', `${josa(x.name, '이/가')} ${josa(y.name, '을/를')} 케이지로 밀어붙이며 클린치`);
    }
    default: {
      // 페인트: 성공하면 다음 공격 정확도 상승 + 상대 헛스윙 유도
      drain(ctx, x, 0.4);
      const p = clamp(0.35 + (s.feinting - (y.st.composure * 0.5 + y.st.fightIQ * 0.5)) / 120, 0.1, 0.75);
      if (rng.chance(p)) {
        x.feintEdge = 0.06 + s.feinting / 1000;
        drain(ctx, y, 0.8);
        return log(ctx, x, 'FEINT', `${x.name}의 페인트에 ${josa(y.name, '이/가')} 헛스윙`);
      }
      return log(ctx, x, 'FEINT', `${x.name}의 페인트로 거리 싸움`);
    }
  }
}

function clinchTurn(ctx: Ctx, x: Combatant) {
  const { rng } = ctx;
  const y = opp(ctx, x);
  ctx.clinchTurns++;
  const holder = ctx.clinchHolder ?? x;
  const limit = holder.traits.has('CLINCH_MAULER') ? 4 : 3;
  if (ctx.clinchTurns >= limit) {
    ctx.position = 'STANDING';
    ctx.clinchHolder = null;
    return log(ctx, null, 'CLINCH_BREAK', '레퍼리가 클린치를 떼어놓음');
  }
  const s = x.st;
  const isHolder = x === holder;
  const choice = rng.weighted([
    ['STRIKE', 30 * (s.clinchStriking / 70) * (x.traits.has('CLINCH_MAULER') ? 1.5 : 1) * (x.traits.has('PHONE_BOOTH_BRAWLER') ? 1.2 : 1)],
    ['TRIP', x.f.origin === 'CROSSOVER_BOXING' && s.takedownOffense < 30 ? 0.5 : 22 * Math.pow((s.takedownOffense * 0.5 + s.clinchControl * 0.5) / 70, 2)],
    ['BREAK', (isHolder ? 8 : 18) * (s.cageEscape / 60) * (standRating(x) > standRating(y) ? 1.5 : 0.8)],
  ] as const);
  if (choice === 'STRIKE') return resolveStrike(ctx, x, 'CLINCH');
  if (choice === 'TRIP') return resolveTakedown(ctx, x, true);
  const p = isHolder ? 0.9 : clamp(0.4 + (s.cageEscape - y.st.clinchControl) / 120, 0.1, 0.85);
  drain(ctx, x, 0.8);
  if (rng.chance(p)) {
    ctx.position = 'STANDING';
    ctx.clinchHolder = null;
    return log(ctx, x, 'CLINCH_BREAK', `${josa(x.name, '이/가')} ${josa(y.name, '을/를')} 밀어내고 거리를 벌림`, { landed: true });
  }
  log(ctx, x, 'CLINCH_BREAK', `${josa(x.name, '이/가')} 빠져나오려 하지만 ${josa(y.name, '이/가')} 케이지에 계속 붙여둠`);
}

/** 반칙: dirtiness가 높을수록 가끔 발생, 두 번째부터 감점 */
function maybeFoul(ctx: Ctx, x: Combatant) {
  const p = Math.max(0, x.h.dirtiness - 8) * 0.0012;
  if (!p || !ctx.rng.chance(p)) return;
  const y = opp(ctx, x);
  x.fouls++;
  const name = ctx.rng.pick(['로블로', '아이포크', '케이지 잡기', '뒤통수 가격'] as const);
  if (x.fouls >= 2) {
    x.roundDeduction++;
    log(ctx, x, 'IDLE', `${x.name}의 ${name}! 레퍼리가 1점 감점`, { key: true });
    moment(ctx, 'BIG_STRIKE', x, `${x.name}의 반복된 반칙(${name})으로 1점 감점`);
  } else {
    log(ctx, x, 'IDLE', `${x.name}의 ${name}, 레퍼리 경고. ${josa(y.name, '이/가')} 잠시 회복`);
  }
  y.state.stamina = Math.min(y.staminaCap, y.state.stamina + 3);
}

function runTurn(ctx: Ctx) {
  const { rng, a, b } = ctx;
  drain(ctx, a, 0.6);
  drain(ctx, b, 0.6);

  if (ctx.position === 'GROUND') return groundTurn(ctx);

  // 탐색전: 두 선수 모두 공격성이 낮을수록 자주
  const idle = SIM_CONFIG.idleChance * (1.5 - (a.st.aggression + b.st.aggression) / 200);
  if (ctx.position === 'STANDING' && rng.chance(idle)) {
    return log(ctx, null, 'IDLE', '양 선수 탐색전, 큰 교환 없음');
  }

  const iA = initiative(ctx, a);
  const iB = initiative(ctx, b);
  const pA = clamp(0.5 + (iA / (iA + iB) - 0.5) * 1.25, 0.25, 0.75);
  const x = rng.chance(pA) ? a : b;
  maybeFoul(ctx, x);

  if (ctx.position === 'CLINCH') return clinchTurn(ctx, x);
  standingTurn(ctx, x);

  // 타격 교환: 맞은 쪽이 바로 맞불 (전화부스 난타전은 더 자주)
  const last = ctx.logs[ctx.logs.length - 1];
  const y = opp(ctx, x);
  if (!ctx.finish && ctx.position === 'STANDING' && last?.landed && (last.action === 'STRIKE' || last.action === 'POWER_STRIKE' || last.action === 'KICK')) {
    let pTrade = clamp(0.18 + (y.st.boxing - 60) / 250 + (y.st.aggression - 50) / 300, 0.05, 0.5);
    if (y.traits.has('PHONE_BOOTH_BRAWLER')) pTrade += 0.15;
    if (y.traits.has('BRAWL_WHEN_TIRED') && tired(y)) pTrade += 0.1;
    if (rng.chance(pTrade)) resolveStrike(ctx, y, y.traits.has('PHONE_BOOTH_BRAWLER') && rng.chance(0.4) ? 'POWER_STRIKE' : 'STRIKE');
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
    scores.push({ round, judge, scoreA: sa - a.roundDeduction, scoreB: sb - b.roundDeduction });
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
  // 공격성·쇼맨십: 관중을 들썩이게 하는 선수
  q += ((a.st.aggression + b.st.aggression) / 2 - 50) * 0.16;
  q += ((a.st.showmanship + b.st.showmanship) / 2 - 50) * 0.1;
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
  bout: Pick<Bout, 'id' | 'rounds' | 'isTitleFight' | 'shortNoticeFighterId'> & { slot?: Bout['slot'] },
  fighterA: Fighter,
  fighterB: Fighter,
  options: SimulateOptions,
): FightResult {
  const rng = createRng(options.seed);
  const ctx: Ctx = {
    rng,
    a: newCombatant(rng, fighterA, fighterB, bout),
    b: newCombatant(rng, fighterB, fighterA, bout),
    rounds: bout.rounds,
    position: 'STANDING',
    top: null,
    passed: false,
    clinchHolder: null,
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
    ctx.passed = false;
    ctx.clinchHolder = null;
    a.roundPts = b.roundPts = 0;
    a.roundDeduction = b.roundDeduction = 0;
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
      const cap = Math.min(c.staminaCap, 100 - ctx.round * 4 - c.state.damage.BODY / 5);
      c.state.stamina = clamp(c.state.stamina + 10 + c.cardio * 0.1 + c.st.naturalFitness * 0.04, 0, cap);
      c.state.damage.HEAD *= 0.88;
      c.state.damage.LEG *= 0.92;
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
  options: { samples?: number; seed?: number; history?: FightHistoryEntry[]; week?: number } = {},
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
    if (r.method === 'SUBMISSION' && r.loserId && getStat([a, b].find((f) => f.id === r.loserId)!.stats, 'submissionDefense') <= 8) lossesByWeakness++;
  }

  const winProbabilityA = winsA / samples;
  const finishChance = Math.round((finishes / samples) * 100);
  const boringRisk = Math.round((boring / samples) * 100);
  const warnings: string[] = [];

  const st = (f: Fighter, k: StatKey) => getStat(f.stats, k);
  for (const [x, y] of [
    [a, b],
    [b, a],
  ] as const) {
    if (st(x, 'takedownDefense') <= 8 && st(y, 'takedownOffense') >= 14) {
      warnings.push(`${x.nameKo}: 테이크다운 방어(${st(x, 'takedownDefense')})가 약해 ${y.nameKo}의 레슬링(${st(y, 'takedownOffense')})에 그대로 눕혀질 수 있습니다.`);
    }
    if (st(x, 'submissionDefense') <= 8 && st(y, 'submissionOffense') >= 15) {
      warnings.push(`${x.nameKo}: 서브미션 방어(${st(x, 'submissionDefense')})가 약해 ${y.nameKo}에게 탭할 위험이 큽니다.`);
    }
    if ((st(x, 'headMovement') + st(x, 'blocking')) / 2 <= 8 && st(y, 'punchPower') >= 16) {
      warnings.push(`${x.nameKo}: 타격 방어가 허술해 ${y.nameKo}의 펀치 파워(${st(y, 'punchPower')})에 KO당할 수 있습니다.`);
    }
    if (st(x, 'legDurability') <= 9 && y.traits.includes('CALF_KICK_SPECIALIST')) {
      warnings.push(`${x.nameKo}: 다리 맷집이 약해 ${y.nameKo}의 카프킥에 하체가 무너질 수 있습니다.`);
    }
    if (x.record.wins + x.record.losses === 0 && x.popularity >= 80) {
      warnings.push(`${x.nameKo}의 MMA 데뷔전입니다. 패배하면 투자금과 인기가 크게 흔들립니다.`);
    }
  }
  if (lossesByWeakness > samples * 0.3) warnings.push('서브미션 패배 가능성이 매우 높습니다.');
  // 반복 매치업: 최근 50주 안의 재대결이면 팬 피로도 경고
  const rm = options.week !== undefined ? rematchInfo(options.history, a.id, b.id, options.week) : null;
  if (rm) warnings.unshift(rm.warning);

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
