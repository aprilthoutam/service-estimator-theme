# FlowFix Plumbing – Service Estimator & Dispatch Page (HubSpot CMS)

A mobile-first landing page on a custom coded CMS theme. Visitors pick a service and urgency, see an instant quote, and submit a HubSpot form that writes custom CRM properties, creates a Deal and routes Emergency vs. Standard leads through a branching workflow.

**Live page:** https://248240871.hs-sites-na2.com/get-a-quote

```
service-estimator-theme/
├── theme.json, fields.json          Theme settings (brand colors, font, company, phone)
├── css/main.css, js/main.js         Tokens from theme fields; mobile-first
├── templates/
│   ├── layouts/base.html            SEO meta, JSON-LD (Plumber), skip link
│   ├── partials/{header,footer}.html
│   └── service-estimator-landing.html   Coded page template (modules placed explicitly)
└── modules/
    ├── hero.module/                 Calculator-first hero: live cycling quote preview, 3D scene, count-up stats
    ├── how-it-works.module/         Process steps
    ├── trust-bar.module/            Licensed & Insured · 5-star · Same-day badges
    ├── service-estimator.module/    4-step customer journey: Select Service > Choose Urgency > Review Quote > Book (core of the task)
    └── service-areas.module/        HubDB-backed coverage list + ZIP filter
worker/                              Cloudflare Worker: Turnstile verification + Forms API gateway
tests/estimator-calc.test.js         Unit tests for quote math and area filter
data/service_areas.csv               HubDB seed data
docs/                                HubSpot setup checklist
```

## Design decisions
- **Customer journey layout:** numbered rail (1 Select Service, 2 Choose Urgency, 3 Review Quote, 4 Book Your Service) on desktop; on phones each step collapses to a compact header with swipe-free 2-column tiles, a slim 'Need something else?' banner and a sticky quote bar.
- **Service area + emergency availability (HubDB):** the estimator reads the same `service_areas` HubDB table as the coverage section. Customers pick an area or type a ZIP; Emergency is disabled (and auto-reset) where the row has `emergency_available = false`, with the area's typical response time shown where it is. The gateway Worker re-checks the rule server-side and records the area on the contact (`service_area`). Edit the table in HubDB; no deploy needed.
- **Calculator first:** the hero's live preview, the header CTA ("Get instant quote") and the stepper all push visitors into the estimator; a sticky quote bar follows them on mobile.
- **Forms API, not the embed:** the HubSpot embed renders in a cross-origin iframe, so the page can't write the computed quote into hidden CRM fields (this produced empty Deal amounts and wrong routing in testing). `buildSubmissionPayload()` posts `plumbing_service_type`, `urgency_level`, `estimated_quote_amount` to the same HubSpot form via `api.hsforms.com`, so submissions stay attributed to the form and still trigger the workflow.
- **Workflow re-enrollment is ON:** a returning customer who books again must get a new Deal.
- **Everything editable in the Page Editor:** services, prices, units, quantity limits, urgency multipliers/flat fees, trip fee, tax, copy and the form are `fields.json` fields. No hard-coded prices.
- **HubL + JS, no lock-in:** HubL renders the cards, a no-JS price table (progressive enhancement/SEO), and a JSON config. `calcQuote()` (pure function) powers the live quote; `buildSubmissionPayload()` sends the result with the lead to HubSpot.
- **Routing in the CRM, not the page:** the workflow branches on `urgency_level`, so ops can change routing without a deploy.
- **Accessible:** fieldsets/radios, visible focus, `aria-live` quote, reduced-motion, 44px+ targets.
- **Safe defaults:** emergency is blocked for ineligible services; quantity is clamped; empty HubDB/unset form show editor-friendly messages.

## Spam protection (Cloudflare Turnstile)
Bots are stopped by a small gateway (`worker/`, a Cloudflare Worker): the page sends the lead plus a Turnstile token to the Worker, which verifies the token with Cloudflare and only then forwards an allow-listed payload to the HubSpot Forms API. It also restricts calls to the page's origin and **recomputes the price server-side**: the Worker reads the page's published price list (the same JSON the browser uses, so editor changes apply), prices the selected service and urgency, and overwrites the quote fields before anything reaches HubSpot, so a tampered amount is discarded. The gateway is optional: with the module field **Lead gateway URL** empty the page submits directly to HubSpot, as before.

Deploy once (the secret is entered at a prompt, never stored in the repo):
```bash
cd worker
npx wrangler login
npx wrangler secret put TURNSTILE_SECRET
npx wrangler deploy
```
Current deployment: `https://flowfix-lead.jaganthoutam.workers.dev`. To redeploy elsewhere, set `PRICING_URL` and `ALLOWED_ORIGINS` in `worker/wrangler.toml`, then paste the printed `https://flowfix-lead.<account>.workers.dev` URL into the Service Estimator module's **Lead gateway URL** field in the page editor (the site key is public and prefilled) and republish. Tests: `tests/lead-gateway.test.js`.

## Run / deploy
```bash
npm install
npm test                 # unit tests (node:test)
npx hs account auth      # paste a Personal Access Key when prompted
npm run upload           # uploads theme to Design Manager
```
### CI/CD (GitHub Actions)
`.github/workflows/ci.yml` runs the tests on every push and PR. On pushes to `main` (after tests pass) it uploads the theme with `hs cms upload --use-env`, using the `hubspot-sandbox` environment. One-time setup, run in your own terminal so the token never passes through chat or shell history:
```bash
gh secret set HUBSPOT_ACCOUNT_ID --env hubspot-sandbox --repo aprilthoutam/service-estimator-theme
gh secret set HUBSPOT_PERSONAL_ACCESS_KEY --env hubspot-sandbox --repo aprilthoutam/service-estimator-theme
```
`gh` prompts for each value (paste the HubSpot Personal Access Key from Settings > Development > Keys). Note: an upload updates the theme files but a changed page template still needs the page re-published once from the editor.

CRM setup (properties, HubDB, form, pipeline, workflow): see [docs/HUBSPOT-SETUP.md](docs/HUBSPOT-SETUP.md).

## Notice

This project was developed specifically for the HubSpot Full Stack Developer technical assessment.

The source code is provided for recruitment and technical evaluation purposes only. Commercial use, redistribution or production deployment requires prior written permission, subject to any separately agreed assessment terms.

All company branding, customer records and service data used in this project are fictional and intended for demonstration purposes.
