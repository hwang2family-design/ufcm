/**
 * 내장 로스터 검사: 스키마(44+6 스탯, traits), 랭킹 구성, 기획서에 명시된 핵심 스탯
 * 실행: npm run check:roster
 */
import { BUILTIN_ROSTERS } from '../src/data/roster';
import { areaAverage, getStat, overallRating, STAT_AREAS } from '../src/engine/stats';
import type { Fighter, StatKey } from '../src/types/game';
import { AREA_RANGE_CHECKS, DIVISION_CHECKS, DIVISION_SIZE_CHECKS, RIVALRY_CHECKS, ROSTER_SPEC_CHECKS } from './rosterSpec';

const assert = (cond: boolean, msg: string) => {
  if (!cond) throw new Error(msg);
};

for (const def of BUILTIN_ROSTERS) {
  const roster = def.load(); // parseRoster가 스키마 검사
  const signed = roster.fighters.filter((f) => f.status !== 'FREE_AGENT');
  const classes = [...new Set(roster.fighters.map((f) => f.weightClass))];
  for (const wc of classes) {
    const ranks = signed.filter((f) => f.weightClass === wc).map((f) => f.rank).filter((r): r is number => r !== null).sort((a, b) => a - b);
    assert(ranks.join(',') === Array.from({ length: 16 }, (_, i) => i).join(','), `${def.name} ${wc}: 챔피언 + 1~15위가 모두 있어야 합니다`);
    const champ = signed.find((f) => f.weightClass === wc && f.rank === 0)!;
    assert(champ.titles.includes(wc), `${def.name} ${wc}: 챔피언 ${champ.name}이 벨트(titles)를 갖고 있지 않습니다`);
  }
  const names = new Set<string>();
  const realRoster = def.id.startsWith('ufc');
  for (const f of roster.fighters) {
    if (realRoster) assert(f.traits.length >= 1, `${def.name}: ${f.name}에게 파이팅 특성(traits)이 없습니다`);
    assert(!names.has(f.name), `${def.name}: ${f.name}이 두 번 등록됐습니다`);
    names.add(f.name);
  }
  for (const [name, wc] of Object.entries(DIVISION_CHECKS[def.id] ?? {})) {
    const f = roster.fighters.find((x) => x.name === name);
    assert(!!f && f.weightClass === wc, `${name}: ${wc}여야 합니다 (현재 ${f?.weightClass})`);
  }
  for (const [wc, [act, fa]] of Object.entries(DIVISION_SIZE_CHECKS[def.id] ?? {})) {
    const inWc = roster.fighters.filter((f) => f.weightClass === wc);
    const faN = inWc.filter((f) => f.status === 'FREE_AGENT').length;
    assert(inWc.length - faN === act && faN === fa, `${def.name} ${wc}: 현역 ${act} + FA ${fa}명이어야 합니다 (현재 ${inWc.length - faN} + ${faN})`);
  }

  const spec = ROSTER_SPEC_CHECKS[def.id];
  if (spec) {
    assert(roster.fighters.length === spec.total, `${def.name}: 선수 ${spec.total}명이어야 합니다 (현재 ${roster.fighters.length})`);
    assert(roster.fighters.filter((f) => f.status === 'FREE_AGENT').length === spec.freeAgents, `${def.name}: FA ${spec.freeAgents}명`);
    const byName = new Map(roster.fighters.map((f) => [f.name, f] as const));
    for (const [name, want] of Object.entries(spec.fighters)) {
      const f = byName.get(name);
      assert(!!f, `${def.name}: ${name} 없음`);
      if (want.rank !== undefined) assert(f!.rank === want.rank, `${name}: rank ${want.rank}이어야 함 (현재 ${f!.rank})`);
      for (const [k, v] of Object.entries(want.stats ?? {})) assert(getStat(f!.stats, k as StatKey) === v, `${name}: ${k} ${v}이어야 함 (현재 ${getStat(f!.stats, k as StatKey)})`);
      for (const [k, v] of Object.entries(want.hidden ?? {})) assert(f!.hiddenStats[k as keyof Fighter['hiddenStats']] === v, `${name}: ${k} ${v}이어야 함`);
      for (const t of want.traits ?? []) assert(f!.traits.includes(t), `${name}: trait ${t} 없음`);
      if (want.record) assert(`${f!.record.wins}-${f!.record.losses}${f!.record.draws ? `-${f!.record.draws}` : ''}` === want.record, `${name}: 전적 ${want.record}이어야 함`);
    }
    for (const [name, [lo, hi]] of Object.entries(AREA_RANGE_CHECKS[def.id] ?? {})) {
      const f = byName.get(name)!;
      for (const a of STAT_AREAS) {
        const avg = areaAverage(f.stats, a);
        assert(avg >= lo && avg <= hi, `${name}: ${a} 평균 ${avg.toFixed(1)} (${lo}~${hi}이어야 함)`);
      }
    }
    for (const [a, b, v] of RIVALRY_CHECKS[def.id] ?? []) {
      const fa = byName.get(a)!;
      const fb = byName.get(b)!;
      assert(fa.rivalries[fb.id] === v && fb.rivalries[fa.id] === v, `${a}–${b} 원한 ${v}이어야 함`);
    }
  }

  console.log(`\n[${def.name}] ${roster.fighters.length}명 (소속 ${signed.length}, FA ${roster.fighters.length - signed.length})`);
  const show = (f: Fighter) => {
    const r = f.record;
    const tag = f.status === 'FREE_AGENT' ? 'FA' : f.rank === null ? 'NR' : f.rank === 0 ? 'C ' : String(f.rank).padStart(2);
    console.log(`${tag}  ${f.nameKo.padEnd(12)} ${f.style.padEnd(14)} ${String(r.wins).padStart(2)}-${r.losses}-${r.draws}  OVR ${overallRating(f.stats).toFixed(1)}  ${f.traits.join(',')}`);
  };
  for (const wc of classes) {
    if (classes.length > 1) console.log(`  ── ${wc} ──`);
    [...signed].filter((f) => f.weightClass === wc).sort((a, b) => (a.rank ?? 99) - (b.rank ?? 99)).slice(0, classes.length > 1 ? 16 : 999).forEach(show);
    roster.fighters.filter((f) => f.status === 'FREE_AGENT' && f.weightClass === wc).forEach(show);
  }
}
console.log('\n로스터 검사 통과');
