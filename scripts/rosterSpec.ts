/**
 * 기획서(사용자 지정)에 명시된 로스터 값.
 * - buildFullRoster.ts가 이 값을 마지막에 덮어써서 그대로 반영하고
 * - checkRoster.ts가 생성된 JSON에 정확히 들어갔는지 확인합니다.
 */
import type { FighterTrait, HiddenStats, StatKey } from '../src/types/game';

export interface FighterSpec {
  rank?: number | null;
  record?: string;
  stats?: Partial<Record<StatKey, number>>;
  hidden?: Partial<HiddenStats>;
  traits?: FighterTrait[];
}

const UFC_LW: Record<string, FighterSpec> = {
  // ── 챔피언 & 랭커 ──
  'Justin Gaethje': {
    rank: 0,
    record: '28-5',
    stats: { kickPower: 18, punchPower: 18, takedownDefense: 17, heart: 19, chin: 17, aggression: 19 },
    traits: ['CALF_KICK_SPECIALIST', 'PHONE_BOOTH_BRAWLER'],
  },
  'Ilia Topuria': {
    rank: 1,
    record: '17-1',
    stats: { boxing: 19, punchPower: 19, combinations: 18, bodyWork: 18, takedownDefense: 16, submissionOffense: 16, killerInstinct: 19 },
    traits: ['LEVEL_CHANGE_OVERHAND'],
  },
  'Arman Tsarukyan': {
    rank: 2,
    record: '24-3',
    stats: { takedownOffense: 18, chainWrestling: 19, topControl: 18, groundAndPound: 18, cardio: 18, explosiveness: 18 },
    traits: ['LEVEL_CHANGE_OVERHAND', 'CLINCH_MAULER'],
  },
  'Charles Oliveira': {
    rank: 3,
    record: '37-11',
    stats: { submissionOffense: 20, guardPlay: 19, clinchStriking: 17, heart: 19, killerInstinct: 19, chin: 13 },
    traits: ['LEG_LOCK_HUNTER'],
  },
  'Max Holloway': {
    rank: 4,
    record: '28-9',
    stats: { combinations: 19, boxing: 18, cardio: 20, chin: 19, paceControl: 19, footwork: 18 },
    traits: ['PHONE_BOOTH_BRAWLER'],
  },
  'Paddy Pimblett': {
    rank: 5,
    record: '24-4',
    stats: { submissionOffense: 17, scrambling: 16, showmanship: 19, chin: 16, headMovement: 11 },
  },
  'Quillan Salkilld': { rank: 6, record: '13-1' },
  'Tom Nolan': { rank: 7, record: '12-1', stats: { distanceControl: 17 } },
  'Benoit Saint Denis': { rank: 8, record: '17-4', stats: { aggression: 19 }, traits: ['BRAWL_WHEN_TIRED'] },
  'Mateusz Gamrot': { rank: 9, record: '26-5', stats: { chainWrestling: 18, scrambling: 19, cardio: 19 } },
  'Mauricio Ruffy': { rank: 10, record: '14-3', stats: { counterStriking: 18, punchPower: 17 }, traits: ['COUNTER_SNIPER'] },
  'Grant Dawson': { rank: 11, record: '25-3-1', stats: { topControl: 18, takedownOffense: 17 } },
  'Tofiq Musayev': { rank: 12, record: '24-6', stats: { punchPower: 17, explosiveness: 17 } },
  'Rafael Fiziev': { rank: 13, record: '14-5', stats: { kicking: 18, kickPower: 18, takedownDefense: 16, headMovement: 17 } },
  'Renato Moicano': { rank: 14, record: '21-8-1', stats: { submissionOffense: 17, showmanship: 17 } },
  'Esteban Ribovics': { rank: 15, record: '17-3', stats: { combinations: 17, aggression: 18 } },

  // ── 랭킹 외 (사용자가 수치를 지정한 선수) ──
  'Michael Chandler': { rank: null, stats: { explosiveness: 18 }, traits: ['FIRST_ROUND_BLITZ'] },
  'King Green': { rank: null, stats: { headMovement: 17, blocking: 9 } },
  'Claudio Puelles': { rank: null, traits: ['LEG_LOCK_HUNTER'] },
  'Manuel Torres': { rank: null, traits: ['FIRST_ROUND_BLITZ'] },
  'Chase Hooper': { rank: null, stats: { guardPlay: 17 }, traits: ['LEG_LOCK_HUNTER'] },

  // ── FA ──
  'Usman Nurmagomedov': { rank: null },
  'Paul Hughes': { rank: null },
  'Gervonta Davis': {
    rank: null,
    record: '0-0',
    stats: { boxing: 23, punchPower: 25, counterStriking: 18, takedownDefense: 3, submissionDefense: 2 }, // 복싱 세계챔프: 초월 임시값
    hidden: { mmaTranslation: 11 },
  },
  'Shakur Stevenson': {
    rank: null,
    record: '0-0',
    stats: { boxing: 23, headMovement: 24, distanceControl: 19, footwork: 19, takedownDefense: 3, submissionDefense: 3 }, // 복싱 세계챔프: 초월 임시값
    hidden: { mmaTranslation: 13 },
  },
  'Zain Retherford': {
    rank: null,
    record: '0-0',
    stats: { takedownOffense: 24, chainWrestling: 23, topControl: 18, cardio: 19, boxing: 4, headMovement: 4 }, // 올림픽 레슬러: 초월 임시값
    hidden: { mmaTranslation: 15 },
  },
};

