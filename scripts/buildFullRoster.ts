/**
 * 실제 UFC 라이트급 풀 로스터(70명: 현역 65 + FA 5) 생성기 → src/data/lightweightRoster.json
 *
 *   npx tsx scripts/buildFullRoster.ts
 *
 * 기준 시점: 2026년 11월. 챔피언·랭킹 1~15위와 사용자가 지정한 능력치는 scripts/rosterSpec.ts에 있고
 * 마지막에 그대로 덮어씁니다. 나머지 능력치는 선수 스타일(프로필) + 레벨(tier) + 나이 보정 + 개별 보정으로 만듭니다.
 * 전적은 공개 자료(2026년 3월 위키백과 스냅샷 + 이후 확인된 결과) 기준이며, 피니시 방식 분포는 근사치입니다.
 */
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type {
  Fighter,
  FighterOrigin,
  FighterStats,
  FighterTrait,
  FightingStyle,
  HiddenStats,
  Personality,
  RosterFile,
  StatKey,
} from '../src/types/game';
import { ALL_STAT_KEYS, areaOf, overallRating, STAT_AREAS, areaAverage } from '../src/engine/stats';
import { validateRoster, ROSTER_SCHEMA_VERSION } from '../src/data/roster';
import { ROSTER_SPEC_CHECKS } from './rosterSpec';

type Offsets = Partial<Record<StatKey, number>>;

/** 스타일 프로필: 레벨(tier) 대비 가감치 */
const PROFILES: Record<string, Offsets> = {
  striker: {
    boxing: 1.5, combinations: 1.5, kicking: 1, punchPower: 1, headMovement: 0.5, blocking: 0.5, distanceControl: 1, footwork: 1,
    takedownOffense: -3, chainWrestling: -3, topControl: -2.5, guardPassing: -2.5, guardPlay: -2, submissionOffense: -3,
    clinchControl: -1.5, groundAndPound: -1, scrambling: -1,
  },
  brawler: { aggression: 3, heart: 3, chin: 2, punchPower: 2, killerInstinct: 2, headMovement: -2, blocking: -1, composure: -1, discipline: -1, distanceControl: -1 },
  kickboxer: { kicking: 3, kickPower: 2.5, feinting: 1.5, distanceControl: 1.5, footwork: 1.5, legDurability: 1, boxing: -0.5 },
  boxer: { boxing: 2.5, combinations: 2, handSpeed: 2, headMovement: 1.5, counterStriking: 1.5, kicking: -2, kickPower: -2 },
  counter: { counterStriking: 3, composure: 2, fightIQ: 1.5, headMovement: 1, aggression: -2, paceControl: 1 },
  wrestler: {
    takedownOffense: 3, chainWrestling: 3, topControl: 3, takedownDefense: 2, clinchControl: 2.5, cageEscape: 1.5, groundAndPound: 1.5,
    scrambling: 1, strength: 1.5, cardio: 1, boxing: -2, combinations: -2, kicking: -3, kickPower: -3, headMovement: -1.5,
    counterStriking: -2, guardPlay: -2, submissionOffense: -1, feinting: -1.5,
  },
  grappler: {
    submissionOffense: 4, guardPlay: 4, guardPassing: 2.5, submissionDefense: 2, scrambling: 1.5, flexibility: 3, topControl: 1,
    takedownOffense: -1, takedownDefense: -2.5, boxing: -2.5, combinations: -2.5, kicking: -2, punchPower: -2.5, kickPower: -2,
    headMovement: -2.5, blocking: -1.5, counterStriking: -2, chin: -1,
  },
  allround: { takedownDefense: 1, fightIQ: 1, adaptability: 1.5 },
  power: { punchPower: 3, killerInstinct: 2, explosiveness: 2, cardio: -1.5 },
  volume: { combinations: 2.5, cardio: 3, paceControl: 2.5, bodyWork: 1.5, punchPower: -1.5 },
  tall: { distanceControl: 2, kicking: 1, footwork: 0.5, strength: -0.5 },
  young: { fightIQ: -1.5, composure: -1, adaptability: -1, explosiveness: 1, cardio: 0.5 },
};

interface Def {
  id: string;
  name: string;
  nameKo: string;
  nick: string;
  nat: string;
  age: number;
  h: number;
  r: number;
  stance?: 'ORTHODOX' | 'SOUTHPAW' | 'SWITCH';
  style: FightingStyle;
  pers: Personality;
  origin?: FighterOrigin;
  rank: number | null;
  fa?: boolean;
  /** W, L, D, KO, SUB, DEC, streak */
  rec: [number, number, number, number, number, number, number];
  tier: number;
  prof: (keyof typeof PROFILES)[];
  o?: Offsets;
  hid?: Partial<HiddenStats>;
  traits?: FighterTrait[];
  pop: number;
  morale?: number;
  /** fightMoney, winBonus, ppv%, fightsRemaining, signingBonus */
  money: [number, number, number, number, number];
  bio: string;
  tags?: string[];
  ext?: Fighter['externalCareer'];
  scoutCost?: number;
  potential?: number;
}

const K = 1000;

