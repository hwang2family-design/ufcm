/**
 * 브라우저 쪽 AI 호출 도우미.
 * - /api/ai/* 가 없거나(GitHub Pages 정적 배포) 키가 없거나 실패하면 null을 돌려주고,
 *   호출한 쪽은 기존 템플릿 결과를 그대로 씁니다.
 * - 요청에는 선수 요약(FighterPersona)과 엔진이 정한 결과만 담습니다. 숫자는 엔진 몫입니다.
 */
import type {
  Bout,
  CommentaryRequest,
  CommentaryResult,
  FightEvent,
  GameState,
  ID,
  MediaDayRequest,
  MediaStance,
  MediaDayResult,
  PressConferenceLine,
  SocialPost,
  CommentaryLine,
} from '../types/game';
import { toPersona } from '../game/core';
import type { AiStatus, AiStreamEvent } from './protocol';

const BASE = process.env.NEXT_PUBLIC_BASE_PATH ?? '';
/** GitHub Pages 같은 정적 배포에서는 API 라우트가 없으므로 요청 자체를 하지 않음 */
const STATIC_BUILD = process.env.NEXT_PUBLIC_STATIC_EXPORT === '1';

export async function fetchAiStatus(): Promise<AiStatus> {
  if (STATIC_BUILD) return { available: false, reason: '정적 배포 (GitHub Pages)' };
  try {
    const res = await fetch(`${BASE}/api/ai/status/`, { cache: 'no-store' });
    if (!res.ok) return { available: false, reason: `상태 확인 실패 (${res.status})` };
    return (await res.json()) as AiStatus;
  } catch {
    return { available: false, reason: '서버에 연결할 수 없음' };
  }
}

