import { useEffect, useMemo, useState } from 'react'
import { Field } from '@/components/Field'
import { copy } from '@/i18n'
import { ApiError, api } from '@/lib/api'
import type { Catalog } from '@/pages/existencias/adapt'
import { Alert, Button, Dialog, DialogBody, DialogFooter, DialogHeader, Input, Select, Textarea } from '@/ui'

type Row = Record<string, unknown>

async function pageOf(path: string): Promise<Row[]> {
  const body = await api<{ items?: Row[] }>(`${path}?limit=100`)
  return body.items ?? []
}

export function StockAdjust({
  open,
  catalog,
  onClose,
  onSaved,
}: {
  open: boolean
  catalog: Catalog
  onClose: () => void
  onSaved: (warning: string | null) => void
}) {
  const [productId, setProductId] = useState('')
  const [lotId, setLotId] = useState('')
  const [locationId, setLocationId] = useState('')
  const [ownerId, setOwnerId] = useState('')
  const [qty, setQty] = useState('')
  const [reason, setReason] = useState('')
  const [day, setDay] = useState(() => new Date().toISOString().slice(0, 10))
  const [fiscalMode, setFiscalMode] = useState<'auto' | 'physical_only' | 'post'>('auto')
  const [warning, setWarning] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const [products, setProducts] = useState<{ id: string; name: string; sku: string }[]>([])
  const [lots, setLots] = useState<{ id: string; code: string }[]>([])
  const [locations, setLocations] = useState<{ id: string; code: string; name: string }[]>([])
  useEffect(() => {
    if (!open) return
    let active = true
    Promise.all([pageOf('/v1/products'), pageOf('/v1/lots'), pageOf('/v1/locations')])
      .then(([productRows, lotRows, locationRows]) => {
        if (!active) return
        setProducts(productRows.flatMap((row) => {
          const id = String(row.id ?? '')
          if (!id) return []
          return [{ id, name: String(row.name ?? row.sku ?? 'Producto'), sku: String(row.sku ?? '') }]
        }).sort((a, b) => a.name.localeCompare(b.name, 'es')))
        setLots(lotRows.flatMap((row) => {
          const id = String(row.id ?? '')
          if (!id) return []
          return [{ id, code: String(row.code ?? id.slice(0, 8)) }]
        }).sort((a, b) => a.code.localeCompare(b.code, 'es')))
        setLocations(locationRows.flatMap((row) => {
          const id = String(row.id ?? '')
          if (!id || row.is_active === false) return []
          return [{ id, code: String(row.code ?? ''), name: String(row.name ?? '') }]
        }).sort((a, b) => a.code.localeCompare(b.code, 'es')))
      })
      .catch(() => {
        if (!active) return
        setError(copy.error.load)
      })
    return () => {
      active = false
    }
  }, [open])
  useEffect(() => {
    if (!open) return
    const units = Number(qty)
    if (!productId || !locationId || !ownerId || !Number.isInteger(units) || units === 0) {
      setWarning(null)
      return
    }
    const controller = new AbortController()
    const timer = window.setTimeout(() => {
      api<{ warnings?: string[] }>('/v1/stock/adjustments/preview', {
        method: 'POST',
        signal: controller.signal,
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          product_id: productId,
          lot_id: lotId || null,
          location_id: locationId,
          owner_entity_id: ownerId,
          qty_units: units,
          reason: reason.trim().length >= 3 ? reason.trim() : 'Vista previa del ajuste',
          occurred_at: day,
          fiscal_mode: fiscalMode,
        }),
      })
        .then((body) => {
          if (controller.signal.aborted) return
          const text = body.warnings?.find((line) => line.trim() !== '') ?? null
          setWarning(text)
        })
        .catch((caught: unknown) => {
          if (controller.signal.aborted || (caught instanceof DOMException && caught.name === 'AbortError')) return
          setWarning(null)
        })
    }, 250)
    return () => {
      controller.abort()
      window.clearTimeout(timer)
    }
  }, [open, productId, lotId, locationId, ownerId, qty, reason, day, fiscalMode])
  const owners = useMemo(
    () => [...catalog.entities.entries()].filter(([, entity]) => entity.code === 'PO' || entity.code === 'CVPO'),
    [catalog.entities],
  )

  function close() {
    if (saving) return
    setError(null)
    setWarning(null)
    setFiscalMode('auto')
    onClose()
  }

  return (
    <Dialog open={open} onClose={close} labelledBy="ajuste-titulo" size="sm">
      <form
        className="flex min-h-0 flex-1 flex-col"
        onSubmit={(event) => {
          event.preventDefault()
          const units = Number(qty)
          if (!productId || !locationId || !ownerId) {
            setError(copy.stock.adjustNeed)
            return
          }
          if (!Number.isInteger(units) || units === 0) {
            setError(copy.stock.adjustQty)
            return
          }
          if (reason.trim().length < 3) {
            setError(copy.stock.adjustReason)
            return
          }
          setSaving(true)
          setError(null)
          api('/v1/stock/adjustments', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({
              product_id: productId,
              lot_id: lotId || null,
              location_id: locationId,
              owner_entity_id: ownerId,
              qty_units: units,
              reason: reason.trim(),
              occurred_at: day,
              fiscal_mode: fiscalMode,
            }),
          })
            .then((saved) => {
              setSaving(false)
              const posted = saved as { warnings?: string[] }
              onSaved(posted.warnings?.find((line) => line.trim() !== '') ?? null)
            })
            .catch((caught: unknown) => {
              setSaving(false)
              setError(caught instanceof ApiError ? caught.message : copy.error.load)
            })
        }}
      >
        <DialogHeader titleId="ajuste-titulo" title={copy.stock.adjustTitle} onClose={close} />
        <DialogBody>
          <div className="grid gap-3">
            <Field id="ajuste-producto" label={copy.stock.adjustProduct}>
              <Select id="ajuste-producto" value={productId} onChange={(event) => setProductId(event.target.value)}>
                <option value="">{copy.stock.adjustPick}</option>
                {products.map((product) => (
                  <option key={product.id} value={product.id}>{product.name} · {product.sku}</option>
                ))}
              </Select>
            </Field>
            <Field id="ajuste-lote" label={copy.stock.adjustLot}>
              <Select id="ajuste-lote" value={lotId} onChange={(event) => setLotId(event.target.value)}>
                <option value="">{copy.stock.adjustNoLot}</option>
                {lots.map((lot) => (
                  <option key={lot.id} value={lot.id}>{lot.code}</option>
                ))}
              </Select>
            </Field>
            <Field id="ajuste-ubicacion" label={copy.stock.location}>
              <Select id="ajuste-ubicacion" value={locationId} onChange={(event) => setLocationId(event.target.value)}>
                <option value="">{copy.stock.adjustPick}</option>
                {locations.map((place) => (
                  <option key={place.id} value={place.id}>{place.code} · {place.name}</option>
                ))}
              </Select>
            </Field>
            <Field id="ajuste-dueno" label={copy.stock.company}>
              <Select id="ajuste-dueno" value={ownerId} onChange={(event) => setOwnerId(event.target.value)}>
                <option value="">{copy.stock.adjustPick}</option>
                {owners.map(([id, entity]) => (
                  <option key={id} value={id}>{entity.code}</option>
                ))}
              </Select>
            </Field>
            <Field id="ajuste-cantidad" label={copy.stock.adjustQtyLabel} hint={copy.stock.adjustQtyHint}>
              <Input id="ajuste-cantidad" inputMode="numeric" value={qty} onChange={(event) => setQty(event.target.value)} />
            </Field>
            <Field id="ajuste-fecha" label={copy.stock.adjustDate}>
              <Input id="ajuste-fecha" type="date" value={day} onChange={(event) => setDay(event.target.value)} />
            </Field>
            <Field id="ajuste-motivo" label={copy.stock.adjustReasonLabel}>
              <Textarea id="ajuste-motivo" value={reason} onChange={(event) => setReason(event.target.value)} />
            </Field>
            <Field id="ajuste-fiscal" label={copy.stock.adjustFiscal} hint={copy.stock.adjustFiscalHint}>
              <Select id="ajuste-fiscal" value={fiscalMode} onChange={(event) => setFiscalMode(event.target.value as 'auto' | 'physical_only' | 'post')}>
                <option value="auto">{copy.stock.adjustFiscalAuto}</option>
                <option value="physical_only">{copy.stock.adjustFiscalPhysical}</option>
                <option value="post">{copy.stock.adjustFiscalPost}</option>
              </Select>
            </Field>
          </div>
        </DialogBody>
        {warning ? (
          <div className="shrink-0 px-4 pb-1 sm:px-6">
            <Alert tone="warning" className="items-start">{warning}</Alert>
          </div>
        ) : null}
        <DialogFooter error={error}>
          <Button type="button" variant="secondary" size="sm" onClick={close}>{copy.stock.cancel}</Button>
          <Button type="submit" size="sm" loading={saving}>{copy.stock.adjust}</Button>
        </DialogFooter>
      </form>
    </Dialog>
  )
}
