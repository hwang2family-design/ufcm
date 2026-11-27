import { loadDefaultRoster } from '../src/data/roster';

const roster = loadDefaultRoster();
const signed = roster.fighters.filter((f) => f.status !== 'FREE_AGENT');
const fa = roster.fighters.filter((f) => f.status === 'FREE_AGENT');
const ranks = signed.map((f) => f.rank).sort((a, b) => (a ?? 99) - (b ?? 99));

const assert = (cond: boolean, msg: string) => {
  if (!cond) throw new Error(msg);
};
assert(roster.fighters.length === 20, '선수는 20명이어야 합니다');
assert(signed.length === 16, '소속 선수는 16명이어야 합니다');
assert(ranks.join(',') === Array.from({ length: 16 }, (_, i) => i).join(','), '챔피언 + 1~15위가 모두 있어야 합니다');
assert(fa.filter((f) => f.origin === 'RIVAL_MMA').length === 2, '타 MMA 챔피언 2명');

const boxer = fa.find((f) => f.origin === 'CROSSOVER_BOXING')!;
const b = boxer.stats;
assert(b.striking === 95 && b.chin === 82 && b.wrestling === 18 && b.grappling === 15 && boxer.popularity === 88, '복서 스탯이 기획서와 다릅니다');

const wrestler = fa.find((f) => f.origin === 'CROSSOVER_WRESTLING')!;
const w = wrestler.stats;
assert(w.wrestling === 96 && w.cardio === 90 && w.striking === 24 && w.grappling === 70 && wrestler.popularity === 82, '레슬러 스탯이 기획서와 다릅니다');

for (const f of [...signed].sort((a, b) => (a.rank ?? 0) - (b.rank ?? 0))) {
  const r = f.record;
  console.log(`${f.rank === 0 ? 'C ' : String(f.rank).padStart(2)}  ${f.nameKo.padEnd(10)} ${f.style.padEnd(14)} ${f.personality.padEnd(12)} ${r.wins}-${r.losses}-${r.draws}`);
}
for (const f of fa) console.log(`FA  ${f.nameKo.padEnd(10)} ${f.origin.padEnd(20)} 인기 ${f.popularity}`);
console.log('\n로스터 검사 통과');
