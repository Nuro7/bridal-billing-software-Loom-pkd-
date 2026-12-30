import { fileURLToPath } from "node:url";
import { hashPassword } from "../auth/index.js";
import { closeDb, withTransaction } from "./client.js";
import { runWorkerTick } from "../../modules/m13-notifications/workerService.js";

/**
 * Seeds clearly labelled SAMPLE data (`sample_mode = true`), including:
 * - 3 fixed roles: owner / counter / tailor
 * - Exact worked financial example from COMPLETE-DEVELOPER-SPEC.md Section 4 on dress RL-R01
 * - Independent twin physical dress RL-R02 sharing the same style/variant
 * - Multi-item cleaning expense split across 3 dresses (1 global expense)
 * - Unallocated invoice-level supplier payment example on RL-R03
 */
export async function runSeed(): Promise<void> {
  const ownerPass = process.env.SEED_OWNER_PASSWORD ?? "Owner@1234";
  const counterPass = process.env.SEED_COUNTER_PASSWORD ?? "Counter@1234";
  const tailorPass = process.env.SEED_TAILOR_PASSWORD ?? "Tailor@1234";

  await withTransaction(async (client) => {
    const { rows: existing } = await client.query("SELECT id FROM staff LIMIT 1");
    if (existing[0]) {
      console.log("[seed] database already seeded — skipping");
      return;
    }

    // M01 Settings
    await client.query(
      `INSERT INTO business_settings (
         id, business_name, address, phone, email, currency, timezone,
         sample_mode, tax_mode, default_tax_rate_bps, rental_cleaning_buffer_hours,
         max_counter_discount_bps, allow_counter_credit_sales
       ) VALUES (
         1, 'Aarohi Bridal Boutique (SAMPLE)', '12 MG Road, Kochi, Kerala', '+91 98765 00000',
         'hello@aarohibridal.example', 'INR', 'Asia/Kolkata',
         TRUE, 'unconfigured', 0, 24, 500, FALSE
       )
       ON CONFLICT (id) DO NOTHING`,
    );

    // Staff accounts
    const ownerId = (
      await client.query<{ id: string }>(
        `INSERT INTO staff (email, full_name, role, password_hash) VALUES ($1,$2,'owner',$3) RETURNING id`,
        ["owner@boutique.local", "Meera Nair (Owner)", await hashPassword(ownerPass)],
      )
    ).rows[0]!.id;

    await client.query(
      `INSERT INTO staff (email, full_name, role, password_hash) VALUES ($1,$2,'counter',$3)`,
      ["counter@boutique.local", "Anjali Menon (Counter)", await hashPassword(counterPass)],
    );

    const tailorId = (
      await client.query<{ id: string }>(
        `INSERT INTO staff (email, full_name, role, password_hash) VALUES ($1,$2,'tailor',$3) RETURNING id`,
        ["tailor@boutique.local", "Ravi Kumar (Tailor)", await hashPassword(tailorPass)],
      )
    ).rows[0]!.id;

    // Default notification rules (M13)
    const rules = [
      ["rental_booked", 0, ["owner", "counter"]],
      ["pickup_approaching", 1440, ["owner", "counter"]],
      ["return_approaching", 1440, ["owner", "counter"]],
      ["return_overdue", 0, ["owner", "counter"]],
      ["deposit_settlement_pending", 0, ["owner", "counter"]],
      ["custom_trial", 1440, ["tailor", "counter"]],
      ["custom_delivery", 1440, ["tailor", "counter"]],
      ["supplier_payment_due", 1440, ["owner"]],
      ["stock_low", 0, ["owner", "counter"]],
    ] as const;
    for (const [evType, lead, roles] of rules) {
      await client.query(
        `INSERT INTO notification_rules (event_type, lead_time_minutes, recipient_roles)
         VALUES ($1,$2,$3::text[]) ON CONFLICT (event_type) DO NOTHING`,
        [evType, lead, roles],
      );
    }

    // Customers
    const custPriya = (
      await client.query<{ id: string }>(
        `INSERT INTO customers (full_name, phone_raw, phone_normalized, address, created_by)
         VALUES ('Priya Sharma', '+91 98470 11111', '919847011111', 'Panampilly Nagar, Kochi', $1) RETURNING id`,
        [ownerId],
      )
    ).rows[0]!.id;

    const custDivya = (
      await client.query<{ id: string }>(
        `INSERT INTO customers (full_name, phone_raw, phone_normalized, address, created_by)
         VALUES ('Divya Krishnan', '+91 98470 22222', '919847022222', 'Edappally, Kochi', $1) RETURNING id`,
        [ownerId],
      )
    ).rows[0]!.id;

    // Product, variant & material
    const prodLehenga = (
      await client.query<{ id: string }>(
        `INSERT INTO products (
           style_code, name, category, can_sell, can_rent, can_customize,
           default_sale_paise, default_rental_paise, default_deposit_paise, created_by
         ) VALUES ('RL-001', 'Royal Crimson Bridal Lehenga', 'Bridal Lehenga', TRUE, TRUE, TRUE,
                   4500000, 250000, 200000, $1) RETURNING id`,
        [ownerId],
      )
    ).rows[0]!.id;

    const varCrimsonM = (
      await client.query<{ id: string }>(
        `INSERT INTO variants (
           product_id, sku, size_label, colour_label, sale_price_paise, rental_fee_paise, deposit_paise, reorder_level_qty, created_by
         ) VALUES ($1, 'RL-001-RED-M', 'M', 'Crimson Red', 4500000, 250000, 200000, 2, $2) RETURNING id`,
        [prodLehenga, ownerId],
      )
    ).rows[0]!.id;

    // Opening retail stock: 5 units
    await client.query(`INSERT INTO stock_balances (variant_id, quantity) VALUES ($1, 5)`, [varCrimsonM]);
    await client.query(
      `INSERT INTO stock_movements (variant_id, signed_qty, unit, unit_cost_paise, movement_type, source_key, reason, created_by)
       VALUES ($1, 5, 'unit', 1200000, 'opening_receipt', 'seed:opening:rl001', 'Sample opening retail stock', $2)`,
      [varCrimsonM, ownerId],
    );

    const matSilk = (
      await client.query<{ id: string }>(
        `INSERT INTO materials (material_code, name, base_unit, reorder_level_qty, created_by)
         VALUES ('MAT-SLK-01', 'Kanchipuram Silk Red', 'metre', 5, $1) RETURNING id`,
        [ownerId],
      )
    ).rows[0]!.id;
    await client.query(`INSERT INTO stock_balances (material_id, quantity) VALUES ($1, 20)`, [matSilk]);
    await client.query(
      `INSERT INTO stock_movements (material_id, signed_qty, unit, unit_cost_paise, movement_type, source_key, reason, created_by)
       VALUES ($1, 20, 'metre', 20000, 'opening_receipt', 'seed:opening:silk', 'Sample opening fabric stock', $2)`,
      [matSilk, ownerId],
    );

    // Supplier & purchase for RL-R01 (worked example)
    const supplierId = (
      await client.query<{ id: string }>(
        `INSERT INTO suppliers (name, phone, address, created_by)
         VALUES ('Jaipur Bridal Couture House', '+91 98290 55555', 'Johari Bazaar, Jaipur', $1) RETURNING id`,
        [ownerId],
      )
    ).rows[0]!.id;

    const purchId = (
      await client.query<{ id: string }>(
        `INSERT INTO purchases (supplier_id, invoice_number, invoice_date, subtotal_paise, total_paise, status, created_by)
         VALUES ($1, 'JBC-2026-001', CURRENT_DATE - 180, 1200000, 1200000, 'confirmed', $2) RETURNING id`,
        [supplierId, ownerId],
      )
    ).rows[0]!.id;

    const purchLineId = (
      await client.query<{ id: string }>(
        `INSERT INTO purchase_lines (purchase_id, variant_id, description, quantity, unit, unit_cost_paise, line_total_paise)
         VALUES ($1, $2, 'RL-R01 Bridal Lehenga acquisition', 1, 'unit', 1200000, 1200000) RETURNING id`,
        [purchId, varCrimsonM],
      )
    ).rows[0]!.id;

    const supPayId = (
      await client.query<{ id: string }>(
        `INSERT INTO supplier_payments (supplier_id, method, reference_text, amount_paise, created_by)
         VALUES ($1, 'bank_other', 'NEFT-9000', 900000, $2) RETURNING id`,
        [supplierId, ownerId],
      )
    ).rows[0]!.id;

    const supAllocId = (
      await client.query<{ id: string }>(
        `INSERT INTO supplier_allocations (supplier_payment_id, purchase_id, amount_paise, created_by)
         VALUES ($1, $2, 900000, $3) RETURNING id`,
        [supPayId, purchId, ownerId],
      )
    ).rows[0]!.id;

    // 3 physical rental pieces (RL-R01 worked example, RL-R02 twin, RL-R03 unallocated payment)
    const piece1 = (
      await client.query<{ id: string }>(
        `INSERT INTO rental_pieces (variant_id, piece_code, maintenance_state, condition_notes, accessories_json, created_by)
         VALUES ($1, 'RL-R01', 'available', 'Excellent — dry cleaned', '["Dupatta","Can-can","Potli"]'::jsonb, $2) RETURNING id`,
        [varCrimsonM, ownerId],
      )
    ).rows[0]!.id;

    const piece2 = (
      await client.query<{ id: string }>(
        `INSERT INTO rental_pieces (variant_id, piece_code, maintenance_state, condition_notes, accessories_json, created_by)
         VALUES ($1, 'RL-R02', 'cleaning', 'Minor hem dust — cleaning in progress', '["Dupatta","Can-can"]'::jsonb, $2) RETURNING id`,
        [varCrimsonM, ownerId],
      )
    ).rows[0]!.id;

    const piece3 = (
      await client.query<{ id: string }>(
        `INSERT INTO rental_pieces (variant_id, piece_code, maintenance_state, condition_notes, accessories_json, created_by)
         VALUES ($1, 'RL-R03', 'available', 'Good condition', '["Dupatta"]'::jsonb, $2) RETURNING id`,
        [varCrimsonM, ownerId],
      )
    ).rows[0]!.id;

    // RL-R01 acquisition: ₹12,000 cost, ₹9,000 paid, ₹3,000 supplier due
    const acq1 = (
      await client.query<{ id: string }>(
        `INSERT INTO piece_acquisitions (
           piece_id, source_type, purchase_line_id, acquisition_date,
           allocated_cost_paise, cost_completeness, payment_allocation_status, created_by
         ) VALUES ($1,'purchase_line',$2,CURRENT_DATE - 180,1200000,'complete','partially_allocated',$3)
         RETURNING id`,
        [piece1, purchLineId, ownerId],
      )
    ).rows[0]!.id;

    await client.query(
      `INSERT INTO piece_purchase_payment_allocations (
         supplier_allocation_id, piece_acquisition_id, amount_paise, allocation_basis, created_by
       ) VALUES ($1,$2,900000,'Single-piece invoice allocation',$3)`,
      [supAllocId, acq1, ownerId],
    );

    // RL-R02 twin acquisition: ₹11,500 complete paid
    await client.query(
      `INSERT INTO piece_acquisitions (
         piece_id, source_type, acquisition_date, allocated_cost_paise, cost_completeness, payment_allocation_status, created_by
       ) VALUES ($1,'opening_stock',CURRENT_DATE - 150,1150000,'complete','unknown',$2)`,
      [piece2, ownerId],
    );

    // RL-R03 unallocated payment example
    await client.query(
      `INSERT INTO piece_acquisitions (
         piece_id, source_type, acquisition_date, allocated_cost_paise, cost_completeness, payment_allocation_status, created_by
       ) VALUES ($1,'opening_stock',CURRENT_DATE - 90,1000000,'complete','unallocated',$2)`,
      [piece3, ownerId],
    );

    // RL-R01 worked financial example:
    // 6 actual rentals totaling ₹15,000 fee billed, ₹13,000 collected, ₹2,000 customer fee due
    const rentalFees = [250000, 250000, 250000, 250000, 250000, 250000];
    const rentalPaid = [250000, 250000, 250000, 250000, 250000, 50000];
    for (let i = 0; i < 6; i++) {
      const daysAgoStart = 160 - i * 24;
      const daysAgoEnd = daysAgoStart - 3;
      const rId = (
        await client.query<{ id: string }>(
          `INSERT INTO rentals (
             booking_number, customer_id, piece_id, status,
             scheduled_pickup_at, scheduled_return_at, cleaning_buffer_hours, blocked_until_at,
             actual_pickup_at, actual_return_at, agreed_rental_fee_paise, deposit_target_paise, created_by
           ) VALUES (
             $1,$2,$3,'settled',
             now() - ($4 || ' days')::interval,
             now() - ($5 || ' days')::interval,
             24,
             now() - (($5::integer - 1) || ' days')::interval,
             now() - ($4 || ' days')::interval,
             now() - ($5 || ' days')::interval,
             $6, 0, $7
           ) RETURNING id`,
          [`RB-2026-00${i + 1}`, i % 2 === 0 ? custPriya : custDivya, piece1, daysAgoStart, daysAgoEnd, rentalFees[i], ownerId],
        )
      ).rows[0]!.id;

      await client.query(
        `INSERT INTO rental_piece_events (piece_id, rental_id, event_type, occurred_at, note, created_by)
         VALUES ($1,$2,'handover', now() - ($3 || ' days')::interval, 'Actual handover', $4)`,
        [piece1, rId, daysAgoStart, ownerId],
      );

      const chId = (
        await client.query<{ id: string }>(
          `INSERT INTO charges (customer_id, rental_id, charge_category, amount_paise, description, created_by)
           VALUES ($1,$2,'rental_fee',$3,'Agreed rental fee',$4) RETURNING id`,
          [i % 2 === 0 ? custPriya : custDivya, rId, rentalFees[i], ownerId],
        )
      ).rows[0]!.id;

      const payId = (
        await client.query<{ id: string }>(
          `INSERT INTO customer_payments (customer_id, direction, method, reference_text, amount_paise, created_by)
           VALUES ($1,'receipt','upi',$2,$3,$4) RETURNING id`,
          [i % 2 === 0 ? custPriya : custDivya, `UPI-R${i + 1}`, rentalPaid[i], ownerId],
        )
      ).rows[0]!.id;

      await client.query(
        `INSERT INTO payment_allocations (customer_payment_id, charge_id, amount_paise, created_by)
         VALUES ($1,$2,$3,$4)`,
        [payId, chId, rentalPaid[i], ownerId],
      );
    }

    // RL-R01 future booking: advance ₹1,000 + deposit held ₹2,000 (excluded from recovery!)
    const futRentalId = (
      await client.query<{ id: string }>(
        `INSERT INTO rentals (
           booking_number, customer_id, piece_id, status,
           scheduled_pickup_at, scheduled_return_at, cleaning_buffer_hours, blocked_until_at,
           agreed_rental_fee_paise, deposit_target_paise, created_by
         ) VALUES (
           'RB-2026-0007', $1, $2, 'reserved',
           now() + interval '10 days', now() + interval '13 days', 24, now() + interval '14 days',
           250000, 200000, $3
         ) RETURNING id`,
        [custPriya, piece1, ownerId],
      )
    ).rows[0]!.id;

    const futCharge = (
      await client.query<{ id: string }>(
        `INSERT INTO charges (customer_id, rental_id, charge_category, amount_paise, description, created_by)
         VALUES ($1,$2,'rental_fee',250000,'Upcoming booking fee',$3) RETURNING id`,
        [custPriya, futRentalId, ownerId],
      )
    ).rows[0]!.id;
    const futPay = (
      await client.query<{ id: string }>(
        `INSERT INTO customer_payments (customer_id, direction, method, reference_text, amount_paise, created_by)
         VALUES ($1,'receipt','upi','ADV-FUT-1',100000,$2) RETURNING id`,
        [custPriya, ownerId],
      )
    ).rows[0]!.id;
    await client.query(
      `INSERT INTO payment_allocations (customer_payment_id, charge_id, amount_paise, created_by)
       VALUES ($1,$2,100000,$3)`,
      [futPay, futCharge, ownerId],
    );
    await client.query(
      `INSERT INTO deposit_entries (rental_id, entry_type, method, reference_text, amount_paise, created_by)
       VALUES ($1,'receipt','upi','DEP-FUT-1',200000,$2)`,
      [futRentalId, ownerId],
    );

    // One cleaning expense of ₹2,500 split across 3 dresses: RL-R01 gets ₹1,500, RL-R02 ₹500, RL-R03 ₹500
    const expId = (
      await client.query<{ id: string }>(
        `INSERT INTO expenses (category, expense_date, amount_paise, method, reference_text, notes, created_by)
         VALUES ('Dry Cleaning', CURRENT_DATE - 5, 250000, 'cash', 'CLN-BATCH-01', 'Combined bill for 3 bridal lehengas', $1)
         RETURNING id`,
        [ownerId],
      )
    ).rows[0]!.id;
    await client.query(
      `INSERT INTO piece_cost_allocations (piece_id, expense_id, cost_category, cost_date, amount_paise, notes, created_by)
       VALUES
         ($1, $4, 'cleaning', CURRENT_DATE - 5, 150000, 'RL-R01 total care share', $5),
         ($2, $4, 'cleaning', CURRENT_DATE - 5, 50000, 'RL-R02 share', $5),
         ($3, $4, 'cleaning', CURRENT_DATE - 5, 50000, 'RL-R03 share', $5)`,
      [piece1, piece2, piece3, expId, ownerId],
    );

    // Sample overdue rental on RL-R03 to demonstrate M13 worker alert
    await client.query(
      `INSERT INTO rentals (
         booking_number, customer_id, piece_id, status,
         scheduled_pickup_at, scheduled_return_at, cleaning_buffer_hours, blocked_until_at,
         actual_pickup_at, agreed_rental_fee_paise, deposit_target_paise, created_by
       ) VALUES (
         'RB-2026-0008', $1, $2, 'picked_up',
         now() - interval '5 days', now() - interval '1 day', 24, now(),
         now() - interval '5 days', 250000, 150000, $3
       )`,
      [custDivya, piece3, ownerId],
    );

    // Sample custom order assigned to tailor
    const coId = (
      await client.query<{ id: string }>(
        `INSERT INTO custom_orders (
           order_number, customer_id, design_notes, stage, estimate_paise, final_price_paise,
           assigned_tailor_id, trial_due_at, delivery_due_at, created_by
         ) VALUES (
           'CO-2026-0001', $1, 'Hand-embroidered bridal blouse with maggam sleeves', 'stitching',
           1500000, 1500000, $2, now() + interval '2 days', now() + interval '7 days', $3
         ) RETURNING id`,
        [custPriya, tailorId, ownerId],
      )
    ).rows[0]!.id;
    await client.query(
      `INSERT INTO order_measurements (custom_order_id, field_name, value_decimal, unit)
       VALUES ($1,'Bust',34.5,'inch'),($1,'Waist',28.0,'inch'),($1,'Sleeve Length',10.5,'inch')`,
      [coId],
    );

    await client.query(`INSERT INTO rental_piece_events(piece_id,rental_id,event_type,occurred_at,note,created_by)
      SELECT piece_id,id,'handover',actual_pickup_at,'Seeded actual handover',created_by FROM rentals r
      WHERE actual_pickup_at IS NOT NULL AND NOT EXISTS(SELECT 1 FROM rental_piece_events e WHERE e.rental_id=r.id AND e.event_type='handover')
      ON CONFLICT(rental_id) WHERE event_type='handover' DO NOTHING`);
    console.log("[seed] sample Boutique OS data inserted");
  });

  await runWorkerTick("seed-initial-check");
}

const isMain = process.argv[1] === fileURLToPath(import.meta.url);
if (isMain) {
  runSeed()
    .then(() => closeDb())
    .catch((err) => {
      console.error("[seed] failed:", err);
      process.exit(1);
    });
}
