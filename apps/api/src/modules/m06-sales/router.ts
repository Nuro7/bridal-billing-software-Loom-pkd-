import { calculateTax,priceWithConfiguredTax } from "../../shared/money/tax.js";
import crypto from "node:crypto";
import { Router } from "express";
import { z } from "zod";
import { pool, withTransaction } from "../../shared/db/client.js";
import { requireAuth, requireRole } from "../../shared/auth/index.js";
import { asyncHandler, getIdempotencyKey } from "../../shared/http/asyncHandler.js";
import { withIdempotency } from "../../shared/http/idempotency.js";
import { applyStockMovement } from "../m04-inventory/router.js";
import { createImmutableDocument } from "../../shared/money/documents.js";
import { writeAudit } from "../../shared/audit/index.js";
import { enqueueOutboxEvent } from "../../shared/outbox/index.js";
import { BadRequestError, ForbiddenError, NotFoundError } from "../../shared/errors/index.js";

export const salesRouter = Router();
salesRouter.use(requireAuth);

salesRouter.get(
  "/",
  requireRole("owner", "counter"),
  asyncHandler(async (_req, res) => {
    const { rows } = await pool.query(
      `SELECT s.*, cu.full_name AS customer_name, d.document_number,
              COALESCE((SELECT SUM(c.amount_paise) FROM charges c WHERE c.sale_id = s.id), 0)::bigint AS charged_paise,
              COALESCE((SELECT SUM(CASE WHEN cp.direction = 'receipt' THEN pa.amount_paise ELSE -pa.amount_paise END)
                        FROM payment_allocations pa
                        JOIN charges c ON c.id = pa.charge_id
                        JOIN customer_payments cp ON cp.id = pa.customer_payment_id
                        WHERE c.sale_id = s.id), 0)::bigint AS paid_paise
       FROM sales s
       JOIN customers cu ON cu.id = s.customer_id
       LEFT JOIN documents d ON d.id = s.document_id
       ORDER BY s.created_at DESC
       LIMIT 100`,
    );
    res.json({ sales: rows });
  }),
);

const confirmSaleSchema = z.object({
  customerId: z.string().uuid(),
  lines: z
    .array(
      z.object({
        variantId: z.string().uuid(),
        quantity: z.number().int().positive(),
        unitPricePaise: z.number().int().min(0),
        discountPaise: z.number().int().min(0).default(0),
      }),
    )
    .min(1),
  paidNowPaise: z.number().int().min(0).default(0),
  paymentMethod: z.enum(["cash", "upi", "bank_other"]).default("cash"),
  paymentReference: z.string().max(120).default(""),
  paymentDueAt: z.string().datetime().nullable().optional(),
});

