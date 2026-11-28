/**
 * LLM 프롬프트 빌더 (순수 함수). 서버 라우트에서만 사용하지만 브라우저 코드와도 의존성이 없습니다.
 * 형식 규칙은 protocol.ts 의 파서와 1:1로 맞춰야 합니다.
 */
import type { CommentaryRequest, FighterPersona, KeyMoment, MediaDayRequest, MediaStance } from '../types/game';
import { fmtTime } from '../engine/matchSimulator';

const DIV_KO: Record<string, string> = { FEATHERWEIGHT: '페더급', LIGHTWEIGHT: '라이트급', WELTERWEIGHT: '웰터급' };

const PERSONALITY_KO = {
  TRASH_TALKER: '독설가 (상대를 깎아내리는 도발, 자기 과시)',
  VILLAIN: '악역 (관중 야유를 즐김, 위협적이고 거만함)',
  GENTLEMAN: '신사 (상대를 존중, 차분하고 겸손하지만 자신감 있음)',
  VETERAN: '베테랑 (노련하고 담담함, 경험을 강조)',
} as const;

const STYLE_KO: Record<FighterPersona['style'], string> = { STRIKER: '스트라이커', WRESTLER: '레슬러', BJJ_SPECIALIST: '주짓수 스페셜리스트', ALL_ROUNDER: '올라운더' };

const ORIGIN_KO: Record<string, string> = {
  HOMEGROWN: '자체 육성',
  RIVAL_MMA: '타 단체 출신',
  CROSSOVER_BOXING: '복싱에서 전향',
  CROSSOVER_WRESTLING: '레슬링에서 전향',
};

const SHARED_RULES = `
공통 규칙:
- 이 게임 속 대회·발언·SNS는 모두 허구의 시뮬레이션입니다. 선수와 단체는 주어진 이름만 쓰고, 목록에 없는 실존 인물(다른 선수·방송사·기자) 이름은 쓰지 마세요.
- 실존 선수가 등장하더라도 사생활·범죄·약물 같은 경기 밖 사실을 지어내지 말고, 주어진 전적·스타일·말버릇 안에서만 캐릭터를 연기하세요.
- 트래시 토크는 스포츠 안의 도발 수준으로. 인종·국적·성별·장애 비하, 경기 밖 실제 폭력 위협, 욕설은 쓰지 마세요.
- 선수 이름은 주어진 한국어 표기를 그대로 쓰고, 한국어 조사(은/는, 이/가, 을/를)를 받침에 맞게 쓰세요.
- 출력은 아래 형식의 줄만. 머리말, 설명, 빈 줄, 마크다운, 코드블록, 번호 매기기 없이 바로 시작하세요.
- 한 줄에 한 항목. 칸 구분자는 "|" 입니다. 본문에 줄바꿈을 넣지 마세요.`;

function persona(p: FighterPersona): string {
  return [
    `  - ID: ${p.id}`,
    `    이름: ${p.name} ("${p.nickname}")`,
    `    성격: ${PERSONALITY_KO[p.personality]}`,
    `    스타일: ${STYLE_KO[p.style]} / 출신: ${ORIGIN_KO[p.origin] ?? p.origin}`,
    `    랭킹: ${p.rank === null ? '랭킹 외' : p.rank === 0 ? '챔피언' : `${p.rank}위`} / 전적 ${p.record} / 인기 ${p.popularity}`,
    `    소개: ${p.bio}`,
    p.personaTags?.length ? `    특징: ${p.personaTags.join(', ')}` : '',
  ]
    .filter(Boolean)
    .join('\n');
}

const SLOT_KO = { MAIN_EVENT: '메인 이벤트', CO_MAIN_EVENT: '코메인 이벤트', MAIN_CARD: '메인 카드', PRELIM: '프릴림' } as const;

export function mediaDayPrompt(req: MediaDayRequest): { system: string; user: string } {
  const system = `당신은 가상 MMA 단체 "${req.promotionName}"를 운영하는 프로모터 시뮬레이션 게임의 작가입니다.
대회 전 공식 기자회견의 설전과 그 직후 SNS 반응을 실감 나게 씁니다. 각 선수의 성격·출신·라이벌 관계가 대사에 드러나야 합니다.
${SHARED_RULES}

출력 형식:
H|기사 헤드라인 (40자 이내, 첫 줄)
P|화자|열기|대사
S|플랫폼|작성자유형|감정|계정명|본문

- 화자: HOST(사회자), PROMOTER(대표), 또는 선수 ID 그대로 (예: ${req.bouts[0]?.fighterA.id ?? 'lw-001'}).
- 열기: 0~10 숫자. 도발이 셀수록 높게.
- 플랫폼: X, INSTAGRAM, FORUM 중 하나. 작성자유형: FAN, JOURNALIST, PUNDIT 중 하나. 감정: POS, NEG, NEU 중 하나.
- 계정명: 영문/숫자/밑줄로 된 가상 핸들 (@ 없이).

구성:
1. H 한 줄.
2. P 줄 12~18개: HOST 개회 → 메인·코메인 선수들이 번갈아 2~3마디씩 (서로 받아치기) → 필요하면 HOST의 상황 묘사(예: 페이스오프에서 몸싸움, 괄호로 표기) → PROMOTER 마무리 한 마디.
   메인 카드 나머지 선수는 한 마디씩만 해도 됩니다.
3. S 줄 6~9개: 팬 예측, 반응, 기자 한 줄 평 등. 짧고 커뮤니티 말투로.`;

  const bouts = req.bouts
    .map(
      (b) => `[${SLOT_KO[b.slot]}${b.isTitleFight ? ' · 타이틀전' : ''}] 라이벌 수치 ${b.rivalryLevel}/100
${persona(b.fighterA)}
${persona(b.fighterB)}`,
    )
    .join('\n\n');

  const stanceGuide: Record<MediaStance, string> = {
    PUSH_CHALLENGER: '대표가 메인 이벤트 도전자를 띄워주는 분위기. 도전자는 자신감 넘치고, 챔피언(상위 랭커)은 신경이 쓰여 날카롭게 반응합니다.',
    STIR_RIVALRY: '대표가 트래시토크를 부추기는 분위기. 메인 이벤트 두 선수의 감정이 크게 격해지고 설전 수위가 높습니다.',
    RESPECT_TITLE: '정통 타이틀전을 강조하는 품격 있는 분위기. 선수들은 서로를 존중하면서도 승리를 다짐합니다. 악당 성격 선수도 비교적 절제합니다.',
    DAMAGE_CONTROL: '부상·대진 변경 악재를 수습하는 분위기. 사회자와 대표가 상황을 설명하고, 대체 투입 선수는 기회를 강조합니다.',
  };
  const brawlers = (req.brawlerIds ?? [])
    .map((id) => req.bouts.flatMap((b) => [b.fighterA, b.fighterB]).find((f) => f.id === id))
    .filter(Boolean)
    .map((f) => `${f!.name}(${f!.id})`);
  const user = `다음 대회의 기자회견을 써 주세요.
${req.stance ? `\n대표의 기자회견 운영 방향: ${stanceGuide[req.stance]}` : ''}${brawlers.length ? `\n돌발 상황: ${brawlers.join(', ')} 선수가 기자회견 도중 상대에게 달려들어 난투극이 벌어집니다. HOST의 괄호 묘사로 반드시 넣고, SNS 반응에도 반영하세요.` : ''}

${bouts}`;
  return { system, user };
}

