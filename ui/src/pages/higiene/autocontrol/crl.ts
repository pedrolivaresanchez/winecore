import { copy } from '@/i18n'

/** Live hint while typing. The server still decides and stores the record either way. */
export function crlWarning(value: string): string | null {
  const normalized = value.trim().replace(',', '.')
  if (!/^\d+(\.\d+)?$/.test(normalized)) return null
  const amount = Number(normalized)
  if (!Number.isFinite(amount)) return null
  if (amount < 0.2 || amount > 1) return copy.higiene.acCrlWarn
  return null
}

/** Dot-decimal with at most 3 places, or null when the field is not ready to send. */
export function crlPayload(value: string): string | null {
  const normalized = value.trim().replace(',', '.')
  if (!/^\d{1,3}(\.\d{1,3})?$/.test(normalized)) return null
  return normalized
}
