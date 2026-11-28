/**
 * MMA 뉴스 기사 (가상 MMA 전문 매체 스타일)
 * 대회 결과, 타이틀 교체, 옥타곤 콜아웃, FA 스타 영입, 부상·계체 실패, 연말 어워드 때 자동 생성되고
 * 팬 베스트 댓글 2~3개가 붙습니다. 매체·댓글 작성자는 모두 가상입니다.
 */
import type { Bout, FightEvent, Fighter, GameState, ID, NewsArticle, NewsCategory, NewsComment } from '../types/game';
import type { Rng } from '../engine/rng';
import { josa } from '../engine/matchSimulator';
import { newId, rankLabel, recordText, weekRng } from './core';

/** 이름 뒤 조사만 (괄호가 끼어도 이름 기준으로) */
const pp = (name: string, pair: Parameters<typeof josa>[1]) => josa(name, pair).slice(name.length);
/** "이름(#3)가" → "이름(#3)이" 처럼 이름 받침 기준 조사 */
const withRank = (f: Fighter, pair: Parameters<typeof josa>[1]) => `${f.nameKo}(${rankLabel(f.rank)})${pp(f.nameKo, pair)}`;

export const NEWS_CATEGORY_KO: Record<NewsCategory, string> = {
  EVENT_RESULT: '대회 결과',
  TITLE: '타이틀',
  CALLOUT: '콜아웃',
  SIGNING: '영입',
  INJURY: '부상',
  WEIGHT_MISS: '계체',
  AWARDS: '어워드',
  BUSINESS: '비즈니스',
  RETIREMENT: '은퇴',
  PROGRAM: '컨텐더 / TUF',
  BONUS: '보너스',
};

const OUTLETS: Record<NewsCategory, string[]> = {
  EVENT_RESULT: ['옥타곤 데일리', '케이지사이드 프레스', '파이트 펄스'],
  TITLE: ['옥타곤 데일리', '파이트 펄스', '풀마운트 뉴스'],
  CALLOUT: ['풀마운트 뉴스', '파이트 펄스', '그라운드앤파운드 리포트'],
  SIGNING: ['케이지사이드 프레스', '풀마운트 뉴스', '옥타곤 데일리'],
  INJURY: ['그라운드앤파운드 리포트', '케이지사이드 프레스'],
  WEIGHT_MISS: ['그라운드앤파운드 리포트', '파이트 펄스'],
  AWARDS: ['옥타곤 데일리', '케이지사이드 프레스'],
  BUSINESS: ['케이지사이드 프레스', '옥타곤 데일리'],
  RETIREMENT: ['옥타곤 데일리', '풀마운트 뉴스', '케이지사이드 프레스'],
  PROGRAM: ['파이트 펄스', '그라운드앤파운드 리포트', '풀마운트 뉴스'],
  BONUS: ['옥타곤 데일리', '파이트 펄스'],
};

const HANDLES = ['카프킥장인', '새벽3시직관러', '서브미션요정', 'KO헌터_99', '옥타곤고인물', '레슬링은과학', '주짓수흰띠', '저지들뭐함', '잽잽크로스', '링사이드박씨', '파이트픽장인', '그라운드앤파운더', '타격가만세', '케이지울트라스'];

