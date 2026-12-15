import { useEffect, useState } from 'react'
import { Field } from '@/components/Field'
import { useApi } from '@/hooks/use-api'
import { copy, fill } from '@/i18n'
import { ApiError } from '@/lib/api'
import { createPayment, paymentsPath, reversePayment, type Payment, type PaymentMethod, type PaymentPage } from '@/lib/finance'
import { formatDate } from '@/lib/format'
import { allows } from '@/lib/permissions'
import type { Me } from '@/lib/types'
import { centsOf, textFromCents, todayMadrid } from '@/pages/cobros/money'
import { cobroAmountText, parseCobroCents } from '@/pages/facturas/cobro'
import {
  Alert,
  Button,
  ConfirmDialog,
  DatePicker,
  Dialog,
  DialogBody,
  DialogFooter,
  DialogHeader,
  Input,
  Select,
  StatusPill,
  Textarea,
  useToast,
} from '@/ui'
import { canPayExpense, expenseOutstandingCents, expensePayState } from '@/pages/gastos/expense-pay'
import type { Expense } from '@/pages/gastos/types'

const PAY_METHODS: PaymentMethod[] = ['transfer', 'direct_debit', 'card', 'cash', 'other']

function methodLabel(method: string): string {
  const gastos = copy.gastos.payments as Record<string, string>
  if (method in gastos) return gastos[method]
  const cobros = copy.cobros.methods as Record<string, string>
  return cobros[method] ?? method
}

function euro(cents: number): string {
  return `${cobroAmountText(cents)} €`
}

/** Etiqueta de pago junto al estado del gasto: Pendiente de pago, Pago parcial o Pagada. */
export function ExpensePayChip({ expense }: { expense: Expense }) {
  if (expense.status !== 'approved' || centsOf(expense.total) <= 0) return null
  const state = expensePayState(expense)
  if (state === 'paid') return <StatusPill tone="success">{copy.gastos.payPaid}</StatusPill>
  if (state === 'partial') {
    return (
      <StatusPill tone="warning">{`${copy.gastos.payPartial} · ${euro(expenseOutstandingCents(expense))}`}</StatusPill>
    )
  }
  return <StatusPill tone="warning">{copy.gastos.payPending}</StatusPill>
}

/** Botón «Registrar pago» de la cabecera del gasto. */
export function ExpensePayButton({ me, expense, onChanged }: { me: Me; expense: Expense; onChanged: () => void }) {
  const toast = useToast()
  const [open, setOpen] = useState(false)
  if (!allows(me, 'finance.write') || !canPayExpense(expense)) return null
  return (
    <>
      <Button type="button" variant="primary" size="sm" onClick={() => setOpen(true)}>
        {copy.gastos.payRegister}
      </Button>
      <PayDialog
        expense={expense}
        open={open}
        onClose={() => setOpen(false)}
        onSaved={(outstanding) => {
          setOpen(false)
          if (outstanding > 0) toast(fill(copy.gastos.payPartialLeft, { amount: euro(outstanding) }), { tone: 'success' })
          else toast(copy.gastos.paySaved, { tone: 'success' })
          onChanged()
        }}
      />
    </>
  )
}

