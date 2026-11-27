import { loadDefaultRoster } from '../src/data/roster';
import { simulateFight } from '../src/engine/matchSimulator';
import { deriveSeed } from '../src/engine/rng';
import type { Fighter } from '../src/types/game';

const roster = loadDefaultRoster();
const by = Object.fromEntries(roster.fighters.map((f) => [f.id, f])) as Record<string, Fighter>;
const N = Number(process.argv[2] ?? 1000);

function run(aId: string, bId: string, rounds: 3 | 5, n = N) {
  const a = by[aId], b = by[bId];
  let wA = 0, ko = 0, sub = 0, dec = 0, draw = 0, q = 0, fotn = 0, boring = 0, sig = 0, td = 0;
  for (let i = 0; i < n; i++) {
    const r = simulateFight({ id: 'x', rounds, isTitleFight: false }, a, b, { seed: deriveSeed(7, `${aId}${bId}${i}`) });
    if (r.winnerId === a.id) wA++;
    if (r.method === 'KO_TKO') ko++; else if (r.method === 'SUBMISSION') sub++; else if (r.method === 'DECISION') dec++; else draw++;
    q += r.qualityScore; if (r.qualityScore >= 80) fotn++; if (r.qualityScore <= 40) boring++;
    sig += r.stats[0].significantStrikesLanded + r.stats[1].significantStrikesLanded;
    td += r.stats[0].takedownsLanded + r.stats[1].takedownsLanded;
  }
  const p = (x: number) => `${Math.round((x / n) * 100)}%`.padStart(4);
  console.log(`${a.nameKo.padEnd(9)} vs ${b.nameKo.padEnd(9)} R${rounds}  A승 ${p(wA)} | KO ${p(ko)} SUB ${p(sub)} DEC ${p(dec)} DRAW ${p(draw)} | Q ${(q / n).toFixed(0)} FOTN ${p(fotn)} 졸전 ${p(boring)} | 유효타 ${(sig / n).toFixed(0)} TD ${(td / n).toFixed(1)}`);
}

run('lw-001', 'lw-002', 5); // 챔프 vs 1위
run('lw-001', 'lw-016', 3); // 챔프 vs 15위
run('lw-002', 'lw-005', 3); // 타격가 대결
run('lw-004', 'lw-007', 3); // 레슬러 vs 타격가
run('lw-003', 'lw-010', 3); // 주짓떼로 vs 타격가
run('lw-004', 'lw-003', 3); // 레슬러 vs 주짓떼로
run('lw-006', 'lw-009', 3);
run('lw-012', 'lw-014', 3);
run('fa-003', 'lw-004', 3); // 복서 vs 레슬러
run('fa-003', 'lw-003', 3); // 복서 vs 주짓떼로
run('fa-003', 'lw-010', 3); // 복서 vs 타격가
run('fa-003', 'lw-014', 3); // 복서 vs 타격가 13위
run('fa-004', 'lw-002', 3); // 레슬러 vs 타격가
run('fa-004', 'lw-014', 3);
run('fa-004', 'lw-003', 3); // 레슬러 vs 주짓떼로
run('fa-001', 'lw-001', 5); // 타단체 챔프 vs 챔프

// 전체 리그 평균
let n = 0, fin = 0, ko = 0, sub = 0, q = 0, fotn = 0, bor = 0;
const ids = roster.fighters.filter((f) => f.origin === 'HOMEGROWN').map((f) => f.id);
for (let i = 0; i < ids.length; i++) for (let j = i + 1; j < ids.length; j++) for (let k = 0; k < 30; k++) {
  const r = simulateFight({ id: 'x', rounds: 3, isTitleFight: false }, by[ids[i]], by[ids[j]], { seed: deriveSeed(11, `${i}-${j}-${k}`) });
  n++; if (r.method === 'KO_TKO') { fin++; ko++; } if (r.method === 'SUBMISSION') { fin++; sub++; }
  q += r.qualityScore; if (r.qualityScore >= 80) fotn++; if (r.qualityScore <= 40) bor++;
}
console.log(`\n리그 전체 ${n}경기: 피니시 ${Math.round(fin / n * 100)}% (KO ${Math.round(ko / n * 100)}%, SUB ${Math.round(sub / n * 100)}%) | 평균 Q ${(q / n).toFixed(1)} | 명경기 ${Math.round(fotn / n * 100)}% | 졸전 ${Math.round(bor / n * 100)}%`);
