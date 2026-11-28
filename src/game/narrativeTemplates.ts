/**
 * 서사 템플릿 엔진 (템플릿 모드의 기본 텍스트, AI 실패 시 Fallback)
 *
 * 선수의 44개 세부 스탯·특성(traits)·출신(origin)·연승(streak)·라이벌 수치를 읽어 문장을 조립합니다.
 * - 상황별 문장 풀(복싱 챔피언의 그라운드 위기/KO, 레슬러의 압박/흔들림, 카프킥 누적, 1R 블리츠, 이변, 타이틀 교체 …)
 * - Phrasebook: 한 대회 안에서 같은 문장이 두 번 나오지 않도록 사용한 템플릿과 완성 문장을 기억
 * - 미디어데이는 프로모터 스탠스(PUSH_CHALLENGER / STIR_RIVALRY / RESPECT_TITLE / DAMAGE_CONTROL)에 따라 대화록·SNS·헤드라인이 달라짐
 */
import type {
  Bout,
  CommentaryLine,
  CommentaryResult,
  Fighter,
  FighterTrait,
  FightHistoryEntry,
  FightResult,
  MediaDayResult,
  MediaStance,
  Personality,
  PressConferenceLine,
  SocialPost,
  StatKey,
} from '../types/game';
import { createRng, type Rng } from '../engine/rng';
import { fmtTime, josa } from '../engine/matchSimulator';
import { getStat, overallRating, STAT_KO } from '../engine/stats';
import { pickCalloutTarget } from '../engine/matchHistory';

// ─────────────────────────────────────────────────────────────
// 문장 조립 도구
// ─────────────────────────────────────────────────────────────

type Vars = Record<string, string | number | undefined>;

const JOSA: Record<string, '이/가' | '을/를' | '은/는' | '와/과' | '으로/로'> = {
  이: '이/가',
  가: '이/가',
  을: '을/를',
  를: '을/를',
  은: '은/는',
  는: '은/는',
  와: '와/과',
  과: '와/과',
  로: '으로/로',
};

/** {X} → 값, {X:이} → 받침에 맞춘 조사까지 붙인 값 */
export function render(template: string, vars: Vars): string {
  return template.replace(/\{(\w+)(?::(이|가|을|를|은|는|와|과|로))?\}/g, (_, key: string, j?: string) => {
    const v = vars[key];
    if (v === undefined) return '';
    const str = String(v);
    return j ? josa(str, JOSA[j]) : str;
  });
}

/** 한 대회(또는 한 기자회견) 안에서 같은 문장이 반복되지 않게 고르는 도구 */
export class Phrasebook {
  private usedTemplates = new Set<string>();
  private usedTexts = new Set<string>();
  constructor(existingTexts: string[] = []) {
    for (const t of existingTexts) this.usedTexts.add(t);
  }
  /** 아직 안 쓴 템플릿 중에서 고름. 전부 썼으면 null (호출한 쪽이 생략하거나 다른 풀로 대체) */
  tryPick(rng: Rng, pool: readonly string[], vars: Vars): string | null {
    const fresh = pool.filter((t) => !this.usedTemplates.has(t) && !this.usedTexts.has(render(t, vars)));
    if (!fresh.length) return null;
    const t = rng.pick(fresh);
    const text = render(t, vars);
    this.usedTemplates.add(t);
    this.usedTexts.add(text);
    return text;
  }
  /** 이미 나온 문장인지 */
  seen(text: string): boolean {
    return this.usedTexts.has(text);
  }
  /** 여러 풀을 순서대로 시도하고, 다 썼으면 raw(엔진 원문)를 쓰되 그것도 나왔으면 생략(null) */
  fresh(rng: Rng, pools: ReadonlyArray<readonly string[]>, vars: Vars, raw?: string): string | null {
    for (const pool of pools) {
      const t = this.tryPick(rng, pool, vars);
      if (t) return t;
    }
    if (raw && !this.usedTexts.has(raw)) {
      this.usedTexts.add(raw);
      return raw;
    }
    return null;
  }
  /** tryPick과 같지만, 다 썼으면 아직 안 나온 완성 문장 → 그래도 없으면 아무거나 */
  pick(rng: Rng, pool: readonly string[], vars: Vars): string {
    const fresh = this.tryPick(rng, pool, vars);
    if (fresh) return fresh;
    const unseen = pool.map((t) => render(t, vars)).filter((t) => !this.usedTexts.has(t));
    const text = unseen.length ? rng.pick(unseen) : render(rng.pick(pool), vars);
    this.usedTexts.add(text);
    return text;
  }
}

const META_STATS = new Set<StatKey>(['weightCut', 'showmanship', 'naturalFitness']);
/** 선수의 최고 무기 (스탯 이름) */
function signature(f: Fighter): string {
  const all = (['boxing', 'combinations', 'kicking', 'bodyWork', 'clinchStriking', 'groundAndPound', 'punchPower', 'kickPower', 'headMovement', 'counterStriking',
    'takedownOffense', 'takedownDefense', 'chainWrestling', 'clinchControl', 'topControl', 'guardPassing', 'guardPlay', 'scrambling', 'submissionOffense',
    'cardio', 'chin', 'explosiveness', 'handSpeed', 'footwork', 'fightIQ', 'heart', 'killerInstinct'] as StatKey[]).filter((k) => !META_STATS.has(k));
  const best = all.reduce((a, b) => (getStat(f.stats, b) > getStat(f.stats, a) ? b : a));
  return STAT_KO[best];
}

const isBoxer = (f: Fighter) => f.origin === 'CROSSOVER_BOXING';
const isWrestlingChamp = (f: Fighter) => f.origin === 'CROSSOVER_WRESTLING';
const isWrestler = (f: Fighter) => isWrestlingChamp(f) || f.style === 'WRESTLER';
const has = (f: Fighter, t: FighterTrait) => f.traits.includes(t);
const rivalryOf = (a: Fighter, b: Fighter) => Math.max(a.rivalries[b.id] ?? 0, b.rivalries[a.id] ?? 0);
const rankText = (f: Fighter) => (f.rank === 0 ? '챔피언' : f.rank === null ? '랭킹 외' : `${f.rank}위`);

/** 경기 전 기준 언더독 승리였는지 (종합 평점 차이 또는 랭킹 차이) */
export function isUpset(w: Fighter, l: Fighter): boolean {
  if (l.rank === 0 && w.rank !== 0) return true;
  if (overallRating(l.stats) - overallRating(w.stats) >= 0.8) return true;
  if (l.rank !== null && (w.rank === null ? l.rank <= 10 : w.rank - l.rank >= 5)) return true;
  return false;
}

const HANDLES = ['mma_daily', 'cage_kim', 'octagon_nerd', 'ko_hunter', 'gnp_lover', 'fightpick_lee', 'subartist', 'cage_ultras', 'jab_jab_cross', 'ringside_park', 'calfkick_club', 'tapout_tom', 'judges_suck', 'mma_math', 'scorecard_choi'];
const JOURNALISTS = ['mma_insider_kr', 'fightdesk_news', 'cage_report', 'combat_weekly'];

function post(rng: Rng, id: string, text: string, sentiment: SocialPost['sentiment'], authorType: SocialPost['authorType'] = 'FAN'): SocialPost {
  const handle = authorType === 'JOURNALIST' ? rng.pick(JOURNALISTS) : `${rng.pick(HANDLES)}${rng.int(1, 99)}`;
  return { id, platform: rng.pick(['X', 'X', 'INSTAGRAM', 'FORUM'] as const), authorHandle: `@${handle}`, authorType, text, likes: rng.int(40, 9000), sentiment };
}

// ─────────────────────────────────────────────────────────────
// 미디어데이 문장 풀
// ─────────────────────────────────────────────────────────────

