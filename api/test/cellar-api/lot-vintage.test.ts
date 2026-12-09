import { afterEach, describe, expect, it, setSystemTime } from 'bun:test';
import { newId } from '../../src/core/ids';
import { sql } from '../../src/core/db/sql';
import { createTestApp } from '../helpers';
import { call, entityId } from './fixtures';

async function seedLot(ctx: Awaited<ReturnType<typeof createTestApp>>) {
  const po = await entityId(ctx);
  const locationId = newId();
  const wineId = newId();
  const productId = newId();
  const lotId = newId();
  const moveId = newId();
  await ctx.writer.withWrite({ type: 'system', id: 'lot-vintage', requestId: newId() }, async (tx) => {
    tx.write(sql`
      INSERT INTO inventory.location (id, code, name, kind, controlling_entity_id)
      VALUES (CAST(${locationId} AS UUID), 'BOD', 'Bodega', 'cellar', CAST(${po} AS UUID))
    `);
    tx.write(sql`INSERT INTO catalog.wine (id, code, name, color) VALUES (CAST(${wineId} AS UUID), 'VIRGINIAS', 'Las Virginias', 'red')`);
    tx.write(sql`
      INSERT INTO catalog.product (id, sku, name, kind, wine_id, unit, for_sale, is_active)
      VALUES (CAST(${productId} AS UUID), 'LAS-VIRGINIAS', 'Las Virginias 2024', 'wine', CAST(${wineId} AS UUID), 'ud', TRUE, TRUE)
    `);
    tx.write(sql`
      INSERT INTO inventory.lot (id, producer_entity_id, code, kind, wine_id, vintage, is_organic, origin)
      VALUES (CAST(${lotId} AS UUID), CAST(${po} AS UUID), 'EB2025V', 'bottled', CAST(${wineId} AS UUID), 2025, TRUE, 'opening_count')
    `);
    tx.write(sql`
      INSERT INTO inventory.stock_move (
        id, occurred_at, move_type, location_id, owner_entity_id, lot_id, product_id, product_state,
        qty_units, volume_ml, mass_g, source_table, source_id, created_by
      ) VALUES (
        CAST(${moveId} AS UUID), TIMESTAMPTZ '2026-11-09 11:00:00+01', 'opening',
        CAST(${locationId} AS UUID), CAST(${po} AS UUID), CAST(${lotId} AS UUID), CAST(${productId} AS UUID),
        'packaged_labeled', 725, 543750, 0, 'inventory.inventory_count', CAST(${newId()} AS UUID), 'lot-vintage'
      )
    `);
  });
  return { wineId, lotId, moveId };
}

async function stockOf(ctx: Awaited<ReturnType<typeof createTestApp>>, moveId: string) {
  const rows = await ctx.writer.read<{ id: string; lot_id: string; qty: string; volume: string }>(sql`
    SELECT id::VARCHAR AS id, lot_id::VARCHAR AS lot_id, qty_units::VARCHAR AS qty, volume_ml::VARCHAR AS volume
    FROM inventory.stock_move WHERE id = CAST(${moveId} AS UUID)
  `);
  return rows[0];
}

