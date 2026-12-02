import { describe, expect, it } from 'bun:test'
import { countPostingState, countStatusText } from './count-posting'

const labels = {
  pending: 'Pendiente de aprobación',
  ready: 'Aprobado',
  rejected: 'Rechazado',
  status: 'En revisión',
}

describe('contabilizar un aforo', () => {
  it('muestra Contabilizar solo cuando la aprobación está firmada y el aforo sigue en revisión', () => {
    expect(countPostingState({ status: 'review', approval_request_id: 'sol', approval_status: 'pending' })).toEqual({
      pending: true,
      readyToPost: false,
      locked: true,
    })
    expect(countPostingState({ status: 'review', approval_request_id: 'sol', approval_status: 'approved' })).toEqual({
      pending: false,
      readyToPost: true,
      locked: true,
    })
    expect(countPostingState({ status: 'posted', approval_request_id: 'sol', approval_status: 'consumed' })).toEqual({
      pending: false,
      readyToPost: false,
      locked: false,
    })
    expect(countPostingState({ status: 'review', approval_request_id: null, approval_status: null }).readyToPost).toBe(false)
    expect(countPostingState({ status: 'counting', approval_request_id: null, approval_status: null }).readyToPost).toBe(false)
    expect(countPostingState({ status: 'review', approval_request_id: 'sol', approval_status: 'rejected' }).readyToPost).toBe(false)
  })

  it('no llama pendiente a un aforo ya aprobado', () => {
    const approved = { status: 'review', approval_request_id: 'sol', approval_status: 'approved' }
    expect(countStatusText(approved, labels)).toBe('Aprobado')
    expect(countStatusText({ status: 'review', approval_request_id: 'sol', approval_status: 'pending' }, labels)).toBe('Pendiente de aprobación')
    expect(countStatusText({ status: 'review', approval_request_id: 'sol', approval_status: 'rejected' }, labels)).toBe('Rechazado')
    expect(countStatusText({ status: 'posted', approval_request_id: 'sol', approval_status: 'consumed' }, { ...labels, status: 'Contabilizado' })).toBe('Contabilizado')
  })
})
