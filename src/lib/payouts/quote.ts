import type {
  FinancialAccount,
  Recipient,
  PayoutMethod,
  OutboundPaymentQuote,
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
export function createQuote({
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
}): OutboundPaymentQuote {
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
    id: `obpq_test_${recipient.id.slice(10)}_${now}_${amount}_${amountSide}`,
    object: 'v2.money_management.outbound_payment_quote',
    amount: money(amount, send ? 'USD' : c),
    from: {
      financial_account: financialAccount.id,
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
      lock_duration: 'five_minutes',
      lock_expires_at: iso(now + 300000),
    },
    delivery_options: { bank_account: rail === 'SWIFT' ? 'wire' : 'local' },
  }
}
