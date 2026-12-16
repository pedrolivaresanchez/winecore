-- Aviso de conciliación y la lista de ajustes pendientes.
-- fiscal_warning puede quedar vacío. La vista trata un NULL de needs_reconciliation como falso.

ALTER TABLE inventory.stock_adjustment ADD COLUMN fiscal_warning VARCHAR;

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
WHERE coalesce(needs_reconciliation, FALSE);
