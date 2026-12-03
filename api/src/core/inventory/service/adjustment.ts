import type { Actor, Writer } from '../../db/writer';
import { sql } from '../../db/sql';
import { DomainError, domainError } from '../../errors';
import { newId } from '../../ids';
import { findNegativeBalances } from '../balances';
import { assertPeriodOpen, isBusinessDate, isInstant, resolveBusinessDate } from '../periods';
import type { FiscalMove, PeriodLock, StockMove } from '../types';
import {
  asInt,
  asTextOrNull,
  invalid,
  isUuid,
  lit,
  loadFiscalMoves,
  loadLocks,
  loadStockMoves,
  resolveEntity,
  uuidOrNull,
  uuidSql,
} from './rows';

export interface StockAdjustment {
  id: string;
  occurred_at: string;
  fiscal_date: string;
  location_id: string;
  owner_entity_id: string;
  lot_id: string | null;
  product_id: string;
  product_state: 'packaged_labeled' | 'goods';
  qty_units: number;
  volume_ml: number;
  reason: string;
  physical_move_id: string;
  fiscal_move_id: string | null;
  created_by: string;
}

/**
 * Posts one signed quantity for a product at a location. Packaged wine in a
 * tax warehouse also gets a fiscal regularization of that product only.
 * Nothing else in the warehouse is written off.
 */
export async function postStockAdjustment(writer: Writer, actor: Actor, body: unknown): Promise<StockAdjustment> {
  if (!isUuid(actor.id)) invalid('El actor no es un usuario.', { created_by: actor.id });
  const input = objectOf(body);
  const productId = requireUuid(input.product_id, 'product_id');
  const locationId = requireUuid(input.location_id, 'location_id');
  const ownerRaw = typeof input.owner_entity_id === 'string' ? input.owner_entity_id.trim() : '';
  if (ownerRaw === '') invalid('Falta la sociedad propietaria.', { owner_entity_id: 'Obligatorio' });
  const lotId = input.lot_id == null || input.lot_id === '' ? null : requireUuid(input.lot_id, 'lot_id');
  const qty = requireQty(input.qty_units);
  const reason = requireReason(input.reason);
  const occurredAt = requireWhen(input.occurred_at);
  const fiscalDate = isBusinessDate(String(input.occurred_at ?? '').trim())
    ? String(input.occurred_at).trim()
    : resolveBusinessDate(occurredAt);
  const id = newId();
  const physicalId = newId();
  const fiscalId = newId();
  const now = new Date().toISOString();

  return writer.withWrite(actor, async (tx) => {
    const products = await tx.read<Record<string, unknown>>(sql`
      SELECT p.kind, p.is_active, p.requires_lot, p.excise_product_key, p.nc_code,
             p.alcohol_pct::VARCHAR AS alcohol_pct, f.nominal_volume_ml
      FROM catalog.product p
      LEFT JOIN catalog.format f ON f.id = p.format_id
      WHERE p.id = CAST(${productId} AS UUID)
    `);
    const product = products[0];
    if (!product || product.is_active !== true) invalid('El producto no existe.', { product_id: productId });
    const kind = String(product.kind);
    const nominal = product.nominal_volume_ml == null ? null : asInt(product.nominal_volume_ml);
    const state = stateOf(kind, nominal);
    if (product.requires_lot === true && lotId === null) invalid('Este producto exige lote.', { lot_id: 'Obligatorio' });
    if (lotId) {
      const lots = await tx.read(sql`SELECT id FROM inventory.lot WHERE id = CAST(${lotId} AS UUID)`);
      if (lots.length === 0) invalid('El lote no existe.', { lot_id: lotId });
    }
    const locations = await tx.read<{ tax_warehouse_id: string | null; is_active: boolean }>(sql`
      SELECT tax_warehouse_id::VARCHAR AS tax_warehouse_id, is_active
      FROM inventory.location
      WHERE id = CAST(${locationId} AS UUID)
    `);
    const location = locations[0];
    if (!location || location.is_active !== true) invalid('La ubicación no existe.', { location_id: locationId });
    const ownerId = await resolveEntity(tx, ownerRaw, 'owner_entity_id');

    const volume = state === 'goods' ? 0 : qty * (nominal ?? 0);
    if (!Number.isSafeInteger(volume)) invalid('El volumen del ajuste no cabe en un entero.', { qty_units: String(qty) });
    const warehouse = location.tax_warehouse_id ? location.tax_warehouse_id.toLowerCase() : null;
    const moveType = qty > 0 ? 'count_adjust_in' : 'count_adjust_out';
    const physical: StockMove = {
      id: physicalId,
      occurred_at: occurredAt,
      move_type: moveType,
      location_id: locationId,
      vessel_id: null,
      owner_entity_id: ownerId,
      lot_id: lotId,
      product_id: productId,
      product_state: state,
      qty_units: qty,
      volume_ml: volume,
      mass_g: 0,
      loss_kind: null,
      source_table: 'inventory.stock_adjustment',
      source_id: id,
      source_line_id: null,
      reverses_move_id: null,
      created_by: actor.id,
    };
    const fiscal = warehouse && state === 'packaged_labeled'
      ? fiscalMove({
        id: fiscalId,
        warehouse,
        fiscalDate,
        moveType: qty > 0 ? 'regularization_in' : 'regularization_out',
        lotId,
        productId,
        volume,
        units: qty,
        abv: asTextOrNull(product.alcohol_pct),
        excise: asTextOrNull(product.excise_product_key),
        nc: asTextOrNull(product.nc_code),
        reason,
        actorId: actor.id,
        adjustmentId: id,
      })
      : null;

    const locks = await loadLocks(tx);
    assertPeriodOpen(occurredAt, locks.filter((lock) => lock.ledger === 'physical'));
    if (fiscal) assertPeriodOpen(fiscalDate, locks.filter((lock): lock is PeriodLock => lock.ledger === 'fiscal'));
    const stockBook = await loadStockMoves(tx, 'TRUE');
    const fiscalBook = fiscal ? await loadFiscalMoves(tx, 'TRUE') : [];
    assertFresh(stockBook, [physical]);
    if (fiscal) assertFresh(fiscalBook, [fiscal]);

    const stored = {
      id,
      occurred_at: occurredAt,
      fiscal_date: fiscalDate,
      location_id: locationId,
      owner_entity_id: ownerId,
      lot_id: lotId,
      product_id: productId,
      product_state: state,
      qty_units: qty,
      volume_ml: volume,
      reason,
      physical_move_id: physicalId,
      fiscal_move_id: fiscal ? fiscalId : null,
      created_by: actor.id,
    };
    tx.write(`
      INSERT INTO inventory.stock_adjustment (
        id, occurred_at, location_id, owner_entity_id, lot_id, product_id, product_state,
        qty_units, volume_ml, reason, created_by, created_at
      ) VALUES (
        ${uuidSql(id)},
        CAST(${lit(occurredAt)} AS TIMESTAMPTZ),
        ${uuidSql(locationId)},
        ${uuidSql(ownerId)},
        ${uuidOrNull(lotId)},
        ${uuidSql(productId)},
        ${lit(state)},
        ${qty},
        ${volume},
        ${lit(reason)},
        ${lit(actor.id)},
        CAST(${lit(now)} AS TIMESTAMPTZ)
      )
    `);
    tx.audit({ table: 'inventory.stock_adjustment', rowId: id, action: 'INSERT', before: null, after: stored });
    tx.write(insertStock(physical, now));
    tx.audit({ table: 'inventory.stock_move', rowId: physicalId, action: 'INSERT', before: null, after: physical });
    if (fiscal) {
      tx.write(insertFiscal(fiscal, now));
      tx.audit({ table: 'inventory.fiscal_move', rowId: fiscalId, action: 'INSERT', before: null, after: fiscal });
    }
    return stored;
  });
}

