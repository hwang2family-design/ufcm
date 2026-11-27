/**
 * 서버 전용: Claude API 호출 + NDJSON 스트리밍.
 * 이 파일은 src/app/api/** 라우트에서만 import 합니다. 브라우저 번들에 들어가면 안 됩니다.
 * API 키는 process.env.ANTHROPIC_API_KEY (서버 환경변수)로만 읽고, 클라이언트로 절대 보내지 않습니다.
 */
import Anthropic from '@anthropic-ai/sdk';
import { LineBuffer, type AiStatus, type AiStreamEvent } from './protocol';

export const DEFAULT_MODEL = 'claude-opus-5-5';

type Effort = 'low' | 'medium' | 'high' | 'xhigh' | 'max';

export function aiConfig() {
  const model = process.env.AI_MODEL?.trim() || DEFAULT_MODEL;
  const effortEnv = process.env.AI_EFFORT?.trim() as Effort | undefined;
  const effort: Effort = effortEnv && ['low', 'medium', 'high', 'xhigh', 'max'].includes(effortEnv) ? effortEnv : 'low';
  return { model, effort, hasKey: Boolean(process.env.ANTHROPIC_API_KEY?.trim()), disabled: process.env.AI_DISABLED === '1' };
}

export function aiStatus(): AiStatus {
  const c = aiConfig();
  if (c.disabled) return { available: false, reason: 'AI_DISABLED=1' };
  if (!c.hasKey) return { available: false, reason: 'ANTHROPIC_API_KEY 없음' };
  return { available: true, model: c.model };
}

/** 서버 측 거절 대체(fallback)는 Haiku 계열에선 지원되지 않음 */
const supportsServerFallback = (model: string) => !model.includes('haiku');

let client: Anthropic | null = null;
const getClient = () => (client ??= new Anthropic({ maxRetries: 2, timeout: 90_000 }));

export interface GenerateOptions {
  system: string;
  user: string;
  maxTokens: number;
  /** 모델이 쓴 한 줄을 검증해서 이벤트로 바꿈. null이면 버림 */
  parseLine: (line: string) => AiStreamEvent | null;
  /** 이 개수보다 적게 나오면 실패로 간주 (클라이언트가 템플릿으로 대체) */
  minEvents: number;
}

const encoder = new TextEncoder();

/** 모델 출력 → 검증된 NDJSON 이벤트 스트림 Response */
export function streamGeneration(req: Request, opts: GenerateOptions): Response {
  const status = aiStatus();
  if (!status.available) return Response.json({ error: status.reason }, { status: 503 });
  const { model, effort } = aiConfig();

  const body = new ReadableStream<Uint8Array>({
    async start(controller) {
      const send = (e: AiStreamEvent) => controller.enqueue(encoder.encode(JSON.stringify(e) + '\n'));
      let count = 0;
      const lines = new LineBuffer((line) => {
        const ev = opts.parseLine(line);
        if (ev) {
          count++;
          send(ev);
        }
      });
      try {
        const stream = getClient().beta.messages.stream(
          {
            model,
            max_tokens: opts.maxTokens,
            system: opts.system,
            messages: [{ role: 'user', content: opts.user }],
            output_config: { effort },
            ...(supportsServerFallback(model) ? { betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default' as const } : {}),
          },
          { signal: req.signal },
        );
        for await (const event of stream) {
          if (event.type === 'content_block_delta' && event.delta.type === 'text_delta') lines.feed(event.delta.text);
        }
        lines.flush();
        const final = await stream.finalMessage();
        if (final.stop_reason === 'refusal') send({ t: 'error', message: '모델이 생성을 거절했습니다' });
        else if (count < opts.minEvents) send({ t: 'error', message: `형식에 맞는 줄이 부족합니다 (${count}개)` });
        else send({ t: 'done', model: final.model });
      } catch (e) {
        send({ t: 'error', message: describeError(e) });
      } finally {
        controller.close();
      }
    },
  });

  return new Response(body, {
    headers: { 'Content-Type': 'application/x-ndjson; charset=utf-8', 'Cache-Control': 'no-store', 'X-Accel-Buffering': 'no' },
  });
}

function describeError(e: unknown): string {
  if (e instanceof Anthropic.AuthenticationError) return 'API 키가 올바르지 않습니다';
  if (e instanceof Anthropic.RateLimitError) return '요청 한도 초과 (잠시 후 다시 시도)';
  if (e instanceof Anthropic.APIError) return `Claude API 오류 ${e.status ?? ''}`.trim();
  if (e instanceof Error && e.name === 'AbortError') return '요청이 취소되었습니다';
  return e instanceof Error ? e.message : String(e);
}

/** 요청 본문 크기 제한 후 JSON 파싱 */
export async function readJson<T>(req: Request, maxBytes = 64_000): Promise<T | null> {
  const text = await req.text();
  if (text.length > maxBytes) return null;
  try {
    return JSON.parse(text) as T;
  } catch {
    return null;
  }
}
