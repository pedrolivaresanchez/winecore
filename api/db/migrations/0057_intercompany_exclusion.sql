-- WineCore · 0057_intercompany_exclusion · dialecto DuckDB (ADR 002).
-- El cierre borra las líneas provisionales y vuelve a escribir el mes.
-- Una exclusión manual (con motivo) tiene que sobrevivir a ese recálculo
-- y quedar fuera de la factura.

ALTER TABLE billing.intercompany_settlement_line ADD COLUMN excluded BOOLEAN DEFAULT FALSE;
ALTER TABLE billing.intercompany_settlement_line ADD COLUMN exclusion_reason VARCHAR;

CREATE TABLE billing.intercompany_settlement_exclusion (
  settlement_id UUID NOT NULL REFERENCES billing.intercompany_settlement(id),
  source_table VARCHAR NOT NULL,
  source_id UUID NOT NULL,
  reason VARCHAR NOT NULL,
  created_by VARCHAR NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (settlement_id, source_table, source_id)
);
