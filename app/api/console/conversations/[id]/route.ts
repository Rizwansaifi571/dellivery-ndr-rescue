import { act, details } from '@/src/console/api';
import { getContext } from '@/src/runtime';

export const maxDuration = 120;
type Params = { params: Promise<{ id: string }> };

export const GET = async (request: Request, { params }: Params) => details(await getContext(), request, (await params).id);
export const POST = async (request: Request, { params }: Params) => act(await getContext(), request, (await params).id);
