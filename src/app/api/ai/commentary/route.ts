import type { CommentaryRequest } from '@/types/game';
import { readJson, streamGeneration } from '@/ai/server';
import { commentaryPrompt } from '@/ai/prompts';
import { parseCommentaryLine } from '@/ai/protocol';

export const dynamic = 'force-dynamic';
export const maxDuration = 120;

/** 경기 중계 + 팬 반응 + 콜아웃 생성 (NDJSON 스트리밍) */
export async function POST(req: Request) {
  const body = await readJson<CommentaryRequest>(req);
  const r = body?.result;
  if (!body || !body.fighterA || !body.fighterB || !r || !Array.isArray(body.keyMoments) || body.keyMoments.length > 120) {
    return Response.json({ error: '잘못된 요청' }, { status: 400 });
  }
  const candidates = (body.calloutCandidates ?? []).slice(0, 5);
  const { system, user } = commentaryPrompt(body, candidates);
  const ctx = { endRound: r.endRound, endTimeSec: r.endTimeSec, calloutTargets: new Set(candidates.map((c) => c.id)) };
  let social = 0;
  return streamGeneration(req, {
    system,
    user,
    maxTokens: 16000,
    minEvents: 8,
    parseLine: (line) => {
      const ev = parseCommentaryLine(line, ctx, social);
      if (ev?.t === 'social') social++;
      return ev;
    },
  });
}
