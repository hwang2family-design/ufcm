/**
 * 다음 단계(능력치 전면 재책정)용 자료 출력:
 *   docs/roster/ROSTER_SCHEMA.md  선수 데이터 입력 스키마 + 예시 1명 코드 + 3체급 전체 명단(이름·ID·현재 랭킹)
 *   docs/roster/roster-list.csv   같은 명단 CSV (체급, 랭킹, ID, 한글 이름, 영문 이름, 상태, 스페셜리스트, OVR, 정의 파일)
 *
 *   npx tsx scripts/exportRosterList.ts
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { loadBuiltinRoster } from '../src/data/roster';
import { ALL_STAT_KEYS, HIDDEN_KEYS, HIDDEN_KO, overallRating, SPECIALIST_INFO, SPECIALIST_TAGS, STAT_AREAS, STAT_GROUPS, STAT_KO, TRAIT_KO, TRAITS } from '../src/engine/stats';
import { WEIGHT_CLASS_INFO, WEIGHT_CLASSES, weightClassLabel } from '../src/game/weightClass';
import { PROFILES } from './rosterKit';
import type { Fighter, WeightClass } from '../src/types/game';

const ROOT = join(__dirname, '..');
const OUT = join(ROOT, 'docs', 'roster');
mkdirSync(OUT, { recursive: true });

const FILE_OF: Record<WeightClass, string> = { FEATHERWEIGHT: 'scripts/rosterFW.ts', LIGHTWEIGHT: 'scripts/rosterLW.ts', WELTERWEIGHT: 'scripts/rosterWW.ts' };

// 예시 1명: 페더급 챔피언 볼카노프스키 (def() 도우미 형식)
const fw = readFileSync(join(ROOT, 'scripts', 'rosterFW.ts'), 'utf8');
const start = fw.indexOf("  def('ufc-volkanovski'");
const example = fw.slice(start, fw.indexOf('    }),', start) + 7);

const fighters = loadBuiltinRoster('ufc').fighters;
const rankText = (f: Fighter) => (f.status === 'FREE_AGENT' ? 'FA' : f.rank === 0 ? 'C' : f.rank === null ? 'NR' : `#${f.rank}`);
const order = (f: Fighter) => (f.status === 'FREE_AGENT' ? 1000 : f.rank === null ? 100 : f.rank);
const sorted = (wc: WeightClass) => fighters.filter((f) => f.weightClass === wc).sort((a, b) => order(a) - order(b) || overallRating(b.stats) - overallRating(a.stats) || a.nameKo.localeCompare(b.nameKo));

const md: string[] = [];
md.push(`# 로스터 입력 스키마 & 3체급 현재 명단`, '');
md.push(`생성: \`npx tsx scripts/exportRosterList.ts\` · 기준 2026년 11월 · 총 ${fighters.length}명 (${WEIGHT_CLASSES.map((wc) => `${WEIGHT_CLASS_INFO[wc].ko} ${fighters.filter((f) => f.weightClass === wc).length}`).join(' · ')})`, '');
md.push(`## ① 선수 데이터 입력 스키마`, '');
md.push(`선수 정의는 체급별 파일(\`scripts/rosterFW.ts\` · \`scripts/rosterLW.ts\` · \`scripts/rosterWW.ts\`)의 \`Def\` 배열이고, \`scripts/buildFullRoster.ts\`가 \`scripts/rosterKit.ts\`의 \`buildFighters()\`로 44개 능력치를 만들어 \`src/data/*Roster.json\`에 씁니다. 라이트급은 \`scripts/rosterSpec.ts\`의 지정값을 마지막에 그대로 덮어씁니다.`, '');
md.push('```bash', 'npx tsx scripts/buildFullRoster.ts   # JSON 재생성', 'npm run check:roster                 # 검증', '```', '');
md.push(`### 능력치가 정해지는 순서 (\`buildStats\`)`, '');
md.push(`1. 44개 스탯 모두 \`tier\`(레벨, 소수 가능)에서 시작`);
md.push(`2. \`prof\` 스타일 프로필 가감 (여러 개 합산): ${Object.keys(PROFILES).map((p) => `\`${p}\``).join(', ')}`);
md.push(`3. 쇼맨십(성격·인기)·감량 13·자기 관리 13, 나이 보정(35세+ 운동 능력 하락, 30세+ 경기 운영·침착함 상승), 결정적 노이즈 ±1 → 1~20으로 자름`);
md.push(`4. \`o\` 개별 보정: 적은 값이 그대로 들어감 (1~20, \`specialist\` 선수의 핵심 스탯은 1~25)`);
md.push(`5. 라이트급만: \`rosterSpec.ts\`의 \`stats\`·\`hidden\`·\`traits\`·\`rank\`·\`record\` 지정값으로 최종 덮어쓰기`, '');
md.push(`### \`Def\` 필드 (\`scripts/rosterKit.ts\`)`, '');
md.push('| 필드 | 타입 | 설명 |', '| --- | --- | --- |');
const rows: [string, string, string][] = [
  ['id', 'string', '고유 ID (예: `ufc-volkanovski`). 체급 간 중복 불가, 라이벌·세이브 참조 키'],
  ['name / nameKo / nick', 'string', '영문 이름 / 한글 이름 / 별명'],
  ['nat', 'string', '국적 ISO 3166-1 alpha-3 (예: `AUS`)'],
  ['age · h · r', 'number', '나이 · 키(cm) · 리치(cm)'],
  ['stance?', "'ORTHODOX' \\| 'SOUTHPAW' \\| 'SWITCH'", '기본 ORTHODOX'],
  ['style', "'STRIKER' \\| 'WRESTLER' \\| 'BJJ_SPECIALIST' \\| 'ALL_ROUNDER'", '파이팅 스타일'],
  ['pers', "'TRASH_TALKER' \\| 'GENTLEMAN' \\| 'VILLAIN' \\| 'VETERAN'", '성격 (미디어·쇼맨십)'],
  ['origin?', "'HOMEGROWN' \\| 'RIVAL_MMA' \\| 'CROSSOVER_BOXING' \\| 'CROSSOVER_WRESTLING'", '출신 (기본 HOMEGROWN)'],
  ['specialist?', SPECIALIST_TAGS.map((t) => `'${t}'`).join(' \\| '), '타 종목 월드클래스 스페셜리스트 → 핵심 스탯 21~25 허용 (JSON에서는 `specialistTag`)'],
  ['rank', 'number \\| null', '0 = 챔피언, 1~15 = 랭킹, null = 랭킹 밖 (FA도 null)'],
  ['fa?', 'boolean', 'true면 FA 시장에서 시작'],
  ['rec', '[W, L, D, KO, SUB, DEC, streak]', 'KO+SUB+DEC = W 이어야 함, streak 음수 = 연패'],
  ['tier', 'number', '기본 레벨 (1~20 스케일, 예: 챔피언급 15.4)'],
  ['prof', 'string[]', '스타일 프로필 키 (위 목록)'],
  ['o?', 'Partial<Record<StatKey, number>>', '44개 스탯 개별 지정값'],
  ['hid?', 'Partial<HiddenStats>', '히든 6종 (1~20)'],
  ['traits?', 'FighterTrait[]', `선호 플레이: ${TRAITS.map((t) => `\`${t}\`(${TRAIT_KO[t].name})`).join(', ')}`],
  ['pop · morale?', 'number', '인기도 1~100 · 사기 0~100 (기본: 연승·연패로 자동)'],
  ['money', '[fightMoney, winBonus, ppv%, fightsRemaining, signingBonus]', '계약 조건 (K = 1000)'],
  ['bio · tags? · ext? · scoutCost? · potential?', '', '소개 · 페르소나 태그 · 타 종목 경력 `{sport, organization, title, wins, losses, draws, note}` · 스카우팅 비용 · 잠재력(기본: OVR + 나이 보너스)'],
];
for (const [a, b, c] of rows) md.push(`| \`${a}\` | ${b ? `\`${b}\`` : ''} | ${c} |`);
md.push('');
md.push(`페더급·웰터급은 짧은 위치 인자 도우미를 씁니다:`, '');
md.push('```ts', `def(id, name, nameKo, nick, nat, age, h, r, style, pers, rank, rec, tier, prof, pop, fightMoneyK, bio, extra?: Partial<Def>)`, `// money 기본값 = [대전료, 승리 보너스(=대전료), PPV%(챔피언 4), 잔여 경기, 사이닝 0], 나머지(o·hid·traits·origin·specialist·ext…)는 extra로`, '```', '');
md.push(`### 예시 1명 (페더급 챔피언, \`scripts/rosterFW.ts\`)`, '');
md.push('```ts', example, '```', '');
md.push(`스페셜리스트는 \`extra\`에 \`specialist\`와 21~25 값을 함께 넣습니다 (예: \`{ origin: 'CROSSOVER_BOXING', specialist: 'WORLD_BOXING', o: { punchPower: 25, boxing: 23, takedownDefense: 3 } }\`). 핵심 스탯이 아닌 곳에 21 이상을 넣으면 \`npm run check:roster\`가 거부합니다.`, '');
md.push(`### 44개 능력치 키 (1~20, 스페셜리스트 핵심 스탯 1~25)`, '');
md.push('| 영역 | 키 (한글) |', '| --- | --- |');
for (const a of STAT_AREAS) md.push(`| ${({ striking: '타격', grappling: '그래플링', mental: '멘탈', physical: '피지컬' } as const)[a]} | ${STAT_GROUPS[a].map((k) => `\`${k}\` ${STAT_KO[k]}`).join(', ')} |`);
md.push('');
md.push(`히든 6종 (1~20): ${HIDDEN_KEYS.map((k) => `\`${k}\` ${HIDDEN_KO[k]}`).join(', ')}`, '');
md.push(`### 스페셜리스트 종목과 21~25 허용 스탯`, '');
md.push('| specialist | 표시 | 핵심 스탯 |', '| --- | --- | --- |');
for (const t of SPECIALIST_TAGS) md.push(`| \`${t}\` | ${SPECIALIST_INFO[t].ko} | ${SPECIALIST_INFO[t].core.map((k) => STAT_KO[k]).join(', ')} |`);
md.push('');
md.push(`## ② 3체급 현재 명단 (이름 · ID · 현재 랭킹)`, '');
md.push(`랭킹 표기: C = 챔피언, #1~#15 = 랭커, NR = 랭킹 밖 현역, FA = FA 시장. 스페셜리스트 3명(★)은 이번 단계의 임시 초월값입니다. 같은 명단의 CSV: \`docs/roster/roster-list.csv\``, '');
const csv: string[] = ['weightClass,rank,id,nameKo,name,status,specialistTag,ovr,file'];
for (const wc of WEIGHT_CLASSES) {
  const list = sorted(wc);
  md.push(`### ${weightClassLabel(wc)} · ${list.length}명 (현역 ${list.filter((f) => f.status !== 'FREE_AGENT').length} + FA ${list.filter((f) => f.status === 'FREE_AGENT').length}) · \`${FILE_OF[wc]}\``, '');
  md.push('| 랭킹 | 한글 이름 | 영문 이름 | ID | OVR |', '| --- | --- | --- | --- | --- |');
  for (const f of list) {
    md.push(`| ${rankText(f)} | ${f.nameKo}${f.specialistTag ? ` ★${SPECIALIST_INFO[f.specialistTag].short}` : ''} | ${f.name} | \`${f.id}\` | ${overallRating(f.stats).toFixed(1)} |`);
    csv.push([wc, rankText(f), f.id, f.nameKo, `"${f.name}"`, f.status, f.specialistTag ?? '', overallRating(f.stats).toFixed(1), FILE_OF[wc]].join(','));
  }
  md.push('');
}
if (ALL_STAT_KEYS.length !== 44) throw new Error('스탯 키 개수 오류');
writeFileSync(join(OUT, 'ROSTER_SCHEMA.md'), md.join('\n'));
writeFileSync(join(OUT, 'roster-list.csv'), '﻿' + csv.join('\n') + '\n');
console.log(`docs/roster/ROSTER_SCHEMA.md · roster-list.csv (${fighters.length}명)`);
