import { api, apiBlob } from '@/lib/api'
import { downloadBlob } from '@/lib/download'
import { KIND_API, type AutocontrolKind } from '@/pages/higiene/autocontrol/catalog'

export type Stamp = {
  id: string
  created_at: string
  created_by: string
  entered_late: boolean
  annotated_on: string | null
  annotated_label: string | null
  warnings: string[]
}

export type MaintenanceRow = Stamp & {
  checked_on: string
  responsible: string
  signature: string
  no_incidents: boolean
  si_count: number
  no_count: number
  blank_count: number
  items?: { code: string; label: string; result: 'si' | 'no' | 'blank' }[]
}

export type So2Row = Stamp & {
  dosed_on: string
  lot_code: string
  product_name: string
  stage: string
  so2_lot: string
  dose: string
  signature: string
}

export type CleaningRow = Stamp & {
  week_start: string
  week_end: string
  execution_responsible: string
  surveillance_responsible: string
  no_incidents: boolean
  closed_days: number[]
  mark_count: number
  marks?: { area: string; label: string; day: number; executed: boolean; watched: boolean }[]
}

export type WaterRow = Stamp & {
  sampled_on: string
  sampled_time: string
  sampling_point: string
  crl_mg_l: string
  crl_display: string
  crl_out_of_range: boolean
  organoleptic: 'C' | 'NC'
  responsible: string
  signature: string
}

export type IncidentRow = Stamp & {
  occurred_on: string
  description: string
  corrective_action: string
  signature: string
  maintenance_check_id: string | null
  cleaning_week_id: string | null
  source_label: string | null
}

export type StatusCheck = {
  kind: string
  title: string
  stale: boolean
  href: string
}

type Page<T> = { items: T[] }

function collection(kind: AutocontrolKind): string {
  return `/v1/hygiene/autocontrol/${KIND_API[kind]}`
}

export function listAutocontrol<T>(kind: AutocontrolKind, signal?: AbortSignal) {
  return api<Page<T>>(`${collection(kind)}?limit=100`, { signal })
}

export function getAutocontrol<T>(kind: AutocontrolKind, id: string, signal?: AbortSignal) {
  return api<T>(`${collection(kind)}/${id}`, { signal })
}

export function createAutocontrol<T>(kind: AutocontrolKind, body: unknown) {
  return api<T>(collection(kind), { method: 'POST', body: JSON.stringify(body) })
}

export function autocontrolStatus(signal?: AbortSignal) {
  return api<{ stale: boolean; checks: StatusCheck[] }>('/v1/hygiene/autocontrol/status', { signal })
}

export async function downloadAutocontrolPdf(path: string, fallback: string) {
  const { blob, filename } = await apiBlob(path)
  downloadBlob(filename ?? fallback, blob)
}
