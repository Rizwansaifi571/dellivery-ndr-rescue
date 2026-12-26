import { login } from '@/src/console/api';
import { getContext } from '@/src/runtime';

export const POST = async (request: Request) => login(await getContext(), request);
