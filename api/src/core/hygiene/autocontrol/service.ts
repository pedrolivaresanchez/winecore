import type { Tx, Writer } from '../../db/writer';
import { sql } from '../../db/sql';
import { domainError } from '../../errors';
import { newId } from '../../ids';
import { businessDate } from '../../time';
import { isBusinessDate } from '../../inventory/periods';
import {
  actorFor,
  decodeOpCursor,
  encodeOpCursor,
  intOf,
  invalid,
  parseLimit,
  readJson,
  requireBool,
  requireText,
  requireUuid,
  slicePage,
  textOf,
  type ListBody,
} from '../../cellar/service/http';
import {
  MAINTENANCE_ITEMS,
  WEEKDAY_LABELS,
  addCivilDays,
  annotatedLabel,
  areaLabel,
  civilAge,
  crlDisplay,
  crlOutOfRange,
  formatDmy,
  isCleaningArea,
  isMaintenanceCode,
  isMonday,
  lateEntry,
  weekEnd,
  CRL_WARNING,
  type Mark,
} from './rules';

const MADRID_DAY = (column: string) => `(${column} AT TIME ZONE 'Europe/Madrid')::DATE`;

export interface Stamp {
  created_at: string;
  created_by: string;
  entered_late: boolean;
  annotated_on: string | null;
  annotated_label: string | null;
}

export interface MaintenanceItem {
  code: string;
  label: string;
  result: Mark;
}

export interface MaintenanceRecord extends Stamp {
  id: string;
  checked_on: string;
  responsible: string;
  signature: string;
  no_incidents: boolean;
  items?: MaintenanceItem[];
  si_count: number;
  no_count: number;
  blank_count: number;
  warnings: string[];
}

export interface So2Record extends Stamp {
  id: string;
  dosed_on: string;
  lot_code: string;
  product_name: string;
  stage: string;
  so2_lot: string;
  dose: string;
  signature: string;
  warnings: string[];
}

export interface CleaningMark {
  area: string;
  label: string;
  day: number;
  executed: boolean;
  watched: boolean;
}

export interface CleaningRecord extends Stamp {
  id: string;
  week_start: string;
  week_end: string;
  execution_responsible: string;
  surveillance_responsible: string;
  no_incidents: boolean;
  closed_days: number[];
  marks?: CleaningMark[];
  mark_count: number;
  warnings: string[];
}

export interface WaterRecord extends Stamp {
  id: string;
  sampled_on: string;
  sampled_time: string;
  sampling_point: string;
  crl_mg_l: string;
  crl_display: string;
  crl_out_of_range: boolean;
  organoleptic: 'C' | 'NC';
  responsible: string;
  signature: string;
  warnings: string[];
}

export interface IncidentRecord extends Stamp {
  id: string;
  occurred_on: string;
  description: string;
  corrective_action: string;
  signature: string;
  maintenance_check_id: string | null;
  cleaning_week_id: string | null;
  source_label: string | null;
  warnings: string[];
}

interface Window {
  from: string | null;
  to: string | null;
}

function todayOf(): string {
  return businessDate(new Date());
}

function readWindow(url: URL): Window {
  const from = url.searchParams.get('from');
  const to = url.searchParams.get('to');
  if (from && !isBusinessDate(from)) invalid({ from: 'Debe ser una fecha YYYY-MM-DD' });
  if (to && !isBusinessDate(to)) invalid({ to: 'Debe ser una fecha YYYY-MM-DD' });
  if (from && to && from > to) invalid({ to: 'El periodo está al revés' });
  return { from, to };
}

function requirePeriod(url: URL): { from: string; to: string } {
  const window = readWindow(url);
  if (!window.from) invalid({ from: 'Indica desde' });
  if (!window.to) invalid({ to: 'Indica hasta' });
  if (civilAge(window.from, window.to) > 366) invalid({ to: 'El periodo no puede pasar de un año' });
  return { from: window.from, to: window.to };
}

export function wantsPdf(request: Request): boolean {
  return new URL(request.url).searchParams.get('format') === 'pdf';
}

function requireDay(value: unknown, field: string, today: string): string {
  const day = requireText(value, field, 10);
  if (!isBusinessDate(day)) invalid({ [field]: 'Debe ser una fecha YYYY-MM-DD' });
  if (day > today) invalid({ [field]: 'La fecha no puede ser futura' });
  return day;
}

function person(value: unknown, field: string): string {
  const text = requireText(value, field, 120);
  if (text.length < 2) invalid({ [field]: 'Mínimo 2 caracteres' });
  return text;
}

function shortText(value: unknown, field: string, max: number, min = 1): string {
  const text = requireText(value, field, max);
  if (text.length < min) invalid({ [field]: `Mínimo ${min} caracteres` });
  return text;
}

function flag(value: unknown): boolean {
  return value === true || value === 'true';
}

function dayText(value: unknown): string {
  const text = String(value ?? '').slice(0, 10);
  if (!isBusinessDate(text)) throw new Error('Fecha de registro ilegible');
  return text;
}

function stampOf(row: Record<string, unknown>, recordDate: string): Stamp {
  const createdOn = dayText(row.created_on);
  const late = lateEntry(recordDate, createdOn);
  return {
    created_at: textOf(row.created_at),
    created_by: textOf(row.created_by),
    entered_late: late.entered_late,
    annotated_on: late.annotated_on,
    annotated_label: annotatedLabel(late.annotated_on),
  };
}

