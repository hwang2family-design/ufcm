/**
 * AI 서사 생성 프로토콜 (서버·클라이언트 공용, 프레임워크 무관 순수 TS).
 *
 * 모델은 JSON 대신 "한 줄 = 한 항목" 형식으로 답합니다. 스트리밍 중 줄이 끝날 때마다
 * 바로 검증해서 화면에 흘려보낼 수 있고, 형식이 깨진 줄은 버리면 그만이라 견고합니다.
 *
 *   미디어데이           H|헤드라인
 *                        P|<HOST|PROMOTER|선수ID>|<열기 0-10>|대사
 *                        S|<X|INSTAGRAM|FORUM>|<FAN|JOURNALIST|PUNDIT>|<POS|NEG|NEU>|<계정명>|본문
 *   중계                 C|<라운드>|<m:ss>|<PBP|COLOR|INT>|문장
 *                        S|... (위와 같음)
 *                        CO|<대상 선수ID>|콜아웃 대사
 *
 * 서버는 검증된 항목을 NDJSON(줄 단위 JSON) 이벤트로 브라우저에 스트리밍합니다.
 * 숫자(Hype 보너스 등)는 절대 LLM이 정하지 않습니다. 밸런스는 엔진 몫입니다.
 */
import type { CommentaryLine, ID, PressConferenceLine, SocialPost } from '../types/game';

export type AiStreamEvent =
  | { t: 'headline'; v: string }
  | { t: 'press'; v: PressConferenceLine }
  | { t: 'social'; v: SocialPost }
  | { t: 'line'; v: CommentaryLine }
  | { t: 'callout'; v: { targetId: ID; text: string } }
  | { t: 'done'; model: string }
  | { t: 'error'; message: string };

export type AiProvider = 'gemini' | 'claude';

export interface AiStatus {
  available: boolean;
  provider?: AiProvider;
  model?: string;
  reason?: string;
}

const PLATFORM: Record<string, SocialPost['platform']> = { X: 'X', INSTAGRAM: 'INSTAGRAM', IG: 'INSTAGRAM', FORUM: 'FORUM' };
const AUTHOR: Record<string, SocialPost['authorType']> = { FAN: 'FAN', JOURNALIST: 'JOURNALIST', PUNDIT: 'PUNDIT' };
const SENTIMENT: Record<string, SocialPost['sentiment']> = { POS: 'POSITIVE', NEG: 'NEGATIVE', NEU: 'NEUTRAL', POSITIVE: 'POSITIVE', NEGATIVE: 'NEGATIVE', NEUTRAL: 'NEUTRAL' };
const SPEAKER: Record<string, CommentaryLine['speaker']> = { PBP: 'PLAY_BY_PLAY', COLOR: 'COLOR', INT: 'OCTAGON_INTERVIEW' };

const MAX_TEXT = 240;

/** 문자열 해시 (좋아요 수처럼 표시용 숫자를 결정적으로 만들 때 사용) */
function hash(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return h >>> 0;
}

function cleanText(s: string | undefined): string | null {
  if (!s) return null;
  const t = s.replace(/\s+/g, ' ').replace(/^["“]|["”]$/g, '').trim();
  if (!t) return null;
  return t.length > MAX_TEXT ? t.slice(0, MAX_TEXT - 1) + '…' : t;
}

/** "|" 로 나누되 마지막 칸(본문)에는 "|"가 들어가도 되도록 n칸까지만 자름 */
function split(line: string, n: number): string[] {
  const parts = line.split('|');
  if (parts.length <= n) return parts.map((p) => p.trim());
  return [...parts.slice(0, n - 1).map((p) => p.trim()), parts.slice(n - 1).join('|').trim()];
}

function parseSocial(line: string, index: number): SocialPost | null {
  const [, platform, author, sentiment, handle, body] = split(line, 6);
  const text = cleanText(body);
  if (!text) return null;
  const h = (handle || 'fan').replace(/[^\w.가-힣]/g, '').slice(0, 20) || 'fan';
  return {
    id: `ai-s${index}`,
    platform: PLATFORM[platform?.toUpperCase()] ?? 'X',
    authorHandle: `@${h}`,
    authorType: AUTHOR[author?.toUpperCase()] ?? 'FAN',
    text,
    likes: 30 + (hash(text) % 8000),
    sentiment: SENTIMENT[sentiment?.toUpperCase()] ?? 'NEUTRAL',
  };
}

