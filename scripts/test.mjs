// On Windows a lowercase drive letter ("b:\...") makes Vitest load itself twice and fail with "failed to find the runner".
// Starting it from the real path avoids that. Elsewhere this changes nothing.
import { spawnSync } from 'node:child_process';
import { realpathSync } from 'node:fs';
import { join } from 'node:path';

const root = realpathSync.native(process.cwd());
const vitest = join(root, 'node_modules/vitest/vitest.mjs');
process.exit(spawnSync(process.execPath, [vitest, 'run', ...process.argv.slice(2)], { cwd: root, stdio: 'inherit' }).status ?? 1);