function sqlAnd(parts: Array<string | null | undefined>): string {
  const kept = parts.filter((part): part is string => Boolean(part) && part !== 'TRUE');
  return kept.length === 0 ? 'TRUE' : kept.join(' AND ');
}

function dateSpan(expr: string, window: Window): string {
  const parts: string[] = [];
  if (window.from) parts.push(`${expr} >= CAST(${sql`${window.from}`} AS DATE)`);
  if (window.to) parts.push(`${expr} <= CAST(${sql`${window.to}`} AS DATE)`);
  return parts.length === 0 ? 'TRUE' : parts.join(' AND ');
}

function cursorClause(dayExpr: string, idExpr: string, cursor: { occurredAt: string; id: string } | null): string {
  if (!cursor) return 'TRUE';
  if (!isBusinessDate(cursor.occurredAt)) invalid({ cursor: 'Cursor no válido' });
  return `(${dayExpr} < CAST(${sql`${cursor.occurredAt}`} AS DATE) OR (${dayExpr} = CAST(${sql`${cursor.occurredAt}`} AS DATE) AND ${idExpr} < CAST(${sql`${cursor.id}`} AS UUID)))`;
}

interface IncidentDraft {
  occurred_on: string;
  description: string;
  corrective_action: string;
  signature: string;
}

function parseIncidentDraft(value: unknown, today: string): IncidentDraft | null {
  if (value === undefined || value === null) return null;
  if (typeof value !== 'object' || Array.isArray(value)) invalid({ incident: 'La incidencia debe ser un objeto' });
  const body = value as Record<string, unknown>;
  return {
    occurred_on: requireDay(body.occurred_on, 'incident.occurred_on', today),
    description: shortText(body.description, 'incident.description', 2000, 2),
    corrective_action: shortText(body.corrective_action, 'incident.corrective_action', 2000, 2),
    signature: person(body.signature, 'incident.signature'),
  };
}

async function insertIncident(
  tx: Tx,
  draft: IncidentDraft,
  link: { maintenanceId: string | null; cleaningId: string | null },
  actorId: string,
): Promise<string> {
  const id = newId();
  tx.write(sql`
    INSERT INTO hygiene.corrective_incident (
      id, occurred_on, description, corrective_action, signature,
      maintenance_check_id, cleaning_week_id, created_by
    ) VALUES (
      CAST(${id} AS UUID),
      CAST(${draft.occurred_on} AS DATE),
      ${draft.description},
      ${draft.corrective_action},
      ${draft.signature},
      CAST(${link.maintenanceId} AS UUID),
      CAST(${link.cleaningId} AS UUID),
      ${actorId}
    )
  `);
  tx.audit({
    table: 'hygiene.corrective_incident',
    rowId: id,
    action: 'INSERT',
    before: null,
    after: { ...draft, ...link },
  });
  return id;
}

function parseMaintenanceItems(value: unknown): { code: string; result: Mark }[] {
  if (!Array.isArray(value)) invalid({ items: 'Indica cada punto del plan' });
  const seen = new Set<string>();
  const out: { code: string; result: Mark }[] = [];
  for (const row of value) {
    if (!row || typeof row !== 'object') invalid({ items: 'Cada punto es un objeto' });
    const body = row as Record<string, unknown>;
    const code = requireText(body.code, 'items', 40);
    if (!isMaintenanceCode(code)) invalid({ items: `«${code}» no está en la hoja` });
    if (seen.has(code)) invalid({ items: 'Hay un punto repetido' });
    seen.add(code);
    const result = body.result;
    if (result !== 'si' && result !== 'no' && result !== 'blank') {
      invalid({ items: 'Cada punto es si, no o blank' });
    }
    out.push({ code, result });
  }
  for (const item of MAINTENANCE_ITEMS) {
    if (!seen.has(item.code)) invalid({ items: `Falta «${item.label}»` });
  }
  return out;
}

export async function createMaintenance(writer: Writer, request: Request): Promise<MaintenanceRecord> {
  const body = await readBody(request);
  const today = todayOf();
  const checkedOn = requireDay(body.checked_on, 'checked_on', today);
  const responsible = person(body.responsible, 'responsible');
  const signature = person(body.signature, 'signature');
  const noIncidents = requireBool(body.no_incidents, 'no_incidents');
  const items = parseMaintenanceItems(body.items);
  const incident = parseIncidentDraft(body.incident, today);
  if (noIncidents && incident) invalid({ incident: 'Un control sin incidencias no lleva una incidencia' });
  const actor = actorFor(request, 'vigilancia de mantenimiento');
  const id = newId();
  await writer.withWrite(actor, async (tx) => {
    tx.write(sql`
      INSERT INTO hygiene.maintenance_check (id, checked_on, responsible, signature, no_incidents, created_by)
      VALUES (
        CAST(${id} AS UUID), CAST(${checkedOn} AS DATE), ${responsible}, ${signature}, ${noIncidents}, ${actor.id}
      )
    `);
    for (const item of items) {
      if (item.result === 'blank') continue;
      tx.write(sql`
        INSERT INTO hygiene.maintenance_check_item (check_id, item_code, result)
        VALUES (CAST(${id} AS UUID), ${item.code}, ${item.result})
      `);
    }
    tx.audit({
      table: 'hygiene.maintenance_check',
      rowId: id,
      action: 'INSERT',
      before: null,
      after: { checked_on: checkedOn, responsible, signature, no_incidents: noIncidents, items },
    });
    if (incident) await insertIncident(tx, incident, { maintenanceId: id, cleaningId: null }, actor.id);
  });
  return getMaintenance(writer, id);
}

