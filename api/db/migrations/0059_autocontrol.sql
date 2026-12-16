-- WineCore · 0059_autocontrol · dialecto DuckDB (ADR 002).
-- Libro de autocontrol (plan de autocontrol / APPCC) tal como las hojas de papel.
-- Las tablas nacen vacías: no se migran vigilancias de 2022, dosificaciones de 2023,
-- limpiezas de junio ni controles de agua de 2025. Las anotaciones las hará quien opera.
-- Estos registros no mueven stock ni escriben en libros fiscales, SILICIE ni SISV.

CREATE TABLE hygiene.maintenance_check (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  checked_on    DATE NOT NULL,
  responsible   VARCHAR NOT NULL CHECK (length(responsible) BETWEEN 2 AND 120),
  signature     VARCHAR NOT NULL CHECK (length(signature) BETWEEN 2 AND 120),
  no_incidents  BOOLEAN NOT NULL,
  created_by    VARCHAR NOT NULL,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX maintenance_check_day_idx ON hygiene.maintenance_check (checked_on, id);

CREATE TABLE hygiene.maintenance_check_item (
  check_id   uuid NOT NULL REFERENCES hygiene.maintenance_check (id),
  item_code  VARCHAR NOT NULL CHECK (item_code IN (
               'floors_walls_ceilings','doors','potable_water','drains','electrical',
               'destemmer','presses','ferment_storage_tanks','bottler','capsuler',
               'corker','scales_thermometers','toilets')),
  result     VARCHAR NOT NULL CHECK (result IN ('si','no')),
  PRIMARY KEY (check_id, item_code)
);

CREATE TABLE hygiene.so2_dose (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  dosed_on      DATE NOT NULL,
  lot_code      VARCHAR NOT NULL CHECK (length(lot_code) BETWEEN 1 AND 80),
  product_name  VARCHAR NOT NULL CHECK (length(product_name) BETWEEN 1 AND 200),
  stage         VARCHAR NOT NULL CHECK (length(stage) BETWEEN 1 AND 80),
  so2_lot       VARCHAR NOT NULL CHECK (length(so2_lot) BETWEEN 1 AND 40),
  dose          VARCHAR NOT NULL CHECK (length(dose) BETWEEN 1 AND 40),
  signature     VARCHAR NOT NULL CHECK (length(signature) BETWEEN 2 AND 120),
  created_by    VARCHAR NOT NULL,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX so2_dose_day_idx ON hygiene.so2_dose (dosed_on, id);

CREATE TABLE hygiene.cleaning_week (
  id                        uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  week_start                DATE NOT NULL UNIQUE,
  execution_responsible     VARCHAR NOT NULL CHECK (length(execution_responsible) BETWEEN 2 AND 120),
  surveillance_responsible  VARCHAR NOT NULL CHECK (length(surveillance_responsible) BETWEEN 2 AND 120),
  no_incidents              BOOLEAN NOT NULL,
  created_by                VARCHAR NOT NULL,
  created_at                TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX cleaning_week_start_idx ON hygiene.cleaning_week (week_start, id);

CREATE TABLE hygiene.cleaning_week_closed (
  week_id    uuid NOT NULL REFERENCES hygiene.cleaning_week (id),
  day_index  INTEGER NOT NULL CHECK (day_index BETWEEN 0 AND 6),
  PRIMARY KEY (week_id, day_index)
);

CREATE TABLE hygiene.cleaning_week_mark (
  week_id    uuid NOT NULL REFERENCES hygiene.cleaning_week (id),
  area_code  VARCHAR NOT NULL CHECK (area_code IN (
               'bottling_floors','bottling_walls','bottling_ceilings','grape_reception',
               'press_floors','press_walls','press_ceilings','cellar_floors','cellar_walls',
               'cellar_ceilings','presses','filters','destemmer','ferment_tanks',
               'storage_tanks','bottler','hands_clothing','toilets')),
  day_index  INTEGER NOT NULL CHECK (day_index BETWEEN 0 AND 6),
  executed   BOOLEAN NOT NULL,
  watched    BOOLEAN NOT NULL,
  PRIMARY KEY (week_id, area_code, day_index),
  CHECK (executed OR watched)
);

CREATE TABLE hygiene.water_check (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  sampled_on      DATE NOT NULL,
  sampled_time    VARCHAR NOT NULL CHECK (sampled_time ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'),
  sampling_point  VARCHAR NOT NULL CHECK (length(sampling_point) BETWEEN 1 AND 120),
  crl_mg_l        DECIMAL(6,3) NOT NULL CHECK (crl_mg_l >= 0),
  organoleptic    VARCHAR NOT NULL CHECK (organoleptic IN ('C','NC')),
  responsible     VARCHAR NOT NULL CHECK (length(responsible) BETWEEN 2 AND 120),
  signature       VARCHAR NOT NULL CHECK (length(signature) BETWEEN 2 AND 120),
  created_by      VARCHAR NOT NULL,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX water_check_day_idx ON hygiene.water_check (sampled_on, id);

CREATE TABLE hygiene.corrective_incident (
  id                    uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  occurred_on           DATE NOT NULL,
  description           VARCHAR NOT NULL CHECK (length(description) BETWEEN 2 AND 2000),
  corrective_action     VARCHAR NOT NULL CHECK (length(corrective_action) BETWEEN 2 AND 2000),
  signature             VARCHAR NOT NULL CHECK (length(signature) BETWEEN 2 AND 120),
  maintenance_check_id  uuid REFERENCES hygiene.maintenance_check (id),
  cleaning_week_id      uuid REFERENCES hygiene.cleaning_week (id),
  created_by            VARCHAR NOT NULL,
  created_at            TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (maintenance_check_id IS NULL OR cleaning_week_id IS NULL)
);

CREATE INDEX corrective_incident_day_idx ON hygiene.corrective_incident (occurred_on, id);
