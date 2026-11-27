/**
 * 서사 템플릿 (AI 미연결 시 Fallback).
 * /api/ai/media-day, /api/ai/commentary (4단계)가 AI 결과를 우선 쓰고,
 * API 키가 없거나 실패하면 여기 함수가 같은 타입(MediaDayResult, CommentaryResult)을 돌려줍니다.
 */
import type {
  Bout,
  CommentaryLine,
  CommentaryResult,
  Fighter,
  FightResult,
  MediaDayResult,
  Personality,
  PressConferenceLine,
  SocialPost,
} from '../types/game';
import { createRng, type Rng } from '../engine/rng';
import { fmtTime, josa } from '../engine/matchSimulator';

const TRASH: Record<Personality, string[]> = {
  TRASH_TALKER: [
    '{opp}? 솔직히 이름도 처음 들어봤어. 이번 주 끝나면 다들 잊을 거야.',
    '난 {opp}{을} 2라운드 안에 재워버린다. 시계 맞춰놔.',
    '{opp}의 경기 영상 봤는데 졸다 깼어. 팬들한테 미안할 정도야.',
    '내 얼굴이 이 단체 포스터야. {opp}{은} 그냥 내 하이라이트 영상 엑스트라지.',
  ],
  VILLAIN: [
    '{opp}, 케이지 문 닫히면 아무도 너 못 도와줘.',
    '야유해라. 너희 야유가 내 연료다. {opp}{은} 들것에 실려 나간다.',
    '규칙? 레퍼리 말리기 전까지 계속 때릴 거다.',
    '{opp}의 가족들은 그날 TV 끄는 게 좋을 거다.',
  ],
  GENTLEMAN: [
    '{opp}{은} 훌륭한 선수입니다. 그래서 더 철저히 준비했습니다.',
    '말보다는 케이지 안에서 보여드리겠습니다.',
    '{opp} 선수의 도발은 신경 쓰지 않습니다. 저는 제 할 일만 합니다.',
    '팬 여러분께 좋은 경기 약속드립니다. 결과는 그날 확인하시죠.',
  ],
  VETERAN: [
    '이 바닥에서 {opp} 같은 선수 수십 명 봤다. 결과는 늘 같았지.',
    '젊은 친구가 기세가 좋네. 경험이 뭔지 알려주겠다.',
    '난 숫자 놀음엔 관심 없다. 5분, 5분, 또 5분. 버티는 놈이 이긴다.',
    '{opp}{은} 아직 진짜 깊은 물에 들어가 본 적이 없다.',
  ],
};

const CROSSOVER_LINES: Record<string, string[]> = {
  CROSSOVER_BOXING: ['MMA 선수들은 진짜 펀치가 뭔지 몰라. 내 주먹 한 방이면 끝이다.', '그라운드? 난 눕지 않는다. 그럴 일도 없다.'],
  CROSSOVER_WRESTLING: ['내 태클은 누구도 막지 못했다. 올림픽에서도, 여기서도.', '타격? 상대가 바닥에 누워 있으면 타격은 필요 없다.'],
};

const HEAT: Record<Personality, number> = { TRASH_TALKER: 6, VILLAIN: 5, GENTLEMAN: 1, VETERAN: 2 };

const fill = (t: string, opp: string) =>
  t
    .replace(/\{opp\}\{을\}/g, josa(opp, '을/를'))
    .replace(/\{opp\}\{은\}/g, josa(opp, '은/는'))
    .replace(/\{opp\}/g, opp);

const handle = (rng: Rng) => rng.pick(['mma_daily', 'cage_kim', 'octagon_nerd', 'ko_hunter', 'gnp_lover', 'fightpick_lee', 'subartist', 'ufa_ultras', 'jab_jab_cross', 'ringside_park']) + rng.int(1, 99);

function post(rng: Rng, id: string, text: string, sentiment: SocialPost['sentiment'], authorType: SocialPost['authorType'] = 'FAN'): SocialPost {
  return { id, platform: rng.pick(['X', 'X', 'INSTAGRAM', 'FORUM'] as const), authorHandle: `@${handle(rng)}`, authorType, text, likes: rng.int(40, 9000), sentiment };
}

