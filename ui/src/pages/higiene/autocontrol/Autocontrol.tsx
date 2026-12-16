import { useEffect, useMemo, useState } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { ErrorState } from '@/components/ErrorState'
import { NoPermission } from '@/components/NoPermission'
import { copy } from '@/i18n'
import { ApiError, isAbortError } from '@/lib/api'
import { allows } from '@/lib/permissions'
import type { Me } from '@/lib/types'
import { errorText, todayMadrid, yearStart } from '@/pages/higiene/api'
import { dateLabels, GRID_LABELS } from '@/pages/higiene/labels'
import { HygieneFrame } from '@/pages/higiene/frame'
import {
  autocontrolStatus,
  downloadAutocontrolPdf,
  listAutocontrol,
  type CleaningRow,
  type IncidentRow,
  type MaintenanceRow,
  type So2Row,
  type StatusCheck,
  type WaterRow,
} from '@/pages/higiene/autocontrol/api'
import { AutocontrolForm } from '@/pages/higiene/autocontrol/Form'
import { AutocontrolSheet } from '@/pages/higiene/autocontrol/Sheet'
import { dmy, isKind, KIND_API, kindLabel, kindPath, KINDS, type AutocontrolKind } from '@/pages/higiene/autocontrol/catalog'
import { Field } from '@/components/Field'
import { Alert, Button, Chip, DataGrid, DatePicker, Dialog, DialogBody, DialogFooter, DialogHeader, EmptyState, useToast, type GridColumn } from '@/ui'

type Line = { id: string; when: string; who: string; detail: string; late: string | null }

export function Autocontrol({ me }: { me: Me }) {
  const { pathname } = useLocation()
  const rest = pathname.replace(/^\/bodega\/higiene\/autocontrol\/?/, '')
  const [head, action] = rest.split('/').filter(Boolean)
  const kind: AutocontrolKind = isKind(head) ? head : 'mantenimiento'
  if (!allows(me, 'cellar.read')) return <NoPermission />
  if (action === 'nueva') return <AutocontrolForm me={me} kind={kind} />
  if (action) return <AutocontrolSheet me={me} kind={kind} id={action} />
  return <AutocontrolList me={me} kind={kind} />
}

