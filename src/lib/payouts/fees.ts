import type { PayoutMethod } from './types'
import { convert } from './fx'
// Assume remaining domestic allowance: https://docs.stripe.com/global-payouts/pricing
export const DOMESTIC_ACH_CENTS = 0
export function payoutFee(rail: PayoutMethod['rail']) {
  switch (rail) {
    case 'ACH':
      return DOMESTIC_ACH_CENTS
    case 'SEPA':
      return convert(50, 'EUR', 'USD')
    case 'FPS':
      return convert(50, 'GBP', 'USD')
    case 'SWIFT':
      return 2500
    default:
      return 250
  }
}