export async function listMaintenance(writer: Writer, request: Request): Promise<ListBody<MaintenanceRecord>> {
  const url = new URL(request.url);
  const window = readWindow(url);
  const limit = parseLimit(url.searchParams.get('limit'));
  const cursor = decodeOpCursor(url.searchParams.get('cursor'));
  const windowFilter = dateSpan('checked_on', window);
  const filter = sqlAnd([windowFilter, cursorClause('checked_on', 'id', cursor)]);
  const total = await count(writer, `SELECT count(*)::VARCHAR AS total FROM hygiene.maintenance_check WHERE ${windowFilter}`);
  const rows = await writer.read<Record<string, unknown>>(`
    SELECT id::VARCHAR AS id, checked_on::VARCHAR AS checked_on, responsible, signature, no_incidents,
           created_by, created_at, ${MADRID_DAY('created_at')}::VARCHAR AS created_on,
           (SELECT count(*) FROM hygiene.maintenance_check_item i WHERE i.check_id = hygiene.maintenance_check.id AND i.result = 'si') AS si_count,
           (SELECT count(*) FROM hygiene.maintenance_check_item i WHERE i.check_id = hygiene.maintenance_check.id AND i.result = 'no') AS no_count
    FROM hygiene.maintenance_check
    WHERE ${filter}
    ORDER BY checked_on DESC, id DESC
    LIMIT ${limit + 1}
  `);
  const items = rows.map(maintenanceSummary);
  return slicePage(items, limit, total, (row) => encodeOpCursor(row.checked_on, row.id));
}

export async function getMaintenance(writer: Writer, id: string): Promise<MaintenanceRecord> {
  const checkId = uuidOrNotFound(id);
  const rows = await writer.read<Record<string, unknown>>(`
    SELECT id::VARCHAR AS id, checked_on::VARCHAR AS checked_on, responsible, signature, no_incidents,
           created_by, created_at, ${MADRID_DAY('created_at')}::VARCHAR AS created_on
    FROM hygiene.maintenance_check
    WHERE id = CAST(${sql`${checkId}`} AS UUID)
  `);
  const row = rows[0];
  if (!row) throw domainError('WC_NOT_FOUND');
  const itemRows = await writer.read<Record<string, unknown>>(sql`
    SELECT item_code, result FROM hygiene.maintenance_check_item WHERE check_id = CAST(${checkId} AS UUID)
  `);
  return maintenanceFull(row, itemRows);
}

export async function maintenanceForPdf(writer: Writer, request: Request): Promise<{ period: { from: string; to: string }; records: MaintenanceRecord[] }> {
  const period = requirePeriod(new URL(request.url));
  const rows = await writer.read<Record<string, unknown>>(`
    SELECT id::VARCHAR AS id, checked_on::VARCHAR AS checked_on, responsible, signature, no_incidents,
           created_by, created_at, ${MADRID_DAY('created_at')}::VARCHAR AS created_on
    FROM hygiene.maintenance_check
    WHERE ${dateSpan('checked_on', period)}
    ORDER BY checked_on, id
  `);
  const ids = rows.map((row) => textOf(row.id));
  const itemRows = ids.length === 0 ? [] : await writer.read<Record<string, unknown>>(`
    SELECT check_id::VARCHAR AS check_id, item_code, result
    FROM hygiene.maintenance_check_item
    WHERE check_id IN (${ids.map((id) => sql`CAST(${id} AS UUID)`).join(', ')})
  `);
  const byCheck = new Map<string, Record<string, unknown>[]>();
  for (const item of itemRows) {
    const key = textOf(item.check_id);
    const list = byCheck.get(key) ?? [];
    list.push(item);
    byCheck.set(key, list);
  }
  return { period, records: rows.map((row) => maintenanceFull(row, byCheck.get(textOf(row.id)) ?? [])) };
}

function maintenanceSummary(row: Record<string, unknown>): MaintenanceRecord {
  const si = intOf(row.si_count);
  const no = intOf(row.no_count);
  return {
    ...stampOf(row, dayText(row.checked_on)),
    id: textOf(row.id),
    checked_on: dayText(row.checked_on),
    responsible: textOf(row.responsible),
    signature: textOf(row.signature),
    no_incidents: flag(row.no_incidents),
    si_count: si,
    no_count: no,
    blank_count: MAINTENANCE_ITEMS.length - si - no,
    warnings: [],
  };
}

function maintenanceFull(row: Record<string, unknown>, itemRows: Record<string, unknown>[]): MaintenanceRecord {
  const stored = new Map(itemRows.map((item) => [textOf(item.item_code), textOf(item.result)]));
  const items: MaintenanceItem[] = MAINTENANCE_ITEMS.map((item) => {
    const result = stored.get(item.code);
    return { code: item.code, label: item.label, result: result === 'si' || result === 'no' ? result : 'blank' };
  });
  const summary = maintenanceSummary({
    ...row,
    si_count: items.filter((item) => item.result === 'si').length,
    no_count: items.filter((item) => item.result === 'no').length,
  });
  return { ...summary, items };
}

