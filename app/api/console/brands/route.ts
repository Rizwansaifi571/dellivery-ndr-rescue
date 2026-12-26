import { readBrands, writeBrand } from '@/src/console/api';
import { getContext } from '@/src/runtime';

export const GET = async (request: Request) => readBrands(await getContext(), request);
export const POST = async (request: Request) => writeBrand(await getContext(), request);
