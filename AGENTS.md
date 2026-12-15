# Contributing to the demo

Use Node 22 (.nvmrc, at least 22.12), npm, Astro 7, strict TypeScript, Vitest and Cloudflare Workers with Wrangler.

- `npm ci` installs locked dependencies.
- `npm run dev` runs Astro. `npm run dev:worker` builds and serves the Worker and assets.
- `npm run build` outputs static files in dist.
- `npm run check` runs Astro diagnostics. `npm run lint` type-checks both TypeScript projects.
- `npm test` runs Vitest. `npm run verify` runs check, lint, tests and build.
- GitHub Actions CI (`.github/workflows/ci.yml`) runs on pull requests and on pushes to main. It installs with `npm ci`, then runs the same checks as `npm run verify` (check, lint, Vitest and build) on Node 22 in simulated mode, with no secrets or Stripe keys.

The home page is in src/pages, with its shell in src/layouts, browser logic in src/scripts and themes in src/styles. Keep src/lib/payouts pure and deterministic with injected time. Keep tests next to their modules. Preserve Stripe OutboundPayment names `processing`, `posted`, `failed`, `canceled`, `returned`. Update both languages together.

Worker routes, signature checks and server-only sandbox requests live in worker. Keep public/_headers aligned with worker/index.ts. Consult docs for the walkthrough and research.

Never commit secrets. Only track .env.example with empty credential fields. Use test keys and fictional data only. Never deploy to production or add custom domains or routes.
