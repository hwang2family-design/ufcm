import { aiStatus } from '@/ai/server';

export const dynamic = 'force-dynamic';

/** 브라우저가 AI 사용 가능 여부를 확인 (키 자체는 절대 내려보내지 않음) */
export function GET() {
  return Response.json(aiStatus(), { headers: { 'Cache-Control': 'no-store' } });
}
