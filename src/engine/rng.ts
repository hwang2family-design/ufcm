/**
 * 시드 기반 난수 생성기 (mulberry32).
 * 같은 시드면 같은 경기 결과가 나오므로 리플레이, 세이브 재현, 테스트에 사용합니다.
 */
export interface Rng {
  /** 0 이상 1 미만 */
  next(): number;
  float(min: number, max: number): number;
  /** min 이상 max 이하 정수 */
  int(min: number, max: number): number;
  chance(p: number): boolean;
  pick<T>(items: readonly T[]): T;
  /** [값, 가중치] 목록에서 가중치 비례로 선택 */
  weighted<T>(items: ReadonlyArray<readonly [T, number]>): T;
  gaussian(mean?: number, sd?: number): number;
}

export function createRng(seed: number): Rng {
  let s = seed >>> 0;
  const next = () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };

  return {
    next,
    float: (min, max) => min + next() * (max - min),
    int: (min, max) => min + Math.floor(next() * (max - min + 1)),
    chance: (p) => next() < p,
    pick: (items) => items[Math.floor(next() * items.length)],
    weighted: (items) => {
      const total = items.reduce((sum, [, w]) => sum + Math.max(0, w), 0);
      if (total <= 0) return items[0][0];
      let roll = next() * total;
      for (const [value, w] of items) {
        roll -= Math.max(0, w);
        if (roll < 0) return value;
      }
      return items[items.length - 1][0];
    },
    gaussian: (mean = 0, sd = 1) => {
      const u = 1 - next();
      const v = next();
      return mean + sd * Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
    },
  };
}

/** 마스터 시드와 식별자(경기 ID 등)로 하위 시드를 만듭니다 */
export function deriveSeed(seed: number, salt: string | number): number {
  let h = (seed ^ 0x9e3779b9) >>> 0;
  const text = String(salt);
  for (let i = 0; i < text.length; i++) {
    h = Math.imul(h ^ text.charCodeAt(i), 0x85ebca6b);
    h ^= h >>> 13;
  }
  h = Math.imul(h ^ (h >>> 16), 0xc2b2ae35);
  return (h ^ (h >>> 16)) >>> 0;
}

export const clamp = (v: number, min: number, max: number) => Math.min(max, Math.max(min, v));
