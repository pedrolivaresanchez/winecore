import { businessDate } from '../time';

/**
 * WineCore trial (Pedro, 9 Dec 2026): through this Madrid civil day, inclusive,
 * a wrong vintage may be corrected on a product or lot that already has movements.
 * The next Madrid day the identity lock applies again. Nothing else is switched off.
 */
export const VINTAGE_CORRECTION_LAST_DAY = '2026-12-31';

export function vintageCorrectionOpen(now: Date = new Date()): boolean {
  return businessDate(now) <= VINTAGE_CORRECTION_LAST_DAY;
}
