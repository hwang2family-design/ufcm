import { loadDefaultRoster } from '../src/data/roster';
import { simulateFight } from '../src/engine/matchSimulator';
import { overallRating } from '../src/engine/stats';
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

const has = (id: string) => !!by[id];
if (has('ufc-gaethje')) {
  console.log('── 주요 매치업 (UFC 라이트급, 2026년 11월) ──');
  run('ufc-gaethje', 'ufc-topuria', 5); // 챔피언 vs 1위 리매치
  run('ufc-gaethje', 'ufc-tsarukyan', 5); // 챔피언 vs 레슬러
  run('ufc-tsarukyan', 'ufc-holloway', 5); // 레슬러 vs 볼륨 타격가
  run('ufc-topuria', 'ufc-tsarukyan', 5);
  run('ufc-oliveira', 'ufc-pimblett', 5); // 주짓수 대결
  run('ufc-oliveira', 'ufc-holloway', 5);
  run('ufc-gamrot', 'ufc-fiziev', 3); // 레슬러 vs 킥복서
  run('ufc-dawson', 'ufc-ruffy', 3); // 레슬러 vs 카운터 타격가
  run('ufc-saintdenis', 'ufc-salkilld', 3);
  run('ufc-fa-usman', 'ufc-gaethje', 5); // 타 단체 챔피언 vs 챔피언
  run('ufc-fa-usman', 'ufc-fa-hughes', 5);
  run('ufc-fa-davis', 'ufc-fa-retherford', 3); // 복서 vs 레슬러
  run('ufc-fa-davis', 'ufc-chandler', 3); // 복서 vs 베테랑 올라운더
  run('ufc-fa-davis', 'ufc-dober', 3); // 복서 vs 타격가
  run('ufc-fa-stevenson', 'ufc-green', 3);
  run('ufc-fa-retherford', 'ufc-ribovics', 3); // 레슬러 vs 타격가
  run('ufc-fa-retherford', 'ufc-hooper', 3); // 레슬러 vs 주짓떼로
} else {
  run('lw-001', 'lw-002', 5);
  run('lw-004', 'lw-007', 3);
  run('lw-004', 'lw-003', 3);
  run('fa-003', 'lw-004', 3);
  run('fa-004', 'lw-002', 3);
}

// 전체 리그 평균
let n = 0, fin = 0, ko = 0, sub = 0, q = 0, fotn = 0, bor = 0;
const ids = roster.fighters.filter((f) => f.origin === 'HOMEGROWN').map((f) => f.id);
for (let i = 0; i < ids.length; i++) for (let j = i + 1; j < ids.length; j++) for (let k = 0; k < 30; k++) {
  const r = simulateFight({ id: 'x', rounds: 3, isTitleFight: false }, by[ids[i]], by[ids[j]], { seed: deriveSeed(11, `${i}-${j}-${k}`) });
  n++; if (r.method === 'KO_TKO') { fin++; ko++; } if (r.method === 'SUBMISSION') { fin++; sub++; }
  q += r.qualityScore; if (r.qualityScore >= 80) fotn++; if (r.qualityScore <= 40) bor++;
}
console.log(`\n리그 전체 ${n}경기: 피니시 ${Math.round(fin / n * 100)}% (KO ${Math.round(ko / n * 100)}%, SUB ${Math.round(sub / n * 100)}%) | 평균 Q ${(q / n).toFixed(1)} | 명경기 ${Math.round(fotn / n * 100)}% | 졸전 ${Math.round(bor / n * 100)}%`);

// 스타일 상성: 종합 평점 차이를 보정한 스타일별 승률 (같은 OVR이면 50%가 이상적)
const styleAgg: Record<string, { w: number; n: number; exp: number }> = {};
const signed = roster.fighters.filter((f) => f.origin === 'HOMEGROWN');
for (let i = 0; i < signed.length; i++) for (let j = i + 1; j < signed.length; j++) {
  const A = signed[i], B = signed[j];
  if (A.style === B.style) continue;
  const key = [A.style, B.style].sort().join(' vs ');
  const first = [A.style, B.style].sort()[0] === A.style ? A : B;
  const other = first === A ? B : A;
  const g = (styleAgg[key] ??= { w: 0, n: 0, exp: 0 });
  const d = overallRating(first.stats) - overallRating(other.stats);
  for (let k = 0; k < 20; k++) {
    const r = simulateFight({ id: 'x', rounds: 3, isTitleFight: false }, first, other, { seed: deriveSeed(13, `${i}-${j}-${k}`) });
    g.n++; if (r.winnerId === first.id) g.w++;
    g.exp += 1 / (1 + Math.exp(-d * 0.9));
  }
}
console.log('\n스타일 상성 (실제 승률 / OVR 기준 기대 승률)');
for (const [k, g] of Object.entries(styleAgg)) console.log(`  ${k.padEnd(30)} ${Math.round((g.w / g.n) * 100)}% / ${Math.round((g.exp / g.n) * 100)}%  (${g.n}경기)`);
