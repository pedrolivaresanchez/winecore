import { describe, expect, it } from 'bun:test';
import { sql } from '../../src/core/db/sql';
import { createTestApp } from '../helpers';
import { call, insertFiscalMove, insertStockMove, jsonOf, seedCellar } from './fixture';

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
        fiscal_effect: string;
        needs_reconciliation: boolean;
        warnings: string[];
      }>(posted);
      expect(body.qty_units).toBe(36);
      expect(body.volume_ml).toBe(27_000);
      expect(body.fiscal_move_id).not.toBeNull();
      expect(body.fiscal_effect).toBe('posted');
      expect(body.needs_reconciliation).toBe(false);
      expect(body.warnings).toEqual([]);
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
      const outside = await jsonOf<{ fiscal_move_id: string | null; fiscal_effect: string; needs_reconciliation: boolean }>(physicalOnly);
      expect(outside.fiscal_move_id).toBeNull();
      expect(outside.fiscal_effect).toBe('none');
      expect(outside.needs_reconciliation).toBe(false);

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

  it('corrige el físico aunque el libro fiscal de envasado quede en negativo, y lo deja pendiente de conciliar', async () => {
    const ctx = await createTestApp();
    try {
      const cellar = await seedCellar(ctx.client);
      await seedPackaged(ctx.client, cellar, 200);
      await insertFiscalMove(ctx.client, {
        id: '019a1000-0000-7000-8000-0000000001a1',
        warehouseId: cellar.warehouse,
        fiscalDate: '2026-11-01',
        moveType: 'opening',
        productClass: 'packaged',
        volumeMl: 7_500,
        units: 10,
        lotId: cellar.lotPack,
        productId: cellar.product,
        sourceId: '019a1000-0000-7000-8000-0000000001a0',
      });
      await ctx.client.query(`
        UPDATE inventory.fiscal_move
        SET excise_product_key = 'B075-TINTO'
        WHERE id = CAST('019a1000-0000-7000-8000-0000000001a1' AS UUID)
      `);
      const silicieBefore = await countRows(ctx.writer, 'regulatory.silicie_entry');
      const submissionsBefore = await countRows(ctx.writer, 'regulatory.submission');

      const absorbed = await ctx.app.handle(call('POST', '/v1/stock/adjustments', {
        product_id: cellar.product,
        lot_id: cellar.lotPack,
        location_id: cellar.bod,
        owner_entity_id: cellar.po,
        qty_units: -8,
        reason: 'Recuento que el libro fiscal sí cubre',
        occurred_at: '2026-12-10',
      }));
      expect(absorbed.status).toBe(201);
      const absorbedBody = await jsonOf<AdjustmentBody>(absorbed);
      expect(absorbedBody.fiscal_effect).toBe('posted');
      expect(absorbedBody.needs_reconciliation).toBe(false);
      expect(absorbedBody.fiscal_move_id).not.toBeNull();

      const preview = await ctx.app.handle(call('POST', '/v1/stock/adjustments/preview', {
        product_id: cellar.product,
        lot_id: cellar.lotPack,
        location_id: cellar.bod,
        owner_entity_id: cellar.po,
        qty_units: -80,
        reason: 'Recuento de envasado con libro fiscal corto',
        occurred_at: '2026-12-15',
      }));
      expect(preview.status).toBe(200);
      const previewBody = await jsonOf<AdjustmentBody>(preview);
      expect(previewBody.fiscal_effect).toBe('skipped');
      expect(previewBody.needs_reconciliation).toBe(true);
      expect(previewBody.fiscal_move_id).toBeNull();
      expect(previewBody.warnings[0]).toContain('SILICIE');
      expect(previewBody.warnings[0]).toContain('stock físico');
      expect(await countRows(ctx.writer, 'inventory.stock_adjustment')).toBe(1);

      const posted = await ctx.app.handle(call('POST', '/v1/stock/adjustments', {
        product_id: cellar.product,
        lot_id: cellar.lotPack,
        location_id: cellar.bod,
        owner_entity_id: cellar.po,
        qty_units: -80,
        reason: 'Recuento de envasado con libro fiscal corto',
        occurred_at: '2026-12-15',
      }));
      expect(posted.status).toBe(201);
      const body = await jsonOf<AdjustmentBody>(posted);
      expect(body.code).toBeUndefined();
      expect(body.fiscal_effect).toBe('skipped');
      expect(body.fiscal_move_id).toBeNull();
      expect(body.needs_reconciliation).toBe(true);
      expect(body.warnings[0]).toContain('SILICIE');
      const physical = await ctx.writer.read<{ qty_units: number }>(sql`
        SELECT qty_units FROM inventory.stock_move WHERE id = CAST(${body.physical_move_id} AS UUID)
      `);
      expect(Number(physical[0]?.qty_units)).toBe(-80);
      const fiscalForAdjustment = await ctx.writer.read<{ total: number }>(sql`
        SELECT count(*)::BIGINT AS total FROM inventory.fiscal_move
        WHERE source_id = CAST(${body.id} AS UUID)
      `);
      expect(Number(fiscalForAdjustment[0]?.total)).toBe(0);

      const forced = await ctx.app.handle(call('POST', '/v1/stock/adjustments', {
        product_id: cellar.product,
        lot_id: cellar.lotPack,
        location_id: cellar.bod,
        owner_entity_id: cellar.po,
        qty_units: -4,
        reason: 'Anotar el hueco fiscal a propósito',
        occurred_at: '2026-12-15',
        fiscal_mode: 'post',
      }));
      expect(forced.status).toBe(201);
      const forcedBody = await jsonOf<AdjustmentBody>(forced);
      expect(forcedBody.fiscal_effect).toBe('posted_negative');
      expect(forcedBody.needs_reconciliation).toBe(true);
      expect(forcedBody.fiscal_move_id).not.toBeNull();
      expect(forcedBody.fiscal_balance_after_ml).toBeLessThan(0);
      expect(forcedBody.warnings[0]).toContain('SILICIE');
      const fiscal = await ctx.writer.read<{ silicie_entry_id: string | null; move_type: string }>(sql`
        SELECT silicie_entry_id::VARCHAR AS silicie_entry_id, move_type
        FROM inventory.fiscal_move
        WHERE id = CAST(${forcedBody.fiscal_move_id} AS UUID)
      `);
      expect(fiscal[0]?.move_type).toBe('regularization_out');
      expect(fiscal[0]?.silicie_entry_id ?? null).toBeNull();

      const onlyPhysical = await ctx.app.handle(call('POST', '/v1/stock/adjustments', {
        product_id: cellar.product,
        lot_id: cellar.lotPack,
        location_id: cellar.bod,
        owner_entity_id: cellar.po,
        qty_units: 2,
        reason: 'Entrada solo física aunque el libro podría anotarla',
        occurred_at: '2026-12-15',
        fiscal_mode: 'physical_only',
      }));
      expect(onlyPhysical.status).toBe(201);
      const onlyBody = await jsonOf<AdjustmentBody>(onlyPhysical);
      expect(onlyBody.fiscal_effect).toBe('skipped');
      expect(onlyBody.fiscal_move_id).toBeNull();
      expect(onlyBody.needs_reconciliation).toBe(true);

      const list = await jsonOf<{ total: number; items: { id: string; fiscal_effect: string; fiscal_warning: string | null }[] }>(
        await ctx.app.handle(call('GET', '/v1/stock/adjustments/reconciliation')),
      );
      expect(list.total).toBe(3);
      expect(list.items.map((row) => row.fiscal_effect).sort()).toEqual(['posted_negative', 'skipped', 'skipped']);
      expect(list.items.every((row) => (row.fiscal_warning ?? '').includes('SILICIE'))).toBe(true);
      expect(await countRows(ctx.writer, 'regulatory.silicie_entry')).toBe(silicieBefore);
      expect(await countRows(ctx.writer, 'regulatory.submission')).toBe(submissionsBefore);

      const unknown = await ctx.app.handle(call('POST', '/v1/stock/adjustments', {
        product_id: cellar.product,
        lot_id: cellar.lotPack,
        location_id: cellar.bod,
        owner_entity_id: cellar.po,
        qty_units: -1,
        reason: 'Modo fiscal desconocido',
        occurred_at: '2026-12-15',
        fiscal_mode: 'ignore',
      }));
      expect(unknown.status).toBe(422);
      expect((await jsonOf<{ code: string }>(unknown)).code).toBe('WC_VALIDATION');
    } finally {
      await ctx.close();
    }
  });

  it('la vista previa de MCP avisa del libro fiscal y el commit corrige el físico', async () => {
    const ctx = await createTestApp();
    try {
      const cellar = await seedCellar(ctx.client);
      await seedPackaged(ctx.client, cellar, 120);
      const created = await jsonOf<{ token: string }>(await ctx.app.handle(call('POST', '/v1/mcp/clients', {
        code: 'ajuste-fiscal',
        description: 'Cliente de prueba del ajuste',
        scopes: ['count:*', 'read:*'],
        on_behalf_of_user_id: cellar.ownerUser,
      })));
      const prepared = await mcpTool(ctx.app, 'inventory_stock_adjust_prepare', {
        product_id: cellar.product,
        lot_id: cellar.lotPack,
        location_id: cellar.bod,
        owner_entity_id: cellar.po,
        qty_units: -80,
        reason: 'Recuento con libro fiscal sin saldo',
        occurred_at: '2026-12-15',
        fiscal_mode: 'auto',
      }, created.token);
      expect(prepared.error).toBe(false);
      const preview = prepared.data as {
        summary_es: string;
        confirmation_token: string;
        preview: { warnings: string[]; needs_reconciliation: boolean; fiscal_effect: string };
      };
      expect(preview.preview.fiscal_effect).toBe('skipped');
      expect(preview.preview.needs_reconciliation).toBe(true);
      expect(preview.preview.warnings[0]).toContain('SILICIE');
      expect(preview.summary_es).toContain('SILICIE');
      expect(await countRows(ctx.writer, 'inventory.stock_adjustment')).toBe(0);

      const committed = await mcpTool(ctx.app, 'inventory_stock_adjust_commit', {
        confirmation_token: preview.confirmation_token,
      }, created.token);
      expect(committed.error).toBe(false);
      const saved = committed.data as { fiscal_effect: string; fiscal_move_id: string | null; warnings: string[] };
      expect(saved.fiscal_effect).toBe('skipped');
      expect(saved.fiscal_move_id).toBeNull();
      expect(saved.warnings[0]).toContain('stock físico');
      expect(await countRows(ctx.writer, 'regulatory.silicie_entry')).toBe(0);
    } finally {
      await ctx.close();
    }
  });
});