/** 댓글 템플릿: {W} 승자, {L} 패자, {A}/{B} 두 선수, {F} 주인공 */
const COMMENTS: Record<NewsCategory, string[]> = {
  EVENT_RESULT: [
    '{W} 오늘 진짜 미쳤다 ㄷㄷ 다음 경기 무조건 본다',
    '{L} 아직 안 끝났다. 휴식하고 돌아와라',
    '메인 카드 꿀잼이었음. 돈값 했다',
    '프릴림부터 본 사람만 아는 그 맛',
    '{W} 저 기세면 타이틀까지 금방이다',
    '저지 채점 이해 안 되는 사람 나만 있냐',
  ],
  TITLE: ['새 시대 개막! {W} 챔피언 축하합니다', '{L} 재대결 각이다. 이대로 못 끝내지', '벨트가 주인 찾아갔다', '{W} 방어전 상대 누가 될지 벌써 궁금함', '이 체급 역대급 시대 열렸다'],
  CALLOUT: ['{A} vs {B} 이거 성사되면 PPV 무조건 산다', '{A} 입만 살았다에 한 표', '대표님 이거 안 잡으면 직무유기임', '{B} 반응 기다리는 중 ㅋㅋ', '이 매치 성사되면 메인 이벤트급이지'],
  SIGNING: ['{F} 영입 실화냐 ㄷㄷ', '{F} 데뷔전 상대 누구일지 벌써 기대됨', '돈 많이 썼네. 이제 흥행으로 뽑아내야 함', '{F} 그라운드 가면 어떻게 될지 궁금함', '단체가 진심이구나'],
  INJURY: ['{F} 빠른 쾌유를 빕니다', '대회 카드 또 바뀌네… 매치메이커 고생한다', '대체 선수 누구 나오냐', '부상 너무 잦은 거 아님?'],
  WEIGHT_MISS: ['{F} 프로 맞냐 계체를 놓치다니', '상대 선수만 불쌍하다', '감량 관리 좀 하자…', '캐치웨이트라도 경기는 했으면'],
  AWARDS: ['{F} 올해의 파이터 인정합니다', '올해의 명경기는 진짜 두 번 봐도 소름', '내년엔 누가 받을지 벌써 기대됨', '수상자 전원 납득 가능'],
  BUSINESS: ['단체 커지는 거 보기 좋다', '티켓값만 좀 내려주세요', '이 정도면 메이저 단체 다 됐다'],
  RETIREMENT: ['{F} 그동안 고마웠습니다. 레전드', '{F} 하이라이트 모음 다시 보러 간다', '은퇴는 번복하라고 있는 거 아님?', '박수 칠 때 떠나는 게 멋있다', '{F} 없는 옥타곤 상상이 안 됨'],
  PROGRAM: ['{A} 저 친구 물건이다', '{B} 팀 분위기 살벌하네 ㅋㅋ', '이번 시즌 역대급 재미', '계약 따낸 선수들 데뷔전 기대된다', '코치 맞대결 빨리 보고 싶다', '등용문 출신이 챔피언 먹는 날이 온다'],
  BONUS: ['{F} 보너스 받을 자격 충분', '오늘 밤 명경기 인정', '대표님 지갑 여는 거 보기 좋다', '{F} 오늘 미쳤다 ㄷㄷ'],
};

function fill(text: string, vars: Record<string, string>) {
  return text.replace(/\{(\w)\}/g, (_, k: string) => vars[k] ?? '');
}

function makeComments(rng: Rng, category: NewsCategory, vars: Record<string, string>, count = rng.int(2, 3)): NewsComment[] {
  const pool = COMMENTS[category].filter((c) => [...c.matchAll(/\{(\w)\}/g)].every((m) => vars[m[1]]));
  const picked: string[] = [];
  for (let i = 0; i < count && pool.length; i++) picked.push(pool.splice(rng.int(0, pool.length - 1), 1)[0]);
  const handles = [...HANDLES];
  return picked
    .map((text) => ({ author: `@${handles.splice(rng.int(0, handles.length - 1), 1)[0]}`, text: fill(text, vars), likes: rng.int(40, 2400) }))
    .sort((a, b) => b.likes - a.likes);
}

/** 기사 추가 (최신순, 최대 300개 보관) */
export function pushNews(
  s: GameState,
  a: { category: NewsCategory; headline: string; body: string; relatedFighterIds: ID[]; relatedEventId?: ID; vars?: Record<string, string> },
): NewsArticle {
  s.news ??= [];
  const id = newId(s, 'news');
  const rng = weekRng(s, `news:${id}`);
  const article: NewsArticle = {
    id,
    week: s.currentWeek,
    category: a.category,
    outlet: rng.pick(OUTLETS[a.category]),
    headline: a.headline,
    body: a.body,
    relatedFighterIds: a.relatedFighterIds,
    ...(a.relatedEventId ? { relatedEventId: a.relatedEventId } : {}),
    comments: makeComments(rng, a.category, a.vars ?? {}),
    isRead: false,
  };
  s.news.unshift(article);
  if (s.news.length > 300) s.news.length = 300;
  return article;
}

const prelimLine = (n: number, fin: number) => (fin === 0 ? `프릴림 ${n}경기는 모두 판정까지 갔다.\n` : fin === n ? `프릴림 ${n}경기가 모두 피니시로 끝났다.\n` : `프릴림 ${n}경기 중 ${fin}경기가 피니시로 끝났다.\n`);

const methodKo = (b: Bout) => {
  const r = b.result!;
  const t = `${r.endRound}R ${Math.floor(r.endTimeSec / 60)}:${String(r.endTimeSec % 60).padStart(2, '0')}`;
  if (r.method === 'KO_TKO') return `${t} KO/TKO${r.methodDetail ? ` (${r.methodDetail})` : ''}`;
  if (r.method === 'SUBMISSION') return `${t} 서브미션${r.methodDetail ? ` (${r.methodDetail})` : ''}`;
  if (r.method === 'DECISION') return `${r.decisionType === 'SPLIT' ? '스플릿' : r.decisionType === 'MAJORITY' ? '다수' : '만장일치'} 판정`;
  if (r.method === 'DRAW') return '무승부';
  return '노 콘테스트';
};

