-- Ajuste manual de existencias. El libro físico (y el fiscal, si la ubicación
-- está en un depósito fiscal) apunta aquí. No regulariza el resto del mayor.

CREATE TABLE inventory.stock_adjustment (
  id               uuid PRIMARY KEY,
  occurred_at      TIMESTAMPTZ NOT NULL,
  location_id      uuid NOT NULL,
  owner_entity_id  uuid NOT NULL,
  lot_id           uuid,
  product_id       uuid NOT NULL,
  product_state    VARCHAR NOT NULL,
  qty_units        integer NOT NULL,
  volume_ml        bigint NOT NULL,
  reason           VARCHAR NOT NULL CHECK (length(reason) BETWEEN 3 AND 500),
  created_by       VARCHAR NOT NULL,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (qty_units <> 0)
);
