import { handleEvent } from './webhook'
import { isTestKey, type Bindings } from './stripe-sandbox'
import { StripeSignatureError, verifyStripeSignature } from './stripe-signature'

export interface Env extends Bindings {
  ASSETS: { fetch(request: Request): Promise<Response> }
  STRIPE_WEBHOOK_SECRET?: string
}

// Keep in sync with public/_headers for requests served directly by Workers Assets.
const headers = {
  'Content-Security-Policy':
    "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'",
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), payment=()',
  'X-Frame-Options': 'DENY',
}

const limit = 1024 * 1024
async function readBody(request: Request) {
  if (Number(request.headers.get('content-length')) > limit) return null
  const reader = request.body?.getReader()
  if (!reader) return new Uint8Array()
  const chunks: Uint8Array[] = []
  let offset = 0
  while (true) {
    const chunk = await reader.read()
    if (chunk.done) break
    if (offset + chunk.value.length > limit) {
      await reader.cancel()
      return null
    }
    if (chunk.value.length) chunks.push(chunk.value)
    offset += chunk.value.length
  }
  const bytes = new Uint8Array(offset)
  offset = 0
  for (const chunk of chunks) {
    bytes.set(chunk, offset)
    offset += chunk.length
  }
  return bytes
}

async function route(request: Request, env: Env) {
  const path = new URL(request.url).pathname
  const sandbox =
    env.PAYOUTS_MODE === 'sandbox' && isTestKey(env.STRIPE_SECRET_KEY)
  if (path === '/api/health' && request.method === 'GET')
    return Response.json({ ok: true, mode: sandbox ? 'sandbox' : 'simulated' })
  if (path !== '/api/webhooks/stripe') return env.ASSETS.fetch(request)
  if (request.method !== 'POST')
    return new Response(null, { status: 405, headers: { Allow: 'POST' } })
  if (!sandbox) return new Response(null, { status: 404 })
  const secret = env.STRIPE_WEBHOOK_SECRET
  if (!secret) return new Response(null, { status: 503 })
  const payload = await readBody(request)
  if (!payload) return new Response(null, { status: 413 })
  try {
    const event = await verifyStripeSignature({
      payload,
      secret,
      header: request.headers.get('Stripe-Signature'),
    })
    return handleEvent(event, env)
  } catch (error) {
    if (error instanceof StripeSignatureError)
      return new Response(null, { status: 400 })
    throw error
  }
}

export default {
  async fetch(request: Request, env: Env) {
    let result: Response
    try {
      result = await route(request, env)
    } catch (error) {
      console.error(error instanceof Error ? error.name : 'Error')
      result = Response.json({ error: 'internal_error' }, { status: 500 })
    }
    const response = new Response(result.body, result)
    for (const [name, value] of Object.entries(headers))
      response.headers.set(name, value)
    return response
  },
} satisfies ExportedHandler<Env>