export async function createSo2(writer: Writer, request: Request): Promise<So2Record> {
  const body = await readBody(request);
  const today = todayOf();
  const dosedOn = requireDay(body.dosed_on, 'dosed_on', today);
  const lotCode = shortText(body.lot_code, 'lot_code', 80);
  const productName = shortText(body.product_name, 'product_name', 200);
  const stage = shortText(body.stage, 'stage', 80);
  const so2Lot = shortText(body.so2_lot, 'so2_lot', 40);
  const dose = shortText(body.dose, 'dose', 40);
  const signature = person(body.signature, 'signature');
  const actor = actorFor(request, 'dosificación de SO2');
  const id = newId();
  await writer.withWrite(actor, async (tx) => {
    tx.write(sql`
      INSERT INTO hygiene.so2_dose (id, dosed_on, lot_code, product_name, stage, so2_lot, dose, signature, created_by)
      VALUES (
        CAST(${id} AS UUID), CAST(${dosedOn} AS DATE), ${lotCode}, ${productName}, ${stage}, ${so2Lot}, ${dose},
        ${signature}, ${actor.id}
      )
    `);
    tx.audit({
      table: 'hygiene.so2_dose',
      rowId: id,
      action: 'INSERT',
      before: null,
      after: { dosed_on: dosedOn, lot_code: lotCode, product_name: productName, stage, so2_lot: so2Lot, dose, signature },
    });
  });
  return getSo2(writer, id);
}

export async function listSo2(writer: Writer, request: Request): Promise<ListBody<So2Record>> {
  return listSimple(writer, request, 'hygiene.so2_dose', 'dosed_on', so2Of, (row) => row.dosed_on);
}

export async function getSo2(writer: Writer, id: string): Promise<So2Record> {
  return one(writer, 'hygiene.so2_dose', id, so2Of);
}

export async function so2ForPdf(writer: Writer, request: Request) {
  return periodOf(writer, request, 'hygiene.so2_dose', 'dosed_on', so2Of);
}

function so2Of(row: Record<string, unknown>): So2Record {
  const dosedOn = dayText(row.dosed_on);
  return {
    ...stampOf(row, dosedOn),
    id: textOf(row.id),
    dosed_on: dosedOn,
    lot_code: textOf(row.lot_code),
    product_name: textOf(row.product_name),
    stage: textOf(row.stage),
    so2_lot: textOf(row.so2_lot),
    dose: textOf(row.dose),
    signature: textOf(row.signature),
    warnings: [],
  };
}

interface CleaningMarkInput {
  area: string;
  day: number;
  executed: boolean;
  watched: boolean;
}

function parseCleaning(body: Record<string, unknown>, today: string): {
  weekStart: string;
  execution: string;
  surveillance: string;
  noIncidents: boolean;
  closed: number[];
  marks: CleaningMarkInput[];
  incident: IncidentDraft | null;
} {
  const weekStart = requireText(body.week_start, 'week_start', 10);
  if (!isBusinessDate(weekStart)) invalid({ week_start: 'Debe ser una fecha YYYY-MM-DD' });
  if (!isMonday(weekStart)) invalid({ week_start: 'La semana empieza en lunes' });
  if (weekStart > today) invalid({ week_start: 'La semana no puede ser futura' });
  const execution = person(body.execution_responsible, 'execution_responsible');
  const surveillance = person(body.surveillance_responsible, 'surveillance_responsible');
  const noIncidents = requireBool(body.no_incidents, 'no_incidents');
  const incident = parseIncidentDraft(body.incident, today);
  if (noIncidents && incident) invalid({ incident: 'Una semana sin incidencias no lleva una incidencia' });
  if (!Array.isArray(body.closed_days)) invalid({ closed_days: 'Indica los días cerrados, aunque sea una lista vacía' });
  const closed: number[] = [];
  for (const day of body.closed_days) {
    if (typeof day !== 'number' || !Number.isInteger(day) || day < 0 || day > 6) {
      invalid({ closed_days: 'Cada día es un índice de 0 (lunes) a 6 (domingo)' });
    }
    if (closed.includes(day)) invalid({ closed_days: 'Hay un día repetido' });
    closed.push(day);
  }
  if (!Array.isArray(body.marks)) invalid({ marks: 'Indica las marcas, aunque sea una lista vacía' });
  const marks: CleaningMarkInput[] = [];
  const seen = new Set<string>();
  for (const row of body.marks) {
    if (!row || typeof row !== 'object') invalid({ marks: 'Cada marca es un objeto' });
    const mark = row as Record<string, unknown>;
    const area = requireText(mark.area, 'marks', 40);
    if (!isCleaningArea(area)) invalid({ marks: `«${area}» no está en la hoja` });
    if (typeof mark.day !== 'number' || !Number.isInteger(mark.day) || mark.day < 0 || mark.day > 6) {
      invalid({ marks: 'El día es un índice de 0 (lunes) a 6 (domingo)' });
    }
    const key = `${area}:${mark.day}`;
    if (seen.has(key)) invalid({ marks: 'Hay una marca repetida' });
    seen.add(key);
    if (closed.includes(mark.day)) invalid({ marks: `${WEEKDAY_LABELS[mark.day]} está cerrado` });
    const dayDate = addCivilDays(weekStart, mark.day);
    if (dayDate > today) invalid({ marks: `No se anota ${WEEKDAY_LABELS[mark.day]}: todavía no ha llegado` });
    const executed = requireBool(mark.executed, 'marks.executed');
    const watched = requireBool(mark.watched, 'marks.watched');
    if (!executed && !watched) invalid({ marks: 'Una marca es ejecución, vigilancia o las dos' });
    marks.push({ area, day: mark.day, executed, watched });
  }
  return { weekStart, execution, surveillance, noIncidents, closed, marks, incident };
}

