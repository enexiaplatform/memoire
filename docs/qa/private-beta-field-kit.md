# Memoire private beta field kit

**Status: internal rehearsal only.** Recruit three to five participants only after the owner approves the cohort, consent language, isolated target and release scope. Use the existing [product checkpoint](product-completion-checkpoint-2026-11-29.md) for capability and release boundaries.

The [founder rehearsal](founder-commercial-day.md) contains the local launcher, practice statements and morning-to-evening acceptance script.

## Recruit

Select individual technical B2B sellers or account managers who handle at least one active quotation, one dependency on another party, and post-quote follow-through. Include someone who works from a phone as well as a desktop. Exclude anyone who would need to enter sensitive customer information to participate. Assign participant codes B01–B05. Keep the contact list separate from observations.

## Onboarding and practice data

Use the isolated Memoire workspace designated by the facilitator. Open Capture, record the conversation in your own words, check the proposed context, and explicitly save. Open Plan when you intend to take action. Use the related Opportunity to find the quote and Money to inspect the exact order. Treat received statements and suggestions as unverified until you check their support. Record only payments actually received.

| Record | Synthetic practice value |
| --- | --- |
| Customer / contact | Fictional Redwood University / Morgan Vale |
| Primary deal | Slide scanner qualification, USD 1,000, Net 30 |
| Same-account distractor | Microscope renewal, USD 2,000, unpaid |
| Supplier | Fictional Heliotrope Imaging, compatibility statement due today |
| Partial supplier response | Preview document received. Written LIMS compatibility confirmation is still missing. |
| Complete evidence | TECH-SCANNER-01 confirms the required LIMS settings after the seller checks the document against the lab configuration. |
| Quote and PO | SCANNER-01, draft → sent → accepted. Fictional purchase order PO-REDWOOD-01. |
| Payment exercises | USD 400 on TEST-TRANSFER-001, exact replay, conflicting USD 450 on that reference, and a promise to pay USD 600 without receipt evidence. |

## First session

Begin timing when the participant opens Memoire. Give the synthetic customer request and ask the participant to capture it, find the right deal, and show the saved evidence. Record the time to first useful answer and count deliberate clicks, key submissions, and form edits. Distinguish navigation from data entry. Then ask them to track the supplier response, explain what remains unresolved, confirm a seller follow-up, save the actual Activity, and find the next action and source. End by asking them to show the correct order, record the partial payment and explain the USD 600 balance.

Allow participants to drive. Mark the first point of assistance, what was unclear, and whether any suggestion was mistaken for a fact. Note the first-session funnel steps already captured by `activationEvents.ts` and `productAnalytics.ts`. Use manual observations for missing transitions. The script is a synthetic practice protocol and does not establish customer activation.

## Two working weeks

| When | Facilitator actions |
| --- | --- |
| Week 1, day 1 | Collect consent, rehearse with practice data, record baseline workflow and complete a safe export test. |
| Week 1, days 2–5 | Ask participants to use Memoire for eligible work in the approved data scope. Log errors and sessions where they needed help. |
| Week 2 | Leave return behavior voluntary. Record participant-level return, one repeated task and whether the user closed the loop from source to outcome. Handle incidents through the facilitator. |
| End | Conduct a 15-minute interview. Ask the user to show the recurring task and explain what they would do if Memoire disappeared. |

## Consent and privacy

- Explain purpose, what is observed, who can see it, the retention period approved by the owner, and how to withdraw. Participation is optional.
- Use an isolated workspace and synthetic examples until authorization permits other data. Exclude client identities, payment credentials, confidential documents and other sensitive content from telemetry, screenshots, feedback forms and support logs.
- Record only an opaque participant code, dates, coarse event names, outcomes, dimensions and redacted notes. Ask separately before taking any screenshot or recording a session. Remove access and delete rehearsal data under the approved end-of-cohort schedule.

## Feedback and willingness to pay

Use one row per observation: participant code, session date, workflow step, effort or elapsed time, expected behavior, observed behavior, assisted yes/no, device, severity, redacted reproduction, next action and owner.

Ask individually which task occurs every week, how they handled it before, what Memoire replaced or improved, what remains outside the product, and what budget and approval process would apply. Ask whether they would choose a subscription at an owner-approved offer, why, and what would have to change. Record stated intent separately from any actual subscription.

| Proposed beta measure | Report |
| --- | --- |
| At least 80% complete their first loop unaided | Count completed / enrolled, assistance count, percentage |
| At least 60% return voluntarily in week 2 | Count voluntary returns / enrolled, percentage |
| At least 60% name a recurring task improved or replaced | Count with a concrete example / interviewed, percentage |
| Zero critical integrity, authorization or isolation failures | Incident count and outcome |

With three to five participants, always show the denominator and raw counts. These thresholds require owner approval and do not imply population retention or willingness to pay.

## First subscription hypothesis

The first audience is an individual technical B2B seller who personally coordinates supplier answers, commitments, quotes, orders and collection follow-ups across multiple customer accounts. The recurring job is to recover the exact source and next action before the next customer conversation. First-session value is finding one evidence-backed next action after Capture. Weekly value is seeing what advanced, what is still blocked and what must be followed up.

Reliable capture and retrieval, explicit next actions, safe reconciliation, export/recovery and workspace isolation are required for the first offer. Billing, enterprise administration and autonomous dispatch stay deferred. Existing activation and product analytics cover milestones and surface usage without recording business content. Assisted completion, weekly return, recurring value and actual subscription conversion need separate observations. Test whether sellers can distinguish a supplier declaration from verified evidence, whether it saves repeated context reconstruction, and whether the benefit is worth the proposed price. Record answers without treating stated intent as a sale.

## Defect triage

| Severity | Action |
| --- | --- |
| Critical | Stop the affected rehearsal for cross-workspace exposure, unauthorized writes, data loss or compromised payment totals. Preserve redacted evidence and notify the owner. |
| High | Block the affected workflow for a reproducible failure to save or reconcile without a safe workaround. Reproduce in disposable staging before resuming. |
| Medium | Track friction or a misleading state with a workaround. Prioritize by recurring task impact and frequency. |
| Low | Collect cosmetic or wording issues. Batch only when supported by repeated observations. |