// ─────────────────────────────────────────────────────────────
// 70명 정의 (현역 65 + FA 5)
// ─────────────────────────────────────────────────────────────
const DEFS: Def[] = [
  // ── 챔피언 ──
  {
    id: 'ufc-gaethje', name: 'Justin Gaethje', nameKo: '저스틴 게이치', nick: 'The Highlight', nat: 'USA', age: 38, h: 180, r: 179,
    style: 'STRIKER', pers: 'VETERAN', rank: 0, rec: [28, 5, 0, 21, 1, 6, 2], tier: 15.3, prof: ['striker', 'brawler', 'kickboxer'],
    o: { kicking: 17, takedownDefense: 17, scrambling: 13, cageEscape: 15, clinchStriking: 15, groundAndPound: 13, fightIQ: 16, composure: 15, bodyDurability: 16, legDurability: 15, cardio: 15, showmanship: 13, headMovement: 11, blocking: 13 },
    hid: { importantMatches: 18, consistency: 14, injuryProneness: 9, ambition: 17, dirtiness: 4 },
    pop: 92, money: [700 * K, 700 * K, 6, 3, 0],
    bio: '대학 레슬링 올아메리칸 출신의 난타전 장인. 2026년 6월 화이트하우스 대회에서 토푸리아를 꺾는 역대급 이변으로 라이트급 왕좌에 올랐다.',
    tags: ['카프킥', '"나는 싸우러 왔다"', '피투성이 난타전', '겸손하지만 자신감 넘침'],
  },
  // ── 랭커 1~15 ──
  {
    id: 'ufc-topuria', name: 'Ilia Topuria', nameKo: '일리아 토푸리아', nick: 'El Matador', nat: 'ESP', age: 29, h: 170, r: 175,
    style: 'ALL_ROUNDER', pers: 'TRASH_TALKER', rank: 1, rec: [17, 1, 0, 7, 8, 2, -1], tier: 15.6, prof: ['boxer', 'power', 'allround'],
    o: { counterStriking: 17, headMovement: 15, handSpeed: 17, guardPassing: 15, guardPlay: 15, topControl: 15, takedownOffense: 14, composure: 17, fightIQ: 17, showmanship: 18, chin: 16, cardio: 14 },
    hid: { importantMatches: 17, consistency: 16, ambition: 20, dirtiness: 5 },
    pop: 95, money: [500 * K, 500 * K, 4, 4, 0],
    bio: '스페인·조지아 출신 무패의 전 두 체급 챔피언. 게이치에게 첫 패배를 당한 뒤 벨트 탈환을 노린다.',
    tags: ['자신감 과잉', '"나는 예언한다"', '스페인어·영어 혼용', '복수심'],
  },
  {
    id: 'ufc-tsarukyan', name: 'Arman Tsarukyan', nameKo: '아르만 사루키안', nick: 'Ahalkalakets', nat: 'ARM', age: 30, h: 170, r: 183,
    style: 'WRESTLER', pers: 'VILLAIN', rank: 2, rec: [24, 3, 0, 10, 4, 10, 5], tier: 15.4, prof: ['wrestler', 'allround'],
    o: { boxing: 15, kicking: 15, combinations: 14, takedownDefense: 17, scrambling: 17, clinchControl: 17, strength: 17, handSpeed: 16, fightIQ: 16, discipline: 13, showmanship: 14 },
    hid: { importantMatches: 13, consistency: 14, ambition: 19, dirtiness: 9, injuryProneness: 10 },
    pop: 75, money: [300 * K, 300 * K, 0, 4, 0],
    bio: '아르메니아 출신 압박 레슬러. 마카체프와의 접전 이후 꾸준히 1순위 도전자로 거론되며 2026년 9월 루피를 꺾었다.',
    tags: ['도발적인 SNS', '"벨트는 내 것"', '컨디션 핑계 논란'],
  },
  {
    id: 'ufc-oliveira', name: 'Charles Oliveira', nameKo: '찰스 올리베이라', nick: 'Do Bronx', nat: 'BRA', age: 37, h: 178, r: 188,
    style: 'BJJ_SPECIALIST', pers: 'GENTLEMAN', rank: 3, rec: [37, 11, 0, 10, 21, 6, 2], tier: 15.2, prof: ['grappler', 'brawler'],
    o: { boxing: 15, kicking: 16, kickPower: 15, punchPower: 15, combinations: 15, takedownOffense: 14, takedownDefense: 12, guardPassing: 18, topControl: 16, scrambling: 16, headMovement: 11, aggression: 17, composure: 15, showmanship: 12 },
    hid: { importantMatches: 16, consistency: 12, ambition: 15, injuryProneness: 9 },
    pop: 90, money: [350 * K, 350 * K, 2, 3, 0],
    bio: 'UFC 최다 서브미션·최다 피니시 기록 보유자. 파벨라에서 일어선 브라질의 영웅으로 12월 디에구 로페스와 맞붙는다.',
    tags: ['신앙심', '"Do Bronx!"', '팬서비스', '겸손'],
  },
  {
    id: 'ufc-holloway', name: 'Max Holloway', nameKo: '맥스 할로웨이', nick: 'Blessed', nat: 'USA', age: 34, h: 180, r: 175,
    style: 'STRIKER', pers: 'GENTLEMAN', rank: 4, rec: [28, 9, 0, 12, 2, 14, 2], tier: 15.2, prof: ['striker', 'volume', 'boxer'],
    o: { takedownDefense: 15, scrambling: 13, cageEscape: 14, bodyWork: 17, punchPower: 14, fightIQ: 18, composure: 18, showmanship: 16, headMovement: 15, counterStriking: 15, bodyDurability: 17 },
    hid: { importantMatches: 17, consistency: 17, injuryProneness: 6, ambition: 15 },
    pop: 92, money: [400 * K, 400 * K, 2, 3, 0],
    bio: '전 페더급 챔피언이자 BMF 챔피언. 끝없는 볼륨 타격과 강철 턱의 하와이안. 2026년 7월 맥그리거를 꺾었다.',
    tags: ['하와이 자부심', '경기 중 손가락질', '"It\'s Blessed Time"'],
  },
  {
    id: 'ufc-pimblett', name: 'Paddy Pimblett', nameKo: '패디 핌블렛', nick: 'The Baddy', nat: 'GBR', age: 31, h: 178, r: 185,
    style: 'BJJ_SPECIALIST', pers: 'TRASH_TALKER', rank: 5, rec: [24, 4, 0, 6, 11, 7, 1], tier: 14.2, prof: ['grappler', 'allround'],
    o: { boxing: 13, combinations: 14, punchPower: 13, takedownOffense: 13, takedownDefense: 13, topControl: 15, aggression: 16, heart: 17, composure: 14, weightCut: 8 },
    hid: { importantMatches: 14, consistency: 13, ambition: 18, dirtiness: 6 },
    pop: 90, money: [250 * K, 250 * K, 2, 4, 0],
    bio: '리버풀의 인기 스타. 감량 후 폭증하는 체중으로도 유명하다. 게이치에게 패한 뒤 2026년 7월 생드니를 잡고 반등했다.',
    tags: ['스카우스 사투리', '독설', '정신건강 캠페인', '"The Baddy"'],
  },
  {
    id: 'ufc-salkilld', name: 'Quillan Salkilld', nameKo: '퀼란 살킬드', nick: 'Q', nat: 'AUS', age: 27, h: 183, r: 188,
    style: 'ALL_ROUNDER', pers: 'GENTLEMAN', rank: 6, rec: [13, 1, 0, 7, 4, 2, 5], tier: 14.1, prof: ['allround', 'young', 'power'],
    o: { takedownOffense: 15, chainWrestling: 14, topControl: 15, kicking: 15 },
    hid: { ambition: 18, consistency: 13 },
    pop: 55, money: [90 * K, 90 * K, 0, 4, 0],
    bio: '호주의 급성장 유망주. 2026년 8월 감롯을 잡으며 랭킹 6위까지 치고 올라왔다. 2월 생드니전이 예정돼 있다.',
    tags: ['과묵함', '호주 억양'],
  },
  {
    id: 'ufc-nolan', name: 'Tom Nolan', nameKo: '톰 놀란', nick: 'Big Train', nat: 'AUS', age: 26, h: 191, r: 196,
    style: 'STRIKER', pers: 'GENTLEMAN', rank: 7, rec: [12, 1, 0, 8, 1, 3, 5], tier: 13.9, prof: ['striker', 'tall', 'young', 'kickboxer'],
    o: { takedownDefense: 14, clinchStriking: 15 },
    hid: { ambition: 17 },
    pop: 50, money: [80 * K, 80 * K, 0, 4, 0],
    bio: '191cm의 장신 타격가. 긴 리치로 거리를 지배한다. 2026년 10월 모이카노를 꺾었다.',
    tags: ['장신', '침착함'],
  },
  {
    id: 'ufc-saintdenis', name: 'Benoit Saint Denis', nameKo: '브누아 생드니', nick: 'God of War', nat: 'FRA', age: 30, h: 180, r: 185, stance: 'SOUTHPAW',
    style: 'ALL_ROUNDER', pers: 'GENTLEMAN', rank: 8, rec: [17, 4, 0, 6, 10, 1, -1], tier: 14.2, prof: ['brawler', 'grappler', 'allround'],
    o: { takedownOffense: 15, chainWrestling: 14, topControl: 15, groundAndPound: 16, boxing: 13, kicking: 14, punchPower: 14, cardio: 13, headMovement: 10, takedownDefense: 12 },
    hid: { importantMatches: 12, ambition: 17 },
    pop: 62, money: [110 * K, 110 * K, 0, 3, 0],
    bio: '프랑스 특수부대 출신. 쉬지 않고 전진하는 압박형 파이터지만 체력이 바닥나면 무너지는 약점이 있다.',
    tags: ['군인 정신', '프랑스 자부심', '말보다 행동'],
  },
  {
    id: 'ufc-gamrot', name: 'Mateusz Gamrot', nameKo: '마테우슈 감롯', nick: 'Gamer', nat: 'POL', age: 35, h: 178, r: 179, stance: 'SOUTHPAW',
    style: 'WRESTLER', pers: 'GENTLEMAN', rank: 9, rec: [26, 5, 0, 9, 6, 11, -1], tier: 13.6, prof: ['wrestler', 'allround', 'volume'],
    o: { takedownOffense: 17, topControl: 15, kicking: 13, combinations: 12, heart: 17, punchPower: 12 },
    hid: { consistency: 15, injuryProneness: 7 },
    pop: 55, money: [100 * K, 100 * K, 0, 3, 0],
    bio: '폴란드 KSW 두 체급 챔피언 출신. 끝없는 체인 레슬링과 스크램블로 상대를 지치게 만든다.',
    tags: ['성실함', '가족 이야기'],
  },
  {
    id: 'ufc-ruffy', name: 'Mauricio Ruffy', nameKo: '마우리시우 루피', nick: 'One Shot', nat: 'BRA', age: 30, h: 180, r: 185,
    style: 'STRIKER', pers: 'GENTLEMAN', rank: 10, rec: [14, 3, 0, 10, 1, 3, -1], tier: 13.8, prof: ['striker', 'counter', 'kickboxer'],
    o: { headMovement: 15, feinting: 16, takedownDefense: 12, showmanship: 14 },
    hid: { importantMatches: 12, ambition: 16 },
    pop: 60, money: [80 * K, 80 * K, 0, 4, 0],
    bio: '브라질의 KO 아티스트. 스피닝 휠킥 KO로 하이라이트를 장식했지만 2026년 9월 사루키안의 레슬링에 막혔다.',
    tags: ['여유로운 미소', '하이라이트 KO'],
  },
  {
    id: 'ufc-dawson', name: 'Grant Dawson', nameKo: '그랜트 도슨', nick: 'KGD', nat: 'USA', age: 32, h: 178, r: 183,
    style: 'WRESTLER', pers: 'VETERAN', rank: 11, rec: [25, 3, 1, 8, 11, 6, 2], tier: 13.6, prof: ['wrestler', 'grappler'],
    o: { guardPassing: 16, submissionOffense: 15, takedownDefense: 13, boxing: 11, headMovement: 10, chin: 12 },
    hid: { consistency: 13 },
    pop: 40, money: [70 * K, 70 * K, 0, 3, 0],
    bio: '전형적인 그라운드 장악형. 등을 잡으면 놓아주지 않는다. 2026년 10월 무패의 알리예프를 꺾었다.',
    tags: ['담담함'],
  },
  {
    id: 'ufc-musayev', name: 'Tofiq Musayev', nameKo: '토픽 무사예프', nick: 'Tofiq', nat: 'AZE', age: 37, h: 178, r: 180,
    style: 'STRIKER', pers: 'VETERAN', rank: 12, rec: [24, 6, 0, 13, 6, 5, 2], tier: 13.6, prof: ['striker', 'power'],
    o: { takedownOffense: 12, chainWrestling: 12, topControl: 12, takedownDefense: 13, submissionOffense: 12 },
    hid: { importantMatches: 13 },
    pop: 38, money: [65 * K, 65 * K, 0, 3, 0],
    bio: '벨라토르 라이트급 챔피언 출신의 아제르바이잔 강타자. 2026년 8월 클라인을 꺾고 랭킹에 진입했다.',
    tags: ['과묵함'],
  },
  {
    id: 'ufc-fiziev', name: 'Rafael Fiziev', nameKo: '라파엘 피지에프', nick: 'Ataman', nat: 'KAZ', age: 33, h: 173, r: 180, stance: 'SWITCH',
    style: 'STRIKER', pers: 'GENTLEMAN', rank: 13, rec: [14, 5, 0, 7, 0, 7, 1], tier: 13.9, prof: ['striker', 'kickboxer'],
    o: { boxing: 15, combinations: 16, counterStriking: 15, legDurability: 12 },
    hid: { injuryProneness: 14, consistency: 12 },
    pop: 52, money: [80 * K, 80 * K, 0, 3, 0],
    bio: '무에타이 챔피언 출신의 화려한 킥 마스터. 무릎 부상 공백을 딛고 2026년 6월 토레스를 꺾었다.',
    tags: ['무에타이', '부상 복귀'],
  },
  {
    id: 'ufc-moicano', name: 'Renato Moicano', nameKo: '헤나투 모이카노', nick: 'Money', nat: 'BRA', age: 37, h: 180, r: 183,
    style: 'BJJ_SPECIALIST', pers: 'TRASH_TALKER', rank: 14, rec: [21, 8, 1, 4, 11, 6, -1], tier: 13.4, prof: ['grappler', 'allround'],
    o: { boxing: 13, combinations: 13, kicking: 12, takedownOffense: 12, chin: 11 },
    hid: { ambition: 13, dirtiness: 6 },
    pop: 62, money: [80 * K, 80 * K, 0, 3, 0],
    bio: '"Money" 모이카노. 마이크만 잡으면 화제를 만드는 입담꾼이자 위험한 백테이크 서브미션 사냥꾼.',
    tags: ['정치 발언', '"Money!"', '독설', '영어 도발'],
  },
  {
    id: 'ufc-ribovics', name: 'Esteban Ribovics', nameKo: '에스테반 리보빅스', nick: 'Gringo', nat: 'ARG', age: 30, h: 178, r: 180,
    style: 'STRIKER', pers: 'GENTLEMAN', rank: 15, rec: [17, 3, 0, 7, 5, 5, 2], tier: 13.4, prof: ['striker', 'brawler', 'volume'],
    o: { chin: 14 },
    hid: { ambition: 16 },
    pop: 48, money: [60 * K, 60 * K, 0, 4, 0],
    bio: '아르헨티나의 난타전 전문가. 팬들이 사랑하는 전진형 타격가로 2026년 10월 킹 그린을 꺾고 15위에 진입했다.',
    tags: ['아르헨티나 열정'],
  },

  // ── 랭킹 외: 베테랑 ──
  {
    id: 'ufc-hooker', name: 'Dan Hooker', nameKo: '댄 후커', nick: 'The Hangman', nat: 'NZL', age: 36, h: 183, r: 191,
    style: 'STRIKER', pers: 'VETERAN', rank: null, rec: [24, 14, 0, 11, 7, 6, 0], tier: 13.4, prof: ['striker', 'brawler', 'tall'],
    o: { clinchStriking: 15, submissionOffense: 12, guardPlay: 12 }, hid: { injuryProneness: 12 },
    pop: 55, money: [70 * K, 70 * K, 0, 2, 0],
    bio: '뉴질랜드 시티킥복싱 소속의 터프가이. 승패를 떠나 늘 명승부를 만드는 베테랑.', tags: ['뉴질랜드 유머', '솔직함'],
  },
  {
    id: 'ufc-dariush', name: 'Beneil Dariush', nameKo: '베닐 다리우쉬', nick: 'Benny', nat: 'USA', age: 37, h: 178, r: 183, stance: 'SOUTHPAW',
    style: 'BJJ_SPECIALIST', pers: 'GENTLEMAN', rank: null, rec: [23, 7, 1, 6, 9, 8, 0], tier: 13.0, prof: ['grappler', 'allround'],
    o: { kicking: 13, boxing: 12, chin: 11, takedownOffense: 13 }, hid: { consistency: 13 },
    pop: 40, money: [60 * K, 60 * K, 0, 2, 0],
    bio: '앗시리아계 미국인 주짓수 블랙벨트. 8연승으로 타이틀 문턱까지 갔던 노련한 그래플러.', tags: ['신앙심', '차분함'],
  },
  {
    id: 'ufc-chandler', name: 'Michael Chandler', nameKo: '마이클 챈들러', nick: 'Iron', nat: 'USA', age: 40, h: 173, r: 180,
    style: 'ALL_ROUNDER', pers: 'TRASH_TALKER', rank: null, rec: [23, 10, 0, 10, 7, 6, -2], tier: 12.9, prof: ['brawler', 'power', 'wrestler'],
    o: { boxing: 13, kicking: 11, headMovement: 9, cardio: 11, chin: 12, showmanship: 18, fightIQ: 12 }, hid: { importantMatches: 13, ambition: 17 },
    pop: 78, money: [150 * K, 150 * K, 1, 2, 0],
    bio: '벨라토르 3회 챔피언 출신. 1라운드 폭발력은 여전하지만 나이와 연패가 발목을 잡는다.', tags: ['열정적인 연설', '"Iron"', '맥그리거 언급'],
  },
  {
    id: 'ufc-turner', name: 'Jalin Turner', nameKo: '제일린 터너', nick: 'The Tarantula', nat: 'USA', age: 31, h: 191, r: 196, stance: 'SOUTHPAW',
    style: 'STRIKER', pers: 'GENTLEMAN', rank: null, rec: [15, 9, 0, 10, 4, 1, 0], tier: 13.1, prof: ['striker', 'tall', 'power'],
    o: { submissionOffense: 12, chin: 11, composure: 11 }, hid: { consistency: 9 },
    pop: 42, money: [55 * K, 55 * K, 0, 3, 0],
    bio: '191cm 장신의 피니셔. 승리는 대부분 KO지만 기복이 심하다.', tags: ['조용함'],
  },
  {
    id: 'ufc-green', name: 'King Green', nameKo: '킹 그린', nick: 'King', nat: 'USA', age: 40, h: 178, r: 180,
    style: 'STRIKER', pers: 'VETERAN', rank: null, rec: [34, 18, 1, 13, 8, 13, -1], tier: 12.8, prof: ['striker', 'counter'],
    o: { showmanship: 15, cardio: 13 }, hid: { consistency: 10, dirtiness: 6 },
    pop: 42, money: [50 * K, 50 * K, 0, 2, 0],
    bio: '양손을 내린 채 상체 움직임으로 피하는 독특한 스타일의 베테랑. 리보빅스에게 패했다.', tags: ['느긋한 말투', '쇼맨십'],
  },
  {
    id: 'ufc-dober', name: 'Drew Dober', nameKo: '드류 도버', nick: 'Dober', nat: 'USA', age: 37, h: 173, r: 178, stance: 'SOUTHPAW',
    style: 'STRIKER', pers: 'VETERAN', rank: null, rec: [29, 15, 0, 17, 6, 6, 0], tier: 12.6, prof: ['striker', 'power', 'brawler'],
    hid: { consistency: 11 }, pop: 38, money: [45 * K, 45 * K, 0, 2, 0],
    bio: '라이트급 최다 KO 기록 보유자 중 하나. 묵직한 한 방의 사우스포.', tags: ['소박함'],
  },
  {
    id: 'ufc-miller', name: 'Jim Miller', nameKo: '짐 밀러', nick: 'A-10', nat: 'USA', age: 43, h: 173, r: 180, stance: 'SOUTHPAW',
    style: 'BJJ_SPECIALIST', pers: 'VETERAN', rank: null, rec: [38, 19, 0, 7, 19, 12, 0], tier: 12.0, prof: ['grappler'],
    o: { fightIQ: 16, composure: 16, heart: 17 }, hid: { consistency: 13, ambition: 10 },
    pop: 45, money: [45 * K, 45 * K, 0, 2, 0],
    bio: 'UFC 최다 출전·최다 승리 기록 보유자. 40대에도 서브미션 감각은 녹슬지 않았다.', tags: ['전설', '헤비메탈'],
  },
  {
    id: 'ufc-ferreira', name: 'Diego Ferreira', nameKo: '디에고 페레이라', nick: 'Diego', nat: 'BRA', age: 42, h: 175, r: 188,
    style: 'BJJ_SPECIALIST', pers: 'VETERAN', rank: null, rec: [19, 7, 0, 5, 7, 7, 0], tier: 12.2, prof: ['grappler', 'brawler'],
    hid: { injuryProneness: 12 }, pop: 25, money: [40 * K, 40 * K, 0, 2, 0],
    bio: '주짓수 블랙벨트에 묵직한 타격을 겸비한 노장. 부상 공백이 잦다.', tags: ['과묵함'],
  },
  {
    id: 'ufc-hernandez', name: 'Alexander Hernandez', nameKo: '알렉산더 에르난데스', nick: 'The Great', nat: 'USA', age: 33, h: 175, r: 183,
    style: 'ALL_ROUNDER', pers: 'TRASH_TALKER', rank: null, rec: [18, 8, 0, 9, 1, 8, 0], tier: 12.2, prof: ['allround', 'power', 'wrestler'],
    hid: { consistency: 10, ambition: 15 }, pop: 30, money: [40 * K, 40 * K, 0, 3, 0],
    bio: '폭발적인 레벨 체인지와 큰 입. 기복이 심한 실력파.', tags: ['허세', '자기 PR'],
  },
  {
    id: 'ufc-klose', name: 'Drakkar Klose', nameKo: '드라카 클로제', nick: 'Drakkar', nat: 'USA', age: 38, h: 175, r: 178,
    style: 'ALL_ROUNDER', pers: 'VETERAN', rank: null, rec: [16, 3, 1, 4, 1, 11, 0], tier: 12.4, prof: ['allround', 'wrestler'],
    o: { cardio: 15, paceControl: 15 }, hid: { consistency: 14, injuryProneness: 11 },
    pop: 22, money: [35 * K, 35 * K, 0, 2, 0],
    bio: '판정까지 끌고 가는 성실한 압박형. 화려하진 않지만 지는 법을 잘 모른다.', tags: ['성실함'],
  },
  {
    id: 'ufc-gordon', name: 'Jared Gordon', nameKo: '자레드 고든', nick: 'Flash', nat: 'USA', age: 37, h: 175, r: 173,
    style: 'WRESTLER', pers: 'VETERAN', rank: null, rec: [21, 8, 0, 9, 3, 9, 0], tier: 12.3, prof: ['wrestler', 'volume'],
    o: { heart: 17 }, hid: { consistency: 12 }, pop: 25, money: [35 * K, 35 * K, 0, 2, 0],
    bio: '중독을 이겨낸 인간 승리의 아이콘. 끈질긴 레슬링과 투지가 무기.', tags: ['회복 스토리', '진솔함'],
  },
  {
    id: 'ufc-mjohnson', name: 'Michael Johnson', nameKo: '마이클 존슨', nick: 'The Menace', nat: 'USA', age: 40, h: 178, r: 185, stance: 'SOUTHPAW',
    style: 'STRIKER', pers: 'VETERAN', rank: null, rec: [24, 20, 0, 9, 6, 9, 0], tier: 11.7, prof: ['striker', 'boxer'],
    o: { handSpeed: 14, chin: 10 }, hid: { consistency: 9 }, pop: 25, money: [30 * K, 30 * K, 0, 1, 0],
    bio: '핸드 스피드만큼은 여전히 수준급인 최고참 타격가.', tags: ['베테랑의 여유'],
  },
  {
    id: 'ufc-haqparast', name: 'Nasrat Haqparast', nameKo: '나스랏 하크파라스트', nick: 'Nasrat', nat: 'DEU', age: 31, h: 178, r: 180, stance: 'SOUTHPAW',
    style: 'STRIKER', pers: 'GENTLEMAN', rank: null, rec: [18, 6, 0, 10, 1, 7, 0], tier: 12.8, prof: ['striker', 'boxer'],
    pop: 30, money: [40 * K, 40 * K, 0, 3, 0],
    bio: '아프가니스탄계 독일인 사우스포 복서형.', tags: ['차분함'],
  },
  {
    id: 'ufc-rgarcia', name: 'Rafa Garcia', nameKo: '라파 가르시아', nick: 'Rafa', nat: 'MEX', age: 31, h: 170, r: 173,
    style: 'WRESTLER', pers: 'GENTLEMAN', rank: null, rec: [17, 4, 0, 3, 6, 8, 0], tier: 12.6, prof: ['wrestler', 'grappler', 'volume'],
    pop: 25, money: [35 * K, 35 * K, 0, 3, 0],
    bio: '멕시코 출신 압박 레슬러. 끈적한 탑 게임과 체력이 강점.', tags: ['가족'],
  },
  {
    id: 'ufc-klein', name: 'Ludovit Klein', nameKo: '루도빗 클라인', nick: 'Mr. Highlight', nat: 'SVK', age: 31, h: 173, r: 178, stance: 'SOUTHPAW',
    style: 'STRIKER', pers: 'GENTLEMAN', rank: null, rec: [24, 6, 1, 10, 5, 9, -1], tier: 12.9, prof: ['striker', 'kickboxer', 'power'],
    o: { takedownDefense: 13 }, pop: 30, money: [40 * K, 40 * K, 0, 3, 0],
    bio: '슬로바키아의 하이라이트 메이커. 강력한 왼손과 킥. 무사예프에게 패했다.', tags: ['조용함'],
  },
  {
    id: 'ufc-frevola', name: 'Matt Frevola', nameKo: '맷 프레볼라', nick: 'Steamrolla', nat: 'USA', age: 36, h: 175, r: 180,
    style: 'STRIKER', pers: 'TRASH_TALKER', rank: null, rec: [11, 6, 1, 6, 1, 4, 0], tier: 12.0, prof: ['striker', 'brawler'],
    pop: 25, money: [30 * K, 30 * K, 0, 2, 0],
    bio: '롱아일랜드 출신 하드펀처. 터지면 크게 터지는 한 방.', tags: ['뉴욕 억양'],
  },
  {
    id: 'ufc-jsilva', name: 'Joaquim Silva', nameKo: '호아킴 실바', nick: 'Netto BJJ', nat: 'BRA', age: 37, h: 173, r: 178,
    style: 'STRIKER', pers: 'VETERAN', rank: null, rec: [14, 5, 0, 8, 2, 4, 0], tier: 12.0, prof: ['striker', 'brawler'],
    pop: 20, money: [30 * K, 30 * K, 0, 2, 0],
    bio: '이름과 달리 타격전을 즐기는 브라질 베테랑.', tags: ['과묵함'],
  },
  {
    id: 'ufc-puelles', name: 'Claudio Puelles', nameKo: '클라우디오 푸엘레스', nick: 'Prince of Peru', nat: 'PER', age: 30, h: 180, r: 180,
    style: 'BJJ_SPECIALIST', pers: 'GENTLEMAN', rank: null, rec: [12, 5, 0, 1, 8, 3, 0], tier: 12.4, prof: ['grappler'],
    o: { flexibility: 17 }, pop: 25, money: [30 * K, 30 * K, 0, 3, 0],
    bio: '페루의 레그락 스페셜리스트. 다리만 잡히면 끝난다.', tags: ['페루 자부심'],
  },
  // ── 랭킹 외: 유망주 ──
  {
    id: 'ufc-torres', name: 'Manuel Torres', nameKo: '마누엘 토레스', nick: 'El Loco', nat: 'MEX', age: 31, h: 178, r: 180,
    style: 'STRIKER', pers: 'TRASH_TALKER', rank: null, rec: [17, 4, 0, 9, 6, 2, -1], tier: 12.9, prof: ['striker', 'power', 'brawler'],
    o: { cardio: 11, submissionOffense: 12 }, hid: { consistency: 10 },
    pop: 42, money: [45 * K, 45 * K, 0, 3, 0],
    bio: '1라운드 폭발력이 무기인 멕시코의 "엘 로코". 피지에프에게 패해 연승이 끊겼다.', tags: ['멕시코 응원단', '도발'],
  },
  {
    id: 'ufc-hooper', name: 'Chase Hooper', nameKo: '체이스 후퍼', nick: 'The Dream', nat: 'USA', age: 27, h: 185, r: 188,
    style: 'BJJ_SPECIALIST', pers: 'GENTLEMAN', rank: null, rec: [16, 4, 1, 3, 9, 4, 0], tier: 12.5, prof: ['grappler', 'tall', 'young'],
    o: { submissionOffense: 17, chin: 11 }, hid: { ambition: 16 }, pop: 35, money: [35 * K, 35 * K, 0, 3, 0],
    bio: '장신 주짓수 천재. 긴 팔다리로 하체 관절기를 노린다.', tags: ['순박함'],
  },
  {
    id: 'ufc-ziam', name: 'Fares Ziam', nameKo: '파레스 지암', nick: 'Smile Killer', nat: 'FRA', age: 29, h: 185, r: 188,
    style: 'STRIKER', pers: 'GENTLEMAN', rank: null, rec: [18, 4, 0, 4, 4, 10, 0], tier: 12.9, prof: ['striker', 'tall', 'kickboxer'],
    o: { takedownDefense: 14, fightIQ: 15 }, pop: 30, money: [40 * K, 40 * K, 0, 3, 0],
    bio: '미소 띤 얼굴로 거리를 지배하는 프랑스 장신 타격가.', tags: ['미소'],
  },
  {
    id: 'ufc-duncan', name: 'Chris Duncan', nameKo: '크리스 던컨', nick: 'The Problem', nat: 'GBR', age: 33, h: 178, r: 180,
    style: 'STRIKER', pers: 'GENTLEMAN', rank: null, rec: [15, 1, 0, 7, 4, 4, 0], tier: 12.7, prof: ['striker', 'boxer', 'allround'],
    pop: 30, money: [40 * K, 40 * K, 0, 3, 0],
    bio: '스코틀랜드 출신 아메리칸 탑팀 소속 타격가.', tags: ['스코틀랜드 억양'],
  },
  {
    id: 'ufc-sadykhov', name: 'Nazim Sadykhov', nameKo: '나짐 사디코프', nick: 'Black Wolf', nat: 'AZE', age: 32, h: 178, r: 180,
    style: 'STRIKER', pers: 'GENTLEMAN', rank: null, rec: [11, 2, 1, 6, 3, 2, 0], tier: 12.5, prof: ['striker', 'kickboxer'],
    pop: 22, money: [30 * K, 30 * K, 0, 3, 0],
    bio: '아제르바이잔 출신의 정교한 킥복서.', tags: ['과묵함'],
  },
  {
    id: 'ufc-aliev', name: 'Nurullo Aliev', nameKo: '누룰로 알리예프', nick: 'Tajik Eagle', nat: 'TJK', age: 26, h: 178, r: 183,
    style: 'WRESTLER', pers: 'GENTLEMAN', rank: null, rec: [10, 1, 0, 3, 1, 6, -1], tier: 12.7, prof: ['wrestler', 'young'],
    hid: { ambition: 17 }, pop: 30, money: [35 * K, 35 * K, 0, 4, 0],
    bio: '타지키스탄의 레슬링 유망주. 도슨에게 첫 패를 당했다.', tags: ['겸손'],
  },
  {
    id: 'ufc-mederos', name: 'MarQuel Mederos', nameKo: '마르켈 메데로스', nick: 'MarQuel', nat: 'USA', age: 30, h: 178, r: 180,
    style: 'ALL_ROUNDER', pers: 'GENTLEMAN', rank: null, rec: [11, 1, 0, 5, 3, 3, 0], tier: 12.3, prof: ['allround', 'young'],
    pop: 20, money: [30 * K, 30 * K, 0, 4, 0],
    bio: '밸런스가 좋은 미국 유망주.', tags: [],
  },
  {
    id: 'ufc-costa', name: 'Melquizael Costa', nameKo: '멜키자엘 코스타', nick: 'Melk', nat: 'BRA', age: 29, h: 180, r: 185,
    style: 'STRIKER', pers: 'GENTLEMAN', rank: null, rec: [25, 7, 0, 6, 9, 10, 0], tier: 12.6, prof: ['striker', 'kickboxer', 'grappler'],
    pop: 25, money: [35 * K, 35 * K, 0, 3, 0],
    bio: '페더급에서 올라온 브라질 킥 스페셜리스트. 서브미션 마무리도 가능하다.', tags: [],
  },
  {
    id: 'ufc-kfernandes', name: 'Kaue Fernandes', nameKo: '카우에 페르난데스', nick: 'Kaue', nat: 'BRA', age: 31, h: 175, r: 178,
    style: 'STRIKER', pers: 'GENTLEMAN', rank: null, rec: [11, 2, 0, 5, 2, 4, 0], tier: 12.2, prof: ['striker', 'kickboxer'],
    pop: 20, money: [30 * K, 30 * K, 0, 3, 0],
    bio: '무에타이 기반의 브라질 타격가.', tags: [],
  },
  {
    id: 'ufc-rebecki', name: 'Mateusz Rebecki', nameKo: '마테우슈 렝베츠키', nick: 'Chinczyk', nat: 'POL', age: 33, h: 170, r: 170,
    style: 'ALL_ROUNDER', pers: 'GENTLEMAN', rank: null, rec: [20, 4, 0, 9, 6, 5, 0], tier: 12.4, prof: ['allround', 'power', 'wrestler'],
    o: { strength: 17 }, pop: 30, money: [40 * K, 40 * K, 0, 3, 0],
    bio: '근육질 체형의 폴란드 파워 파이터.', tags: [],
  },
  {
    id: 'ufc-zellhuber', name: 'Daniel Zellhuber', nameKo: '다니엘 젤후버', nick: 'Golden Boy', nat: 'MEX', age: 27, h: 185, r: 188,
    style: 'STRIKER', pers: 'GENTLEMAN', rank: null, rec: [15, 4, 0, 4, 6, 5, 0], tier: 12.4, prof: ['striker', 'tall', 'young', 'volume'],
    pop: 28, money: [30 * K, 30 * K, 0, 3, 0],
    bio: '멕시코의 장신 볼륨 타격가.', tags: [],
  },
  {
    id: 'ufc-padilla', name: 'Chris Padilla', nameKo: '크리스 파디야', nick: 'Taco', nat: 'USA', age: 30, h: 175, r: 180,
    style: 'BJJ_SPECIALIST', pers: 'TRASH_TALKER', rank: null, rec: [17, 6, 0, 4, 8, 5, 0], tier: 12.0, prof: ['grappler', 'brawler'],
    pop: 22, money: [30 * K, 30 * K, 0, 3, 0],
    bio: '난전 속 서브미션을 노리는 "타코".', tags: ['장난기'],
  },
  {
    id: 'ufc-steele', name: 'Kody Steele', nameKo: '코디 스틸', nick: 'Kody', nat: 'USA', age: 30, h: 175, r: 178,
    style: 'STRIKER', pers: 'GENTLEMAN', rank: null, rec: [7, 1, 0, 4, 1, 2, 0], tier: 11.6, prof: ['striker', 'young'],
    pop: 15, money: [20 * K, 20 * K, 0, 4, 0],
    bio: '컨텐더 시리즈 출신 신예.', tags: [],
  },
  {
    id: 'ufc-campbell', name: 'Charlie Campbell', nameKo: '찰리 캠벨', nick: 'The Cannibal', nat: 'USA', age: 30, h: 183, r: 185,
    style: 'STRIKER', pers: 'TRASH_TALKER', rank: null, rec: [9, 3, 0, 7, 1, 1, 0], tier: 11.8, prof: ['striker', 'power', 'brawler'],
    pop: 22, money: [25 * K, 25 * K, 0, 3, 0],
    bio: 'KO 아니면 패배. 피니시율이 매우 높은 하드펀처.', tags: ['도발'],
  },
  {
    id: 'ufc-mdavis', name: 'Mike Davis', nameKo: '마이크 데이비스', nick: 'Beast Boy', nat: 'USA', age: 33, h: 183, r: 185,
    style: 'ALL_ROUNDER', pers: 'GENTLEMAN', rank: null, rec: [12, 3, 0, 2, 3, 7, 0], tier: 12.2, prof: ['allround', 'wrestler', 'volume'],
    pop: 18, money: [25 * K, 25 * K, 0, 3, 0],
    bio: '체력과 압박이 좋은 판정형 올라운더.', tags: [],
  },
  {
    id: 'ufc-mjones', name: 'Mason Jones', nameKo: '메이슨 존스', nick: 'The Dragon', nat: 'GBR', age: 31, h: 178, r: 185,
    style: 'ALL_ROUNDER', pers: 'TRASH_TALKER', rank: null, rec: [17, 3, 0, 8, 3, 6, 0], tier: 12.3, prof: ['allround', 'volume', 'brawler'],
    pop: 25, money: [30 * K, 30 * K, 0, 3, 0],
    bio: '웨일스 출신 전 케이지 워리어스 두 체급 챔피언.', tags: ['웨일스 자부심'],
  },

  // ── 8~10경기 풀 카드용 보강: 언랭커·신예 15명 ──
  {
    id: 'ufc-jalvarez', name: 'Joel Alvarez', nameKo: '조엘 알바레즈', nick: 'El Fenomeno', nat: 'ESP', age: 33, h: 191, r: 196,
    style: 'BJJ_SPECIALIST', pers: 'GENTLEMAN', rank: null, rec: [21, 4, 0, 3, 16, 2, 0], tier: 12.8, prof: ['grappler', 'tall'],
    o: { submissionOffense: 17, guardPlay: 16 }, pop: 30, money: [40 * K, 40 * K, 0, 3, 0],
    bio: '스페인의 장신 서브미션 머신. 승리 대부분을 초크와 관절기로 따냈다.', tags: ['스페인'],
  },
  {
    id: 'ufc-bahamondes', name: 'Ignacio Bahamondes', nameKo: '이그나시오 바하몬데스', nick: 'La Jaula', nat: 'CHL', age: 28, h: 191, r: 196,
    style: 'STRIKER', pers: 'GENTLEMAN', rank: null, rec: [17, 5, 0, 9, 4, 4, 2], tier: 12.7, prof: ['striker', 'kickboxer', 'tall', 'young'],
    o: { kicking: 17, kickPower: 16 }, traits: ['COUNTER_SNIPER'], hid: { ambition: 16 }, pop: 30, money: [35 * K, 35 * K, 0, 3, 0],
    bio: '긴 리치와 스피닝 킥이 무기인 칠레의 장신 타격가. 하이라이트 KO를 여러 번 만들었다.', tags: ['칠레', '하이라이트 KO'],
  },
  {
    id: 'ufc-rongzhu', name: 'Rongzhu', nameKo: '룽주', nick: 'The Assassin', nat: 'CHN', age: 31, h: 175, r: 180,
    style: 'STRIKER', pers: 'GENTLEMAN', rank: null, rec: [26, 6, 0, 15, 7, 4, 0], tier: 12.3, prof: ['striker', 'power', 'brawler'],
    traits: ['PHONE_BOOTH_BRAWLER'], pop: 22, money: [25 * K, 25 * K, 0, 3, 0],
    bio: '난타전을 마다하지 않는 중국의 하드펀처.', tags: ['중국'],
  },
  {
    id: 'ufc-ismagulov', name: 'Damir Ismagulov', nameKo: '다미르 이스마굴로프', nick: 'Tiger', nat: 'KAZ', age: 35, h: 175, r: 180,
    style: 'ALL_ROUNDER', pers: 'GENTLEMAN', rank: null, rec: [24, 2, 0, 7, 3, 14, 0], tier: 12.5, prof: ['allround', 'volume'],
    pop: 18, money: [35 * K, 35 * K, 0, 3, 0],
    bio: '패배가 거의 없는 카자흐스탄의 판정형 올라운더.', tags: [],
  },
  {
    id: 'ufc-kutateladze', name: 'Guram Kutateladze', nameKo: '구람 쿠타텔라제', nick: 'Guga', nat: 'GEO', age: 33, h: 178, r: 183,
    style: 'ALL_ROUNDER', pers: 'GENTLEMAN', rank: null, rec: [14, 3, 0, 4, 5, 5, 0], tier: 12.2, prof: ['allround', 'wrestler'],
    pop: 16, money: [25 * K, 25 * K, 0, 3, 0],
    bio: '조지아 출신의 단단한 올라운더.', tags: ['조지아'],
  },
  {
    id: 'ufc-gibsonjr', name: 'Lance Gibson Jr.', nameKo: '랜스 깁슨 주니어', nick: 'Lance', nat: 'USA', age: 29, h: 178, r: 183,
    style: 'STRIKER', pers: 'GENTLEMAN', rank: null, rec: [9, 1, 0, 6, 1, 2, 0], tier: 11.6, prof: ['striker', 'power', 'young'],
    hid: { ambition: 17 }, potential: 15, pop: 18, money: [20 * K, 20 * K, 0, 4, 0],
    bio: '컨텐더 시리즈를 거친 신예 KO 아티스트. 아버지도 종합격투기 선수였다.', tags: ['신성'],
  },
  {
    id: 'ufc-oki', name: 'Bolaji Oki', nameKo: '볼라지 오키', nick: 'Bolaji', nat: 'BEL', age: 30, h: 178, r: 183,
    style: 'STRIKER', pers: 'TRASH_TALKER', rank: null, rec: [10, 2, 0, 6, 0, 4, 0], tier: 11.7, prof: ['striker', 'boxer', 'young'],
    hid: { ambition: 16 }, potential: 14, pop: 16, money: [20 * K, 20 * K, 0, 4, 0],
    bio: '벨기에 출신의 빠른 손을 가진 신예 타격가.', tags: ['신성', '벨기에'],
  },
  {
    id: 'ufc-flowers', name: 'Darrius Flowers', nameKo: '대리어스 플라워스', nick: 'Dirty', nat: 'USA', age: 32, h: 180, r: 185,
    style: 'STRIKER', pers: 'VILLAIN', rank: null, rec: [12, 5, 0, 7, 2, 3, 0], tier: 11.4, prof: ['striker', 'brawler'],
    traits: ['BRAWL_WHEN_TIRED'], pop: 14, money: [20 * K, 20 * K, 0, 3, 0],
    bio: '거친 압박으로 난전을 만드는 파이터.', tags: [],
  },
  {
    id: 'ufc-holobaugh', name: 'Kurt Holobaugh', nameKo: '커트 홀로바', nick: 'Kurt', nat: 'USA', age: 39, h: 180, r: 180,
    style: 'BJJ_SPECIALIST', pers: 'VETERAN', rank: null, rec: [21, 8, 0, 4, 12, 5, 0], tier: 11.8, prof: ['grappler'],
    pop: 15, money: [25 * K, 25 * K, 0, 2, 0],
    bio: '오랜 경력의 서브미션 베테랑.', tags: ['베테랑'],
  },
  {
    id: 'ufc-moises', name: 'Thiago Moises', nameKo: '치아구 모이세스', nick: 'Thiago', nat: 'BRA', age: 31, h: 175, r: 178,
    style: 'BJJ_SPECIALIST', pers: 'GENTLEMAN', rank: null, rec: [18, 8, 0, 2, 8, 8, 0], tier: 12.0, prof: ['grappler', 'allround'],
    traits: ['LEG_LOCK_HUNTER'], pop: 16, money: [25 * K, 25 * K, 0, 3, 0],
    bio: '힐훅을 노리는 브라질의 그래플러.', tags: ['브라질'],
  },
  {
    id: 'ufc-brener', name: 'Elves Brener', nameKo: '엘베스 브레너', nick: 'Elves', nat: 'BRA', age: 28, h: 178, r: 183,
    style: 'ALL_ROUNDER', pers: 'GENTLEMAN', rank: null, rec: [16, 5, 0, 5, 7, 4, 0], tier: 11.9, prof: ['allround', 'grappler', 'young'],
    hid: { ambition: 15 }, potential: 14, pop: 18, money: [22 * K, 22 * K, 0, 3, 0],
    bio: '서브미션과 타격을 겸비한 브라질 신예.', tags: ['신성', '브라질'],
  },
  {
    id: 'ufc-ogden', name: 'Trey Ogden', nameKo: '트레이 오그덴', nick: 'Trey', nat: 'USA', age: 36, h: 178, r: 183,
    style: 'WRESTLER', pers: 'VETERAN', rank: null, rec: [19, 6, 1, 3, 8, 8, 0], tier: 11.7, prof: ['wrestler', 'grappler'],
    pop: 12, money: [20 * K, 20 * K, 0, 3, 0],
    bio: '끈적한 그래플링으로 상대 체력을 빼는 베테랑.', tags: ['베테랑'],
  },
  {
    id: 'ufc-leavitt', name: 'Jordan Leavitt', nameKo: '조던 레빗', nick: 'The Monkey King', nat: 'USA', age: 30, h: 178, r: 178,
    style: 'BJJ_SPECIALIST', pers: 'TRASH_TALKER', rank: null, rec: [12, 3, 0, 1, 7, 4, 0], tier: 11.6, prof: ['grappler', 'wrestler'],
    pop: 16, money: [20 * K, 20 * K, 0, 3, 0],
    bio: '슬램과 서브미션을 섞는 괴짜 그래플러.', tags: ['쇼맨십'],
  },
  {
    id: 'ufc-levy', name: 'Natan Levy', nameKo: '나탄 레비', nick: 'Natan', nat: 'ISR', age: 34, h: 178, r: 180,
    style: 'ALL_ROUNDER', pers: 'GENTLEMAN', rank: null, rec: [9, 2, 0, 3, 3, 3, 0], tier: 11.4, prof: ['allround', 'counter'],
    pop: 14, money: [20 * K, 20 * K, 0, 3, 0],
    bio: '크라브마가 수련 배경의 침착한 올라운더.', tags: [],
  },
  {
    id: 'ufc-motta', name: 'Nikolas Motta', nameKo: '니콜라스 모타', nick: 'Nikolas', nat: 'BRA', age: 32, h: 178, r: 180,
    style: 'STRIKER', pers: 'GENTLEMAN', rank: null, rec: [13, 6, 0, 7, 2, 4, 0], tier: 11.3, prof: ['striker', 'kickboxer'],
    pop: 12, money: [20 * K, 20 * K, 0, 3, 0],
    bio: '킥이 좋은 브라질 타격가.', tags: ['브라질'],
  },

  // ── FA ──
  {
    id: 'ufc-fa-usman', name: 'Usman Nurmagomedov', nameKo: '우스만 누르마고메도프', nick: 'Usman', nat: 'RUS', age: 28, h: 180, r: 185,
    style: 'ALL_ROUNDER', pers: 'GENTLEMAN', origin: 'RIVAL_MMA', rank: null, fa: true, rec: [20, 0, 0, 7, 6, 7, 20], tier: 16.6, prof: ['allround', 'kickboxer', 'wrestler'],
    o: { boxing: 16, combinations: 16, kicking: 18, kickPower: 16, punchPower: 16, headMovement: 16, takedownOffense: 18, chainWrestling: 17, topControl: 17, submissionOffense: 16, takedownDefense: 17, showmanship: 9, distanceControl: 17 },
    hid: { consistency: 17, importantMatches: 16, mmaTranslation: 18, ambition: 18, dirtiness: 4 },
    pop: 70, money: [450 * K, 300 * K, 2, 4, 1_500 * K], scoutCost: 60 * K,
    ext: { sport: 'MMA', organization: 'PFL · Bellator', title: 'PFL·벨라토르 라이트급 챔피언 (무패)', wins: 20, losses: 0, draws: 0, note: '1 무효' },
    bio: '하빕의 사촌. 벨라토르와 PFL 라이트급 벨트를 모두 차지한 무패의 챔피언. UFC 입성을 노린다.', tags: ['다게스탄 겸손', '하빕 팀', '"아버지의 계획"'],
  },
  {
    id: 'ufc-fa-hughes', name: 'Paul Hughes', nameKo: '폴 휴즈', nick: 'Big Bad', nat: 'IRL', age: 28, h: 178, r: 180,
    style: 'ALL_ROUNDER', pers: 'GENTLEMAN', origin: 'RIVAL_MMA', rank: null, fa: true, rec: [13, 2, 0, 4, 2, 7, 0], tier: 14.2, prof: ['allround', 'wrestler'],
    o: { heart: 17, cardio: 16 }, hid: { ambition: 17, mmaTranslation: 17 },
    pop: 50, money: [150 * K, 100 * K, 0, 4, 400 * K], scoutCost: 50 * K,
    ext: { sport: 'MMA', organization: 'PFL', title: 'PFL 라이트급 컨텐더', wins: 13, losses: 2, draws: 0, note: '우스만과 2차례 접전' },
    bio: '북아일랜드 데리 출신. 우스만 누르마고메도프와 두 차례 명승부를 벌인 PFL 컨텐더.', tags: ['아일랜드 억양', '우스만 리매치'],
  },
  {
    id: 'ufc-fa-davis', name: 'Gervonta Davis', nameKo: '저본타 데이비스', nick: 'Tank', nat: 'USA', age: 32, h: 166, r: 171, stance: 'SOUTHPAW',
    style: 'STRIKER', pers: 'VILLAIN', origin: 'CROSSOVER_BOXING', rank: null, fa: true, rec: [0, 0, 0, 0, 0, 0, 0], tier: 12, prof: [],
    o: {
      combinations: 17, kicking: 3, bodyWork: 18, clinchStriking: 10, groundAndPound: 3, kickPower: 4, headMovement: 17, blocking: 16,
      takedownOffense: 2, chainWrestling: 2, clinchControl: 4, cageEscape: 4, topControl: 3, guardPassing: 2, guardPlay: 2, scrambling: 5, submissionOffense: 2,
      aggression: 14, composure: 17, fightIQ: 16, distanceControl: 15, heart: 15, adaptability: 11, killerInstinct: 19, paceControl: 15, discipline: 9, feinting: 17, showmanship: 17,
      footwork: 17, handSpeed: 19, explosiveness: 19, strength: 13, cardio: 15, chin: 16, bodyDurability: 16, legDurability: 9, flexibility: 9, weightCut: 9, naturalFitness: 10,
    },
    hid: { consistency: 13, importantMatches: 17, injuryProneness: 9, dirtiness: 8, ambition: 13 },
    pop: 92, money: [1_800 * K, 500 * K, 12, 3, 3_500 * K], scoutCost: 80 * K,
    ext: { sport: 'BOXING', organization: 'WBA', title: 'WBA 라이트급 세계 챔피언', wins: 30, losses: 0, draws: 1, note: '28 KO' },
    bio: '"탱크" 데이비스. 무패의 WBA 라이트급 챔피언이자 PPV 흥행 보증수표. 그라운드 경험은 전무하다.', tags: ['돈 자랑', '"MMA? 쉽지"', '논란 메이커'],
  },
  {
    id: 'ufc-fa-stevenson', name: 'Shakur Stevenson', nameKo: '샤커 스티븐슨', nick: 'Shakur', nat: 'USA', age: 29, h: 173, r: 173, stance: 'SOUTHPAW',
    style: 'STRIKER', pers: 'TRASH_TALKER', origin: 'CROSSOVER_BOXING', rank: null, fa: true, rec: [0, 0, 0, 0, 0, 0, 0], tier: 12, prof: [],
    o: {
      combinations: 16, kicking: 3, bodyWork: 16, clinchStriking: 9, groundAndPound: 3, punchPower: 13, kickPower: 3, blocking: 18, counterStriking: 19,
      takedownOffense: 2, chainWrestling: 2, clinchControl: 5, cageEscape: 5, topControl: 3, guardPassing: 2, guardPlay: 2, scrambling: 5, submissionOffense: 2,
      aggression: 8, composure: 19, fightIQ: 19, heart: 14, adaptability: 13, killerInstinct: 11, paceControl: 17, discipline: 17, feinting: 18, showmanship: 15,
      handSpeed: 18, explosiveness: 15, strength: 11, cardio: 17, chin: 15, bodyDurability: 15, legDurability: 9, flexibility: 10, weightCut: 13, naturalFitness: 15,
    },
    hid: { consistency: 17, importantMatches: 15, injuryProneness: 7, dirtiness: 4, ambition: 15 },
    pop: 82, money: [1_200 * K, 400 * K, 8, 3, 2_500 * K], scoutCost: 80 * K,
    ext: { sport: 'BOXING', organization: 'WBC', title: 'WBC 라이트급 세계 챔피언', wins: 25, losses: 0, draws: 0, note: '11 KO' },
    bio: '맞지 않는 복싱의 교과서. 무패의 WBC 라이트급 챔피언. 3체급을 석권한 디펜스 천재.', tags: ['"아무도 날 못 맞혀"', '탱크 저격', '냉소적'],
  },
  {
    id: 'ufc-fa-retherford', name: 'Zain Retherford', nameKo: '제인 레더포드', nick: 'Zain', nat: 'USA', age: 31, h: 170, r: 173,
    style: 'WRESTLER', pers: 'GENTLEMAN', origin: 'CROSSOVER_WRESTLING', rank: null, fa: true, rec: [0, 0, 0, 0, 0, 0, 0], tier: 12, prof: [],
    o: {
      combinations: 4, kicking: 3, bodyWork: 4, clinchStriking: 8, groundAndPound: 11, punchPower: 9, kickPower: 4, blocking: 5, counterStriking: 3,
      takedownDefense: 19, clinchControl: 17, cageEscape: 15, guardPassing: 12, guardPlay: 6, scrambling: 18, submissionOffense: 6, submissionDefense: 10,
      aggression: 15, composure: 16, fightIQ: 13, distanceControl: 8, heart: 18, adaptability: 13, killerInstinct: 11, paceControl: 17, discipline: 18, feinting: 9, showmanship: 6,
      footwork: 14, handSpeed: 12, explosiveness: 17, strength: 16, chin: 12, bodyDurability: 15, legDurability: 14, flexibility: 13, weightCut: 16, naturalFitness: 17,
    },
    hid: { consistency: 17, importantMatches: 16, injuryProneness: 7, dirtiness: 3, ambition: 15 },
    pop: 55, money: [150 * K, 100 * K, 0, 4, 400 * K], scoutCost: 60 * K,
    ext: { sport: 'WRESTLING', organization: 'UWW', title: '세계레슬링선수권 자유형 금메달', wins: 0, losses: 0, draws: 0, note: 'NCAA 3회 우승 (펜실베이니아 주립대)' },
    bio: '펜실베이니아 주립대 출신 NCAA 3회 우승자이자 세계선수권 금메달리스트. 타격은 이제 막 배우기 시작했다.', tags: ['성실함', '레슬링 철학', '말수 적음'],
  },
];

