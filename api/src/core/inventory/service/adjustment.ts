import type { Actor, Writer } from '../../db/writer';
import { sql } from '../../db/sql';
import { DomainError } from '../../errors';
import { newId } from '../../ids';
import { findNegativeBalances } from '../balances';
import { assertPeriodOpen, isBusinessDate, isInstant, resolveBusinessDate } from '../periods';
import type { FiscalMove, NegativeBalance, PeriodLock, StockMove } from '../types';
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
  type Reader,
  uuidOrNull,
  uuidSql,
} from './rows';

export type FiscalMode = 'auto' | 'physical_only' | 'post';
export type FiscalEffect = 'none' | 'posted' | 'skipped' | 'posted_negative';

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
  fiscal_mode: FiscalMode;
  fiscal_effect: FiscalEffect;
  needs_reconciliation: boolean;
  fiscal_warning: string | null;
  warnings: string[];
  /** Saldo fiscal del mayor antes de este ajuste. Null si no hay efecto fiscal posible. */
  fiscal_balance_ml: number | null;
  /** Saldo fiscal del mayor después de la decisión (si se omite, coincide con el anterior). */
  fiscal_balance_after_ml: number | null;
  created_by: string;
}

export interface FiscalReconciliationItem {
  id: string;
  occurred_at: string;
  location_id: string;
  owner_entity_id: string;
  lot_id: string | null;
  product_id: string;
  product_state: string;
  qty_units: number;
  volume_ml: number;
  reason: string;
  fiscal_mode: string;
  fiscal_effect: string;
  fiscal_warning: string | null;
  created_by: string;
  created_at: string;
}

/**
 * Posts one signed quantity for a product at a location. Packaged wine in a
 * tax warehouse also gets a fiscal regularization of that product only, unless
 * that regularization would leave the internal fiscal book negative: a physical
 * count is never rejected for WC027. The gap is flagged for SILICIE/SISV
 * reconciliation and nothing is sent to the tax agency.
 */
export async function postStockAdjustment(writer: Writer, actor: Actor, body: unknown): Promise<StockAdjustment> {
  const input = parseAdjustment(actor, body, false);
  return writer.withWrite(actor, async (tx) => {
    const planned = await planAdjustment(tx, actor, input);
    const now = new Date().toISOString();
    tx.write(insertAdjustment(planned, now));
    tx.audit({ table: 'inventory.stock_adjustment', rowId: planned.id, action: 'INSERT', before: null, after: planned });
    tx.write(insertStock(planned.physical, now));
    tx.audit({ table: 'inventory.stock_move', rowId: planned.physical.id ?? '', action: 'INSERT', before: null, after: planned.physical });
    if (planned.fiscal) {
      tx.write(insertFiscal(planned.fiscal, now));
      tx.audit({ table: 'inventory.fiscal_move', rowId: planned.fiscal.id ?? '', action: 'INSERT', before: null, after: planned.fiscal });
    }
    return toResult(planned);
  });
}

/** Same decision as the commit, without writing. The prepare preview and the stock screen use it. */
export async function previewStockAdjustment(writer: Writer, actor: Actor, body: unknown): Promise<StockAdjustment> {
  const input = parseAdjustment(actor, body, true);
  const planned = await planAdjustment(writer, actor, input);
  return toResult(planned);
}

export async function listFiscalReconciliations(writer: Writer): Promise<{ items: FiscalReconciliationItem[]; total: number }> {
  const rows = await writer.read<Record<string, unknown>>(`
    SELECT
      id::VARCHAR AS id,
      occurred_at::VARCHAR AS occurred_at,
      location_id::VARCHAR AS location_id,
      owner_entity_id::VARCHAR AS owner_entity_id,
      lot_id::VARCHAR AS lot_id,
      product_id::VARCHAR AS product_id,
      product_state,
      qty_units,
      volume_ml,
      reason,
      fiscal_mode,
      fiscal_effect,
      fiscal_warning,
      created_by,
      created_at::VARCHAR AS created_at
    FROM inventory.v_fiscal_reconciliation
    ORDER BY created_at DESC
    LIMIT 200
  `);
  const totals = await writer.read<{ total: number | string }>(`
    SELECT count(*)::BIGINT AS total FROM inventory.v_fiscal_reconciliation
  `);
  return {
    total: Number(totals[0]?.total ?? 0),
    items: rows.map((row) => ({
      id: String(row.id).toLowerCase(),
      occurred_at: String(row.occurred_at),
      location_id: String(row.location_id).toLowerCase(),
      owner_entity_id: String(row.owner_entity_id).toLowerCase(),
      lot_id: row.lot_id == null ? null : String(row.lot_id).toLowerCase(),
      product_id: String(row.product_id).toLowerCase(),
      product_state: String(row.product_state),
      qty_units: asInt(row.qty_units),
      volume_ml: asInt(row.volume_ml),
      reason: String(row.reason),
      fiscal_mode: String(row.fiscal_mode ?? 'auto'),
      fiscal_effect: String(row.fiscal_effect ?? 'none'),
      fiscal_warning: asTextOrNull(row.fiscal_warning),
      created_by: String(row.created_by),
      created_at: String(row.created_at),
    })),
  };
}

