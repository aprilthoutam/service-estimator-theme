# HubSpot setup checklist (dev sandbox)

Internal option values matter: the module writes the **internal value** of each option into the hidden form fields.

## 1. CRM properties (Settings > Properties)
Group: **Plumbing Estimate**

| Object | Label | Internal name | Type | Options (internal value) |
|---|---|---|---|---|
| Contact | Plumbing Service Type | `plumbing_service_type` | Dropdown select | drain_cleaning, leak_repair, water_heater, fixture_repair, burst_pipe |
| Contact | Urgency Level | `urgency_level` | Dropdown select | standard, same_day, emergency |
| Contact | Estimated Quote Amount | `estimated_quote_amount` | Number | – |
| Deal | Estimated Quote Amount | `estimated_quote_amount` | Number | – (optional; Deal Amount is also set) |

## 2. HubDB (Marketing > Files and Templates > HubDB)
Create table `service_areas`, import `data/service_areas.csv`. Column types: city (text), zip_codes (text), response_time_min (number), emergency_available (boolean), tier (select: core, extended). **Publish** the table, then pick it in the Service Areas module.

## 3. Form (Marketing > Forms)
Fields: First name, Email, Phone, Street address; plus **hidden** `plumbing_service_type`, `urgency_level`, `estimated_quote_amount`. Standard marketing form (not a pop-up). Select it in the Estimator module's "HubSpot form" field.

## 4. Deal pipeline (Settings > Objects > Deals)
Pipeline **Plumbing Dispatch**: Estimate Requested > Emergency Dispatch > Scheduled > Completed / Lost.

## 5. Workflow: "Plumbing – Quote Routing" (contact-based)
- **Trigger:** Form submission = (the estimator form). Re-enrollment on.
- **Action 1:** Create record > Deal. Name `{{contact.plumbing_service_type}} – {{contact.firstname}}`; Pipeline Plumbing Dispatch; Amount = `estimated_quote_amount` (copy property value); associate with contact.
- **Branch (If/then) on Contact `urgency_level`:**
  - **Emergency** (is equal to `emergency`): set Deal stage → Emergency Dispatch; deal priority High; rotate/assign owner; create task "CALL NOW – emergency lead" due in 15 min; send internal notification; send "Dispatching now" email.
  - **Standard / Same-day** (all others): Deal stage → Estimate Requested; task "Confirm appointment" due next business day (same-day: +2 hours); send confirmation email including the quote.
- Turn the workflow **on** before the live test.

## 6. Page
Marketing > Website > Website Pages > Create > select the **Service Estimator Landing** template (coded). Add the form + HubDB table in the module fields, publish on the `*.hs-sites.com` domain.
