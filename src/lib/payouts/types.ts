export const markets = {
  MX: ['MXN', 'SPEI', '🇲🇽'],
  GB: ['GBP', 'FPS', '🇬🇧'],
  IN: ['INR', 'IMPS', '🇮🇳'],
  US: ['USD', 'ACH', '🇺🇸'],
  DE: ['EUR', 'SEPA', '🇩🇪'],
} as const
export type Country = keyof typeof markets
export type Currency = (typeof markets)[Country][0]
export type Money = { value: number; currency: Lowercase<Currency> }
type Balance = { usd: Money } & Partial<Record<Money['currency'], Money>>
export interface FinancialAccount {
  id: `fa_test_${string}`
  object: 'v2.money_management.financial_account'
  type: 'storage'
  status: 'open'
  country: 'US'
  name: string
  balance: Record<'available' | 'inbound_pending' | 'outbound_pending', Balance>
}
type Capability = { status: 'pending' | 'active' | 'restricted' }
export interface Recipient {
  id: `acct_test_${string}`
  object: 'v2.core.account'
  display_name: string
  contact_email: string
  identity: { country: Country }
  configuration: {
    recipient: {
      capabilities: { bank_accounts: { local: Capability; wire?: Capability } }
    }
  }
  requirements: { status: 'currently_due' | 'complete' }
  default_payout_method: string | null
}
export interface AccountLink {
  object: 'v2.core.account_link'
  url: string
  expires_at: string
  use_case: {
    type: 'account_onboarding'
    account_onboarding: { configurations: ['recipient'] }
  }
}
export interface PayoutMethod {
  id: string
  last4: string
  bank_name: string
  country: Country
  currency: Currency
  rail: (typeof markets)[Country][1] | 'SWIFT'
}
interface Transfer {
  amount: Money
  from: { financial_account: string; debited: Money }
  to: { recipient: string; payout_method: string; credited: Money }
}
export interface PayoutPreview extends Transfer {
  from: Transfer['from'] & { currency: Money['currency'] }
  estimated_fees: { type: 'fx' | 'payout'; amount: Money }[]
  fx_quote: {
    rates: Record<string, number>
    lock_status: 'active' | 'expired'
    lock_expires_at: string
  }
}
export interface PayoutIntent extends PayoutPreview {
  id: `poi_test_${string}`
  object: 'v2.money_management.payout_intent'
  confirmation_method: 'automatic' | 'manual'
  created: string
  description: string
  latest_payout: { outbound_payment: OutboundPayment['id'] | null }
  next_action:
    | null
    | {
        type: 'confirm'
        confirm: {
          reason: 'manually_requested' | 'automatically_required'
          fields_to_review: ['estimated_fees', 'fx_quote']
        }
      }
    | {
        type: 'handle_failure'
        handle_failure: { failure_reason: string }
      }
  status: 'requires_action' | 'pending' | 'processing' | 'posted' | 'canceled'
  status_transitions: Record<
    'pending_at' | 'processing_at' | 'posted_at' | 'canceled_at',
    string | null
  >
  statement_descriptor: string
  metadata: { batch_id?: string }
  livemode: false
}
export interface ThinEvent {
  id: `evt_test_${string}`
  object: 'v2.core.event'
  type: string
  created: string
  livemode: false
  related_object: {
    id: string
    type:
      PayoutIntent['object'] | OutboundPayment['object'] | Recipient['object']
    url: string
  }
}
export type Status =
  'processing' | 'posted' | 'failed' | 'canceled' | 'returned'
export interface OutboundPayment extends Transfer {
  id: `obp_test_${string}`
  object: 'v2.money_management.outbound_payment'
  statement_descriptor: string
  description: string
  cancelable: boolean
  status: Status
  status_details: Partial<Record<Status, { reason: string }>>
  status_transitions: Record<
    `${Exclude<Status, 'processing'>}_at`,
    string | null
  >
  expected_arrival_date: string
  trace_id: { status: 'pending' | 'supported'; value: string | null }
  delivery_options: { bank_account: 'local' | 'wire' }
  payout_intent: PayoutIntent['id']
  created: string
  metadata: { batch_id?: string }
}
