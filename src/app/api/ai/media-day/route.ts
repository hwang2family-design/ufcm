import type { MediaDayRequest } from '@/types/game';
import { readJson, streamGeneration } from '@/ai/server';
import { mediaDayPrompt } from '@/ai/prompts';
import { parseMediaDayLine } from '@/ai/protocol';

export const dynamic = 'force-dynamic';
export const maxDuration = 120;

/** 미디어데이 기자회견 + SNS 반응 생성 (NDJSON 스트리밍) */
export async function POST(req: Request) {
  const body = await readJson<MediaDayRequest>(req);
  if (!body || !Array.isArray(body.bouts) || body.bouts.length === 0 || body.bouts.length > 6) {
    return Response.json({ error: '잘못된 요청' }, { status: 400 });
  }
  const fighterIds = new Set(body.bouts.flatMap((b) => [b.fighterA?.id, b.fighterB?.id]).filter((x): x is string => typeof x === 'string'));
  const { system, user } = mediaDayPrompt(body);
  let social = 0;
  return streamGeneration(req, {
    system,
    user,
    maxTokens: 16000,
    minEvents: 6,
    parseLine: (line) => {
      const ev = parseMediaDayLine(line, { fighterIds }, social);
      if (ev?.t === 'social') social++;
      return ev;
    },
  });
}
