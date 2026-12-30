-- =============================================================================
-- Boutique OS — Initial PostgreSQL 17 Schema (M01 - M13)
-- Conventions:
--   - Money stored as BIGINT minor units (paise for INR). Never floats.
--   - Quantities stored as NUMERIC(14, 4) for fixed-precision decimals (metres, units).
--   - Timestamps stored as TIMESTAMPTZ (UTC internally, displayed in business timezone).
--   - Half-open rental intervals [scheduled_pickup_at, blocked_until_at) enforced
--     by PostgreSQL GiST exclusion constraint so concurrent bookings cannot overlap.
--   - Authoritative balances derive from ledger/allocation tables, not editable fields.
-- =============================================================================

CREATE EXTENSION IF NOT EXISTS pgcrypto;
CREATE EXTENSION IF NOT EXISTS btree_gist;

-- -----------------------------------------------------------------------------
-- M01: Access, sessions and business settings
-- -----------------------------------------------------------------------------
CREATE TABLE staff (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  email           TEXT NOT NULL UNIQUE,
  password_hash   TEXT NOT NULL,
  full_name       TEXT NOT NULL,
  role            TEXT NOT NULL CHECK (role IN ('owner', 'counter', 'tailor')),
  is_active       BOOLEAN NOT NULL DEFAULT TRUE,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  version         INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE sessions (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  staff_id        UUID NOT NULL REFERENCES staff(id) ON DELETE CASCADE,
  token_hash      TEXT NOT NULL UNIQUE,
  expires_at      TIMESTAMPTZ NOT NULL,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX idx_sessions_staff ON sessions(staff_id);
CREATE INDEX idx_sessions_expires ON sessions(expires_at);

CREATE TABLE business_settings (
  id                            SMALLINT PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  business_name                 TEXT NOT NULL,
  address                       TEXT NOT NULL DEFAULT '',
  phone                         TEXT NOT NULL DEFAULT '',
  email                         TEXT NOT NULL DEFAULT '',
  tax_registration_number       TEXT,
  currency                      TEXT NOT NULL DEFAULT 'INR',
  timezone                      TEXT NOT NULL DEFAULT 'Asia/Kolkata',
  sample_mode                   BOOLEAN NOT NULL DEFAULT TRUE,
  tax_mode                      TEXT NOT NULL DEFAULT 'unconfigured'
                                CHECK (tax_mode IN ('unconfigured', 'none', 'exclusive', 'inclusive')),
  default_tax_rate_bps          INTEGER NOT NULL DEFAULT 0 CHECK (default_tax_rate_bps BETWEEN 0 AND 10000),
  doc_prefixes_json             JSONB NOT NULL DEFAULT '{}'::jsonb,
  default_cutoff_time           TIME NOT NULL DEFAULT '18:00',
  rental_cleaning_buffer_hours  INTEGER NOT NULL DEFAULT 24 CHECK (rental_cleaning_buffer_hours >= 0),
  max_counter_discount_bps      INTEGER NOT NULL DEFAULT 0 CHECK (max_counter_discount_bps BETWEEN 0 AND 10000),
  allow_counter_credit_sales    BOOLEAN NOT NULL DEFAULT FALSE,
  include_extra_charges_in_recovery BOOLEAN NOT NULL DEFAULT FALSE,
  review_thresholds_json        JSONB NOT NULL DEFAULT '{}'::jsonb,
  updated_at                    TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_by                    UUID REFERENCES staff(id),
  version                       INTEGER NOT NULL DEFAULT 1
);

-- -----------------------------------------------------------------------------
-- M02: Customers & Protected Files
-- -----------------------------------------------------------------------------
CREATE TABLE files (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  storage_key     TEXT NOT NULL UNIQUE,
  original_name   TEXT NOT NULL,
  mime_type       TEXT NOT NULL,
  size_bytes      BIGINT NOT NULL CHECK (size_bytes > 0),
  access_policy   TEXT NOT NULL CHECK (access_policy IN ('staff', 'owner_only', 'assigned_tailor')),
  source_module   TEXT NOT NULL,
  source_id       UUID,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_by      UUID REFERENCES staff(id)
);

CREATE TABLE customers (
  id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  full_name         TEXT NOT NULL,
  phone_raw         TEXT,
  phone_normalized  TEXT,
  address           TEXT NOT NULL DEFAULT '',
  notes             TEXT NOT NULL DEFAULT '',
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_by        UUID REFERENCES staff(id),
  updated_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  version           INTEGER NOT NULL DEFAULT 1
);
CREATE INDEX idx_customers_phone ON customers(phone_normalized) WHERE phone_normalized IS NOT NULL;
CREATE INDEX idx_customers_name ON customers(lower(full_name));

-- -----------------------------------------------------------------------------
-- M03: Product catalogue (Style -> Variant -> Physical Rental Piece)
-- -----------------------------------------------------------------------------
CREATE TABLE products (
  id                    UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  style_code            TEXT NOT NULL UNIQUE,
  name                  TEXT NOT NULL,
  category              TEXT NOT NULL,
  description           TEXT NOT NULL DEFAULT '',
  photo_file_id         UUID REFERENCES files(id),
  can_sell              BOOLEAN NOT NULL DEFAULT FALSE,
  can_rent              BOOLEAN NOT NULL DEFAULT FALSE,
  can_customize         BOOLEAN NOT NULL DEFAULT FALSE,
  default_sale_paise    BIGINT CHECK (default_sale_paise IS NULL OR default_sale_paise >= 0),
  default_rental_paise  BIGINT CHECK (default_rental_paise IS NULL OR default_rental_paise >= 0),
  default_custom_paise  BIGINT CHECK (default_custom_paise IS NULL OR default_custom_paise >= 0),
  default_deposit_paise BIGINT CHECK (default_deposit_paise IS NULL OR default_deposit_paise >= 0),
  is_active             BOOLEAN NOT NULL DEFAULT TRUE,
  created_at            TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_by            UUID REFERENCES staff(id),
  updated_at            TIMESTAMPTZ NOT NULL DEFAULT now(),
  version               INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE variants (
  id                    UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  product_id            UUID NOT NULL REFERENCES products(id),
  sku                   TEXT NOT NULL UNIQUE,
  size_label            TEXT NOT NULL DEFAULT '',
  colour_label          TEXT NOT NULL DEFAULT '',
  sale_price_paise      BIGINT CHECK (sale_price_paise IS NULL OR sale_price_paise >= 0),
  rental_fee_paise      BIGINT CHECK (rental_fee_paise IS NULL OR rental_fee_paise >= 0),
  deposit_paise         BIGINT CHECK (deposit_paise IS NULL OR deposit_paise >= 0),
  reorder_level_qty     NUMERIC(14, 4) NOT NULL DEFAULT 0 CHECK (reorder_level_qty >= 0),
  is_active             BOOLEAN NOT NULL DEFAULT TRUE,
  created_at            TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_by            UUID REFERENCES staff(id),
  updated_at            TIMESTAMPTZ NOT NULL DEFAULT now(),
  version               INTEGER NOT NULL DEFAULT 1
);
CREATE INDEX idx_variants_product ON variants(product_id);

CREATE TABLE materials (
  id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  material_code     TEXT NOT NULL UNIQUE,
  name              TEXT NOT NULL,
  base_unit         TEXT NOT NULL CHECK (base_unit IN ('metre', 'piece', 'gram', 'spool', 'pack')),
  reorder_level_qty NUMERIC(14, 4) NOT NULL DEFAULT 0 CHECK (reorder_level_qty >= 0),
  is_active         BOOLEAN NOT NULL DEFAULT TRUE,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_by        UUID REFERENCES staff(id),
  updated_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  version           INTEGER NOT NULL DEFAULT 1
);

-- -----------------------------------------------------------------------------
-- M04: Inventory, stock ledger and physical rental dresses
-- -----------------------------------------------------------------------------
CREATE TABLE stock_balances (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  variant_id  UUID UNIQUE REFERENCES variants(id),
  material_id UUID UNIQUE REFERENCES materials(id),
  quantity    NUMERIC(14, 4) NOT NULL DEFAULT 0 CHECK (quantity >= 0),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  version     INTEGER NOT NULL DEFAULT 1,
  CHECK ((variant_id IS NOT NULL)::int + (material_id IS NOT NULL)::int = 1)
);

CREATE TABLE stock_movements (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  variant_id      UUID REFERENCES variants(id),
  material_id     UUID REFERENCES materials(id),
  signed_qty      NUMERIC(14, 4) NOT NULL CHECK (signed_qty <> 0),
  unit            TEXT NOT NULL,
  unit_cost_paise BIGINT CHECK (unit_cost_paise IS NULL OR unit_cost_paise >= 0),
  movement_type   TEXT NOT NULL CHECK (movement_type IN (
                    'opening_receipt', 'purchase_receipt', 'sale', 'sale_return',
                    'material_issue', 'adjustment'
                  )),
  source_key      TEXT NOT NULL UNIQUE,
  source_id       UUID,
  reason          TEXT NOT NULL DEFAULT '',
  occurred_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_by      UUID NOT NULL REFERENCES staff(id),
  CHECK ((variant_id IS NOT NULL)::int + (material_id IS NOT NULL)::int = 1)
);
CREATE INDEX idx_stock_movements_variant ON stock_movements(variant_id, occurred_at);
CREATE INDEX idx_stock_movements_material ON stock_movements(material_id, occurred_at);

CREATE TABLE rental_pieces (
  id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  variant_id          UUID NOT NULL REFERENCES variants(id),
  piece_code          TEXT NOT NULL UNIQUE,
  maintenance_state   TEXT NOT NULL DEFAULT 'available'
                      CHECK (maintenance_state IN ('available', 'cleaning', 'repair', 'retired')),
  condition_notes     TEXT NOT NULL DEFAULT '',
  accessories_json    JSONB NOT NULL DEFAULT '[]'::jsonb,
  created_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_by          UUID REFERENCES staff(id),
  updated_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  version             INTEGER NOT NULL DEFAULT 1
);
CREATE INDEX idx_rental_pieces_variant ON rental_pieces(variant_id);

-- -----------------------------------------------------------------------------
-- M05: Documents, idempotency keys, charges, payments, deposits, adjustments
-- -----------------------------------------------------------------------------
CREATE TABLE action_requests (
  id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  action_scope        TEXT NOT NULL,
  idempotency_key     TEXT NOT NULL,
  request_fingerprint TEXT NOT NULL,
  result_id           UUID,
  response_json       JSONB,
  created_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_by          UUID REFERENCES staff(id),
  UNIQUE (action_scope, idempotency_key)
);

CREATE TABLE documents (
  id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  document_number     TEXT NOT NULL UNIQUE,
  document_type       TEXT NOT NULL,
  is_sample           BOOLEAN NOT NULL DEFAULT TRUE,
  customer_id         UUID REFERENCES customers(id),
  source_id           UUID NOT NULL,
  business_snapshot   JSONB NOT NULL,
  line_snapshot       JSONB NOT NULL,
  totals_snapshot     JSONB NOT NULL,
  issued_at           TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_by          UUID NOT NULL REFERENCES staff(id)
);
CREATE INDEX idx_documents_source ON documents(source_id);

-- -----------------------------------------------------------------------------
-- M06: Retail sales
-- -----------------------------------------------------------------------------
CREATE TABLE sales (
  id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  customer_id         UUID NOT NULL REFERENCES customers(id),
  status              TEXT NOT NULL CHECK (status IN ('draft', 'confirmed', 'reversed')),
  subtotal_paise      BIGINT NOT NULL DEFAULT 0 CHECK (subtotal_paise >= 0),
  discount_paise      BIGINT NOT NULL DEFAULT 0 CHECK (discount_paise >= 0),
  tax_paise           BIGINT NOT NULL DEFAULT 0 CHECK (tax_paise >= 0),
  total_paise         BIGINT NOT NULL DEFAULT 0 CHECK (total_paise >= 0),
  payment_due_at      TIMESTAMPTZ,
  document_id         UUID REFERENCES documents(id),
  confirmed_at        TIMESTAMPTZ,
  created_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_by          UUID NOT NULL REFERENCES staff(id),
  updated_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  version             INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE sale_lines (
  id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  sale_id             UUID NOT NULL REFERENCES sales(id) ON DELETE CASCADE,
  variant_id          UUID NOT NULL REFERENCES variants(id),
  description_snap    TEXT NOT NULL,
  quantity            NUMERIC(14, 4) NOT NULL CHECK (quantity > 0),
  unit_price_paise    BIGINT NOT NULL CHECK (unit_price_paise >= 0),
  discount_paise      BIGINT NOT NULL DEFAULT 0 CHECK (discount_paise >= 0),
  tax_rate_bps        INTEGER NOT NULL DEFAULT 0 CHECK (tax_rate_bps BETWEEN 0 AND 10000),
  tax_paise           BIGINT NOT NULL DEFAULT 0 CHECK (tax_paise >= 0),
  line_total_paise    BIGINT NOT NULL CHECK (line_total_paise >= 0),
  created_at          TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX idx_sale_lines_sale ON sale_lines(sale_id);

-- -----------------------------------------------------------------------------
-- M07: Rentals, inspections, piece event log and care records
-- -----------------------------------------------------------------------------
CREATE TABLE rentals (
  id                      UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  booking_number          TEXT NOT NULL UNIQUE,
  customer_id             UUID NOT NULL REFERENCES customers(id),
  piece_id                UUID NOT NULL REFERENCES rental_pieces(id),
  status                  TEXT NOT NULL CHECK (status IN ('reserved', 'picked_up', 'returned', 'settled', 'cancelled')),
  scheduled_pickup_at     TIMESTAMPTZ NOT NULL,
  scheduled_return_at     TIMESTAMPTZ NOT NULL,
  cleaning_buffer_hours   INTEGER NOT NULL DEFAULT 24 CHECK (cleaning_buffer_hours >= 0),
  blocked_until_at        TIMESTAMPTZ NOT NULL,
  actual_pickup_at        TIMESTAMPTZ,
  actual_return_at        TIMESTAMPTZ,
  agreed_rental_fee_paise BIGINT NOT NULL CHECK (agreed_rental_fee_paise >= 0),
  tax_paise               BIGINT NOT NULL DEFAULT 0 CHECK (tax_paise >= 0),
  deposit_target_paise    BIGINT NOT NULL DEFAULT 0 CHECK (deposit_target_paise >= 0),
  payment_due_at          TIMESTAMPTZ,
  schedule_revision       INTEGER NOT NULL DEFAULT 1,
  notes                   TEXT NOT NULL DEFAULT '',
  created_at              TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_by              UUID NOT NULL REFERENCES staff(id),
  updated_at              TIMESTAMPTZ NOT NULL DEFAULT now(),
  version                 INTEGER NOT NULL DEFAULT 1,
  CHECK (scheduled_return_at > scheduled_pickup_at),
  CHECK (blocked_until_at >= scheduled_return_at),
  -- Atomic overlap prevention for active reservations using half-open intervals [pickup, blocked_until)
  EXCLUDE USING gist (
    piece_id WITH =,
    tstzrange(scheduled_pickup_at, blocked_until_at, '[)') WITH &&
  ) WHERE (status IN ('reserved', 'picked_up'))
);
CREATE INDEX idx_rentals_piece_pickup ON rentals(piece_id, actual_pickup_at);
CREATE INDEX idx_rentals_piece_sched ON rentals(piece_id, scheduled_pickup_at, blocked_until_at);
CREATE INDEX idx_rentals_status_due ON rentals(status, scheduled_return_at);

CREATE TABLE rental_inspections (
  id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  rental_id         UUID NOT NULL REFERENCES rentals(id),
  inspection_type   TEXT NOT NULL CHECK (inspection_type IN ('pickup', 'return')),
  condition_summary TEXT NOT NULL,
  accessories_json  JSONB NOT NULL DEFAULT '[]'::jsonb,
  damage_notes      TEXT NOT NULL DEFAULT '',
  photo_file_ids    UUID[] NOT NULL DEFAULT '{}'::uuid[],
  inspected_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_by        UUID NOT NULL REFERENCES staff(id)
);

CREATE TABLE rental_piece_events (
  id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  piece_id          UUID NOT NULL REFERENCES rental_pieces(id),
  rental_id         UUID REFERENCES rentals(id),
  event_type        TEXT NOT NULL CHECK (event_type IN (
                      'registered', 'reserved', 'rescheduled', 'cancelled',
                      'handover', 'handover_reversal', 'returned', 'inspected',
                      'care_started', 'care_completed', 'available', 'retired', 'note'
                    )),
  occurred_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  note              TEXT NOT NULL DEFAULT '',
  photo_file_ids    UUID[] NOT NULL DEFAULT '{}'::uuid[],
  reverses_event_id UUID REFERENCES rental_piece_events(id),
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_by        UUID NOT NULL REFERENCES staff(id)
);
-- Prevent duplicate handover counts for the same booking
CREATE UNIQUE INDEX uq_rental_piece_handover
  ON rental_piece_events(rental_id)
  WHERE event_type = 'handover';
CREATE INDEX idx_piece_events_piece_time ON rental_piece_events(piece_id, occurred_at);

CREATE TABLE piece_care_records (
  id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  piece_id            UUID NOT NULL REFERENCES rental_pieces(id),
  rental_id           UUID REFERENCES rentals(id),
  care_type           TEXT NOT NULL CHECK (care_type IN ('cleaning', 'repair')),
  state               TEXT NOT NULL CHECK (state IN ('in_progress', 'completed', 'cancelled')),
  started_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  expected_ready_at   TIMESTAMPTZ,
  completed_at        TIMESTAMPTZ,
  assigned_staff_id   UUID REFERENCES staff(id),
  schedule_revision   INTEGER NOT NULL DEFAULT 1,
  notes               TEXT NOT NULL DEFAULT '',
  created_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_by          UUID NOT NULL REFERENCES staff(id),
  updated_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  version             INTEGER NOT NULL DEFAULT 1
);
CREATE INDEX idx_care_records_piece ON piece_care_records(piece_id, state);

-- -----------------------------------------------------------------------------
-- M08: Custom tailoring orders
-- -----------------------------------------------------------------------------
CREATE TABLE custom_orders (
  id                    UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  order_number          TEXT NOT NULL UNIQUE,
  customer_id           UUID NOT NULL REFERENCES customers(id),
  product_id            UUID REFERENCES products(id),
  reference_file_id     UUID REFERENCES files(id),
  design_notes          TEXT NOT NULL DEFAULT '',
  stage                 TEXT NOT NULL CHECK (stage IN (
                          'confirmed', 'cutting', 'stitching', 'trial',
                          'alteration', 'ready', 'delivered', 'cancelled'
                        )),
  estimate_paise        BIGINT NOT NULL CHECK (estimate_paise >= 0),
  final_price_paise     BIGINT CHECK (final_price_paise IS NULL OR final_price_paise >= 0),
  tax_paise             BIGINT NOT NULL DEFAULT 0 CHECK (tax_paise >= 0),
  assigned_tailor_id    UUID REFERENCES staff(id),
  trial_due_at          TIMESTAMPTZ,
  delivery_due_at       TIMESTAMPTZ,
  payment_due_at        TIMESTAMPTZ,
  delivered_at          TIMESTAMPTZ,
  schedule_revision     INTEGER NOT NULL DEFAULT 1,
  created_at            TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_by            UUID NOT NULL REFERENCES staff(id),
  updated_at            TIMESTAMPTZ NOT NULL DEFAULT now(),
  version               INTEGER NOT NULL DEFAULT 1
);
CREATE INDEX idx_custom_orders_tailor ON custom_orders(assigned_tailor_id, stage);

CREATE TABLE order_measurements (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  custom_order_id UUID NOT NULL REFERENCES custom_orders(id) ON DELETE CASCADE,
  field_name      TEXT NOT NULL,
  value_decimal   NUMERIC(10, 2) NOT NULL CHECK (value_decimal >= 0),
  unit            TEXT NOT NULL CHECK (unit IN ('inch', 'cm')),
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (custom_order_id, field_name)
);

CREATE TABLE order_stage_history (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  custom_order_id UUID NOT NULL REFERENCES custom_orders(id),
  from_stage      TEXT,
  to_stage        TEXT NOT NULL,
  note            TEXT NOT NULL DEFAULT '',
  occurred_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_by      UUID NOT NULL REFERENCES staff(id)
);

CREATE TABLE material_issues (
  id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  custom_order_id   UUID NOT NULL REFERENCES custom_orders(id),
  material_id       UUID NOT NULL REFERENCES materials(id),
  quantity          NUMERIC(14, 4) NOT NULL CHECK (quantity > 0),
  unit              TEXT NOT NULL,
  stock_movement_id UUID NOT NULL UNIQUE REFERENCES stock_movements(id),
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_by        UUID NOT NULL REFERENCES staff(id)
);

-- -----------------------------------------------------------------------------
-- M05 Financial ledgers (charges, payments, allocations, deposits, adjustments)
-- -----------------------------------------------------------------------------
CREATE TABLE charges (
  id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  customer_id       UUID NOT NULL REFERENCES customers(id),
  sale_id           UUID REFERENCES sales(id),
  rental_id         UUID REFERENCES rentals(id),
  custom_order_id   UUID REFERENCES custom_orders(id),
  charge_category   TEXT NOT NULL CHECK (charge_category IN (
                      'retail_sale', 'rental_fee', 'rental_extra_damage', 'rental_extra_late',
                      'custom_order', 'tax', 'cancellation_fee', 'credit_reversal'
                    )),
  amount_paise      BIGINT NOT NULL, -- positive for charge, negative for linked credit/reversal
  description       TEXT NOT NULL,
  reverses_charge_id UUID REFERENCES charges(id),
  posted_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_by        UUID NOT NULL REFERENCES staff(id),
  CHECK ((sale_id IS NOT NULL)::int + (rental_id IS NOT NULL)::int + (custom_order_id IS NOT NULL)::int = 1)
);
CREATE INDEX idx_charges_customer ON charges(customer_id, posted_at);
CREATE INDEX idx_charges_rental ON charges(rental_id);

CREATE TABLE customer_payments (
  id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  customer_id       UUID NOT NULL REFERENCES customers(id),
  direction         TEXT NOT NULL CHECK (direction IN ('receipt', 'refund')),
  method            TEXT NOT NULL CHECK (method IN ('cash', 'upi', 'bank_other')),
  reference_text    TEXT NOT NULL DEFAULT '',
  amount_paise      BIGINT NOT NULL CHECK (amount_paise > 0),
  occurred_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  action_request_id UUID REFERENCES action_requests(id),
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_by        UUID NOT NULL REFERENCES staff(id)
);
CREATE INDEX idx_customer_payments_customer ON customer_payments(customer_id, occurred_at);

CREATE TABLE payment_allocations (
  id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  customer_payment_id UUID NOT NULL REFERENCES customer_payments(id),
  charge_id           UUID NOT NULL REFERENCES charges(id),
  amount_paise        BIGINT NOT NULL CHECK (amount_paise > 0),
  allocated_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_by          UUID NOT NULL REFERENCES staff(id)
);
CREATE INDEX idx_payment_alloc_charge ON payment_allocations(charge_id);
CREATE INDEX idx_payment_alloc_payment ON payment_allocations(customer_payment_id);

CREATE TABLE deposit_entries (
  id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  rental_id         UUID NOT NULL REFERENCES rentals(id),
  entry_type        TEXT NOT NULL CHECK (entry_type IN ('receipt', 'deduction', 'refund')),
  method            TEXT CHECK (method IN ('cash', 'upi', 'bank_other')),
  reference_text    TEXT NOT NULL DEFAULT '',
  amount_paise      BIGINT NOT NULL CHECK (amount_paise > 0),
  linked_charge_id  UUID REFERENCES charges(id),
  occurred_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_by        UUID NOT NULL REFERENCES staff(id),
  CHECK (entry_type <> 'deduction' OR linked_charge_id IS NOT NULL)
);
CREATE INDEX idx_deposit_entries_rental ON deposit_entries(rental_id);

CREATE TABLE adjustments (
  id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  sale_line_id      UUID REFERENCES sale_lines(id),
  rental_id         UUID REFERENCES rentals(id),
  custom_order_id   UUID REFERENCES custom_orders(id),
  returned_qty      NUMERIC(14, 4) CHECK (returned_qty IS NULL OR returned_qty >= 0),
  restocked_qty     NUMERIC(14, 4) CHECK (restocked_qty IS NULL OR restocked_qty >= 0),
  amount_paise      BIGINT NOT NULL CHECK (amount_paise >= 0),
  disposition       TEXT NOT NULL CHECK (disposition IN ('restock', 'damaged_no_restock', 'credit', 'refund', 'fee_waiver')),
  reason            TEXT NOT NULL,
  linked_charge_id  UUID REFERENCES charges(id),
  linked_payment_id UUID REFERENCES customer_payments(id),
  document_id       UUID REFERENCES documents(id),
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_by        UUID NOT NULL REFERENCES staff(id)
);

-- -----------------------------------------------------------------------------
-- M09: Suppliers, purchases, supplier payments and per-piece acquisition costs
-- -----------------------------------------------------------------------------
CREATE TABLE suppliers (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name        TEXT NOT NULL,
  phone       TEXT NOT NULL DEFAULT '',
  address     TEXT NOT NULL DEFAULT '',
  notes       TEXT NOT NULL DEFAULT '',
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_by  UUID REFERENCES staff(id),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  version     INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE purchases (
  id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  supplier_id         UUID NOT NULL REFERENCES suppliers(id),
  invoice_number      TEXT NOT NULL,
  invoice_date        DATE NOT NULL,
  subtotal_paise      BIGINT NOT NULL CHECK (subtotal_paise >= 0),
  extra_charges_paise BIGINT NOT NULL DEFAULT 0 CHECK (extra_charges_paise >= 0),
  tax_paise           BIGINT NOT NULL DEFAULT 0 CHECK (tax_paise >= 0),
  total_paise         BIGINT NOT NULL CHECK (total_paise >= 0),
  payment_due_at      TIMESTAMPTZ,
  schedule_revision   INTEGER NOT NULL DEFAULT 1,
  status              TEXT NOT NULL DEFAULT 'confirmed' CHECK (status IN ('confirmed', 'reversed')),
  created_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_by          UUID NOT NULL REFERENCES staff(id),
  UNIQUE (supplier_id, invoice_number)
);

CREATE TABLE purchase_lines (
  id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  purchase_id       UUID NOT NULL REFERENCES purchases(id) ON DELETE CASCADE,
  variant_id        UUID REFERENCES variants(id),
  material_id       UUID REFERENCES materials(id),
  description       TEXT NOT NULL,
  quantity          NUMERIC(14, 4) NOT NULL CHECK (quantity > 0),
  unit              TEXT NOT NULL,
  unit_cost_paise   BIGINT NOT NULL CHECK (unit_cost_paise >= 0),
  allocated_acq_charges_paise BIGINT NOT NULL DEFAULT 0 CHECK (allocated_acq_charges_paise >= 0),
  line_total_paise  BIGINT NOT NULL CHECK (line_total_paise >= 0),
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE supplier_payments (
  id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  supplier_id       UUID NOT NULL REFERENCES suppliers(id),
  method            TEXT NOT NULL CHECK (method IN ('cash', 'upi', 'bank_other')),
  reference_text    TEXT NOT NULL DEFAULT '',
  amount_paise      BIGINT NOT NULL CHECK (amount_paise > 0),
  occurred_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_by        UUID NOT NULL REFERENCES staff(id)
);

CREATE TABLE supplier_allocations (
  id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  supplier_payment_id UUID NOT NULL REFERENCES supplier_payments(id),
  purchase_id         UUID NOT NULL REFERENCES purchases(id),
  amount_paise        BIGINT NOT NULL CHECK (amount_paise > 0),
  created_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_by          UUID NOT NULL REFERENCES staff(id)
);

CREATE TABLE piece_acquisitions (
  id                        UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  piece_id                  UUID NOT NULL UNIQUE REFERENCES rental_pieces(id),
  source_type               TEXT NOT NULL CHECK (source_type IN ('purchase_line', 'opening_stock')),
  purchase_line_id          UUID REFERENCES purchase_lines(id),
  acquisition_date          DATE NOT NULL,
  allocated_cost_paise      BIGINT CHECK (allocated_cost_paise IS NULL OR allocated_cost_paise >= 0),
  cost_completeness         TEXT NOT NULL CHECK (cost_completeness IN ('complete', 'partial', 'unknown')),
  payment_allocation_status TEXT NOT NULL CHECK (payment_allocation_status IN (
                              'allocated', 'partially_allocated', 'unallocated', 'unknown', 'not_applicable'
                            )),
  notes                     TEXT NOT NULL DEFAULT '',
  created_at                TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_by                UUID NOT NULL REFERENCES staff(id),
  updated_at                TIMESTAMPTZ NOT NULL DEFAULT now(),
  version                   INTEGER NOT NULL DEFAULT 1,
  CHECK (source_type <> 'purchase_line' OR purchase_line_id IS NOT NULL)
);

CREATE TABLE piece_purchase_payment_allocations (
  id                      UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  supplier_allocation_id  UUID NOT NULL REFERENCES supplier_allocations(id),
  piece_acquisition_id    UUID NOT NULL REFERENCES piece_acquisitions(id),
  amount_paise            BIGINT NOT NULL CHECK (amount_paise > 0),
  allocation_basis        TEXT NOT NULL,
  created_at              TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_by              UUID NOT NULL REFERENCES staff(id)
);
CREATE INDEX idx_piece_pp_alloc_acq ON piece_purchase_payment_allocations(piece_acquisition_id);

-- -----------------------------------------------------------------------------
-- M10: Expenses and direct dress cost allocations (no duplicate expense!)
-- -----------------------------------------------------------------------------
CREATE TABLE expenses (
  id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  category            TEXT NOT NULL,
  expense_date        DATE NOT NULL,
  amount_paise        BIGINT NOT NULL CHECK (amount_paise > 0),
  method              TEXT NOT NULL CHECK (method IN ('cash', 'upi', 'bank_other')),
  reference_text      TEXT NOT NULL DEFAULT '',
  notes               TEXT NOT NULL DEFAULT '',
  proof_file_id       UUID REFERENCES files(id),
  reverses_expense_id UUID REFERENCES expenses(id),
  created_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_by          UUID NOT NULL REFERENCES staff(id)
);

CREATE TABLE piece_cost_allocations (
  id                    UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  piece_id              UUID NOT NULL REFERENCES rental_pieces(id),
  expense_id            UUID REFERENCES expenses(id),
  purchase_line_id      UUID REFERENCES purchase_lines(id),
  cost_category         TEXT NOT NULL CHECK (cost_category IN ('cleaning', 'repair', 'alteration', 'acquisition_extra', 'other_direct')),
  cost_date             DATE NOT NULL,
  amount_paise          BIGINT NOT NULL, -- negative for linked reversal
  reverses_allocation_id UUID REFERENCES piece_cost_allocations(id),
  notes                 TEXT NOT NULL DEFAULT '',
  created_at            TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_by            UUID NOT NULL REFERENCES staff(id),
  CHECK ((expense_id IS NOT NULL)::int + (purchase_line_id IS NOT NULL)::int = 1)
);
CREATE INDEX idx_piece_cost_alloc_piece ON piece_cost_allocations(piece_id, cost_date);

-- -----------------------------------------------------------------------------
-- M11: Owner dress review tasks (decisions only — never auto-reprice/retire)
-- -----------------------------------------------------------------------------
CREATE TABLE dress_review_tasks (
  id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  piece_id          UUID NOT NULL REFERENCES rental_pieces(id),
  reason            TEXT NOT NULL,
  period_label      TEXT NOT NULL DEFAULT '',
  evidence_snapshot JSONB NOT NULL DEFAULT '{}'::jsonb,
  assignee_staff_id UUID REFERENCES staff(id),
  decision          TEXT CHECK (decision IS NULL OR decision IN (
                      'promote', 'display_differently', 'reprice', 'repair', 'retire', 'keep_monitoring'
                    )),
  decision_notes    TEXT NOT NULL DEFAULT '',
  follow_up_date    DATE,
  state             TEXT NOT NULL DEFAULT 'open' CHECK (state IN ('open', 'reviewed', 'closed')),
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_by        UUID NOT NULL REFERENCES staff(id),
  updated_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  version           INTEGER NOT NULL DEFAULT 1
);

-- -----------------------------------------------------------------------------
-- M12: Append-only audit events
-- -----------------------------------------------------------------------------
CREATE TABLE audit_events (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  actor_id      UUID REFERENCES staff(id),
  module        TEXT NOT NULL,
  action        TEXT NOT NULL,
  source_table  TEXT NOT NULL,
  source_id     UUID,
  changes_json  JSONB NOT NULL DEFAULT '{}'::jsonb,
  occurred_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX idx_audit_source ON audit_events(source_table, source_id);
CREATE INDEX idx_audit_time ON audit_events(occurred_at DESC);

-- -----------------------------------------------------------------------------
-- M13: Transactional event outbox, scheduler, notifications & worker health
-- -----------------------------------------------------------------------------
CREATE TABLE event_outbox (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  event_key       TEXT NOT NULL UNIQUE,
  event_type      TEXT NOT NULL,
  source_table    TEXT NOT NULL,
  source_id       UUID NOT NULL,
  source_revision INTEGER NOT NULL DEFAULT 1,
  payload_json    JSONB NOT NULL DEFAULT '{}'::jsonb,
  occurred_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  publish_state   TEXT NOT NULL DEFAULT 'pending' CHECK (publish_state IN ('pending', 'published', 'failed')),
  attempt_count   INTEGER NOT NULL DEFAULT 0,
  next_retry_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_error      TEXT,
  published_at    TIMESTAMPTZ
);
CREATE INDEX idx_outbox_pending ON event_outbox(publish_state, next_retry_at)
  WHERE publish_state IN ('pending', 'failed');

CREATE TABLE notification_rules (
  id                    UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  event_type            TEXT NOT NULL UNIQUE,
  lead_time_minutes     INTEGER NOT NULL DEFAULT 0 CHECK (lead_time_minutes >= 0),
  recipient_roles       TEXT[] NOT NULL DEFAULT ARRAY['owner', 'counter']::text[],
  is_enabled            BOOLEAN NOT NULL DEFAULT TRUE,
  escalation_enabled    BOOLEAN NOT NULL DEFAULT FALSE,
  catch_up_policy       TEXT NOT NULL DEFAULT 'collapse_to_current'
                        CHECK (catch_up_policy IN ('collapse_to_current', 'deliver_all')),
  updated_at            TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_by            UUID REFERENCES staff(id)
);

CREATE TABLE scheduled_notifications (
  id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  dedupe_key        TEXT NOT NULL UNIQUE,
  rule_id           UUID REFERENCES notification_rules(id),
  event_type        TEXT NOT NULL,
  source_table      TEXT NOT NULL,
  source_id         UUID NOT NULL,
  source_revision   INTEGER NOT NULL DEFAULT 1,
  due_at            TIMESTAMPTZ NOT NULL,
  state             TEXT NOT NULL DEFAULT 'pending'
                    CHECK (state IN ('pending', 'processing', 'fired', 'superseded', 'failed')),
  attempt_count     INTEGER NOT NULL DEFAULT 0,
  lease_until       TIMESTAMPTZ,
  next_retry_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_error        TEXT,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at        TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX idx_sched_notif_due ON scheduled_notifications(state, due_at, next_retry_at)
  WHERE state IN ('pending', 'processing');
CREATE INDEX idx_sched_notif_source ON scheduled_notifications(source_table, source_id, source_revision);

CREATE TABLE notifications (
  id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  condition_key       TEXT NOT NULL, -- one active row per ongoing overdue/task condition
  event_type          TEXT NOT NULL,
  severity            TEXT NOT NULL CHECK (severity IN ('info', 'warning', 'urgent')),
  source_table        TEXT NOT NULL,
  source_id           UUID NOT NULL,
  source_revision     INTEGER NOT NULL DEFAULT 1,
  source_link         TEXT NOT NULL,
  summary_text        TEXT NOT NULL,
  due_at              TIMESTAMPTZ,
  state               TEXT NOT NULL DEFAULT 'active' CHECK (state IN ('active', 'resolved', 'superseded')),
  resolved_at         TIMESTAMPTZ,
  created_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at          TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX uq_notifications_active_condition
  ON notifications(condition_key)
  WHERE state = 'active';
CREATE INDEX idx_notifications_state_due ON notifications(state, due_at);

CREATE TABLE notification_recipients (
  id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  notification_id   UUID NOT NULL REFERENCES notifications(id) ON DELETE CASCADE,
  staff_id          UUID NOT NULL REFERENCES staff(id) ON DELETE CASCADE,
  read_at           TIMESTAMPTZ,
  snoozed_until     TIMESTAMPTZ,
  acknowledged_at   TIMESTAMPTZ,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (notification_id, staff_id)
);
CREATE INDEX idx_notif_recip_unread ON notification_recipients(staff_id, read_at)
  WHERE read_at IS NULL;

CREATE TABLE scheduler_runs (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  worker_name     TEXT NOT NULL,
  started_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  completed_at    TIMESTAMPTZ,
  watermark_at    TIMESTAMPTZ,
  health_status   TEXT NOT NULL CHECK (health_status IN ('running', 'ok', 'degraded', 'failed')),
  processed_count INTEGER NOT NULL DEFAULT 0,
  error_summary   TEXT
);
CREATE INDEX idx_scheduler_runs_latest ON scheduler_runs(worker_name, started_at DESC);
