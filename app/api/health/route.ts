import { errorFields } from '@/src/logger';
import { getContext } from '@/src/runtime';

export const dynamic = 'force-dynamic';

export async function GET() {
  try {
    const { db } = await getContext();
    // Reading a real table also proves that the migrations have run.
    await db.query('select count(*)::int from schema_migrations');
    return Response.json({ ok: true });
  } catch (error) {
    console.error(JSON.stringify({ level: 'error', message: 'health check failed', ...errorFields(error) }));
    return Response.json({ ok: false, error: 'database not reachable or not migrated' }, { status: 503 });
  }
}
