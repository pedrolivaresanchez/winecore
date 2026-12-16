-- Marca de conciliación del ajuste manual. BOOLEAN DEFAULT en el ADD COLUMN
-- hace fallar la transacción de migrate.ts en la KB de Timbal.

ALTER TABLE inventory.stock_adjustment ADD COLUMN needs_reconciliation BOOLEAN;
UPDATE inventory.stock_adjustment SET needs_reconciliation = FALSE;
ALTER TABLE inventory.stock_adjustment ALTER COLUMN needs_reconciliation SET DEFAULT FALSE;
