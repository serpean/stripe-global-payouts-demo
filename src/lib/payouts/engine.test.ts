import { paymentTotals, timeline } from './history'
import { describe, it, expect } from 'vitest'
import { Engine } from './engine'
import { convert, fxBps } from './fx'
import { payoutFee } from './fees'
import { arrival, previewPayoutIntent, type Side } from './payout-intent'
import { dictionaries } from './i18n'

function preview(
  e: Engine,
  i = 0,
  amount = 10000,
  amountSide: Side = 'debited',
) {
  const recipient = e.recipients[i]
  return previewPayoutIntent({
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
  it('previews either side and rounds half a cent up', () => {
    const e = new Engine(0)
    const q = preview(e, 1, 10100)
    expect(q.to.credited).toEqual({ value: 7979, currency: 'gbp' })
    expect(q.estimated_fees.map((f) => f.amount.value)).toEqual([51, 63])
    expect(q.from.debited.value).toBe(10214)
    expect(preview(e, 1, 7979, 'credited').from).toEqual(q.from)
    expect(preview(e, 2).from.debited.value).toBe(10350)
    expect(preview(e, 3).from.debited.value).toBe(10000)
    expect(preview(e, 0, 1).to.credited.value).toBe(17)
    for (const n of [0, -1, 0.2, NaN, Infinity, 1])
      expect(() => preview(e, 2, n, 'credited')).toThrow('invalid')
    expect(arrival(Date.UTC(2026, 11, 18))).toBe('2026-12-21')
  })
})
function attempt(e: Engine, q: ReturnType<typeof preview>) {
  const intent = e.createPayoutIntent(q)
  e.confirmPayoutIntent(intent.id)
  return e.latestPayment(intent)!
}
describe('money movement', () => {
  it('holds, cancels once, and rejects expired previews', () => {
    const e = new Engine(0),
      q = preview(e),
      p = attempt(e, q),
      b = e.financialAccount.balance
    expect(p.status).toBe('processing')
    expect(b.outbound_pending.usd.value).toBe(10300)
    expect(b.available.usd.value + b.outbound_pending.usd.value).toBe(25000000)
    e.cancelPayoutIntent(p.payout_intent)
    expect(() => e.cancelPayoutIntent(p.payout_intent)).toThrow()
    e.tick(300000)
    expect(p.status).toBe('canceled')
    expect(p.status_transitions.canceled_at).toBeTruthy()
    expect(timeline(p).map((step) => step.status)).toEqual([
      'created',
      'processing',
      'canceled',
    ])
    expect(b.available.usd.value).toBe(25000000)
    expect(() => attempt(e, q)).toThrow('payout_intent_fx_quote_expired')
  })
  it('reviews before posting and disallows cancellation after posting', () => {
    const e = new Engine(0),
      p = attempt(e, preview(e, 2))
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
    expect(() => e.cancelPayoutIntent(p.payout_intent)).toThrow()
    expect(e.events.slice(0, 4).map((event) => event.type)).toEqual([
      'v2.money_management.payout_intent.posted',
      'v2.money_management.outbound_payment.posted',
      'v2.money_management.outbound_payment.updated',
      'v2.money_management.outbound_payment.under_review',
    ])
  })
  it.each([
    ['0001', 'failed', 'no_account'],
    ['0002', 'returned', 'account_closed'],
  ] as const)('onboards test account ending %s', (digits, status, reason) => {
    const e = new Engine(0),
      r = e.createRecipient('Test', 'test@example.com', 'DE')
    expect(r.requirements.status).toBe('currently_due')
    const link = e.createAccountLink(r)
    expect(link.url).toBe(
      'https://example.invalid/simulated-onboarding/' + r.id + '/0',
    )
    expect(Date.parse(link.expires_at)).toBe(259200000)
    expect(link.use_case.account_onboarding.configurations).toEqual([
      'recipient',
    ])
    e.completeHostedOnboarding(r, 'DE0000000000000000' + digits)
    expect(e.events[0].type).toBe('v2.core.account[requirements].updated')
    expect(
      r.configuration.recipient.capabilities.bank_accounts.local.status,
    ).toBe('active')
    const p = attempt(e, preview(e, 5)),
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
    const intent = e.intents[0]
    expect(intent.status).toBe('requires_action')
    expect(intent.next_action).toEqual({
      type: 'handle_failure',
      handle_failure: { failure_reason: reason },
    })
    expect(e.events[0].type).toBe(
      'v2.money_management.payout_intent.requires_action',
    )
    e.tick(300000)
    expect(() => e.confirmPayoutIntent(intent.id)).toThrow(
      'payout_intent_fx_quote_expired',
    )
    e.refreshFxQuote(intent.id)
    e.confirmPayoutIntent(intent.id)
    expect(e.latestPayment(intent)?.id).not.toBe(p.id)
    expect(e.payments).toHaveLength(2)
    expect(p.status).toBe(status)
    expect(paymentTotals(e.intents)).toEqual({
      processing: 1,
      posted: 0,
      fees: 0,
      paid: 0,
    })
    e.cancelPayoutIntent(intent.id)
    expect(b.available.usd.value).toBe(25000000)
  })
  it('isolates rejected items and shares batch metadata across successes', () => {
    const e = new Engine(0),
      q = preview(e, 1)
    e.recipients[1].configuration.recipient.capabilities.bank_accounts.local.status =
      'restricted'
    const results = e.createBatch([
      preview(e),
      q,
      preview(e, 3, 25000000),
      preview(e, 3),
    ])
    expect(results[1].error).toBe('inactive')
    expect(results[2].error).toBe('insufficient')
    expect(results[0].intent?.metadata.batch_id).toBeTruthy()
    expect(results[0].intent?.metadata.batch_id).toBe(
      results[3].intent?.metadata.batch_id,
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
  const batch = e.createBatch([0, 1, 2, 3, 4].map((i) => preview(e, i)))
  e.cancelPayoutIntent(batch[1].intent!.id)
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
  expect(batch[4].intent?.status).toBe('requires_action')
  expect(() => e.tick(0)).toThrow('invalid')
})

it('stages demo rails and refunds only the closed account after six seconds', () => {
  const e = new Engine(0)
  const previews = e.prepareDemoBatch(true).map((_, i) => preview(e, i))
  const batch = e.createBatch(previews).map((r) => r.intent!)
  const india = batch[2]
  expect(india.description).toBe('Nilora Looms')
  expect(e.method(e.recipients[2])?.last4).toBe('0002')
  e.prepareDemoBatch(false)
  const normal = attempt(e, preview(e, 2))
  expect(normal.to.payout_method).not.toBe(india.to.payout_method)
  e.tick(3999)
  expect(paymentTotals(batch).processing).toBe(5)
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
  expect(paymentTotals(batch)).toMatchObject({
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
  const latest = e.latestPayment(india)!
  expect(latest.status_details.returned?.reason).toBe('account_closed')
  expect(e.events[1]).toMatchObject({
    type: 'v2.money_management.outbound_payment.returned',
    related_object: { id: latest.id },
  })
  expect(b.available.usd.value).toBe(before + india.from.debited.value)
  expect(b.outbound_pending.usd.value).toBe(0)
  expect(paymentTotals(batch)).toMatchObject({
    processing: 0,
    posted: 4,
    paid: 40000,
  })
  expect(timeline(latest)).toEqual([
    { status: 'created', at: india.created },
    { status: 'processing', at: india.created },
    { status: 'posted', at: new Date(5500).toISOString() },
    { status: 'returned', at: new Date(11500).toISOString() },
  ])
})

it('creates a manual intent without holding funds and emits state-free events in order', () => {
  const e = new Engine(0)
  const intent = e.createPayoutIntent(preview(e))
  expect(intent).toMatchObject({
    id: 'poi_test_000001',
    confirmation_method: 'manual',
    status: 'requires_action',
    latest_payout: { outbound_payment: null },
    livemode: false,
    next_action: {
      type: 'confirm',
      confirm: {
        reason: 'manually_requested',
        fields_to_review: ['estimated_fees', 'fx_quote'],
      },
    },
  })
  expect(e.financialAccount.balance.available.usd.value).toBe(25000000)
  expect(e.payments).toHaveLength(0)
  expect(e.events[1]).toEqual({
    id: 'evt_test_000001',
    object: 'v2.core.event',
    livemode: false,
    created: intent.created,
    type: 'v2.money_management.payout_intent.created',
    related_object: {
      id: intent.id,
      type: intent.object,
      url: '/v2/money_management/payout_intents/' + intent.id,
    },
  })
  e.confirmPayoutIntent(intent.id)
  expect(intent.next_action).toBeNull()
  expect(e.latestPayment(intent)?.payout_intent).toBe(intent.id)
  expect(e.events.map((event) => event.type).reverse()).toEqual([
    'v2.money_management.payout_intent.created',
    'v2.money_management.payout_intent.requires_action',
    'v2.money_management.payout_intent.pending',
    'v2.money_management.outbound_payment.created',
    'v2.money_management.payout_intent.processing',
  ])
  expect(() => e.confirmPayoutIntent(intent.id)).toThrow('invalid')
  expect(() => e.refreshFxQuote(intent.id)).toThrow('invalid')
  e.latestPayment(intent)!.cancelable = false
  expect(() => e.cancelPayoutIntent(intent.id)).toThrow('invalid')
})

it('refreshes at the lock boundary and rejects insufficient funds without a hold', () => {
  const e = new Engine(0)
  const intent = e.createPayoutIntent(preview(e, 3, 25000001))
  e.tick(300000)
  expect(intent.fx_quote.lock_status).toBe('expired')
  expect(() => e.confirmPayoutIntent(intent.id)).toThrow(
    'payout_intent_fx_quote_expired',
  )
  e.refreshFxQuote(intent.id)
  expect(intent.fx_quote).toMatchObject({
    lock_status: 'active',
    lock_expires_at: new Date(600000).toISOString(),
  })
  expect(e.events[0].type).toBe(intent.object + '.updated')
  expect(() => e.confirmPayoutIntent(intent.id)).toThrow('insufficient')
  expect(e.payments).toHaveLength(0)
  e.cancelPayoutIntent(intent.id)
  expect(intent.status).toBe('canceled')
  expect(e.events[0].type).toBe(intent.object + '.canceled')
  expect(e.financialAccount.balance.outbound_pending.usd.value).toBe(0)
})

it('rejects mismatched accounts, methods and amounts', () => {
  const e = new Engine(0)
  const q = preview(e)
  q.from.financial_account = 'other'
  expect(() => e.createPayoutIntent(q)).toThrow('invalid')
  const bad = preview(e)
  bad.to.credited.value++
  expect(() => e.createPayoutIntent(bad)).toThrow('invalid')
  const stale = preview(e, 2)
  e.setDemoReturn(true)
  expect(() => e.createPayoutIntent(stale)).toThrow('inactive')
  expect(() => preview(e, 0, 1e11 + 1)).toThrow('invalid')
  expect(e.intents).toHaveLength(0)
})
