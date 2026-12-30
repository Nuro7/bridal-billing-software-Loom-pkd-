import type { DbClient } from "../db/client.js";

const DEFAULT_PREFIXES: Record<string, string> = {
  retail_invoice: "INV",
  retail_return_note: "RET",
  rental_reservation_receipt: "RNT",
  rental_pickup_receipt: "RPK",
  rental_settlement_receipt: "RST",
  rental_cancellation_note: "RCN",
  custom_order_receipt: "CST",
  custom_final_invoice: "CFI",
  custom_cancellation_note: "CCN",
  payment_receipt: "PAY",
  refund_voucher: "RFV",
  rental_booking: "RB",
  custom_order: "CO",
};

/**
 * Generates a sequential, human-readable document number inside the active DB transaction.
 * Uses an advisory lock on the prefix so concurrent requests cannot collide.
 */
export async function nextDocumentNumber(
  client: DbClient,
  kind: keyof typeof DEFAULT_PREFIXES | string,
): Promise<string> {
  const { rows: settingsRows } = await client.query<{
    doc_prefixes_json: Record<string, string>;
  }>("SELECT doc_prefixes_json FROM business_settings WHERE id = 1");

  const configured = settingsRows[0]?.doc_prefixes_json?.[kind];
  const prefix = configured || DEFAULT_PREFIXES[kind] || "DOC";
  const year = new Date().getUTCFullYear();
  const lockKey = `${prefix}-${year}`;

  await client.query("SELECT pg_advisory_xact_lock(hashtext('doc_seq'), hashtext($1))", [lockKey]);

  const { rows: seqRows } = await client.query<{ next_value: string }>(
    `WITH existing AS (
       SELECT COALESCE(MAX(substring(number FROM '([0-9]+)$')::bigint),0) AS largest
       FROM (
         SELECT document_number AS number FROM documents
         UNION ALL SELECT booking_number FROM rentals
         UNION ALL SELECT order_number FROM custom_orders
       ) all_numbers WHERE left(number,length($1)+1)=$1||'-' AND number ~ '[0-9]+$'
     )
     INSERT INTO document_sequences(sequence_key,last_value)
     SELECT $1,largest+1 FROM existing
     ON CONFLICT(sequence_key) DO UPDATE
       SET last_value=GREATEST(document_sequences.last_value+1,EXCLUDED.last_value)
     RETURNING last_value::text AS next_value`, [lockKey],
  );
  return `${lockKey}-${seqRows[0]!.next_value.padStart(4,"0")}`;
}

export async function createImmutableDocument(
  client: DbClient,
  input: {
    documentType: string;
    customerId: string | null;
    sourceId: string;
    lines: unknown[];
    totals: Record<string, unknown>;
    createdBy: string;
    documentNumber?: string;
  },
): Promise<{ id: string; documentNumber: string; isSample: boolean }> {
  const { rows: settingsRows } = await client.query<{
    business_name: string;
    address: string;
    phone: string;
    email: string;
    tax_registration_number: string | null;
    currency: string;
    timezone: string;
    tax_mode: string;
    sample_mode: boolean;
  }>("SELECT business_name, address, phone, email, tax_registration_number, currency, timezone, tax_mode, sample_mode FROM business_settings WHERE id = 1");

  const settings = settingsRows[0] ?? {
    business_name: "Boutique OS (Sample)",
    address: "",
    phone: "",
    email: "",
    tax_registration_number: null,
    currency: "INR",
    timezone: "Asia/Kolkata",
    tax_mode: "unconfigured",
    sample_mode: true,
  };

  const docNumber = input.documentNumber ?? (await nextDocumentNumber(client, input.documentType));
  const customer=input.customerId?(await client.query("SELECT full_name,phone_raw,address FROM customers WHERE id=$1",[input.customerId])).rows[0]??null:null;

  const { rows } = await client.query<{ id: string }>(
    `INSERT INTO documents (
       document_number, document_type, is_sample, customer_id, source_id,
       business_snapshot, line_snapshot, totals_snapshot, created_by
     ) VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7::jsonb, $8::jsonb, $9)
     RETURNING id`,
    [
      docNumber,
      input.documentType,
      settings.sample_mode,
      input.customerId,
      input.sourceId,
      JSON.stringify({...settings,customer}),
      JSON.stringify(input.lines),
      JSON.stringify(input.totals),
      input.createdBy,
    ],
  );

  return { id: rows[0]!.id, documentNumber: docNumber, isSample: settings.sample_mode };
}

export function escapeCsvCell(value: unknown): string {
  const raw = value === null || value === undefined ? "" : String(value);
  // Protect against CSV formula injection in spreadsheet tools
  const safe = !(typeof value==="number"&&Number.isFinite(value)) && /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
  if (safe.includes(",") || safe.includes('"') || safe.includes("\n")) {
    return `"${safe.replace(/"/g, '""')}"`;
  }
  return safe;
}
