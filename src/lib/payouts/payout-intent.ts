import type {
  FinancialAccount,
  Recipient,
  PayoutMethod,
  PayoutPreview,
} from './types'
import { convert, money, fxBps, rate } from './fx'
import { payoutFee } from './fees'
export type Side = 'debited' | 'credited'
export const iso = (ms: number) => new Date(ms).toISOString()
export const arrival = (ms: number) => {
  const date = new Date(ms)
  do {
    date.setUTCDate(date.getUTCDate() + 1)
  } while ([0, 6].includes(date.getUTCDay()))
  return date.toISOString().slice(0, 10)
}
// Stripe previews via POST /v2/money_management/payout_intents with
// confirmation_method 'manual'. Compute locally to avoid creating objects on every keystroke.
export function previewPayoutIntent({
  financialAccount,
  recipient,
  payoutMethod,
  amount,
  amountSide,
  now = 0,
}: {
  financialAccount: FinancialAccount
  recipient: Recipient
  payoutMethod: PayoutMethod
  amount: number
  amountSide: Side
  now?: number
}): PayoutPreview {
  const { currency: c, rail } = payoutMethod
  const send = amountSide === 'debited'
  const usd = send ? amount : convert(amount, c, 'USD')
  const local = send ? convert(amount, 'USD', c) : amount
  if (
    !Number.isSafeInteger(amount) ||
    amount < 1 ||
    amount > 1e11 ||
    !usd ||
    !local
  )
    throw Error('invalid')
  const fx = Math.round((usd * fxBps('USD', c)) / 10000),
    fee = payoutFee(rail)
  return {
    amount: money(amount, send ? 'USD' : c),
    from: {
      financial_account: financialAccount.id,
      currency: 'usd',
      debited: money(usd + fx + fee),
    },
    to: {
      recipient: recipient.id,
      payout_method: payoutMethod.id,
      credited: money(local, c),
    },
    estimated_fees: [
      { type: 'fx', amount: money(fx) },
      { type: 'payout', amount: money(fee) },
    ],
    fx_quote: {
      rates: { [c.toLowerCase()]: rate(c) },
      lock_status: 'active',
      lock_expires_at: iso(now + 300000),
    },
  }
}
