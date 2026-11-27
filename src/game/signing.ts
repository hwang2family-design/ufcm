/**
 * FA 스카우팅 & 영입
 */
import type { GameState, ID } from '../types/game';
import { addLedger, clone, pushInbox, signedFighters, usd } from './core';

export function scoutFighter(state: GameState, fighterId: ID): GameState {
  const f = state.fighters[fighterId];
  if (!f || f.scouting.isScouted) return state;
  if (state.promotion.funds < f.scouting.scoutingCost) throw new Error('스카우팅 비용이 부족합니다');
  const s = clone(state);
  const target = s.fighters[fighterId];
  addLedger(s, 'SCOUTING', -target.scouting.scoutingCost, `${target.nameKo} 스카우팅`, target.id);
  const revealed = target.scouting.hiddenStats.map((k) => `${k} ${target.stats[k]}`).join(', ');
  target.scouting = { ...target.scouting, isScouted: true, hiddenStats: [] };
  pushInbox(s, {
    category: 'FA_NEWS',
    sender: '스카우팅 팀장',
    priority: 'NORMAL',
    title: `스카우팅 리포트: ${target.nameKo}`,
    body: `숨겨져 있던 능력치를 확인했습니다: ${revealed}.\n${weaknessNote(target.stats.wrestling, target.stats.grappling, target.stats.chin)}`,
    relatedFighterIds: [target.id],
  });
  return s;
}

function weaknessNote(wrestling: number, grappling: number, chin: number): string {
  if (wrestling < 30 || grappling < 30) return '그라운드 대응은 거의 백지 수준입니다. 레슬러나 주짓떼로와 붙이면 대참사가 날 수 있습니다.';
  if (chin < 60) return '맷집이 약합니다. 강타자와의 정면 승부는 피하는 게 좋습니다.';
  return '특별한 약점은 보이지 않습니다.';
}

/** 영입: 서명 보너스 지급, 랭킹 외(NR)로 합류. 타 단체 챔피언 영입 시 기존 랭커 불만 발생 */
export function signFighter(state: GameState, fighterId: ID): GameState {
  const f = state.fighters[fighterId];
  if (!f || f.status !== 'FREE_AGENT') throw new Error('FA 선수가 아닙니다');
  if (state.promotion.funds < f.contract.signingBonus) throw new Error(`서명 보너스 ${usd(f.contract.signingBonus)}가 부족합니다`);
  const s = clone(state);
  const target = s.fighters[fighterId];
  addLedger(s, 'SIGNING_BONUS', -target.contract.signingBonus, `${target.nameKo} 영입 서명 보너스`, target.id);
  target.status = 'ACTIVE';
  target.rank = null;
  target.morale = Math.min(100, target.morale + 10);
  s.freeAgentIds = s.freeAgentIds.filter((id) => id !== fighterId);

  pushInbox(s, {
    category: 'FA_NEWS',
    sender: '홍보팀',
    priority: 'NORMAL',
    title: `[속보] ${target.nameKo} 전격 영입!`,
    body: `${target.externalCareer?.title ?? target.nickname} ${target.nameKo}가 ${s.promotion.shortName}와 ${target.contract.fightsRemaining}경기 계약을 맺었습니다.\n파이트머니 ${usd(target.contract.fightMoney)}, 승리 수당 ${usd(target.contract.winBonus)}${target.contract.ppvSharePercent ? `, PPV 러닝개런티 ${target.contract.ppvSharePercent}%` : ''}.`,
    relatedFighterIds: [target.id],
  });

  if (target.origin === 'RIVAL_MMA' || target.origin.startsWith('CROSSOVER')) {
    const complainer = signedFighters(s)
      .filter((x) => x.rank !== null && x.rank >= 1 && x.rank <= 5 && x.personality !== 'GENTLEMAN')
      .sort((a, b) => a.rank! - b.rank!)[0];
    if (complainer) {
      pushInbox(s, {
        category: 'ROSTER_UNREST',
        sender: `${complainer.nameKo} 측 에이전트`,
        priority: 'URGENT',
        title: `${complainer.nameKo}: "외부 선수만 대우받는다" 불만 표출`,
        body: `${complainer.nameKo}(${complainer.rank}위)가 SNS에 "${target.nameKo}는 한 경기도 안 뛰었는데 나보다 몇 배를 받는다"며 공개적으로 불만을 터뜨렸습니다. 어떻게 대응할까요?`,
        relatedFighterIds: [complainer.id, target.id],
        expiresWeek: s.currentWeek + 2,
        choices: [
          {
            id: 'raise',
            label: '파이트머니 20% 인상',
            description: '돈으로 달랩니다. 사기가 크게 오릅니다.',
            effects: [
              { type: 'CONTRACT', fighterId: complainer.id, changes: { fightMoney: Math.round(complainer.contract.fightMoney * 1.2) } },
              { type: 'MORALE', fighterId: complainer.id, amount: 20 },
            ],
          },
          {
            id: 'feud',
            label: '"그럼 직접 붙어서 증명해라"',
            description: '두 선수 사이에 라이벌 관계가 생깁니다. 대진을 잡으면 흥행 카드가 됩니다.',
            effects: [
              { type: 'RIVALRY', fighterId: complainer.id, targetId: target.id, amount: 45 },
              { type: 'MORALE', fighterId: complainer.id, amount: 5 },
            ],
          },
          {
            id: 'ignore',
            label: '무시한다',
            description: '사기가 떨어집니다.',
            effects: [{ type: 'MORALE', fighterId: complainer.id, amount: -15 }],
          },
        ],
      });
    }
  }
  return s;
}
