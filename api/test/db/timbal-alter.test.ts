import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'bun:test';
import { DuckDBInstance } from '@duckdb/node-api';

const migrations = join(import.meta.dir, '../../db/migrations');
const columnFiles = [
  '0058_stock_adjustment_fiscal.sql',
  '0060_stock_adjustment_fiscal_effect.sql',
  '0061_stock_adjustment_needs_reconciliation.sql',
  '0062_stock_adjustment_fiscal_warning.sql',
] as const;

function alterAdds(sql: string): string[] {
  return sql
    .split(';')
    .map((statement) => statement.replace(/--[^\n]*/g, ' ').replace(/\s+/g, ' ').trim())
    .filter((statement) => /alter\s+table/i.test(statement) && /add\s+column/i.test(statement));
}

function bodyOf(file: string): string {
  return readFileSync(join(migrations, file), 'utf8').trim().replace(/;+\s*$/u, '');
}

const fixture = `
  CREATE SCHEMA inventory;
  CREATE TABLE inventory.stock_adjustment (
    id uuid PRIMARY KEY,
    occurred_at TIMESTAMPTZ NOT NULL,
    location_id uuid NOT NULL,
    owner_entity_id uuid NOT NULL,
    lot_id uuid,
    product_id uuid NOT NULL,
    product_state VARCHAR NOT NULL,
    qty_units INTEGER NOT NULL,
    volume_ml BIGINT NOT NULL,
    reason VARCHAR NOT NULL,
    created_by VARCHAR NOT NULL,
    created_at TIMESTAMPTZ NOT NULL
  );
  CREATE TABLE inventory.fiscal_move (
    source_table VARCHAR,
    source_id uuid
  );
  INSERT INTO inventory.stock_adjustment VALUES (
    '019a1000-0000-7000-8000-000000000001', now(),
    '019a1000-0000-7000-8000-000000000002',
    '019a1000-0000-7000-8000-000000000003',
    NULL,
    '019a1000-0000-7000-8000-000000000004',
    'packaged_labeled', 1, 750, 'ya había', 'test', now()
  );
  INSERT INTO inventory.fiscal_move VALUES (
    'inventory.stock_adjustment', '019a1000-0000-7000-8000-000000000001'
  );
  SET lock_configuration = true;
`;

describe('columnas nuevas en la KB de Timbal', () => {
  it('0058 a 0062 y 0059 no añaden una columna con DEFAULT ni NOT NULL en la misma sentencia', () => {
    for (const file of [...columnFiles, '0059_autocontrol.sql']) {
      for (const statement of alterAdds(readFileSync(join(migrations, file), 'utf8'))) {
        expect(statement).not.toMatch(/\bdefault\b/i);
        expect(statement).not.toMatch(/\bnot\s+null\b/i);
      }
    }
  });

  it('con la configuración bloqueada, un DEFAULT en el ADD COLUMN falla y cada fichero aplica una sola columna', async () => {
    const rejected = await DuckDBInstance.create(':memory:');
    const failing = await rejected.connect();
    await failing.run(fixture);
    await expect(failing.runAndReadAll(`
      BEGIN TRANSACTION;
      ALTER TABLE inventory.stock_adjustment ADD COLUMN needs_reconciliation BOOLEAN DEFAULT FALSE;
      COMMIT;
    `)).rejects.toThrow(/current_transaction_invalidation_policy/);

    const crowded = await DuckDBInstance.create(':memory:');
    const twice = await crowded.connect();
    await twice.run(fixture);
    await expect(twice.runAndReadAll(`
      BEGIN TRANSACTION;
      ALTER TABLE inventory.stock_adjustment ADD COLUMN fiscal_mode VARCHAR;
      UPDATE inventory.stock_adjustment SET fiscal_mode = 'auto';
      ALTER TABLE inventory.stock_adjustment ALTER COLUMN fiscal_mode SET DEFAULT 'auto';
      ALTER TABLE inventory.stock_adjustment ADD COLUMN fiscal_effect VARCHAR;
      UPDATE inventory.stock_adjustment SET fiscal_effect = 'none';
      COMMIT;
    `)).rejects.toThrow(/another transaction has altered this table/);

    const db = await DuckDBInstance.create(':memory:');
    const connection = await db.connect();
    await connection.run(fixture);
    for (const file of columnFiles) {
      await connection.runAndReadAll(`BEGIN TRANSACTION;\n${bodyOf(file)};\nCOMMIT;`);
    }
    await connection.run(`
      INSERT INTO inventory.stock_adjustment (
        id, occurred_at, location_id, owner_entity_id, product_id, product_state,
        qty_units, volume_ml, reason, created_by, created_at
      ) VALUES (
        '019a1000-0000-7000-8000-000000000005', now(),
        '019a1000-0000-7000-8000-000000000002',
        '019a1000-0000-7000-8000-000000000003',
        '019a1000-0000-7000-8000-000000000004',
        'packaged_labeled', 1, 750, 'nueva', 'test', now()
      )
    `);
    const rows = (await connection.runAndReadAll(`
      SELECT id::VARCHAR AS id, fiscal_mode, fiscal_effect, needs_reconciliation
      FROM inventory.stock_adjustment
      ORDER BY id
    `)).getRowObjectsJson();
    expect(rows[0]).toMatchObject({ fiscal_mode: 'auto', fiscal_effect: 'posted', needs_reconciliation: false });
    expect(rows[1]).toMatchObject({ fiscal_mode: 'auto', fiscal_effect: 'none', needs_reconciliation: false });
    const listed = (await connection.runAndReadAll(`
      SELECT count(*)::INTEGER AS n FROM inventory.v_fiscal_reconciliation
    `)).getRowObjectsJson();
    expect(listed[0]?.n).toBe(0);
  });
});
