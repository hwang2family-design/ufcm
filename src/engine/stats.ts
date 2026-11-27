/**
 * FM 스타일 1~20 능력치 헬퍼 (순수 TS, 유니티 이식 대상)
 * 44개 가시 스탯은 4개 영역에 11개씩, 히든 스탯 6개, 선호 플레이(Traits) 8종.
 */
import type { FighterStats, FighterTrait, HiddenStatKey, HiddenStats, StatArea, StatKey } from '../types/game';

export const STAT_GROUPS: Record<StatArea, StatKey[]> = {
  striking: ['boxing', 'combinations', 'kicking', 'bodyWork', 'clinchStriking', 'groundAndPound', 'punchPower', 'kickPower', 'headMovement', 'blocking', 'counterStriking'],
  grappling: ['takedownOffense', 'takedownDefense', 'chainWrestling', 'clinchControl', 'cageEscape', 'topControl', 'guardPassing', 'guardPlay', 'scrambling', 'submissionOffense', 'submissionDefense'],
  mental: ['aggression', 'composure', 'fightIQ', 'distanceControl', 'heart', 'adaptability', 'killerInstinct', 'paceControl', 'discipline', 'feinting', 'showmanship'],
  physical: ['footwork', 'handSpeed', 'explosiveness', 'strength', 'cardio', 'chin', 'bodyDurability', 'legDurability', 'flexibility', 'weightCut', 'naturalFitness'],
};

export const STAT_AREAS: StatArea[] = ['striking', 'grappling', 'mental', 'physical'];
export const ALL_STAT_KEYS: StatKey[] = STAT_AREAS.flatMap((a) => STAT_GROUPS[a]);
export const HIDDEN_KEYS: HiddenStatKey[] = ['consistency', 'importantMatches', 'injuryProneness', 'dirtiness', 'mmaTranslation', 'ambition'];
export const TRAITS: FighterTrait[] = [
  'CALF_KICK_SPECIALIST',
  'PHONE_BOOTH_BRAWLER',
  'FIRST_ROUND_BLITZ',
  'LEG_LOCK_HUNTER',
  'LEVEL_CHANGE_OVERHAND',
  'BRAWL_WHEN_TIRED',
  'CLINCH_MAULER',
  'COUNTER_SNIPER',
];

const AREA_OF = Object.fromEntries(STAT_AREAS.flatMap((a) => STAT_GROUPS[a].map((k) => [k, a]))) as Record<StatKey, StatArea>;
export const areaOf = (k: StatKey): StatArea => AREA_OF[k];

export const clamp20 = (v: number) => Math.max(1, Math.min(20, Math.round(v)));

export function getStat(stats: FighterStats, k: StatKey): number {
  return (stats[AREA_OF[k]] as unknown as Record<StatKey, number>)[k];
}

/** 불변 갱신: 한 스탯을 바꾼 새 FighterStats */
export function withStat(stats: FighterStats, k: StatKey, value: number): FighterStats {
  const area = AREA_OF[k];
  return { ...stats, [area]: { ...stats[area], [k]: clamp20(value) } };
}

export const areaAverage = (stats: FighterStats, area: StatArea) => STAT_GROUPS[area].reduce((s, k) => s + getStat(stats, k), 0) / STAT_GROUPS[area].length;

export const overallAverage = (stats: FighterStats) => ALL_STAT_KEYS.reduce((s, k) => s + getStat(stats, k), 0) / ALL_STAT_KEYS.length;

/**
 * 종합 능력치 (1~20, 소수 1자리). 경기력에 직결되는 스탯에 가중치.
 * 감량·쇼맨십처럼 경기력과 무관한 스탯은 제외
 */
export function overallRating(stats: FighterStats): number {
  const exclude = new Set<StatKey>(['weightCut', 'showmanship', 'naturalFitness']);
  const keys = ALL_STAT_KEYS.filter((k) => !exclude.has(k));
  const vals = keys.map((k) => getStat(stats, k)).sort((a, b) => b - a);
  // 상위 스탯(무기)이 더 중요: 상위 절반 60%, 하위 절반 40%
  const half = Math.ceil(vals.length / 2);
  const top = vals.slice(0, half).reduce((s, v) => s + v, 0) / half;
  const rest = vals.slice(half).reduce((s, v) => s + v, 0) / (vals.length - half);
  return Math.round((top * 0.6 + rest * 0.4) * 10) / 10;
}

