import { logout } from '@/src/console/api';

export const POST = (request: Request) => logout(request);
