import { startDemo } from '@/src/demo';
import { safely } from '@/src/http';
import { getContext } from '@/src/runtime';

export const maxDuration = 120;
export async function POST(request: Request) {
  const ctx = await getContext();
  return safely(ctx, 'demo start', () => startDemo(ctx, request));
}
