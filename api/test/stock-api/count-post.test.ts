import { describe, expect, it } from 'bun:test';
import { openApprovalService } from '../../src/core/approvals/sql-store';
import { sql } from '../../src/core/db/sql';
import type { Writer } from '../../src/core/db/writer';
import { createTestApp } from '../helpers';
import { call, countTable, insertFiscalMove, insertStockMove, jsonOf, seedCellar, type Cellar } from './fixture';

const SRC = '019a1000-0000-7000-8000-0000000000f0';

describe('contabilizar un aforo aprobado', () => {
  it('no contabiliza sin aprobación y, al aprobar, registra físico y fiscal una sola vez', async () => {
    const ctx = await createTestApp();
    try {
      const cellar = await seedCellar(ctx.client);
      await seedBook(ctx.client, cellar, {
        stockId: '019a1000-0000-7000-8000-0000000000f1',
        locationId: cellar.bod,
        vesselId: cellar.tankPo,
        lotId: cellar.lotPo,
        volumeMl: 100_000,
        fiscalId: '019a1000-0000-7000-8000-0000000000f2',
      });
      const id = await readyCount(ctx, {
        entity: cellar.po,
        location: cellar.bod,
        at: '2027-03-15T10:00:00+01:00',
        counted: 76_000,
      });

      const before = await countTable(ctx.writer, 'inventory.stock_move');
      const denied = await ctx.app.handle(call('POST', `/v1/inventory-counts/${id}/post`));
      expect(denied.status).toBe(409);
      expect((await jsonOf<{ code: string }>(denied)).code).toBe('WC_NOT_APPROVED');
      expect(await countTable(ctx.writer, 'inventory.stock_move')).toBe(before);
      const still = await jsonOf<{ status: string; approval_status: string }>(
        await ctx.app.handle(call('GET', `/v1/inventory-counts/${id}`)),
      );
      expect(still.status).toBe('review');
      expect(still.approval_status).toBe('pending');

      const decided = await decide(ctx, id, 'approve');
      expect(decided.status).toBe(200);
      const posted = await jsonOf<Posted>(await ctx.app.handle(call('GET', `/v1/inventory-counts/${id}`)));
      expect(posted.status).toBe('posted');
      expect(posted.approval_status).toBe('consumed');

      const physical = await moves(ctx.writer, 'inventory.stock_move', id);
      const fiscal = await moves(ctx.writer, 'inventory.fiscal_move', id);
      expect(physical.map((row) => row.move_type)).toEqual(['count_adjust_out']);
      expect(Number(physical[0]?.volume_ml)).toBe(-24_000);
      expect(fiscal.map((row) => row.move_type)).toEqual(['regularization_out']);
      expect(Number(fiscal[0]?.volume_ml)).toBe(-24_000);

      const stockRows = await countTable(ctx.writer, 'inventory.stock_move');
      const fiscalRows = await countTable(ctx.writer, 'inventory.fiscal_move');
      const retry = await jsonOf<Posted>(await ctx.app.handle(call('POST', `/v1/inventory-counts/${id}/post`)));
      expect(retry.status).toBe('posted');
      expect(sorted(retry.physical_move_ids)).toEqual(sorted(physical.map((row) => row.id)));
      expect(sorted(retry.fiscal_move_ids)).toEqual(sorted(fiscal.map((row) => row.id)));
      expect(await countTable(ctx.writer, 'inventory.stock_move')).toBe(stockRows);
      expect(await countTable(ctx.writer, 'inventory.fiscal_move')).toBe(fiscalRows);
    } finally {
      await ctx.close();
    }
  });

  it('un almacén sin depósito fiscal solo mueve el libro físico', async () => {
    const ctx = await createTestApp();
    try {
      const cellar = await seedCellar(ctx.client);
      await seedBook(ctx.client, cellar, {
        stockId: '019a1000-0000-7000-8000-0000000000f3',
        locationId: cellar.vlc,
        vesselId: cellar.tankVlc,
        lotId: cellar.lotVlc,
        volumeMl: 100_000,
      });
      const id = await readyCount(ctx, {
        entity: cellar.po,
        location: cellar.vlc,
        at: '2027-04-02T10:00:00+02:00',
        counted: 82_000,
      });
      await approveInService(ctx.writer, cellar.ownerUser, id);
      const waiting = await jsonOf<{ status: string; approval_status: string }>(
        await ctx.app.handle(call('GET', `/v1/inventory-counts/${id}`)),
      );
      expect(waiting.status).toBe('review');
      expect(waiting.approval_status).toBe('approved');

      const posted = await jsonOf<Posted>(await ctx.app.handle(call('POST', `/v1/inventory-counts/${id}/post`)));
      expect(posted.status).toBe('posted');
      expect(posted.fiscal_move_ids).toEqual([]);
      const physical = await moves(ctx.writer, 'inventory.stock_move', id);
      expect(physical.map((row) => row.move_type)).toEqual(['count_adjust_out']);
      expect(Number(physical[0]?.volume_ml)).toBe(-18_000);
      expect(await moves(ctx.writer, 'inventory.fiscal_move', id)).toEqual([]);

      const rows = await countTable(ctx.writer, 'inventory.stock_move');
      const again = await jsonOf<Posted>(await ctx.app.handle(call('POST', `/v1/inventory-counts/${id}/post`)));
      expect(sorted(again.physical_move_ids)).toEqual(sorted(posted.physical_move_ids));
      expect(again.fiscal_move_ids).toEqual([]);
      expect(await countTable(ctx.writer, 'inventory.stock_move')).toBe(rows);
    } finally {
      await ctx.close();
    }
  });

  it('un aforo rechazado o aún en recuento no se contabiliza', async () => {
    const ctx = await createTestApp();
    try {
      const cellar = await seedCellar(ctx.client);
      await seedBook(ctx.client, cellar, {
        stockId: '019a1000-0000-7000-8000-0000000000f4',
        locationId: cellar.bod,
        vesselId: cellar.tankPo,
        lotId: cellar.lotPo,
        volumeMl: 50_000,
        fiscalId: '019a1000-0000-7000-8000-0000000000f5',
      });
      const rejectedId = await readyCount(ctx, {
        entity: cellar.po,
        location: cellar.bod,
        at: '2027-05-02T10:00:00+02:00',
        counted: 40_000,
      });
      expect((await decide(ctx, rejectedId, 'reject')).status).toBe(200);
      const rejected = await ctx.app.handle(call('POST', `/v1/inventory-counts/${rejectedId}/post`));
      expect(rejected.status).toBe(409);
      expect((await jsonOf<{ code: string }>(rejected)).code).toBe('WC_NOT_APPROVED');
      expect(await moves(ctx.writer, 'inventory.stock_move', rejectedId)).toEqual([]);

      const open = await jsonOf<{ id: string }>(await ctx.app.handle(call('POST', '/v1/inventory-counts', {
        legal_entity_id: cellar.po,
        kind: 'spot',
        counted_at: '2027-05-03T10:00:00+02:00',
        location_ids: [cellar.bod],
      })));
      const early = await ctx.app.handle(call('POST', `/v1/inventory-counts/${open.id}/post`));
      expect(early.status).toBe(422);
      expect((await jsonOf<{ code: string }>(early)).code).toBe('WC_VALIDATION');
    } finally {
      await ctx.close();
    }
  });
});

