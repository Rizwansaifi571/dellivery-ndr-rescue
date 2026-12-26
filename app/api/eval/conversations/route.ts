import { startEval } from '@/src/eval-api';
import { getContext } from '@/src/runtime';

export const maxDuration = 120;
export const POST = async (request: Request) => startEval(await getContext(), request);