interface AdjustmentInput {
  productId: string;
  locationId: string;
  ownerRaw: string;
  lotId: string | null;
  qty: number;
  reason: string;
  occurredAt: string;
  fiscalDate: string;
  fiscalMode: FiscalMode;
}

interface PlannedAdjustment extends StockAdjustment {
  physical: StockMove;
  fiscal: FiscalMove | null;
}

async function planAdjustment(reader: Reader, actor: Actor, input: AdjustmentInput): Promise<PlannedAdjustment> {
  const products = await reader.read<Record<string, unknown>>(sql`
    SELECT p.kind, p.is_active, p.requires_lot, p.excise_product_key, p.nc_code,
           p.alcohol_pct::VARCHAR AS alcohol_pct, f.nominal_volume_ml
    FROM catalog.product p
    LEFT JOIN catalog.format f ON f.id = p.format_id
    WHERE p.id = CAST(${input.productId} AS UUID)
  `);
  const product = products[0];
  if (!product || product.is_active !== true) invalid('El producto no existe.', { product_id: input.productId });
  const kind = String(product.kind);
  const nominal = product.nominal_volume_ml == null ? null : asInt(product.nominal_volume_ml);
  const state = stateOf(kind, nominal);
  if (product.requires_lot === true && input.lotId === null) invalid('Este producto exige lote.', { lot_id: 'Obligatorio' });
  if (input.lotId) {
    const lots = await reader.read(sql`SELECT id FROM inventory.lot WHERE id = CAST(${input.lotId} AS UUID)`);
    if (lots.length === 0) invalid('El lote no existe.', { lot_id: input.lotId });
  }
  const locations = await reader.read<{ tax_warehouse_id: string | null; is_active: boolean }>(sql`
    SELECT tax_warehouse_id::VARCHAR AS tax_warehouse_id, is_active
    FROM inventory.location
    WHERE id = CAST(${input.locationId} AS UUID)
  `);
  const location = locations[0];
  if (!location || location.is_active !== true) invalid('La ubicación no existe.', { location_id: input.locationId });
  const ownerId = await resolveEntity(reader, input.ownerRaw, 'owner_entity_id');

  const volume = state === 'goods' ? 0 : input.qty * (nominal ?? 0);
  if (!Number.isSafeInteger(volume)) invalid('El volumen del ajuste no cabe en un entero.', { qty_units: String(input.qty) });
  const warehouse = location.tax_warehouse_id ? location.tax_warehouse_id.toLowerCase() : null;
  const id = newId();
  const physicalId = newId();
  const fiscalId = newId();
  const physical: StockMove = {
    id: physicalId,
    occurred_at: input.occurredAt,
    move_type: input.qty > 0 ? 'count_adjust_in' : 'count_adjust_out',
    location_id: input.locationId,
    vessel_id: null,
    owner_entity_id: ownerId,
    lot_id: input.lotId,
    product_id: input.productId,
    product_state: state,
    qty_units: input.qty,
    volume_ml: volume,
    mass_g: 0,
    loss_kind: null,
    source_table: 'inventory.stock_adjustment',
    source_id: id,
    source_line_id: null,
    reverses_move_id: null,
    created_by: actor.id,
  };
  const candidate = warehouse && state === 'packaged_labeled'
    ? fiscalMove({
      id: fiscalId,
      warehouse,
      fiscalDate: input.fiscalDate,
      moveType: input.qty > 0 ? 'regularization_in' : 'regularization_out',
      lotId: input.lotId,
      productId: input.productId,
      volume,
      units: input.qty,
      abv: asTextOrNull(product.alcohol_pct),
      excise: asTextOrNull(product.excise_product_key),
      nc: asTextOrNull(product.nc_code),
      reason: input.reason,
      actorId: actor.id,
      adjustmentId: id,
    })
    : null;

  const locks = await loadLocks(reader);
  assertPeriodOpen(input.occurredAt, locks.filter((lock) => lock.ledger === 'physical'));
  const stockBook = await loadStockMoves(reader, 'TRUE');
  assertFresh(stockBook, [physical]);

  const fiscalBook = candidate ? await loadFiscalMoves(reader, 'TRUE') : [];
  const decision = decideFiscal(input.fiscalMode, candidate, fiscalBook);
  if (decision.fiscal) {
    assertPeriodOpen(input.fiscalDate, locks.filter((lock): lock is PeriodLock => lock.ledger === 'fiscal'));
    if (decision.effect !== 'posted_negative') assertFresh(fiscalBook, [decision.fiscal]);
  }

  const warning = decision.warning;
  return {
    id,
    occurred_at: input.occurredAt,
    fiscal_date: input.fiscalDate,
    location_id: input.locationId,
    owner_entity_id: ownerId,
    lot_id: input.lotId,
    product_id: input.productId,
    product_state: state,
    qty_units: input.qty,
    volume_ml: volume,
    reason: input.reason,
    physical_move_id: physicalId,
    fiscal_move_id: decision.fiscal?.id ?? null,
    fiscal_mode: input.fiscalMode,
    fiscal_effect: decision.effect,
    needs_reconciliation: decision.needsReconciliation,
    fiscal_warning: warning,
    warnings: warning ? [warning] : [],
    fiscal_balance_ml: decision.balanceMl,
    fiscal_balance_after_ml: decision.balanceAfterMl,
    created_by: actor.id,
    physical,
    fiscal: decision.fiscal,
  };
}

