# Global Payouts supplier payments

The static page at `/` runs entirely in memory. Use fictional data only. Refresh or reset to discard the session. The language follows `?lang=en` or `?lang=es`, then the browser language.

## Walkthrough

1. Select suppliers and enter amounts in local currency or USD. The USD input is principal. The debit includes both fees. The balance holds that entire debit while processing.
2. Open the German supplier’s onboarding form or add a supplier. The example.invalid link is fictional. Only the last four bank digits are kept. A suffix of `0001` simulates `no_account` before posting. With `0002` the bank returns a posted payment with `account_closed`. These suffixes are local fixtures, not Stripe sandbox instructions.
3. Alternatively choose Demo batch to finish pending sample onboarding with default details and fill all five payments. Send the batch and expand JSON to inspect each PayoutIntent and its latest OutboundPayment. Rejected items stay selected.
4. The UK and Germany post after 4 simulated seconds, the US after 4.5 and Mexico after 5. India goes under review at 2.5 seconds and posts at 5.5. Returns follow posting by 6 seconds. Cancel while the attempt is cancelable or toggle 4× playback. Posted means funds have left the account. Arrival estimates assume the next weekday.
5. Compare the attempt badge with the intent status below it. A failure or return restores the debit and puts the intent back in `requires_action`. **Retry** refreshes an expired lock and confirms the same intent again. The new attempt has its own ID. The same fictional bank suffix triggers the same outcome.

Paid and fees include currently posted intents only. In flight counts processing intents. Cancellation releases the hold. Rates are illustrative.

## Sandbox adapter

The browser always simulates payments. The Worker defaults to `2026-10-28.endive` unless overridden by `STRIPE_API_VERSION`. Keep test keys server-side. Authenticate callers and validate amounts and ownership before exposing any writes. Use a stable logical `idempotencyKey` for each POST.

- List balances with `accounts`. Use `recipient` and `link` for onboarding, then `retrieveAccount` to check requirements and capabilities.
- Use `payoutIntent` with manual confirmation. Review the estimates and call `confirmPayoutIntent`. If Stripe returns `payout_intent_fx_quote_expired`, call `refreshFxQuote`, review and confirm again.
- Follow `retrievePayoutIntent` and `retrieveOutboundPayment` for current state. Use `cancelPayoutIntent` before processing or while the latest attempt is cancelable.

## Thin events

```sh
stripe listen --forward-to localhost:8787/api/webhooks/stripe --events v2.money_management.payout_intent.requires_action,v2.money_management.payout_intent.posted,v2.money_management.payout_intent.canceled,v2.money_management.outbound_payment.under_review,v2.money_management.outbound_payment.posted,v2.money_management.outbound_payment.failed,v2.money_management.outbound_payment.returned
```

Alternatively, forward all thin events with `stripe listen --forward-to localhost:8787/api/webhooks/stripe --all-thin`. For this thin endpoint, `--forward-to` requires `--events` or `--all-thin`. The CLI does not support `*` wildcards or sending snapshot and thin events to the same URL. The flags `--forward-thin-to` and `--thin-events` are deprecated.

Use the CLI’s printed `whsec_` secret for `STRIPE_WEBHOOK_SECRET` in ignored `.dev.vars`. For a deployed Worker, configure **Workbench > Event destinations > Your account** with **Thin** payloads at `https://<worker-host>/api/webhooks/stripe` and use the destination secret. The Worker verifies signatures and retrieves current state. Deduplicate event IDs before adding side effects. See the [sandbox setup](../README.md#enable-sandbox-webhooks).
