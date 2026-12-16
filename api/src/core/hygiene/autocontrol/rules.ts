import { Decimal } from 'decimal.js';
import { isMadridCivilDate } from '../../time';

/** A check older than this many civil days (Europe/Madrid) is stale on the panel. */
export const STALE_AFTER_DAYS = 15;

export const CRL_MIN = new Decimal('0.2');
export const CRL_MAX = new Decimal('1.0');
export const CRL_WARNING = 'El cloro residual está fuera de 0,2–1,0 mg/l.';

export const MAINTENANCE_ITEMS = [
  { code: 'floors_walls_ceilings', label: 'Suelos, paredes y techos' },
  { code: 'doors', label: 'Puertas y aberturas exteriores' },
  { code: 'potable_water', label: 'Instalación de agua potable' },
  { code: 'drains', label: 'Desagües' },
  { code: 'electrical', label: 'Sistema eléctrico y de iluminación' },
  { code: 'destemmer', label: 'Despalilladora' },
  { code: 'presses', label: 'Prensas' },
  { code: 'ferment_storage_tanks', label: 'Depósitos de fermentación y almacenamiento de mostos y vinos' },
  { code: 'bottler', label: 'Envasadora' },
  { code: 'capsuler', label: 'Capsuladora' },
  { code: 'corker', label: 'Taponadora' },
  { code: 'scales_thermometers', label: 'Básculas y termómetros' },
  { code: 'toilets', label: 'Aseos' },
] as const;

export const CLEANING_AREAS = [
  { code: 'bottling_floors', label: 'Sala de envasado — suelos' },
  { code: 'bottling_walls', label: 'Sala de envasado — paredes' },
  { code: 'bottling_ceilings', label: 'Sala de envasado — techos' },
  { code: 'grape_reception', label: 'Zona recepción uva (patio)' },
  { code: 'press_floors', label: 'Zona fermentación y prensado — suelos' },
  { code: 'press_walls', label: 'Zona fermentación y prensado — paredes' },
  { code: 'press_ceilings', label: 'Zona fermentación y prensado — techos' },
  { code: 'cellar_floors', label: 'Bodega — suelos' },
  { code: 'cellar_walls', label: 'Bodega — paredes' },
  { code: 'cellar_ceilings', label: 'Bodega — techos' },
  { code: 'presses', label: 'Prensas' },
  { code: 'filters', label: 'Filtros' },
  { code: 'destemmer', label: 'Despalilladora' },
  { code: 'ferment_tanks', label: 'Depósitos de fermentación' },
  { code: 'storage_tanks', label: 'Depósitos de almacenamiento' },
  { code: 'bottler', label: 'Envasadora' },
  { code: 'hands_clothing', label: 'Manos e indumentaria de los operarios' },
  { code: 'toilets', label: 'Aseos y vestuarios' },
] as const;

export const WEEKDAY_LABELS = ['Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado', 'Domingo'] as const;

export type MaintenanceCode = (typeof MAINTENANCE_ITEMS)[number]['code'];
export type CleaningArea = (typeof CLEANING_AREAS)[number]['code'];
export type Mark = 'si' | 'no' | 'blank';

const MAINTENANCE_CODES = new Set<string>(MAINTENANCE_ITEMS.map((item) => item.code));
const AREA_CODES = new Set<string>(CLEANING_AREAS.map((item) => item.code));

export function maintenanceLabel(code: string): string {
  return MAINTENANCE_ITEMS.find((item) => item.code === code)?.label ?? code;
}

export function areaLabel(code: string): string {
  return CLEANING_AREAS.find((item) => item.code === code)?.label ?? code;
}

export function isMaintenanceCode(code: string): code is MaintenanceCode {
  return MAINTENANCE_CODES.has(code);
}

export function isCleaningArea(code: string): code is CleaningArea {
  return AREA_CODES.has(code);
}

/** Monday = 0 … Sunday = 6, for a real civil date. */
export function weekdayIndex(iso: string): number {
  const [year, month, day] = iso.split('-').map(Number);
  const js = new Date(Date.UTC(year ?? 0, (month ?? 1) - 1, day ?? 1)).getUTCDay();
  return (js + 6) % 7;
}

export function addCivilDays(iso: string, days: number): string {
  const [year, month, day] = iso.split('-').map(Number);
  const utc = new Date(Date.UTC(year ?? 0, (month ?? 1) - 1, (day ?? 1) + days));
  const y = utc.getUTCFullYear();
  const m = String(utc.getUTCMonth() + 1).padStart(2, '0');
  const d = String(utc.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function isMonday(iso: string): boolean {
  return isMadridCivilDate(iso) && weekdayIndex(iso) === 0;
}

export function weekEnd(monday: string): string {
  return addCivilDays(monday, 6);
}

/** Civil days from `from` to `today`. Negative when `from` is still in the future. */
export function civilAge(from: string, today: string): number {
  const start = Date.parse(`${from}T00:00:00Z`);
  const end = Date.parse(`${today}T00:00:00Z`);
  return Math.round((end - start) / 86_400_000);
}

export function isStale(lastOn: string | null, today: string): boolean {
  if (!lastOn) return true;
  return civilAge(lastOn, today) > STALE_AFTER_DAYS;
}

/**
 * The record date is the day the sheet refers to (for a cleaning week, its Sunday).
 * Entering it on a later Madrid day is a late annotation, shown as such.
 */
export function lateEntry(recordDate: string, createdOn: string): { entered_late: boolean; annotated_on: string | null } {
  if (createdOn > recordDate) return { entered_late: true, annotated_on: createdOn };
  return { entered_late: false, annotated_on: null };
}

export function annotatedLabel(on: string | null): string | null {
  if (!on) return null;
  const [year, month, day] = on.split('-');
  return `anotado el ${day}/${month}/${year}`;
}

export function formatDmy(iso: string): string {
  const [year, month, day] = iso.split('-');
  return `${day}/${month}/${year}`;
}

export function crlOutOfRange(value: string): boolean {
  const decimal = new Decimal(value);
  return decimal.lt(CRL_MIN) || decimal.gt(CRL_MAX);
}

export function crlDisplay(value: string): string {
  const decimal = new Decimal(value);
  let text = decimal.toFixed(3).replace(/0+$/u, '').replace(/\.$/u, '');
  if (!text.includes('.')) text = `${text}.0`;
  return text.replace('.', ',');
}