async function seedPackaged(
  client: Parameters<typeof insertStockMove>[0],
  cellar: Awaited<ReturnType<typeof seedCellar>>,
  units: number,
) {
  await insertStockMove(client, {
    id: '019a1000-0000-7000-8000-0000000001b1',
    occurredAt: '2026-11-01T10:00:00+01:00',
    moveType: 'cellar_in',
    locationId: cellar.bod,
    vesselId: null,
    ownerId: cellar.po,
    lotId: cellar.lotPack,
    productId: cellar.product,
    productState: 'packaged_labeled',
    qtyUnits: units,
    volumeMl: units * 750,
    sourceId: '019a1000-0000-7000-8000-0000000001b0',
  });
}

async function mcpTool(
  app: { handle: (request: Request) => Promise<Response> },
  name: string,
  args: unknown,
  token: string,
) {
  const response = await app.handle(new Request('http://localhost/m2m/mcp', {
    method: 'POST',
    headers: {
      accept: 'application/json, text/event-stream',
      'content-type': 'application/json',
      authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }),
  }));
  const body = await response.json() as {
    result?: { isError?: boolean; content?: { text: string }[] };
  };
  const text = body.result?.content?.[0]?.text;
  return {
    error: body.result?.isError === true,
    data: text ? JSON.parse(text) as Record<string, unknown> : null,
  };
}

async function countRows(writer: { read: <T>(statement: string) => Promise<T[]> }, table: string): Promise<number> {
  const rows = await writer.read<{ total: number }>(`SELECT count(*)::BIGINT AS total FROM ${table}`);
  return Number(rows[0]?.total ?? 0);
}

interface AdjustmentBody {
  id: string;
  code?: string;
  physical_move_id: string;
  fiscal_move_id: string | null;
  fiscal_effect: string;
  needs_reconciliation: boolean;
  warnings: string[];
  fiscal_balance_after_ml: number | null;
}
