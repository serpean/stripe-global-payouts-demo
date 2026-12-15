// Server entry point only. Pass Worker bindings directly, never PUBLIC_ variables.
export interface Bindings {
  PAYOUTS_MODE?: 'simulated' | 'sandbox'
  STRIPE_SECRET_KEY?: string
  STRIPE_API_VERSION?: string
}
const intents = 'money_management/payout_intents'
const paths = {
  recipient: 'core/accounts',
  link: 'core/account_links',
  accounts: 'money_management/financial_accounts',
  payoutIntent: intents,
  retrievePayoutIntent: intents,
  retrieveOutboundPayment: 'money_management/outbound_payments',
  retrieveAccount: 'core/accounts',
}
const actions = {
  confirmPayoutIntent: 'confirm',
  refreshFxQuote: 'refresh_fx_quote',
  cancelPayoutIntent: 'cancel',
}
export type Retrieve =
  'retrieveAccount' | 'retrievePayoutIntent' | 'retrieveOutboundPayment'
type Operation =
  | { action: Retrieve; id: string }
  | { action: 'accounts' }
  | {
      action: 'recipient' | 'link' | 'payoutIntent'
      data: Record<string, unknown>
      idempotencyKey: string
    }
  | {
      action: keyof typeof actions
      id: string
      data?: Record<string, unknown>
      idempotencyKey: string
    }

export function validId(id: unknown): id is string {
  return typeof id === 'string' && /^[A-Za-z0-9_]+$/.test(id)
}

function checkedKey(key: string) {
  if (typeof key !== 'string' || !/^[ -~]{1,255}$/.test(key))
    throw Error('Invalid Idempotency-Key')
  return key
}

export function idempotencyKey(...parts: string[]) {
  return checkedKey(parts.map(encodeURIComponent).join(':'))
}

export function buildRequest(env: Bindings, op: Operation) {
  if ((env.PAYOUTS_MODE ?? 'simulated') !== 'sandbox')
    throw Error('Simulated mode cannot issue requests')
  const key = env.STRIPE_SECRET_KEY
  if (!isTestKey(key))
    throw Error('Live keys refused. Provide an sk_test_ or rk_test_ key.')
  const headers: Record<string, string> = {
    Authorization: 'Bearer ' + key,
    'Stripe-Version': env.STRIPE_API_VERSION || '2026-10-28.endive',
    'Content-Type': 'application/json',
  }
  let path: string
  let body: string | undefined
  if ('id' in op && !validId(op.id)) throw Error('Invalid resource id')
  switch (op.action) {
    case 'accounts':
      path = paths.accounts
      break
    case 'retrieveAccount':
    case 'retrievePayoutIntent':
    case 'retrieveOutboundPayment':
      path = paths[op.action] + '/' + encodeURIComponent(op.id)
      break
    default: {
      path =
        'id' in op
          ? intents + '/' + encodeURIComponent(op.id) + '/' + actions[op.action]
          : paths[op.action]
      headers['Idempotency-Key'] = checkedKey(op.idempotencyKey)
      const data = op.data ?? {}
      body = JSON.stringify(
        op.action === 'recipient'
          ? {
              ...data,
              configuration: {
                recipient: {
                  capabilities: {
                    bank_accounts: { local: { requested: true } },
                  },
                },
              },
            }
          : data,
      )
    }
  }
  return {
    url: 'https://api.stripe.com/v2/' + path,
    method: body === undefined ? 'GET' : 'POST',
    headers,
    body,
  }
}
export async function request(
  env: Bindings,
  op: Operation,
  fetcher = globalThis.fetch,
) {
  const { url, ...init } = buildRequest(env, op)
  const response = await fetcher(url, { ...init, redirect: 'error' })
  if (!response.ok) throw Error('Stripe HTTP ' + response.status)
  return response.json()
}

export function isTestKey(key?: string): key is string {
  return !!key && /^(sk|rk)_test_[a-zA-Z0-9]+$/.test(key)
}
