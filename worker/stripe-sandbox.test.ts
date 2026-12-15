import { it, expect } from 'vitest'
import { buildRequest } from './stripe-sandbox'
const env = {
  PAYOUTS_MODE: 'sandbox',
  STRIPE_SECRET_KEY: 'sk_test_fixture',
} as const
it('fails closed outside sandbox or with live or missing credentials', () => {
  for (const PAYOUTS_MODE of [undefined, 'simulated'] as const)
    expect(() =>
      buildRequest({ ...env, PAYOUTS_MODE }, { action: 'accounts' }),
    ).toThrow('Simulated')
  for (const STRIPE_SECRET_KEY of ['sk_live_fixture', 'rk_live_fixture', ''])
    expect(() =>
      buildRequest({ ...env, STRIPE_SECRET_KEY }, { action: 'accounts' }),
    ).toThrow('Live keys refused')
})
it('constructs v2 requests without sending them', () => {
  const req = buildRequest(env, {
    action: 'recipient',
    data: { display_name: 'Example' },
  })
  expect(req.headers.Authorization).toBe('Bearer sk_test_fixture')
  expect(req.headers['Stripe-Version']).toBe('2025-09-30.preview')
  expect(req.method).toBe('POST')
  expect(req.url).toBe('https://api.stripe.com/v2/core/accounts')
  expect(
    JSON.parse(req.body!).configuration.recipient.capabilities.bank_accounts
      .local.requested,
  ).toBe(true)
  const get = buildRequest(
    {
      ...env,
      STRIPE_SECRET_KEY: 'rk_test_fixture',
      STRIPE_API_VERSION: 'custom.preview',
    },
    { action: 'retrieve', id: 'obp_test_1' },
  )
  expect(get.headers['Stripe-Version']).toBe('custom.preview')
  expect(get.method).toBe('GET')
  expect(get.url).toMatch(/outbound_payments\/obp_test_1$/)
  expect(get.body).toBeUndefined()
  expect(buildRequest(env, { action: 'accounts' }).url).toMatch(
    /financial_accounts$/,
  )
  for (const [action, path] of [
    ['link', 'account_links'],
    ['quote', 'outbound_payment_quotes'],
    ['payment', 'outbound_payments'],
  ] as const)
    expect(buildRequest(env, { action, data: {} }).url.endsWith(path)).toBe(
      true,
    )
})
