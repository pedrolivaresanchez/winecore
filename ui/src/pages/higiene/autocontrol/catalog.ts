import { copy } from '@/i18n'

export const KINDS = ['mantenimiento', 'so2', 'limpieza', 'agua', 'incidencias'] as const
export type AutocontrolKind = (typeof KINDS)[number]

export const KIND_API: Record<AutocontrolKind, string> = {
  mantenimiento: 'maintenance',
  so2: 'so2',
  limpieza: 'cleaning',
  agua: 'water',
  incidencias: 'incidents',
}

export function isKind(value: string | undefined): value is AutocontrolKind {
  return KINDS.includes(value as AutocontrolKind)
}

export function kindLabel(kind: AutocontrolKind): string {
  const labels: Record<AutocontrolKind, string> = {
    mantenimiento: copy.higiene.acMaintenance,
    so2: copy.higiene.acSo2,
    limpieza: copy.higiene.acCleaning,
    agua: copy.higiene.acWater,
    incidencias: copy.higiene.acIncidents,
  }
  return labels[kind]
}

export function kindPath(kind: AutocontrolKind, id?: string): string {
  const base = `/bodega/higiene/autocontrol/${kind}`
  return id ? `${base}/${id}` : base
}

export const MAINTENANCE_ITEMS = [
  ['floors_walls_ceilings', copy.higiene.acItems.floors_walls_ceilings],
  ['doors', copy.higiene.acItems.doors],
  ['potable_water', copy.higiene.acItems.potable_water],
  ['drains', copy.higiene.acItems.drains],
  ['electrical', copy.higiene.acItems.electrical],
  ['destemmer', copy.higiene.acItems.destemmer],
  ['presses', copy.higiene.acItems.presses],
  ['ferment_storage_tanks', copy.higiene.acItems.ferment_storage_tanks],
  ['bottler', copy.higiene.acItems.bottler],
  ['capsuler', copy.higiene.acItems.capsuler],
  ['corker', copy.higiene.acItems.corker],
  ['scales_thermometers', copy.higiene.acItems.scales_thermometers],
  ['toilets', copy.higiene.acItems.toilets],
] as const

export const CLEANING_AREAS = [
  ['bottling_floors', copy.higiene.acAreas.bottling_floors],
  ['bottling_walls', copy.higiene.acAreas.bottling_walls],
  ['bottling_ceilings', copy.higiene.acAreas.bottling_ceilings],
  ['grape_reception', copy.higiene.acAreas.grape_reception],
  ['press_floors', copy.higiene.acAreas.press_floors],
  ['press_walls', copy.higiene.acAreas.press_walls],
  ['press_ceilings', copy.higiene.acAreas.press_ceilings],
  ['cellar_floors', copy.higiene.acAreas.cellar_floors],
  ['cellar_walls', copy.higiene.acAreas.cellar_walls],
  ['cellar_ceilings', copy.higiene.acAreas.cellar_ceilings],
  ['presses', copy.higiene.acAreas.presses],
  ['filters', copy.higiene.acAreas.filters],
  ['destemmer', copy.higiene.acAreas.destemmer],
  ['ferment_tanks', copy.higiene.acAreas.ferment_tanks],
  ['storage_tanks', copy.higiene.acAreas.storage_tanks],
  ['bottler', copy.higiene.acAreas.bottler],
  ['hands_clothing', copy.higiene.acAreas.hands_clothing],
  ['toilets', copy.higiene.acAreas.toilets],
] as const

export type Mark = 'si' | 'no' | 'blank'

export function dmy(iso: string): string {
  const [year, month, day] = iso.split('-')
  if (!year || !month || !day) return iso
  return `${day}/${month}/${year}`
}

/** Monday of the civil week that contains `iso`. */
export function mondayOf(iso: string): string {
  const [year, month, day] = iso.split('-').map(Number)
  const utc = new Date(Date.UTC(year ?? 0, (month ?? 1) - 1, day ?? 1))
  const index = (utc.getUTCDay() + 6) % 7
  utc.setUTCDate(utc.getUTCDate() - index)
  const y = utc.getUTCFullYear()
  const m = String(utc.getUTCMonth() + 1).padStart(2, '0')
  const d = String(utc.getUTCDate()).padStart(2, '0')
  return `${y}-${m}-${d}`
}

export function addDays(iso: string, days: number): string {
  const [year, month, day] = iso.split('-').map(Number)
  const utc = new Date(Date.UTC(year ?? 0, (month ?? 1) - 1, (day ?? 1) + days))
  const y = utc.getUTCFullYear()
  const m = String(utc.getUTCMonth() + 1).padStart(2, '0')
  const d = String(utc.getUTCDate()).padStart(2, '0')
  return `${y}-${m}-${d}`
}