// ─────────────────────────────────────────────────────────────
// 생성
// ─────────────────────────────────────────────────────────────
function hash(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return h >>> 0;
}
/** 결정적 노이즈 -1, 0, +1 */
const noise = (id: string, k: string) => (hash(id + ':' + k) % 5) - 2 >= 1 ? 1 : (hash(id + ':' + k) % 5) - 2 <= -1 ? -1 : 0;
const clamp = (v: number) => Math.max(1, Math.min(20, Math.round(v)));

const SHOWMANSHIP: Record<Personality, number> = { TRASH_TALKER: 15, VILLAIN: 14, GENTLEMAN: 8, VETERAN: 9 };

function buildStats(d: Def): FighterStats {
  const flat: Record<string, number> = {};
  for (const k of ALL_STAT_KEYS) {
    let v = d.tier;
    for (const p of d.prof) v += PROFILES[p][k] ?? 0;
    flat[k] = v;
  }
  flat.showmanship = SHOWMANSHIP[d.pers] + (d.pop >= 80 ? 2 : 0);
  flat.weightCut = 13;
  flat.naturalFitness = 13;
  flat.discipline -= 1;
  // 나이 보정: 30대 중반 이후 운동 능력 하락, 경험치 상승
  if (d.age >= 35) {
    const a = d.age - 34;
    flat.explosiveness -= a * 0.5;
    flat.handSpeed -= a * 0.4;
    flat.footwork -= a * 0.3;
    flat.cardio -= Math.max(0, a - 1) * 0.3;
    flat.chin -= Math.max(0, a - 1) * 0.3;
    flat.naturalFitness -= a * 0.4;
  }
  if (d.age >= 30) {
    flat.fightIQ += Math.min(2, (d.age - 29) * 0.3);
    flat.composure += Math.min(2, (d.age - 29) * 0.3);
  }
  for (const k of ALL_STAT_KEYS) flat[k] = clamp(flat[k] + noise(d.id, k));
  for (const [k, v] of Object.entries(d.o ?? {})) if ((ALL_STAT_KEYS as string[]).includes(k)) flat[k] = clamp(v as number);
  // 사용자 지정 값은 마지막에 그대로
  const spec = ROSTER_SPEC_CHECKS['ufc-lw'].fighters[d.name];
  for (const [k, v] of Object.entries(spec?.stats ?? {})) flat[k] = v as number;

  const stats = { striking: {}, grappling: {}, mental: {}, physical: {} } as Record<string, Record<string, number>>;
  for (const k of ALL_STAT_KEYS) stats[areaOf(k)][k] = flat[k];
  return stats as unknown as FighterStats;
}

