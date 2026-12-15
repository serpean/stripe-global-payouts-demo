import { paymentTotals, timeline } from './history'
import { describe, it, expect } from 'vitest'
import { Engine } from './engine'
import { convert, fxBps } from './fx'
import { payoutFee } from './fees'
import { arrival, createQuote, type Side } from './quote'
import { dictionaries } from './i18n'

function quote(e: Engine, i = 0, amount = 10000, amountSide: Side = 'debited') {
  const recipient = e.recipients[i]
  return createQuote({
    recipient,
    payoutMethod: e.method(recipient)!,
    financialAccount: e.financialAccount,
    amount,
    amountSide,
    now: e.now,
  })
}
describe('pricing in minor units', () => {
  it.each([
    ['USD', 101],
    ['GBP', 80],
    ['EUR', 93],
    ['MXN', 1727],
    ['INR', 8504],
  ] as const)('%s conversion', (currency, expected) => {
    expect(convert(101, 'USD', currency)).toBe(expected)
    expect(convert(expected, currency, 'USD')).toBe(101)
  })
  it.each([
    ['SEPA', 54],
    ['FPS', 63],
    ['ACH', 0],
    ['SPEI', 250],
    ['IMPS', 250],
    ['SWIFT', 2500],
  ] as const)('%s fee in USD', (rail, cents) =>
    expect(payoutFee(rail)).toBe(cents),
  )
  it('uses the higher tier except for same currency', () => {
    expect(fxBps('INR', 'GBP')).toBe(100)
    expect(fxBps('USD', 'INR')).toBe(100)
    expect(fxBps('INR', 'INR')).toBe(0)
    expect(fxBps('EUR', 'MXN')).toBe(50)
  })
  it('quotes either side and rounds half a cent up', () => {
    const e = new Engine(0)
    const q = quote(e, 1, 10100)
    expect(q.to.credited).toEqual({ value: 7979, currency: 'gbp' })
    expect(q.estimated_fees.map((f) => f.amount.value)).toEqual([51, 63])
    expect(q.from.debited.value).toBe(10214)
    expect(quote(e, 1, 7979, 'credited').from).toEqual(q.from)
    expect(quote(e, 2).from.debited.value).toBe(10350)
    expect(quote(e, 3).from.debited.value).toBe(10000)
    expect(quote(e, 0, 1).to.credited.value).toBe(17)
    for (const n of [0, -1, 0.2, NaN, Infinity, 1])
      expect(() => quote(e, 2, n, 'credited')).toThrow('invalid')
    expect(arrival(Date.UTC(2026, 11, 18))).toBe('2026-12-21')
  })
})
describe('money movement', () => {
  it('holds, cancels once, and rejects expired quotes', () => {
    const e = new Engine(0),
      q = quote(e),
      p = e.createOutboundPayment(q),
      b = e.financialAccount.balance
    expect(p.status).toBe('processing')
    expect(b.outbound_pending.usd.value).toBe(10300)
    expect(b.available.usd.value + b.outbound_pending.usd.value).toBe(25000000)
    e.cancel(p.id)
    expect(() => e.cancel(p.id)).toThrow()
    e.tick(300000)
    expect(p.status).toBe('canceled')
    expect(p.status_transitions.canceled_at).toBeTruthy()
    expect(timeline(p).map((step) => step.status)).toEqual([
      'created',
      'processing',
      'canceled',
    ])
    expect(b.available.usd.value).toBe(25000000)
    expect(() => e.createOutboundPayment(q)).toThrow('invalid')
  })
  it('reviews before posting and disallows cancellation after posting', () => {
    const e = new Engine(0),
      p = e.createOutboundPayment(quote(e, 2))
    e.tick(2500)
    expect(p.status_details.processing?.reason).toBe('under_review')
    e.tick(5000)
    expect(p.status).toBe('processing')
    e.tick(10000)
    expect(p.status).toBe('posted')
    expect(p.cancelable).toBe(false)
    expect(p.trace_id.status).toBe('supported')
    expect(e.financialAccount.balance.outbound_pending.usd.value).toBe(0)
    expect(e.financialAccount.balance.available.usd.value).toBe(
      25000000 - 10350,
    )
    expect(() => e.cancel(p.id)).toThrow()
    expect(e.events[0].type).toBe('v2.money_management.outbound_payment.posted')
  })
  it.each([
    ['0001', 'failed', 'no_account'],
    ['0002', 'returned', 'account_closed'],
  ] as const)('onboards test account ending %s', (digits, status, reason) => {
    const e = new Engine(0),
      r = e.createRecipient('Test', 'test@example.com', 'DE')
    expect(r.requirements.status).toBe('currently_due')
    const link = e.createAccountLink(r)
    expect(Date.parse(link.expires_at)).toBe(259200000)
    expect(link.use_case.account_onboarding.configurations).toEqual([
      'recipient',
    ])
    e.completeHostedOnboarding(r, 'DE0000000000000000' + digits)
    expect(e.events[0].type).toBe('v2.core.account[requirements].updated')
    expect(
      r.configuration.recipient.capabilities.bank_accounts.local.status,
    ).toBe('active')
    const p = e.createOutboundPayment(quote(e, 5)),
      b = e.financialAccount.balance
    e.tick(5000)
    expect(p.status).toBe(status === 'failed' ? 'failed' : 'posted')
    expect(b.outbound_pending.usd.value).toBe(0)
    if (status === 'returned')
      expect(b.available.usd.value).toBeLessThan(25000000)
    e.tick(10000)
    e.tick(20000)
    expect(p.status).toBe(status)
    expect(p.status_details[status]?.reason).toBe(reason)
    if (status === 'failed')
      expect(timeline(p).map((step) => step.status)).toEqual([
        'created',
        'processing',
        'failed',
      ])
    expect(
      p.status_transitions[(status + '_at') as 'failed_at' | 'returned_at'],
    ).toBeTruthy()
    expect(b.available.usd.value).toBe(25000000)
    expect(() => e.cancel(p.id)).toThrow()
  })
  it('isolates rejected items and shares batch metadata across successes', () => {
    const e = new Engine(0),
      q = quote(e, 1)
    e.recipients[1].configuration.recipient.capabilities.bank_accounts.local.status =
      'restricted'
    const results = e.createBatch([
      quote(e),
      q,
      quote(e, 3, 25000000),
      quote(e, 3),
    ])
    expect(results[1].error).toBe('inactive')
    expect(results[2].error).toBe('insufficient')
    expect(results[0].payment?.metadata.batch_id).toBeTruthy()
    expect(results[0].payment?.metadata.batch_id).toBe(
      results[3].payment?.metadata.batch_id,
    )
    expect(e.payments).toHaveLength(2)
    const b = e.financialAccount.balance
    expect(b.available.usd.value + b.outbound_pending.usd.value).toBe(25000000)
    expect(b.outbound_pending.usd.value).toBe(20300)
  })
})
it('translates every key', () =>
  expect(Object.keys(dictionaries.es).sort()).toEqual(
    Object.keys(dictionaries.en).sort(),
  ))