function fiscalMove(input: {
  id: string;
  warehouse: string;
  fiscalDate: string;
  moveType: 'regularization_in' | 'regularization_out';
  lotId: string | null;
  productId: string;
  volume: number;
  units: number;
  abv: string | null;
  excise: string | null;
  nc: string | null;
  reason: string;
  actorId: string;
  adjustmentId: string;
}): FiscalMove {
  return {
    id: input.id,
    tax_warehouse_id: input.warehouse,
    fiscal_date: input.fiscalDate,
    physical_date: input.fiscalDate,
    move_type: input.moveType,
    product_class: 'packaged',
    lot_id: input.lotId,
    product_id: input.productId,
    volume_ml: input.volume,
    units: input.units,
    abv_pct: normalizeAbv(input.abv),
    excise_product_key: input.excise,
    nc_code: input.nc,
    justification_type: 'internal',
    justification_ref: 'MANUAL',
    counterparty_contact_id: null,
    counterparty_excise_number: null,
    fiscal_trigger: 'manual',
    source_table: 'inventory.stock_adjustment',
    source_id: input.adjustmentId,
    source_line_id: null,
    silicie_entry_id: null,
    reverses_move_id: null,
    reason: input.reason,
    created_by: input.actorId,
  };
}

function assertFresh(existing: readonly StockMove[], added: readonly StockMove[]): void;
function assertFresh(existing: readonly FiscalMove[], added: readonly FiscalMove[]): void;
function assertFresh(
  existing: readonly StockMove[] | readonly FiscalMove[],
  added: readonly StockMove[] | readonly FiscalMove[],
): void {
  const before = new Set(findNegativeBalances(existing as StockMove[]).map((row) => row.message));
  const caused = findNegativeBalances([...(existing as StockMove[]), ...(added as StockMove[])])
    .filter((row) => !before.has(row.message));
  const first = caused[0];
  if (!first) return;
  throw new DomainError(first.code, 422, first.message, undefined, { at: first.at });
}

