import type { DbClient } from "../db/client.js";

export interface OutboxEventInput {
  eventKey: string;
  eventType: string;
  sourceTable: string;
  sourceId: string;
  sourceRevision?: number;
  payload?: Record<string, unknown>;
}

/**
 * Writes a transactional outbox event inside the business transaction so M13 notifications
 * are durable even if the worker or browser is offline at the moment of commit.
 */
export async function enqueueOutboxEvent(client: DbClient, event: OutboxEventInput): Promise<void> {
  await client.query(
    `INSERT INTO event_outbox (event_key, event_type, source_table, source_id, source_revision, payload_json)
     VALUES ($1, $2, $3, $4, $5, $6::jsonb)
     ON CONFLICT (event_key) DO NOTHING`,
    [
      event.eventKey,
      event.eventType,
      event.sourceTable,
      event.sourceId,
      event.sourceRevision ?? 1,
      JSON.stringify(event.payload ?? {}),
    ],
  );
}
