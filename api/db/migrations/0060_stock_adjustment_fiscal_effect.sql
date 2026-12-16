-- Efecto fiscal del ajuste manual. Mismo límite de Timbal que 0048 y 0058:
-- una sola columna nueva por transacción, sin DEFAULT en el ADD COLUMN.
-- fiscal_effect: none, posted, skipped o posted_negative.

ALTER TABLE inventory.stock_adjustment ADD COLUMN fiscal_effect VARCHAR;
UPDATE inventory.stock_adjustment SET fiscal_effect = 'none';
ALTER TABLE inventory.stock_adjustment ALTER COLUMN fiscal_effect SET DEFAULT 'none';

UPDATE inventory.stock_adjustment
SET fiscal_effect = 'posted'
WHERE id IN (
  SELECT source_id
  FROM inventory.fiscal_move
  WHERE source_table = 'inventory.stock_adjustment'
);
