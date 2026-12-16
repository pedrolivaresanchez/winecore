import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { ErrorState } from '@/components/ErrorState'
import { copy } from '@/i18n'
import { ApiError, isAbortError } from '@/lib/api'
import { allows } from '@/lib/permissions'
import type { Me } from '@/lib/types'
import { errorText } from '@/pages/higiene/api'
import { RecordPage } from '@/pages/higiene/frame'
import {
  downloadAutocontrolPdf,
  getAutocontrol,
  type CleaningRow,
  type IncidentRow,
  type MaintenanceRow,
  type So2Row,
  type WaterRow,
} from '@/pages/higiene/autocontrol/api'
import { CLEANING_AREAS, dmy, KIND_API, kindLabel, kindPath, MAINTENANCE_ITEMS, type AutocontrolKind } from '@/pages/higiene/autocontrol/catalog'
import { Alert, Badge, Button, Card, CardContent, useToast } from '@/ui'

export function AutocontrolSheet({ me, kind, id }: { me: Me; kind: AutocontrolKind; id: string }) {
  const navigate = useNavigate()
  const toast = useToast()
  const [row, setRow] = useState<MaintenanceRow | So2Row | CleaningRow | WaterRow | IncidentRow | null>(null)
  const [error, setError] = useState<ApiError | null>(null)
  const [attempt, setAttempt] = useState(0)
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    const controller = new AbortController()
    let active = true
    getAutocontrol<MaintenanceRow | So2Row | CleaningRow | WaterRow | IncidentRow>(kind, id, controller.signal)
      .then((body) => {
        if (!active) return
        setRow(body)
        setError(null)
      })
      .catch((err: unknown) => {
        if (!active || isAbortError(err)) return
        setError(err instanceof ApiError ? err : new ApiError(0, 'WC_ERROR', copy.error.load))
      })
    return () => {
      active = false
      controller.abort()
    }
  }, [attempt, id, kind])

  async function pdf() {
    setSaving(true)
    try {
      await downloadAutocontrolPdf(`/v1/hygiene/autocontrol/${KIND_API[kind]}/${id}?format=pdf`, `${kind}.pdf`)
      toast(copy.higiene.acDownload)
    } catch (err: unknown) {
      toast(errorText(err, copy.higiene.exportFailed))
    } finally {
      setSaving(false)
    }
  }

  const canLink = allows(me, 'cellar.operate') && row && !('no_incidents' in row && row.no_incidents) && (kind === 'mantenimiento' || kind === 'limpieza')

  return (
    <RecordPage
      screen="higiene-autocontrol-hoja"
      backTo={kindPath(kind)}
      backLabel={kindLabel(kind)}
      actions={
        <Button type="button" variant="secondary" size="sm" loading={saving} onClick={() => void pdf()}>
          {copy.higiene.acPdf}
        </Button>
      }
    >
      {error ? <ErrorState title={`${copy.error.load} (${error.code})`} detail={error.message} onRetry={() => setAttempt((value) => value + 1)} /> : null}
      {row?.annotated_label ? <Alert tone="warning">{row.annotated_label}</Alert> : null}
      {row && 'warnings' in row && row.warnings.length > 0 ? <Alert tone="warning">{row.warnings.join(' ')}</Alert> : null}
      {row ? <SheetBody kind={kind} row={row} /> : null}
      {canLink ? (
        <Button
          type="button"
          variant="secondary"
          size="sm"
          onClick={() => navigate(`${kindPath('incidencias')}/nueva?${kind === 'mantenimiento' ? 'mantenimiento' : 'limpieza'}=${id}`)}
        >
          {copy.higiene.acIncident}
        </Button>
      ) : null}
    </RecordPage>
  )
}

function SheetBody({ kind, row }: { kind: AutocontrolKind; row: MaintenanceRow | So2Row | CleaningRow | WaterRow | IncidentRow }) {
  if (kind === 'mantenimiento') return <MaintenanceSheet row={row as MaintenanceRow} />
  if (kind === 'so2') return <So2Sheet row={row as So2Row} />
  if (kind === 'limpieza') return <CleaningSheet row={row as CleaningRow} />
  if (kind === 'agua') return <WaterSheet row={row as WaterRow} />
  return <IncidentSheet row={row as IncidentRow} />
}

function Facts({ items }: { items: [string, string][] }) {
  return (
    <Card>
      <CardContent className="grid gap-2">
        {items.map(([label, value]) => (
          <div key={label} className="flex items-baseline justify-between gap-3">
            <span className="text-label text-text-tertiary">{label}</span>
            <span className="text-right text-label text-ink-900">{value}</span>
          </div>
        ))}
      </CardContent>
    </Card>
  )
}

