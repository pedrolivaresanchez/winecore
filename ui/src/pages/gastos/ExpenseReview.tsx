import { useEffect, useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useChromeTitle } from '@/app/shell/shell-context'
import { ArrowLeft, MoreVertical } from '@/ui/icons'
import {
  Alert,
  Badge,
  Button,
  Dialog,
  DialogBody,
  DialogFooter,
  DialogHeader,
  Checkbox,
  DatePicker,
  GlassMenu,
  Input,
  Select,
  MenuItem,
  StatusChip,
  Textarea,
  useMenuOpen,
  useToast,
} from '@/ui'
import { ConfirmDialog } from '@/components/ConfirmDialog'
import { Field } from '@/components/Field'
import { ErrorState } from '@/components/ErrorState'
import { NoPermission } from '@/components/NoPermission'
import { useApi } from '@/hooks/use-api'
import { useMinWidth } from '@/hooks/use-media'
import { copy } from '@/i18n'
import { ApiError } from '@/lib/api'
import { createPayment, type PaymentMethod } from '@/lib/finance'
import { centsOf, textFromCents, todayMadrid } from '@/pages/cobros/money'
import { createContact, duplicateContact, listContacts } from '@/lib/contacts'
import { iconStroke } from '@/lib/motion'
import { cn } from '@/lib/cn'
import { allows } from '@/lib/permissions'
import { formatDate } from '@/lib/format'
import type { Me } from '@/lib/types'
import { approveExpense, deleteExpenseDraft, patchExpense, rejectExpense, validateExpense } from '@/pages/gastos/api'
import { categoryLabel, statusLabel, statusTone } from '@/pages/gastos/catalog'
import { DocumentView } from '@/pages/gastos/DocumentView'
import { ExpensePayButton, ExpensePayChip, ExpensePayments } from '@/pages/gastos/ExpensePayment'
import { canPayExpense, expenseOutstandingCents } from '@/pages/gastos/expense-pay'
import { ExpenseForm } from '@/pages/gastos/ExpenseForm'
import { draftFrom, totalsDrift, type Expense, type ExpenseDraft, type SupplierOption } from '@/pages/gastos/types'
import { RecordSkeleton } from '@/components/RecordSkeleton'

type TabId = 'datos' | 'documento'

export function ExpenseReview({ me, id }: { me: Me; id: string }) {
  const expense = useApi<Expense>(id ? `/v1/supplier-invoices/${id}` : null)
  useChromeTitle(expense.data?.supplier_name || copy.gastos.title)
  if (!allows(me, 'purchasing.read')) return <NoPermission />
  if (expense.loading && !expense.data) {
    return <RecordSkeleton />
  }
  if (expense.error || !expense.data) {
    return (
      <div className="p-6">
        <ErrorState
          title={`${copy.error.load} (${expense.error?.code ?? 'WC_ERROR'})`}
          detail={expense.error?.message}
          onRetry={expense.reload}
        />
      </div>
    )
  }
  return <Loaded me={me} expense={expense.data} onReload={expense.reload} />
}

