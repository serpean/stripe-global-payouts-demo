import { afterEach, expect, it, vi } from 'vitest'
import worker, { type Env } from './index'
import { StripeSignatureError, verifyStripeSignature } from './stripe-signature'

const secret = 'whsec_fixture'
const payload =
  '{ "id":"evt_1", "type":"v2.money_management.outbound_payment.posted", "data":"México" }'
const now = 1700000000
async function sign(body = payload, time = now) {
  const encode = (s: string) => new TextEncoder().encode(s)
  const key = await crypto.subtle.importKey(
    'raw',
    encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  )
  const mac = await crypto.subtle.sign('HMAC', key, encode(time + '.' + body))
  return (
    't=' +
    time +
    ',v1=' +
    Array.from(new Uint8Array(mac), (b) =>
      b.toString(16).padStart(2, '0'),
    ).join('')
  )
}
const verify = (header: string | null, time = now, body = payload) =>
  verifyStripeSignature({ header, now: time, payload: body, secret })

it('verifies exact UTF-8 bytes and accepts the tolerance boundary', async () => {
  const header = await sign()
  expect(await verify(header, now + 300)).toEqual(JSON.parse(payload))
  await expect(verify(header, now, payload.trim() + ' ')).rejects.toMatchObject(
    { code: 'signature' },
  )
})
it('checks multiple v1 signatures during rotation', async () => {
  const header = (await sign()).replace(',', ',v1=' + '0'.repeat(64) + ', ')
  expect((await verify(header)).id).toBe('evt_1')
})
it.each([-301, 301])('rejects timestamp offset %i', async (offset) => {
  await expect(verify(await sign(), now + offset)).rejects.toMatchObject({
    code: 'timestamp',
  })
})
it.each([null, 'bad', 't=123,v1=invalid', 'v1=' + 'a'.repeat(64)])(
  'rejects header %s',
  async (header) => {
    await expect(verify(header)).rejects.toBeInstanceOf(StripeSignatureError)
  },
)
it('rejects a signed non-event', async () => {
  await expect(verify(await sign('{}'), now, '{}')).rejects.toMatchObject({
    code: 'event',
  })
})

const sandbox: Env = {
  PAYOUTS_MODE: 'sandbox',
  STRIPE_SECRET_KEY: 'rk_test_fixture',
  STRIPE_WEBHOOK_SECRET: secret,
  ASSETS: { fetch: async (request) => new Response(request.url) },
}
const simulated: Env = { ...sandbox, PAYOUTS_MODE: 'simulated' }
const url = 'https://demo.example'
const webhook = (env: Env, header = '', body = payload) =>
  worker.fetch(
    new Request(url + '/api/webhooks/stripe', {
      method: 'POST',
      body,
      headers: { 'Stripe-Signature': header },
    }),
    env,
  )

it('reports only the effective mode and ok', async () => {
  for (const env of [
    simulated,
    sandbox,
    { ...sandbox, STRIPE_SECRET_KEY: 'sk_live_fixture' },
  ]) {
    const response = await worker.fetch(new Request(url + '/api/health'), env)
    expect(await response.json()).toEqual({
      ok: true,
      mode: env === sandbox ? 'sandbox' : 'simulated',
    })
    expect(response.headers.get('X-Frame-Options')).toBe('DENY')
  }
})
it('forwards assets and adds security headers', async () => {
  const response = await worker.fetch(new Request(url), simulated)
  expect(await response.text()).toBe(url + '/')
  expect(response.headers.get('Content-Security-Policy')).toContain(
    "script-src 'self'",
  )
})
it('disables simulated webhooks and fails closed without a signing secret', async () => {
  expect((await webhook(simulated)).status).toBe(404)
  expect(
    (await webhook({ ...sandbox, STRIPE_WEBHOOK_SECRET: undefined })).status,
  ).toBe(503)
})
it('requires POST', async () => {
  const response = await worker.fetch(
    new Request(url + '/api/webhooks/stripe'),
    simulated,
  )
  expect(response.status).toBe(405)
  expect(response.headers.get('allow')).toBe('POST')
})
it('limits streamed bodies without Content-Length', async () => {
  expect((await webhook(sandbox, '', 'x'.repeat(1048577))).status).toBe(413)
})
it('rejects an invalid signature', async () => {
  expect(
    (await webhook(sandbox, await sign('other', Math.floor(Date.now() / 1000))))
      .status,
  ).toBe(400)
})
afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

