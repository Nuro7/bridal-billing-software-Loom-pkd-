import { Router } from "express";
import { z } from "zod";
import { STAFF_ROLES } from "@boutique/shared";
import { pool, withTransaction } from "../../shared/db/client.js";
import {
  clearSessionCookie,
  createSession,
  deleteSessionByToken,
  hashPassword,
  requireAuth,
  requireRole,
  setSessionCookie,
  verifyPassword,
} from "../../shared/auth/index.js";
import { env } from "../../shared/env.js";
import { asyncHandler } from "../../shared/http/asyncHandler.js";
import { writeAudit } from "../../shared/audit/index.js";
import { NotFoundError, UnauthorizedError } from "../../shared/errors/index.js";

export const authRouter = Router();
export const settingsRouter = Router();

const loginSchema = z.object({
  email: z.string().email(),
  password: z.string().min(1),
});

authRouter.post(
  "/login",
  asyncHandler(async (req, res) => {
    const body = loginSchema.parse(req.body);
    const { rows } = await pool.query<{
      id: string;
      email: string;
      full_name: string;
      role: string;
      password_hash: string;
      is_active: boolean;
    }>(
      `SELECT id, email, full_name, role, password_hash, is_active
       FROM staff WHERE lower(email) = lower($1)`,
      [body.email],
    );

    const user = rows[0];
    if (!user || !user.is_active) {
      throw new UnauthorizedError("Invalid email or password");
    }

    const ok = await verifyPassword(user.password_hash, body.password);
    if (!ok) {
      throw new UnauthorizedError("Invalid email or password");
    }

    const { token, expiresAt } = await createSession(user.id);
    setSessionCookie(res, token, expiresAt);

    res.json({
      staff: {
        id: user.id,
        email: user.email,
        fullName: user.full_name,
        role: user.role,
      },
    });
  }),
);

authRouter.post(
  "/logout",
  asyncHandler(async (req, res) => {
    const token = req.cookies?.[env.SESSION_COOKIE_NAME] as string | undefined;
    if (token) {
      await deleteSessionByToken(token);
    }
    clearSessionCookie(res);
    res.json({ ok: true });
  }),
);

authRouter.get(
  "/me",
  requireAuth,
  asyncHandler(async (req, res) => {
    res.json({ staff: req.staff });
  }),
);

settingsRouter.use(requireAuth);

settingsRouter.get(
  "/",
  asyncHandler(async (_req, res) => {
    const { rows } = await pool.query("SELECT * FROM business_settings WHERE id = 1");
    res.json({ settings: rows[0] ?? null });
  }),
);

const updateSettingsSchema = z.object({
  business_name: z.string().min(1).max(200).optional(),
  address: z.string().max(500).optional(),
  phone: z.string().max(40).optional(),
  email: z.string().max(200).optional(),
  tax_registration_number: z.string().max(60).nullable().optional(),
  currency: z.string().min(3).max(5).optional(),
  timezone: z.string().min(1).max(60).optional(),
  sample_mode: z.boolean().optional(),
  tax_mode: z.enum(["unconfigured", "none", "exclusive", "inclusive"]).optional(),
  default_tax_rate_bps: z.number().int().min(0).max(10000).optional(),
  doc_prefixes_json: z.record(z.string()).optional(),
  rental_cleaning_buffer_hours: z.number().int().min(0).max(168).optional(),
  max_counter_discount_bps: z.number().int().min(0).max(10000).optional(),
  allow_counter_credit_sales: z.boolean().optional(),
  include_extra_charges_in_recovery: z.boolean().optional(),
  review_thresholds_json: z.record(z.unknown()).optional(),
});

settingsRouter.patch(
  "/",
  requireRole("owner"),
  asyncHandler(async (req, res) => {
    const body = updateSettingsSchema.parse(req.body);
    const updated = await withTransaction(async (client) => {
      const { rows: existingRows } = await client.query(
        "SELECT * FROM business_settings WHERE id = 1 FOR UPDATE",
      );
      if (!existingRows[0]) {
        throw new NotFoundError("Business settings not initialized");
      }

      const fields: string[] = [];
      const values: unknown[] = [];
      let idx = 1;
      for (const [key, val] of Object.entries(body)) {
        if (val === undefined) continue;
        if (key === "doc_prefixes_json" || key === "review_thresholds_json") {
          fields.push(`${key} = $${idx++}::jsonb`);
          values.push(JSON.stringify(val));
        } else {
          fields.push(`${key} = $${idx++}`);
          values.push(val);
        }
      }
      if (fields.length === 0) return existingRows[0];

      fields.push(`updated_at = now()`);
      fields.push(`updated_by = $${idx++}`);
      values.push(req.staff!.id);
      fields.push(`version = version + 1`);

      const { rows } = await client.query(
        `UPDATE business_settings SET ${fields.join(", ")} WHERE id = 1 RETURNING *`,
        values,
      );

      await writeAudit(client, {
        actorId: req.staff!.id,
        module: "m01",
        action: "update_settings",
        sourceTable: "business_settings",
        changes: body,
      });

      return rows[0];
    });
    res.json({ settings: updated });
  }),
);

settingsRouter.get(
  "/staff",
  requireRole("owner"),
  asyncHandler(async (_req, res) => {
    const { rows } = await pool.query(
      `SELECT id, email, full_name, role, is_active, created_at
       FROM staff ORDER BY created_at ASC`,
    );
    res.json({ staff: rows });
  }),
);

const createStaffSchema = z.object({
  email: z.string().email(),
  fullName: z.string().min(1).max(120),
  role: z.enum(STAFF_ROLES),
  password: z.string().min(8).max(128),
});

settingsRouter.post(
  "/staff",
  requireRole("owner"),
  asyncHandler(async (req, res) => {
    const body = createStaffSchema.parse(req.body);
    const passwordHash = await hashPassword(body.password);
    const created = await withTransaction(async (client) => {
      const { rows } = await client.query(
        `INSERT INTO staff (email, full_name, role, password_hash)
         VALUES ($1, $2, $3, $4)
         RETURNING id, email, full_name, role, is_active, created_at`,
        [body.email.toLowerCase(), body.fullName, body.role, passwordHash],
      );
      await writeAudit(client, {
        actorId: req.staff!.id,
        module: "m01",
        action: "create_staff",
        sourceTable: "staff",
        sourceId: rows[0].id,
        changes: { email: rows[0].email, role: rows[0].role },
      });
      return rows[0];
    });
    res.status(201).json({ staff: created });
  }),
);