function toResult(planned: PlannedAdjustment): StockAdjustment {
  const { physical: _physical, fiscal: _fiscal, ...result } = planned;
  return result;
}

function decideFiscal(
  mode: FiscalMode,
  candidate: FiscalMove | null,
  book: readonly FiscalMove[],
): {
  fiscal: FiscalMove | null;
  effect: FiscalEffect;
  warning: string | null;
  needsReconciliation: boolean;
  balanceMl: number | null;
  balanceAfterMl: number | null;
} {
  if (!candidate) {
    return {
      fiscal: null,
      effect: 'none',
      warning: null,
      needsReconciliation: false,
      balanceMl: null,
      balanceAfterMl: null,
    };
  }
  const current = fiscalBalanceMl(book, candidate);
  const projected = current + candidate.volume_ml;
  const caused = causedFiscal(book, candidate);
  const wouldNegative = caused.length > 0;
  const klass = className(candidate.product_class);
  if (mode === 'physical_only' || (mode === 'auto' && wouldNegative)) {
    const warning = wouldNegative
      ? `El libro fiscal de ${klass} pasaría de ${liters(current)} a ${liters(projected)}. El ajuste corrige solo el stock físico y queda pendiente de conciliar con SILICIE y SISV.`
      : `Este ajuste no anota el libro fiscal de ${klass}. Hay que conciliarlo con SILICIE y SISV; no se envía nada.`;
    return {
      fiscal: null,
      effect: 'skipped',
      warning,
      needsReconciliation: true,
      balanceMl: current,
      balanceAfterMl: current,
    };
  }
  if (wouldNegative) {
    return {
      fiscal: candidate,
      effect: 'posted_negative',
      warning: `El libro fiscal de ${klass} queda en ${liters(projected)}. Hay que conciliarlo con SILICIE y SISV; no se envía nada.`,
      needsReconciliation: true,
      balanceMl: current,
      balanceAfterMl: projected,
    };
  }
  return {
    fiscal: candidate,
    effect: 'posted',
    warning: null,
    needsReconciliation: false,
    balanceMl: current,
    balanceAfterMl: projected,
  };
}

function fiscalBalanceMl(moves: readonly FiscalMove[], sample: FiscalMove): number {
  return moves.reduce((sum, move) => sameFiscalKey(move, sample) ? sum + move.volume_ml : sum, 0);
}