export async function createCleaning(writer: Writer, request: Request): Promise<CleaningRecord> {
  const parsed = parseCleaning(await readBody(request), todayOf());
  const actor = actorFor(request, 'vigilancia de limpieza');
  const id = newId();
  await writer.withWrite(actor, async (tx) => {
    const existing = await tx.read<{ id: string }>(sql`
      SELECT id::VARCHAR AS id FROM hygiene.cleaning_week WHERE week_start = CAST(${parsed.weekStart} AS DATE)
    `);
    if (existing.length > 0) invalid({ week_start: 'Esa semana ya está anotada' });
    tx.write(sql`
      INSERT INTO hygiene.cleaning_week (
        id, week_start, execution_responsible, surveillance_responsible, no_incidents, created_by
      ) VALUES (
        CAST(${id} AS UUID), CAST(${parsed.weekStart} AS DATE), ${parsed.execution}, ${parsed.surveillance},
        ${parsed.noIncidents}, ${actor.id}
      )
    `);
    for (const day of parsed.closed) {
      tx.write(sql`
        INSERT INTO hygiene.cleaning_week_closed (week_id, day_index)
        VALUES (CAST(${id} AS UUID), ${day})
      `);
    }
    for (const mark of parsed.marks) {
      tx.write(sql`
        INSERT INTO hygiene.cleaning_week_mark (week_id, area_code, day_index, executed, watched)
        VALUES (CAST(${id} AS UUID), ${mark.area}, ${mark.day}, ${mark.executed}, ${mark.watched})
      `);
    }
    tx.audit({
      table: 'hygiene.cleaning_week',
      rowId: id,
      action: 'INSERT',
      before: null,
      after: parsed,
    });
    if (parsed.incident) await insertIncident(tx, parsed.incident, { maintenanceId: null, cleaningId: id }, actor.id);
  });
  return getCleaning(writer, id);
}

export async function listCleaning(writer: Writer, request: Request): Promise<ListBody<CleaningRecord>> {
  const url = new URL(request.url);
  const window = readWindow(url);
  const limit = parseLimit(url.searchParams.get('limit'));
  const cursor = decodeOpCursor(url.searchParams.get('cursor'));
  const windowFilter = dateSpan('week_start', window);
  const filter = sqlAnd([windowFilter, cursorClause('week_start', 'id', cursor)]);
  const total = await count(writer, `SELECT count(*)::VARCHAR AS total FROM hygiene.cleaning_week WHERE ${windowFilter}`);
  const rows = await writer.read<Record<string, unknown>>(`
    SELECT id::VARCHAR AS id, week_start::VARCHAR AS week_start, execution_responsible, surveillance_responsible,
           no_incidents, created_by, created_at, ${MADRID_DAY('created_at')}::VARCHAR AS created_on,
           (SELECT count(*) FROM hygiene.cleaning_week_mark m WHERE m.week_id = hygiene.cleaning_week.id) AS mark_count,
           (SELECT string_agg(c.day_index::VARCHAR, ',' ORDER BY c.day_index) FROM hygiene.cleaning_week_closed c WHERE c.week_id = hygiene.cleaning_week.id) AS closed_days
    FROM hygiene.cleaning_week
    WHERE ${filter}
    ORDER BY week_start DESC, id DESC
    LIMIT ${limit + 1}
  `);
  return slicePage(rows.map((row) => cleaningSummary(row)), limit, total, (row) => encodeOpCursor(row.week_start, row.id));
}

export async function getCleaning(writer: Writer, id: string): Promise<CleaningRecord> {
  const weekId = uuidOrNotFound(id);
  const rows = await writer.read<Record<string, unknown>>(`
    SELECT id::VARCHAR AS id, week_start::VARCHAR AS week_start, execution_responsible, surveillance_responsible,
           no_incidents, created_by, created_at, ${MADRID_DAY('created_at')}::VARCHAR AS created_on
    FROM hygiene.cleaning_week
    WHERE id = CAST(${sql`${weekId}`} AS UUID)
  `);
  const row = rows[0];
  if (!row) throw domainError('WC_NOT_FOUND');
  const closed = await writer.read<Record<string, unknown>>(sql`
    SELECT day_index FROM hygiene.cleaning_week_closed WHERE week_id = CAST(${weekId} AS UUID) ORDER BY day_index
  `);
  const marks = await writer.read<Record<string, unknown>>(sql`
    SELECT area_code, day_index, executed, watched
    FROM hygiene.cleaning_week_mark WHERE week_id = CAST(${weekId} AS UUID)
  `);
  return cleaningFull(row, closed, marks);
}

export async function cleaningForPdf(writer: Writer, request: Request): Promise<{ period: { from: string; to: string }; records: CleaningRecord[] }> {
  const period = requirePeriod(new URL(request.url));
  const rows = await writer.read<Record<string, unknown>>(`
    SELECT id::VARCHAR AS id, week_start::VARCHAR AS week_start, execution_responsible, surveillance_responsible,
           no_incidents, created_by, created_at, ${MADRID_DAY('created_at')}::VARCHAR AS created_on
    FROM hygiene.cleaning_week
    WHERE ${dateSpan('week_start', period)}
    ORDER BY week_start, id
  `);
  const ids = rows.map((row) => textOf(row.id));
  if (ids.length === 0) return { period, records: [] };
  const inList = ids.map((id) => sql`CAST(${id} AS UUID)`).join(', ');
  const closed = await writer.read<Record<string, unknown>>(`
    SELECT week_id::VARCHAR AS week_id, day_index FROM hygiene.cleaning_week_closed WHERE week_id IN (${inList})
  `);
  const marks = await writer.read<Record<string, unknown>>(`
    SELECT week_id::VARCHAR AS week_id, area_code, day_index, executed, watched
    FROM hygiene.cleaning_week_mark WHERE week_id IN (${inList})
  `);
  return {
    period,
    records: rows.map((row) => cleaningFull(
      row,
      closed.filter((item) => textOf(item.week_id) === textOf(row.id)),
      marks.filter((item) => textOf(item.week_id) === textOf(row.id)),
    )),
  };
}

