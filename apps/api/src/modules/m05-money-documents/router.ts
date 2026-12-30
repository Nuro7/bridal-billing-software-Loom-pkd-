import {printerStatus,printReceipt,type ReceiptDocument} from "../../shared/money/thermalPrinter.js";
import { lockedChargeBalance } from "../../shared/money/balances.js";
import { createImmutableDocument } from "../../shared/money/documents.js";
import path from "node:path";
import { Router } from "express";
import multer from "multer";
import { z } from "zod";
import { pool, withTransaction } from "../../shared/db/client.js";
import { requireAuth, requireRole } from "../../shared/auth/index.js";
import { asyncHandler, getIdempotencyKey } from "../../shared/http/asyncHandler.js";
import { withIdempotency } from "../../shared/http/idempotency.js";
import { getPrivateFilePath, savePrivateFile } from "../../shared/storage/index.js";
import { writeAudit } from "../../shared/audit/index.js";
import { enqueueOutboxEvent } from "../../shared/outbox/index.js";
import { BadRequestError, ForbiddenError, NotFoundError } from "../../shared/errors/index.js";
import { env } from "../../shared/env.js";

export const documentsRouter = Router();
export const paymentsRouter = Router();
export const filesRouter = Router();

documentsRouter.use(requireAuth);
paymentsRouter.use(requireAuth);
filesRouter.use(requireAuth);

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: env.MAX_UPLOAD_MB * 1024 * 1024 },
});

const ALLOWED_MIMES = new Set(["image/jpeg", "image/png", "image/webp", "application/pdf"]);

filesRouter.post(
  "/",
  requireRole("owner", "counter", "tailor"),
  upload.single("file"),
  asyncHandler(async (req, res) => {
    const file = req.file;
    if (!file) throw new BadRequestError("No file uploaded");
    if (!ALLOWED_MIMES.has(file.mimetype)) {
      throw new BadRequestError("Only JPEG, PNG, WebP images and PDF proofs are allowed");
    }
    const signatures: Record<string, boolean> = {
      "image/png": file.buffer.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10])),
      "image/jpeg": file.buffer[0]===255 && file.buffer[1]===216 && file.buffer[2]===255,
      "image/webp": file.buffer.toString("ascii",0,4)==="RIFF" && file.buffer.toString("ascii",8,12)==="WEBP",
      "application/pdf": file.buffer.toString("ascii",0,5)==="%PDF-",
    };
    if (!signatures[file.mimetype]) throw new BadRequestError("File content does not match its claimed format");
    const policy = (req.body.accessPolicy as string) || "staff";
    if (!["staff", "owner_only", "assigned_tailor"].includes(policy)) {
      throw new BadRequestError("Invalid access policy");
    }
    const saved = await savePrivateFile(file.buffer, path.extname(file.originalname));
    const { rows } = await pool.query(
      `INSERT INTO files (storage_key, original_name, mime_type, size_bytes, access_policy, source_module, created_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7)
       RETURNING id, original_name, mime_type, size_bytes, access_policy, created_at`,
      [
        saved.storageKey,
        file.originalname.slice(0, 200),
        file.mimetype,
        saved.sizeBytes,
        policy,
        (req.body.sourceModule as string) || "general",
        req.staff!.id,
      ],
    );
    res.status(201).json({ file: rows[0] });
  }),
);

filesRouter.get(
  "/:id",
  asyncHandler(async (req, res) => {
    const { rows } = await pool.query(
      `SELECT storage_key, original_name, mime_type, access_policy FROM files WHERE id = $1`,
      [req.params.id],
    );
    const f = rows[0];
    if (!f) throw new NotFoundError("File not found");
    if (f.access_policy === "owner_only" && req.staff!.role !== "owner") {
      throw new ForbiddenError("Owner permission required to access this file");
    }
    if (req.staff!.role === "tailor" || f.access_policy === "assigned_tailor" && req.staff!.role !== "owner") {
      const { rows: allowed } = await pool.query("SELECT id FROM custom_orders WHERE reference_file_id=$1 AND assigned_tailor_id=$2", [req.params.id,req.staff!.id]);
      if (!allowed[0]) throw new ForbiddenError("This file is not part of an order assigned to you");
    }
    res.setHeader("Content-Type", f.mime_type);
    res.setHeader("Content-Disposition", `inline; filename="${f.original_name.replace(/"/g, "")}"`);
    res.sendFile(getPrivateFilePath(f.storage_key));
  }),
);

documentsRouter.get("/printer", requireRole("owner","counter"), (_req,res)=>{
  res.json(printerStatus());
});

documentsRouter.post("/:id/print", requireRole("owner","counter"), asyncHandler(async (req,res)=>{
  const id=z.string().uuid().parse(req.params.id);
  const {rows}=await pool.query<ReceiptDocument>(
    "SELECT document_number, document_type, issued_at, is_sample, business_snapshot, line_snapshot, totals_snapshot FROM documents WHERE id=$1",
    [id]
  );
  const document=rows[0];
  if(!document)throw new NotFoundError("Document not found");
  res.json(await printReceipt(document));
}));

documentsRouter.post("/printer/test",requireRole("owner"),asyncHandler(async (_req,res)=>{
  res.json(await printReceipt({
    document_number:"PRINTER TEST",document_type:"connection test",issued_at:new Date(),is_sample:true,
    business_snapshot:{business_name:"Boutique OS"},line_snapshot:[{description:"Check the text width and paper feed."}],
    totals_snapshot:{exampleTotalPaise:123456}
  }));
}));