/**
 * 대회 종료 기사: 대회 결과 1건 + 타이틀 교체 1건 + 콜아웃(메인 카드) 최대 2건
 * before = 대회 전 선수 상태 (타이틀 교체·이변 판단용)
 */
export function newsAfterEvent(s: GameState, ev: FightEvent, before: Record<ID, Fighter>) {
  const done = ev.bouts.filter((b) => b.result).sort((a, b) => a.order - b.order);
  if (!done.length) return;
  const main = done[0];
  const name = (id: ID) => s.fighters[id]?.nameKo ?? id;
  const r = main.result!;
  const w = r.winnerId ? name(r.winnerId) : null;
  const l = r.loserId ? name(r.loserId) : null;
  const fotn = done.find((b) => b.result!.isFightOfTheNight);
  const finishes = done.filter((b) => b.result!.method === 'KO_TKO' || b.result!.method === 'SUBMISSION').length;
  const lines = done
    .filter((b) => b.slot !== 'PRELIM')
    .map((b) => `• ${b.result!.winnerId ? `${name(b.result!.winnerId)} def. ${name(b.result!.loserId!)}` : `${name(b.fighterAId)} vs ${name(b.fighterBId)}`} — ${methodKo(b)}`);
  const prelims = done.filter((b) => b.slot === 'PRELIM');
  const headline = w
    ? r.method === 'DECISION'
      ? `${ev.name}: ${w}, ${l} 상대로 ${methodKo(main)} 승리`
      : `${ev.name}: ${w}, ${l} ${r.method === 'KO_TKO' ? '때려눕혔다' : '탭 받아냈다'}… ${r.endRound}라운드 피니시`
    : `${ev.name}: 메인 이벤트 ${methodKo(main)}`;
  pushNews(s, {
    category: 'EVENT_RESULT',
    headline,
    body:
      `${ev.name} 메인 카드 결과\n${lines.join('\n')}\n\n` +
      (prelims.length ? prelimLine(prelims.length, prelims.filter((b) => b.result!.method === 'KO_TKO' || b.result!.method === 'SUBMISSION').length) : '') +
      `이날 전체 ${done.length}경기 중 피니시는 ${finishes}번.` +
      (fotn ? ` 파이트 오브 더 나이트는 ${name(fotn.fighterAId)} vs ${name(fotn.fighterBId)} (퀄리티 ${fotn.result!.qualityScore}).` : '') +
      (ev.financials ? `\n관중 ${ev.financials.revenue.ticketsSold.toLocaleString('en-US')}명이 현장을 찾았다.` : ''),
    relatedFighterIds: [main.fighterAId, main.fighterBId],
    relatedEventId: ev.id,
    vars: { W: w ?? name(main.fighterAId), L: l ?? name(main.fighterBId) },
  });

  // 타이틀 교체 / 방어
  // 슈퍼파이트는 weightClass.ts applySuperfightResult가 따로 기사화
  for (const title of done.filter((b) => b.isTitleFight && !b.isSuperfight && b.result!.winnerId)) {
    const winner = title.result!.winnerId!;
    const loser = title.result!.loserId!;
    const div = title.weightClass ?? before[winner]?.weightClass ?? 'LIGHTWEIGHT';
    const divKo = ({ FEATHERWEIGHT: '페더급', LIGHTWEIGHT: '라이트급', WELTERWEIGHT: '웰터급' } as const)[div];
    const changed = !((before[winner]?.titles ?? []).includes(div) || (before[winner]?.rank === 0 && before[winner]?.weightClass === div));
    pushNews(s, {
      category: 'TITLE',
      headline: changed ? `[새 챔피언] ${josa(name(winner), '이/가')} 벨트를 빼앗았다… ${name(loser)} 왕좌에서 내려와` : `${name(winner)}, 타이틀 방어 성공… ${josa(name(loser), '을/를')} ${methodKo(title)}로 제압`,
      body: changed
        ? `${ev.name}에서 ${josa(name(winner), '이/가')} 챔피언 ${josa(name(loser), '을/를')} ${methodKo(title)}로 꺾고 ${divKo} 정상에 올랐다. 전적은 ${recordText(s.fighters[winner])}. 업계는 벌써 즉시 재대결 여부에 주목하고 있다.`
        : `${divKo} 챔피언 ${josa(name(winner), '이/가')} ${ev.name} 메인 이벤트에서 도전자 ${josa(name(loser), '을/를')} 상대로 벨트를 지켰다. 다음 도전자 후보로는 랭킹 상위권이 거론된다.`,
      relatedFighterIds: [winner, loser],
      relatedEventId: ev.id,
      vars: { W: name(winner), L: name(loser) },
    });
  }

  // 옥타곤 콜아웃 (메인 카드, 최대 2건)
  for (const b of done.filter((x) => x.slot !== 'PRELIM' && x.commentary?.callout).slice(0, 2)) {
    const c = b.commentary!.callout!;
    const caller = s.fighters[c.fighterId];
    const target = s.fighters[c.targetId];
    if (!caller || !target) continue;
    pushNews(s, {
      category: 'CALLOUT',
      headline: `${caller.nameKo}, 승리 직후 ${target.nameKo} 지목 "${c.text.length > 28 ? `${c.text.slice(0, 28)}…` : c.text}"`,
      body: `${ev.name}에서 승리한 ${withRank(caller, '이/가')} 옥타곤 인터뷰에서 ${withRank(target, '을/를')} 공개 지목했다.\n"${c.text}"\n두 선수는 아직 맞붙은 적이 없어 성사 여부에 관심이 쏠린다.`,
      relatedFighterIds: [caller.id, target.id],
      relatedEventId: ev.id,
      vars: { A: caller.nameKo, B: target.nameKo },
    });
  }
}