async function seedBook(
  client: Parameters<typeof insertStockMove>[0],
  cellar: Cellar,
  input: { stockId: string; locationId: string; vesselId: string; lotId: string; volumeMl: number; fiscalId?: string },
) {
  await insertStockMove(client, {
    id: input.stockId,
    occurredAt: '2027-03-01T08:00:00Z',
    moveType: 'cellar_in',
    locationId: input.locationId,
    vesselId: input.vesselId,
    ownerId: cellar.po,
    lotId: input.lotId,
    productId: null,
    productState: 'wine',
    qtyUnits: 0,
    volumeMl: input.volumeMl,
    sourceId: SRC,
  });
  if (!input.fiscalId) return;
  await insertFiscalMove(client, {
    id: input.fiscalId,
    warehouseId: cellar.warehouse,
    fiscalDate: '2027-03-01',
    moveType: 'opening',
    productClass: 'bulk',
    volumeMl: input.volumeMl,
    lotId: input.lotId,
    sourceId: SRC,
  });
}

async function readyCount(
  ctx: Awaited<ReturnType<typeof createTestApp>>,
  input: { entity: string; location: string; at: string; counted: number },
) {
  const created = await jsonOf<CountBody>(await ctx.app.handle(call('POST', '/v1/inventory-counts', {
    legal_entity_id: input.entity,
    kind: 'spot',
    counted_at: input.at,
    location_ids: [input.location],
  })));
  const line = created.lines.items[0];
  if (!line) throw new Error('el aforo no tiene línea');
  const saved = await ctx.app.handle(call('PUT', `/v1/inventory-counts/${created.id}/lines`, {
    lines: [{
      id: line.id,
      location_id: line.location_id,
      vessel_id: line.vessel_id,
      owner_entity_id: line.owner_entity_id,
      lot_id: line.lot_id,
      product_id: line.product_id,
      product_state: line.product_state,
      counted_qty_units: 0,
      counted_volume_ml: input.counted,
      method: 'dipstick',
      difference_reason: 'Merma de medición',
    }],
  }));
  expect(saved.status).toBe(200);
  expect((await ctx.app.handle(call('POST', `/v1/inventory-counts/${created.id}/close`))).status).toBe(200);
  expect((await ctx.app.handle(call('POST', `/v1/inventory-counts/${created.id}/post-request`))).status).toBe(200);
  return created.id;
}

