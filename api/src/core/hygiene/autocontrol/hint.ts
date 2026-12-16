import { readOptional } from '../../db/optional';
import type { Writer } from '../../db/writer';
import { isBusinessDate } from '../../inventory/periods';
import { civilAge, formatDmy, isStale, STALE_AFTER_DAYS, weekEnd } from './rules';

export interface CheckFreshness {
  kind: 'maintenance' | 'cleaning' | 'water';
  last_on: string | null;
  age_days: number | null;
  stale: boolean;
  title: string;
  href: string;
}

const LINKS = {
  maintenance: '/bodega/higiene/autocontrol/mantenimiento',
  cleaning: '/bodega/higiene/autocontrol/limpieza',
  water: '/bodega/higiene/autocontrol/agua',
} as const;

/**
 * Freshness of the periodic sheets. `null` when the book is not deployed yet.
 * An empty book is stale: the sheets exist, and nobody has annotated them.
 */
export async function autocontrolFreshness(writer: Writer, today: string): Promise<CheckFreshness[] | null> {
  const [maintenance, cleaning, water] = await Promise.all([
    readOptional<{ last_on: unknown }>(writer, 'SELECT max(checked_on)::VARCHAR AS last_on FROM hygiene.maintenance_check'),
    readOptional<{ last_on: unknown }>(writer, 'SELECT max(week_start)::VARCHAR AS last_on FROM hygiene.cleaning_week'),
    readOptional<{ last_on: unknown }>(writer, 'SELECT max(sampled_on)::VARCHAR AS last_on FROM hygiene.water_check'),
  ]);
  if (!maintenance || !cleaning || !water) return null;
  const maintenanceOn = dayOf(maintenance[0]?.last_on);
  const cleaningStart = dayOf(cleaning[0]?.last_on);
  const cleaningOn = cleaningStart ? weekEnd(cleaningStart) : null;
  const waterOn = dayOf(water[0]?.last_on);
  return [
    freshness('maintenance', 'vigilancia de mantenimiento', maintenanceOn, today),
    freshness('cleaning', 'vigilancia de limpieza', cleaningOn, today),
    freshness('water', 'control del agua', waterOn, today),
  ];
}

export function autocontrolStatus(checks: readonly CheckFreshness[]) {
  return {
    threshold_days: STALE_AFTER_DAYS,
    stale: checks.some((check) => check.stale),
    checks,
  };
}

function freshness(kind: CheckFreshness['kind'], name: string, lastOn: string | null, today: string): CheckFreshness {
  const stale = isStale(lastOn, today);
  const age = lastOn ? civilAge(lastOn, today) : null;
  let title = `Sin ${name}`;
  if (lastOn && stale) title = `${capital(name)} sin revisar desde el ${formatDmy(lastOn)}`;
  if (lastOn && !stale) title = `${capital(name)} al día`;
  return { kind, last_on: lastOn, age_days: age, stale, title, href: LINKS[kind] };
}

function capital(value: string): string {
  return value.charAt(0).toUpperCase() + value.slice(1);
}

function dayOf(value: unknown): string | null {
  if (value == null) return null;
  const text = String(value).slice(0, 10);
  if (!isBusinessDate(text)) return null;
  return text;
}