const TRASH: Record<Personality, string[]> = {
  TRASH_TALKER: [
    '{Y}? 솔직히 이름도 처음 들어봤어. 이번 주 끝나면 다들 잊을 거야.',
    '난 {Y:을} 2라운드 안에 재워버린다. 시계 맞춰놔.',
    '{Y}의 경기 영상 봤는데 졸다 깼어. 팬들한테 미안할 정도야.',
    '내 얼굴이 이 단체 포스터야. {Y:은} 그냥 내 하이라이트 영상 엑스트라지.',
    '{Y}, 기자회견 끝나고 사인해줄게. 그게 네가 나한테 받을 수 있는 유일한 거야.',
    '내 전적 봐. {Y} 같은 선수는 연습 상대로 쓰고 있어.',
  ],
  VILLAIN: [
    '{Y}, 케이지 문 닫히면 아무도 너 못 도와줘.',
    '야유해라. 너희 야유가 내 연료다. {Y:은} 들것에 실려 나간다.',
    '규칙? 레퍼리 말리기 전까지 계속 때릴 거다.',
    '{Y}의 가족들은 그날 TV 끄는 게 좋을 거다.',
    '난 이 스포츠의 악당이다. 그리고 악당이 이기는 날도 있지.',
  ],
  GENTLEMAN: [
    '{Y:은} 훌륭한 선수입니다. 그래서 더 철저히 준비했습니다.',
    '말보다는 케이지 안에서 보여드리겠습니다.',
    '{Y} 선수의 도발은 신경 쓰지 않습니다. 저는 제 할 일만 합니다.',
    '팬 여러분께 좋은 경기 약속드립니다. 결과는 그날 확인하시죠.',
    '캠프는 완벽했습니다. 어떤 상황이 와도 준비돼 있습니다.',
  ],
  VETERAN: [
    '이 바닥에서 {Y} 같은 선수 수십 명 봤다. 결과는 늘 같았지.',
    '젊은 친구가 기세가 좋네. 경험이 뭔지 알려주겠다.',
    '난 숫자 놀음엔 관심 없다. 5분, 5분, 또 5분. 버티는 놈이 이긴다.',
    '{Y:은} 아직 진짜 깊은 물에 들어가 본 적이 없다.',
    '케이지 경력만 {years}년이다. 긴장? 그런 건 오래전에 잊었다.',
  ],
};

const ORIGIN_LINES: Record<string, string[]> = {
  CROSSOVER_BOXING: [
    'MMA 선수들은 진짜 펀치가 뭔지 몰라. 내 주먹 한 방이면 끝이다.',
    '그라운드? 난 눕지 않는다. 그럴 일도 없다.',
    '{Y}의 태클? 들어오기 전에 턱에 꽂아주지.',
    '세계 챔피언 벨트를 두른 주먹이다. 4온스 글러브면 더 아플 거야.',
  ],
  CROSSOVER_WRESTLING: [
    '내 태클은 누구도 막지 못했다. 매트에서도, 여기서도.',
    '타격? 상대가 바닥에 누워 있으면 타격은 필요 없다.',
    '{Y}, 케이지 바닥 냄새 맡을 준비 해라.',
    '레슬링 세계 정상에 섰던 사람이다. 눕히는 건 숨 쉬는 것보다 쉽다.',
  ],
  RIVAL_MMA: ['다른 단체 챔피언이라고 무시하지 마라. 벨트는 어디서 따든 벨트다.', '여기 선수들이 얼마나 대단한지 직접 확인하러 왔다. 아직은 실망스럽네.'],
};

const TRAIT_MEDIA: Record<FighterTrait, string[]> = {
  CALF_KICK_SPECIALIST: ['{Y}, 다리 잘 챙겨와라. 집에 갈 때는 절뚝거리게 될 거다.', '첫 라운드엔 다리, 두 번째 라운드엔 끝. 그게 내 계획이다.'],
  PHONE_BOOTH_BRAWLER: ['도망 다니지 말고 가운데서 붙자, {Y}. 진짜 싸움 한번 하자고.', '난 맞으면 더 세게 때린다. {Y}, 각오해.'],
  FIRST_ROUND_BLITZ: ['1라운드 공 울리면 바로 끝내러 간다. 화장실 가지 마라.', '{Y:은} 2라운드 구경 못 한다.'],
  LEG_LOCK_HUNTER: ['{Y}, 그라운드 오면 무릎 조심해.', '다리 하나만 주면 된다. 그럼 경기 끝이다.'],
  LEVEL_CHANGE_OVERHAND: ['위로 올지 아래로 올지, {Y:은} 절대 못 맞춘다.', '오버핸드를 막으면 다리를 잡고, 다리를 막으면 턱을 친다.'],
  BRAWL_WHEN_TIRED: ['3라운드 가면 진짜 내가 나온다. 거기까지 버텨봐.', '지칠수록 위험한 게 나다.'],
  CLINCH_MAULER: ['케이지에 붙는 순간 {Y}의 체력은 바닥난다.', '펜스에 몰아넣고 15분 동안 갉아먹어 주지.'],
  COUNTER_SNIPER: ['먼저 들어와 봐, {Y}. 그게 네 실수가 될 거다.', '{Y}의 공격 패턴은 다 읽었다. 들어오는 순간 끝이다.'],
};

const STREAK_MEDIA = ['{n}연승 중이다. 이번에도 다를 거 없다.', '최근 {n}경기 다 이겼다. {Y:은} {n1}번째 희생자일 뿐이다.'];
const SLUMP_MEDIA = ['연패? 오늘 끊는다. 다들 지켜봐라.', '최근 결과가 안 좋았던 건 안다. 그래서 더 독하게 준비했다.'];
const RIVAL_MEDIA = ['{Y}, 너랑은 개인적인 감정이 있다. 그날 다 풀자.', '{Y}의 얼굴 보는 것도 지겹다. 한 번에 끝내주지.', '지난번 일 잊지 않았다, {Y}.'];

const STANCE_HOST: Record<MediaStance, string[]> = {
  PUSH_CHALLENGER: ['오늘 기자회견의 주인공은 도전자입니다. {D} 선수에게 먼저 마이크를 넘기겠습니다.', '모두가 묻고 있습니다. {D:이} 이번에 판을 뒤집을 수 있을까요? 기자회견 시작합니다.'],
  STIR_RIVALRY: ['오늘은 거침없는 질문으로 시작하겠습니다. {A} 선수, {B} 선수에 대해 솔직하게 말씀해 주시죠.', '두 선수, 오늘은 하고 싶은 말 다 하셔도 됩니다. 기자회견 시작합니다.'],
  RESPECT_TITLE: ['체급의 정점을 가리는 자리입니다. 두 선수에게 경의를 표하며 기자회견을 시작합니다.', '전통과 명예가 걸린 경기, 공식 기자회견을 시작하겠습니다.'],
  DAMAGE_CONTROL: ['최근 대진 변경으로 걱정하신 팬들께 먼저 상황을 설명드리겠습니다.', '여러 변수가 있었지만, 이번 대회는 예정대로 열립니다. 기자회견 시작하겠습니다.'],
};

const STANCE_PROMOTER: Record<MediaStance, string[]> = {
  PUSH_CHALLENGER: ['{D:은} 이 체급의 미래입니다. 이번 주말, 새로운 스타가 탄생할 겁니다.', '{C}도 긴장해야 할 겁니다. {D}의 기세는 진짜니까요.'],
  STIR_RIVALRY: ['두 선수 사이에 감정이 있다는 건 다 아실 겁니다. 저도 말리지 않겠습니다.', '이건 스포츠지만, 오늘은 개인적인 싸움이기도 합니다. 토요일 밤 확인하시죠.'],
  RESPECT_TITLE: ['{C:와} {D}, 두 선수 모두 이 무대에 설 자격이 충분합니다. 최고의 경기를 기대합니다.', '타이틀전은 단체의 얼굴입니다. 두 선수에게 진심으로 감사드립니다.'],
  DAMAGE_CONTROL: ['부상과 대진 변경은 이 스포츠의 일부입니다. 대체 투입된 선수들의 용기에 박수를 부탁드립니다.', '팬 여러분의 실망 이해합니다. 그래서 더 좋은 경기로 보답하겠습니다.'],
};

const PUSH_CHALLENGER_LINES = ['이번이 내 차례다. 모두가 내 이름을 기억하게 될 거다.', '{C}? 벨트 잠깐 맡겨둔 거라고 생각해.', '대표님이 나를 믿어주셨다. 그 믿음, 토요일에 갚겠다.'];
const PUSH_CHAMP_REACTION = ['도전자 띄워주기? 대표님 마음은 알겠는데, 결과는 케이지에서 나온다.', '요즘 다들 {D} 얘기뿐이네. 토요일 밤 이후론 조용해질 거다.', '내가 챔피언이다. 그걸 잊은 사람들이 많은 것 같군.'];
const RESPECT_LINES = ['{Y:은} 존경할 만한 선수입니다. 그래서 이기면 더 의미가 있죠.', '이 벨트의 무게를 압니다. 최선을 다하겠습니다.', '{Y}와 같은 무대에 서는 것 자체가 영광입니다. 그래도 이기는 건 저입니다.'];
const STIR_LINES = ['대표님이 마이크 넘겨줬으니 말한다. {Y:은} 겁쟁이다.', '{Y}, 웃고 있을 때 실컷 웃어둬라.', '{Y}의 SNS 글 다 봤다. 그날 하나씩 갚아주지.'];
const REPLACEMENT_LINES = ['급하게 잡힌 경기지만, 기회는 기회입니다. 증명하겠습니다.', '짧은 준비 기간? 상관없습니다. 전화 받자마자 이미 몸은 만들어져 있었습니다.'];

