// Server entry point only. Pass Worker bindings directly, never PUBLIC_ variables.
export interface Bindings {
  PAYOUTS_MODE?: 'simulated' | 'sandbox'
  STRIPE_SECRET_KEY?: string
  STRIPE_API_VERSION?: string
}
const paths = {
  recipient: 'core/accounts',
  link: 'core/account_links',
  accounts: 'money_management/financial_accounts',
  quote: 'money_management/outbound_payment_quotes',
  payment: 'money_management/outbound_payments',
  retrieve: 'money_management/outbound_payments',
}
type Operation =
  | { action: 'retrieve'; id: string }
  | { action: 'accounts' }
  | {
      action: 'recipient' | 'link' | 'quote' | 'payment'
      data: Record<string, unknown>
    }
export function buildRequest(env: Bindings, op: Operation) {
  if ((env.PAYOUTS_MODE ?? 'simulated') !== 'sandbox')
    throw Error('Simulated mode cannot issue requests')
  const key = env.STRIPE_SECRET_KEY
  if (!isTestKey(key))
    throw Error('Live keys refused. Provide an sk_test_ or rk_test_ key.')
  const path =
    paths[op.action] +
    (op.action === 'retrieve' ? '/' + encodeURIComponent(op.id) : '')
  let body: string | undefined
  if ('data' in op) {
    const data = op.data
    body = JSON.stringify(
      op.action === 'recipient'
        ? {
            ...data,
            configuration: {
              recipient: {
                capabilities: { bank_accounts: { local: { requested: true } } },
              },
            },
          }
        : data,
    )
  }
  return {
    url: 'https://api.stripe.com/v2/' + path,
    method: body ? 'POST' : 'GET',
    headers: {
      Authorization: 'Bearer ' + key,
      'Stripe-Version': env.STRIPE_API_VERSION || '2025-09-30.preview',
      'Content-Type': 'application/json',
    },
    body,
  }
}
export async function request(env: Bindings, op: Operation) {
  const { url, ...init } = buildRequest(env, op)
  const response = await fetch(url, init)
  if (!response.ok) throw Error('Stripe HTTP ' + response.status)
  return response.json()
}

export function isTestKey(key?: string): key is string {
  return !!key && /^(sk|rk)_test_[a-zA-Z0-9]+$/.test(key)
}
