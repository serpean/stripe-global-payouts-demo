# stripe-global-payouts-demo

Northwind Supply Co., a fictional US company, pays suppliers in Mexico, the UK, India, the US and Germany from one Stripe financial account. Each supplier receives local currency (MXN, GBP, INR, USD or EUR). Explore onboarding, FX previews, fees, holds and bank returns in English or Spanish.

**The browser always simulates payments.** No Stripe account is needed. Choose **Demo batch**, review the five previews and send them. Switch to 4× playback or cancel a processing payment. Expand JSON to inspect the intent and latest attempt. Retry a failed or returned payment to create another attempt. Reset or refresh to clear the session. See the [walkthrough](docs/stripe-global-payouts.md) for failure and return fixtures.

## Screenshots

**Live preview (simulated mode):** https://stripe-global-payouts-demo-preview.sergi9p.workers.dev

![Dashboard](https://github.com/serpean/stripe-global-payouts-demo/blob/5b9d5f21c8336b82af9e43e36b96d2d4780456f2/screenshots/01-desktop-dashboard-en.png?raw=true)

![Batch with bank return](https://github.com/serpean/stripe-global-payouts-demo/blob/5b9d5f21c8336b82af9e43e36b96d2d4780456f2/screenshots/05-desktop-payments-returned-en.png?raw=true)

<img alt="Mobile, Spanish" src="https://github.com/serpean/stripe-global-payouts-demo/blob/5b9d5f21c8336b82af9e43e36b96d2d4780456f2/screenshots/04-mobile-pagos-es.png?raw=true" width="320">

## Architecture

One Cloudflare Worker project serves the static Astro UI and handles API requests. The pure TypeScript engine uses integer minor units and an injected clock. Its event feed stays in browser memory. Verified Stripe deliveries go only to the Worker log.

```mermaid
flowchart LR
  Browser -->|GET /| Assets[Workers Assets · Astro]
  Browser <--> Engine[In-memory TypeScript simulation]
  Health[GET /api/health] --> Worker
  Stripe[Stripe sandbox] -->|POST /api/webhooks/stripe| Worker
  Worker -->|fallback| Assets
  Worker -->|retrieve related resource| Stripe
  Worker -->|event type, IDs and status| Logs
```

| Demo concept | Stripe API |
| --- | --- |
| Supplier | `v2.core.account` with `configuration.recipient` and local bank capability |
| Hosted onboarding | `POST /v2/core/account_links` with recipient account onboarding |
| USD balance and holds | `v2.money_management.financial_account` with available and outbound pending balances |
| Preview and confirmation | `v2.money_management.payout_intent` estimates fees, FX lock, debit and credit. Manual confirmation moves it from `requires_action` through `pending` to `processing`. |
| Attempt | `latest_payout.outbound_payment` identifies a `v2.money_management.outbound_payment`. It starts in `processing` and can become `posted`, `failed` or `canceled`. A posted attempt can become `returned`. |
| Events | Thin `v2.core.event` notifications identify the intent, attempt or recipient to retrieve. |

The adapter defaults to `Stripe-Version: 2026-10-28.endive`, overridable with `STRIPE_API_VERSION`. Stripe recommends [Payout Intents](https://docs.stripe.com/global-payouts/send-money) for US and UK senders. Direct OutboundPayment creation exists and takes no quote ID. UK cross-border payouts require Payout Intents. Direct creation can return `outbound_payment_requires_intent` when fees or FX need review.

## What is simplified

- The browser previews both sides locally while you type. Send creates and confirms a manual intent in one click. Stripe uses `POST /v2/money_management/payout_intents` with `confirmation_method: manual` for review before confirmation.
- The demo rejects insufficient funds at confirmation. Stripe can instead fail the attempt with `insufficient_funds`.
- Illustrative FX rates are fixed and each lock lasts five minutes.
- The demo omits scheduled payouts, Confirmation of Payee, Verification of Payee and `payout_method_options.preferred_networks`.

## Events

Money Management v2 objects emit **thin events only**. Snapshot deliveries are unsupported. In **Workbench > Event destinations**, select **Your account** and payload style **Thin**. For a deployed preview Worker, use `https://<worker-host>/api/webhooks/stripe` and store the destination’s own signing secret in the Worker.

The unversioned payload includes `id`, `type`, `created` and `related_object {id, type, url}`. It carries no object state. Retrieve the resource or the versioned event (`GET /v2/core/events/:id`) to read state.

- `v2.money_management.payout_intent.{created,pending,processing,requires_action,posted,canceled,updated}`
- `v2.money_management.outbound_payment.{created,updated,under_review,posted,failed,canceled,returned}`
- `v2.core.account[requirements].updated`

Handle intent `requires_action`, `posted` and `canceled`, plus attempt `under_review` for holds. Failed or returned attempts put the intent back in `requires_action`. Inspect `next_action.handle_failure.failure_reason` before retrying or canceling. Stripe does not retry automatically.

## Idempotency

Every adapter POST requires an `idempotencyKey` of 1–255 printable ASCII characters. GET requests omit it. Use `idempotencyKey('payout-intent', 'create', batchId, recipientId)` for one creation per supplier per batch. Reuse the key for transport retries of the same operation. Stripe’s window is 30 days. Changing parameters on a retry returns a 409 idempotency error. Give each intentional new attempt a distinct logical key.

## Run locally

Use Node 22.12 or later in the 22 series.

```sh
nvm use
npm ci
npm run dev
```

Open http://localhost:4321/ with optional `?lang=es` or `?lang=en`. For the built site and Worker together, run `npm run dev:worker` and open http://localhost:8787/. Check `/api/health` for the effective server mode. Run `npm run verify` for diagnostics, type checks, tests and a static build.

## Enable sandbox webhooks

1. Enable Global Payouts in a [sandbox](https://docs.stripe.com/global-payouts/testing). Use **Add funds → Sandbox shortcut** for test funds.
2. Copy `.env.example` to `.dev.vars`. Set `PAYOUTS_MODE=sandbox` and supply a test `STRIPE_SECRET_KEY` with read access to the related accounts, Payout Intents and Outbound Payments.
3. Start the [Stripe CLI listener](https://docs.stripe.com/cli/listen) against that sandbox.

```sh
stripe listen --forward-to localhost:8787/api/webhooks/stripe --events v2.money_management.payout_intent.requires_action,v2.money_management.payout_intent.posted,v2.money_management.payout_intent.canceled,v2.money_management.outbound_payment.under_review,v2.money_management.outbound_payment.posted,v2.money_management.outbound_payment.failed,v2.money_management.outbound_payment.returned
```

Alternatively, forward all thin events with `stripe listen --forward-to localhost:8787/api/webhooks/stripe --all-thin`. For this thin endpoint, `--forward-to` requires `--events` or `--all-thin`. The CLI does not support `*` wildcards or sending snapshot and thin events to the same URL. The flags `--forward-thin-to` and `--thin-events` are deprecated.

Copy the CLI’s printed `whsec_` signing secret into `STRIPE_WEBHOOK_SECRET` in `.dev.vars` and restart `npm run dev:worker`. Never commit the signing secret.

Health checks the test key format locally. Webhook POSTs return 404 in simulated mode, 503 without a signing secret, 413 above 1 MiB and 400 on signature failure. The Worker retrieves recognized resources using fixed paths and validated IDs, ignoring the supplied URL. It logs only event type, event ID, resource ID and status. Retrieval failures return 502 so Stripe retries. Unsupported signed events return 200 with `handled: false`.

## Deploy a preview

After authenticating Wrangler with Cloudflare, run `npm run deploy:preview`. This builds and deploys `stripe-global-payouts-demo-preview` to workers.dev in simulated mode. To enable sandbox there, set the preview mode variable to sandbox, register the preview webhook URL in Stripe and store its endpoint signing secret and test key interactively.

```sh
npx wrangler secret put STRIPE_SECRET_KEY --env preview
npx wrangler secret put STRIPE_WEBHOOK_SECRET --env preview
npm run deploy:preview
```

## Security and pricing

Never commit secrets or enter real supplier data. The Worker verifies Stripe signatures over raw bodies up to 1 MiB with a five-minute tolerance. See [SECURITY.md](SECURITY.md).

The simulation models [public standard pricing](https://docs.stripe.com/global-payouts/pricing) with illustrative exchange rates. It assumes unused domestic ACH allowance and no platform fee. Local cross-border fees are EUR 0.50 for SEPA, GBP 0.50 for FPS and USD 2.50 for the other demo rails. SWIFT costs USD 25 in the model. FX is 0.5% for the supported currency pairs except INR at 1%, with no FX fee for USD to USD. Actual fees and delivery times vary. This independent demo is unaffiliated with Stripe.

## Author and license

Sergio Pérez ([@serpean](https://github.com/serpean)), Stripe-certified implementation architect and author of the [Stripe SAP Commerce connector](https://github.com/serpean/stripe-sap-commerce-connector). Licensed under [MIT](LICENSE).

## En español

Una empresa ficticia paga a proveedores de México, Reino Unido, India, Estados Unidos y Alemania en moneda local desde una sola cuenta financiera de Stripe. Ejecuta `npm run dev` y abre http://localhost:4321/?lang=es. Prueba **Lote de ejemplo**, revisa las comisiones y sigue los eventos de cada pago.

La interfaz siempre funciona en modo simulado y no mueve dinero. El Worker puede verificar webhooks de un sandbox. Usa solo datos ficticios y claves de prueba. Consulta las [notas sobre Stripe](docs/stripe-research.md) para conocer los objetos, las tarifas y los requisitos de acceso.
