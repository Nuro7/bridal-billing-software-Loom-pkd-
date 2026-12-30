-- Operational books are projected from the same immutable events as receipts.
-- No duplicate money records or retrospective updates to existing transactions.
CREATE TABLE finance_journals (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  journal_date DATE NOT NULL,
  description TEXT NOT NULL,
  created_by UUID NOT NULL REFERENCES staff(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE finance_journal_lines (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  journal_id UUID NOT NULL REFERENCES finance_journals(id),
  account_code TEXT NOT NULL CHECK (account_code IN ('1010','1020','1030','3100','5100')),
  debit_paise BIGINT NOT NULL DEFAULT 0 CHECK (debit_paise>=0),
  credit_paise BIGINT NOT NULL DEFAULT 0 CHECK (credit_paise>=0),
  CHECK ((debit_paise>0 AND credit_paise=0) OR (credit_paise>0 AND debit_paise=0))
);
CREATE INDEX finance_journal_date ON finance_journals(journal_date);

CREATE VIEW finance_charge_parts AS
SELECT c.*, COALESCE(r.booking_number,o.order_number,d.document_number,'Charge') AS reference,
  cu.full_name AS party_name,
  CASE WHEN c.sale_id IS NOT NULL THEN 'retail' WHEN c.rental_id IS NOT NULL THEN 'rental' ELSE 'tailoring' END AS service,
  CASE WHEN c.sale_id IS NOT NULL THEN round(c.amount_paise::numeric*COALESCE(s.tax_paise,0)/NULLIF(s.total_paise,0))::bigint
       WHEN c.charge_category='tax' OR orig.charge_category='tax' THEN c.amount_paise ELSE 0 END AS tax_component,
  COALESCE(r.actual_pickup_at,o.delivered_at) AS performed_at,
  CASE WHEN r.status='cancelled' THEN (SELECT MIN(occurred_at) FROM rental_piece_events e WHERE e.rental_id=r.id AND e.event_type='cancelled')
       WHEN o.stage='cancelled' THEN (SELECT MIN(occurred_at) FROM order_stage_history h WHERE h.custom_order_id=o.id AND h.to_stage='cancelled') END AS cancelled_at,
  COALESCE(orig.charge_category,c.charge_category) AS effective_category
FROM charges c JOIN customers cu ON cu.id=c.customer_id
LEFT JOIN charges orig ON orig.id=c.reverses_charge_id
LEFT JOIN sales s ON s.id=c.sale_id LEFT JOIN documents d ON d.id=s.document_id
LEFT JOIN rentals r ON r.id=c.rental_id LEFT JOIN custom_orders o ON o.id=c.custom_order_id;

CREATE VIEW finance_pairs AS
WITH charge_events AS (
 SELECT 'charge:'||id AS event_id,posted_at AS occurred_at,reference,description,customer_id AS party_id,party_name,'customer'::text AS party_type,
 '1100'::text AS debit_account,
 CASE WHEN service='retail' THEN '4100'
      WHEN effective_category IN ('rental_extra_damage','rental_extra_late','cancellation_fee') THEN '4400'
      WHEN performed_at IS NOT NULL AND posted_at>performed_at THEN CASE WHEN service='rental' THEN '4200' ELSE '4300' END
      ELSE CASE WHEN service='rental' THEN '2300' ELSE '2310' END END AS credit_account,
 (amount_paise-COALESCE(tax_component,0))::bigint AS amount_paise,service AS source_type,COALESCE(sale_id,rental_id,custom_order_id) AS source_id
 FROM finance_charge_parts
 UNION ALL SELECT 'tax:'||id,posted_at,reference,'Tax: '||description,customer_id,party_name,'customer','1100','2400',tax_component,service,COALESCE(sale_id,rental_id,custom_order_id)
 FROM finance_charge_parts WHERE tax_component<>0
), recognition AS (
 SELECT 'earned:'||COALESCE(rental_id,custom_order_id)::text AS event_id, COALESCE(performed_at,cancelled_at) AS occurred_at,reference,
 CASE WHEN performed_at IS NOT NULL THEN 'Service completed' ELSE 'Approved cancellation balance' END AS description,
 customer_id AS party_id,party_name,'customer'::text AS party_type,
 CASE WHEN service='rental' THEN '2300' ELSE '2310' END AS debit_account,
 CASE WHEN performed_at IS NULL THEN '4400' WHEN service='rental' THEN '4200' ELSE '4300' END AS credit_account,
 SUM(amount_paise-COALESCE(tax_component,0))::bigint AS amount_paise,service AS source_type,COALESCE(rental_id,custom_order_id) AS source_id
 FROM finance_charge_parts WHERE service<>'retail' AND COALESCE(performed_at,cancelled_at) IS NOT NULL
 AND posted_at<=COALESCE(performed_at,cancelled_at)
 AND effective_category NOT IN ('rental_extra_damage','rental_extra_late','cancellation_fee')
 GROUP BY rental_id,custom_order_id,performed_at,cancelled_at,reference,customer_id,party_name,service
)
SELECT * FROM charge_events WHERE amount_paise<>0
UNION ALL SELECT * FROM recognition WHERE amount_paise<>0
UNION ALL SELECT 'payment:'||p.id,p.occurred_at,COALESCE(NULLIF(p.reference_text,''),'PAY-'||left(p.id::text,8)),
 CASE WHEN p.direction='receipt' THEN 'Customer payment' ELSE 'Customer refund' END,p.customer_id,c.full_name,'customer',
 CASE p.method WHEN 'cash' THEN '1010' WHEN 'upi' THEN '1020' ELSE '1030' END,'1100',
 CASE WHEN p.direction='receipt' THEN p.amount_paise ELSE -p.amount_paise END,'payment',p.id
 FROM customer_payments p JOIN customers c ON c.id=p.customer_id
UNION ALL SELECT 'deposit:'||e.id,e.occurred_at,r.booking_number,'Rental deposit '||e.entry_type,r.customer_id,c.full_name,'customer',
 CASE WHEN e.entry_type='deduction' THEN '2200' ELSE CASE e.method WHEN 'cash' THEN '1010' WHEN 'upi' THEN '1020' ELSE '1030' END END,
 CASE WHEN e.entry_type='deduction' THEN '1100' ELSE '2200' END,
 CASE WHEN e.entry_type='refund' THEN -e.amount_paise ELSE e.amount_paise END,'deposit',r.id
 FROM deposit_entries e JOIN rentals r ON r.id=e.rental_id JOIN customers c ON c.id=r.customer_id
UNION ALL SELECT 'purchase:'||p.id,(p.invoice_date::timestamp AT TIME ZONE b.timezone),p.invoice_number,'Stock purchase',p.supplier_id,s.name,'supplier','1500','2100',p.total_paise,'purchase',p.id
 FROM purchases p JOIN suppliers s ON s.id=p.supplier_id CROSS JOIN business_settings b WHERE b.id=1
UNION ALL SELECT 'supplier-payment:'||p.id,p.occurred_at,COALESCE(NULLIF(p.reference_text,''),'SP-'||left(p.id::text,8)),'Supplier payment',p.supplier_id,s.name,'supplier','2100',
 CASE p.method WHEN 'cash' THEN '1010' WHEN 'upi' THEN '1020' ELSE '1030' END,p.amount_paise,'supplier_payment',p.id
 FROM supplier_payments p JOIN suppliers s ON s.id=p.supplier_id
UNION ALL SELECT 'expense:'||e.id,(e.expense_date::timestamp AT TIME ZONE b.timezone),e.category,e.notes,NULL::uuid,NULL::text,NULL::text,'5100',
 CASE e.method WHEN 'cash' THEN '1010' WHEN 'upi' THEN '1020' ELSE '1030' END,
 CASE WHEN e.reverses_expense_id IS NULL THEN e.amount_paise ELSE -e.amount_paise END,'expense',e.id
 FROM expenses e CROSS JOIN business_settings b WHERE b.id=1;

CREATE VIEW finance_ledger AS
SELECT event_id||':D' AS line_id,event_id,occurred_at,reference,description,party_id,party_name,party_type,
 debit_account AS account_code,GREATEST(amount_paise,0)::bigint AS debit_paise,GREATEST(-amount_paise,0)::bigint AS credit_paise,source_type,source_id FROM finance_pairs
UNION ALL SELECT event_id||':C',event_id,occurred_at,reference,description,party_id,party_name,party_type,
 credit_account,GREATEST(-amount_paise,0)::bigint,GREATEST(amount_paise,0)::bigint,source_type,source_id FROM finance_pairs
UNION ALL SELECT 'journal:'||l.id,'journal:'||j.id,(j.journal_date::timestamp AT TIME ZONE b.timezone),'JRN-'||left(j.id::text,8),j.description,NULL::uuid,NULL::text,NULL::text,
 l.account_code,l.debit_paise,l.credit_paise,'journal',j.id FROM finance_journal_lines l JOIN finance_journals j ON j.id=l.journal_id CROSS JOIN business_settings b WHERE b.id=1;