const STANCE_SOCIAL: Record<MediaStance, string[]> = {
  PUSH_CHALLENGER: ['{D} 기세 장난 아니다. 이번엔 진짜 이변 나올 듯', '대표가 {D} 밀어주는 거 티 너무 남 ㅋㅋ', '{C} 표정 굳었던데? 신경 쓰이나 봄', '{D} 굿즈 벌써 나왔냐? 사러 감'],
  STIR_RIVALRY: ['기자회견 수위 실화냐… PPV 바로 결제함', '{A} {B} 진짜 서로 싫어하는구나 ㅋㅋㅋ', '이건 스포츠가 아니라 전쟁이다', '대표가 불 지른 거 맞지? 판 제대로 깔렸다'],
  RESPECT_TITLE: ['이런 품격 있는 기자회견 오랜만이다', '서로 존중하는 모습 보기 좋네. 경기도 명승부 나올 듯', '진짜 타이틀전 분위기 난다', '말 대신 경기로 보여주겠다는 거 멋있다'],
  DAMAGE_CONTROL: ['대체 선수라도 경기만 재밌으면 됨', '대표가 수습은 잘하네', '부상 소식 아쉽지만 카드 여전히 괜찮다', '급하게 들어온 선수 응원한다. 이런 게 기회지'],
};
const BRAWL_SOCIAL = ['기자회견장 난투극 ㅋㅋㅋ 벌금 각', '{V} 또 사고 쳤네… 징계 먹어야 함', '경호원들 고생했다 ㅋㅋ 이 경기 무조건 본다'];
const PICK_SOCIAL = ['{A} {how} 예상합니다. {B:은} 이번엔 어렵다', '{B:이} 이긴다에 한 표. 다들 {A:을} 과대평가함', '{A}의 {AS} vs {B}의 {BS}. 이건 진짜 모르겠다', '스타일상 {A:이} 유리해 보임. {BS}만 조심하면 됨'];
const JOURNALIST_HOT = ['기자회견 열기로만 보면 올해 최고 흥행 카드', '취재진 사이에서도 "이건 터진다"는 반응', '오늘 기자회견 클립 조회수가 벌써 심상치 않다'];
const JOURNALIST_CALM = ['기자회견은 좀 밋밋했지만 경기는 기대된다', '말은 아꼈지만 두 선수 눈빛은 진지했다', '조용한 기자회견, 대신 케이지에서 말할 듯'];

export const STANCE_INFO: Record<MediaStance, { name: string; desc: string; range: [number, number] }> = {
  PUSH_CHALLENGER: { name: '도전자 띄우기', desc: '메인 이벤트 도전자 인기도 +3, 챔피언(상위 랭커) 사기 -3', range: [8, 14] },
  STIR_RIVALRY: { name: '트래시토크 부추기기', desc: '메인 이벤트 두 선수 라이벌 +20. 악동(VILLAIN)이 있으면 난동으로 벌금·사기 변동 위험', range: [12, 22] },
  RESPECT_TITLE: { name: '정통 타이틀전 강조', desc: '단체 평판 +1, 메인 이벤트 두 선수 사기 +3', range: [6, 12] },
  DAMAGE_CONTROL: { name: '여론 진화', desc: '부상·대체 선수로 인한 Hype 페널티를 절반 복구', range: [3, 8] },
};

export interface MediaDayOptions {
  stance?: MediaStance;
  /** 기자회견 난동을 일으킨 선수 (STIR_RIVALRY에서 엔진이 결정) */
  brawlerIds?: string[];
  eventName?: string;
}

/** 메인 이벤트의 챔피언(또는 상위 랭커)과 도전자 */
export function mainEventRoles(bouts: Bout[], fighters: Record<string, Fighter>): { champ: Fighter; challenger: Fighter } | null {
  const main = bouts.find((b) => b.slot === 'MAIN_EVENT' && b.status !== 'CANCELLED') ?? bouts.find((b) => b.status !== 'CANCELLED');
  if (!main) return null;
  const a = fighters[main.fighterAId];
  const b = fighters[main.fighterBId];
  const score = (f: Fighter) => (f.rank === null ? 99 : f.rank);
  return score(a) <= score(b) ? { champ: a, challenger: b } : { champ: b, challenger: a };
}

/** 미디어데이 템플릿: 스탠스·성격·특성·출신·연승·라이벌 관계로 설전과 SNS 반응 생성 */
export function templateMediaDay(bouts: Bout[], fighters: Record<string, Fighter>, seed: number, opts: MediaDayOptions = {}): MediaDayResult {
  const rng = createRng(seed);
  const book = new Phrasebook();
  const stance: MediaStance = opts.stance ?? 'RESPECT_TITLE';
  const press: PressConferenceLine[] = [];
  const social: SocialPost[] = [];
  let heat = 0;
  const featured = bouts.filter((b) => (b.slot === 'MAIN_EVENT' || b.slot === 'CO_MAIN_EVENT') && b.status !== 'CANCELLED');
  const roles = mainEventRoles(bouts, fighters);
  const base: Vars = roles ? { C: roles.champ.nameKo, D: roles.challenger.nameKo, A: roles.champ.nameKo, B: roles.challenger.nameKo } : {};

  press.push({ speakerId: 'HOST', text: book.pick(rng, STANCE_HOST[stance], base) });

  for (const b of featured) {
    const a = fighters[b.fighterAId];
    const c = fighters[b.fighterBId];
    const rivalry = rivalryOf(a, c) + (stance === 'STIR_RIVALRY' && b.slot === 'MAIN_EVENT' ? 20 : 0);
    const isMain = b.slot === 'MAIN_EVENT';
    for (const [x, y] of [[a, c], [c, a]] as const) {
      const v: Vars = { Y: y.nameKo, C: base.C, D: base.D, n: x.record.streak, n1: x.record.streak + 1, years: Math.max(3, x.age - 21) };
      // 상황별 후보 풀: 스탠스 → 라이벌 → 특성 → 출신 → 연승/연패 → 성격 기본
      const pools: string[][] = [];
      const isChallenger = roles && isMain && x.id === roles.challenger.id;
      const isChamp = roles && isMain && x.id === roles.champ.id;
      if (stance === 'PUSH_CHALLENGER' && isChallenger) pools.push(PUSH_CHALLENGER_LINES);
      if (stance === 'PUSH_CHALLENGER' && isChamp) pools.push(PUSH_CHAMP_REACTION);
      if (stance === 'RESPECT_TITLE' && isMain && x.personality !== 'VILLAIN') pools.push(RESPECT_LINES);
      if (stance === 'STIR_RIVALRY' && x.personality !== 'GENTLEMAN') pools.push(STIR_LINES);
      if (stance === 'DAMAGE_CONTROL' && b.isShortNotice && b.shortNoticeFighterId === x.id) pools.push(REPLACEMENT_LINES);
      if (rivalry >= 50) pools.push(RIVAL_MEDIA);
      for (const t of x.traits) pools.push(TRAIT_MEDIA[t]);
      if (ORIGIN_LINES[x.origin]) pools.push(ORIGIN_LINES[x.origin]);
      if (x.record.streak >= 3) pools.push(STREAK_MEDIA);
      if (x.record.streak <= -2) pools.push(SLUMP_MEDIA);
      pools.push(TRASH[x.personality]);

      // 첫 번째 대사는 가장 구체적인 풀에서, 메인 이벤트는 한 마디 더
      const lines = isMain ? 2 : 1;
      for (let i = 0; i < lines; i++) {
        const pool = i === 0 ? pools[0] : rng.pick(pools.slice(1).length ? pools.slice(1) : pools);
        const text = book.tryPick(rng, pool, v) ?? book.pick(rng, TRASH[x.personality], v);
        // 쇼맨십·공격성·성격·라이벌 수치가 화제성(→ Hype 보너스)을 만듦
        const lineHeat = Math.max(
          0,
          HEAT[x.personality] + rivalry / 25 + rng.float(0, 2) + (getStat(x.stats, 'showmanship') - 10) * 0.3 + (getStat(x.stats, 'aggression') - 10) * 0.1 + (stance === 'STIR_RIVALRY' ? 1.5 : stance === 'RESPECT_TITLE' ? -1 : 0),
        );
        press.push({ speakerId: x.id, text, heat: Math.round(lineHeat * 10) / 10 });
        heat += lineHeat * (isMain ? 1 : 0.6) * (i === 0 ? 1 : 0.5);
      }
    }
    // 페이스오프
    if (rivalry >= 60 || (HEAT[a.personality] + HEAT[c.personality] >= 10 && rng.chance(0.6))) {
      press.push({ speakerId: 'HOST', text: `(${josa(a.nameKo, '와/과')} ${josa(c.nameKo, '이/가')} 이마를 맞대고 대치, 경호원들이 급히 떼어놓습니다)`, heat: 4 });
      heat += 4;
      social.push(post(rng, `sp${social.length}`, `${a.nameKo} vs ${c.nameKo} 페이스오프 미쳤다 ㅋㅋㅋ 이건 무조건 본다`, 'POSITIVE'));
    }
    const pv: Vars = { A: a.nameKo, B: c.nameKo, AS: signature(a), BS: signature(c), how: rng.pick(['KO승', '판정승', '서브미션승']) };
    social.push(post(rng, `sp${social.length}`, book.pick(rng, PICK_SOCIAL, pv), 'NEUTRAL'));
  }

  // 난동 (STIR_RIVALRY + VILLAIN)
  for (const id of opts.brawlerIds ?? []) {
    const v = fighters[id];
    const bout = featured.find((b) => b.fighterAId === id || b.fighterBId === id);
    const o = bout ? fighters[bout.fighterAId === id ? bout.fighterBId : bout.fighterAId] : null;
    if (!v || !o) continue;
    press.push({ speakerId: 'HOST', text: `(${josa(v.nameKo, '이/가')} 갑자기 ${o.nameKo}에게 달려들어 난투극! 경호원과 관계자들이 뒤엉켜 겨우 떼어놓습니다)`, heat: 8 });
    heat += 8;
    social.push(post(rng, `sp${social.length}`, book.pick(rng, BRAWL_SOCIAL, { V: v.nameKo }), 'NEGATIVE'));
  }

  press.push({ speakerId: 'PROMOTER', text: book.pick(rng, STANCE_PROMOTER[stance], base) });
  for (let i = 0; i < 2; i++) social.push(post(rng, `sp${social.length}`, book.pick(rng, STANCE_SOCIAL[stance], base), stance === 'DAMAGE_CONTROL' ? 'NEUTRAL' : 'POSITIVE'));
  social.push(post(rng, `sp${social.length}`, book.pick(rng, heat > 22 ? JOURNALIST_HOT : JOURNALIST_CALM, base), heat > 22 ? 'POSITIVE' : 'NEUTRAL', 'JOURNALIST'));

  const [lo, hi] = STANCE_INFO[stance].range;
  const brawlBonus = (opts.brawlerIds?.length ?? 0) * 3;
  const hypeBonus = Math.min(25, Math.round(lo + (hi - lo) * Math.min(1, heat / 35)) + brawlBonus);
  const headline = mediaHeadline(stance, roles, opts, fighters, hypeBonus);
  return { stance, pressConference: press, socialPosts: social, hypeBonus, headline, source: 'TEMPLATE' };
}

