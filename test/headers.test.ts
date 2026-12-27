import { expect, it } from 'vitest';
import config from '../next.config';

it('every page and answer has the basic security headers', async () => {
  const [rule] = await config.headers!();
  const headers = Object.fromEntries(rule!.headers.map((h) => [h.key, h.value]));
  expect(rule!.source).toBe('/:path*');
  expect(headers).toMatchObject({ 'X-Frame-Options': 'DENY', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'same-origin' });
  expect(headers['Content-Security-Policy']).toContain("frame-ancestors 'none'");
  expect(headers['Content-Security-Policy']).not.toContain('unsafe-eval');
  expect(headers['Permissions-Policy']).toContain('microphone=(self)');
  expect(config.poweredByHeader).toBe(false);
});