function closedDaysOf(value: unknown): number[] {
  if (value == null) return [];
  if (Array.isArray(value)) return value.map((item) => intOf(item)).sort((a, b) => a - b);
  const text = String(value).trim();
  if (text === '' || text === '[]') return [];
  return text.replace(/^\[|\]$/g, '').split(',').map((part) => intOf(part.trim())).filter((day) => day >= 0);
}

function cleaningSummary(row: Record<string, unknown>, closed: number[] = closedDaysOf(row.closed_days)): CleaningRecord {
  const start = dayText(row.week_start);
  return {
    ...stampOf(row, weekEnd(start)),
    id: textOf(row.id),
    week_start: start,
    week_end: weekEnd(start),
    execution_responsible: textOf(row.execution_responsible),
    surveillance_responsible: textOf(row.surveillance_responsible),
    no_incidents: flag(row.no_incidents),
    closed_days: closed,
    mark_count: intOf(row.mark_count ?? 0),
    warnings: [],
  };
}

function cleaningFull(row: Record<string, unknown>, closedRows: Record<string, unknown>[], markRows: Record<string, unknown>[]): CleaningRecord {
  const closed = closedRows.map((item) => intOf(item.day_index)).sort((a, b) => a - b);
  const marks: CleaningMark[] = markRows.map((item) => ({
    area: textOf(item.area_code),
    label: areaLabel(textOf(item.area_code)),
    day: intOf(item.day_index),
    executed: flag(item.executed),
    watched: flag(item.watched),
  }));
  const summary = cleaningSummary({ ...row, mark_count: marks.length, closed_days: closed }, closed);
  return { ...summary, marks };
}

function parseCrl(value: unknown): string {
  if (typeof value !== 'string' || !/^\d{1,3}(\.\d{1,3})?$/.test(value.trim())) {
    invalid({ crl_mg_l: 'Debe ser un número con punto y hasta 3 decimales, p. ej. 0.500' });
  }
  const [whole, frac = ''] = value.trim().split('.');
  return `${whole}.${frac.padEnd(3, '0')}`;
}

function parseTime(value: unknown): string {
  const text = requireText(value, 'sampled_time', 5);
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(text)) invalid({ sampled_time: 'Debe ser una hora HH:MM' });
  return text;
}

export async function createWater(writer: Writer, request: Request): Promise<WaterRecord> {
  const body = await readBody(request);
  const today = todayOf();
  const sampledOn = requireDay(body.sampled_on, 'sampled_on', today);
  const sampledTime = parseTime(body.sampled_time);
  const point = shortText(body.sampling_point, 'sampling_point', 120);
  const crl = parseCrl(body.crl_mg_l);
  const organoleptic = body.organoleptic;
  if (organoleptic !== 'C' && organoleptic !== 'NC') invalid({ organoleptic: 'Debe ser C o NC' });
  const responsible = person(body.responsible, 'responsible');
  const signature = person(body.signature, 'signature');
  const actor = actorFor(request, 'control del agua');
  const id = newId();
  await writer.withWrite(actor, async (tx) => {
    tx.write(sql`
      INSERT INTO hygiene.water_check (
        id, sampled_on, sampled_time, sampling_point, crl_mg_l, organoleptic, responsible, signature, created_by
      ) VALUES (
        CAST(${id} AS UUID), CAST(${sampledOn} AS DATE), ${sampledTime}, ${point},
        CAST(${crl} AS DECIMAL(6,3)), ${organoleptic}, ${responsible}, ${signature}, ${actor.id}
      )
    `);
    tx.audit({
      table: 'hygiene.water_check',
      rowId: id,
      action: 'INSERT',
      before: null,
      after: { sampled_on: sampledOn, sampled_time: sampledTime, sampling_point: point, crl_mg_l: crl, organoleptic, responsible, signature },
    });
  });
  return getWater(writer, id);
}

export async function listWater(writer: Writer, request: Request) {
  return listSimple(writer, request, 'hygiene.water_check', 'sampled_on', waterOf, (row) => row.sampled_on);
}

export async function getWater(writer: Writer, id: string) {
  return one(writer, 'hygiene.water_check', id, waterOf);
}

export async function waterForPdf(writer: Writer, request: Request) {
  return periodOf(writer, request, 'hygiene.water_check', 'sampled_on', waterOf);
}

function waterOf(row: Record<string, unknown>): WaterRecord {
  const sampledOn = dayText(row.sampled_on);
  const crl = Number(row.crl_mg_l).toFixed(3);
  const out = crlOutOfRange(crl);
  return {
    ...stampOf(row, sampledOn),
    id: textOf(row.id),
    sampled_on: sampledOn,
    sampled_time: textOf(row.sampled_time).slice(0, 5),
    sampling_point: textOf(row.sampling_point),
    crl_mg_l: crl,
    crl_display: crlDisplay(crl),
    crl_out_of_range: out,
    organoleptic: textOf(row.organoleptic) === 'NC' ? 'NC' : 'C',
    responsible: textOf(row.responsible),
    signature: textOf(row.signature),
    warnings: out ? [CRL_WARNING] : [],
  };
}

