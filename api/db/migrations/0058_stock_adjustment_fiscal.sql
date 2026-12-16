-- Ajuste manual de existencias: el libro fiscal interno no bloquea un recuento físico.
-- fiscal_mode: auto, physical_only o post.
-- No envía nada a SILICIE, SISV ni AEAT.
--
-- La KB de Timbal rechaza ADD COLUMN ... DEFAULT dentro de la transacción de migrate.ts
-- (cambia current_transaction_invalidation_policy y la configuración está bloqueada).
-- DuckDB tampoco admite dos ALTER TABLE de la misma tabla en esa transacción si ya hay filas.
-- Cada columna va en su propio fichero, con el patrón de 0048: añadir, rellenar y después el DEFAULT.
-- El resto: 0060 (fiscal_effect), 0061 (needs_reconciliation) y 0062 (aviso y vista).

ALTER TABLE inventory.stock_adjustment ADD COLUMN fiscal_mode VARCHAR;
UPDATE inventory.stock_adjustment SET fiscal_mode = 'auto';
ALTER TABLE inventory.stock_adjustment ALTER COLUMN fiscal_mode SET DEFAULT 'auto';
