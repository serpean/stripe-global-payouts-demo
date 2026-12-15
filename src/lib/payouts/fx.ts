import type { Currency, Money } from './types'
// Hundredths of local currency per USD. Illustrative only.
const rates = { USD: 100, EUR: 92, GBP: 79, MXN: 1710, INR: 8420 }
export const rate = (c: Currency) => rates[c] / 100
export const convert = (value: number, from: Currency, to: Currency) =>
  Math.round((value * rates[to]) / rates[from])
export const fxBps = (a: Currency, b: Currency) =>
  a === b ? 0 : a === 'INR' || b === 'INR' ? 100 : 50
export const money = (value: number, c: Currency = 'USD'): Money => ({
  value,
  currency: c.toLowerCase() as Money['currency'],
})
