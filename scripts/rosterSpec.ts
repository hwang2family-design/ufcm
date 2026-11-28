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
  // 2026-11 ROSTER_UPDATE_2026.md: 챔피언·랭커 16명 + 개별 지정 선수 (스탯·특성은 생성 시 마지막에 덮어씀)
  'Justin Gaethje': { rank: 0, record: '28-5', stats: { kickPower: 18, aggression: 19, punchPower: 19, legDurability: 19, chin: 17, heart: 20, takedownDefense: 16 }, traits: ['CALF_KICK_SPECIALIST', 'PHONE_BOOTH_BRAWLER'] },
  'Ilia Topuria': { rank: 1, record: '17-1', stats: { bodyWork: 18, killerInstinct: 19, boxing: 20, punchPower: 20, combinations: 19, headMovement: 18, takedownDefense: 17, submissionOffense: 17, chin: 16 }, traits: ['CALF_KICK_SPECIALIST', 'COUNTER_SNIPER'] },
  'Arman Tsarukyan': { rank: 2, record: '24-3', stats: { takedownOffense: 19, chainWrestling: 19, topControl: 18, groundAndPound: 18, kicking: 17, explosiveness: 19, cardio: 18 }, traits: ['LEVEL_CHANGE_OVERHAND', 'CLINCH_MAULER'] },
  'Charles Oliveira': { rank: 3, record: '37-11', stats: { heart: 19, submissionOffense: 20, guardPlay: 19, clinchStriking: 18, killerInstinct: 19, chin: 13 }, traits: ['CLINCH_MAULER', 'LEG_LOCK_HUNTER'] },
  'Max Holloway': { rank: 4, record: '27-9', stats: { footwork: 18, combinations: 20, cardio: 20, boxing: 19, chin: 18, paceControl: 19, takedownDefense: 16 }, traits: ['PHONE_BOOTH_BRAWLER', 'BRAWL_WHEN_TIRED'] },
  'Paddy Pimblett': { rank: 5, record: '24-4', stats: { submissionOffense: 18, scrambling: 17, chin: 17, showmanship: 19, headMovement: 13 }, traits: ['BRAWL_WHEN_TIRED'] },
  'Quillan Salkilld': { rank: 6, record: '13-1', stats: { submissionOffense: 16, takedownOffense: 16, punchPower: 16, cardio: 17 }, traits: ['LEVEL_CHANGE_OVERHAND'] },
  'Tom Nolan': { rank: 7, record: '12-1', stats: { punchPower: 17, kicking: 16, distanceControl: 16, killerInstinct: 17 }, traits: ['FIRST_ROUND_BLITZ', 'COUNTER_SNIPER'] },
  'Benoît Saint Denis': { rank: 8, record: '17-4', stats: { aggression: 19, submissionOffense: 17, clinchControl: 17, cardio: 17, headMovement: 12 }, traits: ['CLINCH_MAULER', 'BRAWL_WHEN_TIRED'] },
  'Mateusz Gamrot': { rank: 9, record: '26-5', stats: { chainWrestling: 19, scrambling: 19, cardio: 19, takedownOffense: 18, punchPower: 12 }, traits: ['LEVEL_CHANGE_OVERHAND'] },
  'Mauricio Ruffy': { rank: 10, record: '14-3', stats: { counterStriking: 18, distanceControl: 18, punchPower: 18, kicking: 17, takedownDefense: 13 }, traits: ['COUNTER_SNIPER', 'FIRST_ROUND_BLITZ'] },
  'Grant Dawson': { rank: 11, record: '25-3-1', stats: { topControl: 18, chainWrestling: 18, submissionOffense: 17, takedownOffense: 17, chin: 12 }, traits: ['CLINCH_MAULER'] },
  'Tofiq Musayev': { rank: 12, record: '24-6', stats: { punchPower: 18, explosiveness: 18, boxing: 16, cardio: 13 }, traits: ['FIRST_ROUND_BLITZ'] },
  'Rafael Fiziev': { rank: 13, record: '14-5', stats: { headMovement: 17, kicking: 19, kickPower: 18, clinchStriking: 18, takedownDefense: 17, cardio: 14 }, traits: ['COUNTER_SNIPER', 'CALF_KICK_SPECIALIST'] },
  'Renato Moicano': { rank: 14, record: '21-8-1', stats: { showmanship: 17, submissionOffense: 18, topControl: 17, groundAndPound: 16, chin: 13 }, traits: ['CLINCH_MAULER'] },
  'Esteban Ribovics': { rank: 15, record: '17-3', stats: { aggression: 18, combinations: 17, punchPower: 17, heart: 18, boxing: 16 }, traits: ['PHONE_BOOTH_BRAWLER', 'BRAWL_WHEN_TIRED'] },
  'Michael Chandler': { rank: null, record: '23-11', stats: { explosiveness: 19, punchPower: 18, takedownOffense: 17, aggression: 19, fightIQ: 11, cardio: 12 }, traits: ['FIRST_ROUND_BLITZ', 'LEVEL_CHANGE_OVERHAND'] },
  'King Green': { rank: null, record: '36-18-1', stats: { headMovement: 18, blocking: 12, boxing: 17, handSpeed: 17, showmanship: 19 }, traits: ['COUNTER_SNIPER'] },
  'Claudio Puelles': { rank: null, record: '13-4', stats: { submissionOffense: 18, guardPlay: 18, flexibility: 18, boxing: 11 }, traits: ['LEG_LOCK_HUNTER'] },
  'Manuel Torres': { rank: null, record: '16-3', stats: { punchPower: 18, explosiveness: 18, killerInstinct: 18, cardio: 12 }, traits: ['FIRST_ROUND_BLITZ'] },
  'Chase Hooper': { rank: null, record: '16-3-1', stats: { guardPlay: 18, submissionOffense: 18, guardPassing: 17, cardio: 17 }, traits: ['LEG_LOCK_HUNTER'] },
  'Usman Nurmagomedov': { rank: null, traits: ['COUNTER_SNIPER', 'CLINCH_MAULER'] },
  'Paul Hughes': { rank: null, traits: ['PHONE_BOOTH_BRAWLER'] },
  'Gervonta Davis': { rank: null, record: '0-0', hidden: { mmaTranslation: 11 }, traits: ['COUNTER_SNIPER'] },
  'Shakur Stevenson': { rank: null, record: '0-0', hidden: { mmaTranslation: 13 }, traits: ['COUNTER_SNIPER'] },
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
  'ufc-lw': { total: 78, freeAgents: 8, fighters: UFC_LW },
  ufc: { total: 212, freeAgents: 31, fighters: UFC_LW },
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
  ufc: { FEATHERWEIGHT: [56, 12], LIGHTWEIGHT: [70, 8], WELTERWEIGHT: [55, 11] },
};