function buildHidden(d: Def): HiddenStats {
  const native = !d.origin || d.origin === 'HOMEGROWN' || d.origin === 'RIVAL_MMA';
  const h: HiddenStats = {
    consistency: 12 + noise(d.id, 'cons'),
    importantMatches: 12 + noise(d.id, 'big'),
    injuryProneness: 8 + noise(d.id, 'inj') + (d.age >= 36 ? 2 : 0),
    dirtiness: 5 + noise(d.id, 'dirty') + (d.pers === 'VILLAIN' ? 3 : 0),
    mmaTranslation: native ? 16 + noise(d.id, 'mma') : 12,
    ambition: (d.age <= 28 ? 16 : d.age >= 36 ? 11 : 13) + noise(d.id, 'amb'),
    ...d.hid,
  };
  const spec = ROSTER_SPEC_CHECKS['ufc-lw'].fighters[d.name];
  return { ...h, ...spec?.hidden };
}

function potentialOf(d: Def, ovr: number): number {
  if (d.potential) return d.potential;
  const bonus = d.age <= 25 ? 3 : d.age <= 27 ? 2.2 : d.age <= 29 ? 1.4 : d.age <= 32 ? 0.7 : 0.3;
  return Math.min(20, Math.max(Math.ceil(ovr), Math.round(ovr + bonus)));
}