function MaintenanceSheet({ row }: { row: MaintenanceRow }) {
  return (
    <>
      <Facts items={[
        [copy.higiene.date, dmy(row.checked_on)],
        [copy.higiene.acResponsible, row.responsible],
        [copy.higiene.acSignature, row.signature],
        [copy.higiene.acNoIncidents, row.no_incidents ? copy.higiene.yes : copy.higiene.no],
      ]} />
      <PaperTable
        headers={[copy.higiene.acZone, copy.higiene.acSi]}
        rows={MAINTENANCE_ITEMS.map(([code, label]) => {
          const found = row.items?.find((item) => item.code === code)
          const mark = found?.result === 'si' ? 'SI' : found?.result === 'no' ? 'NO' : ''
          return [label, mark]
        })}
      />
    </>
  )
}

function So2Sheet({ row }: { row: So2Row }) {
  return (
    <Facts items={[
      [copy.higiene.date, dmy(row.dosed_on)],
      [copy.higiene.acLot, row.lot_code],
      [copy.higiene.acProduct, row.product_name],
      [copy.higiene.acStage, row.stage],
      [copy.higiene.acSo2Lot, row.so2_lot],
      [copy.higiene.acDose, row.dose],
      [copy.higiene.acSignature, row.signature],
    ]} />
  )
}

function CleaningSheet({ row }: { row: CleaningRow }) {
  return (
    <>
      <Facts items={[
        [copy.higiene.date, `${dmy(row.week_start)} – ${dmy(row.week_end)}`],
        [copy.higiene.acExec, row.execution_responsible],
        [copy.higiene.acWatch, row.surveillance_responsible],
        [copy.higiene.acNoIncidents, row.no_incidents ? copy.higiene.yes : copy.higiene.no],
      ]} />
      <div className="overflow-x-auto">
        <table className="w-full border-collapse text-caption">
          <thead>
            <tr>
              <th className="border border-border px-2 py-1 text-left font-medium">{copy.higiene.acZone}</th>
              {copy.higiene.acDays.map((day, index) => (
                <th key={day} className="border border-border px-2 py-1 font-medium">
                  {day}
                  {row.closed_days.includes(index) ? <div className="text-text-tertiary">X</div> : null}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {CLEANING_AREAS.map(([code, label]) => (
              <tr key={code}>
                <td className="border border-border px-2 py-1">{label}</td>
                {copy.higiene.acDays.map((day, index) => {
                  const mark = row.marks?.find((item) => item.area === code && item.day === index)
                  const text = row.closed_days.includes(index) ? 'X' : mark ? [mark.executed ? 'EJEC' : '', mark.watched ? 'VIGIL' : ''].filter(Boolean).join(' ') : ''
                  return <td key={`${code}-${day}`} className="border border-border px-2 py-1 text-center">{text}</td>
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  )
}

function WaterSheet({ row }: { row: WaterRow }) {
  return (
    <Facts items={[
      [copy.higiene.date, `${dmy(row.sampled_on)} ${row.sampled_time}`],
      [copy.higiene.acPoint, row.sampling_point],
      [copy.higiene.acCrl, row.crl_out_of_range ? `${row.crl_display} *` : row.crl_display],
      [copy.higiene.acOrganoleptic, row.organoleptic],
      [copy.higiene.acResponsible, row.responsible],
      [copy.higiene.acSignature, row.signature],
    ]} />
  )
}

function IncidentSheet({ row }: { row: IncidentRow }) {
  return (
    <div className="grid gap-3">
      {row.source_label ? <Badge tone="neutral">{row.source_label}</Badge> : null}
      <Facts items={[
        [copy.higiene.date, dmy(row.occurred_on)],
        [copy.higiene.acIncident, row.description],
        [copy.higiene.acAction, row.corrective_action],
        [copy.higiene.acSignature, row.signature],
      ]} />
    </div>
  )
}

function PaperTable({ headers, rows }: { headers: string[]; rows: string[][] }) {
  return (
    <table className="w-full border-collapse text-label">
      <thead>
        <tr>
          {headers.map((header) => (
            <th key={header} className="border border-border px-2 py-1 text-left font-medium">{header}</th>
          ))}
        </tr>
      </thead>
      <tbody>
        {rows.map((row) => (
          <tr key={row[0]}>
            {row.map((cell, index) => (
              <td key={`${row[0]}-${index}`} className="border border-border px-2 py-1">{cell}</td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  )
}