function Loaded({ me, expense, onReload }: { me: Me; expense: Expense; onReload: () => void }) {
  const navigate = useNavigate()
  const toast = useToast()
  const more = useMenuOpen()
  const desktop = useMinWidth(1024)
  const wideActions = useMinWidth(640)
  const canWrite = allows(me, 'purchasing.write')
  const canApprove = allows(me, 'purchasing.approve')
  const canCreateSupplier = allows(me, 'contacts.write')
  const [tab, setTab] = useState<TabId>('datos')
  const [draft, setDraft] = useState<ExpenseDraft>(() => draftFrom(expense))
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [stale, setStale] = useState(false)
  const [saving, setSaving] = useState(false)
  const [acting, setActing] = useState<'validate' | 'approve' | 'reject' | 'delete' | null>(null)
  const [approveOpen, setApproveOpen] = useState(false)
  const [approveError, setApproveError] = useState<string | null>(null)
  const [markPaid, setMarkPaid] = useState(false)
  const [paidDate, setPaidDate] = useState<string | null>(todayMadrid())
  const [paidMethod, setPaidMethod] = useState<PaymentMethod>('transfer')
  const [rejectOpen, setRejectOpen] = useState(false)
  const [deleteOpen, setDeleteOpen] = useState(false)
  const [reason, setReason] = useState('')
  const [supplierOpen, setSupplierOpen] = useState(false)
  const [supplierName, setSupplierName] = useState(expense.supplier_name ?? '')
  const [supplierTax, setSupplierTax] = useState(expense.supplier_tax_id ?? '')
  const [creating, setCreating] = useState(false)
  const [suppliers, setSuppliers] = useState<SupplierOption[]>([])

  useEffect(() => {
    setDraft(draftFrom(expense))
    setStale(false)
  }, [expense])

  useEffect(() => {
    const controller = new AbortController()
    listContacts({ role: 'supplier', limit: 100 }, controller.signal)
      .then((page) =>
        setSuppliers(page.items.map((item) => ({ id: item.id, legal_name: item.legal_name, tax_id: item.tax_id }))),
      )
      .catch(() => undefined)
    return () => controller.abort()
  }, [])

  const options = useMemo(() => {
    if (!draft.supplier_id || suppliers.some((item) => item.id === draft.supplier_id)) return suppliers
    return [{ id: draft.supplier_id, legal_name: draft.supplier_name, tax_id: draft.supplier_tax_id || null }, ...suppliers]
  }, [draft.supplier_id, draft.supplier_name, draft.supplier_tax_id, suppliers])

  const dirty = JSON.stringify(draft) !== JSON.stringify(draftFrom(expense))
  const editable = canWrite && (expense.status === 'captured' || expense.status === 'validated')
  const duplicate = expense.status === 'duplicate' || Boolean(expense.duplicate_of_id)
  const screen = duplicate ? 'gastos-duplicado' : 'gastos-revision'
  const showDocument = tab === 'documento' || (desktop && tab === 'datos')
  const showForm = tab === 'datos'

  async function persist(): Promise<Expense> {
    return patchExpense(expense.id, draft, expense.updated_at)
  }

  async function save() {
    setSaving(true)
    setErrors({})
    setStale(false)
    try {
      await persist()
      toast(copy.gastos.saved)
      onReload()
    } catch (error: unknown) {
      if (error instanceof ApiError && error.code === 'WC_STALE_VERSION') setStale(true)
      else if (error instanceof ApiError && error.fields) setErrors(error.fields)
      else toast(error instanceof ApiError ? error.message : copy.gastos.failed)
    } finally {
      setSaving(false)
    }
  }

  async function validate() {
    setActing('validate')
    setErrors({})
    setStale(false)
    try {
      const current = dirty ? await persist() : expense
      const next = await validateExpense(current.id, current.updated_at)
      toast(next.status === 'duplicate' ? copy.gastos.duplicate : copy.gastos.validated)
      onReload()
    } catch (error: unknown) {
      if (error instanceof ApiError && error.code === 'WC_STALE_VERSION') setStale(true)
      else if (error instanceof ApiError && error.fields) setErrors(error.fields)
      else toast(error instanceof ApiError ? error.message : copy.gastos.failed)
    } finally {
      setActing(null)
    }
  }

  /**
   * Aprueba el gasto. Si sigue Capturado, antes lo valida (la aprobación solo acepta gastos
   * validados). Con «marcar como pagada», registra además el pago completo con la fecha y la
   * forma elegidas.
   */
  async function approve() {
    setActing('approve')
    setStale(false)
    setApproveError(null)
    try {
      let current = dirty ? await persist() : expense
      if (current.status === 'captured') {
        current = await validateExpense(current.id, current.updated_at)
        if (current.status === 'duplicate') {
          setApproveOpen(false)
          toast(copy.gastos.duplicate)
          onReload()
          return
        }
      }
      if (current.status !== 'validated' && current.status !== 'approved') {
        setApproveError(copy.gastos.failed)
        return
      }
      const next = current.status === 'validated' ? await approveExpense(current.id, current.updated_at) : current
      if (next.status === 'duplicate') {
        setApproveOpen(false)
        toast(copy.gastos.duplicate)
        onReload()
        return
      }
      let paidOk = false
      if (markPaid && next.status === 'approved' && canPayExpense(next) && next.supplier_id && paidDate) {
        const pending = Math.max(0, expenseOutstandingCents(next))
        try {
          await createPayment({
            direction: 'out',
            method: paidMethod,
            amount: textFromCents(pending),
            value_date: paidDate,
            counterparty_id: next.supplier_id,
            legal_entity_id: next.legal_entity_id,
            allocations: [{ target_table: 'purchasing.supplier_invoice', target_id: next.id, amount: textFromCents(pending) }],
          })
          paidOk = true
        } catch (error: unknown) {
          toast(error instanceof ApiError ? error.message : copy.gastos.failed)
        }
      }
      setApproveOpen(false)
      toast(paidOk ? copy.gastos.approvedPaid : copy.gastos.approved)
      onReload()
    } catch (error: unknown) {
      if (error instanceof ApiError && error.code === 'WC_STALE_VERSION') {
        setApproveOpen(false)
        setStale(true)
      } else if (error instanceof ApiError && error.fields) {
        setApproveError(Object.values(error.fields).join(' ') || error.message)
      } else setApproveError(error instanceof ApiError ? error.message : copy.gastos.failed)
    } finally {
      setActing(null)
    }
  }

  async function reject() {
    setActing('reject')
    setStale(false)
    try {
      await rejectExpense(expense.id, expense.updated_at, reason.trim())
      setRejectOpen(false)
      setReason('')
      toast(copy.gastos.rejected)
      onReload()
    } catch (error: unknown) {
      if (error instanceof ApiError && error.code === 'WC_STALE_VERSION') {
        setRejectOpen(false)
        setStale(true)
      } else if (error instanceof ApiError && error.fields?.reason) setErrors({ reason: error.fields.reason })
      else toast(error instanceof ApiError ? error.message : copy.gastos.failed)
    } finally {
      setActing(null)
    }
  }

  async function createSupplier() {
    setCreating(true)
    try {
      const created = await createContact(
        {
          kind: 'company',
          legal_name: supplierName.trim(),
          tax_id: supplierTax.trim(),
          country_code: 'ES',
          language: 'es',
          is_customer: false,
          is_supplier: true,
          is_carrier: false,
          is_logistics_operator: false,
          vat_regime: 'general',
          payment_terms_days: 30,
        },
        `prov-${crypto.randomUUID()}`,
      )
      const option = { id: created.id, legal_name: created.legal_name, tax_id: created.tax_id }
      setSuppliers((current) => [option, ...current])
      setDraft((current) => ({
        ...current,
        supplier_id: created.id,
        supplier_name: created.legal_name,
        supplier_tax_id: created.tax_id ?? supplierTax.trim(),
      }))
      setSupplierOpen(false)
    } catch (error: unknown) {
      const existing = duplicateContact(error)
      if (existing) {
        setDraft((current) => ({ ...current, supplier_id: existing.id, supplier_name: existing.name }))
        setSupplierOpen(false)
        return
      }
      toast(error instanceof ApiError ? error.message : copy.gastos.failed)
    } finally {
      setCreating(false)
    }
  }

  const canReject = canWrite && (expense.status === 'captured' || expense.status === 'validated')
  const canDeleteDraft = canWrite && expense.status === 'captured'
  // Si puede aprobar, «Aprobar» ya valida antes: no hace falta el botón «Validar» aparte.
  const showValidate = canWrite && !canApprove && expense.status === 'captured' && !dirty
  // Quien puede aprobar ve «Aprobar» también en un gasto Capturado: se valida y se aprueba en un paso.
  const showApprove = canApprove && (expense.status === 'validated' || expense.status === 'captured')
  const canFinanceWrite = allows(me, 'finance.write')
  const offerMarkPaid = canFinanceWrite && Boolean(expense.supplier_id) && centsOf(expense.total) > 0 && expenseOutstandingCents(expense) > 0
  const showSave = editable && dirty

  return (
    <div data-screen={screen} className="flex min-h-0 flex-1 flex-col">
      <header className="flex h-11 shrink-0 items-center gap-2 border-b border-border-subtle px-3 sm:px-4">
        <Button type="button" variant="ghost" size="sm" iconOnly aria-label={copy.gastos.title} onClick={() => navigate('/gastos')}>
          <ArrowLeft strokeWidth={iconStroke} />
        </Button>
        <span className="min-w-0 truncate text-label text-text-tertiary">{copy.gastos.title}</span>
        <div className="ml-auto flex shrink-0 items-center gap-1.5">
          {wideActions && canReject ? (
            <Button type="button" variant="secondary" size="sm" onClick={() => setRejectOpen(true)}>
              {copy.gastos.reject}
            </Button>
          ) : null}
          {showSave ? (
            <Button type="button" variant="primary" size="sm" loading={saving} onClick={() => void save()}>
              {copy.gastos.save}
            </Button>
          ) : null}
          {wideActions && canWrite && expense.status === 'captured' ? (
            <Button type="button" variant="secondary" size="sm" onClick={() => setDeleteOpen(true)}>
              {copy.gastos.deleteDraft}
            </Button>
          ) : null}
          {showValidate ? (
            <Button type="button" variant="primary" size="sm" loading={acting === 'validate'} onClick={() => void validate()}>
              {copy.gastos.validate}
            </Button>
          ) : null}
          {showApprove ? (
            <Button
              type="button"
              variant="primary"
              size="sm"
              onClick={() => {
                setApproveError(null)
                setMarkPaid(false)
                setPaidDate(todayMadrid())
                setPaidMethod(
                  expense.payment_method && ['transfer', 'direct_debit', 'card', 'cash', 'other'].includes(expense.payment_method)
                    ? (expense.payment_method as PaymentMethod)
                    : 'transfer',
                )
                setApproveOpen(true)
              }}
            >
              {copy.gastos.approve}
            </Button>
          ) : null}
          <ExpensePayButton me={me} expense={expense} onChanged={onReload} />
          {!wideActions && (canReject || canDeleteDraft) ? (
            <GlassMenu
              open={more.open}
              onOpenChange={more.setOpen}
              placement="bottom-end"
              trigger={
                <Button type="button" variant="secondary" size="sm" iconOnly aria-label={copy.gastos.more} onClick={more.toggle}>
                  <MoreVertical strokeWidth={iconStroke} />
                </Button>
              }
            >
              {canDeleteDraft ? (
                <MenuItem
                  onClick={() => {
                    more.close()
                    setDeleteOpen(true)
                  }}
                >
                  {copy.gastos.deleteDraft}
                </MenuItem>
              ) : null}
              {canReject ? (
                <MenuItem
                  onClick={() => {
                    more.close()
                    setRejectOpen(true)
                  }}
                >
                  {copy.gastos.reject}
                </MenuItem>
              ) : null}
            </GlassMenu>
          ) : null}
        </div>
      </header>

      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto flex w-full max-w-5xl flex-col gap-5 px-4 py-5 sm:px-8">
          <header>
            <h1 className="text-body font-medium break-words text-ink-900">
              {expense.supplier_name || expense.supplier_invoice_number || copy.gastos.title}
            </h1>
            <p className="mt-0.5 text-label text-text-secondary">
              {[expense.supplier_invoice_number, expense.legal_entity_code, expense.issue_date ? formatDate(expense.issue_date) : null]
                .filter(Boolean)
                .join(' · ')}
            </p>
          </header>
          <div className="flex flex-wrap items-center gap-1.5">
            {expense.status === 'rejected' && expense.rejection_reason ? (
              <StatusChip tone="danger" detail={expense.rejection_reason}>
                {statusLabel(expense.status)}
              </StatusChip>
            ) : expense.status === 'validated' && !canApprove ? (
              <StatusChip tone="warning" detail={copy.gastos.pendingDetail}>
                {copy.gastos.pending}
              </StatusChip>
            ) : (
              <Badge tone={statusTone(expense.status)}>{statusLabel(expense.status)}</Badge>
            )}
            {expense.category_code ? <Badge tone="neutral">{categoryLabel(expense.category_code)}</Badge> : null}
            <ExpensePayChip expense={expense} />
            {expense.organic_relevant ? <Badge tone="success">{copy.gastos.organic}</Badge> : null}
            {expense.warnings.includes('entity_mismatch') ? <Badge tone="warning">{copy.gastos.entityMismatch}</Badge> : null}
            {expense.warnings.includes('supplier_unmatched') && !draft.supplier_id ? (
              <Badge tone="warning">{copy.gastos.unmatched}</Badge>
            ) : null}
          </div>
          {duplicate ? (
            <Alert tone="warning">
              <span className="text-label">{copy.gastos.duplicate}</span>
              {expense.duplicate_of_id ? (
                <a className="mt-1 block text-label font-medium text-ink-900 underline" href={`/gastos/${expense.duplicate_of_id}`}>
                  {copy.gastos.seeOriginal}
                </a>
              ) : null}
            </Alert>
          ) : null}
          {totalsDrift(draft) ? <Alert tone="warning">{copy.gastos.totals}</Alert> : null}
          {stale ? (
            <Alert tone="danger">
              <span className="text-label">{copy.gastos.stale}</span>
              <Button type="button" variant="primary" size="sm" className="mt-3" onClick={onReload}>
                {copy.gastos.reload}
              </Button>
            </Alert>
          ) : null}
          <div role="tablist" aria-label={copy.gastos.data} className="scrollbar-none -mx-4 flex gap-1 overflow-x-auto border-b border-border-subtle px-4">
            {(['datos', 'documento'] as const).map((item) => (
              <button
                key={item}
                type="button"
                role="tab"
                aria-selected={tab === item}
                className={cn(
                  'h-8 shrink-0 border-b-2 px-2 text-label max-sm:h-11 max-sm:min-w-11 max-sm:px-3',
                  tab === item ? 'border-ink-900 font-medium text-ink-900' : 'border-transparent text-text-tertiary',
                )}
                onClick={() => setTab(item)}
              >
                {item === 'datos' ? copy.gastos.data : copy.gastos.document}
              </button>
            ))}
          </div>
          <ExpensePayments me={me} expense={expense} onChanged={onReload} />
          <div className="grid items-start gap-6 lg:grid-cols-2">
            {showDocument ? (
              <div className={showForm && desktop ? undefined : 'lg:col-span-2'}>
                <DocumentView attachmentId={expense.attachment_id} />
              </div>
            ) : null}
            {showForm ? (
              <ExpenseForm
                expense={expense}
                draft={draft}
                suppliers={options}
                errors={errors}
                disabled={!editable}
                onChange={setDraft}
                onCreateSupplier={() => {
                  if (!canCreateSupplier) {
                    toast(copy.gastos.failed)
                    return
                  }
                  setSupplierName(draft.supplier_name)
                  setSupplierTax(draft.supplier_tax_id)
                  setSupplierOpen(true)
                }}
              />
            ) : null}
          </div>
        </div>
      </div>

      <ConfirmDialog
        open={deleteOpen}
        title={copy.gastos.deleteDraftTitle}
        body={copy.gastos.deleteDraftBody}
        confirmLabel={copy.gastos.deleteDraft}
        danger
        busy={acting === 'delete'}
        onClose={() => { if (acting !== 'delete') setDeleteOpen(false) }}
        onConfirm={() => {
          setActing('delete')
          void deleteExpenseDraft(expense.id)
            .then(() => {
              toast(copy.gastos.deleted)
              setDeleteOpen(false)
              navigate('/gastos')
            })
            .catch((error: unknown) => {
              toast(error instanceof ApiError ? error.message : copy.api.generic)
            })
            .finally(() => setActing(null))
        }}
      />
      <Dialog open={approveOpen} onClose={() => { if (acting !== 'approve') setApproveOpen(false) }} labelledBy="aprobar-gasto" size="sm">
        <DialogHeader titleId="aprobar-gasto" title={copy.gastos.approveTitle} onClose={() => setApproveOpen(false)} />
        <DialogBody>
          <div data-screen="aprobar-gasto" className="grid gap-3 pb-2">
            <p className="text-label text-text-secondary">{copy.gastos.approveBody}</p>
            {approveError ? <Alert tone="danger">{approveError}</Alert> : null}
            {dirty ? <Alert tone="warning">{copy.gastos.approveSavesChanges}</Alert> : null}
            {offerMarkPaid ? (
              <Checkbox checked={markPaid} onChange={setMarkPaid} label={copy.gastos.approveAndPay} />
            ) : null}
            {offerMarkPaid && markPaid ? (
              <div className="grid gap-3 sm:grid-cols-2">
                <Field id="aprobar-pago-fecha" label={copy.gastos.payDate}>
                  <DatePicker
                    value={paidDate}
                    onChange={setPaidDate}
                    size="md"
                    className="w-full"
                    locale="es"
                    timeZone="Europe/Madrid"
                    labels={{ clear: copy.cobros.clearDate, today: copy.cobros.today }}
                  />
                </Field>
                <Field id="aprobar-pago-forma" label={copy.gastos.payMethod}>
                  <Select
                    id="aprobar-pago-forma"
                    className="w-full"
                    value={paidMethod}
                    onChange={(event) => setPaidMethod(event.target.value as PaymentMethod)}
                  >
                    {(['transfer', 'direct_debit', 'card', 'cash', 'other'] as PaymentMethod[]).map((item) => (
                      <option key={item} value={item}>
                        {(copy.gastos.payments as Record<string, string>)[item] ?? item}
                      </option>
                    ))}
                  </Select>
                </Field>
              </div>
            ) : null}
          </div>
        </DialogBody>
        <DialogFooter>
          <Button type="button" variant="ghost" size="sm" onClick={() => setApproveOpen(false)} disabled={acting === 'approve'}>
            {copy.gastos.cancel}
          </Button>
          <Button
            type="button"
            variant="primary"
            size="sm"
            loading={acting === 'approve'}
            disabled={markPaid && (!paidDate || paidDate > todayMadrid())}
            onClick={() => void approve()}
          >
            {markPaid ? copy.gastos.approveAndPayConfirm : copy.gastos.approve}
          </Button>
        </DialogFooter>
      </Dialog>

      <Dialog open={rejectOpen} onClose={() => setRejectOpen(false)} labelledBy="rechazar-gasto" size="sm">
        <DialogHeader titleId="rechazar-gasto" title={copy.gastos.rejectTitle} onClose={() => setRejectOpen(false)} />
        <DialogBody>
          <Field id="motivo-rechazo" label={copy.gastos.rejectReason} error={errors.reason}>
            <Textarea
              id="motivo-rechazo"
              value={reason}
              onChange={(event) => setReason(event.target.value)}
              rows={3}
            />
          </Field>
        </DialogBody>
        <DialogFooter>
          <Button type="button" variant="ghost" size="sm" onClick={() => setRejectOpen(false)}>
            {copy.gastos.cancel}
          </Button>
          <Button type="button" variant="danger" size="sm" loading={acting === 'reject'} onClick={() => void reject()}>
            {copy.gastos.rejectConfirm}
          </Button>
        </DialogFooter>
      </Dialog>

      <Dialog open={supplierOpen} onClose={() => setSupplierOpen(false)} labelledBy="alta-proveedor" size="sm">
        <DialogHeader titleId="alta-proveedor" title={copy.gastos.createSupplier} onClose={() => setSupplierOpen(false)} />
        <DialogBody>
          <div className="grid gap-3">
            <Field id="alta-nombre" label={copy.gastos.supplier}>
              <Input id="alta-nombre" value={supplierName} onChange={(event) => setSupplierName(event.target.value)} />
            </Field>
            <Field id="alta-nif" label={copy.gastos.taxId}>
              <Input id="alta-nif" value={supplierTax} className="font-mono" onChange={(event) => setSupplierTax(event.target.value)} />
            </Field>
          </div>
        </DialogBody>
        <DialogFooter>
          <Button type="button" variant="ghost" size="sm" onClick={() => setSupplierOpen(false)}>
            {copy.gastos.cancel}
          </Button>
          <Button type="button" variant="primary" size="sm" loading={creating} onClick={() => void createSupplier()}>
            {copy.gastos.create}
          </Button>
        </DialogFooter>
      </Dialog>
    </div>
  )
}