const HEAT: Record<Personality, number> = { TRASH_TALKER: 6, VILLAIN: 5, GENTLEMAN: 1, VETERAN: 2 };

function mediaHeadline(stance: MediaStance, roles: ReturnType<typeof mainEventRoles>, opts: MediaDayOptions, fighters: Record<string, Fighter>, bonus: number): string {
  if (!roles) return '미디어데이 종료';
  const { champ: c, challenger: d } = roles;
  const brawler = opts.brawlerIds?.[0] ? fighters[opts.brawlerIds[0]] : null;
  if (brawler) return `기자회견장 난투극! ${brawler.nameKo} 돌발 행동`;
  switch (stance) {
    case 'PUSH_CHALLENGER':
      return `"${d.nameKo}의 시간" 도전자 띄우기 나선 대표`;
    case 'STIR_RIVALRY':
      return `${c.nameKo} vs ${d.nameKo}, 기자회견부터 ${bonus >= 18 ? '폭발' : '신경전'}`;
    case 'RESPECT_TITLE':
      return `${c.nameKo} vs ${d.nameKo}, 품격 있는 ${c.rank === 0 ? '타이틀전' : '메인 이벤트'} 기자회견`;
    case 'DAMAGE_CONTROL':
      return `악재 딛고 ${opts.eventName ?? '대회'} 예정대로… 대표 여론 진화`;
  }
}

// ─────────────────────────────────────────────────────────────
// 중계 문장 풀
// ─────────────────────────────────────────────────────────────

const INTRO_TITLE = [
  '{div} 왕좌가 걸린 {rounds}라운드 타이틀전! 챔피언 {C}, 도전자 {D}. 운명의 케이지 문이 닫힙니다!',
  '벨트를 지키려는 자와 빼앗으려는 자! 챔피언 {C:와} 도전자 {D}의 타이틀전, 지금 시작합니다!',
  '오늘 밤 {div}의 주인이 정해집니다. {C} 대 {D}, 타이틀전 1라운드!',
  '{D:이} 마침내 타이틀 샷을 받았습니다. 챔피언 {C:이} 그 꿈을 꺾을까요? 경기 시작!',
];
const INTRO_RIVALRY = [
  '말로 시작된 전쟁, 이제 주먹으로 끝냅니다. {A} 대 {B}!',
  '기자회견부터 으르렁대던 두 선수, {A:와} {B:이} 드디어 마주 섭니다!',
  '원한의 대결! {A}, {B} 둘 다 오늘은 끝장을 보겠다는 눈빛입니다.',
  '이 둘 사이엔 존중이 없습니다. {A} 대 {B}, 라이벌전 시작!',
];
const INTRO_DEFAULT = [
  '{A}({AR}) 대 {B}({BR}), {rounds}라운드 경기 시작합니다!',
  '케이지 문이 닫혔습니다. {A} 대 {B}, 공이 울립니다!',
  '{A:와} {B}, 랭킹 판도를 흔들 수 있는 한 판입니다. 시작합니다!',
  '{A}({ARANK}) 대 {B}({BRANK}). 오늘의 승자는 누구일까요? 경기 시작!',
  '자, {A}의 {AS} 대 {B}의 {BS}! 어떤 무기가 통할지 지켜보시죠. 시작합니다!',
];
const TALE_OF_TAPE = [
  '{A}의 최대 무기는 {AS}, {B:은} {BS}입니다. 누가 자기 거리를 만드느냐의 싸움이에요.',
  '스타일 대결입니다. {AS}의 {A}, {BS}의 {B}. 첫 교환이 중요합니다.',
  '{A:은} {AS}, {B:은} {BS}. 서로 장점이 확실해서 흥미로운 매치업이에요.',
];
const STREAK_INTRO = [
  '{X:은} 지금 {n}연승 중입니다. 기세만 보면 오늘의 주인공이에요.',
  '{n}연승을 달리고 있는 {X}, 연승 기록을 이어갈 수 있을지가 관전 포인트입니다.',
  '{X:이} {n}연승 동안 보여준 경기력이라면, 상대는 각오해야 합니다.',
];
const SLUMP_INTRO = ['{X:은} {n}연패 중이라 오늘 지면 입지가 정말 위태로워요.', '벼랑 끝에 선 {X}, {n}연패를 끊어야 합니다.'];
const BOXER_INTRO = [
  '{X:은} 복싱 세계 챔피언 출신입니다. 서서 싸우면 이 체급 누구도 장담 못 해요. 문제는 테이크다운이죠.',
  '복싱 벨트를 두르고 온 {X}, 과연 4온스 글러브와 케이지에 적응했을까요?',
  '{X}의 핸드 스피드는 진짜입니다. 다만 다리 잡히는 순간 전혀 다른 경기가 됩니다.',
];
const WRESTLER_CHAMP_INTRO = [
  '{X:은} 레슬링 세계 정상급 출신입니다. 첫 태클이 언제 들어가느냐가 관건이에요.',
  '{X}의 태클은 알고도 못 막는다는 평입니다. 상대는 케이지를 등지면 안 돼요.',
  '레슬링 챔피언 출신 {X}, 타격은 아직 거칠지만 눕히면 끝입니다.',
];
const RIVAL_MMA_INTRO = ['타 단체 챔피언 출신 {X}, 이 무대에서도 통할지 증명해야 합니다.', '{X:은} 다른 단체에서 벨트를 차고 왔습니다. 오늘이 진짜 시험대예요.'];