async function assertOpenCheck(tx: Tx, kind: 'maintenance' | 'cleaning', id: string): Promise<void> {
  if (kind === 'maintenance') {
    const rows = await tx.read<{ no_incidents: unknown }>(sql`
      SELECT no_incidents FROM hygiene.maintenance_check WHERE id = CAST(${id} AS UUID)
    `);
    if (rows.length === 0) invalid({ maintenance_check_id: 'No existe esa vigilancia' });
    if (flag(rows[0]?.no_incidents)) invalid({ maintenance_check_id: 'El control está marcado sin incidencias' });
    return;
  }
  const rows = await tx.read<{ no_incidents: unknown }>(sql`
    SELECT no_incidents FROM hygiene.cleaning_week WHERE id = CAST(${id} AS UUID)
  `);
  if (rows.length === 0) invalid({ cleaning_week_id: 'No existe esa semana' });
  if (flag(rows[0]?.no_incidents)) invalid({ cleaning_week_id: 'La semana está marcada sin incidencias' });
}

export async function createIncident(writer: Writer, request: Request): Promise<IncidentRecord> {
  const body = await readBody(request);
  const today = todayOf();
  const occurredOn = requireDay(body.occurred_on, 'occurred_on', today);
  const description = shortText(body.description, 'description', 2000, 2);
  const action = shortText(body.corrective_action, 'corrective_action', 2000, 2);
  const signature = person(body.signature, 'signature');
  const maintenanceId = optionalUuid(body.maintenance_check_id, 'maintenance_check_id');
  const cleaningId = optionalUuid(body.cleaning_week_id, 'cleaning_week_id');
  if (maintenanceId && cleaningId) invalid({ cleaning_week_id: 'La incidencia se vincula a un solo control' });
  const actor = actorFor(request, 'incidencia de autocontrol');
  const id = newId();
  await writer.withWrite(actor, async (tx) => {
    if (maintenanceId) await assertOpenCheck(tx, 'maintenance', maintenanceId);
    if (cleaningId) await assertOpenCheck(tx, 'cleaning', cleaningId);
    tx.write(sql`
      INSERT INTO hygiene.corrective_incident (
        id, occurred_on, description, corrective_action, signature,
        maintenance_check_id, cleaning_week_id, created_by
      ) VALUES (
        CAST(${id} AS UUID), CAST(${occurredOn} AS DATE), ${description}, ${action}, ${signature},
        CAST(${maintenanceId} AS UUID), CAST(${cleaningId} AS UUID), ${actor.id}
      )
    `);
    tx.audit({
      table: 'hygiene.corrective_incident',
      rowId: id,
      action: 'INSERT',
      before: null,
      after: { occurred_on: occurredOn, description, corrective_action: action, signature, maintenance_check_id: maintenanceId, cleaning_week_id: cleaningId },
    });
  });
  return getIncident(writer, id);
}

export async function listIncidents(writer: Writer, request: Request) {
  const url = new URL(request.url);
  const window = readWindow(url);
  const limit = parseLimit(url.searchParams.get('limit'));
  const cursor = decodeOpCursor(url.searchParams.get('cursor'));
  const windowFilter = dateSpan('i.occurred_on', window);
  const filter = sqlAnd([windowFilter, cursorClause('i.occurred_on', 'i.id', cursor)]);
  const total = await count(writer, `SELECT count(*)::VARCHAR AS total FROM hygiene.corrective_incident i WHERE ${windowFilter}`);
  const rows = await writer.read<Record<string, unknown>>(`
    SELECT ${incidentColumns()}
    FROM hygiene.corrective_incident i
    LEFT JOIN hygiene.maintenance_check m ON m.id = i.maintenance_check_id
    LEFT JOIN hygiene.cleaning_week w ON w.id = i.cleaning_week_id
    WHERE ${filter}
    ORDER BY i.occurred_on DESC, i.id DESC
    LIMIT ${limit + 1}
  `);
  return slicePage(rows.map(incidentOf), limit, total, (row) => encodeOpCursor(row.occurred_on, row.id));
}

export async function getIncident(writer: Writer, id: string): Promise<IncidentRecord> {
  const incidentId = uuidOrNotFound(id);
  const rows = await writer.read<Record<string, unknown>>(`
    SELECT ${incidentColumns()}
    FROM hygiene.corrective_incident i
    LEFT JOIN hygiene.maintenance_check m ON m.id = i.maintenance_check_id
    LEFT JOIN hygiene.cleaning_week w ON w.id = i.cleaning_week_id
    WHERE i.id = CAST(${sql`${incidentId}`} AS UUID)
  `);
  const row = rows[0];
  if (!row) throw domainError('WC_NOT_FOUND');
  return incidentOf(row);
}

export async function incidentsForPdf(writer: Writer, request: Request) {
  const period = requirePeriod(new URL(request.url));
  const rows = await writer.read<Record<string, unknown>>(`
    SELECT ${incidentColumns()}
    FROM hygiene.corrective_incident i
    LEFT JOIN hygiene.maintenance_check m ON m.id = i.maintenance_check_id
    LEFT JOIN hygiene.cleaning_week w ON w.id = i.cleaning_week_id
    WHERE ${dateSpan('i.occurred_on', period)}
    ORDER BY i.occurred_on, i.id
  `);
  return { period, records: rows.map(incidentOf) };
}

