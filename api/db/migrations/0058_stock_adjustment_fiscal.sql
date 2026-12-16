-- Ajuste manual de existencias: el libro fiscal interno no bloquea un recuento físico.
-- fiscal_effect: none (no había efecto), posted (regularización anotada),
-- skipped (no se anotó; hay que conciliar), posted_negative (se anotó con saldo negativo).
-- No envía nada a SILICIE, SISV ni AEAT. DuckDB 1.5 no admite ADD CONSTRAINT.

ALTER TABLE inventory.stock_adjustment ADD COLUMN fiscal_mode VARCHAR DEFAULT 'auto';
ALTER TABLE inventory.stock_adjustment ADD COLUMN fiscal_effect VARCHAR DEFAULT 'none';
ALTER TABLE inventory.stock_adjustment ADD COLUMN needs_reconciliation BOOLEAN DEFAULT FALSE;
ALTER TABLE inventory.stock_adjustment ADD COLUMN fiscal_warning VARCHAR;

UPDATE inventory.stock_adjustment
SET fiscal_effect = 'posted'
WHERE id IN (
  SELECT source_id
  FROM inventory.fiscal_move
  WHERE source_table = 'inventory.stock_adjustment'
);

CREATE VIEW inventory.v_fiscal_reconciliation AS
SELECT
  id,
  occurred_at,
  location_id,
  owner_entity_id,
  lot_id,
  product_id,
  product_state,
  qty_units,
  volume_ml,
  reason,
  fiscal_mode,
  fiscal_effect,
  fiscal_warning,
  created_by,
  created_at
FROM inventory.stock_adjustment
WHERE needs_reconciliation;
