import {
  markets,
  type FinancialAccount,
  type Recipient,
  type AccountLink,
  type Country,
  type PayoutMethod,
  type OutboundPayment,
  type OutboundPaymentQuote,
  type Status,
} from './types'
import { money } from './fx'
import { arrival, iso } from './quote'

export const testAccounts = {
  MX: '000000000000004281',
  GB: '00012345',
  IN: '000000007192',
  US: '0000005632',
  DE: 'DE00000000000000008416',
}
const postingDelay = { GB: 4000, DE: 4000, US: 4500, MX: 5000, IN: 5500 }

export class Engine {
  private standardIndiaMethod: string
  private returnMethod?: string
  financialAccount: FinancialAccount = {
    id: 'fa_test_NW2408',
    object: 'v2.money_management.financial_account',
    type: 'storage',
    status: 'open',
    country: 'US',
    name: 'Northwind Supply Co.',
    balance: {
      available: { usd: money(25000000) },
      inbound_pending: { usd: money(0) },
      outbound_pending: { usd: money(0) },
    },
  }
  recipients: Recipient[] = []
  methods: PayoutMethod[] = []
  payments: OutboundPayment[] = []
  events: { type: string; id: string; created: string }[] = []
  private batch = 0
  constructor(public now: number) {
    const names = [
      'Cobre Nube Industrial',
      'Larkwell Cartons Ltd',
      'Nilora Looms',
      'Juniper Quay Parts',
      'Falkenrot Werk GmbH',
    ]
    Object.keys(markets).forEach((key, i) => {
      const country = key as Country
      const r = this.createRecipient(
        names[i],
        `billing@${key.toLowerCase()}.example`,
        country,
      )
      if (country !== 'DE')
        this.completeHostedOnboarding(r, testAccounts[country])
    })
    this.standardIndiaMethod = this.recipients[2].default_payout_method!
    this.events = []
  }
  prepareDemoBatch(includeReturn: boolean) {
    const samples = this.recipients.slice(0, 5)
    for (const r of samples)
      if (!this.method(r))
        this.completeHostedOnboarding(r, testAccounts[r.identity.country])
    this.setDemoReturn(includeReturn)
    return samples
  }
  setDemoReturn(enabled: boolean) {
    const india = this.recipients[2]
    // Keep both methods so existing payments retain their original bank details.
    if (enabled && !this.returnMethod)
      this.returnMethod = this.addMethod('IN', '000000000002').id
    india.default_payout_method = enabled
      ? this.returnMethod!
      : this.standardIndiaMethod
  }
  private emit(type: string, id: string) {
    this.events.unshift({ type, id, created: iso(this.now) })
  }
  createRecipient(
    display_name: string,
    contact_email: string,
    country: Country,
  ) {
    const r: Recipient = {
      id: `acct_test_${this.recipients.length + 1}`,
      object: 'v2.core.account',
      display_name,
      contact_email,
      identity: { country },
      configuration: {
        recipient: {
          capabilities: { bank_accounts: { local: { status: 'pending' } } },
        },
      },
      requirements: { status: 'currently_due' },
      default_payout_method: null,
    }
    this.recipients.push(r)
    this.emit('v2.core.account.created', r.id)
    return r
  }
  createAccountLink(r: Recipient): AccountLink {
    return {
      object: 'v2.core.account_link',
      url: `https://connect.stripe.com/simulated/${r.id}/${this.now}`,
      expires_at: iso(this.now + 3 * 86400000),
      use_case: {
        type: 'account_onboarding',
        account_onboarding: { configurations: ['recipient'] },
      },
    }
  }
  method(r: Recipient) {
    return this.methods.find((m) => m.id === r.default_payout_method)
  }
  completeHostedOnboarding(r: Recipient, account: string) {
    if (
      !this.recipients.includes(r) ||
      r.default_payout_method ||
      account.length < 4
    )
      throw Error('invalid')
    const m = this.addMethod(r.identity.country, account)
    r.default_payout_method = m.id
    r.configuration.recipient.capabilities.bank_accounts.local.status = 'active'
    r.requirements.status = 'complete'
    this.emit('v2.core.account[requirements].updated', r.id)
    return m
  }
  private addMethod(country: Country, account: string) {
    const [currency, rail] = markets[country]
    const prefix =
      country === 'GB' || country === 'US'
        ? country.toLowerCase() + 'ba'
        : 'bankacct'
    const m = {
      id: `${prefix}_test_${this.methods.length + 1}`,
      country,
      currency,
      rail,
      last4: account.slice(-4),
      bank_name: 'Demo Bank',
    }
    this.methods.push(m)
    return m
  }
  createOutboundPayment(q: OutboundPaymentQuote, batch_id?: string) {
    const r = this.recipients.find((r) => r.id === q.to.recipient)
    if (
      !r ||
      r.configuration.recipient.capabilities.bank_accounts.local.status !==
        'active' ||
      !r.default_payout_method ||
      r.default_payout_method !== q.to.payout_method
    )
      throw Error('inactive')
    const { balance, id } = this.financialAccount,
      debit = q.from.debited.value
    if (
      q.from.financial_account !== id ||
      !Number.isSafeInteger(debit) ||
      debit <= 0 ||
      Date.parse(q.fx_quote.lock_expires_at) <= this.now
    )
      throw Error('invalid')
    if (debit > balance.available.usd.value) throw Error('insufficient')
    const p: OutboundPayment = {
      id: `obp_test_${String(this.payments.length + 1).padStart(6, '0')}`,
      object: 'v2.money_management.outbound_payment',
      amount: q.amount,
      from: q.from,
      to: q.to,
      delivery_options: q.delivery_options,
      statement_descriptor: 'NORTHWIND',
      description: r.display_name,
      cancelable: true,
      status: 'processing',
      status_details: {},
      status_transitions: {
        posted_at: null,
        canceled_at: null,
        failed_at: null,
        returned_at: null,
      },
      expected_arrival_date: arrival(this.now),
      trace_id: { status: 'pending', value: null },
      outbound_payment_quote: q.id,
      created: iso(this.now),
      metadata: { batch_id },
    }
    balance.available.usd.value -= debit
    balance.outbound_pending.usd.value += debit
    this.payments.unshift(p)
    this.emit(p.object + '.created', p.id)
    return p
  }
  createBatch(list: OutboundPaymentQuote[]) {
    const id = 'batch_test_' + ++this.batch
    return list.map((q) => {
      try {
        return { payment: this.createOutboundPayment(q, id) }
      } catch (e) {
        if (!(e instanceof Error)) throw e
        return { error: e.message }
      }
    })
  }
  private finish(
    p: OutboundPayment,
    status: Exclude<Status, 'processing'>,
    reason?: string,
  ) {
    const b = this.financialAccount.balance,
      value = p.from.debited.value
    if (status !== 'returned') b.outbound_pending.usd.value -= value
    if (status === 'posted')
      p.trace_id = { status: 'supported', value: 'TRACE-' + p.id }
    else b.available.usd.value += value
    p.status = status
    p.cancelable = false
    p.status_details = reason ? { [status]: { reason } } : {}
    p.status_transitions[`${status}_at`] = iso(this.now)
    this.emit(p.object + '.' + status, p.id)
  }
  cancel(id: string) {
    const p = this.payments.find((p) => p.id === id)
    if (!p?.cancelable || p.status !== 'processing') throw Error('invalid')
    this.finish(p, 'canceled')
  }
  tick(now: number) {
    if (now < this.now) throw Error('invalid')
    this.now = now
    for (const p of this.payments) {
      const age = now - Date.parse(p.created)
      const m = this.methods.find((m) => m.id === p.to.payout_method)!
      if (p.status === 'processing') {
        const review = m.country === 'IN'
        if (age >= postingDelay[m.country]) {
          if (m.last4 === '0001') this.finish(p, 'failed', 'no_account')
          else this.finish(p, 'posted')
        } else if (review && age >= 2500 && !p.status_details.processing) {
          p.status_details.processing = { reason: 'under_review' }
          this.emit(p.object + '.updated', p.id)
        }
      }
      if (
        p.status === 'posted' &&
        m.last4 === '0002' &&
        now - Date.parse(p.status_transitions.posted_at!) >= 6000
      )
        this.finish(p, 'returned', 'account_closed')
    }
  }
}