/** 미디어데이 템플릿: 메인·코메인 선수의 성격과 라이벌 관계로 설전과 SNS 반응 생성 */
export function templateMediaDay(bouts: Bout[], fighters: Record<string, Fighter>, seed: number): MediaDayResult {
  const rng = createRng(seed);
  const press: PressConferenceLine[] = [];
  const social: SocialPost[] = [];
  let heat = 0;
  const featured = bouts.filter((b) => b.slot !== 'UNDERCARD' && b.status !== 'CANCELLED');

  press.push({ speakerId: 'HOST', text: '지금부터 공식 기자회견을 시작하겠습니다. 먼저 메인 이벤트 선수들의 각오를 들어보겠습니다.' });
  for (const b of featured) {
    const a = fighters[b.fighterAId];
    const c = fighters[b.fighterBId];
    const rivalry = Math.max(a.rivalries[c.id] ?? 0, c.rivalries[a.id] ?? 0);
    for (const [x, y] of [[a, c], [c, a]] as const) {
      const pool = [...TRASH[x.personality], ...(CROSSOVER_LINES[x.origin] ?? [])];
      // 쇼맨십·공격성이 높을수록 설전 화제성 (→ 엔진이 계산하는 Hype 보너스)
      const lineHeat = Math.max(0, HEAT[x.personality] + rivalry / 25 + rng.float(0, 2) + (x.stats.mental.showmanship - 10) * 0.3 + (x.stats.mental.aggression - 10) * 0.1);
      press.push({ speakerId: x.id, text: fill(rng.pick(pool), y.nameKo), heat: Math.round(lineHeat * 10) / 10 });
      heat += lineHeat * (b.slot === 'MAIN_EVENT' ? 1 : 0.6);
    }
    if (rivalry >= 60 || (HEAT[a.personality] + HEAT[c.personality] >= 10 && rng.chance(0.6))) {
      press.push({ speakerId: 'HOST', text: `(${a.nameKo}와 ${c.nameKo}가 이마를 맞대고 대치, 경호원들이 급히 떼어놓습니다)`, heat: 4 });
      heat += 4;
      social.push(post(rng, `sp${social.length}`, `${a.nameKo} vs ${c.nameKo} 페이스오프 미쳤다 ㅋㅋㅋ 이건 무조건 본다`, 'POSITIVE'));
    }
    social.push(post(rng, `sp${social.length}`, `${a.nameKo} ${rng.pick(['KO승', '판정승', '서브미션승'])} 예상합니다. ${c.nameKo}는 이번엔 어렵다`, 'NEUTRAL'));
    social.push(post(rng, `sp${social.length}`, `${josa(c.nameKo, '이/가')} 이긴다에 한 표. 다들 ${josa(a.nameKo, '을/를')} 과대평가함`, 'NEUTRAL'));
  }
  press.push({ speakerId: 'PROMOTER', text: '이번 대회는 올해 최고의 카드가 될 겁니다. 경기장에서 뵙겠습니다.' });
  social.push(post(rng, `sp${social.length}`, heat > 20 ? '기자회견 수위 실화냐… PPV 바로 결제함' : '기자회견은 좀 밋밋했지만 경기는 기대된다', heat > 20 ? 'POSITIVE' : 'NEUTRAL', 'JOURNALIST'));

  const hypeBonus = Math.max(5, Math.min(25, Math.round(5 + heat * 0.5)));
  const main = featured[0];
  const headline = main
    ? `${fighters[main.fighterAId].nameKo} vs ${fighters[main.fighterBId].nameKo}, 기자회견부터 ${hypeBonus >= 18 ? '폭발' : hypeBonus >= 11 ? '신경전' : '조용한 각오'}`
    : '미디어데이 종료';
  return { pressConference: press, socialPosts: social, hypeBonus, headline, source: 'TEMPLATE' };
}

