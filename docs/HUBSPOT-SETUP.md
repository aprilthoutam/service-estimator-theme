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
The page submits to this form through the HubSpot Forms API (see README), so it must contain the three properties as fields. Keep them *hidden* so the native embed would stay clean too.
Fields: First name, Email, Phone, Street address; plus **hidden** `plumbing_service_type`, `urgency_level`, `estimated_quote_amount`. Standard marketing form (not a pop-up). Select it in the Estimator module's "HubSpot form" field.

## 4. Deal pipeline (Settings > Objects > Deals)
Pipeline **Plumbing Dispatch**: Estimate Requested > Emergency Dispatch > Scheduled > Completed / Lost.

## 5. Workflow: "Plumbing - Quote Routing" (contact-based) – as built
- **Trigger:** Form submission = "Plumbing Quote Request". **Records can repeat runs: ON** (otherwise a returning customer never gets a second Deal).
- **Branch on Contact `urgency_level`:**
  - **Emergency** (is any of `emergency`): Create Deal "EMERGENCY - Plumbing dispatch request" in pipeline *Plumbing Dispatch*, stage **Emergency Dispatch**, Amount = contact `estimated_quote_amount` → associate to the contact → **Call task, due immediately, High priority** ("CALL NOW - emergency plumbing lead") → associate task → **Send internal email notification** to the account owner ("EMERGENCY plumbing dispatch - call customer now"). Verified: the run completes with "Sent internal email notification."
  - **Fallback (Standard / Same-day):** Create Deal "Plumbing estimate request", stage **Estimate Requested**, Amount = `estimated_quote_amount` → associate → **Call task due in 1 business day** ("Confirm appointment and quote with customer") → associate task.
- Not built (reasonable next steps): owner assignment/rotation, Slack alerts, customer confirmation email, a flag-for-review branch when the amount does not match the service and urgency.
- Verified end to end on the live page: Emergency Water Heater $549.75 and Emergency Burst Pipe $724.75 → *Emergency Dispatch*; Same-day Leak Repair ×2 $536.50 → *Estimate Requested*.

## 6. Page
Marketing > Website > Website Pages > Create > select the **Service Estimator Landing** template (coded). Add the form + HubDB table in the module fields, publish on the `*.hs-sites.com` domain.
