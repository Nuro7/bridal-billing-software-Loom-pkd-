-- One settlement view: a deposit deduction pays its linked charge without
-- inventing another cash receipt. Credits and refunds remain distinct entries.
CREATE VIEW charge_balances AS
SELECT c.*,
       COALESCE(p.net_paid, 0)::bigint AS cash_paid_paise,
       COALESCE(d.deducted, 0)::bigint AS deposit_paid_paise,
       (COALESCE(p.net_paid, 0) + COALESCE(d.deducted, 0))::bigint AS settled_paise,
       (c.amount_paise - COALESCE(p.net_paid, 0) - COALESCE(d.deducted, 0))::bigint AS balance_paise
FROM charges c
LEFT JOIN (
  SELECT a.charge_id, SUM(CASE WHEN p.direction='receipt' THEN a.amount_paise ELSE -a.amount_paise END) AS net_paid
  FROM payment_allocations a JOIN customer_payments p ON p.id=a.customer_payment_id
  GROUP BY a.charge_id
) p ON p.charge_id=c.id
LEFT JOIN (
  SELECT linked_charge_id, SUM(amount_paise) AS deducted
  FROM deposit_entries WHERE entry_type='deduction' GROUP BY linked_charge_id
) d ON d.linked_charge_id=c.id;

CREATE VIEW source_balances AS
SELECT customer_id, sale_id, rental_id, custom_order_id,
       SUM(amount_paise)::bigint AS charged_paise,
       SUM(settled_paise)::bigint AS settled_paise,
       GREATEST(SUM(balance_paise),0)::bigint AS due_paise,
       GREATEST(-SUM(balance_paise),0)::bigint AS credit_paise
FROM charge_balances
GROUP BY customer_id,sale_id,rental_id,custom_order_id;

INSERT INTO notification_rules(event_type,lead_time_minutes,recipient_roles)
VALUES
 ('pickup_missed',0,ARRAY['owner','counter']),
 ('return_approaching',1440,ARRAY['owner','counter']),
 ('care_deadline',1440,ARRAY['owner','counter']),
 ('booking_at_risk',1440,ARRAY['owner','counter']),
 ('customer_payment_due',1440,ARRAY['owner','counter']),
 ('custom_trial',1440,ARRAY['owner','counter','tailor']),
 ('custom_delivery',1440,ARRAY['owner','counter','tailor']),
 ('dress_review',0,ARRAY['owner'])
ON CONFLICT(event_type) DO NOTHING;

CREATE INDEX idx_rentals_actual_pickup ON rentals(piece_id,actual_pickup_at);
CREATE INDEX idx_notifications_source ON notifications(source_table,source_id,state);