/** 경기 중계 템플릿: 엔진 키 모먼트를 해설 문장과 팬 반응으로 변환 */
export function templateCommentary(bout: Bout, result: FightResult, fighters: Record<string, Fighter>): CommentaryResult {
  const rng = createRng(result.seed ^ 0x5eed);
  const lines: CommentaryLine[] = [];
  const a = fighters[bout.fighterAId];
  const b = fighters[bout.fighterBId];
  lines.push({
    round: 1,
    elapsedSec: 0,
    speaker: 'PLAY_BY_PLAY',
    text: `${bout.isTitleFight ? '라이트급 타이틀전! ' : ''}${a.nameKo}(${a.record.wins}-${a.record.losses}) 대 ${b.nameKo}(${b.record.wins}-${b.record.losses}), ${bout.rounds}라운드 경기 시작합니다!`,
  });

  for (const m of result.keyMoments) {
    const who = fighters[m.fighterId]?.nameKo ?? '';
    switch (m.type) {
      case 'KNOCKDOWN':
        lines.push({ round: m.round, elapsedSec: m.elapsedSec, speaker: 'PLAY_BY_PLAY', text: `다운! 다운입니다! ${m.description}!` });
        lines.push({ round: m.round, elapsedSec: m.elapsedSec, speaker: 'COLOR', text: rng.pick(['저건 정타였어요. 다리가 풀렸습니다.', '타이밍이 완벽했습니다!', '버틸 수 있을까요? 위험합니다!']) });
        break;
      case 'SUBMISSION_DANGER':
        lines.push({ round: m.round, elapsedSec: m.elapsedSec, speaker: 'PLAY_BY_PLAY', text: `${m.description}! 관중들이 일어납니다!` });
        break;
      case 'BIG_STRIKE':
        if (rng.chance(0.6)) lines.push({ round: m.round, elapsedSec: m.elapsedSec, speaker: 'PLAY_BY_PLAY', text: `${m.description}!` });
        break;
      case 'TAKEDOWN':
        if (rng.chance(0.5)) lines.push({ round: m.round, elapsedSec: m.elapsedSec, speaker: 'COLOR', text: `${m.description}. ${who}의 레슬링이 통하고 있어요.` });
        break;
      case 'ROUND_END':
        lines.push({ round: m.round, elapsedSec: 300, speaker: 'COLOR', text: m.description });
        break;
      case 'COMEBACK':
        lines.push({ round: m.round, elapsedSec: m.elapsedSec, speaker: 'COLOR', text: `믿을 수 없는 역전극! ${m.description}` });
        break;
      case 'FINISH':
        lines.push({ round: m.round, elapsedSec: m.elapsedSec, speaker: 'PLAY_BY_PLAY', text: result.method === 'DECISION' || result.method === 'DRAW' ? m.description : `끝났습니다!!! ${m.description}!` });
        break;
    }
  }

  const social: SocialPost[] = [];
  const winner = result.winnerId ? fighters[result.winnerId] : null;
  const loser = result.loserId ? fighters[result.loserId] : null;
  let callout: CommentaryResult['callout'];
  if (winner && loser) {
    const finish = result.method === 'KO_TKO' || result.method === 'SUBMISSION';
    social.push(post(rng, 'c0', finish ? `${winner.nameKo} 미쳤다!!! ${result.methodDetail} 실화냐` : `${winner.nameKo} 판정승… ${result.decisionType === 'SPLIT' ? '솔직히 판정 논란 있을 듯' : '깔끔했다'}`, 'POSITIVE'));
    social.push(post(rng, 'c1', loser.origin !== 'HOMEGROWN' && loser.record.losses === 0 ? `${loser.nameKo} 거품 꺼졌네. 비싼 돈 주고 데려온 거 맞음?` : `${loser.nameKo} 수고했다. 다음엔 더 잘할 거야`, loser.origin !== 'HOMEGROWN' ? 'NEGATIVE' : 'NEUTRAL'));
    if (result.qualityScore >= 80) social.push(post(rng, 'c2', '올해의 경기 후보 아님? 둘 다 보너스 받아야 함', 'POSITIVE', 'JOURNALIST'));
    if (result.qualityScore <= 40) social.push(post(rng, 'c3', '돈 아깝다… 15분 동안 껴안고만 있었네', 'NEGATIVE'));

    // 옥타곤 인터뷰 & 콜아웃: 자신보다 높은 랭커 또는 라이벌
    const rivals = Object.entries(winner.rivalries).sort((x, y) => y[1] - x[1]).map(([id]) => fighters[id]).filter((f) => f && f.id !== loser.id && f.status === 'ACTIVE');
    const target = rivals[0] ?? Object.values(fighters).find((f) => f.rank !== null && f.id !== winner.id && f.id !== loser.id && (winner.rank === null || (f.rank ?? 99) < winner.rank));
    const interview =
      winner.personality === 'GENTLEMAN'
        ? `${josa(loser.nameKo, '은/는')} 강했습니다. 응원해주신 팬들께 감사드립니다.`
        : winner.personality === 'VETERAN'
          ? '아직 은퇴할 생각 없습니다. 한 경기씩 가겠습니다.'
          : '내가 말했지? 이게 나다!';
    lines.push({ round: result.endRound, elapsedSec: result.endTimeSec, speaker: 'OCTAGON_INTERVIEW', text: `${winner.nameKo}: "${interview}"` });
    if (target && winner.personality !== 'GENTLEMAN') {
      const text = `${target.nameKo}! 다음은 너다. 도망치지 마라!`;
      callout = { fighterId: winner.id, targetId: target.id, text };
      lines.push({ round: result.endRound, elapsedSec: result.endTimeSec, speaker: 'OCTAGON_INTERVIEW', text: `${winner.nameKo}: "${text}"` });
    }
  } else {
    social.push(post(rng, 'c0', '무승부라니… 재대결 가자', 'NEUTRAL'));
  }

  return { lines, socialPosts: social, callout, source: 'TEMPLATE' };
}

export const resultLabel = (r: FightResult) =>
  r.method === 'KO_TKO'
    ? `KO/TKO (${r.methodDetail})`
    : r.method === 'SUBMISSION'
      ? `서브미션 (${r.methodDetail})`
      : r.method === 'DECISION'
        ? `판정 (${r.decisionType === 'UNANIMOUS' ? '만장일치' : r.decisionType === 'SPLIT' ? '스플릿' : '다수'})`
        : '무승부';

export const resultTime = (r: FightResult) => `${r.endRound}R ${fmtTime(r.endTimeSec)}`;