/** 우스만 누르마고메도프의 모든 영역 평균은 16~18 (checkRoster에서 별도 확인) */
export const AREA_RANGE_CHECKS: Record<string, Record<string, [number, number]>> = {
  'ufc-lw': { 'Usman Nurmagomedov': [16, 18] },
  ufc: { 'Usman Nurmagomedov': [16, 18] },
};

/** 원한 수치 지정 */
export const RIVALRY_CHECKS: Record<string, [string, string, number][]> = {
  'ufc-lw': [['Usman Nurmagomedov', 'Paul Hughes', 85]],
  ufc: [
    ['Usman Nurmagomedov', 'Paul Hughes', 85],
    ['Alexander Volkanovski', 'Ilia Topuria', 70],
    ['Colby Covington', 'Kamaru Usman', 85],
    ['Islam Makhachev', 'Arman Tsarukyan', 55],
  ],
};

export const ROSTER_SPEC_CHECKS: Record<string, { total: number; freeAgents: number; fighters: Record<string, FighterSpec> }> = {
  'ufc-lw': { total: 70, freeAgents: 5, fighters: UFC_LW },
  ufc: { total: 180, freeAgents: 15, fighters: UFC_LW },
};

/** 3체급 통합 로스터: 체급 배치 (체급당 한 명, 중복 출전 금지) */
export const DIVISION_CHECKS: Record<string, Record<string, 'FEATHERWEIGHT' | 'LIGHTWEIGHT' | 'WELTERWEIGHT'>> = {
  ufc: {
    'Ilia Topuria': 'LIGHTWEIGHT', 'Max Holloway': 'LIGHTWEIGHT', 'Justin Gaethje': 'LIGHTWEIGHT',
    'Alexander Volkanovski': 'FEATHERWEIGHT', 'Diego Lopes': 'FEATHERWEIGHT', 'Movsar Evloev': 'FEATHERWEIGHT', 'Yair Rodriguez': 'FEATHERWEIGHT', 'Brian Ortega': 'FEATHERWEIGHT',
    'Islam Makhachev': 'WELTERWEIGHT', 'Belal Muhammad': 'WELTERWEIGHT', 'Shavkat Rakhmonov': 'WELTERWEIGHT', 'Leon Edwards': 'WELTERWEIGHT',
    'Jack Della Maddalena': 'WELTERWEIGHT', 'Kamaru Usman': 'WELTERWEIGHT', 'Ian Machado Garry': 'WELTERWEIGHT', 'Sean Brady': 'WELTERWEIGHT',
  },
};
/** 체급별 인원 (현역, FA) */
export const DIVISION_SIZE_CHECKS: Record<string, Record<string, [number, number]>> = {
  ufc: { FEATHERWEIGHT: [50, 5], LIGHTWEIGHT: [65, 5], WELTERWEIGHT: [50, 5] },
};
