/**
 * 매치업 아키타입 & 상성 위험도
 * 모든 대진(편성 보드·매치메이커 추천·경기 요청)에 "이 경기가 어떤 이야기인지"를 붙이고,
 * 보호 육성 대상(크로스오버 스타·유망주)의 치명적 약점을 정면으로 찌르는 위험 대진을 걸러냅니다.
 */
import type { Fighter } from '../types/game';
import { calculateBoutHype } from '../engine/financeEngine';
import { getStat, overallRating } from '../engine/stats';

export type MatchupArchetype = 'TITLE_FIGHT' | 'TITLE_ELIMINATOR' | 'GATEKEEPER_TEST' | 'CROSSROADS_FIGHT' | 'GRUDGE_MATCH' | 'PROSPECT_SHOWCASE';

export const ARCHETYPE_INFO: Record<MatchupArchetype, { label: string; className: string; desc: string }> = {
  TITLE_FIGHT: { label: '타이틀전', className: 'bg-amber-400/20 text-amber-300', desc: '챔피언 방어전 또는 잠정 타이틀전' },
  TITLE_ELIMINATOR: { label: '도전자 결정전', className: 'bg-orange-500/20 text-orange-300', desc: '연승 중인 톱4 컨텐더끼리, 승자가 타이틀샷 명분을 얻음' },
  GATEKEEPER_TEST: { label: '게이트키퍼 검증', className: 'bg-teal-500/20 text-teal-300', desc: '3연승 이상 신예 vs 랭킹 10~15위 베테랑' },
  CROSSROADS_FIGHT: { label: '갈림길 매치', className: 'bg-slate-400/20 text-slate-200', desc: '직전 경기를 진 상위 랭커 둘의 생존 경쟁' },
  GRUDGE_MATCH: { label: '악연 매치', className: 'bg-red-500/20 text-red-300', desc: '라이벌리 60 이상, 개인적인 감정이 걸린 경기' },
  PROSPECT_SHOWCASE: { label: '유망주 쇼케이스', className: 'bg-violet-500/20 text-violet-300', desc: '크로스오버 스타·유망주의 성장용 매치' },
};

export const ARCHETYPE_CONFIG = {
  grudgeRivalry: 60,
  /** 매치메이커 흥행 추천 점수 가산 */
  hypeBonus: { TITLE_FIGHT: 0, GRUDGE_MATCH: 6, TITLE_ELIMINATOR: 5, CROSSROADS_FIGHT: 2, GATEKEEPER_TEST: 2, PROSPECT_SHOWCASE: 1 } as Record<MatchupArchetype, number>,
  /** 명경기 추천 점수 가산 */
  qualityBonus: { TITLE_FIGHT: 2, GRUDGE_MATCH: 2, TITLE_ELIMINATOR: 4, CROSSROADS_FIGHT: 3, GATEKEEPER_TEST: 3, PROSPECT_SHOWCASE: 0 } as Record<MatchupArchetype, number>,
};

const st = (f: Fighter, k: Parameters<typeof getStat>[1]) => getStat(f.stats, k);
const ovr = (f: Fighter) => overallRating(f.stats);
const rival = (a: Fighter, b: Fighter) => Math.max(a.rivalries[b.id] ?? 0, b.rivalries[a.id] ?? 0);

/** 보호 육성 대상: 크로스오버 스타, 또는 잠재력이 남은 27세 이하 랭킹 밖·하위 랭커 */
export const isProtectee = (f: Fighter) =>
  f.origin === 'CROSSOVER_BOXING' || f.origin === 'CROSSOVER_WRESTLING' || (f.age <= 27 && f.potential - ovr(f) >= 1 && (f.rank === null || f.rank >= 10));

export interface StylisticThreat {
  victimId: string;
  attackerId: string;
  kind: 'TAKEDOWN' | 'KNOCKOUT' | 'SUBMISSION';
  text: string;
}

/** victim의 치명적 약점을 attacker의 주특기가 정면으로 찌르는지 */
export function stylisticThreats(victim: Fighter, attacker: Fighter): StylisticThreat[] {
  const out: StylisticThreat[] = [];
  const base = { victimId: victim.id, attackerId: attacker.id };
  if (st(victim, 'takedownDefense') <= 6 && st(attacker, 'takedownOffense') >= 12)
    out.push({ ...base, kind: 'TAKEDOWN', text: `${victim.nameKo} 테이크다운 방어 ${st(victim, 'takedownDefense')} vs ${attacker.nameKo} 테이크다운 ${st(attacker, 'takedownOffense')}` });
  if ((st(victim, 'headMovement') + st(victim, 'blocking')) / 2 <= 6 && st(attacker, 'punchPower') >= 13)
    out.push({ ...base, kind: 'KNOCKOUT', text: `${victim.nameKo} 타격 방어 ${Math.round((st(victim, 'headMovement') + st(victim, 'blocking')) / 2)} vs ${attacker.nameKo} 펀치 파워 ${st(attacker, 'punchPower')}` });
  if (st(victim, 'submissionDefense') <= 6 && st(attacker, 'submissionOffense') >= 13)
    out.push({ ...base, kind: 'SUBMISSION', text: `${victim.nameKo} 서브미션 방어 ${st(victim, 'submissionDefense')} vs ${attacker.nameKo} 서브미션 ${st(attacker, 'submissionOffense')}` });
  return out;
}

/** 보호 대상 쪽의 상성 위험 (양방향) */
export const matchupThreats = (a: Fighter, b: Fighter): StylisticThreat[] => [
  ...(isProtectee(a) ? stylisticThreats(a, b) : []),
  ...(isProtectee(b) ? stylisticThreats(b, a) : []),
];