function sameFiscalKey(move: FiscalMove, sample: FiscalMove): boolean {
  return move.tax_warehouse_id === sample.tax_warehouse_id
    && move.product_class === sample.product_class
    && (move.excise_product_key ?? null) === (sample.excise_product_key ?? null);
}

function causedFiscal(existing: readonly FiscalMove[], added: FiscalMove): NegativeBalance[] {
  const before = new Set(findNegativeBalances(existing).map((row) => row.message));
  return findNegativeBalances([...existing, added]).filter((row) => row.code === 'WC027' && !before.has(row.message));
}

function className(productClass: string): string {
  if (productClass === 'packaged') return 'envasado';
  if (productClass === 'bulk_wood') return 'granel en madera';
  if (productClass === 'bulk') return 'granel';
  return productClass;
}

function liters(ml: number): string {
  const digits = ml % 10 === 0 ? 2 : 3;
  const text = new Intl.NumberFormat('es-ES', {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
    signDisplay: 'exceptZero',
  }).format(ml / 1000);
  return `${text} L`;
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

function insertAdjustment(planned: PlannedAdjustment, now: string): string {
  return `
    INSERT INTO inventory.stock_adjustment (
      id, occurred_at, location_id, owner_entity_id, lot_id, product_id, product_state,
      qty_units, volume_ml, reason, fiscal_mode, fiscal_effect, needs_reconciliation, fiscal_warning,
      created_by, created_at
    ) VALUES (
      ${uuidSql(planned.id)},
      CAST(${lit(planned.occurred_at)} AS TIMESTAMPTZ),
      ${uuidSql(planned.location_id)},
      ${uuidSql(planned.owner_entity_id)},
      ${uuidOrNull(planned.lot_id)},
      ${uuidSql(planned.product_id)},
      ${lit(planned.product_state)},
      ${planned.qty_units},
      ${planned.volume_ml},
      ${lit(planned.reason)},
      ${lit(planned.fiscal_mode)},
      ${lit(planned.fiscal_effect)},
      ${lit(planned.needs_reconciliation)},
      ${lit(planned.fiscal_warning)},
      ${lit(planned.created_by)},
      CAST(${lit(now)} AS TIMESTAMPTZ)
    )
  `;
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

function parseAdjustment(actor: Actor, body: unknown, preview: boolean): AdjustmentInput {
  if (!isUuid(actor.id)) invalid('El actor no es un usuario.', { created_by: actor.id });
  const input = objectOf(body);
  const occurredRaw = String(input.occurred_at ?? '').trim();
  return {
    productId: requireUuid(input.product_id, 'product_id'),
    locationId: requireUuid(input.location_id, 'location_id'),
    ownerRaw: requireOwner(input.owner_entity_id),
    lotId: input.lot_id == null || input.lot_id === '' ? null : requireUuid(input.lot_id, 'lot_id'),
    qty: requireQty(input.qty_units),
    reason: preview ? reasonForPreview(input.reason) : requireReason(input.reason),
    occurredAt: requireWhen(input.occurred_at),
    fiscalDate: isBusinessDate(occurredRaw) ? occurredRaw : resolveBusinessDate(requireWhen(input.occurred_at)),
    fiscalMode: fiscalModeOf(input.fiscal_mode),
  };
}

function objectOf(body: unknown): Record<string, unknown> {
  if (typeof body !== 'object' || body === null || Array.isArray(body)) invalid('El ajuste no es válido.', { body: 'Objeto esperado' });
  return body as Record<string, unknown>;
}

function requireOwner(value: unknown): string {
  const ownerRaw = typeof value === 'string' ? value.trim() : '';
  if (ownerRaw === '') invalid('Falta la sociedad propietaria.', { owner_entity_id: 'Obligatorio' });
  return ownerRaw;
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

function reasonForPreview(value: unknown): string {
  if (typeof value !== 'string') return 'Vista previa del ajuste';
  const text = value.trim();
  if (text.length < 3 || text.length > 500) return 'Vista previa del ajuste';
  return text;
}

function fiscalModeOf(value: unknown): FiscalMode {
  if (value === undefined || value === null || value === '') return 'auto';
  if (value === 'auto' || value === 'physical_only' || value === 'post') return value;
  invalid('El modo fiscal no es válido.', { fiscal_mode: 'auto, physical_only o post' });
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
