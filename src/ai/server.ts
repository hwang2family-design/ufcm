/**
 * 서버 전용: LLM(Gemini 또는 Claude) 호출 + NDJSON 스트리밍.
 * 이 파일은 src/app/api/** 라우트에서만 import 합니다. 브라우저 번들에 들어가면 안 됩니다.
 * API 키는 서버 환경변수(GEMINI_API_KEY / ANTHROPIC_API_KEY)로만 읽고, 클라이언트로 절대 보내지 않습니다.
 */
import Anthropic from '@anthropic-ai/sdk';
import { ApiError, GoogleGenAI, ThinkingLevel } from '@google/genai';
import { LineBuffer, type AiProvider, type AiStatus, type AiStreamEvent } from './protocol';

export const DEFAULT_MODELS: Record<AiProvider, string> = { gemini: 'gemini-3.8-flash', claude: 'claude-opus-5-5' };

type Effort = 'low' | 'medium' | 'high';
const EFFORTS: Effort[] = ['low', 'medium', 'high'];

const env = (k: string) => process.env[k]?.trim() || undefined;

/**
 * 제공자 선택
 * - AI_PROVIDER=gemini | claude 로 직접 지정
 * - 지정하지 않으면 GEMINI_API_KEY가 있으면 Gemini, 없고 ANTHROPIC_API_KEY가 있으면 Claude
 */
export function aiConfig() {
  const forced = env('AI_PROVIDER')?.toLowerCase();
  const geminiKey = env('GEMINI_API_KEY') ?? env('GOOGLE_API_KEY');
  const claudeKey = env('ANTHROPIC_API_KEY');
  const provider: AiProvider = forced === 'claude' || forced === 'gemini' ? forced : geminiKey ? 'gemini' : 'claude';
  const key = provider === 'gemini' ? geminiKey : claudeKey;
  const model = env('AI_MODEL') ?? DEFAULT_MODELS[provider];
  const e = env('AI_EFFORT')?.toLowerCase() as Effort | undefined;
  const effort: Effort = e && EFFORTS.includes(e) ? e : 'low';
  return { provider, model, effort, key, disabled: env('AI_DISABLED') === '1' };
}

export function aiStatus(): AiStatus {
  const c = aiConfig();
  if (c.disabled) return { available: false, reason: 'AI_DISABLED=1' };
  if (!c.key) return { available: false, reason: c.provider === 'gemini' ? 'GEMINI_API_KEY 없음' : 'API 키 없음 (GEMINI_API_KEY 또는 ANTHROPIC_API_KEY)' };
  return { available: true, provider: c.provider, model: c.model };
}

export interface GenerateOptions {
  system: string;
  user: string;
  maxTokens: number;
  /** 모델이 쓴 한 줄을 검증해서 이벤트로 바꿈. null이면 버림 */
  parseLine: (line: string) => AiStreamEvent | null;
  /** 이 개수보다 적게 나오면 실패로 간주 (클라이언트가 템플릿으로 대체) */
  minEvents: number;
}

interface TextStreamResult {
  model: string;
  /** 안전 필터 등으로 생성이 막힘 */
  refused: boolean;
}

type TextStreamer = (o: GenerateOptions, onText: (t: string) => void, signal: AbortSignal) => Promise<TextStreamResult>;

// ── Claude ──────────────────────────────────────────────────

let anthropic: Anthropic | null = null;

