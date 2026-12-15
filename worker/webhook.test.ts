import { expect, it, vi } from 'vitest'
import worker, { type Env } from './index'
import { StripeSignatureError, verifyStripeSignature } from './stripe-signature'

const secret = 'whsec_fixture'
const payload = '{ "id":"evt_1", "type":"v2.money_management.outbound_payment.posted", "data":"México" }'
const now = 1700000000
async function sign(body = payload, time = now) {
  const encode = (s: string) => new TextEncoder().encode(s)
  const key = await crypto.subtle.importKey(
    'raw', encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'],
  )
  const mac = await crypto.subtle.sign('HMAC', key, encode(time + '.' + body))
  return 't=' + time + ',v1=' + Array.from(new Uint8Array(mac), b => b.toString(16).padStart(2, '0')).join('')
}
const verify = (header: string | null, time = now, body = payload) =>
  verifyStripeSignature({ header, now: time, payload: body, secret })

it('verifies exact UTF-8 bytes and accepts the tolerance boundary', async () => {
  const header = await sign()
  expect(await verify(header, now + 300)).toEqual(JSON.parse(payload))
  await expect(verify(header, now, payload.trim() + ' ')).rejects.toMatchObject({ code: 'signature' })
})
it('checks multiple v1 signatures during rotation', async () => {
  const header = (await sign()).replace(',', ',v1=' + '0'.repeat(64) + ', ')
  expect((await verify(header)).id).toBe('evt_1')
})
it.each([-301, 301])('rejects timestamp offset %i', async offset => {
  await expect(verify(await sign(), now + offset)).rejects.toMatchObject({ code: 'timestamp' })
})
it.each([null, 'bad', 't=123,v1=invalid', 'v1=' + 'a'.repeat(64)])('rejects header %s', async header => {
  await expect(verify(header)).rejects.toBeInstanceOf(StripeSignatureError)
})
it('rejects a signed non-event', async () => {
  await expect(verify(await sign('{}'), now, '{}')).rejects.toMatchObject({ code: 'event' })
})

const sandbox: Env = {
  PAYOUTS_MODE: 'sandbox',
  STRIPE_SECRET_KEY: 'rk_test_fixture',
  STRIPE_WEBHOOK_SECRET: secret,
  ASSETS: { fetch: async request => new Response(request.url) },
}
const simulated: Env = { ...sandbox, PAYOUTS_MODE: 'simulated' }
const url = 'https://demo.example'
const webhook = (env: Env, header = '', body = payload) =>
  worker.fetch(new Request(url + '/api/webhooks/stripe', {
    method: 'POST', body, headers: { 'Stripe-Signature': header },
  }), env)

it('reports only the effective mode and ok', async () => {
  for (const env of [simulated, sandbox, { ...sandbox, STRIPE_SECRET_KEY: 'sk_live_fixture' }]) {
    const response = await worker.fetch(new Request(url + '/api/health'), env)
    expect(await response.json()).toEqual({ ok: true, mode: env === sandbox ? 'sandbox' : 'simulated' })
    expect(response.headers.get('X-Frame-Options')).toBe('DENY')
  }
})
it('forwards assets and adds security headers', async () => {
  const response = await worker.fetch(new Request(url), simulated)
  expect(await response.text()).toBe(url + '/')
  expect(response.headers.get('Content-Security-Policy')).toContain("script-src 'self'")
})
it('disables simulated webhooks and fails closed without a signing secret', async () => {
  expect((await webhook(simulated)).status).toBe(404)
  expect((await webhook({ ...sandbox, STRIPE_WEBHOOK_SECRET: undefined })).status).toBe(503)
})
it('requires POST', async () => {
  const response = await worker.fetch(new Request(url + '/api/webhooks/stripe'), simulated)
  expect(response.status).toBe(405)
  expect(response.headers.get('allow')).toBe('POST')
})
it('limits streamed bodies without Content-Length', async () => {
  expect((await webhook(sandbox, '', 'x'.repeat(1048577))).status).toBe(413)
})
it('rejects an invalid signature', async () => {
  expect((await webhook(sandbox, await sign('other', Math.floor(Date.now() / 1000)))).status).toBe(400)
})
it.each(['v2.money_management.outbound_payment.posted', 'v2.core.account[requirements].updated', 'payment_intent.succeeded'])('accepts %s and logs only type and id', async type => {
  const log = vi.spyOn(console, 'info').mockImplementation(() => {})
  try {
    const body = JSON.stringify({ type, id: 'evt_1', data: { object: 'private' } })
    const response = await webhook(sandbox, await sign(body, Math.floor(Date.now() / 1000)), body)
    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ received: true })
    expect(log.mock.calls).toEqual([[JSON.stringify({ type, id: 'evt_1' })]])
  } finally {
    log.mockRestore()
  }
})
