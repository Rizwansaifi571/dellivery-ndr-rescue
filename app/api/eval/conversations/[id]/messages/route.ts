import { messageEval } from '@/src/eval-api';
import { getContext } from '@/src/runtime';

export const maxDuration = 120;
export const POST = async (request: Request, { params }: { params: Promise<{ id: string }> }) =>
  messageEval(await getContext(), request, (await params).id);