const streamClaude: TextStreamer = async (o, onText, signal) => {
  const { model, effort, key } = aiConfig();
  anthropic ??= new Anthropic({ apiKey: key, maxRetries: 2, timeout: 90_000 });
  // 서버 측 거절 대체(fallback)는 Haiku 계열에선 지원되지 않음
  const fallback = !model.includes('haiku');
  const stream = anthropic.beta.messages.stream(
    {
      model,
      max_tokens: o.maxTokens,
      system: o.system,
      messages: [{ role: 'user', content: o.user }],
      output_config: { effort },
      ...(fallback ? { betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default' as const } : {}),
    },
    { signal },
  );
  for await (const event of stream) {
    if (event.type === 'content_block_delta' && event.delta.type === 'text_delta') onText(event.delta.text);
  }
  const final = await stream.finalMessage();
  return { model: final.model, refused: final.stop_reason === 'refusal' };
};

// ── Gemini ──────────────────────────────────────────────────

let gemini: GoogleGenAI | null = null;
const GEMINI_THINKING: Record<Effort, ThinkingLevel> = { low: ThinkingLevel.LOW, medium: ThinkingLevel.MEDIUM, high: ThinkingLevel.HIGH };
const GEMINI_BLOCKED = new Set(['SAFETY', 'PROHIBITED_CONTENT', 'BLOCKLIST', 'SPII', 'RECITATION']);

const streamGemini: TextStreamer = async (o, onText, signal) => {
  const { model, effort, key } = aiConfig();
  gemini ??= new GoogleGenAI({
    apiKey: key,
    // 무료 등급은 분당 요청 수 제한이 낮아 429가 나기 쉬움 → 짧게 몇 번만 재시도
    httpOptions: { timeout: 90_000, retryOptions: { attempts: 3, maxDelay: 20 }, ...(env('GEMINI_BASE_URL') ? { baseUrl: env('GEMINI_BASE_URL') } : {}) },
  });
  const stream = await gemini.models.generateContentStream({
    model,
    contents: o.user,
    config: {
      systemInstruction: o.system,
      maxOutputTokens: o.maxTokens,
      abortSignal: signal,
      // Gemini 3 계열만 thinkingLevel 지원 (2.5 이하는 기본값 사용)
      ...(/^gemini-[3-9]/.test(model) ? { thinkingConfig: { thinkingLevel: GEMINI_THINKING[effort] } } : {}),
    },
  });
  let refused = false;
  let served = model;
  for await (const chunk of stream) {
    if (chunk.modelVersion) served = chunk.modelVersion;
    if (chunk.promptFeedback?.blockReason) refused = true;
    const reason = chunk.candidates?.[0]?.finishReason;
    if (reason && GEMINI_BLOCKED.has(reason)) refused = true;
    const parts = chunk.candidates?.[0]?.content?.parts ?? [];
    for (const p of parts) if (p.text && !p.thought) onText(p.text);
  }
  return { model: served, refused };
};

const STREAMERS: Record<AiProvider, TextStreamer> = { claude: streamClaude, gemini: streamGemini };

const encoder = new TextEncoder();

/** 모델 출력 → 검증된 NDJSON 이벤트 스트림 Response */
export function streamGeneration(req: Request, opts: GenerateOptions): Response {
  const status = aiStatus();
  if (!status.available) return Response.json({ error: status.reason }, { status: 503 });
  const { provider } = aiConfig();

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
        const r = await STREAMERS[provider](opts, (t) => lines.feed(t), req.signal);
        lines.flush();
        if (r.refused && count < opts.minEvents) send({ t: 'error', message: '모델이 생성을 거절했습니다' });
        else if (count < opts.minEvents) send({ t: 'error', message: `형식에 맞는 줄이 부족합니다 (${count}개)` });
        else send({ t: 'done', model: r.model });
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
  const status = (e as { status?: number })?.status;
  if (e instanceof ApiError || (!(e instanceof Anthropic.APIError) && typeof status === 'number')) {
    if (status === 429) return '무료 사용량(분당/일일 요청 수) 초과. 잠시 후 다시 시도';
    if (status === 400 || status === 401 || status === 403) return `Gemini 요청 거부 (${status}): API 키나 모델 이름을 확인하세요`;
    return `Gemini API 오류 ${status ?? ''}`.trim();
  }
  if (e instanceof Anthropic.APIConnectionError) return 'AI 서버에 연결할 수 없습니다 (네트워크 확인)';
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