/** 원한 관계 (양방향) */
const RIVALRIES: [string, string, number][] = [
  ['ufc-gaethje', 'ufc-topuria', 75],
  ['ufc-gaethje', 'ufc-pimblett', 50],
  ['ufc-gaethje', 'ufc-holloway', 45],
  ['ufc-topuria', 'ufc-pimblett', 80],
  ['ufc-topuria', 'ufc-tsarukyan', 60],
  ['ufc-topuria', 'ufc-oliveira', 40],
  ['ufc-topuria', 'ufc-holloway', 40],
  ['ufc-tsarukyan', 'ufc-oliveira', 55],
  ['ufc-tsarukyan', 'ufc-hooker', 50],
  ['ufc-oliveira', 'ufc-chandler', 55],
  ['ufc-pimblett', 'ufc-chandler', 55],
  ['ufc-pimblett', 'ufc-saintdenis', 35],
  ['ufc-pimblett', 'ufc-moicano', 40],
  ['ufc-salkilld', 'ufc-gamrot', 30],
  ['ufc-salkilld', 'ufc-saintdenis', 35],
  ['ufc-nolan', 'ufc-moicano', 35],
  ['ufc-tsarukyan', 'ufc-ruffy', 30],
  ['ufc-dawson', 'ufc-aliev', 25],
  ['ufc-musayev', 'ufc-klein', 25],
  ['ufc-fiziev', 'ufc-torres', 25],
  ['ufc-ribovics', 'ufc-green', 20],
  ['ufc-fa-usman', 'ufc-fa-hughes', 85],
  ['ufc-fa-usman', 'ufc-topuria', 40],
  ['ufc-fa-davis', 'ufc-fa-stevenson', 75],
  ['ufc-fa-davis', 'ufc-topuria', 45],
  ['ufc-fa-stevenson', 'ufc-fa-davis', 75],
];