function AutocontrolList({ me, kind }: { me: Me; kind: AutocontrolKind }) {
  const navigate = useNavigate()
  const canOperate = allows(me, 'cellar.operate')
  const [rows, setRows] = useState<Line[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<ApiError | null>(null)
  const [attempt, setAttempt] = useState(0)
  const [picked, setPicked] = useState<Set<string>>(new Set())
  const [widths, setWidths] = useState<Record<string, number>>({})
  const [stale, setStale] = useState<StatusCheck[]>([])
  const [exporting, setExporting] = useState(false)

  useEffect(() => {
    const controller = new AbortController()
    let active = true
    setLoading(true)
    listAutocontrol<MaintenanceRow | So2Row | CleaningRow | WaterRow | IncidentRow>(kind, controller.signal)
      .then((body) => {
        if (!active) return
        setRows(body.items.map((row) => lineOf(kind, row)))
        setError(null)
        setLoading(false)
      })
      .catch((err: unknown) => {
        if (!active || isAbortError(err)) return
        setError(err instanceof ApiError ? err : new ApiError(0, 'WC_ERROR', copy.error.load))
        setLoading(false)
      })
    autocontrolStatus(controller.signal)
      .then((body) => {
        if (active) setStale(body.checks.filter((check) => check.stale))
      })
      .catch(() => undefined)
    return () => {
      active = false
      controller.abort()
    }
  }, [attempt, kind])

  const columns = useMemo<GridColumn<Line>[]>(() => [
    { id: 'when', header: copy.higiene.date, cell: (row) => row.when },
    { id: 'who', header: copy.higiene.acResponsible, cell: (row) => row.who },
    { id: 'detail', header: copy.higiene.acDetail, cell: (row) => row.detail },
    { id: 'late', header: copy.higiene.acLate, cell: (row) => row.late ?? '—' },
  ], [])

  const screen = loading ? 'higiene-autocontrol-cargando' : rows.length === 0 ? 'higiene-autocontrol-vacio' : 'higiene-autocontrol'
  const empty = emptyCopy(kind)

  return (
    <HygieneFrame
      me={me}
      screen={screen}
      primary={
        canOperate ? (
          <Button type="button" variant="primary" size="sm" onClick={() => navigate(`${kindPath(kind)}/nueva`)}>
            {copy.higiene.acNew}
          </Button>
        ) : null
      }
      toolbar={
        <Button type="button" variant="secondary" size="sm" onClick={() => setExporting(true)}>
          {copy.higiene.acPeriod}
        </Button>
      }
      filters={
        <>
          {KINDS.map((item) => (
            <Chip key={item} pressed={kind === item} active={kind === item} onClick={() => navigate(kindPath(item))}>
              {kindLabel(item)}
            </Chip>
          ))}
        </>
      }
    >
      {stale.length > 0 ? (
        <div className="px-3 pt-3 sm:px-4">
          <Alert tone="warning">{stale.map((check) => check.title).join(' · ')}</Alert>
        </div>
      ) : null}
      {error && rows.length === 0 ? (
        <div className="p-4">
          <ErrorState title={`${copy.error.load} (${error.code})`} detail={error.message} onRetry={() => setAttempt((value) => value + 1)} />
        </div>
      ) : (
        <DataGrid
          columns={columns}
          rows={rows}
          rowKey={(row) => row.id}
          labels={GRID_LABELS}
          widths={widths}
          onResize={(id, width) => setWidths((current) => ({ ...current, [id]: width }))}
          selected={picked}
          onSelectedChange={setPicked}
          onOpenRow={(row) => navigate(kindPath(kind, row.id))}
          rowHref={(row) => kindPath(kind, row.id)}
          total={rows.length}
          loading={loading}
          empty={
            <EmptyState
              size="sm"
              title={empty.title}
              description={empty.hint}
              action={canOperate ? <Button type="button" variant="primary" size="sm" onClick={() => navigate(`${kindPath(kind)}/nueva`)}>{copy.higiene.acNew}</Button> : undefined}
            />
          }
        />
      )}
      <PeriodDialog kind={kind} open={exporting} onClose={() => setExporting(false)} />
    </HygieneFrame>
  )
}

function lineOf(kind: AutocontrolKind, row: MaintenanceRow | So2Row | CleaningRow | WaterRow | IncidentRow): Line {
  if (kind === 'mantenimiento') {
    const item = row as MaintenanceRow
    const detail = item.no_incidents ? copy.higiene.acNoIncidents : `${item.si_count} SI · ${item.no_count} NO`
    return { id: item.id, when: dmy(item.checked_on), who: item.responsible, detail, late: item.annotated_label }
  }
  if (kind === 'so2') {
    const item = row as So2Row
    return { id: item.id, when: dmy(item.dosed_on), who: item.signature, detail: `${item.product_name} · ${item.dose}`, late: item.annotated_label }
  }
  if (kind === 'limpieza') {
    const item = row as CleaningRow
    return {
      id: item.id,
      when: `${dmy(item.week_start)} – ${dmy(item.week_end)}`,
      who: item.execution_responsible,
      detail: item.no_incidents ? copy.higiene.acNoIncidents : `${item.mark_count}`,
      late: item.annotated_label,
    }
  }
  if (kind === 'agua') {
    const item = row as WaterRow
    const crl = item.crl_out_of_range ? `${item.crl_display} ${copy.higiene.acCrlWarn}` : item.crl_display
    return { id: item.id, when: `${dmy(item.sampled_on)} ${item.sampled_time}`, who: item.responsible, detail: `${item.sampling_point} · ${crl} · ${item.organoleptic}`, late: item.annotated_label }
  }
  const item = row as IncidentRow
  return { id: item.id, when: dmy(item.occurred_on), who: item.signature, detail: item.description, late: item.annotated_label }
}

function emptyCopy(kind: AutocontrolKind): { title: string; hint: string } {
  if (kind === 'so2') return { title: copy.higiene.acEmptySo2, hint: copy.higiene.acEmptySo2Hint }
  if (kind === 'limpieza') return { title: copy.higiene.acEmptyCleaning, hint: copy.higiene.acEmptyCleaningHint }
  if (kind === 'agua') return { title: copy.higiene.acEmptyWater, hint: copy.higiene.acEmptyWaterHint }
  if (kind === 'incidencias') return { title: copy.higiene.acEmptyIncidents, hint: copy.higiene.acEmptyIncidentsHint }
  return { title: copy.higiene.acEmptyMaintenance, hint: copy.higiene.acEmptyMaintenanceHint }
}

function PeriodDialog({ kind, open, onClose }: { kind: AutocontrolKind; open: boolean; onClose: () => void }) {
  const toast = useToast()
  const [from, setFrom] = useState<string | null>(yearStart())
  const [to, setTo] = useState<string | null>(todayMadrid())
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)

  async function submit() {
    if (!from || !to) return
    if (from > to) {
      setError(copy.higiene.period)
      return
    }
    setSaving(true)
    setError('')
    try {
      await downloadAutocontrolPdf(`/v1/hygiene/autocontrol/${KIND_API[kind]}?format=pdf&from=${from}&to=${to}`, `${kind}.pdf`)
      toast(copy.higiene.acDownload)
      onClose()
    } catch (err: unknown) {
      setError(errorText(err, copy.higiene.exportFailed))
    } finally {
      setSaving(false)
    }
  }

  return (
    <Dialog open={open} onClose={onClose} labelledBy="autocontrol-pdf" size="md">
      <DialogHeader titleId="autocontrol-pdf" title={copy.higiene.acPeriod} onClose={onClose} />
      <DialogBody>
        <form
          id="autocontrol-pdf-form"
          className="grid gap-4 pb-2"
          onSubmit={(event) => {
            event.preventDefault()
            void submit()
          }}
        >
          <div className="grid gap-3 sm:grid-cols-2">
            <Field id="autocontrol-desde" label={copy.higiene.from}>
              <DatePicker value={from} onChange={setFrom} locale="es" timeZone="Europe/Madrid" labels={dateLabels()} className="w-full" />
            </Field>
            <Field id="autocontrol-hasta" label={copy.higiene.to}>
              <DatePicker value={to} onChange={setTo} locale="es" timeZone="Europe/Madrid" labels={dateLabels()} className="w-full" />
            </Field>
          </div>
          {error ? <p role="alert" className="text-label text-danger-700">{error}</p> : null}
        </form>
      </DialogBody>
      <DialogFooter>
        <Button type="button" variant="ghost" size="sm" onClick={onClose}>
          {copy.higiene.cancel}
        </Button>
        <Button type="submit" form="autocontrol-pdf-form" variant="primary" size="sm" loading={saving}>
          {copy.higiene.acDownload}
        </Button>
      </DialogFooter>
    </Dialog>
  )
}
