import { describe, expect, it } from 'bun:test'
import { canPayExpense, expenseOutstandingCents, expensePayState } from '@/pages/gastos/expense-pay'

describe('pago de un gasto', () => {
  it('solo ofrece pagar gastos aprobados con importe positivo pendiente', () => {
    expect(canPayExpense({ status: 'approved', supplier_id: 's', total: '121.00', amount_paid: '0.00' })).toBe(true)
    expect(canPayExpense({ status: 'approved', supplier_id: 's', total: '121.00', amount_paid: '21.00' })).toBe(true)
    expect(canPayExpense({ status: 'approved', supplier_id: 's', total: '121.00', amount_paid: '121.00' })).toBe(false)
    expect(canPayExpense({ status: 'captured', supplier_id: 's', total: '121.00', amount_paid: '0.00' })).toBe(false)
    expect(canPayExpense({ status: 'approved', supplier_id: 's', total: '-931.17', amount_paid: '0.00' })).toBe(false)
    expect(canPayExpense({ status: 'approved', supplier_id: 's', total: '0.00', amount_paid: '0.00' })).toBe(false)
  })

  it('distingue pendiente, pago parcial y pagada', () => {
    expect(expensePayState({ total: '121.00', amount_paid: '0.00' })).toBe('pending')
    expect(expensePayState({ total: '121.00', amount_paid: null })).toBe('pending')
    expect(expensePayState({ total: '121.00', amount_paid: '21.00' })).toBe('partial')
    expect(expensePayState({ total: '121.00', amount_paid: '121.00' })).toBe('paid')
    expect(expenseOutstandingCents({ total: '121.00', amount_paid: '21.00' })).toBe(10000)
  })
})
