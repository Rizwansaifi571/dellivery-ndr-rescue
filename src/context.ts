import type { Config } from './config';
import type { Db } from './db/db';
import type { Logger } from './logger';

/** Everything our code needs from outside. Tests pass a fake clock and a fake TMS here. */
export interface Context {
  db: Db;
  config: Config;
  log: Logger;
  now: () => Date;
  fetch: typeof fetch;
}