async function mcp(ctx: Awaited<ReturnType<typeof createTestApp>>, name: string, args: unknown) {
  const response = await ctx.app.handle(new Request('http://localhost/m2m/mcp', {
    method: 'POST',
    headers: { accept: 'application/json, text/event-stream', 'content-type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }),
  }));
  const body = await response.json() as { result?: { isError?: boolean; content?: { type: string; text: string }[] } };
  if (!body.result) throw new Error(`${name}: ${response.status} ${JSON.stringify(body)}`);
  const block = body.result.content?.[0];
  const data = block?.type === 'text' ? JSON.parse(block.text) as Record<string, unknown> : {};
  return { error: body.result.isError === true, data };
}

describe('corrección de la añada de un lote (prueba hasta el 31-12-2026)', () => {
  afterEach(() => setSystemTime());

  it('cambia solo la añada: el código, el vino y el stock no se tocan', async () => {
    setSystemTime(new Date('2026-12-09T19:00:00+01:00'));
    const ctx = await createTestApp();
    try {
      const { wineId, moveId } = await seedLot(ctx);
      const before = await stockOf(ctx, moveId);
      const fixed = await call(ctx, 'PATCH', '/v1/lots/EB2025V/vintage', { vintage: 2024 }, 'bodega@winecore.test');
      expect(fixed.status, JSON.stringify(fixed.body)).toBe(200);
      expect(fixed.body.vintage).toBe(2024);
      expect(fixed.body.code).toBe('EB2025V');
      expect(String(fixed.body.wine_id).toLowerCase()).toBe(wineId.toLowerCase());
      const positions = fixed.body.positions as { qty_units: number }[];
      expect(positions.reduce((sum, p) => sum + Number(p.qty_units), 0)).toBe(725);
      expect(await stockOf(ctx, moveId)).toEqual(before);
      const fiscal = await ctx.writer.read<{ n: string }>(sql`SELECT count(*)::VARCHAR AS n FROM inventory.fiscal_move`);
      expect(fiscal[0]?.n).toBe('0');
      const audit = await ctx.writer.read<{ reason: string; before_data: string; after_data: string }>(sql`
        SELECT reason, before_data::VARCHAR AS before_data, after_data::VARCHAR AS after_data
        FROM audit.audit_log WHERE table_name = 'inventory.lot' AND action = 'UPDATE'
      `);
      expect(audit).toHaveLength(1);
      expect(audit[0]?.reason).toContain('añada');
      const prior = JSON.parse(String(audit[0]?.before_data)) as { vintage: number; code: string; wine_id: string };
      const next = JSON.parse(String(audit[0]?.after_data)) as { vintage: number; code: string; wine_id: string };
      expect(prior).toMatchObject({ vintage: 2025, code: 'EB2025V' });
      expect(next).toMatchObject({ vintage: 2024, code: 'EB2025V', wine_id: prior.wine_id });
    } finally {
      await ctx.close();
    }
  });

  it('no escribe auditoría si la añada ya es esa', async () => {
    setSystemTime(new Date('2026-12-09T19:00:00+01:00'));
    const ctx = await createTestApp();
    try {
      await seedLot(ctx);
      const fixed = await call(ctx, 'PATCH', '/v1/lots/EB2025V/vintage', { vintage: 2025 }, 'bodega@winecore.test');
      expect(fixed.status).toBe(200);
      expect(fixed.body.vintage).toBe(2025);
      const audit = await ctx.writer.read<{ n: string }>(sql`
        SELECT count(*)::VARCHAR AS n FROM audit.audit_log
        WHERE table_name = 'inventory.lot' AND action = 'UPDATE'
      `);
      expect(audit[0]?.n).toBe('0');
    } finally {
      await ctx.close();
    }
  });

  it('exige una añada, rechaza otro campo y un año que no valga', async () => {
    setSystemTime(new Date('2026-12-09T19:00:00+01:00'));
    const ctx = await createTestApp();
    try {
      const { moveId } = await seedLot(ctx);
      const before = await stockOf(ctx, moveId);
      const missing = await call(ctx, 'PATCH', '/v1/lots/EB2025V/vintage', {}, 'bodega@winecore.test');
      expect(missing.status).toBe(422);
      const bad = await call(ctx, 'PATCH', '/v1/lots/EB2025V/vintage', { vintage: 'abc' }, 'bodega@winecore.test');
      expect(bad.status).toBe(422);
      const extra = await call(ctx, 'PATCH', '/v1/lots/EB2025V/vintage', { vintage: 2024, product_id: null }, 'bodega@winecore.test');
      expect(extra.status).toBe(422);
      expect(JSON.stringify(extra.body)).toContain('solo cambia la añada');
      const lot = await call(ctx, 'GET', '/v1/lots/EB2025V', undefined, 'bodega@winecore.test');
      expect(lot.body.vintage).toBe(2025);
      expect(lot.body.wine_id).toBeTruthy();
      expect(await stockOf(ctx, moveId)).toEqual(before);
    } finally {
      await ctx.close();
    }
  });

  it('desde el 1-1-2027 ya no se puede y el lote no cambia', async () => {
    setSystemTime(new Date('2027-01-01T09:00:00+01:00'));
    const ctx = await createTestApp();
    try {
      await seedLot(ctx);
      const closed = await call(ctx, 'PATCH', '/v1/lots/EB2025V/vintage', { vintage: 2024 }, 'bodega@winecore.test');
      expect(closed.status).toBe(422);
      expect(JSON.stringify(closed.body)).toContain('31-12-2026');
      const lot = await call(ctx, 'GET', '/v1/lots/EB2025V', undefined, 'bodega@winecore.test');
      expect(lot.body.vintage).toBe(2025);
      const audit = await ctx.writer.read<{ n: string }>(sql`
        SELECT count(*)::VARCHAR AS n FROM audit.audit_log
        WHERE table_name = 'inventory.lot' AND action = 'UPDATE'
      `);
      expect(audit[0]?.n).toBe('0');
    } finally {
      await ctx.close();
    }
  });

  it('la herramienta MCP prepara y confirma solo el cambio de añada', async () => {
    setSystemTime(new Date('2026-12-09T19:00:00+01:00'));
    const ctx = await createTestApp({ mcpRatePerMinute: 1000 });
    try {
      const { wineId, moveId } = await seedLot(ctx);
      const before = await stockOf(ctx, moveId);
      const prepared = await mcp(ctx, 'cellar_lot_vintage_correct_prepare', { code: 'EB2025V', vintage: 2024 });
      expect(prepared.error, JSON.stringify(prepared.data)).toBe(false);
      expect(String(prepared.data.summary_es)).toContain('EB2025V');
      expect(String(prepared.data.summary_es)).toContain('2024');
      const committed = await mcp(ctx, 'cellar_lot_vintage_correct_commit', {
        confirmation_token: prepared.data.confirmation_token,
      });
      expect(committed.error, JSON.stringify(committed.data)).toBe(false);
      expect(committed.data.vintage).toBe(2024);
      expect(committed.data.code).toBe('EB2025V');
      expect(String(committed.data.wine_id).toLowerCase()).toBe(wineId.toLowerCase());
      expect(await stockOf(ctx, moveId)).toEqual(before);
    } finally {
      await ctx.close();
    }
  });

  it('el 31-12-2026 a las 23:30 UTC ya es el día siguiente en Madrid', async () => {
    setSystemTime(new Date('2026-12-31T23:30:00Z'));
    const ctx = await createTestApp();
    try {
      await seedLot(ctx);
      const closed = await call(ctx, 'PATCH', '/v1/lots/EB2025V/vintage', { vintage: 2024 }, 'bodega@winecore.test');
      expect(closed.status).toBe(422);
      const lot = await call(ctx, 'GET', '/v1/lots/EB2025V', undefined, 'bodega@winecore.test');
      expect(lot.body.vintage).toBe(2025);
    } finally {
      await ctx.close();
    }
  });
});