function incidentColumns(): string {
  return `
    i.id::VARCHAR AS id, i.occurred_on::VARCHAR AS occurred_on, i.description, i.corrective_action, i.signature,
    i.maintenance_check_id::VARCHAR AS maintenance_check_id, i.cleaning_week_id::VARCHAR AS cleaning_week_id,
    m.checked_on::VARCHAR AS checked_on, w.week_start::VARCHAR AS week_start,
    i.created_by, i.created_at, ${MADRID_DAY('i.created_at')}::VARCHAR AS created_on
  `;
}

function incidentOf(row: Record<string, unknown>): IncidentRecord {
  const occurredOn = dayText(row.occurred_on);
  const maintenanceId = row.maintenance_check_id == null ? null : textOf(row.maintenance_check_id);
  const cleaningId = row.cleaning_week_id == null ? null : textOf(row.cleaning_week_id);
  let source: string | null = null;
  if (maintenanceId && row.checked_on) source = `Vigilancia de mantenimiento ${formatDmy(dayText(row.checked_on))}`;
  if (cleaningId && row.week_start) source = `Limpieza semanal del ${formatDmy(dayText(row.week_start))}`;
  return {
    ...stampOf(row, occurredOn),
    id: textOf(row.id),
    occurred_on: occurredOn,
    description: textOf(row.description),
    corrective_action: textOf(row.corrective_action),
    signature: textOf(row.signature),
    maintenance_check_id: maintenanceId,
    cleaning_week_id: cleaningId,
    source_label: source,
    warnings: [],
  };
}

const SIMPLE_COLUMNS: Record<string, string> = {
  'hygiene.so2_dose': `
    id::VARCHAR AS id, dosed_on::VARCHAR AS dosed_on, lot_code, product_name, stage, so2_lot, dose, signature,
    created_by, created_at, ${MADRID_DAY('created_at')}::VARCHAR AS created_on
  `,
  'hygiene.water_check': `
    id::VARCHAR AS id, sampled_on::VARCHAR AS sampled_on, sampled_time, sampling_point, crl_mg_l::VARCHAR AS crl_mg_l,
    organoleptic, responsible, signature, created_by, created_at, ${MADRID_DAY('created_at')}::VARCHAR AS created_on
  `,
};

async function listSimple<T extends { id: string }>(
  writer: Writer,
  request: Request,
  table: keyof typeof SIMPLE_COLUMNS,
  dayColumn: string,
  map: (row: Record<string, unknown>) => T,
  dateOf: (row: T) => string,
): Promise<ListBody<T>> {
  const url = new URL(request.url);
  const window = readWindow(url);
  const limit = parseLimit(url.searchParams.get('limit'));
  const cursor = decodeOpCursor(url.searchParams.get('cursor'));
  const windowFilter = dateSpan(dayColumn, window);
  const filter = sqlAnd([windowFilter, cursorClause(dayColumn, 'id', cursor)]);
  const total = await count(writer, `SELECT count(*)::VARCHAR AS total FROM ${table} WHERE ${windowFilter}`);
  const rows = await writer.read<Record<string, unknown>>(`
    SELECT ${SIMPLE_COLUMNS[table]}
    FROM ${table}
    WHERE ${filter}
    ORDER BY ${dayColumn} DESC, id DESC
    LIMIT ${limit + 1}
  `);
  return slicePage(rows.map(map), limit, total, (row) => encodeOpCursor(dateOf(row), row.id));
}

async function one<T>(writer: Writer, table: keyof typeof SIMPLE_COLUMNS, id: string, map: (row: Record<string, unknown>) => T): Promise<T> {
  const rowId = uuidOrNotFound(id);
  const rows = await writer.read<Record<string, unknown>>(`
    SELECT ${SIMPLE_COLUMNS[table]}
    FROM ${table}
    WHERE id = CAST(${sql`${rowId}`} AS UUID)
  `);
  const row = rows[0];
  if (!row) throw domainError('WC_NOT_FOUND');
  return map(row);
}

async function periodOf<T>(
  writer: Writer,
  request: Request,
  table: keyof typeof SIMPLE_COLUMNS,
  dayColumn: string,
  map: (row: Record<string, unknown>) => T,
): Promise<{ period: { from: string; to: string }; records: T[] }> {
  const period = requirePeriod(new URL(request.url));
  const rows = await writer.read<Record<string, unknown>>(`
    SELECT ${SIMPLE_COLUMNS[table]}
    FROM ${table}
    WHERE ${dateSpan(dayColumn, period)}
    ORDER BY ${dayColumn}, id
  `);
  return { period, records: rows.map(map) };
}

async function count(writer: Writer, statement: string): Promise<number> {
  const rows = await writer.read<{ total: unknown }>(statement);
  return intOf(rows[0]?.total ?? 0);
}

function uuidOrNotFound(id: string): string {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) {
    throw domainError('WC_NOT_FOUND');
  }
  return id.toLowerCase();
}

function optionalUuid(value: unknown, field: string): string | null {
  if (value === undefined || value === null || value === '') return null;
  return requireUuid(value, field);
}

async function readBody(request: Request): Promise<Record<string, unknown>> {
  return readJson(request);
}
