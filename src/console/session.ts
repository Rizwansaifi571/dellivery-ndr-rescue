import { createHmac } from 'node:crypto';
import type { Source } from '../agent/service';
import type { Config } from '../config';
import { secretMatches } from '../security/crypto';

/**
 * Who is using the console. The cookie holds a name and an expiry time, signed with a key that only the server knows.
 * A pilot with real customers would use the company login (SSO) instead of one shared password.
 */
export interface Session {
  name: string;
  demo: boolean;
}

export const COOKIE = 'console_session';
export const SESSION_SECONDS = 12 * 60 * 60;

export function createSession(config: Config, session: Session, now: Date): string {
  const body = Buffer.from(JSON.stringify({ ...session, until: now.getTime() + SESSION_SECONDS * 1000 })).toString('base64url');
  return `${body}.${sign(config, body)}`;
}

export function readSession(config: Config, cookie: string | undefined, now: Date): Session | null {
  const [body, signature] = (cookie ?? '').split('.');
  if (!body || !secretMatches(signature, sign(config, body))) return null;
  const { name, demo, until } = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
  if (until <= now.getTime()) return null;
  if (demo && !config.console.demoAccess) return null; // switching demo access off ends open demo sessions
  return { name, demo };
}

// The password is part of the key, so a new password ends every session.
const sign = (config: Config, body: string) =>
  createHmac('sha256', config.encryptionKey).update(`console:${config.console.password ?? ''}:${body}`).digest('base64url');

/** Demo visitors are strangers. They may look at everything, but change only conversations that were made for a demo. */
export const mayChange = (session: Session, source: Source) => !session.demo || source === 'demo' || source === 'simulated';
