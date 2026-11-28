/**
 * 연말 어워드 (52주마다): 올해의 파이터 / 명경기 / 피니시 / 이변
 * 그 해 fightHistory를 집계해 수상자를 뽑고, 뉴스 기사와 받은편지함으로 공지합니다.
 * 수상 선수 인기도 +5, 단체 평판 +2.
 */
import type { AwardEntry, AwardKind, FightHistoryEntry, GameState } from '../types/game';
import { josa } from '../engine/matchSimulator';
import { pushInbox } from './core';
import { pushNews } from './news';

export const AWARD_CONFIG = { yearWeeks: 52, popularity: 5, prestige: 2 } as const;

export const AWARD_KO: Record<AwardKind, string> = {
  FIGHTER: '올해의 파이터',
  FIGHT: '올해의 명경기',
  FINISH: '올해의 피니시',
  UPSET: '올해의 이변',
};

const isFinish = (h: FightHistoryEntry) => h.method === 'KO_TKO' || h.method === 'SUBMISSION';
const time = (h: FightHistoryEntry) => (h.endTimeSec !== undefined ? `${h.endRound}R ${Math.floor(h.endTimeSec / 60)}:${String(h.endTimeSec % 60).padStart(2, '0')}` : `${h.endRound}R`);

/** 한 해 기록으로 수상자 선정 (경기가 없으면 빈 배열) */
export function pickAwards(s: GameState, fromWeek: number, toWeek: number): AwardEntry[] {
  const year = s.fightHistory.filter((h) => h.week >= fromWeek && h.week <= toWeek);
  if (!year.length) return [];
  const name = (id: string) => s.fighters[id]?.nameKo ?? id;
  const out: AwardEntry[] = [];

  // 올해의 파이터: 승리 3, 피니시 +1.5, 타이틀전 승리 +4, 이변 승리 +1, 패배 -2
  const score = new Map<string, { pts: number; w: number; l: number; fin: number; title: number }>();
  for (const h of year) {
    for (const id of [h.fighterAId, h.fighterBId]) {
      const cur = score.get(id) ?? { pts: 0, w: 0, l: 0, fin: 0, title: 0 };
      if (h.winnerId === id) {
        cur.pts += 3 + (isFinish(h) ? 1.5 : 0) + (h.isTitleFight ? 4 : 0) + ((h.upsetScore ?? 0) > 0 ? 1 : 0);
        cur.w++;
        if (isFinish(h)) cur.fin++;
        if (h.isTitleFight) cur.title++;
      } else if (h.winnerId) {
        cur.pts -= 2;
        cur.l++;
      }
      score.set(id, cur);
    }
  }
  const best = [...score.entries()].filter(([id]) => s.fighters[id]).sort((a, b) => b[1].pts - a[1].pts || b[1].w - a[1].w)[0];
  if (best && best[1].w > 0) {
    const v = best[1];
    out.push({ kind: 'FIGHTER', fighterIds: [best[0]], summary: `${name(best[0])}: ${v.w}승 ${v.l}패, 피니시 ${v.fin}회${v.title ? `, 타이틀전 승리 ${v.title}회` : ''}` });
  }

  // 올해의 명경기: 퀄리티 최고 (타이틀전 가산)
  const fight = [...year].sort((a, b) => b.qualityScore + (b.isTitleFight ? 3 : 0) - (a.qualityScore + (a.isTitleFight ? 3 : 0)))[0];
  out.push({
    kind: 'FIGHT',
    fighterIds: [fight.fighterAId, fight.fighterBId],
    boutId: fight.boutId,
    eventId: fight.eventId,
    summary: `${name(fight.fighterAId)} vs ${name(fight.fighterBId)} (퀄리티 ${fight.qualityScore}, ${fight.winnerId ? `${name(fight.winnerId)} 승` : '무승부'})`,
  });

  // 올해의 피니시: 빠른 피니시 + 퀄리티 + 타이틀전
  const finishes = year.filter((h) => isFinish(h) && h.winnerId);
  if (finishes.length) {
    const fScore = (h: FightHistoryEntry) => (6 - h.endRound) * 6 + (300 - (h.endTimeSec ?? 150)) / 30 + h.qualityScore / 5 + (h.isTitleFight ? 8 : 0);
    const fin = [...finishes].sort((a, b) => fScore(b) - fScore(a))[0];
    const loser = fin.winnerId === fin.fighterAId ? fin.fighterBId : fin.fighterAId;
    out.push({
      kind: 'FINISH',
      fighterIds: [fin.winnerId!],
      boutId: fin.boutId,
      eventId: fin.eventId,
      summary: `${name(fin.winnerId!)} def. ${name(loser)} — ${time(fin)} ${fin.method === 'KO_TKO' ? 'KO/TKO' : '서브미션'}`,
    });
  }

  // 올해의 이변: 경기 전 전력 차(upsetScore)가 가장 큰 승리
  const upset = year.filter((h) => h.winnerId && (h.upsetScore ?? 0) > 0).sort((a, b) => (b.upsetScore ?? 0) - (a.upsetScore ?? 0))[0];
  if (upset) {
    const loser = upset.winnerId === upset.fighterAId ? upset.fighterBId : upset.fighterAId;
    out.push({ kind: 'UPSET', fighterIds: [upset.winnerId!], boutId: upset.boutId, eventId: upset.eventId, summary: `${josa(name(upset.winnerId!), '이/가')} ${josa(name(loser), '을/를')} 꺾은 경기 (이변 지수 ${upset.upsetScore})` });
  }
  return out;
}

