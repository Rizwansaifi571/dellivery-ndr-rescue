import type { Queryable } from './db/db';
import type { Shipment } from './tms/types';

/** Adds one of our own events to the shipment's timeline. Keep names, phones and addresses out of `detail`. */
export async function addEvent(
  db: Queryable,
  event: { tenantId: number; awb: string; conversationId?: string | null; type: string; detail?: Record<string, unknown> },
): Promise<void> {
  await db.query(
    `insert into events (tenant_id, awb, conversation_id, source, type, detail) values ($1, $2, $3, 'app', $4, $5::jsonb)`,
    [event.tenantId, event.awb, event.conversationId ?? null, event.type, JSON.stringify(event.detail ?? {})],
  );
}

/** Remembers how the TMS shows the shipment now, and copies its timeline into ours. Only reads include a timeline. */
export async function saveShipment(db: Queryable, tenantId: number, shipment: Shipment): Promise<void> {
  const { awb, status, payment_mode, next_attempt, address, opted_out } = shipment;
  await db.query(
    `insert into shipments (tenant_id, awb, status, payment_mode, next_attempt, address, opted_out)
     values ($1, $2, $3, $4, $5::jsonb, $6::jsonb, $7)
     on conflict (tenant_id, awb) do update set status = excluded.status, payment_mode = excluded.payment_mode,
       next_attempt = excluded.next_attempt, address = excluded.address, opted_out = excluded.opted_out, read_at = excluded.read_at`,
    [tenantId, awb, status, payment_mode, JSON.stringify(next_attempt ?? null), JSON.stringify(address ?? null), opted_out],
  );
  await saveTmsTimeline(db, tenantId, shipment);
}

/** Entries we already have are skipped by a unique index. */
async function saveTmsTimeline(db: Queryable, tenantId: number, shipment: Shipment): Promise<void> {
  if (!shipment.timeline?.length) return;
  await db.query(
    `insert into events (tenant_id, awb, source, type, detail, occurred_at)
     select $1, $2, 'tms', t.event, jsonb_build_object('detail', t.detail), t.at
     from jsonb_to_recordset($3::jsonb) as t(event text, detail text, at timestamptz)
     on conflict do nothing`,
    [tenantId, shipment.awb, JSON.stringify(shipment.timeline)],
  );
}