it('conserves available, held and posted debits throughout a mixed batch', () => {
  const e = new Engine(0)
  e.completeHostedOnboarding(e.recipients[4], 'DE00000002')
  const batch = e.createBatch([0, 1, 2, 3, 4].map((i) => quote(e, i)))
  e.cancel(batch[1].payment!.id)
  const b = e.financialAccount.balance
  for (const time of [0, 2500, 5000, 10000, 20000]) {
    e.tick(time)
    const total = (status: 'processing' | 'posted') =>
      e.payments
        .filter((p) => p.status === status)
        .reduce((sum, p) => sum + p.from.debited.value, 0)
    expect(b.outbound_pending.usd.value).toBe(total('processing'))
    expect(b.available.usd.value + total('processing') + total('posted')).toBe(
      25000000,
    )
  }
  expect(batch[4].payment?.status).toBe('returned')
  expect(() => e.tick(0)).toThrow('invalid')
})

it('stages demo rails and refunds only the closed account after six seconds', () => {
  const e = new Engine(0)
  const quotes = e.prepareDemoBatch(true).map((_, i) => quote(e, i))
  const batch = e.createBatch(quotes).map((r) => r.payment!)
  const india = batch[2]
  expect(india.description).toBe('Nilora Looms')
  expect(e.method(e.recipients[2])?.last4).toBe('0002')
  const fees = new Map(
    batch.map((p, i) => [p.id, quotes[i].from.debited.value - 10000]),
  )
  e.prepareDemoBatch(false)
  const normal = e.createOutboundPayment(quote(e, 2))
  expect(normal.to.payout_method).not.toBe(india.to.payout_method)
  e.tick(3999)
  expect(paymentTotals(batch, fees).processing).toBe(5)
  e.tick(4000)
  expect(batch.map((p) => p.status)).toEqual([
    'processing',
    'posted',
    'processing',
    'processing',
    'posted',
  ])
  e.tick(5000)
  expect(batch[0].status).toBe('posted')
  expect(india.status).toBe('processing')
  e.tick(5500)
  expect(paymentTotals(batch, fees)).toMatchObject({
    processing: 0,
    posted: 5,
    paid: 50000,
  })
  const b = e.financialAccount.balance
  const before = b.available.usd.value
  e.tick(11499)
  expect(india.status).toBe('posted')
  e.tick(11500)
  expect(normal.status).toBe('posted')
  expect(india.status_details.returned?.reason).toBe('account_closed')
  expect(e.events[0]).toMatchObject({
    type: 'v2.money_management.outbound_payment.returned',
    id: india.id,
  })
  expect(b.available.usd.value).toBe(before + india.from.debited.value)
  expect(b.outbound_pending.usd.value).toBe(0)
  expect(paymentTotals(batch, fees)).toMatchObject({
    processing: 0,
    posted: 4,
    paid: 40000,
  })
  expect(timeline(india)).toEqual([
    { status: 'created', at: india.created },
    { status: 'processing', at: india.created },
    { status: 'posted', at: new Date(5500).toISOString() },
    { status: 'returned', at: new Date(11500).toISOString() },
  ])
})