const TRAIT_PREVIEW: Record<FighterTrait, string[]> = {
  CALF_KICK_SPECIALIST: ['{X}의 카프킥을 주목하세요. 한 라운드만 지나도 상대 다리가 남아나질 않습니다.', '{X:은} 카프킥 장인이죠. 상대가 스탠스를 어떻게 바꾸는지 보세요.'],
  PHONE_BOOTH_BRAWLER: ['{X:은} 전화부스 안에서 싸우는 걸 즐기는 선수예요. 난타전이 나오면 눈을 떼지 마세요.', '맞으면 더 세게 받아치는 {X}, 오늘도 진흙탕 싸움을 원할 겁니다.'],
  FIRST_ROUND_BLITZ: ['{X:은} 1라운드에 모든 걸 거는 스타일입니다. 초반 5분이 최대 고비예요.', '공 울리자마자 달려드는 {X}! 상대는 초반을 버텨야 합니다.'],
  LEG_LOCK_HUNTER: ['{X:은} 레그락 사냥꾼입니다. 다리를 내주는 순간 끝날 수 있어요.', '{X:와} 그라운드에서 엉키면 발목부터 조심해야 합니다.'],
  LEVEL_CHANGE_OVERHAND: ['{X}의 오버핸드 뒤 레벨 체인지, 이게 정말 읽기 어렵습니다.', '위를 막으면 아래로, 아래를 막으면 위로. {X}의 오버핸드-태클 연계를 보세요.'],
  BRAWL_WHEN_TIRED: ['{X:은} 지치면 오히려 더 거칠어집니다. 후반 난타전 가능성 있어요.', '{X}의 체력이 떨어지는 순간이 이 경기의 분기점입니다.'],
  CLINCH_MAULER: ['{X:은} 케이지에 붙여놓고 갉아먹는 클린치 파괴자예요.', '{X:이} 클린치를 잡으면 레퍼리가 떼어놓기 전까지 지옥이 시작됩니다.'],
  COUNTER_SNIPER: ['{X:은} 카운터 저격수입니다. 먼저 들어가는 쪽이 위험해요.', '{X} 앞에서 무리하게 들어가면 반드시 카운터가 날아옵니다.'],
};

const KD_PBP = ['다운! 다운입니다! {desc}!', '{Y:이} 쓰러집니다! {desc}!', '정타! {X}의 한 방에 {Y:이} 캔버스에 주저앉습니다!', '들어갔습니다! {Y}의 다리가 풀렸어요!'];
const KD_COLOR = ['저건 정타였어요. 다리가 풀렸습니다.', '타이밍이 완벽했습니다!', '버틸 수 있을까요? 위험합니다!', '보이지 않는 각도에서 날아왔어요.', '{X}의 {XS}, 이래서 무서운 겁니다.', '{Y}, 지금은 시간을 벌어야 합니다. 클린치든 뭐든!'];
const BOXER_POWER = [
  '역시 복싱 챔피언! {X}의 펀치 한 방에 {Y:이} 쓰러집니다!',
  '이게 세계 챔피언의 주먹입니다! {Y}, 다운!',
  '{X:이} 왜 복싱계를 평정했는지 보여줍니다! 펀치 정확도가 차원이 달라요!',
  '케이지에서도 통합니다! {X}의 원투에 {Y:이} 휘청!',
];
const BOXER_KO_FINISH = [
  '{X}, 복싱 세계 챔피언의 위엄! MMA 무대에서도 펀치로 끝냅니다!',
  '그라운드까지 갈 필요도 없었습니다! {X}의 주먹이 경기를 끝냈어요!',
  '"MMA 파이터는 펀치를 모른다"던 {X}의 말, 오늘만큼은 사실이었습니다!',
];
const BOXER_TROUBLE = [
  '{Y}, 다리를 잡혔습니다! 복싱 챔피언에게 가장 낯선 위치예요!',
  '{Y:이} 바닥에 깔렸습니다! 여기서 버틸 기술이 있을까요?',
  '{X:이} 복서의 약점을 정확히 파고듭니다. {Y}, 케이지를 등지고 일어나야 해요!',
  '복싱 글러브로는 이 상황을 해결할 수 없습니다. {Y}, 위기입니다!',
  '{Y}의 얼굴에 당황한 기색이 역력합니다. 그라운드는 완전히 다른 세상이죠.',
];
const BOXER_GROUND_FINISH = ['결국 그라운드에서 무너집니다! 복싱 챔피언 {Y}, MMA의 벽을 넘지 못했습니다!', '{X:이} 복서를 눕혀서 끝냈습니다! 이게 MMA입니다!'];
const WRESTLER_CHAMP_PRESSURE = [
  '{X}의 태클! 레슬링 세계 챔피언의 클래스, 알고도 못 막습니다!',
  '{X:이} {Y:을} 눕혔습니다. 이제 레슬링 챔피언의 시간입니다.',
  '매트 위의 왕다운 테이크다운! {X}, {Y:을} 케이지 바닥에 붙여놓습니다!',
];
const WRESTLER_PRESSURE = [
  '{X}의 태클! {Y:이} 버티지 못하고 넘어갑니다!',
  '{X}, 케이지 쪽으로 몰아서 깔끔하게 테이크다운. 레슬링 클래스가 다릅니다.',
  '{Y:이} 일어나려 하지만 {X:이} 다시 눌러놓습니다. 숨 막히는 압박이에요.',
  '{X}의 체인 레슬링! 한 번 막아도 두 번, 세 번 들어옵니다.',
  '{X:이} 위에서 체중을 실어 누릅니다. {Y}, 체력이 쭉쭉 빠지고 있어요.',
];
const WRESTLER_SHAKEN = [
  '{Y:이} 흔들립니다! 레슬러가 타격에서 밀리면 태클 타이밍도 무너져요!',
  '태클 들어가려다 정타를 맞았습니다! {Y}, 다리가 꼬였어요!',
  '{Y:이} 서서 싸우다 큰 걸 맞았습니다! 빨리 붙어야 합니다!',
  '레슬러도 맞으면 흔들립니다! {Y}, 위기!',
];
const WRESTLER_CHAMP_SHAKEN = ['레슬링 챔피언 {Y}, 타격에 흔들립니다! 이게 MMA의 무서움이에요!', '{Y:이} 서서 버티지 못합니다! 레슬링 경력도 이 펀치는 막아주지 못해요!'];
const CALF = [
  '또 카프킥! {Y}의 다리가 빨갛게 부어오릅니다!',
  '{X}의 카프킥이 쌓이고 있어요. {Y}, 스탠스를 바꿔야 합니다!',
  '{Y:이} 다리를 절기 시작합니다! 카프킥 누적 데미지가 보입니다!',
  '저 카프킥 소리 들리세요? {Y}, 이제 체중을 못 싣습니다!',
];
const CALF_COLOR = ['카프킥은 눈에 안 띄지만 누적되면 다리가 아예 안 움직여요. {Y}의 풋워크가 확실히 느려졌습니다.', '다리가 무너지면 테이크다운 방어도, 펀치 파워도 같이 무너집니다. {X}의 계산된 공략이에요.'];
const BRAWL = ['전화부스 난타전! 둘 다 물러서지 않습니다!', '{X:이} 맞으면서 받아칩니다! 이게 {X}의 싸움이에요!', '발을 붙이고 주먹을 교환합니다! 관중들 전부 일어났습니다!'];
const BIG_STRIKE = ['{desc}!', '{X}의 묵직한 한 방! {Y}, 고개가 젖혀집니다!', '좋은 타격이 들어갔습니다. {Y}의 표정이 일그러져요.', '{X}의 {XS}! 정확하게 꽂힙니다!'];
const BLITZ = ['공 울린 지 얼마나 됐다고! {X}의 1라운드 러시!', '{X}, 초반부터 미친 듯이 몰아칩니다! {Y}, 버텨야 해요!', '예고된 블리츠! {X:이} 1라운드부터 끝을 보려 합니다!'];
const BLITZ_FINISH = ['{X}, 1라운드 러시로 끝냅니다! 예고대로였어요!', '{time}! {X}의 1라운드 블리츠, 아무도 막지 못했습니다!'];
const TAKEDOWN = ['{desc}. {X}의 레슬링이 통하고 있어요.', '{X:이} 깔끔하게 눕혔습니다. 포인트 쌓이네요.', '테이크다운 성공. {Y:은} 하위 포지션에서 빨리 빠져나와야 합니다.'];
const LEVEL_CHANGE = ['오버핸드로 시선을 올리고, 그대로 레벨 체인지! {X}의 연계 공식입니다!', '{X:이} 오버핸드 뒤에 바로 다리를 잡았습니다! 알고도 당합니다!'];
const SUB_DANGER = ['{desc}! 관중들이 일어납니다!', '깊게 들어갔습니다! {Y}, 탭하나요?! 버팁니다!', '{X}의 서브미션 시도! {Y:이} 간신히 빠져나옵니다!'];
const LEGLOCK_DANGER = ['다리를 잡았습니다! {X}의 레그락! {Y}, 위험합니다!', '{X:이} 발목을 노립니다! 레그락 사냥꾼의 본능이에요!', '{Y}의 무릎이 꺾이는 각도입니다! 버틸 수 있을까요?!'];
const LEGLOCK_FINISH = ['{X}의 {detail}! 레그락 사냥꾼이 또 다리를 수확합니다!', '다리를 내준 순간 끝났습니다! {X}, {detail}로 탭을 받아냅니다!'];
const CUT_PBP = ['피가 납니다! {desc}!', '{Y}의 얼굴에 피가 흐릅니다! {desc}', '팔꿈치가 정확히 들어갔어요! {desc}'];
const CUT_COLOR = ['출혈이 심해지면 닥터가 들여다볼 겁니다. {Y}에게는 시간이 많지 않아요.', '컷은 시야를 가립니다. {Y}에게 남은 라운드가 고비예요.'];
const DEDUCTION_PBP = ['레퍼리가 경기를 멈춥니다! {desc}!', '감점입니다! {desc}. 채점에 큰 변수가 생겼어요!'];
const SURGE_COLOR = ['라운드 사이 {X} 코너가 다급해졌습니다. 다음 라운드엔 전진 압박이 나올 겁니다.', '{X}의 세컨드가 승부수를 던집니다. 이대로면 판정패라는 걸 알고 있어요.', '{X} 코너에서 고함이 터집니다. "끝내러 가!" 다음 라운드를 주목하세요.'];
const DOCTOR_FINISH = ['닥터가 경기를 끝냅니다! {desc}!', '출혈 때문에 더는 안 됩니다. {desc}.'];
const COMEBACK = ['믿을 수 없는 역전극! {desc}', '지고 있던 {X:이} 판을 뒤집습니다! {desc}', '이것이 투지입니다! {desc}'];
const FINISH_KO = ['끝났습니다!!! {desc}!', '레퍼리가 뛰어듭니다! {desc}!', '경기 끝! {X}의 {detail}! {time}!'];
const FINISH_SUB = ['탭! 탭입니다! {desc}!', '{Y:이} 탭을 칩니다! {X}의 {detail}!', '끝났습니다! {X}, {detail}로 서브미션 승!'];
const DECISION_COLOR = ['접전이었습니다. 채점이 갈릴 수도 있었어요.', '{W:이} 라운드를 차곡차곡 챙겼습니다.', '피니시는 없었지만 전략의 승리입니다.', '{W}의 게임 플랜이 처음부터 끝까지 통했습니다.'];
const WRESTLER_DECISION = ['{W:이} 15분 내내 {L:을} 눌러놨습니다. 화끈하진 않아도 확실한 승리예요.', '레슬링이 판정을 가져갔습니다. {L:은} 결국 일어날 방법을 찾지 못했어요.'];
const UPSET = ['이변입니다! 아무도 {W}의 승리를 예상하지 못했어요!', '언더독 {W:이} 대어를 낚았습니다! 랭킹 판도가 요동칩니다!', '{L}, 충격의 패배! 오늘 밤 최대 이변입니다!', '예상을 완전히 뒤집었습니다! {W}, 대이변!'];
const TITLE_CHANGE = [
  '새로운 챔피언의 탄생입니다!!! {W}, {div} 정상에 섭니다!',
  '벨트의 주인이 바뀌었습니다! {L}의 시대가 끝나고 {W}의 시대가 열립니다!',
  '{W:이} 해냈습니다! 챔피언 벨트가 {W}의 허리에 감깁니다!',
  '왕좌가 무너졌습니다! 새 챔피언 {W}!',
];
const TITLE_DEFENSE = ['{W}, 타이틀 방어 성공! 벨트는 여전히 {W}의 것입니다!', '챔피언은 챔피언이었습니다! {W}, 도전자를 돌려보냅니다!', '{W}의 왕좌는 견고합니다. 타이틀 방어!'];

