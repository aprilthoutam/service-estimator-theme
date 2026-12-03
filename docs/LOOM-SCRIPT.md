# 90-second Loom script

Story: *calculation first*. Open on the hero's live quote, then the estimator, then prove the quote lands in the CRM.

**0:00–0:10 – Page.** "This is the Service Estimator & Dispatch page, built on a custom coded theme, not drag-and-drop-only. It's mobile-first; let me show phone width." (Resize to ~375px.)

**0:10–0:40 – Page Editor / HubL module.** Open the page editor, click the estimator. "Every price is a field in `fields.json`: services, urgency multipliers, trip fee, tax. HubL loops render the cards and the static pricing table, conditionals handle emergency notes and empty states. Watch: I change Leak Repair from $189 to $199 …" (publish/preview: quote updates). "The service-areas section is a HubDB table rendered with `hubdb_table_rows`; here's the ZIP filter."

**0:40–1:05 – Workflow.** Open "Plumbing – Quote Routing". "Form submission creates the Deal with the quote as Amount, then branches on urgency: Emergency creates the deal in the Emergency Dispatch stage with an immediate high-priority call task; Standard creates it in Estimate Requested with a next-day follow-up task. Both carry the calculated quote as the Deal Amount."

**1:05–1:30 – Live test.** Pick Water Heater + Emergency, show the quote and emergency banner, submit. Switch to the new Contact (three custom properties filled) → Deal (amount, stage) → workflow history showing the Emergency branch. Close: "Quote math is unit-tested in the repo; links are in my email."
