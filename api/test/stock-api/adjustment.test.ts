import { describe, expect, it } from 'bun:test';
import { sql } from '../../src/core/db/sql';
import { createTestApp } from '../helpers';
import { call, insertFiscalMove, jsonOf, seedCellar } from './fixture';

describe('ajuste manual de existencias', () => {
  it('entra unidades al momento, regulariza solo ese producto y deja el resto del depósito', async () => {
    const ctx = await createTestApp();
    try {
      const cellar = await seedCellar(ctx.client);
      const other = '019a1000-0000-7000-8000-0000000000f8';
      await insertFiscalMove(ctx.client, {
        id: other,
        warehouseId: cellar.warehouse,
        fiscalDate: '2026-11-01',
        moveType: 'opening',
        productClass: 'packaged',
        volumeMl: 7_500,
        units: 10,
        lotId: cellar.lotPo,
        productId: cellar.product,
        sourceId: '019a1000-0000-7000-8000-0000000000f0',
      });
      const posted = await ctx.app.handle(call('POST', '/v1/stock/adjustments', {
        product_id: cellar.product,
        lot_id: cellar.lotPack,
        location_id: cellar.bod,
        owner_entity_id: cellar.po,
        qty_units: 36,
        reason: 'Entrada de EB2023 en Nacex',
        occurred_at: '2026-12-01',
      }));
      expect(posted.status).toBe(201);
      const body = await jsonOf<{
        id: string;
        qty_units: number;
        volume_ml: number;
        fiscal_move_id: string | null;
        physical_move_id: string;
        reason: string;
      }>(posted);
      expect(body.qty_units).toBe(36);
      expect(body.volume_ml).toBe(27_000);
      expect(body.fiscal_move_id).not.toBeNull();
      const physical = await ctx.writer.read<{ move_type: string; qty_units: number; volume_ml: number }>(sql`
        SELECT move_type, qty_units, volume_ml
        FROM inventory.stock_move
        WHERE id = CAST(${body.physical_move_id} AS UUID)
      `);
      expect(physical[0]?.move_type).toBe('count_adjust_in');
      expect(Number(physical[0]?.qty_units)).toBe(36);
      const fiscal = await ctx.writer.read<{ move_type: string; units: number; volume_ml: number; product_id: string }>(sql`
        SELECT move_type, units, volume_ml, product_id::VARCHAR AS product_id
        FROM inventory.fiscal_move
        WHERE id = CAST(${body.fiscal_move_id} AS UUID)
      `);
      expect(fiscal[0]?.move_type).toBe('regularization_in');
      expect(Number(fiscal[0]?.units)).toBe(36);
      expect(fiscal[0]?.product_id.toLowerCase()).toBe(cellar.product);
      const kept = await ctx.writer.read<{ volume_ml: number; units: number }>(sql`
        SELECT volume_ml, units FROM inventory.fiscal_move WHERE id = CAST(${other} AS UUID)
      `);
      expect(Number(kept[0]?.volume_ml)).toBe(7_500);
      expect(Number(kept[0]?.units)).toBe(10);
      const audit = await ctx.writer.read<{ after_data: unknown }>(sql`
        SELECT after_data FROM audit.audit_log
        WHERE table_name = 'inventory.stock_adjustment' AND row_id = ${body.id}
      `);
      expect(JSON.stringify(audit[0]?.after_data)).toContain('Entrada de EB2023 en Nacex');

      const physicalOnly = await ctx.app.handle(call('POST', '/v1/stock/adjustments', {
        product_id: cellar.product,
        lot_id: cellar.lotPack,
        location_id: cellar.vlc,
        owner_entity_id: cellar.po,
        qty_units: 36,
        reason: 'Solo físico, sin depósito fiscal',
        occurred_at: '2026-12-01T12:00:00+01:00',
      }));
      expect(physicalOnly.status).toBe(201);
      expect((await jsonOf<{ fiscal_move_id: string | null }>(physicalOnly)).fiscal_move_id).toBeNull();

      const missing = await ctx.app.handle(call('POST', '/v1/stock/adjustments', {
        product_id: cellar.product,
        lot_id: cellar.lotPack,
        location_id: cellar.vlc,
        owner_entity_id: cellar.po,
        qty_units: -1,
        reason: 'no',
        occurred_at: '2026-12-01',
      }));
      expect(missing.status).toBe(422);
      const negative = await ctx.app.handle(call('POST', '/v1/stock/adjustments', {
        product_id: cellar.product,
        lot_id: cellar.lotPack,
        location_id: cellar.vlc,
        owner_entity_id: cellar.po,
        qty_units: -100,
        reason: 'Más de lo que hay',
        occurred_at: '2026-12-01',
      }));
      expect(negative.status).toBe(422);
      expect((await jsonOf<{ code: string }>(negative)).code).toBe('WC024');
    } finally {
      await ctx.close();
    }
  });
});
