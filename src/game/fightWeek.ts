/**
 * 파이트 위크 스테이지: 계체량 현황, 페이스오프 긴장도, 이탈 시 긴급 대체 카드
 */
import type { Bout, FightEvent, FightWeekIncident, GameState, InboxChoice, InboxMessage } from '../types/game';

export type WeighIn = 'PENDING' | 'MADE' | 'MISSED' | 'CATCHWEIGHT' | 'OUT' | 'REPLACED';
export const WEIGH_IN_KO: Record<WeighIn, string> = { PENDING: '계체 예정', MADE: '계체 통과', MISSED: '계체 실패', CATCHWEIGHT: '캐치웨이트', OUT: '부상 이탈', REPLACED: '대체 투입' };

/** 파이트 위크(대회 1주 전 ~ 대회 당일) 여부 */
export const inFightWeek = (s: GameState, e: FightEvent) => e.status === 'FIGHT_WEEK' || ((e.status === 'ANNOUNCED' || e.status === 'MEDIA_DONE') && e.week - s.currentWeek <= 1);

export function weighInStatus(e: FightEvent, bout: Bout, fighterId: string, stageReached: boolean): WeighIn {
  const inc = e.incidents.find((i) => i.boutId === bout.id && i.fighterId === fighterId);
  if (bout.isShortNotice && bout.shortNoticeFighterId === fighterId) return 'REPLACED';
  if (inc?.type === 'INJURY') return 'OUT';
  if (inc?.type === 'MISSED_WEIGHT') return inc.resolution === 'CATCHWEIGHT' ? 'CATCHWEIGHT' : 'MISSED';
  return stageReached ? 'MADE' : 'PENDING';
}

/** 페이스오프 긴장도 (0~100): 라이벌리, 입담·악역 성격, 타이틀전, 미디어데이 */
export function faceoffTension(s: GameState, e: FightEvent, bout: Bout): { value: number; label: string } {
  const a = s.fighters[bout.fighterAId];
  const b = s.fighters[bout.fighterBId];
  if (!a || !b) return { value: 0, label: '-' };
  const riv = Math.max(a.rivalries[b.id] ?? 0, b.rivalries[a.id] ?? 0);
  const talk = (f: typeof a) => (f.personality === 'TRASH_TALKER' ? 14 : f.personality === 'VILLAIN' ? 18 : f.personality === 'GENTLEMAN' ? -6 : 0);
  let v = 22 + riv * 0.55 + talk(a) + talk(b) + (bout.isTitleFight ? 12 : 0) + (bout.slot === 'MAIN_EVENT' ? 6 : 0);
  if (e.mediaDay?.stance === 'STIR_RIVALRY') v += 10;
  if (bout.isShortNotice) v -= 8;
  v = Math.round(Math.max(0, Math.min(100, v)));
  return { value: v, label: v >= 75 ? '일촉즉발' : v >= 50 ? '팽팽한 신경전' : v >= 30 ? '긴장감' : '덤덤한 악수' };
}

export interface IncidentCard {
  incident: FightWeekIncident;
  message: InboxMessage | null;
  replacements: InboxChoice[];
  others: InboxChoice[];
}

/** 미해결 돌발 상황과 받은편지함의 결정 선택지 (대체 후보 3인 등) */
export function pendingIncidentCards(s: GameState, e: FightEvent): IncidentCard[] {
  return e.incidents
    .filter((i) => i.resolution === 'PENDING')
    .map((incident) => {
      const message =
        s.inbox.find((m) => !m.resolvedChoiceId && m.choices?.some((c) => c.effects.some((x) => x.type === 'RESOLVE_INCIDENT' && x.incidentId === incident.id))) ?? null;
      const choices = message?.choices ?? [];
      return { incident, message, replacements: choices.filter((c) => c.id.startsWith('rep-')), others: choices.filter((c) => !c.id.startsWith('rep-')) };
    });
}
