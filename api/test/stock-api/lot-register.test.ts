import { describe, expect, it } from 'bun:test';
import { sql } from '../../src/core/db/sql';
import { createTestApp } from '../helpers';
import { call, jsonOf, seedCellar } from './fixture';

describe('registrar un lote embotellado externo', () => {
  it('crea solo el lote (origen legacy, sin añada), sin stock ni libro fiscal, y rechaza repetidos y datos no válidos', async () => {
    const ctx = await createTestApp();
    try {
      const cellar = await seedCellar(ctx.client);
      const countRows = async (table: string) => Number(
        (await ctx.writer.read<{ n: number }>(`SELECT count(*) AS n FROM ${table}`))[0]?.n ?? 0,
      );
      const before = {
        stock: await countRows('inventory.stock_move'),
        fiscal: await countRows('inventory.fiscal_move'),
        operations: await countRows('cellar.operation'),
        lots: await countRows('inventory.lot'),
      };

      const posted = await ctx.app.handle(call('POST', '/v1/stock/lots', {
        producer_entity_id: 'PO',
        code: 'l013174',
        wine_id: cellar.wine,
        is_organic: true,
        notes: 'Lote embotellado por Ecovitis, almacenado en Ecovitis (Requena)',
      }));
      expect(posted.status).toBe(201);
      const lot = await jsonOf<{ id: string; code: string; vintage: number | null; origin: string; kind: string; producer_entity_id: string }>(posted);
      expect(lot.code).toBe('L013174');
      expect(lot.vintage).toBeNull();
      expect(lot.origin).toBe('legacy');
      expect(lot.kind).toBe('bottled');
      expect(lot.producer_entity_id).toBe(cellar.po);

      const stored = await ctx.writer.read<{ kind: string; origin: string; vintage: number | null; is_organic: boolean; status: string; notes: string; wine_id: string }>(sql`
        SELECT kind, origin, vintage, is_organic, status, notes, wine_id::VARCHAR AS wine_id
        FROM inventory.lot WHERE id = CAST(${lot.id} AS UUID)
      `);
      expect(stored[0]?.kind).toBe('bottled');
      expect(stored[0]?.origin).toBe('legacy');
      expect(stored[0]?.vintage).toBeNull();
      expect(stored[0]?.is_organic).toBe(true);
      expect(stored[0]?.status).toBe('active');
      expect(stored[0]?.notes).toContain('Ecovitis');
      expect(stored[0]?.wine_id.toLowerCase()).toBe(cellar.wine);

      expect(await countRows('inventory.stock_move')).toBe(before.stock);
      expect(await countRows('inventory.fiscal_move')).toBe(before.fiscal);
      expect(await countRows('cellar.operation')).toBe(before.operations);
      expect(await countRows('inventory.lot')).toBe(before.lots + 1);

      const audit = await ctx.writer.read<{ after_data: unknown }>(sql`
        SELECT after_data FROM audit.audit_log
        WHERE table_name = 'inventory.lot' AND row_id = ${lot.id}
      `);
      expect(JSON.stringify(audit[0]?.after_data)).toContain('L013174');

      const withYear = await ctx.app.handle(call('POST', '/v1/stock/lots', {
        producer_entity_id: cellar.po,
        code: 'L013175',
        wine_id: cellar.wine,
        vintage: 2026,
        is_organic: false,
      }));
      expect(withYear.status).toBe(201);
      expect((await jsonOf<{ vintage: number }>(withYear)).vintage).toBe(2026);

      const repeated = await ctx.app.handle(call('POST', '/v1/stock/lots', {
        producer_entity_id: 'PO',
        code: 'L013174',
        wine_id: cellar.wine,
      }));
      expect(repeated.status).toBe(422);
      expect((await jsonOf<{ fields: Record<string, string> }>(repeated)).fields.code).toBeDefined();

      const badCode = await ctx.app.handle(call('POST', '/v1/stock/lots', { producer_entity_id: 'PO', code: 'x', wine_id: cellar.wine }));
      expect(badCode.status).toBe(422);
      const noWine = await ctx.app.handle(call('POST', '/v1/stock/lots', {
        producer_entity_id: 'PO',
        code: 'L013176',
        wine_id: '019a1000-0000-7000-8000-0000000000aa',
      }));
      expect(noWine.status).toBe(422);
      const badYear = await ctx.app.handle(call('POST', '/v1/stock/lots', {
        producer_entity_id: 'PO',
        code: 'L013177',
        wine_id: cellar.wine,
        vintage: 1980,
      }));
      expect(badYear.status).toBe(422);

      // El lote registrado sirve para cargar unidades después con un ajuste de existencias.
      const adjust = await ctx.app.handle(call('POST', '/v1/stock/adjustments', {
        product_id: cellar.product,
        lot_id: lot.id,
        location_id: cellar.vlc,
        owner_entity_id: cellar.po,
        qty_units: 5,
        reason: 'Prueba de carga tras registrar el lote',
        occurred_at: '2026-12-01',
      }));
      expect(adjust.status).toBe(201);
    } finally {
      await ctx.close();
    }
  });
});
