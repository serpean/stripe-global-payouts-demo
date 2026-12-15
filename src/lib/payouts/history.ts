import type { OutboundPayment, PayoutIntent, Status } from './types'

export const feeOf = (intent: PayoutIntent) =>
  intent.estimated_fees.reduce((sum, fee) => sum + fee.amount.value, 0)

export function paymentTotals(intents: PayoutIntent[]) {
  const totals = { processing: 0, posted: 0, paid: 0, fees: 0 }
  for (const p of intents) {
    if (p.status === 'processing') totals.processing++
    if (p.status !== 'posted') continue
    const fee = feeOf(p)
    totals.posted++
    totals.paid += p.from.debited.value - fee
    totals.fees += fee
  }
  return totals
}

export function timeline(p: OutboundPayment) {
  // OutboundPayments enter processing at creation.
  const steps: { status: 'created' | Status; at: string }[] = [
    { status: 'created', at: p.created },
    { status: 'processing', at: p.created },
  ]
  for (const status of ['posted', 'returned', 'failed', 'canceled'] as const) {
    const at = p.status_transitions[`${status}_at`]
    if (at) steps.push({ status, at })
  }
  return steps
}