salesRouter.post(
  "/confirm",
  requireRole("owner", "counter"),
  asyncHandler(async (req, res) => {
    const body = confirmSaleSchema.parse(req.body);
    const idempKey = getIdempotencyKey(req);

    const outcome = await withTransaction(async (client) =>
      withIdempotency(
        client,
        { scope: "sales.confirm", key: idempKey, payload: body, actorId: req.staff!.id },
        async (actionRequestId) => {
          const { rows: settingsRows } = await client.query<{
            tax_mode: string;
            default_tax_rate_bps: number;
            max_counter_discount_bps: number;
            allow_counter_credit_sales: boolean;
          }>(
            `SELECT tax_mode, default_tax_rate_bps, max_counter_discount_bps, allow_counter_credit_sales
             FROM business_settings WHERE id = 1`,
          );
          const settings = settingsRows[0] ?? {
            tax_mode: "unconfigured",
            default_tax_rate_bps: 0,
            max_counter_discount_bps: 0,
            allow_counter_credit_sales: false,
          };

          await priceWithConfiguredTax(client,0);
          // Sort variantIds deterministically to avoid deadlocks under concurrent billing
          const sortedLines = [...body.lines].sort((a, b) =>
            a.variantId.localeCompare(b.variantId),
          );

          let subtotalPaise = 0;
          let totalDiscountPaise = 0;
          let totalTaxPaise = 0;
          const computedLines: Array<{
            variantId: string;
            description: string;
            quantity: number;
            unitPricePaise: number;
            discountPaise: number;
            taxRateBps: number;
            taxPaise: number;
            lineTotalPaise: number;
          }> = [];

          for (const line of sortedLines) {
            const { rows: varRows } = await client.query<{
              id: string;
              sku: string;
              product_name: string;
              can_sell: boolean;
            }>(
              `SELECT v.id, v.sku, p.name AS product_name, p.can_sell
               FROM variants v JOIN products p ON p.id = v.product_id
               WHERE v.id = $1`,
              [line.variantId],
            );
            const v = varRows[0];
            if (!v) throw new NotFoundError(`Variant ${line.variantId} not found`);
            if (!v.can_sell) throw new BadRequestError(`${v.sku} is not flagged for retail sale`);

            const gross = Math.round(line.unitPricePaise * line.quantity);
            if (line.discountPaise > gross) {
              throw new BadRequestError(`Discount exceeds line subtotal for ${v.sku}`);
            }
            if (req.staff!.role === "counter" && gross > 0) {
              const discBps = Math.round((line.discountPaise * 10000) / gross);
              if (discBps > settings.max_counter_discount_bps) {
                throw new ForbiddenError(`Discount exceeds permitted counter limit for ${v.sku}`);
              }
            }

            const netBeforeTax = gross - line.discountPaise;
            const taxRateBps=["inclusive","exclusive"].includes(settings.tax_mode)?settings.default_tax_rate_bps:0;
            const priced=calculateTax(netBeforeTax,settings.tax_mode,taxRateBps);
            const taxPaise=priced.taxPaise;
            const lineTotal=priced.totalPaise;

            subtotalPaise += gross;
            totalDiscountPaise += line.discountPaise;
            totalTaxPaise += taxPaise;

            computedLines.push({
              variantId: v.id,
              description: `${v.product_name} (${v.sku})`,
              quantity: line.quantity,
              unitPricePaise: line.unitPricePaise,
              discountPaise: line.discountPaise,
              taxRateBps,
              taxPaise,
              lineTotalPaise: lineTotal,
            });
          }

          const totalPaise = computedLines.reduce((s,l)=>s+l.lineTotalPaise,0);
          if (body.paidNowPaise > totalPaise) {
            throw new BadRequestError("Payment exceeds invoice total");
          }
          if (body.paidNowPaise < totalPaise) {
            if (req.staff!.role === "counter" && !settings.allow_counter_credit_sales) {
              throw new ForbiddenError("Credit/partial retail sales require owner permission");
            }
            if (!body.paymentDueAt) {
              throw new BadRequestError("Credit sales require an explicit payment due date");
            }
          }

          const { rows: saleRows } = await client.query<{ id: string }>(
            `INSERT INTO sales (
               customer_id, status, subtotal_paise, discount_paise, tax_paise, total_paise,
               payment_due_at, confirmed_at, created_by
             ) VALUES ($1,'confirmed',$2,$3,$4,$5,$6,now(),$7)
             RETURNING id`,
            [
              body.customerId,
              subtotalPaise,
              totalDiscountPaise,
              totalTaxPaise,
              totalPaise,
              body.paymentDueAt ?? null,
              req.staff!.id,
            ],
          );
          const saleId = saleRows[0]!.id;

          for (const line of computedLines) {
            const { rows: lineRow } = await client.query<{ id: string }>(
              `INSERT INTO sale_lines (
                 sale_id, variant_id, description_snap, quantity, unit_price_paise,
                 discount_paise, tax_rate_bps, tax_paise, line_total_paise
               ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
               RETURNING id`,
              [
                saleId,
                line.variantId,
                line.description,
                line.quantity,
                line.unitPricePaise,
                line.discountPaise,
                line.taxRateBps,
                line.taxPaise,
                line.lineTotalPaise,
              ],
            );

            // Atomic stock deduction (FOR UPDATE inside applyStockMovement)
            await applyStockMovement(client, {
              variantId: line.variantId,
              signedQty: -line.quantity,
              unit: "unit",
              movementType: "sale",
              sourceKey: `sale:${saleId}:line:${lineRow[0]!.id}`,
              sourceId: saleId,
              reason: "Retail sale confirmation",
              actorId: req.staff!.id,
            });
          }

          // Post authoritative charge
          const { rows: chargeRows } = await client.query<{ id: string }>(
            `INSERT INTO charges (customer_id, sale_id, charge_category, amount_paise, description, created_by)
             VALUES ($1,$2,'retail_sale',$3,'Retail sale invoice',$4)
             RETURNING id`,
            [body.customerId, saleId, totalPaise, req.staff!.id],
          );

          if (body.paidNowPaise > 0) {
            const { rows: payRows } = await client.query<{ id: string }>(
              `INSERT INTO customer_payments (
                 customer_id, direction, method, reference_text, amount_paise, action_request_id, created_by
               ) VALUES ($1,'receipt',$2,$3,$4,$5,$6)
               RETURNING id`,
              [
                body.customerId,
                body.paymentMethod,
                body.paymentReference,
                body.paidNowPaise,
                actionRequestId,
                req.staff!.id,
              ],
            );
            await client.query(
              `INSERT INTO payment_allocations (customer_payment_id, charge_id, amount_paise, created_by)
               VALUES ($1,$2,$3,$4)`,
              [payRows[0]!.id, chargeRows[0]!.id, body.paidNowPaise, req.staff!.id],
            );
          }

          const doc = await createImmutableDocument(client, {
            documentType: "retail_invoice",
            customerId: body.customerId,
            sourceId: saleId,
            lines: computedLines,
            totals: {
              subtotalPaise,
              taxIncluded:settings.tax_mode==="inclusive",
              discountPaise: totalDiscountPaise,
              taxPaise: totalTaxPaise,
              totalPaise,
              paidNowPaise: body.paidNowPaise,
              duePaise: totalPaise - body.paidNowPaise,
            },
            createdBy: req.staff!.id,
          });

          await client.query(`UPDATE sales SET document_id = $2 WHERE id = $1`, [saleId, doc.id]);

          if (body.paymentDueAt && body.paidNowPaise < totalPaise) {
            await enqueueOutboxEvent(client, {
              eventKey: `sale_due:${saleId}:v1`,
              eventType: "customer_payment_due",
              sourceTable: "sales",
              sourceId: saleId,
              payload: { dueAt: body.paymentDueAt, documentNumber: doc.documentNumber },
            });
          }

          await writeAudit(client, {
            actorId: req.staff!.id,
            module: "m06",
            action: "confirm_sale",
            sourceTable: "sales",
            sourceId: saleId,
            changes: { totalPaise, paidNowPaise: body.paidNowPaise, documentNumber: doc.documentNumber },
          });

          return {
            id: saleId,
            documentId: doc.id,
            documentNumber: doc.documentNumber,
            totalPaise,
            paidNowPaise: body.paidNowPaise,
            duePaise: totalPaise - body.paidNowPaise,
          };
        },
      ),
    );

    res.status(outcome.replayed ? 200 : 201).json(outcome);
  }),
);

