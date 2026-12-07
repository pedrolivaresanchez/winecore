import type { Actor, Writer } from '../../db/writer';
import { sql } from '../../db/sql';
import { domainError } from '../../errors';
import { newId } from '../../ids';
import { invalid, isUuid, resolveEntity } from './rows';

export interface RegisteredLot {
  id: string;
  producer_entity_id: string;
  code: string;
  kind: 'bottled';
  wine_id: string;
  vintage: number | null;
  is_organic: boolean;
  status: 'active';
  origin: 'legacy';
  notes: string | null;
  created_by: string;
}

const LOT_CODE = /^[A-Z0-9][A-Z0-9./-]{1,29}$/;

/**
 * Registers one bottled lot that was packed outside the winery (for example by a third-party
 * bottler) so its units can be loaded later with a stock adjustment. It writes the lot and its
 * audit row and nothing else: no stock move, no fiscal move, no operation.
 */
export async function registerBottledLot(writer: Writer, actor: Actor, body: unknown): Promise<RegisteredLot> {
  if (!isUuid(actor.id)) invalid('El actor no es un usuario.', { created_by: actor.id });
  const input = objectOf(body);
  const producerRaw = typeof input.producer_entity_id === 'string' ? input.producer_entity_id.trim() : '';
  if (producerRaw === '') invalid('Falta la sociedad del lote.', { producer_entity_id: 'Obligatorio' });
  const code = requireCode(input.code);
  const wineId = requireUuid(input.wine_id, 'wine_id');
  const vintage = optionalVintage(input.vintage);
  const organic = optionalBool(input.is_organic, 'is_organic', true);
  const notes = optionalNotes(input.notes);
  const id = newId();

  return writer.withWrite(actor, async (tx) => {
    const producerId = await resolveEntity(tx, producerRaw, 'producer_entity_id');
    const wines = await tx.read<{ is_active: boolean }>(sql`
      SELECT is_active FROM catalog.wine WHERE id = CAST(${wineId} AS UUID)
    `);
    const wine = wines[0];
    if (!wine) invalid('El vino no existe.', { wine_id: 'No existe' });
    if (wine.is_active !== true) invalid('El vino no está activo.', { wine_id: 'El vino no está activo' });
    const taken = await tx.read<{ id: string }>(sql`
      SELECT id::VARCHAR AS id FROM inventory.lot
      WHERE producer_entity_id = CAST(${producerId} AS UUID) AND code = ${code}
    `);
    if (taken.length > 0) {
      throw domainError('WC_VALIDATION', { code: 'Ya existe un lote con este código' }, { existing_id: String(taken[0]?.id) });
    }
    const stored: RegisteredLot = {
      id,
      producer_entity_id: producerId,
      code,
      kind: 'bottled',
      wine_id: wineId,
      vintage,
      is_organic: organic,
      status: 'active',
      origin: 'legacy',
      notes,
      created_by: actor.id,
    };
    tx.write(sql`
      INSERT INTO inventory.lot (
        id, producer_entity_id, code, kind, wine_id, vintage, is_organic, status, origin, notes
      ) VALUES (
        CAST(${id} AS UUID),
        CAST(${producerId} AS UUID),
        ${code},
        'bottled',
        CAST(${wineId} AS UUID),
        ${vintage},
        ${organic},
        'active',
        'legacy',
        ${notes}
      )
    `);
    tx.audit({ table: 'inventory.lot', rowId: id, action: 'INSERT', before: null, after: stored });
    return stored;
  });
}

function objectOf(body: unknown): Record<string, unknown> {
  if (typeof body !== 'object' || body === null || Array.isArray(body)) invalid('El lote no es válido.', { body: 'Objeto esperado' });
  return body as Record<string, unknown>;
}

function requireUuid(value: unknown, field: string): string {
  if (typeof value !== 'string' || !isUuid(value)) invalid('Identificador no válido.', { [field]: 'UUID no válido' });
  return value.toLowerCase();
}

function requireCode(value: unknown): string {
  if (typeof value !== 'string') invalid('El código del lote es obligatorio.', { code: 'Obligatorio' });
  const code = value.trim().toUpperCase();
  if (!LOT_CODE.test(code)) invalid('El código del lote no es válido (2 a 30 caracteres: letras, cifras, punto, barra o guion).', { code: 'Código no válido' });
  return code;
}

function optionalVintage(value: unknown): number | null {
  if (value === undefined || value === null) return null;
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 1990 || value > 2100) {
    invalid('La añada debe estar entre 1990 y 2100.', { vintage: 'Entre 1990 y 2100' });
  }
  return value;
}

function optionalBool(value: unknown, field: string, fallback: boolean): boolean {
  if (value === undefined || value === null) return fallback;
  if (typeof value !== 'boolean') invalid('Valor no válido.', { [field]: 'Verdadero o falso' });
  return value;
}

function optionalNotes(value: unknown): string | null {
  if (value === undefined || value === null) return null;
  if (typeof value !== 'string') invalid('Las notas no son válidas.', { notes: 'Texto esperado' });
  const text = value.trim();
  if (text === '') return null;
  if (text.length > 500) invalid('Las notas admiten hasta 500 caracteres.', { notes: 'Hasta 500 caracteres' });
  return text;
}
