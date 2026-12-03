# FlowFix Plumbing – Service Estimator & Dispatch Page (HubSpot CMS)

A mobile-first landing page on a custom coded CMS theme. Visitors pick a service and urgency, see an instant quote, and submit a HubSpot form that writes custom CRM properties, creates a Deal and routes Emergency vs. Standard leads through a branching workflow.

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
tests/estimator-calc.test.js         Unit tests for quote math and area filter
data/service_areas.csv               HubDB seed data
docs/                                HubSpot setup checklist, Loom script
```

## Design decisions
- **Customer journey layout:** numbered rail (1 Select Service, 2 Choose Urgency, 3 Review Quote, 4 Book Your Service) on desktop; on phones each step collapses to a compact header with swipe-free 2-column tiles, a slim 'Need something else?' banner and a sticky quote bar.
- **Calculator first:** the hero's live preview, the header CTA ("Get instant quote") and the stepper all push visitors into the estimator; a sticky quote bar follows them on mobile.
- **Forms API, not the embed:** the HubSpot embed renders in a cross-origin iframe, so the page can't write the computed quote into hidden CRM fields (this produced empty Deal amounts and wrong routing in testing). `buildSubmissionPayload()` posts `plumbing_service_type`, `urgency_level`, `estimated_quote_amount` to the same HubSpot form via `api.hsforms.com`, so submissions stay attributed to the form and still trigger the workflow.
- **Workflow re-enrollment is ON:** a returning customer who books again must get a new Deal.
- **Everything editable in the Page Editor:** services, prices, units, quantity limits, urgency multipliers/flat fees, trip fee, tax, copy and the form are `fields.json` fields. No hard-coded prices.
- **HubL + JS, no lock-in:** HubL renders the cards, a no-JS price table (progressive enhancement/SEO), and a JSON config. `calcQuote()` (pure function) powers the live quote; `buildSubmissionPayload()` sends the result with the lead to HubSpot.
- **Routing in the CRM, not the page:** the workflow branches on `urgency_level`, so ops can change routing without a deploy.
- **Accessible:** fieldsets/radios, visible focus, `aria-live` quote, reduced-motion, 44px+ targets.
- **Safe defaults:** emergency is blocked for ineligible services; quantity is clamped; empty HubDB/unset form show editor-friendly messages.

## Known limitations and next steps
- **Quote is computed client-side.** A workflow "Needs review" branch now catches amounts outside the legitimate range for the urgency (thresholds derived from `quoteBounds()`, tested) and emails instead of creating a Deal. An attacker can still choose any amount inside the valid range, so the production fix remains server-side recomputation (serverless function) before creating the Deal.
- **Routing trusts the submitted `urgency_level`**, bounded by the same range check.
- **Workflow is minimal:** Emergency leads now trigger an internal email alert plus a High-priority call task, but there is no owner assignment, Slack alert or customer confirmation email.
- **Native form embed not used** (see "Forms API, not the embed"). A toggleable embed fallback could be added.
- **No automated Lighthouse or screen-reader audit** has been run; responsiveness was checked manually at 390px and desktop.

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