export function isStatsShape(stats: unknown): stats is FighterStats {
  if (!stats || typeof stats !== 'object') return false;
  return STAT_AREAS.every((a) => {
    const area = (stats as Record<string, unknown>)[a];
    return area && typeof area === 'object' && STAT_GROUPS[a].every((k) => typeof (area as Record<string, unknown>)[k] === 'number');
  });
}

export const isHiddenShape = (h: unknown): h is HiddenStats =>
  !!h && typeof h === 'object' && HIDDEN_KEYS.every((k) => typeof (h as Record<string, unknown>)[k] === 'number');

export const STAT_KO: Record<StatKey, string> = {
  boxing: '복싱',
  combinations: '연타',
  kicking: '킥 기술',
  bodyWork: '바디 공략',
  clinchStriking: '클린치 타격',
  groundAndPound: '파운딩',
  punchPower: '펀치 파워',
  kickPower: '킥 파워',
  headMovement: '헤드 무브먼트',
  blocking: '블로킹',
  counterStriking: '카운터',
  takedownOffense: '테이크다운',
  takedownDefense: '테이크다운 방어',
  chainWrestling: '체인 레슬링',
  clinchControl: '클린치 컨트롤',
  cageEscape: '케이지 탈출',
  topControl: '탑 컨트롤',
  guardPassing: '가드 패스',
  guardPlay: '가드 플레이',
  scrambling: '스크램블',
  submissionOffense: '서브미션',
  submissionDefense: '서브미션 방어',
  aggression: '공격성',
  composure: '침착함',
  fightIQ: '경기 운영',
  distanceControl: '거리 조절',
  heart: '투지',
  adaptability: '적응력',
  killerInstinct: '결정력',
  paceControl: '페이스 조절',
  discipline: '규율',
  feinting: '페인트',
  showmanship: '쇼맨십',
  footwork: '풋워크',
  handSpeed: '핸드 스피드',
  explosiveness: '폭발력',
  strength: '근력',
  cardio: '체력',
  chin: '안면 맷집',
  bodyDurability: '몸통 맷집',
  legDurability: '다리 맷집',
  flexibility: '유연성',
  weightCut: '감량',
  naturalFitness: '자기 관리',
};

export const AREA_KO: Record<StatArea, string> = { striking: '타격', grappling: '그래플링', mental: '멘탈', physical: '피지컬' };

export const HIDDEN_KO: Record<HiddenStatKey, string> = {
  consistency: '기복 없음',
  importantMatches: '큰 경기 강심장',
  injuryProneness: '부상 빈도',
  dirtiness: '반칙 성향',
  mmaTranslation: 'MMA 적응력',
  ambition: '야망',
};

export const TRAIT_KO: Record<FighterTrait, { name: string; desc: string }> = {
  CALF_KICK_SPECIALIST: { name: '카프킥 장인', desc: '하체를 집요하게 공략하고 카프킥 데미지가 큼' },
  PHONE_BOOTH_BRAWLER: { name: '전화부스 난타전', desc: '가까운 거리 맞불을 즐기며 맞받아치는 빈도가 높음' },
  FIRST_ROUND_BLITZ: { name: '1라운드 폭격', desc: '1라운드 폭발력 상승, 후반 라운드 약간 저하' },
  LEG_LOCK_HUNTER: { name: '레그락 사냥꾼', desc: '스크램블과 하위 포지션에서 레그락을 자주 노림' },
  LEVEL_CHANGE_OVERHAND: { name: '오버핸드-태클 연계', desc: '오버핸드 직후 레벨 체인지 태클 성공률 상승' },
  BRAWL_WHEN_TIRED: { name: '지치면 난타전', desc: '체력이 떨어지면 게임 플랜을 버리고 맞불, 방어 저하' },
  CLINCH_MAULER: { name: '클린치 분쇄기', desc: '케이지에 붙여 니킥·더티 복싱으로 갈아냄, 클린치 유지력 상승' },
  COUNTER_SNIPER: { name: '카운터 저격수', desc: '상대 공격을 흘린 직후 반격 확률과 정확도 상승' },
};