const returnSaleSchema = z.object({
  creditAmountPaise:z.number().int().min(0).optional(),
  saleLineId: z.string().uuid(),
  returnedQty: z.number().int().positive(),
  restockableQty: z.number().int().min(0),
  refundAmountPaise: z.number().int().min(0),
  refundMethod: z.enum(["cash", "upi", "bank_other"]).default("cash"),
  reason: z.string().min(2).max(400),
});

salesRouter.post(
  "/return",
  requireRole("owner"),
  asyncHandler(async (req, res) => {
    const body = returnSaleSchema.parse(req.body);
    if (body.restockableQty > body.returnedQty) {
      throw new BadRequestError("Restockable quantity cannot exceed returned quantity");
    }
    const idempKey = getIdempotencyKey(req);

    const outcome = await withTransaction(async (client) =>
      withIdempotency(
        client,
        { scope: "sales.return", key: idempKey, payload: body, actorId: req.staff!.id },
        async (actionRequestId) => {
          const { rows: lineRows } = await client.query<{
            id: string;
            sale_id: string;
            variant_id: string;
            quantity: string;
            line_total_paise: string;
            description_snap: string;
            customer_id: string;
          }>(
            `SELECT sl.id, sl.sale_id, sl.variant_id, sl.quantity, sl.line_total_paise, sl.description_snap, s.customer_id
             FROM sale_lines sl
             JOIN sales s ON s.id = sl.sale_id
             WHERE sl.id = $1 FOR UPDATE`,
            [body.saleLineId],
          );
          const line = lineRows[0];
          if (!line) throw new NotFoundError("Sale line not found");

          const { rows: priorRows } = await client.query<{ returned: string; refunded: string }>(
            `SELECT COALESCE(SUM(returned_qty), 0)::text AS returned,
                    COALESCE(SUM(amount_paise), 0)::text AS refunded
             FROM adjustments WHERE sale_line_id = $1`,
            [line.id],
          );
          const alreadyReturned = Number(priorRows[0]!.returned);
          const alreadyRefunded = Number(priorRows[0]!.refunded);
          const remainingQty = Number(line.quantity) - alreadyReturned;
          const remainingAmt = Number(line.line_total_paise) - alreadyRefunded;

          if (body.returnedQty > remainingQty) {
            throw new BadRequestError(`Return exceeds remaining returnable quantity (${remainingQty})`);
          }
          const creditAmount=body.creditAmountPaise??body.refundAmountPaise;
          const proportionalLimit = Math.round(Number(line.line_total_paise) * body.returnedQty / Number(line.quantity));
          if (creditAmount > proportionalLimit) throw new BadRequestError("Refund exceeds the value of the returned quantity");
          const original = (await client.query("SELECT id FROM charges WHERE sale_id=$1 AND charge_category='retail_sale' FOR UPDATE",[line.sale_id])).rows[0];
          const refundable = Number((await client.query("SELECT cash_paid_paise FROM charge_balances WHERE id=$1",[original.id])).rows[0].cash_paid_paise);
          if (body.refundAmountPaise > refundable) throw new BadRequestError("Refund cannot exceed the remaining amount actually collected");
          const due=Number((await client.query("SELECT due_paise FROM source_balances WHERE sale_id=$1",[line.sale_id])).rows[0].due_paise);
          if(body.refundAmountPaise>Math.max(0,creditAmount-due))throw new BadRequestError("Credit first reduces the unpaid invoice balance; payout exceeds the refundable excess");
          if (creditAmount > remainingAmt) {
            throw new BadRequestError(`Refund exceeds remaining eligible line amount (${remainingAmt} paise)`);
          }

          if (body.restockableQty > 0) {
            await applyStockMovement(client, {
              variantId: line.variant_id,
              signedQty: body.restockableQty,
              unit: "unit",
              movementType: "sale_return",
              sourceKey: `sale_return:${actionRequestId ?? crypto.randomUUID()}`,
              sourceId: line.sale_id,
              reason: body.reason,
              actorId: req.staff!.id,
            });
          }

          const { rows: creditCharge } = await client.query<{ id: string }>(
            `INSERT INTO charges (customer_id, sale_id, charge_category, amount_paise, description, created_by)
             VALUES ($1,$2,'credit_reversal',$3,$4,$5)
             RETURNING id`,
            [line.customer_id, line.sale_id, -creditAmount, `Return: ${body.reason}`, req.staff!.id],
          );

          let refundPaymentId: string | null = null;
          if (body.refundAmountPaise > 0) {
            const { rows: pay } = await client.query<{ id: string }>(
              `INSERT INTO customer_payments (
                 customer_id, direction, method, reference_text, amount_paise, action_request_id, created_by
               ) VALUES ($1,'refund',$2,$3,$4,$5,$6)
               RETURNING id`,
              [line.customer_id, body.refundMethod, `Return ${line.sale_id}`, body.refundAmountPaise, actionRequestId, req.staff!.id],
            );
            refundPaymentId = pay[0]!.id;
            await client.query("INSERT INTO payment_allocations(customer_payment_id,charge_id,amount_paise,created_by) VALUES($1,$2,$3,$4)",
              [refundPaymentId,original.id,body.refundAmountPaise,req.staff!.id]);
          }

          const doc = await createImmutableDocument(client, {
            documentType: "retail_return_note",
            customerId: line.customer_id,
            sourceId: line.sale_id,
            lines: [{ description: line.description_snap, returnedQty: body.returnedQty, restockableQty: body.restockableQty }],
            totals: { creditAmountPaise:creditAmount, refundAmountPaise: body.refundAmountPaise, unpaidBalanceReducedPaise:Math.min(due,creditAmount) },
            createdBy: req.staff!.id,
          });

          const { rows: adj } = await client.query<{ id: string }>(
            `INSERT INTO adjustments (
               sale_line_id, returned_qty, restocked_qty, amount_paise, disposition, reason,
               linked_charge_id, linked_payment_id, document_id, created_by
             ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
             RETURNING id`,
            [
              line.id,
              body.returnedQty,
              body.restockableQty,
              creditAmount,
              body.restockableQty > 0 ? "restock" : "damaged_no_restock",
              body.reason,
              creditCharge[0]!.id,
              refundPaymentId,
              doc.id,
              req.staff!.id,
            ],
          );

          await writeAudit(client, {
            actorId: req.staff!.id,
            module: "m06",
            action: "return_sale",
            sourceTable: "adjustments",
            sourceId: adj[0]!.id,
            changes: body,
          });

          return { id: adj[0]!.id, documentId: doc.id, documentNumber: doc.documentNumber };
        },
      ),
    );

    res.status(outcome.replayed ? 200 : 201).json(outcome);
  }),
);
