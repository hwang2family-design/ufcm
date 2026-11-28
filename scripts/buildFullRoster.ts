/**
 * 실제 UFC 3체급 풀 로스터(180명) 생성기
 *   - 라이트급 70명 (현역 65 + FA 5) → src/data/lightweightRoster.json
 *   - 페더급 55명 (현역 50 + FA 5) → src/data/featherweightRoster.json
 *   - 웰터급 55명 (현역 50 + FA 5) → src/data/welterweightRoster.json
 *   - 체급 간 원한 관계 → src/data/crossRivalries.json (통합 로스터를 불러올 때 적용)
 *
 *   npx tsx scripts/buildFullRoster.ts
 *
 * 기준 시점: 2026년 11월. 라이트급 챔피언·랭커 능력치는 scripts/rosterSpec.ts에 있고 마지막에 덮어씁니다.
 * 나머지 능력치는 선수 스타일(프로필) + 레벨(tier) + 나이 보정 + 개별 보정으로 만듭니다 (scripts/rosterKit.ts).
 * 전적은 공개 자료 기준 근사치이며, 피니시 방식 분포도 근사치입니다.
 */
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { RosterFile, WeightClass } from '../src/types/game';
import { overallRating, STAT_AREAS, areaAverage } from '../src/engine/stats';
import { validateRoster, ROSTER_SCHEMA_VERSION } from '../src/data/roster';
import { ROSTER_SPEC_CHECKS } from './rosterSpec';
import { applyRivalries, buildFighters, type Def } from './rosterKit';
import { LW_DEFS, LW_RIVALRIES } from './rosterLW';
import { FW_DEFS, FW_RIVALRIES } from './rosterFW';
import { CROSS_RIVALRIES, WW_DEFS, WW_RIVALRIES } from './rosterWW';

const DATA = join(__dirname, '..', 'src', 'data');

interface ClassSpec {
  wc: WeightClass;
  file: string;
  name: string;
  defs: Def[];
  rivalries: [string, string, number][];
  expect: { total: number; fa: number };
}

const CLASSES: ClassSpec[] = [
  { wc: 'LIGHTWEIGHT', file: 'lightweightRoster.json', name: 'UFC 라이트급 실제 로스터 (2026년 11월)', defs: LW_DEFS, rivalries: LW_RIVALRIES, expect: { total: 78, fa: 8 } },
  { wc: 'FEATHERWEIGHT', file: 'featherweightRoster.json', name: 'UFC 페더급 실제 로스터 (2026년 11월)', defs: FW_DEFS, rivalries: FW_RIVALRIES, expect: { total: 68, fa: 12 } },
  { wc: 'WELTERWEIGHT', file: 'welterweightRoster.json', name: 'UFC 웰터급 실제 로스터 (2026년 11월)', defs: WW_DEFS, rivalries: WW_RIVALRIES, expect: { total: 66, fa: 11 } },
];

const seenIds = new Map<string, WeightClass>();
const seenNames = new Map<string, WeightClass>();
let failed = false;

for (const c of CLASSES) {
  for (const d of c.defs) {
    if (seenIds.has(d.id)) { console.error(`중복 id ${d.id} (${seenIds.get(d.id)} / ${c.wc})`); failed = true; }
    if (seenNames.has(d.name)) { console.error(`중복 선수 ${d.name} (${seenNames.get(d.name)} / ${c.wc})`); failed = true; }
    seenIds.set(d.id, c.wc);
    seenNames.set(d.name, c.wc);
  }
  const specs = c.wc === 'LIGHTWEIGHT' ? ROSTER_SPEC_CHECKS['ufc-lw'].fighters : undefined;
  const fighters = buildFighters(c.defs, c.wc, specs);
  applyRivalries(fighters, c.rivalries);
  const roster: RosterFile = {
    schemaVersion: ROSTER_SCHEMA_VERSION,
    name: c.name,
    author: 'MMA Promoter AI (scripts/buildFullRoster.ts)',
    organization: { name: 'Ultimate Fighting Championship', shortName: 'UFC' },
    weightClass: c.wc,
    fighters,
  };
  const errors = validateRoster(roster);
  const fa = fighters.filter((f) => f.status === 'FREE_AGENT').length;
  if (fighters.length !== c.expect.total || fa !== c.expect.fa) errors.push(`${c.wc}: ${fighters.length}명 (FA ${fa}) - 기대 ${c.expect.total}명 (FA ${c.expect.fa})`);
  if (errors.length) { console.error(errors.join('\n')); failed = true; continue; }
  const out = join(DATA, c.file);
  writeFileSync(out, JSON.stringify(roster, null, 2) + '\n');
  console.log(`\n[${c.wc}] ${fighters.length}명 생성 (FA ${fa}명) → ${out}`);
  for (const f of [...fighters].sort((a, b) => (a.rank ?? 99) - (b.rank ?? 99)).slice(0, 18)) {
    const areas = STAT_AREAS.map((a) => areaAverage(f.stats, a).toFixed(1)).join(' / ');
    console.log(
      `${(f.rank === 0 ? 'C' : f.rank ?? (f.status === 'FREE_AGENT' ? 'FA' : '-')).toString().padStart(2)} ${f.nameKo.padEnd(12)} OVR ${overallRating(f.stats).toFixed(1)} POT ${f.potential}  [${areas}]`,
    );
  }
}

for (const [a, b] of CROSS_RIVALRIES) {
  const wa = seenIds.get(a);
  const wb = seenIds.get(b);
  if (!wa || !wb) { console.error(`체급 간 라이벌 ${a}-${b}: 선수 없음`); failed = true; }
  else if (wa === wb) { console.error(`체급 간 라이벌 ${a}-${b}: 같은 체급입니다`); failed = true; }
}
writeFileSync(join(DATA, 'crossRivalries.json'), JSON.stringify(CROSS_RIVALRIES) + '\n');

if (failed) process.exit(1);
console.log(`\n총 ${seenIds.size}명 · 체급 간 라이벌 ${CROSS_RIVALRIES.length}쌍`);
