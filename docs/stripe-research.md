# Stripe Global Payouts para proveedores

Notas del 15 de diciembre de 2026. La cabecera `Stripe-Version` usa [2026-10-28.endive](https://docs.stripe.com/changelog/endive/2026-10-28/outbound-flows-api-support) por defecto. Se puede cambiar con `STRIPE_API_VERSION`.

## Alta y saldo

Northwind Supply Co. paga a sus proveedores desde una cuenta financiera en USD. La simulación separa el saldo disponible (`available`) de los fondos retenidos (`outbound_pending`).

El proveedor es una [cuenta v2](https://docs.stripe.com/changelog/endive/2026-10-28/global-payouts-capabilities-accounts-api-v2) con `configuration.recipient.capabilities.bank_accounts.local`. Stripe usa `defaults.payout_methods` por divisa. Para el alta alojada, `POST /v2/core/account_links` usa `account_onboarding` con `configurations: ['recipient']`. El enlace caduca a los tres días o tras dos aperturas. El enlace de la demo es ficticio.

## PayoutIntent e intentos de pago

Stripe recomienda [Payout Intents](https://docs.stripe.com/global-payouts/send-money) para empresas de EE. UU. y Reino Unido. Los pagos transfronterizos desde Reino Unido requieren este flujo. La creación directa de un OutboundPayment no admite un identificador de cotización y puede devolver `outbound_payment_requires_intent`.

1. Crear un [PayoutIntent](https://docs.stripe.com/api/v2/money-management/payout-intents) con `POST /v2/money_management/payout_intents`, `amount`, `from`, `to` y `confirmation_method: manual`. En `requires_action`, revisar `estimated_fees`, `fx_quote` y los importes estimados de cargo y abono. La demo calcula ambos importes localmente.
2. Confirmar con `POST /v2/money_management/payout_intents/:id/confirm`. Si caduca el cambio, usar `refresh_fx_quote`, revisar y volver a confirmar. El estado pasa por `pending` y `processing` hasta `posted`. Se puede cancelar antes de iniciar el pago o mientras el intento admita cancelación.
3. Cada intento genera un OutboundPayment distinto. `latest_payout.outbound_payment` identifica el último. Sus estados son `processing`, `posted`, `failed`, `canceled` y `returned`. Durante una revisión sigue en `processing` con el motivo `under_review`.
4. Un fallo o una devolución deja el PayoutIntent en `requires_action`. Consultar `next_action.handle_failure.failure_reason`, corregir los datos si procede y confirmar de nuevo o cancelar. Stripe no reintenta el pago automáticamente.

## Eventos thin

Money Management v2 solo emite [eventos thin](https://docs.stripe.com/event-destinations). El aviso no tiene versión ni contiene el estado del objeto. Tras verificar la firma, consultar el recurso identificado por `related_object` o el evento con versión en `GET /v2/core/events/:id`.

Procesar `requires_action`, `posted` y `canceled` del PayoutIntent, `under_review` del OutboundPayment y `v2.core.account[requirements].updated` para el alta. La [guía de pruebas](stripe-global-payouts.md#thin-events) incluye el comando de la CLI y la configuración del destino.

## Tarifas de la simulación

El modelo aplica las [tarifas estándar](https://docs.stripe.com/global-payouts/pricing) de 0,50 EUR para SEPA, 0,50 GBP para FPS y 2,50 USD para SPEI e IMPS. Supone que queda franquicia para ACH. La comisión de cambio es del 0,5 % salvo para INR (1 %) y pagos sin cambio de divisa (0 %).
