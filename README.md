# stripe-global-payouts-demo

Northwind Supply Co., a fictional US company, pays suppliers in Mexico, the UK, India, the US and Germany from one Stripe financial account. Each supplier receives local currency (MXN, GBP, INR, USD or EUR). Explore onboarding, FX quotes, fees, holds and bank returns in English or Spanish.

**The browser always simulates payments.** No Stripe account is needed. Choose **Demo batch**, review the five quotes and send them. Switch to 4× playback or cancel a processing payment. Expand JSON to inspect its transitions. Reset or refresh to clear the session. See the [walkthrough](docs/stripe-global-payouts.md) for failure and return fixtures.

## Screenshots

**Live preview (simulated mode):** https://stripe-global-payouts-demo-preview.sergi9p.workers.dev

![Dashboard](https://github.com/serpean/stripe-global-payouts-demo/blob/a41ff99b31fb28501708b48d0f279f6112ab9815/screenshots/01-desktop-dashboard-en.png?raw=true)

![Batch with bank return](https://github.com/serpean/stripe-global-payouts-demo/blob/a41ff99b31fb28501708b48d0f279f6112ab9815/screenshots/05-desktop-payments-returned-en.png?raw=true)

<img alt="Mobile, Spanish" src="https://github.com/serpean/stripe-global-payouts-demo/blob/a41ff99b31fb28501708b48d0f279f6112ab9815/screenshots/04-mobile-pagos-es.png?raw=true" width="320">

## Architecture

One Cloudflare Worker project serves the static Astro UI and handles API requests. The pure TypeScript engine uses integer minor units and an injected clock. Its event feed stays in browser memory. Verified Stripe deliveries go only to the Worker log.

```mermaid
flowchart LR
  Browser -->|GET /| Assets[Workers Assets · Astro]
  Browser <--> Engine[In-memory TypeScript simulation]
  Health[GET /api/health] --> Worker
  Stripe[Stripe sandbox] -->|POST /api/webhooks/stripe| Worker
  Worker -->|fallback| Assets
  Worker -->|verified type and ID| Logs
```

| Demo concept | Stripe API |
| --- | --- |
| Supplier | `v2.core.account` with `configuration.recipient` and local bank capability |
| Hosted onboarding | `POST /v2/core/account_links` with recipient account onboarding |
| USD balance and holds | `v2.money_management.financial_account` with available and outbound pending balances |
| FX lock and estimated fees | `v2.money_management.outbound_payment_quote` |
| Transfer | `v2.money_management.outbound_payment` moves from `processing` to `posted`, `failed` or `canceled`. A posted payment can become `returned`. Under review is a processing detail. |
| Events | Thin `v2.money_management.outbound_payment.*` and `v2.core.account[requirements].updated` events, plus snapshot deliveries at the webhook endpoint |

## Run locally

Use Node 22.12 or later in the 22 series.

```sh
nvm use
npm ci
npm run dev
```

Open http://localhost:4321/ with optional `?lang=es` or `?lang=en`. For the built site and Worker together, run `npm run dev:worker` and open http://localhost:8787/. Check `/api/health` for the effective server mode. Run `npm run verify` for diagnostics, type checks, tests and a static build.

## Enable sandbox webhooks

According to the [research notes](docs/stripe-research.md), [Global Payouts](https://docs.stripe.com/global-payouts) is generally available to US and UK businesses, with US cross-border payouts in public preview. Elsewhere, including Spain and the EU, request private preview access. Confirm eligibility and enable Treasury.

1. Create a [sandbox](https://docs.stripe.com/global-payouts/testing), open Global Payouts and click **Get started**. Use **Add funds → Sandbox shortcut** for test funds.
2. Use a test secret key or a restricted sandbox key. For the prepared API calls grant **Read** on Money Management Financial Accounts and **Write** on Recipient Configuration, Payout Methods, Outbound Payments and Payout Intents.
3. Start one Stripe CLI listener against the sandbox. For snapshot events use

   ```sh
   stripe listen --forward-to localhost:8787/api/webhooks/stripe
   ```

   For thin events, if supported by your CLI version and account, use

   ```sh
   stripe listen --forward-thin-to localhost:8787/api/webhooks/stripe --thin-events "v2.money_management.outbound_payment.*"
   ```

4. Copy `.env.example` to `.dev.vars`. Set `PAYOUTS_MODE=sandbox`, fill `STRIPE_SECRET_KEY` and use the active listener’s signing secret for `STRIPE_WEBHOOK_SECRET`. Set `STRIPE_API_VERSION` if needed (default `2025-09-30.preview`). Restart `npm run dev:worker`.

Health reports sandbox only with an `sk_test_` or `rk_test_` formatted key. It does no remote validation. Simulated webhooks return 404. A missing signing secret in sandbox returns 503. Valid deliveries return 200 with `{"received":true}`.

**Next step** — connect authenticated server endpoints to the request builder in `worker/stripe-sandbox.ts`. Validate account ownership, amounts and API version, implement idempotency and reconcile deduplicated events before connecting the UI.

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