function PayDialog({
  expense,
  open,
  onClose,
  onSaved,
}: {
  expense: Expense
  open: boolean
  onClose: () => void
  onSaved: (outstandingCents: number) => void
}) {
  const pending = Math.max(0, expenseOutstandingCents(expense))
  const preferredMethod: PaymentMethod =
    expense.payment_method && PAY_METHODS.includes(expense.payment_method as PaymentMethod) ? (expense.payment_method as PaymentMethod) : 'transfer'
  const [date, setDate] = useState<string | null>(todayMadrid())
  const [amount, setAmount] = useState(cobroAmountText(pending))
  const [method, setMethod] = useState<PaymentMethod>('transfer')
  const [note, setNote] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    if (!open) return
    setDate(todayMadrid())
    setAmount(cobroAmountText(Math.max(0, expenseOutstandingCents(expense))))
    setMethod(preferredMethod)
    setNote('')
    setError(null)
  }, [open, expense, pending, preferredMethod])

  async function save() {
    setError(null)
    if (!expense.supplier_id) {
      setError(copy.gastos.payNoSupplier)
      return
    }
    if (!date) {
      setError(copy.gastos.payNeedDate)
      return
    }
    if (date > todayMadrid()) {
      setError(copy.gastos.payFuture)
      return
    }
    const parsed = parseCobroCents(amount)
    if (parsed == null || parsed <= 0) {
      setError(copy.gastos.payNeedAmount)
      return
    }
    if (parsed > pending) {
      setError(copy.gastos.payOver)
      return
    }
    setSaving(true)
    try {
      await createPayment({
        direction: 'out',
        method,
        amount: textFromCents(parsed),
        value_date: date,
        counterparty_id: expense.supplier_id,
        legal_entity_id: expense.legal_entity_id,
        notes: note.trim() || null,
        allocations: [{ target_table: 'purchasing.supplier_invoice', target_id: expense.id, amount: textFromCents(parsed) }],
      })
      onSaved(pending - parsed)
    } catch (err: unknown) {
      setError(err instanceof ApiError ? err.message : copy.api.generic)
    } finally {
      setSaving(false)
    }
  }

  return (
    <Dialog open={open} onClose={onClose} labelledBy="pago-gasto-title" size="sm">
      <DialogHeader titleId="pago-gasto-title" title={copy.gastos.payDialogTitle} onClose={onClose} />
      <DialogBody>
        <div data-screen="pago-gasto" className="grid gap-3 pb-2">
          <p className="text-label text-text-secondary">
            {[expense.supplier_name, expense.supplier_invoice_number].filter(Boolean).join(' · ')}
            {' · '}
            {copy.gastos.payPendingAmount}: <span className="font-medium tabular-nums text-ink-900">{euro(pending)}</span>
          </p>
          <p className="text-caption text-text-tertiary">{copy.gastos.payDialogHint}</p>
          {error ? <Alert tone="danger">{error}</Alert> : null}
          <Field id="gasto-pago-fecha" label={copy.gastos.payDate}>
            <DatePicker
              value={date}
              onChange={setDate}
              size="md"
              className="w-full"
              locale="es"
              timeZone="Europe/Madrid"
              labels={{ clear: copy.cobros.clearDate, today: copy.cobros.today }}
            />
          </Field>
          <Field id="gasto-pago-importe" label={copy.gastos.payAmount}>
            <Input
              id="gasto-pago-importe"
              inputMode="decimal"
              value={amount}
              onChange={(event) => setAmount(event.target.value)}
              onBlur={() => {
                const parsed = parseCobroCents(amount)
                if (parsed != null) setAmount(cobroAmountText(parsed))
              }}
            />
          </Field>
          <Field id="gasto-pago-forma" label={copy.gastos.payMethod}>
            <Select id="gasto-pago-forma" className="w-full" value={method} onChange={(event) => setMethod(event.target.value as PaymentMethod)}>
              {PAY_METHODS.map((item) => (
                <option key={item} value={item}>
                  {methodLabel(item)}
                </option>
              ))}
            </Select>
          </Field>
          <Field id="gasto-pago-nota" label={copy.gastos.payNote}>
            <Textarea id="gasto-pago-nota" rows={2} maxLength={500} value={note} onChange={(event) => setNote(event.target.value)} />
          </Field>
        </div>
      </DialogBody>
      <DialogFooter>
        <Button type="button" variant="ghost" size="sm" onClick={onClose} disabled={saving}>
          {copy.gastos.cancel}
        </Button>
        <Button type="button" variant="primary" size="sm" loading={saving} onClick={() => void save()}>
          {parseCobroCents(amount) != null && (parseCobroCents(amount) ?? 0) < pending ? copy.gastos.payRegister : copy.gastos.payMarkPaid}
        </Button>
      </DialogFooter>
    </Dialog>
  )
}

