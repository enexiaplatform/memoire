# Memoire beta candidate

## Source and dependency manifest

| Component | Pinned source | Selection |
| --- | --- | --- |
| Base | `f888f06e5c86108a5509a561bbd72f551bf0cb89` | Remote master at assembly. No merge commits from another candidate. |
| Candidate B | `949b621baa2cf6faeef194e085f1e4da0849f62f` | Selected Plan completion, workspace selection, pending journal recovery, scoped Review status and legacy lookup. Includes the existing protected-hosted verification package and migration reader. Does not carry Candidate B branch rules. |
| PR #20 | `075cfdad75a3299bc346e586984255fe94509ea7` | Selected seller-facing Today, Capture, Plan, Accounts, Opportunities, Money, Review and onboarding changes plus the fictional journey fixtures. |
| PR #23 | `e1f5d46d41270268111e8994e54662ad584ab068` | Independent journey remains pinned. Its exact deal linkage, recorded-vs-edit state, reference identity and mobile wrapping already appear in the PR #20/#25 versions of these files. Those versions are the sole implementation in beta. Relevant source commits: `de06487`, `254ffc2`, `39d3580`, `807c181`. |
| PR #25 | `5b1675b4c112678812d21e533f9d705f5958fcad` | Plan draft handoff, supplier intake navigation, payment warning, Review navigation and the first confirmed commitment. |
| PR #19 and PR #24 | Verification tree and separately governed M03 | Neither is merged or carried wholesale. Agent SDK additions, advisory execution evidence, commercial observation API overhaul and M03 integration are outside the beta. Existing master contracts remain in place. |

To list the exact selected paths and resulting changes, run `git show --stat 00c9808 9cdbd1c` and `git diff --name-status f888f06..HEAD`. Read the reproducible candidate identity with `git rev-parse HEAD "HEAD^{tree}"`. CI evidence records both.

The minimum product loop is customer evidence → reviewed follow-up → ordinary Plan and Activity → opportunity and quotation → order and collected cash → Review. Proposal saving and recording facts remain human-confirmed. The same Plan store, Activity record, quote/order link and receivable ledger serve the selected UI.

## Migrations and recovery

On an approved disposable database run the master migrations in repository order, then proceed in this order:

1. `20261118053205_plan_completion_receipts.sql` brings in the existing receipt and write fencing used by the scoped Plan client.
2. `20261122080000_review_plan_status.sql` depends on the preceding Plan receipt contract. It supplies authorized status and outcome evidence to Review.

Use the isolated [migration rehearsal](../../scripts/staging/rehearse-migration.mjs) and [verification harness](../../scripts/staging/ephemeral-pr01.mjs) for pre-existing rows, workspace authorization, replay and feature-flag pause/resume. A preflight-verified hosted environment and designated rollback operator are required separately for G1–G4. The beta branch is excluded in `vercel.json` and its workflow executes GitHub verification with disposable services.

For application rollback, return to the prior approved application build. Set `PLAN_COMPLETION_ENABLED=false` on the authorized rehearsal API before testing rollback and preserve the browser journal. Keep the additive SQL and existing records in place. Export a workspace ZIP before reset or restore. Restore into an isolated empty browser when possible, inspect its preview, explicitly confirm, then verify the Plan item, Activity and receipts before resuming. For this local launcher, closing Chrome clears the disposable workspace. No database reversal runs as part of the launcher.

## Integrity boundaries

The draft compares the reviewed evidence to a fresh read of its referenced records before saving. Same-ID edits block confirmation and retain the seller's wording. Evidence validation and the Plan insert are separate operations, so an edit between the successful read and insert remains possible. The database conflict target gives one winner for the same deterministic proposal identity within the owner scope. Browser-only drafts do not have a database transaction.

Money checks the account's latest receipts where it can and retains offline entries in the existing outbox. Matching payment facts without a reference are advisory. Simultaneous or disconnected sessions can record legitimate separate transfers with identical facts. The existing exact-reference identity and compare-and-set synchronization govern referenced payments. The UI preserves both receipts when separate transfers are explicitly recorded.

## Founder rehearsal

From the beta checkout, install pinned dependencies with `npm ci`, then run one command at a time:

- Complete: `node scripts/open-beta-rehearsal.mjs`
- Partial: `node scripts/open-beta-rehearsal.mjs --partial`
- Empty: `node scripts/open-beta-rehearsal.mjs --empty`

The launcher builds locally from the current checkout, binds loopback port 4946 and opens desktop Chrome with a disposable profile. The frozen founder launcher uses port 4926. Read the existing [founder walkthrough](founder-commercial-day.md). Use fictional inputs only. Save the ZIP outside Chrome to preserve your run.

### Founder scorecard

Leave each result blank until the founder completes the task. Record assistance, actual actions and verbatim feedback separately from engineering observations.

| Task | Result | Assistance | Actions or time | Founder observation |
| --- | --- | --- | --- | --- |
| Empty note → verified source and dated commitment | | | | |
| Complete Today priority → exact deal → confirmed Plan item | | | | |
| Partial supplier response → check evidence and explain what remains unresolved | | | | |
| Capture actual Activity and distinguish it from a commercial outcome | | | | |
| Find the received transfer and explain the balance and duplicate warning | | | | |
| Return to Review, locate the outcome and restore a rehearsal ZIP | | | | |

## Two working weeks

Use the existing [private beta field kit](private-beta-field-kit.md). Recruitment and external use require separate owner approval and hosted acceptance.

| Working days | Exercise and evidence |
| --- | --- |
| 1 | Record consent and use only the approved data scope. Run the scripted practice case. Collect the manual workflow and Memoire workflow counts for the same fictional facts, plus first assistance and successful export. |
| 2–5 | Observe one complete working loop and one partial evidence case. Log eligible work, voluntary usage, assistance, unclear states and incidents using participant codes. |
| 6–9 | Allow voluntary return. Observe one recurring task, confirmation and recovery where relevant. Record counts and denominators with redacted evidence. |
| 10 | Run the field-kit interview, check retention and recovery, revoke access under the approved process and issue the owner decision. |

Stop an affected exercise for tenant disclosure, lost or duplicated money, unauthorized writes, or failed recovery. Do not attribute the engineering benchmark to people. Record any interest in paying separately from actual subscriptions.