it.each([
  [simulated, 404],
  [{ ...sandbox, STRIPE_WEBHOOK_SECRET: undefined }, 503],
  [sandbox, 413],
] as const)(
  'rejects oversized requests before reading #$#',
  async (env, status) => {
    const pull = vi.fn(
      (controller: ReadableStreamDefaultController<Uint8Array>) =>
        controller.close(),
    )
    const body = new ReadableStream({ pull }, { highWaterMark: 0 })
    const init = {
      method: 'POST',
      body,
      duplex: 'half',
      headers: { 'Content-Length': '1048577' },
    }
    expect(
      (await worker.fetch(new Request(url + '/api/webhooks/stripe', init), env))
        .status,
    ).toBe(status)
    expect(pull).not.toHaveBeenCalled()
  },
)

async function deliver(type: string, resource: string, id = 'resource_1') {
  const body = JSON.stringify({
    type,
    id: 'evt_1',
    related_object: {
      type: resource,
      id,
      url: 'https://example.invalid/private',
    },
  })
  return webhook(sandbox, await sign(body, Math.floor(Date.now() / 1000)), body)
}

it.each([
  [
    'v2.money_management.payout_intent',
    '.posted',
    'money_management/payout_intents',
  ],
  [
    'v2.money_management.outbound_payment',
    '.under_review',
    'money_management/outbound_payments',
  ],
  ['v2.core.account', '[requirements].updated', 'core/accounts'],
])(
  'retrieves %s and logs only event and resource identifiers, type and status',
  async (resource, suffix, path) => {
    const log = vi.spyOn(console, 'info').mockImplementation(() => {})
    const fetcher = vi
      .fn()
      .mockResolvedValue(Response.json({ status: 'posted', private: 'hidden' }))
    vi.stubGlobal('fetch', fetcher)
    const type = resource + suffix
    const response = await deliver(type, resource)
    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ received: true, handled: true })
    expect(fetcher).toHaveBeenCalledTimes(1)
    const [target, init] = fetcher.mock.calls[0]
    expect(target).toBe('https://api.stripe.com/v2/' + path + '/resource_1')
    expect(init.method).toBe('GET')
    expect(init.headers.Authorization).toBe(
      'Bearer ' + sandbox.STRIPE_SECRET_KEY,
    )
    expect(init.headers).not.toHaveProperty('Idempotency-Key')
    expect(log.mock.calls).toEqual([
      [
        JSON.stringify({
          type,
          event: 'evt_1',
          resource: 'resource_1',
          status: 'posted',
        }),
      ],
    ])
  },
)
it('ignores snapshots, unknown resources and traversal ids', async () => {
  const fetcher = vi.fn()
  vi.stubGlobal('fetch', fetcher)
  for (const response of [
    await deliver('charge.created', 'v2.core.account'),
    await deliver('v2.unknown.created', 'v2.unknown'),
    await deliver(
      'v2.core.account[requirements].updated',
      'v2.core.account',
      '../other',
    ),
    await webhook(sandbox, await sign(payload, Math.floor(Date.now() / 1000))),
  ]) {
    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ received: true, handled: false })
  }
  expect(fetcher).not.toHaveBeenCalled()
})
it('asks Stripe to retry resource failures', async () => {
  vi.stubGlobal(
    'fetch',
    vi
      .fn()
      .mockRejectedValueOnce(Error('private'))
      .mockResolvedValueOnce(new Response(null, { status: 403 })),
  )
  for (let i = 0; i < 2; i++) {
    const response = await deliver(
      'v2.money_management.payout_intent.posted',
      'v2.money_management.payout_intent',
    )
    expect(response.status).toBe(502)
    expect(await response.json()).toEqual({ error: 'resource_fetch_failed' })
  }
})
it('contains asset and verification errors without leaking details', async () => {
  const log = vi.spyOn(console, 'error').mockImplementation(() => {})
  const fail = async () => {
    throw new TypeError('private')
  }
  const assets = await worker.fetch(new Request(url), {
    ...sandbox,
    ASSETS: { fetch: fail },
  })
  const header = await sign(payload, Math.floor(Date.now() / 1000))
  vi.spyOn(crypto.subtle, 'verify').mockImplementation(fail)
  for (const response of [assets, await webhook(sandbox, header)]) {
    expect(response.status).toBe(500)
    expect(response.headers.get('X-Frame-Options')).toBe('DENY')
    expect(await response.json()).toEqual({ error: 'internal_error' })
  }
  expect(log.mock.calls).toEqual([['TypeError'], ['TypeError']])
})
it('cancels the reader when a later chunk crosses the cap', async () => {
  const cancel = vi.fn()
  const body = new ReadableStream({
    start(controller) {
      controller.enqueue(new Uint8Array(1048576))
      controller.enqueue(new Uint8Array(1))
    },
    cancel,
  })
  const init = { method: 'POST', body, duplex: 'half' }
  const response = await worker.fetch(
    new Request(url + '/api/webhooks/stripe', init),
    sandbox,
  )
  expect(response.status).toBe(413)
  expect(cancel).toHaveBeenCalledOnce()
})