/** FA 스타 영입 기사 (인기 60+ 또는 타 단체·크로스오버 출신) */
export function newsSigning(s: GameState, f: Fighter) {
  if (f.popularity < 60 && f.origin === 'HOMEGROWN') return;
  const career = f.externalCareer?.title;
  pushNews(s, {
    category: 'SIGNING',
    headline: `[단독] ${s.promotion.shortName}, ${career ? `${career} ` : ''}${f.nameKo} 영입 확정`,
    body:
      `${s.promotion.shortName}가 ${f.nameKo}("${f.nickname}", ${f.age}세, ${recordText(f)})와 ${f.contract.fightsRemaining}경기 계약을 맺었다.` +
      (f.origin.startsWith('CROSSOVER') ? ' 타 종목 출신이라 MMA 적응이 최대 변수로 꼽힌다.' : f.origin === 'RIVAL_MMA' ? ' 타 단체에서 검증된 선수라 즉시 랭킹 경쟁에 뛰어들 전망이다.' : '') +
      ` 업계 관계자는 "데뷔전 상대 선정이 흥행의 열쇠"라고 말했다.`,
    relatedFighterIds: [f.id],
    vars: { F: f.nameKo },
  });
}

/** 대회 주간 부상·계체 실패 기사 */
export function newsIncident(s: GameState, ev: FightEvent, f: Fighter, opponent: Fighter, type: 'INJURY' | 'MISSED_WEIGHT', description: string) {
  pushNews(s, {
    category: type === 'INJURY' ? 'INJURY' : 'WEIGHT_MISS',
    headline: type === 'INJURY' ? `[속보] ${f.nameKo}, ${josa(description, '으로/로')} ${ev.name} 이탈` : `${f.nameKo}, ${ev.name} 계체 실패… ${description}`,
    body:
      type === 'INJURY'
        ? `${ev.name}에서 ${josa(opponent.nameKo, '와/과')} 맞붙을 예정이던 ${josa(f.nameKo, '이/가')} 대회 주간 ${josa(description, '으로/로')} 출전이 불발됐다. 단체는 긴급 대체 선수를 물색 중이다.`
        : `${josa(f.nameKo, '이/가')} 공식 계체에서 ${description}했다. ${opponent.nameKo} 측의 수용 여부에 따라 캐치웨이트 경기 또는 대체 선수 투입이 결정된다.`,
    relatedFighterIds: [f.id, opponent.id],
    relatedEventId: ev.id,
    vars: { F: f.nameKo },
  });
}

/** SNS 공개 도발 기사 */
export function newsCallout(s: GameState, caller: Fighter, target: Fighter, quote: string) {
  pushNews(s, {
    category: 'CALLOUT',
    headline: `${caller.nameKo}, SNS로 ${target.nameKo} 공개 도발`,
    body: `${withRank(caller, '이/가')} SNS에 "${quote}"라는 글을 올리며 ${withRank(target, '을/를')} 겨냥했다. 두 선수는 아직 맞붙은 적이 없다.`,
    relatedFighterIds: [caller.id, target.id],
    vars: { A: caller.nameKo, B: target.nameKo },
  });
}

export const unreadNews = (s: Pick<GameState, 'news'>) => (s.news ?? []).filter((n) => !n.isRead).length;

export function markNewsRead(state: GameState, id: ID | 'ALL'): GameState {
  if (!(state.news ?? []).some((n) => !n.isRead && (id === 'ALL' || n.id === id))) return state;
  return { ...state, news: state.news.map((n) => (id === 'ALL' || n.id === id ? { ...n, isRead: true } : n)) };
}
