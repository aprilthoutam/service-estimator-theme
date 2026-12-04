# HubSpot setup checklist (dev sandbox)

Internal option values matter: the module writes the **internal value** of each option into the hidden form fields.

## 1. CRM properties (Settings > Properties)
Group: **Plumbing Estimate**

| Object | Label | Internal name | Type | Options (internal value) |
|---|---|---|---|---|
| Contact | Plumbing Service Type | `plumbing_service_type` | Dropdown select | drain_cleaning, leak_repair, water_heater, fixture_repair, burst_pipe |
| Contact | Urgency Level | `urgency_level` | Dropdown select | standard, same_day, emergency |
| Contact | Estimated Quote Amount | `estimated_quote_amount` | Number | – |
| Contact | Service Area | `service_area` | Single-line text | – (hidden form field; filled from the HubDB area the customer picks) |
| Deal | Estimated Quote Amount | `estimated_quote_amount` | Number | – (optional; Deal Amount is also set) |

## 2. HubDB (Marketing > Files and Templates > HubDB)
Create table `service_areas`, import `data/service_areas.csv`. Column types: city (text), zip_codes (text), response_time_min (number), emergency_available (boolean), tier (select: core, extended). **Publish** the table, then pick it in the Service Areas module.

## 3. Form (Marketing > Forms)
The page submits to this form through the HubSpot Forms API (see README), so it must contain the three properties as fields. Keep them *hidden* so the native embed would stay clean too.
Fields: First name, Last name, Email, Phone, Street address; plus **hidden** `plumbing_service_type`, `urgency_level`, `estimated_quote_amount`, `service_area`. Standard marketing form (not a pop-up). Select it in the Estimator module's "HubSpot form" field.

## 4. Deal pipeline (Settings > Objects > Deals)
Pipeline **Plumbing Dispatch**: Estimate Requested > Emergency Dispatch > Same-day Dispatch > Scheduled > Technician On Site > Invoice Sent > Closed Won / Closed Lost.

## 5. Workflow: "Plumbing - Quote Routing" (contact-based) – as built
- **Trigger:** Form submission = "Plumbing Quote Request". **Records can repeat runs: ON** (otherwise a returning customer never gets a second Deal).
- **Branch order matters (first match wins). Branches: Emergency, Needs review, Same-day, Fallback.**
  1. **Emergency**: `urgency_level` is `emergency` AND `estimated_quote_amount` is between **339.75 and 1767.75**.
  2. **Needs review** (amount sanity check): `urgency_level` is `emergency` (anything that reaches here failed the range above), OR amount < **158**, OR amount > **1767.75**. Action: internal email "REVIEW: quote amount does not match service/urgency". **No deal is created** until a person checks it.
  3. **Same-day**: `urgency_level` is `same_day`. Creates deal "SAME-DAY - Plumbing request" (pipeline *Plumbing Dispatch*, stage **Same-day Dispatch**, Amount = `estimated_quote_amount`) -> associate -> **High-priority call task, due immediately** ("SAME-DAY - call customer and confirm a plumber today") -> associate task -> internal email alert.
  4. **Fallback** (Standard).
  - The numbers come from `quoteBounds(cfg)` in `module.js` (unit-tested). **If you change prices, urgency multipliers, fees or max quantities, recompute the bounds and update this branch.** Current output: standard 158-984, same-day 212.75-1245.25, emergency 339.75-1767.75.
  - This detects gross tampering and stale price lists; it is not a substitute for server-side pricing (an attacker can still pick any amount inside the valid range).
  - **Emergency** branch actions: Create Deal "EMERGENCY - Plumbing dispatch request" in pipeline *Plumbing Dispatch*, stage **Emergency Dispatch**, Amount = contact `estimated_quote_amount` → associate to the contact → **Call task, due immediately, High priority** ("CALL NOW - emergency plumbing lead") → associate task → **Send internal email notification** to the account owner ("EMERGENCY plumbing dispatch - call customer now"). Verified: the run completes with "Sent internal email notification."
  - **Fallback (Standard):** Create Deal "Plumbing estimate request", stage **Estimate Requested**, Amount = `estimated_quote_amount` → associate → **Call task due in 1 business day** ("Confirm appointment and quote with customer") → associate task.
- Possible extensions: owner assignment/rotation, Slack alerts, customer confirmation email, a flag-for-review branch when the amount does not match the service and urgency.
- Verified end to end on the live page: Emergency Water Heater $549.75 and Emergency Burst Pipe $724.75 → *Emergency Dispatch*; Same-day Drain Cleaning $225.25 → *Same-day Dispatch*; Standard → *Estimate Requested*.

## 6. Page
Marketing > Landing Pages > Create > from scratch > theme **Service Estimator Theme** > select the **Service Estimator Landing** template (coded). Add the form + HubDB table in the module fields, publish on the `*.hs-sites.com` domain.
