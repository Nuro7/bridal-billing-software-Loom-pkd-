INSERT INTO notification_rules(event_type,lead_time_minutes,recipient_roles)
VALUES('customer_refund_due',0,ARRAY['owner']) ON CONFLICT(event_type) DO NOTHING;
