export type CountPostingInput = {
  status: string
  approval_request_id: string | null
  approval_status?: string | null
}

export type CountPostingState = {
  /** Hay una solicitud abierta y el stock aún no cambia. */
  pending: boolean
  /** La aprobación está firmada y el aforo sigue sin contabilizar. */
  readyToPost: boolean
  /** El plan ya se envió a aprobación: las líneas no se tocan. */
  locked: boolean
}

export function countPostingState(count: CountPostingInput): CountPostingState {
  const closed = count.status === 'posted' || count.status === 'cancelled'
  const linked = Boolean(count.approval_request_id)
  const approval = count.approval_status ?? null
  const pending = !closed && (approval === 'pending' || (approval === null && linked && count.status !== 'approved'))
  const readyToPost = !closed && approval === 'approved' && (count.status === 'review' || count.status === 'approved')
  const locked = linked && !closed
  return { pending, readyToPost, locked }
}

export function countStatusText(
  count: CountPostingInput,
  labels: { pending: string; ready: string; rejected: string; status: string },
): string {
  const state = countPostingState(count)
  if (state.readyToPost) return labels.ready
  if (count.approval_status === 'rejected' && count.status !== 'posted' && count.status !== 'cancelled') return labels.rejected
  if (state.pending) return labels.pending
  return labels.status
}