/** Pagos registrados de este gasto, con la opción de anularlos (el gasto vuelve a pendiente). */
export function ExpensePayments({ me, expense, onChanged }: { me: Me; expense: Expense; onChanged: () => void }) {
  const toast = useToast()
  const canRead = allows(me, 'finance.read')
  const canReverse = allows(me, 'finance.manage')
  const payments = useApi<PaymentPage>(
    canRead && expense.status === 'approved' ? `${paymentsPath({ direction: 'out' }, null, 100)}&supplier_invoice_id=${encodeURIComponent(expense.id)}` : null,
  )
  const [undo, setUndo] = useState<Payment | null>(null)
  const [reason, setReason] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const reloadPayments = payments.reload
  const expenseVersion = `${expense.updated_at}:${expense.amount_paid ?? ''}`
  useEffect(() => {
    reloadPayments()
  }, [expenseVersion, reloadPayments])
  const items = (payments.data?.items ?? []).filter((payment) =>
    payment.allocations.some((line) => line.target_table === 'purchasing.supplier_invoice' && line.target_id === expense.id),
  )
  if (!canRead || expense.status !== 'approved' || (items.length === 0 && !payments.error)) return null

  function allocatedToExpense(payment: Payment): string {
    const line = payment.allocations.find((item) => item.target_table === 'purchasing.supplier_invoice' && item.target_id === expense.id)
    return line?.amount ?? payment.amount
  }

  async function reverse() {
    if (!undo || reason.trim().length < 3) {
      setError(copy.cobros.reasonHint)
      return
    }
    setSaving(true)
    setError(null)
    try {
      await reversePayment(undo.id, reason.trim())
      setUndo(null)
      toast(copy.gastos.payReversed, { tone: 'success' })
      payments.reload()
      onChanged()
    } catch (err: unknown) {
      setError(err instanceof ApiError ? err.message : copy.api.generic)
    } finally {
      setSaving(false)
    }
  }

  return (
    <section className="grid gap-2" data-section="pagos-gasto">
      <h3 className="text-label font-medium text-ink-900">{copy.gastos.paymentsTitle}</h3>
      {payments.error ? (
        <p className="text-label text-text-secondary">
          {payments.error.message}{' '}
          <button type="button" className="underline underline-offset-2" onClick={payments.reload}>
            {copy.gastos.reload}
          </button>
        </p>
      ) : (
        <ul className="overflow-hidden rounded-xl border border-border-subtle">
          {items.map((payment) => (
            <li key={payment.id} className="flex items-center gap-2 border-b border-border-subtle px-3 py-2 last:border-b-0">
              <div className="min-w-0 flex-1">
                <p className="text-label text-ink-900">
                  <span className="tabular-nums">{payment.value_date ? formatDate(payment.value_date) : '—'}</span>
                  {' · '}
                  {methodLabel(payment.method)}
                  {' · '}
                  <span className="tabular-nums">{euro(centsOf(allocatedToExpense(payment)))}</span>
                </p>
                {payment.notes ? <p className="truncate text-caption text-text-tertiary">{payment.notes}</p> : null}
                {payment.status === 'reversed' ? <p className="text-caption text-text-tertiary">{copy.gastos.payReversedTag}</p> : null}
              </div>
              {canReverse && payment.status === 'registered' ? (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={() => {
                    setUndo(payment)
                    setReason('')
                    setError(null)
                  }}
                >
                  {copy.gastos.payReverse}
                </Button>
              ) : null}
            </li>
          ))}
        </ul>
      )}
      <ConfirmDialog
        open={undo != null}
        title={copy.gastos.payReverseTitle}
        body={
          <div className="grid gap-3">
            <p>{copy.gastos.payReverseBody}</p>
            <Textarea aria-label={copy.cobros.reason} value={reason} rows={3} maxLength={500} onChange={(event) => setReason(event.target.value)} />
            <p className="text-caption text-text-tertiary">{copy.cobros.reasonHint}</p>
            {error ? <p className="text-caption text-danger-600">{error}</p> : null}
          </div>
        }
        confirmLabel={copy.gastos.payReverse}
        danger
        busy={saving}
        onClose={() => {
          if (!saving) setUndo(null)
        }}
        onConfirm={() => void reverse()}
      />
    </section>
  )
}
