import crypto from "node:crypto";
import { Router } from "express";
import { z } from "zod";
import { pool, withTransaction } from "../../shared/db/client.js";
import { requireAuth, requireRole } from "../../shared/auth/index.js";
import { asyncHandler, getIdempotencyKey } from "../../shared/http/asyncHandler.js";
import { withIdempotency } from "../../shared/http/idempotency.js";
import { writeAudit } from "../../shared/audit/index.js";
import { BadRequestError, NotFoundError } from "../../shared/errors/index.js";

export const expensesRouter = Router();
expensesRouter.use(requireAuth, requireRole("owner"));

expensesRouter.get(
  "/",
  asyncHandler(async (_req, res) => {
    const { rows } = await pool.query(
      `SELECT e.*,EXISTS(SELECT 1 FROM expenses reversed WHERE reversed.reverses_expense_id=e.id) AS is_reversed,
              COALESCE((SELECT SUM(pca.amount_paise) FROM piece_cost_allocations pca WHERE pca.expense_id = e.id), 0)::bigint AS allocated_paise,
              (SELECT json_agg(json_build_object(
                 'id', pca.id, 'piece_id', pca.piece_id, 'piece_code', rp.piece_code,
                 'cost_category', pca.cost_category, 'amount_paise', pca.amount_paise, 'cost_date', pca.cost_date
               ))
               FROM piece_cost_allocations pca
               JOIN rental_pieces rp ON rp.id = pca.piece_id
               WHERE pca.expense_id = e.id) AS piece_allocations
       FROM expenses e
       ORDER BY e.expense_date DESC, e.created_at DESC
       LIMIT 200`,
    );
    res.json({ expenses: rows });
  }),
);

const createExpenseSchema = z.object({
  category: z.string().min(1).max(80),
  expenseDate: z.string().min(10).max(10),
  amountPaise: z.number().int().positive(),
  method: z.enum(["cash", "upi", "bank_other"]),
  referenceText: z.string().max(120).default(""),
  notes: z.string().max(500).default(""),
  proofFileId: z.string().uuid().nullable().optional(),
});

expensesRouter.post(
  "/",
  asyncHandler(async (req, res) => {
    const body = createExpenseSchema.parse(req.body);
    const idempKey = getIdempotencyKey(req);

    const outcome = await withTransaction(async (client) =>
      withIdempotency(
        client,
        { scope: "expenses.create", key: idempKey, payload: body, actorId: req.staff!.id },
        async () => {
          const { rows } = await client.query(
            `INSERT INTO expenses (
               category, expense_date, amount_paise, method, reference_text, notes, proof_file_id, created_by
             ) VALUES ($1,$2::date,$3,$4,$5,$6,$7,$8)
             RETURNING *`,
            [
              body.category.trim(),
              body.expenseDate,
              body.amountPaise,
              body.method,
              body.referenceText,
              body.notes,
              body.proofFileId ?? null,
              req.staff!.id,
            ],
          );
          await writeAudit(client, {
            actorId: req.staff!.id,
            module: "m10",
            action: "create_expense",
            sourceTable: "expenses",
            sourceId: rows[0].id,
            changes: body,
          });
          return rows[0];
        },
      ),
    );
    res.status(outcome.replayed ? 200 : 201).json(outcome);
  }),
);

const allocateDressCostSchema = z.object({
  expenseId: z.string().uuid(),
  allocations: z
    .array(
      z.object({
        pieceId: z.string().uuid(),
        costCategory: z.enum(["cleaning", "repair", "alteration", "acquisition_extra", "other_direct"]),
        amountPaise: z.number().int().positive(),
        costDate: z.string().min(10).max(10),
        notes: z.string().max(300).default(""),
      }),
    )
    .min(1),
});

/**
 * Reconciles direct dress cost allocations to a single parent expense.
 * Never creates a duplicate boutique expense — global total stays once in `expenses`.
 */
expensesRouter.post(
  "/allocate",
  asyncHandler(async (req, res) => {
    const body = allocateDressCostSchema.parse(req.body);

    const outcome = await withTransaction(client => withIdempotency(client, {scope:"expense.allocate",key:getIdempotencyKey(req),payload:body,actorId:req.staff!.id}, async () => {
      const { rows: expRows } = await client.query<{ id: string; amount_paise: string }>(
        `SELECT id, amount_paise,reverses_expense_id,EXISTS(SELECT 1 FROM expenses r WHERE r.reverses_expense_id=expenses.id) AS is_reversed FROM expenses WHERE id = $1 FOR UPDATE`,
        [body.expenseId],
      );
      const exp = expRows[0];
      if (!exp) throw new NotFoundError("Expense not found");
      if ((exp as any).reverses_expense_id || (exp as any).is_reversed) throw new BadRequestError("Cannot allocate a reversed expense");

      const { rows: existing } = await client.query<{ total: string }>(
        `SELECT COALESCE(SUM(amount_paise), 0)::bigint AS total
         FROM piece_cost_allocations WHERE expense_id = $1`,
        [body.expenseId],
      );
      const alreadyAllocated = Number(existing[0]!.total);
      const adding = body.allocations.reduce((sum, a) => sum + a.amountPaise, 0);
      if (alreadyAllocated + adding > Number(exp.amount_paise)) {
        throw new BadRequestError(
          `Allocations (${alreadyAllocated + adding} paise) exceed parent expense (${exp.amount_paise} paise)`,
        );
      }

      const rows = [];
      for (const a of body.allocations) {
        const { rows: ins } = await client.query(
          `INSERT INTO piece_cost_allocations (
             piece_id, expense_id, cost_category, cost_date, amount_paise, notes, created_by
           ) VALUES ($1,$2,$3,$4::date,$5,$6,$7)
           RETURNING *`,
          [a.pieceId, body.expenseId, a.costCategory, a.costDate, a.amountPaise, a.notes, req.staff!.id],
        );
        rows.push(ins[0]);
      }

      await writeAudit(client, {
        actorId: req.staff!.id,
        module: "m10",
        action: "allocate_dress_cost",
        sourceTable: "expenses",
        sourceId: body.expenseId,
        changes: { addingPaise: adding, count: body.allocations.length },
      });

      return { id: crypto.randomUUID(), value: rows };
    }));

    res.status(outcome.replayed?200:201).json({ allocations: outcome.result.value });
  }),
);
