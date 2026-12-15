import {
  markets,
  type FinancialAccount,
  type Recipient,
  type AccountLink,
  type Country,
  type PayoutMethod,
  type OutboundPayment,
  type PayoutIntent,
  type PayoutPreview,
  type ThinEvent,
  type Status,
} from './types'
import { money } from './fx'
import { arrival, iso, previewPayoutIntent } from './payout-intent'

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
  intents: PayoutIntent[] = []
  events: ThinEvent[] = []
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
  private emit(
    resource: Recipient | PayoutIntent | OutboundPayment,
    suffix: string,
  ) {
    const { id, object } = resource
    const path = object.replaceAll('.', '/') + 's'
    this.events.unshift({
      id: `evt_test_${String(this.events.length + 1).padStart(6, '0')}`,
      object: 'v2.core.event',
      type: object + suffix,
      created: iso(this.now),
      livemode: false,
      related_object: { id, type: object, url: `/${path}/${id}` },
    })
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
    this.emit(r, '.created')
    return r
  }
  createAccountLink(r: Recipient): AccountLink {
    return {
      object: 'v2.core.account_link',
      url: `https://example.invalid/simulated-onboarding/${r.id}/${this.now}`,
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
    this.emit(r, '[requirements].updated')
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
  private estimate(q: PayoutPreview) {
    const recipient = this.recipients.find((r) => r.id === q.to.recipient)
    const payoutMethod = this.methods.find((m) => m.id === q.to.payout_method)
    if (
      !recipient ||
      !payoutMethod ||
      q.from.financial_account !== this.financialAccount.id
    )
      throw Error('invalid')
    return previewPayoutIntent({
      financialAccount: this.financialAccount,
      recipient,
      payoutMethod,
      amount: q.amount.value,
      amountSide: q.amount.currency === 'usd' ? 'debited' : 'credited',
      now: this.now,
    })
  }
  createPayoutIntent(q: PayoutPreview, batch_id?: string) {
    const r = this.recipients.find((r) => r.id === q.to.recipient)
    if (
      !r ||
      r.configuration.recipient.capabilities.bank_accounts.local.status !==
        'active' ||
      !r.default_payout_method ||
      r.default_payout_method !== q.to.payout_method
    )
      throw Error('inactive')
    const preview = this.estimate(q)
    const expires = Date.parse(q.fx_quote.lock_expires_at)
    if (!Number.isFinite(expires)) throw Error('invalid')
    preview.fx_quote.lock_expires_at = iso(expires)
    preview.fx_quote.lock_status = expires <= this.now ? 'expired' : 'active'
    if (
      q.amount.currency !== preview.amount.currency ||
      q.from.currency !== preview.from.currency ||
      q.from.debited.currency !== preview.from.debited.currency ||
      q.from.debited.value !== preview.from.debited.value ||
      q.to.credited.currency !== preview.to.credited.currency ||
      q.to.credited.value !== preview.to.credited.value
    )
      throw Error('invalid')
    const intent: PayoutIntent = {
      ...preview,
      id: `poi_test_${String(this.intents.length + 1).padStart(6, '0')}`,
      object: 'v2.money_management.payout_intent',
      created: iso(this.now),
      description: r.display_name,
      statement_descriptor: 'NORTHWIND',
      metadata: { batch_id },
      livemode: false,
      confirmation_method: 'manual',
      status: 'requires_action',
      latest_payout: { outbound_payment: null },
      next_action: {
        type: 'confirm',
        confirm: {
          reason: 'manually_requested',
          fields_to_review: ['estimated_fees', 'fx_quote'],
        },
      },
      status_transitions: {
        pending_at: null,
        processing_at: null,
        posted_at: null,
        canceled_at: null,
      },
    }
    this.intents.unshift(intent)
    this.emit(intent, '.created')
    this.emit(intent, '.requires_action')
    return intent
  }
  private intent(id: string) {
    const intent = this.intents.find((i) => i.id === id)
    if (!intent) throw Error('invalid')
    return intent
  }
  latestPayment(intent: PayoutIntent) {
    return this.payments.find(
      (p) => p.id === intent.latest_payout.outbound_payment,
    )
  }
  refreshFxQuote(id: string) {
    const intent = this.intent(id)
    if (intent.status !== 'requires_action') throw Error('invalid')
    Object.assign(intent, this.estimate(intent))
    this.emit(intent, '.updated')
    return intent
  }
  private transition(
    intent: PayoutIntent,
    status: Exclude<PayoutIntent['status'], 'requires_action'>,
  ) {
    intent.status = status
    intent.status_transitions[`${status}_at`] = iso(this.now)
    intent.next_action = null
    this.emit(intent, '.' + status)
  }
  confirmPayoutIntent(id: string) {
    const intent = this.intent(id)
    if (intent.status !== 'requires_action' || !intent.next_action)
      throw Error('invalid')
    if (Date.parse(intent.fx_quote.lock_expires_at) <= this.now)
      throw Error('payout_intent_fx_quote_expired')
    const { balance } = this.financialAccount
    const debit = intent.from.debited.value
    // Teaching shortcut. Stripe can fail the attempt with insufficient_funds.
    if (debit > balance.available.usd.value) throw Error('insufficient')
    this.transition(intent, 'pending')
    const p: OutboundPayment = {
      id: `obp_test_${String(this.payments.length + 1).padStart(6, '0')}`,
      object: 'v2.money_management.outbound_payment',
      amount: intent.amount,
      from: {
        financial_account: intent.from.financial_account,
        debited: intent.from.debited,
      },
      to: intent.to,
      delivery_options: { bank_account: 'local' },
      statement_descriptor: intent.statement_descriptor,
      description: intent.description,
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
      payout_intent: intent.id,
      created: iso(this.now),
      metadata: intent.metadata,
    }
    balance.available.usd.value -= debit
    balance.outbound_pending.usd.value += debit
    this.payments.unshift(p)
    intent.latest_payout.outbound_payment = p.id
    this.emit(p, '.created')
    this.transition(intent, 'processing')
    return intent
  }
  createBatch(list: PayoutPreview[]) {
    const id = 'batch_test_' + ++this.batch
    return list.map((q) => {
      try {
        const intent = this.createPayoutIntent(q, id)
        this.confirmPayoutIntent(intent.id)
        return { intent }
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
    this.emit(p, '.' + status)
    const intent = this.intent(p.payout_intent)
    if (status === 'posted' || status === 'canceled')
      this.transition(intent, status)
    else {
      intent.status = 'requires_action'
      intent.next_action = {
        type: 'handle_failure',
        handle_failure: { failure_reason: reason! },
      }
      this.emit(intent, '.requires_action')
    }
  }
  cancelPayoutIntent(id: string) {
    const intent = this.intent(id)
    if (intent.status === 'processing') {
      const p = this.latestPayment(intent)
      if (!p?.cancelable) throw Error('invalid')
      this.finish(p, 'canceled')
    } else if (
      intent.status === 'requires_action' ||
      intent.status === 'pending'
    )
      this.transition(intent, 'canceled')
    else throw Error('invalid')
    return intent
  }
  tick(now: number) {
    if (now < this.now) throw Error('invalid')
    this.now = now
    for (const intent of this.intents)
      if (Date.parse(intent.fx_quote.lock_expires_at) <= now)
        intent.fx_quote.lock_status = 'expired'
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
          this.emit(p, '.under_review')
          this.emit(p, '.updated')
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
