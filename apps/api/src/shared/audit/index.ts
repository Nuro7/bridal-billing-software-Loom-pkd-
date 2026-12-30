import type { DbClient } from "../db/client.js";

export interface AuditEntry {
  actorId: string | null;
  module: string;
  action: string;
  sourceTable: string;
  sourceId?: string | null;
  changes?: Record<string, unknown>;
}

/** Appends an immutable audit event inside the caller's transaction. */
export async function writeAudit(client: DbClient, entry: AuditEntry): Promise<void> {
  await client.query(
    `INSERT INTO audit_events (actor_id, module, action, source_table, source_id, changes_json)
     VALUES ($1, $2, $3, $4, $5, $6::jsonb)`,
    [
      entry.actorId,
      entry.module,
      entry.action,
      entry.sourceTable,
      entry.sourceId ?? null,
      JSON.stringify(entry.changes ?? {}),
    ],
  );
}
