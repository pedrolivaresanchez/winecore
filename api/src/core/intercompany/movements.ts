import type { Decimal } from 'decimal.js';
import { sql } from '../db/sql';
import type { Tx } from '../db/writer';
import { money } from '../money';
import { businessDate } from '../time';
import { inMadridPeriod } from './calendar';
import { asDecimal, uuidIn, uuidText } from './numbers';

/**
 * A row counts only when an `ownership_out` of P.O is paired with an `ownership_in`
 * of CVPO for the same source, location, product and lot, and the out falls in the
 * month by Europe/Madrid civil date.
 *
 * A reversal (or a cancelled delivery note) nets the pair to zero: the original
 * move stays in the ledger, but it is no longer an ownership change. A transfer
 * that keeps the same owner — Bodega → almacén, both P.O — does not count, even
 * when the destination location is controlled by CVPO.
 */
export interface IntercompanyTransfer {
  sourceTable: 'sales.delivery_note_line' | 'inventory.stock_move';
  sourceId: string;
  productId: string;
  lotId: string | null;
  quantity: Decimal;
  occurredAt: string;
  occurredOn: string;
  documentNumber: string | null;
  deliveryNoteId: string | null;
}

export interface IntercompanyMovementQuery {
  sellerEntityId: string;
  buyerEntityId: string;
  periodStart: string;
  periodEnd: string;
}

export async function listPoToCvpoTransfers(
  tx: Tx,
  query: IntercompanyMovementQuery,
): Promise<IntercompanyTransfer[]> {
  const moves = await loadMoves(tx, query);
  const reversed = await loadReversed(tx, moves.map((move) => uuidText(move.id)));
  const lineIds = [...new Set(moves.flatMap((move) => (
    move.source_line_id == null ? [] : [uuidText(move.source_line_id)]
  )))];
  const notes = await loadNotesByLine(tx, lineIds);
  return pairMoves(moves, query, notes, reversed);
}

interface MoveRow {
  id: string;
  occurred_at: string;
  move_type: string;
  location_id: string;
  owner_entity_id: string;
  lot_id: string | null;
  product_id: string | null;
  qty_units: number | string;
  volume_ml: number | string;
  source_table: string;
  source_id: string;
  source_line_id: string | null;
}

interface NoteRow {
  lineId: string;
  deliveryNoteId: string;
  number: string | null;
  status: string;
}

async function loadMoves(tx: Tx, query: IntercompanyMovementQuery): Promise<MoveRow[]> {
  const from = new Date(`${query.periodStart}T00:00:00.000Z`);
  from.setUTCDate(from.getUTCDate() - 2);
  const to = new Date(`${query.periodEnd}T00:00:00.000Z`);
  to.setUTCDate(to.getUTCDate() + 3);
  const sellerId = uuidText(query.sellerEntityId);
  const buyerId = uuidText(query.buyerEntityId);
  return tx.read<MoveRow>(sql`
    SELECT id, occurred_at, move_type, location_id, owner_entity_id, lot_id, product_id,
           qty_units, volume_ml, source_table, source_id, source_line_id
    FROM inventory.stock_move
    WHERE move_type IN ('ownership_out', 'ownership_in')
      AND owner_entity_id IN (CAST(${sellerId} AS UUID), CAST(${buyerId} AS UUID))
      AND occurred_at >= ${from}
      AND occurred_at < ${to}
  `);
}

async function loadReversed(tx: Tx, moveIds: readonly string[]): Promise<Set<string>> {
  if (moveIds.length === 0) return new Set();
  const rows = await tx.read<{ reverses_move_id: string }>(`
    SELECT reverses_move_id
    FROM inventory.stock_move
    WHERE move_type = 'reversal'
      AND reverses_move_id IS NOT NULL
      AND ${uuidIn('reverses_move_id', moveIds)}
  `);
  return new Set(rows.map((row) => uuidText(row.reverses_move_id)));
}

