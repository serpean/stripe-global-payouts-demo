import { it, expect, vi } from 'vitest'
import { buildRequest, idempotencyKey, request } from './stripe-sandbox'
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
    idempotencyKey: 'recipient:create:1',
    data: { display_name: 'Example' },
  })
  expect(req.headers.Authorization).toBe('Bearer sk_test_fixture')
  expect(req.headers['Stripe-Version']).toBe('2026-10-28.endive')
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
      STRIPE_API_VERSION: 'custom',
    },
    { action: 'retrieveOutboundPayment', id: 'obp_test_1' },
  )
  expect(get.headers['Stripe-Version']).toBe('custom')
  expect(get.method).toBe('GET')
  expect(get.url).toMatch(/outbound_payments\/obp_test_1$/)
  expect(get.body).toBeUndefined()
  expect(buildRequest(env, { action: 'accounts' }).url).toMatch(
    /financial_accounts$/,
  )
  for (const [action, path] of [
    ['link', 'account_links'],
    ['payoutIntent', 'payout_intents'],
  ] as const)
    expect(
      buildRequest(env, {
        action,
        data: {},
        idempotencyKey: action,
      }).url.endsWith(path),
    ).toBe(true)
})
it.each([
  ['confirmPayoutIntent', 'confirm'],
  ['refreshFxQuote', 'refresh_fx_quote'],
  ['cancelPayoutIntent', 'cancel'],
] as const)('posts %s with a stable key', (action, suffix) => {
  const id = 'poi_test_1'
  const build = () =>
    buildRequest(env, {
      action,
      id,
      idempotencyKey: idempotencyKey(action, id),
    })
  const req = build()
  expect(req.url).toBe(
    'https://api.stripe.com/v2/money_management/payout_intents/' +
      id +
      '/' +
      suffix,
  )
  expect(req.method).toBe('POST')
  expect(req.headers['Idempotency-Key']).toBe(
    build().headers['Idempotency-Key'],
  )
  expect(req.headers['Idempotency-Key']).not.toBe(idempotencyKey('create', id))
})
it('requires a printable key for every write and omits it on reads', () => {
  expect(() =>
    // @ts-expect-error Exercise callers without static types.
    buildRequest(env, { action: 'confirmPayoutIntent', id: 'poi_1' }),
  ).toThrow('Idempotency-Key')
  for (const key of ['', 'a'.repeat(256), 'a\n', 'é', '\x7f'])
    expect(() =>
      buildRequest(env, {
        action: 'payoutIntent',
        data: {},
        idempotencyKey: key,
      }),
    ).toThrow('Idempotency-Key')
  expect(idempotencyKey('a'.repeat(255))).toHaveLength(255)
  expect(buildRequest(env, { action: 'accounts' }).headers).not.toHaveProperty(
    'Idempotency-Key',
  )
})
it.each(['../other', 'a/b', 'a%20', ''])(
  'rejects invalid resource id %s',
  (id) => {
    expect(() => buildRequest(env, { action: 'retrieveAccount', id })).toThrow(
      'Invalid resource id',
    )
  },
)
it('does not log the operation key when Stripe rejects a write', async () => {
  const logs = (['log', 'info', 'error', 'warn'] as const).map((level) =>
    vi.spyOn(console, level).mockImplementation(() => {}),
  )
  try {
    const key = idempotencyKey('payout-intent', 'create', 'batch_1', 'acct_1')
    const fetcher = vi
      .fn()
      .mockResolvedValue(new Response(key, { status: 409 }))
    await expect(
      request(
        env,
        { action: 'payoutIntent', data: {}, idempotencyKey: key },
        fetcher,
      ),
    ).rejects.toThrow('Stripe HTTP 409')
    for (const log of logs) expect(log).not.toHaveBeenCalled()
  } finally {
    vi.restoreAllMocks()
  }
})
