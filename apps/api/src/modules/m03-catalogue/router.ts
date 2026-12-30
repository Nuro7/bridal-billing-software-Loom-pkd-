import { Router } from "express";
import { z } from "zod";
import { pool, withTransaction } from "../../shared/db/client.js";
import { requireAuth, requireRole } from "../../shared/auth/index.js";
import { asyncHandler } from "../../shared/http/asyncHandler.js";
import { writeAudit } from "../../shared/audit/index.js";
import { NotFoundError } from "../../shared/errors/index.js";

export const catalogueRouter = Router();
catalogueRouter.use(requireAuth,requireRole("owner","counter"));

catalogueRouter.get(
  "/products",
  asyncHandler(async (req, res) => {
    const q = typeof req.query.q === "string" ? req.query.q.trim() : "";
    const { rows: products } = await pool.query(
      `SELECT p.*,
              (SELECT json_agg(
                 json_build_object(
                   'id', v.id,
                   'sku', v.sku,
                   'size_label', v.size_label,
                   'colour_label', v.colour_label,
                   'sale_price_paise', v.sale_price_paise,
                   'rental_fee_paise', v.rental_fee_paise,
                   'deposit_paise', v.deposit_paise,
                   'reorder_level_qty', v.reorder_level_qty,
                   'stock_qty', COALESCE(sb.quantity, 0),
                   'rental_piece_count', (SELECT COUNT(*)::int FROM rental_pieces rp WHERE rp.variant_id = v.id)
                 ) ORDER BY v.sku
               )
               FROM variants v
               LEFT JOIN stock_balances sb ON sb.variant_id = v.id
               WHERE v.product_id = p.id) AS variants
       FROM products p
       WHERE ($1 = '' OR lower(p.name) LIKE '%' || lower($1) || '%' OR lower(p.style_code) LIKE '%' || lower($1) || '%')
       ORDER BY p.name ASC`,
      [q],
    );
    res.json({ products });
  }),
);

const createProductSchema = z.object({
  styleCode: z.string().min(1).max(60),
  name: z.string().min(1).max(200),
  category: z.string().min(1).max(80),
  description: z.string().max(1000).optional(),
  photoFileId: z.string().uuid().nullable().optional(),
  canSell: z.boolean().default(false),
  canRent: z.boolean().default(false),
  canCustomize: z.boolean().default(false),
  defaultSalePaise: z.number().int().min(0).nullable().optional(),
  defaultRentalPaise: z.number().int().min(0).nullable().optional(),
  defaultCustomPaise: z.number().int().min(0).nullable().optional(),
  defaultDepositPaise: z.number().int().min(0).nullable().optional(),
});

// Saving a product creates zero stock.
catalogueRouter.post(
  "/products",
  requireRole("owner"),
  asyncHandler(async (req, res) => {
    const body = createProductSchema.parse(req.body);
    const product = await withTransaction(async (client) => {
      const { rows } = await client.query(
        `INSERT INTO products (
           style_code, name, category, description, photo_file_id,
           can_sell, can_rent, can_customize,
           default_sale_paise, default_rental_paise, default_custom_paise, default_deposit_paise,
           created_by
         ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)
         RETURNING *`,
        [
          body.styleCode.trim().toUpperCase(),
          body.name.trim(),
          body.category.trim(),
          body.description ?? "",
          body.photoFileId ?? null,
          body.canSell,
          body.canRent,
          body.canCustomize,
          body.defaultSalePaise ?? null,
          body.defaultRentalPaise ?? null,
          body.defaultCustomPaise ?? null,
          body.defaultDepositPaise ?? null,
          req.staff!.id,
        ],
      );
      await writeAudit(client, {
        actorId: req.staff!.id,
        module: "m03",
        action: "create_product",
        sourceTable: "products",
        sourceId: rows[0].id,
      });
      return rows[0];
    });
    res.status(201).json({ product });
  }),
);

const createVariantSchema = z.object({
  sku: z.string().min(1).max(80),
  sizeLabel: z.string().max(40).default(""),
  colourLabel: z.string().max(40).default(""),
  salePricePaise: z.number().int().min(0).nullable().optional(),
  rentalFeePaise: z.number().int().min(0).nullable().optional(),
  depositPaise: z.number().int().min(0).nullable().optional(),
  reorderLevelQty: z.number().min(0).default(0),
});

catalogueRouter.post(
  "/products/:id/variants",
  requireRole("owner"),
  asyncHandler(async (req, res) => {
    const body = createVariantSchema.parse(req.body);
    const variant = await withTransaction(async (client) => {
      const { rows: prod } = await client.query("SELECT id FROM products WHERE id = $1", [
        req.params.id,
      ]);
      if (!prod[0]) throw new NotFoundError("Product not found");

      const { rows } = await client.query(
        `INSERT INTO variants (
           product_id, sku, size_label, colour_label,
           sale_price_paise, rental_fee_paise, deposit_paise, reorder_level_qty, created_by
         ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
         RETURNING *`,
        [
          req.params.id,
          body.sku.trim().toUpperCase(),
          body.sizeLabel,
          body.colourLabel,
          body.salePricePaise ?? null,
          body.rentalFeePaise ?? null,
          body.depositPaise ?? null,
          body.reorderLevelQty,
          req.staff!.id,
        ],
      );
      await writeAudit(client, {
        actorId: req.staff!.id,
        module: "m03",
        action: "create_variant",
        sourceTable: "variants",
        sourceId: rows[0].id,
      });
      return rows[0];
    });
    res.status(201).json({ variant });
  }),
);

catalogueRouter.get(
  "/materials",
  asyncHandler(async (_req, res) => {
    const { rows } = await pool.query(
      `SELECT m.*, COALESCE(sb.quantity, 0) AS stock_qty
       FROM materials m
       LEFT JOIN stock_balances sb ON sb.material_id = m.id
       ORDER BY m.name ASC`,
    );
    res.json({ materials: rows });
  }),
);

const createMaterialSchema = z.object({
  materialCode: z.string().min(1).max(60),
  name: z.string().min(1).max(160),
  baseUnit: z.enum(["metre", "piece", "gram", "spool", "pack"]),
  reorderLevelQty: z.number().min(0).default(0),
});

catalogueRouter.post(
  "/materials",
  requireRole("owner"),
  asyncHandler(async (req, res) => {
    const body = createMaterialSchema.parse(req.body);
    const { rows } = await pool.query(
      `INSERT INTO materials (material_code, name, base_unit, reorder_level_qty, created_by)
       VALUES ($1,$2,$3,$4,$5)
       RETURNING *`,
      [
        body.materialCode.trim().toUpperCase(),
        body.name.trim(),
        body.baseUnit,
        body.reorderLevelQty,
        req.staff!.id,
      ],
    );
    res.status(201).json({ material: rows[0] });
  }),
);
