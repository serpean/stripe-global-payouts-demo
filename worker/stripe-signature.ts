type Failure = 'missing' | 'malformed' | 'timestamp' | 'signature' | 'event'

export class StripeSignatureError extends Error {
  constructor(readonly code: Failure) {
    super('Stripe webhook verification failed: ' + code)
    this.name = 'StripeSignatureError'
  }
}

interface Verification {
  payload: string | Uint8Array
  header: string | null
  secret: string
  toleranceSeconds?: number
  /** Unix seconds, like Stripe's t field. */
  now?: number
}

export interface StripeEvent {
  id: string
  type: string
  [field: string]: unknown
}

const encoder = new TextEncoder()

export async function verifyStripeSignature({
  payload, header, secret, toleranceSeconds = 300, now = Math.floor(Date.now() / 1000),
}: Verification): Promise<StripeEvent> {
  if (!header || !secret) throw new StripeSignatureError('missing')
  const fields = header.split(',').map(field => field.trim())
  const timestamps = fields.filter(field => field.startsWith('t='))
  const signatures = fields.filter(field => /^v1=[a-f0-9]{64}$/i.test(field))
  if (timestamps.length !== 1 || !/^t=\d+$/.test(timestamps[0]) || !signatures.length)
    throw new StripeSignatureError('malformed')

  const timestamp = timestamps[0].slice(2)
  if (!Number.isSafeInteger(Number(timestamp)) || !Number.isFinite(now) ||
      !Number.isFinite(toleranceSeconds) || Math.abs(now - Number(timestamp)) > toleranceSeconds)
    throw new StripeSignatureError('timestamp')

  const raw = typeof payload === 'string' ? encoder.encode(payload) : payload
  const prefix = encoder.encode(timestamp + '.')
  const message = new Uint8Array(prefix.length + raw.length)
  message.set(prefix)
  message.set(raw, prefix.length)
  const key = await crypto.subtle.importKey(
    'raw', encoder.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['verify'],
  )
  // WebCrypto performs the constant-time MAC comparison, including during key rotation.
  let valid = false
  for (const signature of signatures) {
    const bytes = Uint8Array.from(signature.slice(3).match(/../g)!, pair => parseInt(pair, 16))
    if (await crypto.subtle.verify('HMAC', key, bytes, message)) valid = true
  }
  if (!valid) throw new StripeSignatureError('signature')

  try {
    const event = JSON.parse(new TextDecoder('utf-8', { fatal: true, ignoreBOM: false }).decode(raw))
    if (typeof event?.id === 'string' && event.id && typeof event.type === 'string' && event.type)
      return event
  } catch {
    // Never include request data in errors.
  }
  throw new StripeSignatureError('event')
}
