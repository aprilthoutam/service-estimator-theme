# Service Estimator & Dispatch Page (HubSpot CMS)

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
    ├── hero.module/                 HubL conditionals + repeater
    ├── service-estimator.module/    module.html/css/js + fields.json (core of the task)
    └── service-areas.module/        HubDB-backed coverage list + ZIP filter
tests/estimator-calc.test.js         Unit tests for quote math and area filter
data/service_areas.csv               HubDB seed data
docs/                                HubSpot setup checklist, Loom script
```

## Design decisions
- **Everything editable in the Page Editor:** services, prices, units, quantity limits, urgency multipliers/flat fees, trip fee, tax, copy and the form are `fields.json` fields. No hard-coded prices.
- **HubL + JS, no lock-in:** HubL renders the cards, a no-JS price table (progressive enhancement/SEO), and a JSON config. `calcQuote()` (pure function) powers the live quote and writes `plumbing_service_type`, `urgency_level` and `estimated_quote_amount` into the form's hidden fields on change and before submit.
- **Routing in the CRM, not the page:** the workflow branches on `urgency_level`, so ops can change routing without a deploy.
- **Accessible:** fieldsets/radios, visible focus, `aria-live` quote, reduced-motion, 44px+ targets.
- **Safe defaults:** emergency is blocked for ineligible services; quantity is clamped; empty HubDB/unset form show editor-friendly messages.

## Run / deploy
```bash
npm install
npm test                 # unit tests (node:test)
npx hs account auth      # paste a Personal Access Key when prompted
npm run upload           # uploads theme to Design Manager
```
CRM setup (properties, HubDB, form, pipeline, workflow): see [docs/HUBSPOT-SETUP.md](docs/HUBSPOT-SETUP.md).
