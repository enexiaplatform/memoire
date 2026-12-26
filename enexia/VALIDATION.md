# Rehearsing Memoire and Atlas together

The pull request CI job that exercises PostgreSQL and PostgREST also runs
`scripts/validation/paired-pilot.mjs` against a pinned Atlas checkout. The
pair test uses the same disposable PostgreSQL service as the plan tests and
starts Atlas on an ephemeral loopback port with PGlite. It refuses a different
Atlas revision or a different shared release. It needs no hosted credentials.

| Boundary | Rehearsal |
| --- | --- |
| Shell | Verify both release fingerprints and local-only app switching. |
| Identity | Exercise both sign-in handlers for two organizations. Use a simulated provider and token exchange with independent PKCE transactions and a signed local database token. |
| Data | Run the Memoire Vault reader, server handlers, caller-scoped PostgREST and the Atlas HTTP API against real test databases. Verify the two local organization IDs can differ. |
| Workflow | Check deduplication, cross-organization isolation, withdrawal, access loss and scope-limited removal. |
| Isolation | Keep secrets ephemeral. Recheck that the production-mode endpoint reports the feature disabled. |

For a new pair, review the Atlas commit and update the checkout ref and the
expected SHA in the pilot together. Keep the earlier M03 checks independent.
Read the two SHAs in the run log to identify the build that actually ran.
GitHub's pull request checkout may resolve to a test merge commit.

## Hosted validation still required

The rehearsal exercises the browser reader directly and Chrome tests the UI
separately. It cannot establish that hosted SAML, cookies, DNS, hosted database
grants, proxies or preview protection are configured correctly. An isolated
environment is required before enabling the pilot. Follow the setup in
[Identity](README.md), [Exchange](EXCHANGE.md) and [Workflows](WORKFLOWS.md).

1. Confirm two dedicated staging origins, a nonproduction Auth project, an
   isolated Atlas database and synthetic test identities. Check both
   allowlisted callbacks and the actual deployed revisions. Open each host
   directly, since the shell launcher is local only.
2. Sign in to both apps for each organization. Confirm the correct organization
   and workspace. Resolve an eligible version, watch it twice, reload the Vault
   and confirm exactly one entry. A foreign pin must never show a preview.
3. Withdraw one version. Confirm only the matching watch changes on refresh.
   Revoke the human grant, consumer grant and Memoire membership separately.
   Confirm disclosure stops at each boundary, including after a tab switch.
4. Disable workflows, then exchange. Confirm the older functionality still
   works independently. Remove only synthetic pilot grants and data. Record
   results without tokens, cookies, identifiers or private content.