/** 줄 단위 파서. feed()에 델타 문자열을 넣으면 완성된 줄을 콜백으로 돌려줌 */
export class LineBuffer {
  private buf = '';
  constructor(private onLine: (line: string) => void) {}
  feed(chunk: string) {
    this.buf += chunk;
    let i: number;
    while ((i = this.buf.indexOf('\n')) >= 0) {
      const line = this.buf.slice(0, i).trim();
      this.buf = this.buf.slice(i + 1);
      if (line) this.onLine(line);
    }
  }
  flush() {
    const line = this.buf.trim();
    this.buf = '';
    if (line) this.onLine(line);
  }
}

export interface MediaDayParseContext {
  fighterIds: Set<ID>;
}

/** 미디어데이 한 줄 → 이벤트 (형식이 틀리면 null) */
export function parseMediaDayLine(raw: string, ctx: MediaDayParseContext, socialIndex: number): AiStreamEvent | null {
  const line = raw.replace(/^[-*>\s`]+/, '');
  const tag = line.split('|', 1)[0].trim().toUpperCase();
  if (tag === 'H') {
    const text = cleanText(split(line, 2)[1]);
    return text ? { t: 'headline', v: text.slice(0, 80) } : null;
  }
  if (tag === 'P') {
    const [, speaker, heat, body] = split(line, 4);
    const text = cleanText(body);
    const sp = speaker === 'HOST' || speaker === 'PROMOTER' ? speaker : ctx.fighterIds.has(speaker) ? speaker : null;
    if (!text || !sp) return null;
    const h = Number(heat);
    return { t: 'press', v: { speakerId: sp, text, heat: Number.isFinite(h) ? Math.max(0, Math.min(10, h)) : undefined } };
  }
  if (tag === 'S') {
    const post = parseSocial(line, socialIndex);
    return post ? { t: 'social', v: post } : null;
  }
  return null;
}

export interface CommentaryParseContext {
  /** 경기가 끝난 라운드와 시각(초). 그 뒤 시각의 줄은 버림 */
  endRound: number;
  endTimeSec: number;
  calloutTargets: Set<ID>;
}

const parseClock = (s: string): number | null => {
  const m = /^(\d{1,2}):(\d{2})$/.exec(s.trim());
  if (!m) return null;
  const sec = Number(m[1]) * 60 + Number(m[2]);
  return sec >= 0 && sec <= 300 ? sec : null;
};

/** 중계 한 줄 → 이벤트 (형식이 틀리거나 경기 종료 뒤 시각이면 null) */
export function parseCommentaryLine(raw: string, ctx: CommentaryParseContext, socialIndex: number): AiStreamEvent | null {
  const line = raw.replace(/^[-*>\s`]+/, '');
  const tag = line.split('|', 1)[0].trim().toUpperCase();
  if (tag === 'C') {
    const [, round, clock, speaker, body] = split(line, 5);
    const text = cleanText(body);
    const r = Number(round);
    const sp = SPEAKER[speaker?.toUpperCase()];
    if (!text || !sp || !Number.isInteger(r) || r < 1 || r > ctx.endRound) return null;
    if (sp === 'OCTAGON_INTERVIEW') return { t: 'line', v: { round: ctx.endRound, elapsedSec: ctx.endTimeSec, speaker: sp, text } };
    let sec = parseClock(clock ?? '');
    if (sec === null) return null;
    if (r === ctx.endRound) sec = Math.min(sec, ctx.endTimeSec);
    return { t: 'line', v: { round: r, elapsedSec: sec, speaker: sp, text } };
  }
  if (tag === 'S') {
    const post = parseSocial(line, socialIndex);
    return post ? { t: 'social', v: post } : null;
  }
  if (tag === 'CO') {
    const [, target, body] = split(line, 3);
    const text = cleanText(body);
    if (!text || !ctx.calloutTargets.has(target)) return null;
    return { t: 'callout', v: { targetId: target, text } };
  }
  return null;
}
