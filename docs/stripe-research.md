# Stripe Global Payouts — resumen para la demo

Investigado el 15 dic 2026 en docs.stripe.com.

## Qué es
- Pagos a terceros (proveedores, sellers, contratistas) en más de 100 mercados desde un **FinancialAccount** de Stripe (Treasury / money management v2). Rails: banca local (ACH, SEPA, FPS, etc.), Fedwire, SWIFT, tarjetas de débito y wallets cripto. https://docs.stripe.com/global-payouts
- Pensado para empresas que ya tienen las licencias para mover dinero y quieren solo payouts (si no, Connect).

## Disponibilidad
- **GA para empresas en Estados Unidos y Reino Unido.** Los pagos transfronterizos para emisores de EE. UU. están en *public preview*. https://docs.stripe.com/global-payouts , https://docs.stripe.com/changelog/basil/2025-04-30/adds-support-for-global-payouts
- **España (y resto de la UE, Australia…) solo en *private preview*: hay que solicitar acceso.**
- Requiere Treasury activado en la cuenta.

## Objetos y API (v2)
- **Recipient** = `v2.core.account` (Accounts v2) con `configuration.recipient` y capacidades como `configuration.recipient.capabilities.bank_accounts.local` / `.wire` / `cards` / `crypto_wallets`. https://docs.stripe.com/global-payouts/api-recipient-creation
- **Onboarding alojado por Stripe**: sí existe. Account Links v2 (`POST /v2/core/account_links`, use_case de onboarding para la configuración `recipient`) genera un enlace a un formulario co-brandeado y localizado; en Dashboard es "Pay via email". El enlace caduca a los 3 días, tras abrirse dos veces o al completarse. "Pay via email" no admite cross-border ni está disponible en la UE. https://docs.stripe.com/global-payouts/stripe-hosted-recipient-creation
- **Payout methods**: cuentas bancarias (`usba_…`, etc.), tarjetas, wallets; se crean con Outbound Setup Intents. Webhook `v2.core.account[requirements].updated`.
- **FinancialAccount** `v2.money_management.financial_account` (`fa_…`): `status` open/pending/closed, `type` storage, `balance.available` / `inbound_pending` / `outbound_pending` por divisa. https://docs.stripe.com/api/v2/money-management/financial-accounts
- **OutboundPaymentQuote** `POST /v2/money_management/outbound_payment_quotes`: `estimated_fees[]`, `fx_quote` (tipo y bloqueo), `from`, `to`, `delivery_options`. https://docs.stripe.com/api/v2/money-management/outbound-payments-quotes?api-version=2025-09-30.preview
- **OutboundPayment** `v2.money_management.outbound_payment` (`obp_…`): `amount`, `from.financial_account` + `from.debited`, `to.recipient` + `to.payout_method` + `to.credited`, `delivery_options.bank_account` (automatic/standard/local/wire), `statement_descriptor`, `cancelable`, `expected_arrival_date`, `status_transitions`, `status_details`, `trace_id`, `receipt_url`, `outbound_payment_quote`. Endpoints create/retrieve/list/cancel. https://docs.stripe.com/api/v2/money-management/outbound-payments
- **Estados de OutboundPayment**: `processing` (inicial; fondos retenidos; puede estar `under_review`) → `posted` (salió de la cuenta) | `failed` | `canceled` (antes de posted) | `returned` (llegó a posted pero el banco lo devolvió, típico 2–3 días hábiles). No existen `pending` ni `paid` en OutboundPayment.
- **PayoutIntent** (programados/lote en Dashboard): `pending` → `processing` → `posted` / `canceled`, más `requires_action`. https://docs.stripe.com/global-payouts/manage-payouts
- Confirmation of Payee (GBP→UK) y Verification of Payee (SEPA, private preview) antes de enviar. https://docs.stripe.com/global-payouts/send-money

## Comisiones (tarifa estándar) — https://docs.stripe.com/global-payouts/pricing
- Por payout transfronterizo por rail local: SEPA 0,50 EUR; FPS 0,50 GBP; BECS 0,50 AUD; EFT 0,50 CAD; resto de países por rail local 2,50 USD. SWIFT 25 USD.
- Domésticos: según país, con una franquicia (allowance).
- FX: 0,50 % para AUD, CAD, CHF, EUR, GBP, HKD, JPY, NZD, SGD, USD, DKK, NOK, SEK, AED, CZK, HUF, MXN, PLN, RON, ZAR; 1,00 % para el resto (p. ej. INR). Se aplica el mayor de las dos divisas.
- Platform fee solo por encima de 1M USD/mes.

## Sandbox — https://docs.stripe.com/global-payouts/testing
- Funciona con la clave secreta de un sandbox (`sk_test_…`). En el sandbox: Global Payouts → Get started. Financiar con "Add funds" → Sandbox shortcut, o test helpers.
- Permisos de clave restringida: Recipient Configuration: Write; Money Management Financial Accounts: Read; Payout Methods: Write; Outbound Payments: Write; Payout Intents: Write.
- Cuentas de prueba: p. ej. UK sort code 108800 / 00012345 (CoP match); IBANs de prueba que fallan con `no_account`, `account_closed`, etc.
- Las APIs v2 usan versión `*.preview` en la cabecera Stripe-Version para algunas partes (quotes).

