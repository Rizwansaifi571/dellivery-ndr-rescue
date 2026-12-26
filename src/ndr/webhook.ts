import { z } from 'zod';

const awb = z.string().regex(/^[A-Za-z0-9-]{4,40}$/);
// We never saw a real delivery, so accept the likely shapes. Only the AWB is used, and only as a hint.
const hint = z.union([
  z.looseObject({ awb }).transform((b) => b.awb),
  z.looseObject({ data: z.looseObject({ awb }) }).transform((b) => b.data.awb),
  z.looseObject({ ndr: z.looseObject({ awb }) }).transform((b) => b.ndr.awb),
]);

/** Pulls the AWB out of a webhook body, or null. Everything else is re-read from the TMS. */
export const awbFromWebhook = (body: unknown): string | null => hint.safeParse(body).data ?? null;
