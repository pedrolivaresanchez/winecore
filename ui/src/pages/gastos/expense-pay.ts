import { centsOf } from '@/pages/cobros/money'
import type { Expense } from '@/pages/gastos/types'

/** Céntimos que quedan por pagar al proveedor. */
export function expenseOutstandingCents(expense: Pick<Expense, 'total' | 'amount_paid'>): number {
  return centsOf(expense.total) - centsOf(expense.amount_paid ?? '0')
}

/**
 * Un gasto aprobado con importe positivo puede recibir pagos. Un abono recibido (total negativo)
 * o una factura a 0 € no se pagan desde aquí.
 */
export function canPayExpense(expense: Pick<Expense, 'status' | 'supplier_id' | 'total' | 'amount_paid'>): boolean {
  return expense.status === 'approved' && centsOf(expense.total) > 0 && expenseOutstandingCents(expense) > 0
}

export type PayState = 'pending' | 'partial' | 'paid'

export function expensePayState(expense: Pick<Expense, 'total' | 'amount_paid'>): PayState {
  const paid = centsOf(expense.amount_paid ?? '0')
  const outstanding = expenseOutstandingCents(expense)
  if (outstanding <= 0) return 'paid'
  if (paid > 0) return 'partial'
  return 'pending'
}
