import { readCall, stepCall } from '@/src/call';
import { safely } from '@/src/http';
import { getContext } from '@/src/runtime';

export const maxDuration = 60;
type Params = { params: Promise<{ id: string }> };

export async function GET(request: Request, { params }: Params) {
  const ctx = await getContext();
  return safely(ctx, 'call read', async () => readCall(ctx, request, (await params).id));
}
export async function POST(request: Request, { params }: Params) {
  const ctx = await getContext();
  return safely(ctx, 'call step', async () => stepCall(ctx, request, (await params).id));
}