const INTERVIEW: Record<Personality, string[]> = {
  GENTLEMAN: ['{L:은} 강했습니다. 응원해주신 팬들께 감사드립니다.', '준비한 대로 됐습니다. 코칭 스태프에게 공을 돌리고 싶습니다.', '{L} 선수에게 존경을 표합니다. 오늘 밤 최고의 상대였습니다.'],
  VETERAN: ['아직 은퇴할 생각 없습니다. 한 경기씩 가겠습니다.', '젊은 친구들, 경험은 돈으로 못 산다.', '나이는 숫자일 뿐이다. 오늘 증명했지.'],
  TRASH_TALKER: ['내가 말했지? 이게 나다!', '{L}? 이제 누군지 다들 잊을 거야.', '다음 상대 누구야? 줄 서라!'],
  VILLAIN: ['야유해라! 너희 야유가 내 연료다!', '{L:은} 들것에 실려 나갈 줄 알았는데, 운이 좋았네.', '규칙 안에서 했으니 불만 없지?'],
};
const INTERVIEW_TITLE = ['이 벨트를 위해 평생을 바쳤습니다! 어머니, 보고 계세요?', '챔피언이 됐습니다. 이제부터 이 체급은 제 것입니다.'];
const INTERVIEW_STREAK = ['{n}연승입니다. 이제 저를 무시하지 마세요.', '{n}연승. 타이틀 샷 달라고 말할 자격 있다고 생각합니다.'];
const INTERVIEW_BOXER = ['거봐, 펀치는 펀치야. 종목은 상관없어.', 'MMA? 생각보다 쉽네.'];
const INTERVIEW_WRESTLER = ['눕히면 끝난다고 했잖아.', '레슬링이 MMA의 기본이라는 걸 증명했습니다.'];
const CALLOUT = [
  '{T}! 다음은 너다. 도망치지 마라!',
  '{T}, 이제 네 차례야. 대표님, 이 경기 잡아주세요!',
  '{T}! 숨어 있지 말고 나와라!',
  '{T}, 백스테이지에서 보고 있지? 사인해라, 계약서에!',
  '다음 상대는 {T}. 팬들도 보고 싶어 한다!',
];

const SOC_FINISH = ['{W} 미쳤다!!! {detail} 실화냐', '{W} 하이라이트 벌써 100번 돌려봄', '{detail}… 이건 올해의 피니시 후보', '{W:이} 끝낼 줄 알았다 ㅋㅋ 내 픽 적중'];
const SOC_DECISION = ['{W} 판정승… 깔끔했다', '{W} 이긴 건 맞는데 좀 지루했음', '채점 보니까 {W} 압승이네'];
const SOC_SPLIT = ['스플릿 판정이라니… 솔직히 {L:이} 이긴 것 같은데', '판정 논란 예약. 재대결 가자', '저지 한 명은 다른 경기 본 듯'];
const SOC_UPSET = ['와 {W:이} 이겼다고?? 내 픽 날아감', '언더독 만세!!! {W} 사랑한다', '{L} 거품 꺼졌네', '배당 보고 {W}에 걸었던 사람 손 ㅋㅋㅋ'];
const SOC_TITLE_CHANGE = ['NEW CHAMP {W}!!! 소름 돋았다', '{L} 시대 끝… 새 왕의 탄생', '{W} 벨트 차는 순간 울컥함'];
const SOC_BOXER_KO = ['복싱 챔피언 무시한 사람들 다 어디감?', '{W} 펀치는 레벨이 다르다 진짜', 'MMA 파이터들 {W} 펀치 피하는 법부터 배워야 할 듯'];
const SOC_BOXER_EXPOSED = ['{L} 다리 잡히니까 아무것도 못 하네 ㅋㅋ', '복싱이랑 MMA는 다른 종목이란 걸 보여줌', '{L}, 그라운드 훈련 좀 하고 오자', '비싼 돈 주고 데려온 {L}… 레슬러 앞에선 그냥 샌드백'];
const SOC_WRESTLER_SMOTHER = ['15분 동안 깔고 누워있기… 이기긴 했는데 재미는 없다', '{W} 레슬링은 인정. 근데 타격 좀 보여줘', '{W}한테 눕혀지면 답이 없네'];
const SOC_CALF = ['{L} 다리 괜찮냐… 카프킥 소리 집까지 들림', '카프킥 장인 {W}, 오늘도 다리 수확 완료'];
const SOC_BLITZ = ['1라운드에 끝내버리네 ㅋㅋ 팝콘 뜯기도 전에', '{W} 1라운드 러시 예고하더니 진짜로 함'];
const SOC_LEGLOCK = ['{W} 레그락 진짜 무섭다… 다리 꺾이는 거 보고 소리 지름', '{L} 무릎 괜찮을까… {detail} 각도 미쳤음'];
const SOC_LOSER = ['{L} 수고했다. 다음엔 더 잘할 거야', '{L} 오늘은 아니었다', '{L} 이번 패배로 랭킹 꽤 떨어지겠네'];
const SUPERFIGHT_INTRO = [
  '체급의 벽을 넘는 챔피언 대 챔피언! {A:와} {B}, 벨트 두 개가 걸린 슈퍼파이트가 시작됩니다!',
  '역사적인 밤입니다. 두 체급의 왕이 한 케이지에! {A} 대 {B}!',
];
const SUPERFIGHT_WIN = ['{W:이} 해냈습니다! 두 체급 동시 석권, 더블 챔피언 탄생!', '벨트 두 개! {W}, 역사에 이름을 새깁니다!'];
const DIV_KO: Record<string, string> = { FEATHERWEIGHT: '페더급', LIGHTWEIGHT: '라이트급', WELTERWEIGHT: '웰터급' };