/** 명경기 포인트 (0~100): 전력 접근도, 피니시 능력, 공격성, 스타일 충돌 */
export function qualityPoints(a: Fighter, b: Fighter): number {
  const p = 1 / (1 + Math.exp(-(ovr(a) - ovr(b)) * 1.15));
  const close = 1 - Math.abs(p - 0.5) * 2;
  const finish = (st(a, 'punchPower') + st(a, 'submissionOffense') + st(b, 'punchPower') + st(b, 'submissionOffense')) / 4;
  const aggr = (st(a, 'aggression') + st(b, 'aggression')) / 2;
  const clash = a.style !== b.style && (a.style === 'STRIKER' || b.style === 'STRIKER') ? 6 : 0;
  return Math.round(Math.max(0, Math.min(100, 20 + close * 38 + (finish - 10) * 2.6 + (aggr - 10) * 1.6 + clash + (ovr(a) + ovr(b) - 24) * 1.2)));
}

export interface MatchupProfile {
  archetype: MatchupArchetype | null;
  label: string;
  /** 한 줄 스토리라인 */
  storyline: string;
  hypePts: number;
  qualityPts: number;
  threats: StylisticThreat[];
}

const topRank = (f: Fighter, lo: number, hi: number) => f.rank !== null && f.rank >= lo && f.rank <= hi;

/** 매치업 성격 분류 (우선순위: 타이틀전 > 악연 > 도전자 결정전 > 갈림길 > 게이트키퍼 > 유망주 쇼케이스) */
export function classifyMatchup(a: Fighter, b: Fighter, opts: { isTitleFight?: boolean } = {}): MatchupProfile {
  const isTitle = Boolean(opts.isTitleFight) || a.rank === 0 || b.rank === 0;
  const hypePts = Math.round(calculateBoutHype(a, b, { isTitleFight: isTitle }).total);
  const qualityPts = qualityPoints(a, b);
  const threats = matchupThreats(a, b);
  const make = (archetype: MatchupArchetype | null, storyline: string): MatchupProfile => ({
    archetype,
    label: archetype ? ARCHETYPE_INFO[archetype].label : '일반 매치',
    storyline,
    hypePts,
    qualityPts,
    threats,
  });
  const r = rival(a, b);
  if (isTitle) {
    if (a.rank === 0 && b.rank === 0 && a.weightClass !== b.weightClass)
      return make('TITLE_FIGHT', `챔피언 대 챔피언 슈퍼파이트: ${a.nameKo} vs ${b.nameKo}, 승자는 두 체급 벨트를 동시에 가짐`);
    const champ = a.rank === 0 ? a : b.rank === 0 ? b : null;
    const ch = champ === a ? b : a;
    return make('TITLE_FIGHT', champ ? `챔피언 ${champ.nameKo}의 방어전, 도전자 ${ch.nameKo}${r >= ARCHETYPE_CONFIG.grudgeRivalry ? ' (악연까지 얽힌 타이틀전)' : ''}` : `${a.nameKo} vs ${b.nameKo} 잠정 타이틀전`);
  }
  if (r >= ARCHETYPE_CONFIG.grudgeRivalry) return make('GRUDGE_MATCH', `라이벌리 ${Math.round(r)}: ${a.nameKo}와 ${b.nameKo}의 악연이 옥타곤에서 결판`);
  if (topRank(a, 1, 4) && topRank(b, 1, 4) && a.record.streak >= 1 && b.record.streak >= 1 && Math.max(a.record.streak, b.record.streak) >= 2)
    return make('TITLE_ELIMINATOR', `톱4 컨텐더 맞대결: 승자가 타이틀샷 명분 확보 (${a.nameKo} ${a.record.streak}연승 · ${b.nameKo} ${b.record.streak}연승)`);
  if (topRank(a, 1, 10) && topRank(b, 1, 10) && a.record.streak <= -1 && b.record.streak <= -1)
    return make('CROSSROADS_FIGHT', `둘 다 직전 경기 패배: 지는 쪽은 랭킹 전선에서 밀려남`);
  const rising = (x: Fighter) => x.record.streak >= 3 && (x.rank === null || x.rank > 10);
  const gate = (x: Fighter) => topRank(x, 10, 15) && (x.age >= 30 || x.record.wins + x.record.losses >= 18);
  for (const [x, y] of [
    [a, b],
    [b, a],
  ] as const) {
    if (rising(x) && gate(y)) return make('GATEKEEPER_TEST', `${x.record.streak}연승 신예 ${x.nameKo}가 베테랑 게이트키퍼 ${y.nameKo}(#${y.rank})를 넘을 수 있을까`);
  }
  for (const [x, y] of [
    [a, b],
    [b, a],
  ] as const) {
    if (isProtectee(x) && (y.rank === null || (x.rank !== null && y.rank! >= x.rank)) && ovr(x) >= ovr(y) - 0.8) {
      const who = x.origin === 'CROSSOVER_BOXING' ? '복싱 크로스오버' : x.origin === 'CROSSOVER_WRESTLING' ? '레슬링 크로스오버' : '유망주';
      return make('PROSPECT_SHOWCASE', `${who} ${x.nameKo}의 성장 무대 (상대 ${y.nameKo})`);
    }
  }
  return make(null, `${a.nameKo} vs ${b.nameKo}`);
}

export const THREAT_KO: Record<StylisticThreat['kind'], string> = { TAKEDOWN: '테이크다운 상성 위험', KNOCKOUT: 'KO 상성 위험', SUBMISSION: '서브미션 상성 위험' };
