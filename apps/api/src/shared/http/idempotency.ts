import crypto from "node:crypto";
import type { DbClient } from "../db/client.js";
import { BadRequestError, IdempotencyConflictError } from "../errors/index.js";

function stableStringify(value: unknown): string {
  if (value === null || typeof value !== "object") {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map(stableStringify).join(",")}]`;
  }
  const obj = value as Record<string, unknown>;
  const keys = Object.keys(obj).sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${stableStringify(obj[k])}`).join(",")}}`;
}

export function fingerprintPayload(payload: unknown): string {
  return crypto.createHash("sha256").update(stableStringify(payload)).digest("hex");
}

export interface IdempotencyOutcome<T> {
  replayed: boolean;
  result: T;
  actionRequestId: string | null;
}

/**
 * Guarantees retry-safe atomic business actions using `action_requests`.
 * - If key is absent: runs `fn`, persists fingerprint + result JSON + result_id.
 * - If key exists with identical fingerprint: returns cached response without re-running `fn`.
 * - If key exists with different fingerprint: throws IdempotencyConflictError (409).
 */
export async function withIdempotency<T extends { id?: string }>(
  client: DbClient,
  opts: {
    scope: string;
    key: string | undefined;
    payload: unknown;
    actorId: string | null;
  },
  fn: (actionRequestId: string | null) => Promise<T>,
): Promise<IdempotencyOutcome<T>> {
  if (!opts.key || opts.key.trim() === "") {
    throw new BadRequestError("An Idempotency-Key is required for this financial or stock action");
  }

  const key = opts.key.trim();
  if (key.length > 200) throw new BadRequestError("Idempotency-Key is too long");
  const scope = `${opts.scope}:actor:${opts.actorId ?? "system"}`;
  const fingerprint = fingerprintPayload(opts.payload);

  // Serialize concurrent retries with the same (scope, key)
  await client.query("SELECT pg_advisory_xact_lock(hashtext($1), hashtext($2))", [
    scope,
    key,
  ]);

  const { rows: existing } = await client.query<{
    id: string;
    request_fingerprint: string;
    response_json: T;
  }>(
    `SELECT id, request_fingerprint, response_json
     FROM action_requests
     WHERE action_scope = $1 AND idempotency_key = $2`,
    [scope, key],
  );

  if (existing[0]) {
    if (existing[0].request_fingerprint !== fingerprint) {
      throw new IdempotencyConflictError();
    }
    return {
      replayed: true,
      result: existing[0].response_json,
      actionRequestId: existing[0].id,
    };
  }

  const { rows: inserted } = await client.query<{ id: string }>(
    `INSERT INTO action_requests (action_scope, idempotency_key, request_fingerprint, created_by)
     VALUES ($1, $2, $3, $4)
     RETURNING id`,
    [scope, key, fingerprint, opts.actorId],
  );

  const actionRequestId = inserted[0]!.id;
  const result = await fn(actionRequestId);

  await client.query(
    `UPDATE action_requests
     SET result_id = $2, response_json = $3::jsonb
     WHERE id = $1`,
    [actionRequestId, result?.id ?? null, JSON.stringify(result)],
  );

  return { replayed: false, result, actionRequestId };
}