const SOC_RIVALRY = ['이걸로 둘의 앙금이 풀릴까? 아니 재대결 가자', '{W} vs {L} 라이벌전, 기대 이상이었다'];
const SOC_FOTN = ['올해의 경기 후보 아님? 둘 다 보너스 받아야 함', '오늘의 파이트 오브 더 나이트는 이미 정해졌다', '이런 경기 때문에 MMA를 본다'];
const SOC_BORING = ['돈 아깝다… 15분 동안 껴안고만 있었네', '졸전… 화장실 다녀와도 그대로였음', '관중석에서 야유 나올 만했다'];
const SOC_STREAK = ['{W} {n}연승!!! 타이틀 샷 줘라', '{n}연승이면 이제 컨텐더 맞지?'];
const SOC_DRAW = ['무승부라니… 재대결 가자', '채점 이게 맞냐? 둘 다 억울하겠다'];

// ─────────────────────────────────────────────────────────────
// 경기 중계
// ─────────────────────────────────────────────────────────────

/**
 * 경기 중계 템플릿: 엔진 키 모먼트를 해설 문장과 팬 반응으로 변환.
 * book을 넘기면 같은 대회의 다른 경기와 문장이 겹치지 않음
 */
export function templateCommentary(
  bout: Bout,
  result: FightResult,
  fighters: Record<string, Fighter>,
  book: Phrasebook = new Phrasebook(),
  history: FightHistoryEntry[] = [],
): CommentaryResult {
  const rng = createRng(result.seed ^ 0x5eed);
  const lines: CommentaryLine[] = [];
  const a = fighters[bout.fighterAId];
  const b = fighters[bout.fighterBId];
  const other = (id: string) => (id === a.id ? b : a);
  const sayAt = (round: number, sec: number, speaker: CommentaryLine['speaker'], text: string | null) => {
    if (text) lines.push({ round, elapsedSec: sec, speaker, text });
  };
  const vx = (x: Fighter, extra: Vars = {}): Vars => ({ X: x.nameKo, Y: other(x.id).nameKo, XS: signature(x), ...extra });

  // 1. 소개
  const div = bout.weightClass ?? a.weightClass ?? 'LIGHTWEIGHT';
  const holdsBelt = (x: Fighter) => (x.titles ?? []).includes(div) || (x.rank === 0 && x.weightClass === div);
  const champ = holdsBelt(a) ? a : holdsBelt(b) ? b : null;
  const base: Vars = {
    A: a.nameKo,
    B: b.nameKo,
    AR: `${a.record.wins}-${a.record.losses}`,
    BR: `${b.record.wins}-${b.record.losses}`,
    ARANK: rankText(a),
    BRANK: rankText(b),
    AS: signature(a),
    BS: signature(b),
    rounds: bout.rounds,
    C: champ?.nameKo,
    D: champ ? other(champ.id).nameKo : undefined,
    div: DIV_KO[div] ?? '라이트급',
  };
  const rivalry = rivalryOf(a, b);
  sayAt(1, 0, 'PLAY_BY_PLAY', book.pick(rng, bout.isSuperfight ? SUPERFIGHT_INTRO : bout.isTitleFight && champ ? INTRO_TITLE : rivalry >= 50 ? INTRO_RIVALRY : INTRO_DEFAULT, base));

  // 2. 프리뷰 해설: 출신 → 연승/연패 → 특성 → 스타일 비교 (최대 2줄)
  const previews: string[] = [];
  for (const x of [a, b]) {
    const v = vx(x, { n: Math.abs(x.record.streak) });
    if (isBoxer(x)) previews.push(book.pick(rng, BOXER_INTRO, v));
    else if (isWrestlingChamp(x)) previews.push(book.pick(rng, WRESTLER_CHAMP_INTRO, v));
    else if (x.origin === 'RIVAL_MMA' && x.lastFightWeek === null) previews.push(book.pick(rng, RIVAL_MMA_INTRO, v));
    if (x.record.streak >= 3) previews.push(book.pick(rng, STREAK_INTRO, v));
    else if (x.record.streak <= -2) previews.push(book.pick(rng, SLUMP_INTRO, v));
    const trait = x.traits.length ? rng.pick(x.traits) : null;
    if (trait) {
      const t = book.tryPick(rng, TRAIT_PREVIEW[trait], v);
      if (t) previews.push(t);
    }
  }
  if (previews.length < 2) previews.push(book.pick(rng, TALE_OF_TAPE, base));
  for (const p of rng.chance(0.5) ? previews.slice(0, 2) : [...previews].reverse().slice(0, 2)) sayAt(1, 0, 'COLOR', p);

  // 3. 키 모먼트
  let bigCount = 0;
  let tdCount = 0;
  const winner = result.winnerId ? fighters[result.winnerId] : null;
  const loser = result.loserId ? fighters[result.loserId] : null;
  let calfSeen = false;

  for (const m of result.keyMoments) {
    const x = fighters[m.fighterId] ?? a;
    const y = other(x.id);
    const v = vx(x, { desc: m.description, detail: result.methodDetail, time: `${m.round}라운드 ${fmtTime(m.elapsedSec)}` });
    const r1Blitz = m.round === 1 && has(x, 'FIRST_ROUND_BLITZ');
    switch (m.type) {
      case 'KNOCKDOWN': {
        const pool = isBoxer(x) ? BOXER_POWER : isWrestlingChamp(y) ? WRESTLER_CHAMP_SHAKEN : isWrestler(y) ? WRESTLER_SHAKEN : r1Blitz ? BLITZ : KD_PBP;
        sayAt(m.round, m.elapsedSec, 'PLAY_BY_PLAY', book.fresh(rng, [pool, KD_PBP], v, `${m.description}!`));
        sayAt(m.round, m.elapsedSec, 'COLOR', book.tryPick(rng, KD_COLOR, v));
        break;
      }
      case 'BIG_STRIKE': {
        if (bigCount >= 4) break;
        const calf = m.description.includes('카프킥');
        let pool: readonly string[] | null = null;
        if (calf) pool = CALF;
        else if (r1Blitz) pool = BLITZ;
        else if (isWrestler(y) && rng.chance(0.5)) pool = isWrestlingChamp(y) ? WRESTLER_CHAMP_SHAKEN : WRESTLER_SHAKEN;
        else if (has(x, 'PHONE_BOOTH_BRAWLER') || has(y, 'PHONE_BOOTH_BRAWLER')) pool = BRAWL;
        else if (rng.chance(0.6)) pool = BIG_STRIKE;
        if (!pool) break;
        bigCount++;
        sayAt(m.round, m.elapsedSec, 'PLAY_BY_PLAY', book.fresh(rng, [pool, BIG_STRIKE], v));
        if (calf && !calfSeen) {
          calfSeen = true;
          sayAt(m.round, m.elapsedSec, 'COLOR', book.tryPick(rng, CALF_COLOR, v));
        }
        break;
      }
      case 'TAKEDOWN': {
        if (tdCount >= 3) break;
        tdCount++;
        const levelChange = has(x, 'LEVEL_CHANGE_OVERHAND') && m.description.includes('레벨');
        const pool = isBoxer(y) ? BOXER_TROUBLE : levelChange ? LEVEL_CHANGE : isWrestlingChamp(x) ? WRESTLER_CHAMP_PRESSURE : isWrestler(x) ? WRESTLER_PRESSURE : TAKEDOWN;
        sayAt(m.round, m.elapsedSec, pool === TAKEDOWN ? 'COLOR' : 'PLAY_BY_PLAY', book.fresh(rng, [pool, TAKEDOWN], v));
        break;
      }
      case 'SUBMISSION_DANGER': {
        const leg = has(x, 'LEG_LOCK_HUNTER') && /힐훅|니바|토홀드|카프 슬라이서|레그락/.test(m.description);
        const pool = leg ? LEGLOCK_DANGER : isBoxer(y) ? BOXER_TROUBLE : SUB_DANGER;
        sayAt(m.round, m.elapsedSec, 'PLAY_BY_PLAY', book.fresh(rng, [pool, SUB_DANGER], v, `${m.description}!`));
        break;
      }
      case 'ROUND_END':
        sayAt(m.round, 300, 'COLOR', m.description);
        break;
      case 'COMEBACK':
        sayAt(m.round, m.elapsedSec, 'COLOR', book.fresh(rng, [COMEBACK], v, m.description));
        break;
      case 'CUT':
        sayAt(m.round, m.elapsedSec, 'PLAY_BY_PLAY', book.fresh(rng, [CUT_PBP], v, `${m.description}!`));
        sayAt(m.round, m.elapsedSec, 'COLOR', book.tryPick(rng, CUT_COLOR, v));
        break;
      case 'DEDUCTION':
        sayAt(m.round, m.elapsedSec, 'PLAY_BY_PLAY', book.fresh(rng, [DEDUCTION_PBP], v, `${m.description}!`));
        break;
      case 'DESPERATION_SURGE':
        sayAt(m.round, 300, 'COLOR', book.fresh(rng, [SURGE_COLOR], v, m.description));
        break;
      case 'FINISH': {
        if (result.method === 'DECISION' || result.method === 'DRAW') {
          sayAt(m.round, m.elapsedSec, 'PLAY_BY_PLAY', m.description);
          if (winner) sayAt(m.round, m.elapsedSec, 'COLOR', book.pick(rng, isWrestler(winner) && result.qualityScore < 55 ? WRESTLER_DECISION : DECISION_COLOR, { W: winner.nameKo, L: loser?.nameKo }));
          break;
        }
        const legFinish = result.method === 'SUBMISSION' && has(x, 'LEG_LOCK_HUNTER') && /힐훅|니바|토홀드|카프 슬라이서/.test(result.methodDetail ?? '');
        if (result.stoppage === 'TKO_DOCTOR_STOPPAGE') {
          sayAt(m.round, m.elapsedSec, 'PLAY_BY_PLAY', book.fresh(rng, [DOCTOR_FINISH], v, m.description));
          break;
        }
        const pool =
          result.method === 'KO_TKO' && isBoxer(x)
            ? BOXER_KO_FINISH
            : isBoxer(y)
              ? BOXER_GROUND_FINISH
              : m.round === 1 && has(x, 'FIRST_ROUND_BLITZ')
                ? BLITZ_FINISH
                : legFinish
                  ? LEGLOCK_FINISH
                  : result.method === 'SUBMISSION'
                    ? FINISH_SUB
                    : FINISH_KO;
        sayAt(m.round, m.elapsedSec, 'PLAY_BY_PLAY', book.fresh(rng, [pool, result.method === 'SUBMISSION' ? FINISH_SUB : FINISH_KO], v, m.description));
        break;
      }
    }
  }

  // 4. 결과 의미: 타이틀 교체/방어, 이변
  const social: SocialPost[] = [];
  let callout: CommentaryResult['callout'];
  const end = (speaker: CommentaryLine['speaker'], text: string | null) => sayAt(result.endRound, result.endTimeSec, speaker, text);
  if (winner && loser) {
    const wv: Vars = { W: winner.nameKo, L: loser.nameKo, detail: result.methodDetail, n: winner.record.streak + 1, div: DIV_KO[div] ?? '라이트급' };
    const titleChange = bout.isTitleFight && holdsBelt(loser);
    const titleDefense = bout.isTitleFight && holdsBelt(winner);
    const upset = !titleChange && isUpset(winner, loser);
    if (bout.isSuperfight) end('PLAY_BY_PLAY', book.pick(rng, SUPERFIGHT_WIN, wv));
    else if (titleChange) end('PLAY_BY_PLAY', book.pick(rng, TITLE_CHANGE, wv));
    else if (titleDefense) end('PLAY_BY_PLAY', book.pick(rng, TITLE_DEFENSE, wv));
    if (upset) end('COLOR', book.pick(rng, UPSET, wv));

    // 5. 옥타곤 인터뷰
    const interviewPool = titleChange
      ? INTERVIEW_TITLE
      : isBoxer(winner) && result.method === 'KO_TKO'
        ? INTERVIEW_BOXER
        : isWrestlingChamp(winner)
          ? INTERVIEW_WRESTLER
          : winner.record.streak + 1 >= 3 && rng.chance(0.6)
            ? INTERVIEW_STREAK
            : INTERVIEW[winner.personality];
    const quote = book.fresh(rng, [interviewPool, INTERVIEW[winner.personality], INTERVIEW.GENTLEMAN, INTERVIEW.VETERAN], wv);
    if (quote) end('OCTAGON_INTERVIEW', `${winner.nameKo}: "${quote}"`);

    // 콜아웃: 이미 싸운 상대는 제외 → ① 1~4계단 위 미대결 랭커 ② 미대결 영입 스타 ③ 미대결 라이벌 (신사는 하지 않음)
    const target = pickCalloutTarget(winner, fighters, history, [loser.id])?.target;
    if (target && winner.personality !== 'GENTLEMAN') {
      const text = book.fresh(rng, [CALLOUT], { T: target.nameKo }, `${target.nameKo}, 기다려라. 곧 간다!`);
      if (text) {
        callout = { fighterId: winner.id, targetId: target.id, text };
        end('OCTAGON_INTERVIEW', `${winner.nameKo}: "${text}"`);
      }
    }

    // 6. SNS: 가장 특별한 상황 2~3개 + 패자 반응 + 품질 반응
    const finish = result.method === 'KO_TKO' || result.method === 'SUBMISSION';
    const s = (pool: readonly string[], sentiment: SocialPost['sentiment'], type: SocialPost['authorType'] = 'FAN') => {
      const text = book.tryPick(rng, pool, wv);
      if (text) social.push(post(rng, `c${social.length}`, text, sentiment, type));
    };
    if (titleChange) s(SOC_TITLE_CHANGE, 'POSITIVE');
    if (upset) s(SOC_UPSET, 'POSITIVE');
    if (isBoxer(winner) && result.method === 'KO_TKO') s(SOC_BOXER_KO, 'POSITIVE');
    if (isBoxer(loser) && (result.method === 'SUBMISSION' || (result.stats[winner.id === a.id ? 0 : 1].takedownsLanded ?? 0) >= 2)) s(SOC_BOXER_EXPOSED, 'NEGATIVE');
    if (calfSeen && has(winner, 'CALF_KICK_SPECIALIST')) s(SOC_CALF, 'POSITIVE');
    if (finish && result.endRound === 1 && has(winner, 'FIRST_ROUND_BLITZ')) s(SOC_BLITZ, 'POSITIVE');
    if (result.method === 'SUBMISSION' && has(winner, 'LEG_LOCK_HUNTER')) s(SOC_LEGLOCK, 'POSITIVE');
    if (!finish && isWrestler(winner) && result.qualityScore < 55) s(SOC_WRESTLER_SMOTHER, 'NEGATIVE');
    if (rivalry >= 50) s(SOC_RIVALRY, 'NEUTRAL');
    if (winner.record.streak + 1 >= 3) s(SOC_STREAK, 'POSITIVE');
    if (social.length < 2) s(finish ? SOC_FINISH : result.decisionType === 'SPLIT' ? SOC_SPLIT : SOC_DECISION, result.decisionType === 'SPLIT' ? 'NEGATIVE' : 'POSITIVE');
    s(SOC_LOSER, 'NEUTRAL');
    if (result.qualityScore >= 80) s(SOC_FOTN, 'POSITIVE', 'JOURNALIST');
    if (result.qualityScore <= 40) s(SOC_BORING, 'NEGATIVE');
  } else {
    social.push(post(rng, 'c0', book.pick(rng, SOC_DRAW, base), 'NEUTRAL'));
  }

  return { lines, socialPosts: social.slice(0, 6), callout, source: 'TEMPLATE' };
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
