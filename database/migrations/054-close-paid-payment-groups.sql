-- Repair 054: run on the intended schema AFTER backup, with backend stopped.
-- Requires migration 053. No schema changes; safe to rerun.
-- Only ACTIVE, non-empty groups whose EVERY member invoice is PAID are closed.
-- CANCELLED groups and partially paid groups are untouched; no receipt or amount is changed.
UPDATE payment_group g
SET g.status = 'CLOSED'
WHERE g.status = 'ACTIVE'
  AND EXISTS (SELECT 1 FROM payment_group_member m WHERE m.group_id = g.id)
  AND NOT EXISTS (
    SELECT 1 FROM payment_group_member m
    LEFT JOIN invoice i ON i.id = m.invoice_id
    WHERE m.group_id = g.id AND (i.id IS NULL OR i.status IS NULL OR i.status <> 'PAID')
  );
