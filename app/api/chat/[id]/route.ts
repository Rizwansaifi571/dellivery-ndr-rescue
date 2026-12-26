import { readChat, sendChat } from '@/src/chat-api';
import { safely } from '@/src/http';
import { getContext } from '@/src/runtime';

export const maxDuration = 120;
type Params = { params: Promise<{ id: string }> };

export async function GET(request: Request, { params }: Params) {
  const ctx = await getContext();
  return safely(ctx, 'chat read', async () => readChat(ctx, request, (await params).id));
}
export async function POST(request: Request, { params }: Params) {
  const ctx = await getContext();
  return safely(ctx, 'chat send', async () => sendChat(ctx, request, (await params).id));
}