function momentText(m: KeyMoment): string {
  return `- ${m.round}R ${fmtTime(m.elapsedSec)} [${m.type}] ${m.description}`;
}

const METHOD_KO = { KO_TKO: 'KO/TKO', SUBMISSION: '서브미션', DECISION: '판정', DRAW: '무승부', NO_CONTEST: '노 콘테스트' } as const;

export function commentaryPrompt(req: CommentaryRequest, calloutCandidates: FighterPersona[]): { system: string; user: string } {
  const r = req.result;
  const winner = r.winnerId === req.fighterA.id ? req.fighterA : r.winnerId === req.fighterB.id ? req.fighterB : null;
  const system = `당신은 가상 MMA 단체 중계방송의 캐스터와 해설위원입니다. 시뮬레이션 엔진이 이미 결정한 경기 결과와 주요 장면을 받아,
시간 순서대로 생생한 한국어 중계 멘트를 씁니다. 결과나 장면을 바꾸거나 없는 장면(다운, 서브미션 등)을 지어내면 안 됩니다.
${SHARED_RULES}

출력 형식:
C|라운드|분:초|화자|문장
S|플랫폼|작성자유형|감정|계정명|본문
CO|대상 선수 ID|콜아웃 대사

- 화자: PBP(캐스터, 빠르고 흥분된 실황), COLOR(해설, 전략·기술 분석), INT(경기 후 승자 옥타곤 인터뷰).
- 라운드·분:초는 주어진 주요 장면 시각에 맞추세요 (예: 2|3:15). 각 라운드는 5:00까지이고, 경기 종료 시각 이후로 쓰면 안 됩니다.
- S 형식은 플랫폼(X/INSTAGRAM/FORUM), 작성자유형(FAN/JOURNALIST/PUNDIT), 감정(POS/NEG/NEU), 계정명(영문 핸들, @ 없이), 본문.

구성:
1. C 줄 14~24개: 1R 0:00 경기 소개 → 주요 장면마다 PBP 실황 1줄, 중요한 장면엔 COLOR 분석 1줄 → 라운드 사이 COLOR 정리 → 피니시/판정 발표.
2. 승자가 있으면 INT 줄 1~2개 ("이름: 대사" 형식, 성격에 맞게).
3. S 줄 4~6개: 경기 직후 팬·기자 반응.
4. 승자 성격이 신사(GENTLEMAN)가 아니고 콜아웃 후보가 있으면 마지막에 CO 한 줄 (후보 ID 중 하나만). 없으면 생략.`;

  const user = `경기 정보
[${req.isSuperfight ? '챔피언 대 챔피언 슈퍼파이트 · ' : req.isTitleFight ? `${DIV_KO[req.weightClass ?? 'LIGHTWEIGHT']} 타이틀전 · ` : ''}${req.rounds}라운드]
${persona(req.fighterA)}
${persona(req.fighterB)}

결과: ${winner ? `${winner.name} 승리` : '무승부'} · ${METHOD_KO[r.method]}${r.methodDetail ? ` (${r.methodDetail})` : ''} · ${r.endRound}R ${fmtTime(r.endTimeSec)} 종료${r.decisionType ? ` · ${r.decisionType}` : ''}
경기 퀄리티 ${r.qualityScore}/100 (80 이상 명승부, 40 이하 지루한 경기)

주요 장면 (엔진 기록, 시간순)
${req.keyMoments.map(momentText).join('\n') || '- (특별한 장면 없음)'}

콜아웃 후보 (승자가 다음 상대로 지목할 수 있는 선수)
${calloutCandidates.length ? calloutCandidates.map((c) => `- ID: ${c.id} / ${c.name} / ${c.rank === null ? '랭킹 외' : c.rank === 0 ? '챔피언' : `${c.rank}위`}`).join('\n') : '- 없음'}`;
  return { system, user };
}