async function loadNotesByLine(tx: Tx, lineIds: readonly string[]): Promise<Map<string, NoteRow>> {
  if (lineIds.length === 0) return new Map();
  const rows = await tx.read<{
    line_id: string;
    delivery_note_id: string;
    number: string | null;
    status: string;
  }>(`
    SELECT dnl.id AS line_id, dn.id AS delivery_note_id, dn.number, dn.status
    FROM sales.delivery_note_line dnl
    JOIN sales.delivery_note dn ON dn.id = dnl.delivery_note_id
    WHERE ${uuidIn('dnl.id', lineIds)}
  `);
  const map = new Map<string, NoteRow>();
  for (const row of rows) {
    map.set(uuidText(row.line_id), {
      lineId: uuidText(row.line_id),
      deliveryNoteId: uuidText(row.delivery_note_id),
      number: row.number,
      status: row.status,
    });
  }
  return map;
}

function pairMoves(
  moves: readonly MoveRow[],
  query: IntercompanyMovementQuery,
  notes: ReadonlyMap<string, NoteRow>,
  reversed: ReadonlySet<string>,
): IntercompanyTransfer[] {
  const ins = moves.filter((move) => move.move_type === 'ownership_in' && uuidText(move.owner_entity_id) === query.buyerEntityId);
  const used = new Set<string>();
  const transfers: IntercompanyTransfer[] = [];
  for (const out of moves) {
    if (out.move_type !== 'ownership_out') continue;
    if (uuidText(out.owner_entity_id) !== query.sellerEntityId) continue;
    const outId = uuidText(out.id);
    if (reversed.has(outId)) continue;
    const occurredAt = new Date(out.occurred_at);
    if (Number.isNaN(occurredAt.getTime())) continue;
    if (!inMadridPeriod(occurredAt, query.periodStart, query.periodEnd)) continue;
    const key = eventKey(out);
    const match = ins.find((inbound) => !used.has(uuidText(inbound.id)) && !reversed.has(uuidText(inbound.id)) && eventKey(inbound) === key);
    if (!match) continue;
    used.add(uuidText(match.id));
    const quantity = positiveQuantity(out.qty_units, out.volume_ml);
    if (quantity === null || out.product_id == null) continue;
    const lineId = out.source_line_id == null ? null : uuidText(out.source_line_id);
    const note = lineId ? notes.get(lineId) : undefined;
    if (note?.status === 'cancelled') continue;
    const useLine = lineId !== null && out.source_table === 'sales.delivery_note';
    transfers.push({
      sourceTable: useLine ? 'sales.delivery_note_line' : 'inventory.stock_move',
      sourceId: useLine && lineId ? lineId : outId,
      productId: uuidText(out.product_id),
      lotId: out.lot_id == null ? null : uuidText(out.lot_id),
      quantity,
      occurredAt: occurredAt.toISOString(),
      occurredOn: businessDate(occurredAt),
      documentNumber: note?.number ?? null,
      deliveryNoteId: note?.deliveryNoteId ?? null,
    });
  }
  return transfers.sort((left, right) => {
    const byTime = left.occurredAt.localeCompare(right.occurredAt);
    return byTime === 0 ? left.sourceId.localeCompare(right.sourceId) : byTime;
  });
}

function eventKey(move: MoveRow): string {
  return [
    move.source_table,
    uuidText(move.source_id),
    move.source_line_id == null ? '' : uuidText(move.source_line_id),
    uuidText(move.location_id),
    move.product_id == null ? '' : uuidText(move.product_id),
    move.lot_id == null ? '' : uuidText(move.lot_id),
  ].join('|');
}

function positiveQuantity(units: number | string, volumeMl: number | string): Decimal | null {
  const qty = asDecimal(units);
  if (!qty.isZero()) return qty.abs();
  const volume = asDecimal(volumeMl);
  if (volume.isZero()) return null;
  return money.mul(volume.abs(), money.fromString('0.001'));
}
