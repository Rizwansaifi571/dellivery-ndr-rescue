import { overview } from '@/src/console/api';
import { getContext } from '@/src/runtime';

export const GET = async (request: Request) => overview(await getContext(), request);