async function decide(
  ctx: Awaited<ReturnType<typeof createTestApp>>,
  countId: string,
  decision: 'approve' | 'reject',
) {
  const detail = await jsonOf<{ approval_request_id: string }>(
    await ctx.app.handle(call('GET', `/v1/inventory-counts/${countId}`)),
  );
  const approval = await jsonOf<{ payload_sha256: string }>(
    await ctx.app.handle(call('GET', `/v1/approvals/${detail.approval_request_id}`)),
  );
  return ctx.app.handle(call('POST', `/v1/approvals/${detail.approval_request_id}/decide`, {
    decision,
    payload_sha256: approval.payload_sha256,
    note: decision === 'reject' ? 'El recuento no cuadra.' : undefined,
  }));
}

async function approveInService(writer: Writer, userId: string, countId: string) {
  const rows = await writer.read<{ id: string; payload_sha256: string }>(sql`
    SELECT id::VARCHAR AS id, payload_sha256
    FROM ops.approval_request
    WHERE subject_table = 'inventory.inventory_count'
      AND subject_id = CAST(${countId} AS UUID)
      AND kind = 'inventory_adjustment'
    ORDER BY requested_at DESC
    LIMIT 1
  `);
  const row = rows[0];
  if (!row) throw new Error('falta la aprobación del aforo');
  const service = await openApprovalService(writer, { type: 'user', id: userId, requestId: `approve-${countId}` });
  await service.decide({
    requestId: row.id,
    decision: 'approve',
    payloadSha256: row.payload_sha256,
    stepUpMethod: 'totp',
    actor: {
      userId,
      kind: 'user',
      stepUpAt: new Date().toISOString(),
      roles: [{ role: 'owner', legalEntityId: null }],
    },
  });
}

async function moves(writer: Writer, table: 'inventory.stock_move' | 'inventory.fiscal_move', countId: string) {
  return writer.read<{ id: string; move_type: string; volume_ml: number }>(sql`
    SELECT id::VARCHAR AS id, move_type, volume_ml
    FROM ${sql.raw(table)}
    WHERE source_table = 'inventory.inventory_count' AND source_id = CAST(${countId} AS UUID)
    ORDER BY id
  `);
}

function sorted(ids: readonly string[] | undefined): string[] {
  return [...(ids ?? [])].map((id) => id.toLowerCase()).sort();
}

interface CountBody {
  id: string;
  lines: { items: Array<{
    id: string;
    location_id: string;
    vessel_id: string | null;
    owner_entity_id: string;
    lot_id: string | null;
    product_id: string | null;
    product_state: string;
    expected_volume_ml: number;
  }> };
}

interface Posted {
  status: string;
  approval_status?: string;
  physical_move_ids?: string[];
  fiscal_move_ids?: string[];
}