documentsRouter.get(
  "/:id",
  requireRole("owner", "counter"),
  asyncHandler(async (req, res) => {
    const { rows } = await pool.query(
      `SELECT d.*, cu.full_name AS customer_name, cu.phone_raw AS customer_phone
       FROM documents d
       LEFT JOIN customers cu ON cu.id = d.customer_id
       WHERE d.id = $1`,
      [req.params.id],
    );
    if (!rows[0]) throw new NotFoundError("Document not found");
    res.json({ document: rows[0] });
  }),
);

const recordPaymentSchema = z.object({
  customerId: z.string().uuid(),
  chargeId: z.string().uuid(),
  method: z.enum(["cash", "upi", "bank_other"]),
  referenceText: z.string().max(120).default(""),
  amountPaise: z.number().int().positive(),
  direction: z.enum(["receipt", "refund"]).default("receipt"),
});

paymentsRouter.post(
  "/",
  requireRole("owner", "counter"),
  asyncHandler(async (req, res) => {
    const body = recordPaymentSchema.parse(req.body);
    if (body.direction === "refund" && req.staff!.role !== "owner") {
      throw new ForbiddenError("Only the owner can issue refunds");
    }
    const idempKey = getIdempotencyKey(req);

    const outcome = await withTransaction(async (client) =>
      withIdempotency(
        client,
        { scope: "payments.record", key: idempKey, payload: body, actorId: req.staff!.id },
        async (actionRequestId) => {
          const { rows: chargeRows } = await client.query<{
            id: string;
            customer_id: string;
            amount_paise: string;
            rental_id: string | null;
            custom_order_id: string | null;
            sale_id: string | null;
          }>(
            `SELECT id, customer_id, amount_paise, rental_id, custom_order_id, sale_id
             FROM charges WHERE id = $1 FOR UPDATE`,
            [body.chargeId],
          );
          const charge = chargeRows[0];
          if (!charge) throw new NotFoundError("Charge not found");
          if (charge.customer_id !== body.customerId) {
            throw new BadRequestError("Charge does not belong to the specified customer");
          }

          const { rows: allocRows } = await client.query<{ net_paid: string }>(
            `SELECT COALESCE(SUM(CASE WHEN cp.direction = 'receipt' THEN pa.amount_paise ELSE -pa.amount_paise END), 0)::bigint AS net_paid
             FROM payment_allocations pa
             JOIN customer_payments cp ON cp.id = pa.customer_payment_id
             WHERE pa.charge_id = $1`,
            [body.chargeId],
          );
          const netPaid = Number(allocRows[0]!.net_paid);
          const balance = await lockedChargeBalance(client, charge.id);
          const remaining = Number(balance.balance_paise);

          if (body.direction === "receipt" && body.amountPaise > remaining) {
            throw new BadRequestError(`Payment exceeds remaining charge balance (${remaining} paise)`);
          }
          if (body.direction === "refund" && body.amountPaise > netPaid) {
            throw new BadRequestError(`Refund exceeds net collected on this charge (${netPaid} paise)`);
          }

          const { rows: payRows } = await client.query<{ id: string }>(
            `INSERT INTO customer_payments (
               customer_id, direction, method, reference_text, amount_paise, action_request_id, created_by
             ) VALUES ($1,$2,$3,$4,$5,$6,$7)
             RETURNING id`,
            [
              body.customerId,
              body.direction,
              body.method,
              body.referenceText,
              body.amountPaise,
              actionRequestId,
              req.staff!.id,
            ],
          );

          await client.query(
            `INSERT INTO payment_allocations (customer_payment_id, charge_id, amount_paise, created_by)
             VALUES ($1,$2,$3,$4)`,
            [payRows[0]!.id, body.chargeId, body.amountPaise, req.staff!.id],
          );

          await enqueueOutboxEvent(client, {
            eventKey: `payment:${payRows[0]!.id}`,
            eventType: "payment_recorded",
            sourceTable: "charges",
            sourceId: body.chargeId,
            payload: { direction: body.direction, amountPaise: body.amountPaise },
          });

          await writeAudit(client, {
            actorId: req.staff!.id,
            module: "m05",
            action: body.direction === "receipt" ? "record_payment" : "record_refund",
            sourceTable: "customer_payments",
            sourceId: payRows[0]!.id,
            changes: body,
          });

          const receipt=await createImmutableDocument(client,{
            documentType:body.direction==="receipt"?"payment_receipt":"refund_voucher",customerId:body.customerId,sourceId:payRows[0]!.id,
            lines:[{description:body.referenceText||`${body.direction} against saved charge`}],
            totals:{amountPaise:body.amountPaise,remainingDuePaise:body.direction==="receipt"?remaining-body.amountPaise:remaining+body.amountPaise},createdBy:req.staff!.id,
          });
          return {
            id: payRows[0]!.id,
            documentId:receipt.id,
            remainingDuePaise:
              body.direction === "receipt"
                ? remaining - body.amountPaise
                : remaining + body.amountPaise,
          };
        },
      ),
    );

    res.status(outcome.replayed ? 200 : 201).json(outcome);
  }),
);
