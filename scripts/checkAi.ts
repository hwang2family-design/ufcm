/**
 * AI 연동 오프라인 검사 (API 호출 없음, 과금 없음)
 * - 실제 게임 상태로 요청/프롬프트를 만들 수 있는지
 * - 모델 출력 파서가 올바른 줄은 받고, 잘못된 줄(가짜 ID, 경기 종료 뒤 시각 등)은 버리는지
 * 실행: npm run check:ai
 */
import { loadBuiltinRoster } from '../src/data/roster';
import { loadFictionalFixture } from './fixtures';
import { createNewGame } from '../src/game/newGame';
import { announceEvent, createEvent, runMediaDay, setBout } from '../src/game/eventPlanner';
import { autoBook } from './autoPlayer';
import { fillTemplateCommentary, startFightNight } from '../src/game/fightNight';
import { buildCommentaryRequest, buildMediaDayRequest } from '../src/ai/client';
import { commentaryPrompt, mediaDayPrompt } from '../src/ai/prompts';
import { LineBuffer, parseCommentaryLine, parseMediaDayLine } from '../src/ai/protocol';
import type { MediaDayResult } from '../src/types/game';

let checks = 0;
const ok = (cond: unknown, msg: string) => {
  checks++;
  if (!cond) {
    console.error('✗', msg);
    process.exit(1);
  }
};

// 1. 실제 게임으로 대회 편성
let g = createNewGame(7, loadFictionalFixture()); // 고정 테스트 데이터: 가상 로스터
// 시작 시 선수들이 회복/캠프 중일 수 있으므로 12주 뒤 넘버링 PPV(10경기)로 편성
g = createEvent(g, { venueId: 'venue-02', week: g.currentWeek + 12, tier: 'NUMBERED_PPV' });
const eventId = g.upcomingEvents[0].id;
const pairs = [['lw-001', 'lw-002'], ['lw-003', 'lw-014'], ['lw-005', 'lw-006'], ['lw-004', 'lw-008']];
pairs.forEach(([a, b], i) => (g = setBout(g, eventId, i, a, b)));
g = autoBook(g, eventId); // 나머지 6경기 (메인 카드 1 + 프릴림 5)
ok(g.upcomingEvents[0].bouts.length === 10, 'PPV 10경기 편성');
g = announceEvent(g, eventId);

// 2. 미디어데이 요청/프롬프트
const mreq = buildMediaDayRequest(g, g.upcomingEvents[0]);
ok(mreq.bouts.length === 5, '미디어데이 요청은 메인 카드 5경기만 (프릴림 제외)');
const mp = mediaDayPrompt(mreq);
ok(mp.user.includes('lw-001') && mp.user.includes('카이라트'), '프롬프트에 선수 ID와 이름');
ok(!/UFC/.test(mp.user), '프롬프트에 실존 단체명 없음');
const mpStir = mediaDayPrompt(buildMediaDayRequest(g, g.upcomingEvents[0], 'STIR_RIVALRY', ['lw-001']));
ok(mpStir.user.includes('트래시토크') && mpStir.user.includes('난투극'), '스탠스·난동 지시가 프롬프트에 포함');

const ids = new Set(mreq.bouts.flatMap((b) => [b.fighterA.id, b.fighterB.id]));
ok(parseMediaDayLine('H|헤드라인', { fighterIds: ids }, 0)?.t === 'headline', 'H 줄');
ok(parseMediaDayLine('P|lw-001|8|넌 끝이다', { fighterIds: ids }, 0)?.t === 'press', 'P 줄 (유효 ID)');
ok(parseMediaDayLine('P|lw-999|8|가짜', { fighterIds: ids }, 0) === null, 'P 줄 (없는 ID는 버림)');
ok(parseMediaDayLine('P|HOST|x|시작합니다', { fighterIds: ids }, 0)?.t === 'press', 'P 줄 (열기 숫자 아님 → 허용, heat 없음)');
const sp = parseMediaDayLine('S|X|FAN|POS|fan_1|이건 본다 | 진짜로', { fighterIds: ids }, 3);
ok(sp?.t === 'social' && sp.v.text === '이건 본다 | 진짜로' && sp.v.id === 'ai-s3', 'S 줄 (본문의 | 유지)');
ok(parseMediaDayLine('그냥 문장', { fighterIds: ids }, 0) === null, '형식 없는 줄 버림');
ok(parseMediaDayLine('- P|HOST|1|마크다운 목록', { fighterIds: ids }, 0)?.t === 'press', '목록 기호 제거');

