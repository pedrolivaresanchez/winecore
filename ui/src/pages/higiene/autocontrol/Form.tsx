import { useEffect, useMemo, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { Field } from '@/components/Field'
import { copy } from '@/i18n'
import { allows } from '@/lib/permissions'
import type { Me } from '@/lib/types'
import { errorFields, errorText, todayMadrid } from '@/pages/higiene/api'
import { dateLabels } from '@/pages/higiene/labels'
import { RecordPage } from '@/pages/higiene/frame'
import { createAutocontrol, listAutocontrol, type CleaningRow, type MaintenanceRow } from '@/pages/higiene/autocontrol/api'
import {
  addDays,
  CLEANING_AREAS,
  dmy,
  kindLabel,
  kindPath,
  MAINTENANCE_ITEMS,
  mondayOf,
  type AutocontrolKind,
  type Mark,
} from '@/pages/higiene/autocontrol/catalog'
import { crlPayload, crlWarning } from '@/pages/higiene/autocontrol/crl'
import { Alert, Button, Checkbox, Chip, DatePicker, Input, Select, Switch, Textarea, useToast } from '@/ui'

type LinkOption = { id: string; label: string; kind: 'maintenance' | 'cleaning' }

export function AutocontrolForm({ me, kind }: { me: Me; kind: AutocontrolKind }) {
  const navigate = useNavigate()
  const toast = useToast()
  const [params] = useSearchParams()
  const canOperate = allows(me, 'cellar.operate')
  const today = todayMadrid()
  const [day, setDay] = useState<string | null>(today)
  const [responsible, setResponsible] = useState(me.display_name)
  const [signature, setSignature] = useState(me.display_name)
  const [execution, setExecution] = useState(me.display_name)
  const [surveillance, setSurveillance] = useState(me.display_name)
  const [noIncidents, setNoIncidents] = useState(false)
  const [marks, setMarks] = useState<Record<string, Mark>>(() => Object.fromEntries(MAINTENANCE_ITEMS.map(([code]) => [code, 'blank'])))
  const [closed, setClosed] = useState<number[]>([])
  const [cells, setCells] = useState<Record<string, { executed: boolean; watched: boolean }>>({})
  const [lot, setLot] = useState('')
  const [product, setProduct] = useState('')
  const [stage, setStage] = useState('')
  const [so2Lot, setSo2Lot] = useState('')
  const [dose, setDose] = useState('')
  const [time, setTime] = useState('09:30')
  const [point, setPoint] = useState('')
  const [crl, setCrl] = useState('')
  const [organoleptic, setOrganoleptic] = useState<'C' | 'NC'>('C')
  const [incidentText, setIncidentText] = useState('')
  const [action, setAction] = useState('')
  const [incidentSignature, setIncidentSignature] = useState('')
  const [link, setLink] = useState(params.get('mantenimiento') ? `m:${params.get('mantenimiento')}` : params.get('limpieza') ? `l:${params.get('limpieza')}` : '')
  const [links, setLinks] = useState<LinkOption[]>([])
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [formError, setFormError] = useState('')
  const [saving, setSaving] = useState(false)
  const weekStart = day ? mondayOf(day) : mondayOf(today)
  const crlHint = crlWarning(crl)

  useEffect(() => {
    if (kind !== 'incidencias') return
    const controller = new AbortController()
    Promise.all([
      listAutocontrol<MaintenanceRow>('mantenimiento', controller.signal),
      listAutocontrol<CleaningRow>('limpieza', controller.signal),
    ]).then(([maintenance, cleaning]) => {
      setLinks([
        ...maintenance.items.filter((row) => !row.no_incidents).map((row) => ({
          id: `m:${row.id}`,
          kind: 'maintenance' as const,
          label: `${dmy(row.checked_on)} · ${row.responsible}`,
        })),
        ...cleaning.items.filter((row) => !row.no_incidents).map((row) => ({
          id: `l:${row.id}`,
          kind: 'cleaning' as const,
          label: `${dmy(row.week_start)} · ${row.execution_responsible}`,
        })),
      ])
    }).catch(() => undefined)
    return () => controller.abort()
  }, [kind])

  const incident = useMemo(() => {
    if (kind === 'incidencias' || noIncidents) return null
    if (!incidentText && !action && !incidentSignature) return null
    return {
      occurred_on: day,
      description: incidentText,
      corrective_action: action,
      signature: incidentSignature || signature,
    }
  }, [action, day, incidentSignature, incidentText, kind, noIncidents, signature])

  async function submit() {
    if (!canOperate || !day) return
    const next: Record<string, string> = {}
    const extraIncident = (kind === 'mantenimiento' || kind === 'limpieza') && !noIncidents
    if (extraIncident && (incidentText || action || incidentSignature) && (!incidentText || !action || !(incidentSignature || signature))) {
      next.incident = copy.higiene.acIncidentPartial
    }
    if (kind === 'limpieza' && day !== weekStart) next.week_start = copy.higiene.acMonday
    if (kind === 'agua' && !crlPayload(crl)) next.crl_mg_l = copy.higiene.acCrl
    setErrors(next)
    if (Object.keys(next).length > 0) return
    setSaving(true)
    setFormError('')
    try {
      const saved = await createAutocontrol<{ id: string }>(kind, payload(kind, {
        day,
        weekStart,
        responsible,
        signature,
        execution,
        surveillance,
        noIncidents,
        marks,
        closed,
        cells,
        lot,
        product,
        stage,
        so2Lot,
        dose,
        time,
        point,
        crl: crlPayload(crl) ?? crl,
        organoleptic,
        incident,
        link,
        incidentText,
        action,
        incidentSignature: incidentSignature || signature,
      }))
      toast(copy.higiene.acSaved)
      navigate(kindPath(kind, saved.id))
    } catch (err: unknown) {
      setErrors(errorFields(err))
      setFormError(errorText(err, copy.higiene.failed))
    } finally {
      setSaving(false)
    }
  }

  return (
    <RecordPage
      screen="higiene-autocontrol-nueva"
      backTo={kindPath(kind)}
      backLabel={kindLabel(kind)}
      footer={
        <>
          <Button type="button" variant="ghost" size="sm" onClick={() => navigate(kindPath(kind))}>{copy.higiene.cancel}</Button>
          <Button type="button" variant="primary" size="sm" loading={saving} disabled={!canOperate} onClick={() => void submit()}>{copy.higiene.save}</Button>
        </>
      }
    >
      <h2 className="text-body font-medium text-ink-900">{kindLabel(kind)}</h2>
      {kind === 'so2' ? <p className="text-caption text-text-tertiary">{copy.higiene.acSo2Note}</p> : null}
      {formError ? <Alert tone="danger">{formError}</Alert> : null}
      <Field id="autocontrol-fecha" label={copy.higiene.date} error={errors.checked_on || errors.dosed_on || errors.sampled_on || errors.occurred_on || errors.week_start}>
        <DatePicker value={day} onChange={setDay} locale="es" timeZone="Europe/Madrid" labels={dateLabels()} className="w-full" />
      </Field>
      {kind === 'limpieza' && day && day !== weekStart ? (
        <Button type="button" variant="secondary" size="sm" onClick={() => setDay(weekStart)}>
          {copy.higiene.acMonday} · {dmy(weekStart)}
        </Button>
      ) : null}
      {kind === 'mantenimiento' ? (
        <MaintenanceFields
          responsible={responsible}
          signature={signature}
          marks={marks}
          noIncidents={noIncidents}
          onResponsible={setResponsible}
          onSignature={setSignature}
          onMark={(code, result) => setMarks((current) => ({ ...current, [code]: result }))}
          onNoIncidents={setNoIncidents}
          errors={errors}
        />
      ) : null}
      {kind === 'so2' ? (
        <div className="grid gap-3">
          <Field id="so2-lote" label={copy.higiene.acLot} error={errors.lot_code}><Input id="so2-lote" value={lot} onChange={(event) => setLot(event.target.value)} /></Field>
          <Field id="so2-producto" label={copy.higiene.acProduct} error={errors.product_name}><Input id="so2-producto" value={product} onChange={(event) => setProduct(event.target.value)} /></Field>
          <Field id="so2-etapa" label={copy.higiene.acStage} error={errors.stage}><Input id="so2-etapa" value={stage} onChange={(event) => setStage(event.target.value)} /></Field>
          <Field id="so2-lote-so2" label={copy.higiene.acSo2Lot} error={errors.so2_lot}><Input id="so2-lote-so2" value={so2Lot} onChange={(event) => setSo2Lot(event.target.value)} /></Field>
          <Field id="so2-dosis" label={copy.higiene.acDose} error={errors.dose}><Input id="so2-dosis" value={dose} onChange={(event) => setDose(event.target.value)} /></Field>
          <Field id="so2-firma" label={copy.higiene.acSignature} error={errors.signature}><Input id="so2-firma" value={signature} onChange={(event) => setSignature(event.target.value)} /></Field>
        </div>
      ) : null}
      {kind === 'limpieza' ? (
        <CleaningFields
          execution={execution}
          surveillance={surveillance}
          weekStart={weekStart}
          today={today}
          closed={closed}
          cells={cells}
          noIncidents={noIncidents}
          onExecution={setExecution}
          onSurveillance={setSurveillance}
          onClosed={setClosed}
          onCell={(key, patch) => setCells((current) => {
            const previous = current[key] ?? { executed: false, watched: false }
            return { ...current, [key]: { ...previous, ...patch } }
          })}
          onNoIncidents={setNoIncidents}
          errors={errors}
        />
      ) : null}
      {kind === 'agua' ? (
        <div className="grid gap-3">
          <Field id="agua-hora" label={copy.higiene.acTime} error={errors.sampled_time}>
            <Input id="agua-hora" value={time} onChange={(event) => setTime(event.target.value)} placeholder="09:30" />
          </Field>
          <Field id="agua-punto" label={copy.higiene.acPoint} error={errors.sampling_point}>
            <Input id="agua-punto" value={point} onChange={(event) => setPoint(event.target.value)} />
          </Field>
          <Field id="agua-crl" label={copy.higiene.acCrl} error={errors.crl_mg_l} hint={crlHint ?? undefined}>
            <Input id="agua-crl" value={crl} onChange={(event) => setCrl(event.target.value)} inputMode="decimal" />
          </Field>
          {crlHint ? <Alert tone="warning">{crlHint}</Alert> : null}
          <div className="flex gap-1.5">
            <Chip pressed={organoleptic === 'C'} active={organoleptic === 'C'} onClick={() => setOrganoleptic('C')}>{copy.higiene.acConform}</Chip>
            <Chip pressed={organoleptic === 'NC'} active={organoleptic === 'NC'} onClick={() => setOrganoleptic('NC')}>{copy.higiene.acNonconform}</Chip>
          </div>
          <Field id="agua-responsable" label={copy.higiene.acResponsible} error={errors.responsible}><Input id="agua-responsable" value={responsible} onChange={(event) => setResponsible(event.target.value)} /></Field>
          <Field id="agua-firma" label={copy.higiene.acSignature} error={errors.signature}><Input id="agua-firma" value={signature} onChange={(event) => setSignature(event.target.value)} /></Field>
        </div>
      ) : null}
      {kind === 'incidencias' ? (
        <div className="grid gap-3">
          <Field id="incidencia-texto" label={copy.higiene.acIncident} error={errors.description}>
            <Textarea id="incidencia-texto" value={incidentText} onChange={(event) => setIncidentText(event.target.value)} />
          </Field>
          <Field id="incidencia-medida" label={copy.higiene.acAction} error={errors.corrective_action}>
            <Textarea id="incidencia-medida" value={action} onChange={(event) => setAction(event.target.value)} />
          </Field>
          <Field id="incidencia-firma" label={copy.higiene.acSignature} error={errors.signature}>
            <Input id="incidencia-firma" value={signature} onChange={(event) => setSignature(event.target.value)} />
          </Field>
          <Field id="incidencia-vinculo" label={copy.higiene.acLink}>
            <Select id="incidencia-vinculo" className="w-full" value={link} onChange={(event) => setLink(event.target.value)}>
              <option value="">{copy.higiene.acUnlinked}</option>
              {links.map((option) => <option key={option.id} value={option.id}>{option.label}</option>)}
            </Select>
          </Field>
        </div>
      ) : null}
      {kind === 'mantenimiento' || kind === 'limpieza' ? (
        <IncidentExtra
          open={!noIncidents}
          text={incidentText}
          action={action}
          signature={incidentSignature}
          error={errors.incident}
          onText={setIncidentText}
          onAction={setAction}
          onSignature={setIncidentSignature}
        />
      ) : null}
    </RecordPage>
  )
}

function payload(kind: AutocontrolKind, form: {
  day: string
  weekStart: string
  responsible: string
  signature: string
  execution: string
  surveillance: string
  noIncidents: boolean
  marks: Record<string, Mark>
  closed: number[]
  cells: Record<string, { executed: boolean; watched: boolean }>
  lot: string
  product: string
  stage: string
  so2Lot: string
  dose: string
  time: string
  point: string
  crl: string
  organoleptic: 'C' | 'NC'
  incident: { occurred_on: string | null; description: string; corrective_action: string; signature: string } | null
  link: string
  incidentText: string
  action: string
  incidentSignature: string
}) {
  if (kind === 'mantenimiento') {
    return {
      checked_on: form.day,
      responsible: form.responsible,
      signature: form.signature,
      no_incidents: form.noIncidents,
      items: MAINTENANCE_ITEMS.map(([code]) => ({ code, result: form.marks[code] ?? 'blank' })),
      incident: form.incident,
    }
  }
  if (kind === 'so2') {
    return {
      dosed_on: form.day,
      lot_code: form.lot,
      product_name: form.product,
      stage: form.stage,
      so2_lot: form.so2Lot,
      dose: form.dose,
      signature: form.signature,
    }
  }
  if (kind === 'limpieza') {
    const marks = Object.entries(form.cells).flatMap(([key, cell]) => {
      if (!cell.executed && !cell.watched) return []
      const [area, day] = key.split(':')
      return [{ area, day: Number(day), executed: cell.executed, watched: cell.watched }]
    })
    return {
      week_start: form.weekStart,
      execution_responsible: form.execution,
      surveillance_responsible: form.surveillance,
      no_incidents: form.noIncidents,
      closed_days: form.closed,
      marks,
      incident: form.incident,
    }
  }
  if (kind === 'agua') {
    return {
      sampled_on: form.day,
      sampled_time: form.time,
      sampling_point: form.point,
      crl_mg_l: form.crl,
      organoleptic: form.organoleptic,
      responsible: form.responsible,
      signature: form.signature,
    }
  }
  const maintenance = form.link.startsWith('m:') ? form.link.slice(2) : null
  const cleaning = form.link.startsWith('l:') ? form.link.slice(2) : null
  return {
    occurred_on: form.day,
    description: form.incidentText,
    corrective_action: form.action,
    signature: form.incidentSignature,
    maintenance_check_id: maintenance,
    cleaning_week_id: cleaning,
  }
}

function MaintenanceFields({
  responsible, signature, marks, noIncidents, onResponsible, onSignature, onMark, onNoIncidents, errors,
}: {
  responsible: string
  signature: string
  marks: Record<string, Mark>
  noIncidents: boolean
  onResponsible: (value: string) => void
  onSignature: (value: string) => void
  onMark: (code: string, result: Mark) => void
  onNoIncidents: (value: boolean) => void
  errors: Record<string, string>
}) {
  return (
    <div className="grid gap-3">
      <Field id="mant-responsable" label={copy.higiene.acResponsible} error={errors.responsible}>
        <Input id="mant-responsable" value={responsible} onChange={(event) => onResponsible(event.target.value)} />
      </Field>
      <Field id="mant-firma" label={copy.higiene.acSignature} error={errors.signature}>
        <Input id="mant-firma" value={signature} onChange={(event) => onSignature(event.target.value)} />
      </Field>
      {errors.items ? <Alert tone="danger">{errors.items}</Alert> : null}
      <div className="grid gap-2">
        {MAINTENANCE_ITEMS.map(([code, label]) => (
          <div key={code} className="flex flex-wrap items-center justify-between gap-2 border-b border-border-subtle py-2">
            <span className="text-label text-ink-900">{label}</span>
            <div className="flex gap-1">
              {(['si', 'no', 'blank'] as const).map((result) => (
                <Chip key={result} pressed={marks[code] === result} active={marks[code] === result} onClick={() => onMark(code, result)}>
                  {result === 'si' ? copy.higiene.acSi : result === 'no' ? copy.higiene.acNo : copy.higiene.acBlank}
                </Chip>
              ))}
            </div>
          </div>
        ))}
      </div>
      <label className="flex items-center gap-2 text-label text-ink-900">
        <Switch checked={noIncidents} onChange={onNoIncidents} aria-label={copy.higiene.acNoIncidents} />
        {copy.higiene.acNoIncidents}
      </label>
    </div>
  )
}

function CleaningFields({
  execution, surveillance, weekStart, today, closed, cells, noIncidents,
  onExecution, onSurveillance, onClosed, onCell, onNoIncidents, errors,
}: {
  execution: string
  surveillance: string
  weekStart: string
  today: string
  closed: number[]
  cells: Record<string, { executed: boolean; watched: boolean }>
  noIncidents: boolean
  onExecution: (value: string) => void
  onSurveillance: (value: string) => void
  onClosed: (days: number[]) => void
  onCell: (key: string, patch: { executed?: boolean; watched?: boolean }) => void
  onNoIncidents: (value: boolean) => void
  errors: Record<string, string>
}) {
  return (
    <div className="grid gap-3">
      <Field id="limp-ejec" label={copy.higiene.acExec} error={errors.execution_responsible}>
        <Input id="limp-ejec" value={execution} onChange={(event) => onExecution(event.target.value)} />
      </Field>
      <Field id="limp-vigil" label={copy.higiene.acWatch} error={errors.surveillance_responsible}>
        <Input id="limp-vigil" value={surveillance} onChange={(event) => onSurveillance(event.target.value)} />
      </Field>
      {errors.marks ? <Alert tone="danger">{errors.marks}</Alert> : null}
      <div className="overflow-x-auto">
        <table className="w-full border-collapse text-caption">
          <thead>
            <tr>
              <th className="border border-border px-2 py-1 text-left font-medium">{copy.higiene.acZone}</th>
              {copy.higiene.acDays.map((label, index) => {
                const date = addDays(weekStart, index)
                const isClosed = closed.includes(index)
                return (
                  <th key={label} className="border border-border px-1 py-1 font-medium">
                    <div>{label}</div>
                    <div className="text-text-tertiary">{dmy(date).slice(0, 5)}</div>
                    <div className="mt-1 flex justify-center">
                      <Checkbox
                        size="sm"
                        checked={isClosed}
                        ariaLabel={`${label} ${copy.higiene.acClosed}`}
                        onChange={() => onClosed(isClosed ? closed.filter((day) => day !== index) : [...closed, index].sort())}
                      />
                    </div>
                    {isClosed ? <div>X</div> : null}
                  </th>
                )
              })}
            </tr>
          </thead>
          <tbody>
            {CLEANING_AREAS.map(([code, label]) => (
              <tr key={code}>
                <td className="border border-border px-2 py-1">{label}</td>
                {copy.higiene.acDays.map((_, index) => {
                  const key = `${code}:${index}`
                  const cell = cells[key]
                  const future = addDays(weekStart, index) > today
                  const isClosed = closed.includes(index)
                  return (
                    <td key={key} className="border border-border px-1 py-1 text-center">
                      {isClosed ? 'X' : (
                        <div className="flex flex-col gap-1">
                          <Chip pressed={Boolean(cell?.executed)} active={Boolean(cell?.executed)} onClick={() => { if (!future) onCell(key, { executed: !cell?.executed }) }}>{copy.higiene.acEjec}</Chip>
                          <Chip pressed={Boolean(cell?.watched)} active={Boolean(cell?.watched)} onClick={() => { if (!future) onCell(key, { watched: !cell?.watched }) }}>{copy.higiene.acVigil}</Chip>
                        </div>
                      )}
                    </td>
                  )
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <label className="flex items-center gap-2 text-label text-ink-900">
        <Switch checked={noIncidents} onChange={onNoIncidents} aria-label={copy.higiene.acNoIncidents} />
        {copy.higiene.acNoIncidents}
      </label>
    </div>
  )
}

function IncidentExtra({
  open, text, action, signature, error, onText, onAction, onSignature,
}: {
  open: boolean
  text: string
  action: string
  signature: string
  error?: string
  onText: (value: string) => void
  onAction: (value: string) => void
  onSignature: (value: string) => void
}) {
  if (!open) return null
  return (
    <div className="grid gap-3">
      {error ? <Alert tone="danger">{error}</Alert> : null}
      <Field id="extra-incidencia" label={copy.higiene.acIncident}>
        <Textarea id="extra-incidencia" value={text} onChange={(event) => onText(event.target.value)} />
      </Field>
      <Field id="extra-medida" label={copy.higiene.acAction}>
        <Textarea id="extra-medida" value={action} onChange={(event) => onAction(event.target.value)} />
      </Field>
      <Field id="extra-firma" label={copy.higiene.acSignature}>
        <Input id="extra-firma" value={signature} onChange={(event) => onSignature(event.target.value)} />
      </Field>
    </div>
  )
}
