# Global Payouts supplier payments

The static page at `/` runs entirely in memory. Use fictional data only. Refresh or reset to discard the session. The language follows `?lang=en` or `?lang=es`, then the browser language.

## Walkthrough

1. Select suppliers and enter amounts in local currency or USD. The USD input is principal. The debit includes both fees. The balance holds that entire debit while processing.
2. Open the German supplier’s onboarding form or add a supplier. Only the last four bank digits are kept. A suffix of `0001` simulates `no_account` before posting. With `0002` the bank returns a posted payment with `account_closed`. These suffixes are local fixtures, not Stripe sandbox instructions.
3. Alternatively choose Demo batch to finish pending sample onboarding with default details and fill all five payments. Send the batch and expand JSON to inspect each payment. Rejected items stay selected.
4. Payments normally post after five simulated seconds. India goes under review and posts after ten seconds. Returns follow posting by five seconds. Cancel while processing or toggle 4× playback. Posted means funds have left the account. Arrival estimates assume the next weekday, ignoring holidays and bank cutoffs.

Paid and fees count currently posted payments, with principal and fees separated. Failures, cancellations and returns restore the full debit in this simulation. The demo assumes unused US domestic allowance and no platform fee. See [standard pricing](https://docs.stripe.com/global-payouts/pricing). Rates are illustrative.

## Future server integration

The Worker serves assets, reports mode and verifies sandbox webhook signatures. The UI always simulates payments. Keep `worker/stripe-sandbox.ts` server-only and never expose secret bindings to the client.

- Confirm [Global Payouts eligibility](https://docs.stripe.com/global-payouts) and enable Treasury. US and UK entities have general availability. US cross-border payouts are in public preview. An EU entity, including Spain, needs private preview access.
- Create a Stripe sandbox. In Global Payouts choose **Get started**, then **Add funds → Sandbox shortcut**. Follow [Stripe’s testing guide](https://docs.stripe.com/global-payouts/testing). For restricted keys grant read access to Money Management Financial Accounts and write access to Recipient Configuration, Payout Methods, Outbound Payments and Payout Intents.
- In the sandbox Worker project run `wrangler secret put STRIPE_SECRET_KEY --env preview` and supply an sk_test_ or rk_test_ secret interactively. Never commit it. Set PAYOUTS_MODE to sandbox on the server and configure STRIPE_API_VERSION for the enabled preview (default `2025-09-30.preview`).
- Authenticate the caller, validate amounts and ownership, and construct payloads on the server. Pass the bindings to `request(env, { action: 'accounts' })` to list financial accounts. Use `recipient` with account data, then `link` with the account ID and recipient onboarding use case including refresh and return URLs. Redirect to the returned Stripe URL. Confirm requirements and capabilities server-side.
- Use `quote` and `payment` with server-validated v2 request data and `retrieve` with the payment ID. Implement idempotency, webhook deduplication and reconciliation before connecting a client. Validate request shapes against the enabled API version. Request construction and webhook verification are tested offline.