function build(): RosterFile {
  const fighters: Fighter[] = DEFS.map((d) => {
    const stats = buildStats(d);
    const ovr = overallRating(stats);
    const [W, L, D, ko, sub, dec, streak] = d.rec;
    if (ko + sub + dec !== W) throw new Error(`${d.name}: KO+SUB+DEC(${ko + sub + dec}) != W(${W})`);
    const spec = ROSTER_SPEC_CHECKS['ufc-lw'].fighters[d.name];
    const traits = spec?.traits ?? d.traits ?? [];
    const [fightMoney, winBonus, ppv, fightsRemaining, signingBonus] = d.money;
    const f: Fighter = {
      id: d.id,
      name: d.name,
      nameKo: d.nameKo,
      nickname: d.nick,
      nationality: d.nat,
      age: d.age,
      weightClass: 'LIGHTWEIGHT',
      style: d.style,
      personality: d.pers,
      origin: d.origin ?? 'HOMEGROWN',
      stats,
      hiddenStats: buildHidden(d),
      traits,
      potential: potentialOf(d, ovr),
      physical: { heightCm: d.h, reachCm: d.r, stance: d.stance ?? 'ORTHODOX' },
      popularity: d.pop,
      morale: d.morale ?? (streak < 0 ? 60 : streak >= 3 ? 85 : 72),
      rank: d.rank,
      record: { wins: W, losses: L, draws: D, koWins: ko, submissionWins: sub, decisionWins: dec, streak },
      ...(d.ext ? { externalCareer: d.ext } : {}),
      rivalries: {},
      contract: { fightMoney, winBonus, ppvSharePercent: ppv, fightsRemaining, signingBonus },
      status: d.fa ? 'FREE_AGENT' : 'ACTIVE',
      injury: null,
      scouting: { isScouted: !d.fa, scoutingCost: d.scoutCost ?? (d.fa ? 50 * K : 0) },
      lastFightWeek: null,
      bio: d.bio,
      personaTags: d.tags ?? [],
    };
    return f;
  });
  const byId = new Map(fighters.map((f) => [f.id, f]));
  for (const [a, b, v] of RIVALRIES) {
    const fa = byId.get(a);
    const fb = byId.get(b);
    if (!fa || !fb) throw new Error(`rivalry ${a}-${b}: 선수 없음`);
    fa.rivalries[b] = Math.max(fa.rivalries[b] ?? 0, v);
    fb.rivalries[a] = Math.max(fb.rivalries[a] ?? 0, v);
  }
  return {
    schemaVersion: ROSTER_SCHEMA_VERSION,
    name: 'UFC 라이트급 실제 로스터 (2026년 11월)',
    author: 'MMA Promoter AI (scripts/buildFullRoster.ts)',
    organization: { name: 'Ultimate Fighting Championship', shortName: 'UFC' },
    weightClass: 'LIGHTWEIGHT',
    fighters,
  };
}

const roster = build();
const errors = validateRoster(roster);
if (errors.length) {
  console.error(errors.join('\n'));
  process.exit(1);
}
const out = join(__dirname, '..', 'src', 'data', 'lightweightRoster.json');
writeFileSync(out, JSON.stringify(roster, null, 2) + '\n');

const fa = roster.fighters.filter((f) => f.status === 'FREE_AGENT').length;
console.log(`${roster.fighters.length}명 생성 (FA ${fa}명) → ${out}`);
for (const f of [...roster.fighters].sort((a, b) => (a.rank ?? 99) - (b.rank ?? 99))) {
  const areas = STAT_AREAS.map((a) => areaAverage(f.stats, a).toFixed(1)).join(' / ');
  console.log(
    `${(f.rank === 0 ? 'C' : f.rank ?? (f.status === 'FREE_AGENT' ? 'FA' : '-')).toString().padStart(2)} ${f.nameKo.padEnd(12)} OVR ${overallRating(f.stats).toFixed(1)} POT ${f.potential}  [${areas}]`,
  );
}
