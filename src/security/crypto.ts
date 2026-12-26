import { createCipheriv, createDecipheriv, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

/** Encrypts a TMS key with AES-256-GCM. Output: iv.tag.ciphertext in base64. */
export function encrypt(plain: string, secret: Buffer): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', secret, iv);
  const data = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
  return [iv, cipher.getAuthTag(), data].map((b) => b.toString('base64')).join('.');
}

/** Throws if the text was changed or the secret is wrong. */
export function decrypt(sealed: string, secret: Buffer): string {
  const [iv, tag, data] = sealed.split('.').map((part) => Buffer.from(part, 'base64'));
  const decipher = createDecipheriv('aes-256-gcm', secret, iv!, { authTagLength: 16 });
  decipher.setAuthTag(tag!);
  return Buffer.concat([decipher.update(data!), decipher.final()]).toString('utf8');
}

/** Same key in, same hash out, so we can look a tenant up without storing the key in the clear. */
export function hashKey(apiKey: string, secret: Buffer): string {
  return createHmac('sha256', secret).update('tenant-lookup:' + apiKey).digest('hex');
}

/** Recognises the same phone number without storing it again. The last ten digits, so "+91" makes no difference. */
export function hashPhone(phone: string | null | undefined, secret: Buffer): string | null {
  const digits = (phone ?? '').replace(/\D/g, '').slice(-10);
  return digits.length === 10 ? createHmac('sha256', secret).update('phone:' + digits).digest('hex') : null;
}

/** Compares secrets without leaking how much of them matched. An unset secret never matches. */
export function secretMatches(given: string | null | undefined, expected: string | undefined): boolean {
  if (!given || !expected) return false;
  const digest = (s: string) => createHmac('sha256', 'compare').update(s).digest();
  return timingSafeEqual(digest(given), digest(expected));
}
