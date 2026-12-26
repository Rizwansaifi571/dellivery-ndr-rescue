import { existsSync, mkdirSync } from 'node:fs';
import { migrate } from '../src/db/migrate';
import { createContext } from '../src/runtime';

for (const file of ['.env.local', '.env']) if (existsSync(file)) process.loadEnvFile(file);
mkdirSync('.data', { recursive: true });
const { db, config } = await createContext();
const applied = await migrate(db);
console.log(`${config.databaseUrl ? 'Postgres' : 'Local PGlite (.data/pglite)'}: ${applied.length ? 'applied ' + applied.join(', ') : 'already up to date'}`);
await db.close();