/** 52주마다 (53주차, 105주차 …) 어워드 시상 */
export function yearEndAwards(s: GameState) {
  if (s.currentWeek <= 1 || (s.currentWeek - 1) % AWARD_CONFIG.yearWeeks !== 0) return;
  const year = (s.currentWeek - 1) / AWARD_CONFIG.yearWeeks;
  if ((s.awards ?? []).some((a) => a.year === year)) return;
  const from = s.currentWeek - AWARD_CONFIG.yearWeeks;
  const entries = pickAwards(s, from, s.currentWeek - 1);
  s.awards = [...(s.awards ?? []), { year, week: s.currentWeek, entries }];
  if (!entries.length) return;

  const winners = new Set(entries.flatMap((e) => e.fighterIds));
  for (const id of winners) {
    const f = s.fighters[id];
    if (f) f.popularity = Math.min(100, f.popularity + AWARD_CONFIG.popularity);
  }
  s.promotion.prestige = Math.min(100, Math.round((s.promotion.prestige + AWARD_CONFIG.prestige) * 10) / 10);
  const body = entries.map((e) => `🏆 ${AWARD_KO[e.kind]}: ${e.summary}`).join('\n');
  const fighterOfYear = entries.find((e) => e.kind === 'FIGHTER');
  pushNews(s, {
    category: 'AWARDS',
    headline: `${s.promotion.shortName} ${year}년차 어워드 발표${fighterOfYear ? `… 올해의 파이터는 ${s.fighters[fighterOfYear.fighterIds[0]]?.nameKo}` : ''}`,
    body: `${body}\n\n수상 선수들은 인기도가 ${AWARD_CONFIG.popularity} 올랐고, 단체 평판도 ${AWARD_CONFIG.prestige} 상승했다.`,
    relatedFighterIds: [...winners],
    vars: { F: fighterOfYear ? (s.fighters[fighterOfYear.fighterIds[0]]?.nameKo ?? '') : '' },
  });
  pushInbox(s, {
    category: 'AWARDS',
    sender: '홍보팀',
    priority: 'NORMAL',
    title: `${year}년차 연말 어워드 결과`,
    body: `${body}\n\n수상 선수 인기도 +${AWARD_CONFIG.popularity}, 단체 평판 +${AWARD_CONFIG.prestige}.`,
    relatedFighterIds: [...winners],
  });
}