// 3. AI 결과를 넣어도 Hype 보너스는 엔진이 정함
const fake: MediaDayResult = { pressConference: [{ speakerId: 'HOST', text: 'x' }], socialPosts: [], hypeBonus: 999, headline: 'AI', source: 'AI' };
const gAi = runMediaDay(g, eventId, fake);
const gTpl = runMediaDay(g, eventId);
ok(gAi.upcomingEvents[0].mediaDay!.hypeBonus === gTpl.upcomingEvents[0].mediaDay!.hypeBonus, 'AI 결과여도 Hype 보너스 = 엔진 계산값');
ok(gAi.upcomingEvents[0].mediaDay!.source === 'AI', 'AI 출처 표시');

// 4. 중계 요청/프롬프트/파서
g = { ...gTpl, currentWeek: gTpl.upcomingEvents[0].week };
g = startFightNight(g, eventId);
const live = g.upcomingEvents[0];
for (const b of live.bouts.filter((x) => x.result)) {
  const req = buildCommentaryRequest(g, b)!;
  ok(req && req.keyMoments.length > 0, '중계 요청 생성');
  ok(!req.calloutCandidates?.some((c) => c.id === b.fighterAId || c.id === b.fighterBId), '콜아웃 후보에 상대 선수 제외');
  const cp = commentaryPrompt(req, req.calloutCandidates ?? []);
  ok(cp.user.includes(`${req.result.endRound}R`), '프롬프트에 종료 시각');
  const ctx = { endRound: req.result.endRound, endTimeSec: req.result.endTimeSec, calloutTargets: new Set((req.calloutCandidates ?? []).map((c) => c.id)) };
  ok(parseCommentaryLine('C|1|0:00|PBP|시작!', ctx, 0)?.t === 'line', 'C 줄');
  ok(parseCommentaryLine(`C|${req.result.endRound + 1}|1:00|PBP|종료 뒤`, ctx, 0) === null, '종료 뒤 라운드는 버림');
  const late = parseCommentaryLine(`C|${req.result.endRound}|4:59|PBP|늦은 시각`, ctx, 0);
  ok(late?.t === 'line' && late.v.elapsedSec <= req.result.endTimeSec, '종료 라운드 시각은 종료 시각으로 자름');
  ok(parseCommentaryLine('C|1|7:00|PBP|5분 초과', ctx, 0) === null, '잘못된 시각 버림');
  ok(parseCommentaryLine('CO|lw-999|나와라', ctx, 0) === null, '후보 아닌 콜아웃 버림');
  if (req.calloutCandidates?.length) ok(parseCommentaryLine(`CO|${req.calloutCandidates[0].id}|나와라`, ctx, 0)?.t === 'callout', '후보 콜아웃 허용');
}

// 4b. AI 모드: 템플릿 중계 없이 시작 → 템플릿 모드로 바꾸면 빈 중계만 채움
const gAiLive = startFightNight({ ...gTpl, currentWeek: gTpl.upcomingEvents[0].week }, eventId, { withTemplateCommentary: false });
const aiBouts = gAiLive.upcomingEvents[0].bouts.filter((b) => b.result);
ok(aiBouts.length > 0 && aiBouts.every((b) => !b.commentary), 'AI 모드 시작 시 템플릿 중계 없음');
ok(aiBouts.every((b, i) => JSON.stringify(b.result) === JSON.stringify(live.bouts.filter((x) => x.result)[i].result)), 'AI/템플릿 모드의 경기 결과 동일 (엔진 결정)');
const filled = fillTemplateCommentary(gAiLive, eventId).upcomingEvents[0].bouts.filter((b) => b.result);
ok(filled.every((b) => b.commentary?.source === 'TEMPLATE'), '템플릿 모드 전환 시 빈 중계 채움');

// 5. 스트리밍 줄 버퍼 (청크가 줄 중간에서 끊겨도 정확히 조립)
const got: string[] = [];
const lb = new LineBuffer((l) => got.push(l));
const src = 'H|첫 줄\nP|HOST|1|둘째';
for (let i = 0; i < src.length; i += 3) lb.feed(src.slice(i, i + 3));
lb.feed(' 줄\n\nS|X|FAN|POS|a|셋째');
lb.flush();
ok(got.length === 3 && got[1] === 'P|HOST|1|둘째 줄' && got[2] === 'S|X|FAN|POS|a|셋째', 'LineBuffer 조립');

console.log(`✓ AI 연동 검사 ${checks}개 통과 (API 호출 없음)`);
