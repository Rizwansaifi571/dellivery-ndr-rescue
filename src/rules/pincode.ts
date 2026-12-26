import type { TmsClient } from '../tms/client';
import type { CallOptions } from '../tms/types';

export type PincodeCheck = { ok: true } | { ok: false; problem: 'NOT_SIX_DIGITS' | 'NOT_SERVICEABLE' };

/** "valid" from the TMS only means six digits. Only "serviceable" means that we deliver there. */
export async function checkPincode(client: Pick<TmsClient, 'getPincode'>, pincode: string, options?: CallOptions): Promise<PincodeCheck> {
  // Checked here first, so an obvious typo costs no request.
  if (!/^\d{6}$/.test(pincode)) return { ok: false, problem: 'NOT_SIX_DIGITS' };
  const result = await client.getPincode(pincode, options);
  return result.serviceable === true ? { ok: true } : { ok: false, problem: 'NOT_SERVICEABLE' };
}
