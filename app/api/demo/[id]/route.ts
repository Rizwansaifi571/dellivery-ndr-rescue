import { readDemo, stepDemo } from '@/src/demo';
import { safely } from '@/src/http';
import { getContext } from '@/src/runtime';

export const maxDuration = 60;
type Params = { params: Promise<{ id: string }> };

export async function GET(request: Request, { params }: Params) {
  const ctx = await getContext();
  return safely(ctx, 'demo read', async () => readDemo(ctx, request, (await params).id));
}
export async function POST(request: Request, { params }: Params) {
  const ctx = await getContext();
  return safely(ctx, 'demo step', async () => stepDemo(ctx, request, (await params).id));
}
