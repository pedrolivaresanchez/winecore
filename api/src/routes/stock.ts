import type { Writer } from '../core/db/writer';
import { DomainError } from '../core/errors';
import { toCsv } from '../core/inventory/service/inspection-doc';
import {
  buildInspection,
  inspectionCsv,
  inspectionPage,
  listBalances,
  listFiscalBalances,
  listMoves,
} from '../core/inventory/service/stock.service';
import { unlabeledMap, warehouseLayout } from '../core/inventory/bottled-layout';
import { correctPlacement, disposePlacement } from '../core/inventory/bottled-ledger';
import { listFiscalReconciliations, postStockAdjustment, previewStockAdjustment } from '../core/inventory/service/adjustment';
import { registerBottledLot } from '../core/inventory/service/lot-register';
import { actorFrom, readJson } from './stock-http';
import { balanceQuery, fiscalQuery, formatOf, moveQuery } from './stock-http';

export async function stockAdjustment(writer: Writer, request: Request) {
  return postStockAdjustment(writer, actorFrom(request), await readJson(request));
}

export async function stockAdjustmentPreview(writer: Writer, request: Request) {
  return previewStockAdjustment(writer, actorFrom(request), await readJson(request));
}

export async function stockAdjustmentReconciliation(writer: Writer) {
  return listFiscalReconciliations(writer);
}

export async function stockLotRegister(writer: Writer, request: Request) {
  return registerBottledLot(writer, actorFrom(request), await readJson(request));
}

export async function stockBalances(writer: Writer, request: Request) {
  return listBalances(writer, balanceQuery(request, 100));
}

export async function stockFiscalBalances(writer: Writer, request: Request) {
  return listFiscalBalances(writer, fiscalQuery(request));
}

export async function stockInspection(writer: Writer, request: Request) {
  const format = formatOf(request);
  const document = await buildInspection(writer, balanceQuery(request, 1000));
  if (format === 'html') {
    return new Response(inspectionPage(document), {
      headers: { 'content-type': 'text/html; charset=utf-8' },
    });
  }
  if (format === 'csv') {
    return new Response(inspectionCsv(document), {
      headers: { 'content-type': 'text/csv; charset=utf-8' },
    });
  }
  return document;
}

export async function stockWarehouses(writer: Writer) {
  return warehouseLayout(writer);
}

export async function unlabeledBottles(writer: Writer) {
  return unlabeledMap(writer);
}

export async function correctBottled(writer: Writer, request: Request, id: string) {
  const body = await readJson(request) as {
    bottles?: unknown;
    lot_code?: unknown;
    product_id?: unknown;
    labeled?: unknown;
    note?: unknown;
  };
  const actor = actorFrom(request);
  const bottles = typeof body.bottles === 'number' ? body.bottles : Number(body.bottles);
  return correctPlacement(writer, { ...actor, reason: 'corrección del mapa' }, {
    placementId: id,
    bottles,
    lotCode: typeof body.lot_code === 'string' ? body.lot_code : '',
    productId: typeof body.product_id === 'string' ? body.product_id : null,
    labeled: body.labeled === true,
    note: typeof body.note === 'string' ? body.note : '',
    actorId: actor.id,
    at: new Date().toISOString(),
  });
}

export async function disposeBottled(writer: Writer, request: Request, id: string) {
  const body = await readJson(request) as { bottles?: unknown; reason?: unknown };
  const actor = actorFrom(request);
  const bottles = Number(body.bottles);
  const reason = typeof body.reason === 'string' ? body.reason : '';
  return writer.withWrite(actor, (tx) => disposePlacement(tx, {
    placementId: id.trim().toLowerCase(),
    bottles,
    reason,
    actorId: actor.id,
    at: new Date().toISOString(),
  }));
}

export async function stockMoves(writer: Writer, request: Request) {
  const format = formatOf(request);
  if (format === 'html') {
    throw new DomainError('WC_VALIDATION', 422, 'El formato no es válido.', { format: 'html' });
  }
  const query = moveQuery(request);
  if (format === 'csv') {
    query.limit = 5000;
    query.cursor = null;
  }
  const page = await listMoves(writer, query);
  if (format === 'csv') {
    if (page.next_cursor) {
      throw new DomainError('WC_VALIDATION', 422, 'Acota el periodo para exportar.', { format: 'csv' });
    }
    const columns = page.book === 'physical'
      ? ['id', 'occurred_at', 'move_type', 'location_id', 'vessel_id', 'owner_entity_id', 'lot_id', 'product_id', 'product_state', 'qty_units', 'volume_ml', 'mass_g', 'loss_kind', 'source_table', 'source_id', 'source_line_id', 'reverses_move_id', 'created_by', 'created_at', 'period_closed']
      : ['id', 'tax_warehouse_id', 'fiscal_date', 'physical_date', 'move_type', 'product_class', 'lot_id', 'product_id', 'volume_ml', 'units', 'abv_pct', 'excise_product_key', 'nc_code', 'justification_type', 'justification_ref', 'counterparty_contact_id', 'counterparty_excise_number', 'fiscal_trigger', 'source_table', 'source_id', 'source_line_id', 'silicie_entry_id', 'reverses_move_id', 'reason', 'created_by', 'created_at', 'period_closed'];
    return new Response(toCsv(columns, page.items), {
      headers: { 'content-type': 'text/csv; charset=utf-8' },
    });
  }
  return page;
}