/** NDJSON 스트림을 읽어 이벤트마다 콜백. 'done'을 받으면 true */
async function readStream(path: string, payload: unknown, onEvent: (e: AiStreamEvent) => void, signal?: AbortSignal): Promise<{ ok: boolean; error?: string }> {
  let res: Response;
  try {
    res = await fetch(`${BASE}${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload), signal });
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : '네트워크 오류' };
  }
  if (!res.ok || !res.body) {
    const err = await res.json().catch(() => null);
    return { ok: false, error: (err as { error?: string } | null)?.error ?? `HTTP ${res.status}` };
  }
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buf = '';
  let ok = false;
  let error: string | undefined;
  const handle = (line: string) => {
    if (!line.trim()) return;
    let ev: AiStreamEvent;
    try {
      ev = JSON.parse(line) as AiStreamEvent;
    } catch {
      return;
    }
    if (ev.t === 'done') ok = true;
    else if (ev.t === 'error') error = ev.message;
    else onEvent(ev);
  };
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buf += decoder.decode(value, { stream: true });
      let i: number;
      while ((i = buf.indexOf('\n')) >= 0) {
        handle(buf.slice(0, i));
        buf = buf.slice(i + 1);
      }
    }
    handle(buf);
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : '스트림 오류' };
  }
  return ok ? { ok } : { ok: false, error: error ?? '응답이 중간에 끊겼습니다' };
}

// ── 미디어데이 ──────────────────────────────────────────────

export function buildMediaDayRequest(game: GameState, event: FightEvent, stance?: MediaStance, brawlerIds?: ID[]): MediaDayRequest {
  return {
    eventId: event.id,
    stance,
    brawlerIds,
    promotionName: game.promotion.name,
    language: game.settings.language,
    bouts: [...event.bouts]
      .filter((b) => b.status !== 'CANCELLED')
      .sort((a, b) => a.order - b.order)
      .map((b) => {
        const a = game.fighters[b.fighterAId];
        const c = game.fighters[b.fighterBId];
        return {
          boutId: b.id,
          slot: b.slot,
          isTitleFight: b.isTitleFight,
          fighterA: toPersona(a),
          fighterB: toPersona(c),
          rivalryLevel: Math.max(a.rivalries[c.id] ?? 0, c.rivalries[a.id] ?? 0),
        };
      }),
  };
}

export type MediaDayDraft = Pick<MediaDayResult, 'pressConference' | 'socialPosts'> & { headline: string };

/**
 * AI 미디어데이. onProgress로 지금까지 받은 내용을 계속 넘겨줌.
 * 성공하면 MediaDayResult(source 'AI', hypeBonus는 0 — 엔진이 채움), 실패하면 null + 사유.
 */
export async function generateMediaDay(
  req: MediaDayRequest,
  onProgress: (draft: MediaDayDraft) => void,
  signal?: AbortSignal,
): Promise<{ result: MediaDayResult | null; error?: string }> {
  const press: PressConferenceLine[] = [];
  const social: SocialPost[] = [];
  let headline = '';
  const r = await readStream(
    '/api/ai/media-day/',
    req,
    (e) => {
      if (e.t === 'headline') headline = e.v;
      else if (e.t === 'press') press.push(e.v);
      else if (e.t === 'social') social.push(e.v);
      else return;
      onProgress({ headline, pressConference: [...press], socialPosts: [...social] });
    },
    signal,
  );
  if (!r.ok || press.length < 4) return { result: null, error: r.error ?? '기자회견 대사가 너무 적습니다' };
  return { result: { pressConference: press, socialPosts: social, headline: headline || '미디어데이 종료', hypeBonus: 0, source: 'AI' } };
}

// ── 중계 ───────────────────────────────────────────────────

export function buildCommentaryRequest(game: GameState, bout: Bout): CommentaryRequest | null {
  const r = bout.result;
  if (!r) return null;
  const a = game.fighters[bout.fighterAId];
  const b = game.fighters[bout.fighterBId];
  const winner = r.winnerId ? game.fighters[r.winnerId] : null;
  // 콜아웃 후보: 승자의 라이벌 + 승자보다 높은 랭커 (상대 제외, 활동 중인 선수)
  const candidates = winner
    ? Object.values(game.fighters)
        .filter((f) => f.id !== a.id && f.id !== b.id && f.status === 'ACTIVE' && f.weightClass === winner.weightClass)
        .map((f) => ({ f, score: (winner.rivalries[f.id] ?? 0) + (f.rank !== null && (winner.rank === null || f.rank < winner.rank) ? 60 - f.rank * 3 : 0) }))
        .filter((x) => x.score > 0)
        .sort((x, y) => y.score - x.score)
        .slice(0, 4)
        .map((x) => toPersona(x.f))
    : [];
  return {
    boutId: bout.id,
    fighterA: toPersona(a),
    fighterB: toPersona(b),
    rounds: bout.rounds,
    isTitleFight: bout.isTitleFight,
    keyMoments: r.keyMoments.slice(0, 80),
    calloutCandidates: candidates,
    result: {
      winnerId: r.winnerId,
      method: r.method,
      methodDetail: r.methodDetail,
      endRound: r.endRound,
      endTimeSec: r.endTimeSec,
      qualityScore: r.qualityScore,
      decisionType: r.decisionType,
    },
    language: game.settings.language,
  };
}

/**
 * AI 중계. 템플릿 결과(fallback)를 받아 콜아웃은 AI가 유효한 대상을 고르지 못하면 템플릿 것을 유지.
 */
export async function generateCommentary(
  req: CommentaryRequest,
  fallback: CommentaryResult | undefined,
  signal?: AbortSignal,
): Promise<{ result: CommentaryResult | null; error?: string }> {
  const lines: CommentaryLine[] = [];
  const social: SocialPost[] = [];
  let calloutRaw: { targetId: string; text: string } | undefined;
  const r = await readStream(
    '/api/ai/commentary/',
    req,
    (e) => {
      if (e.t === 'line') lines.push(e.v);
      else if (e.t === 'social') social.push(e.v);
      else if (e.t === 'callout') calloutRaw = e.v;
    },
    signal,
  );
  if (!r.ok || lines.length < 6) return { result: null, error: r.error ?? '중계 문장이 너무 적습니다' };

  const winnerId = req.result.winnerId;
  const winner = winnerId === req.fighterA.id ? req.fighterA : winnerId === req.fighterB.id ? req.fighterB : null;
  let callout = fallback?.callout;
  if (winner && calloutRaw && winner.personality !== 'GENTLEMAN') {
    callout = { fighterId: winner.id, targetId: calloutRaw.targetId, text: calloutRaw.text };
    const name = winner.name;
    lines.push({ round: req.result.endRound, elapsedSec: req.result.endTimeSec, speaker: 'OCTAGON_INTERVIEW', text: `${name}: "${calloutRaw.text}"` });
  } else if (callout) {
    // AI가 콜아웃을 안 했으면 템플릿 콜아웃 대사를 인터뷰에 붙여 게임 효과(라이벌 증가)와 화면을 일치시킴
    const name = (callout.fighterId === req.fighterA.id ? req.fighterA : req.fighterB).name;
    lines.push({ round: req.result.endRound, elapsedSec: req.result.endTimeSec, speaker: 'OCTAGON_INTERVIEW', text: `${name}: "${callout.text}"` });
  }
  // 시간순 정렬 (같은 시각이면 모델이 쓴 순서 유지)
  const sorted = lines.map((l, i) => ({ l, i })).sort((x, y) => x.l.round - y.l.round || x.l.elapsedSec - y.l.elapsedSec || x.i - y.i).map((x) => x.l);
  return { result: { lines: sorted, socialPosts: social, callout, source: 'AI' } };
}
