import { z } from 'zod';

export const SLOTS = ['morning', 'afternoon', 'evening'] as const;
export type Slot = (typeof SLOTS)[number];

const address = z.looseObject({
  line1: z.string().nullish(),
  landmark: z.string().nullish(),
  city: z.string().nullish(),
  pincode: z.string().nullish(),
});

export const ndrSchema = z.object({
  ndr_id: z.string(),
  awb: z.string(),
  brand: z.string(),
  reason_code: z.string(),
  courier_remark: z.string().nullish(),
  attempt_no: z.number().nullish(),
  attempted_at: z.iso.datetime({ offset: true }),
  payment_mode: z.string().nullish(),
  cod_amount: z.number().nullish(),
  customer: z.looseObject({
    name: z.string().nullish(),
    phone: z.string().nullish(),
    preferred_language: z.string().nullish(),
  }),
  address,
  items: z.array(z.looseObject({ name: z.string().nullish(), qty: z.number().nullish() })),
  status: z.enum(['open', 'closed']),
});
export type Ndr = z.infer<typeof ndrSchema>;

/** Rows are checked one by one later, so that one bad row cannot block the other 49. */
export const ndrListSchema = z.object({ data: z.array(z.unknown()), page: z.number(), next_page: z.number().nullable() });
export interface NdrPage {
  data: Ndr[];
  page: number;
  next_page: number | null;
}

/** What both a write and a read return. Only reads include the timeline. */
export const shipmentSchema = z.looseObject({
  awb: z.string(),
  status: z.string(),
  payment_mode: z.string(),
  payment_link: z.string().nullish(),
  next_attempt: z.object({ date: z.string(), slot: z.string() }).nullish(),
  address: address.nullish(),
  opted_out: z.boolean(),
  timeline: z.array(z.object({ at: z.string(), event: z.string(), detail: z.string().nullish() })).optional(),
});
export type Shipment = z.infer<typeof shipmentSchema>;

export const pincodeSchema = z.object({ pincode: z.string(), valid: z.boolean(), serviceable: z.boolean() });
export type Pincode = z.infer<typeof pincodeSchema>;

/** Live chats and write-backs go before polling. */
export type Priority = 'live' | 'polling';
export interface CallOptions {
  priority?: Priority;
  /** Give up at this time (epoch milliseconds). */
  deadline?: number;
}