function insertStock(move: StockMove, now: string): string {
  return `
    INSERT INTO inventory.stock_move (
      id, occurred_at, move_type, location_id, vessel_id, owner_entity_id, lot_id, product_id,
      product_state, qty_units, volume_ml, mass_g, loss_kind, source_table, source_id,
      source_line_id, reverses_move_id, created_by, created_at
    ) VALUES (
      ${uuidSql(move.id ?? '')},
      CAST(${lit(move.occurred_at)} AS TIMESTAMPTZ),
      ${lit(move.move_type)},
      ${uuidSql(move.location_id)},
      NULL,
      ${uuidSql(move.owner_entity_id)},
      ${uuidOrNull(move.lot_id)},
      ${uuidOrNull(move.product_id)},
      ${lit(move.product_state)},
      ${move.qty_units},
      ${move.volume_ml},
      0,
      NULL,
      ${lit(move.source_table)},
      ${uuidSql(move.source_id)},
      NULL,
      NULL,
      ${lit(move.created_by)},
      CAST(${lit(now)} AS TIMESTAMPTZ)
    )
  `;
}

function insertFiscal(move: FiscalMove, now: string): string {
  const abv = move.abv_pct === null ? 'NULL' : `CAST(${lit(move.abv_pct)} AS DECIMAL(5,2))`;
  return `
    INSERT INTO inventory.fiscal_move (
      id, tax_warehouse_id, fiscal_date, physical_date, move_type, product_class, lot_id, product_id,
      volume_ml, units, abv_pct, excise_product_key, nc_code, justification_type, justification_ref,
      fiscal_trigger, source_table, source_id, reason, created_by, created_at
    ) VALUES (
      ${uuidSql(move.id ?? '')},
      ${uuidSql(move.tax_warehouse_id)},
      CAST(${lit(move.fiscal_date)} AS DATE),
      CAST(${lit(move.physical_date ?? move.fiscal_date)} AS DATE),
      ${lit(move.move_type)},
      ${lit(move.product_class)},
      ${uuidOrNull(move.lot_id)},
      ${uuidOrNull(move.product_id)},
      ${move.volume_ml},
      ${move.units},
      ${abv},
      ${lit(move.excise_product_key)},
      ${lit(move.nc_code)},
      ${lit(move.justification_type)},
      ${lit(move.justification_ref)},
      ${lit(move.fiscal_trigger)},
      ${lit(move.source_table)},
      ${uuidSql(move.source_id)},
      ${lit(move.reason)},
      ${lit(move.created_by)},
      CAST(${lit(now)} AS TIMESTAMPTZ)
    )
  `;
}

function stateOf(kind: string, nominal: number | null): 'packaged_labeled' | 'goods' {
  if (kind === 'packaging_material' || kind === 'merchandise' || kind === 'oenological_product') return 'goods';
  if ((kind === 'wine' || kind === 'other') && nominal !== null && nominal > 0) return 'packaged_labeled';
  invalid('El granel se regulariza con un aforo. Este ajuste es por unidades de un producto con formato.', { product_id: kind });
}

function normalizeAbv(value: string | null): string | null {
  if (value === null) return null;
  if (!/^\d{1,2}(\.\d{1,2})?$/.test(value)) return null;
  return value;
}

function objectOf(body: unknown): Record<string, unknown> {
  if (typeof body !== 'object' || body === null || Array.isArray(body)) invalid('El ajuste no es válido.', { body: 'Objeto esperado' });
  return body as Record<string, unknown>;
}

function requireUuid(value: unknown, field: string): string {
  if (typeof value !== 'string' || !isUuid(value)) invalid('Identificador no válido.', { [field]: 'UUID no válido' });
  return value.toLowerCase();
}

function requireQty(value: unknown): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value === 0) {
    invalid('La cantidad es un entero distinto de cero. Positiva entra, negativa sale.', { qty_units: 'Entero distinto de cero' });
  }
  if (value > 1_000_000_000 || value < -1_000_000_000) invalid('La cantidad es demasiado grande.', { qty_units: String(value) });
  return value;
}

function requireReason(value: unknown): string {
  if (typeof value !== 'string') invalid('El motivo es obligatorio.', { reason: 'Obligatorio' });
  const text = value.trim();
  if (text.length < 3 || text.length > 500) invalid('El motivo debe tener entre 3 y 500 caracteres.', { reason: 'Entre 3 y 500 caracteres' });
  return text;
}

function requireWhen(value: unknown): string {
  if (typeof value !== 'string') invalid('La fecha es obligatoria.', { occurred_at: 'Obligatorio' });
  const text = value.trim();
  if (isInstant(text)) {
    if (resolveBusinessDate(text) > resolveBusinessDate(new Date().toISOString())) {
      invalid('La fecha no puede ser futura.', { occurred_at: text });
    }
    return text;
  }
  if (!isBusinessDate(text)) invalid('La fecha debe ser un día o un instante con zona horaria.', { occurred_at: text });
  if (text > resolveBusinessDate(new Date().toISOString())) invalid('La fecha no puede ser futura.', { occurred_at: text });
  return `${text}T12:00:00+01:00`;
}
