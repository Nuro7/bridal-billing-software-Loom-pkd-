-- Imported/seeded rows can already contain a concrete actual pickup timestamp.
-- Preserve that recorded fact in the event ledger rather than displaying zero uses.
INSERT INTO rental_piece_events(piece_id,rental_id,event_type,occurred_at,note,created_by)
SELECT piece_id,id,'handover',actual_pickup_at,'Recovered from existing actual pickup record',created_by
FROM rentals r WHERE actual_pickup_at IS NOT NULL
AND NOT EXISTS(SELECT 1 FROM rental_piece_events e WHERE e.rental_id=r.id AND e.event_type='handover')
ON CONFLICT(rental_id) WHERE event_type='handover' DO NOTHING;
