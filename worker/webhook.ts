import {
  request,
  validId,
  type Retrieve,
  type Bindings,
} from './stripe-sandbox'
import type { StripeEvent } from './stripe-signature'

const retrieve = new Map<string, Retrieve>([
  ['v2.money_management.payout_intent', 'retrievePayoutIntent'],
  ['v2.money_management.outbound_payment', 'retrieveOutboundPayment'],
  ['v2.core.account', 'retrieveAccount'],
] as const)

export async function handleEvent(
  event: StripeEvent,
  env: Bindings,
  fetcher = globalThis.fetch,
) {
  const related = event.related_object as
    { type?: string; id?: unknown } | undefined
  const action = related?.type && retrieve.get(related.type)
  if (!event.type.startsWith('v2.') || !action || !validId(related?.id))
    return Response.json({ received: true, handled: false })

  // Ignore the supplied URL. Only the adapter chooses a host and resource path.
  const id = related.id
  let resource: unknown
  try {
    resource = await request(env, { action, id }, fetcher)
  } catch {
    return Response.json({ error: 'resource_fetch_failed' }, { status: 502 })
  }
  const status = (resource as { status?: unknown })?.status
  console.info(
    JSON.stringify({
      type: event.type,
      event: event.id,
      resource: id,
      status: typeof status === 'string' ? status : null,
    }),
  )
  return Response.json({ received: true, handled: true })
}
