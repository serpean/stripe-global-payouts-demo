# Security

Report vulnerabilities privately through [GitHub Security Advisories](https://github.com/serpean/stripe-global-payouts-demo/security/advisories/new). If private reporting is unavailable, use the contact link on [Sergio Pérez’s profile](https://github.com/serpean) to request a private channel. Include reproduction steps and impact with synthetic data. Keep sensitive details out of public issues.

Use fictional suppliers and Stripe sandbox keys only. Never commit credentials, signing secrets, real event bodies or bank details. Keep local secrets in ignored `.dev.vars` and remote secrets in Wrangler's preview secret store. Rotate any exposed secrets immediately.

The Worker accepts sandbox webhooks signed over the timestamp and exact request bytes with HMAC-SHA256. It checks a five-minute window in both directions, limits bodies to 1 MiB and retrieves related resources from fixed Stripe paths and logs only event type, event ID, resource ID and status. The timestamp window allows repeat deliveries. Deduplicate event IDs before adding any side effects. The browser cannot initiate Stripe requests.
