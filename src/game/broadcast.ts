/**
 * 생중계 HUD 계산: 라이브 배당률, 관중 열기(Arena Momentum), 부위별 데미지 상태
 * 엔진 스냅샷(TurnLog.snap)만으로 계산하는 순수 함수라 화면·검사 스크립트가 같이 씁니다.
 */
import type { BodyTarget, Bout, TurnLog } from '../types/game';

const clamp = (x: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, x));

/** 승리 확률 → 미국식 배당률 (-220 / +190) */
export function americanOdds(p: number): string {
  const q = clamp(p, 0.01, 0.99);
  if (q >= 0.5) return `-${Math.round((100 * q) / (1 - q))}`;
  return `+${Math.round((100 * (1 - q)) / q)}`;
}

export const BONUS_CONFIG = {
  /** 관중 열기가 이 값 아래로 떨어지면 즉석 피니시 보너스 버튼이 나타남 */
  momentumThreshold: 42,
  amount: 50_000,
};

const HEAT_SCALE = 0.55;

/** 대회 시작 시 관중 열기: 사전 흥행도 + 프릴림 경기 내용 */
export function openingMomentum(hype: number, prelims: Bout[]): number {
  let m = clamp(30 + hype * 0.4, 35, 75);
  for (const p of prelims) if (p.result) m += (p.result.qualityScore - 55) * 0.12;
  return clamp(m, 10, 95);
}

/** 국면 스냅샷의 heat를 차례로 반영 (50 쪽으로 천천히 되돌아감) */
export function applyHeat(m: number, logs: TurnLog[]): number {
  for (const l of logs) if (l.snap) m = clamp(m + l.snap.heat * HEAT_SCALE - 0.3 - (m - 50) * 0.015, 0, 100);
  return m;
}

/** 재생 위치(boutIdx 경기의 logIdx번째 기록까지)의 관중 열기와, 이번 경기 중 최저치 */
export function arenaMomentum(hype: number, prelims: Bout[], mainBouts: Bout[], boutIdx: number, logIdx: number): { now: number; lowInBout: number } {
  let m = openingMomentum(hype, prelims);
  for (let i = 0; i < boutIdx && i < mainBouts.length; i++) {
    const r = mainBouts[i].result;
    if (!r) continue;
    m = applyHeat(m, r.turnLogs ?? []);
    m = clamp(m + (r.qualityScore - 55) * 0.1, 0, 100);
  }
  let low = m;
  for (const l of (mainBouts[boutIdx]?.result?.turnLogs ?? []).slice(0, logIdx)) {
    m = applyHeat(m, [l]);
    low = Math.min(low, m);
  }
  return { now: Math.round(m), lowInBout: Math.round(low) };
}

export type DamageLevel = 'OK' | 'CAUTION' | 'DANGER';
const LIMITS: Record<BodyTarget, [number, number]> = { HEAD: [35, 70], BODY: [40, 80], LEG: [45, 90] };
export function damageLevel(target: BodyTarget, value: number): DamageLevel {
  const [c, d] = LIMITS[target];
  return value >= d ? 'DANGER' : value >= c ? 'CAUTION' : 'OK';
}
export const DAMAGE_KO: Record<DamageLevel, string> = { OK: '정상', CAUTION: '주의', DANGER: '위험' };

export const PHASE_KO = {
  RANGE_FEINT: '탐색전',
  STRIKING_EXCHANGE: '타격 교환',
  CAGE_CLINCH: '케이지 클린치',
  TAKEDOWN_SCRAMBLE: '테이크다운 공방',
  GROUND_BATTLE: '그라운드',
} as const;

/** 재생 중 현재 라운드 시계 (남은 초) */
export function liveClock(cur: TurnLog | undefined): number {
  if (!cur) return 300;
  return cur.snap ? cur.snap.clock : Math.max(0, 300 - cur.elapsedSec);
}
