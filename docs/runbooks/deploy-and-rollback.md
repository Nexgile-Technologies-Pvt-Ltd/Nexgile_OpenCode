---
owner: OPS-03
last_reviewed: 2026-12-13
alerts: []
---
# Deploy and rollback

Status: Draft (OPS-03, #436). Use this runbook when a staging deploy or a production promotion failed, when a release
must be rolled back, when a migration went wrong, when the nightly drift check opened "Infrastructure drift in
&lt;env&gt;", or when the staging clean-up failed. How the pipeline works is in
[docs/cloud/deploy.md](../cloud/deploy.md). The alerts `DeployFailed` and `DriftOrCleanupFailed`
([platform-tickets.md](platform-tickets.md#deploy-failed)) send you here.

Two rules hold throughout:

- **Migrations only move forward.** A rollback never runs a down migration. Each release works with the schema before
  and after its own migrations (the expand-and-contract rules in [deploy.md](../cloud/deploy.md#migration-rules)), so
  the previous code keeps working on the newer schema.
- **Production changes only from `main`.** Promotion goes through the promotion pull request, and a rollback through
  `cloud-rollback.yml`. Nobody runs `kubectl set image` or edits a bucket by hand: the next deploy would undo it, and
  the drift check would flag it.

## A deploy failed

Open the failed run of `cloud-deploy.yml`. The job summary names the step that failed. `deploy.ts` stops at the first
failure, and the GitHub deployment records `failure`, so a failed staging deploy can never be promoted. Find the step
below.

| Failed step | What it means | What runs now | Do |
|---|---|---|---|
| Verify the image signatures | `cosign verify` found no signature of this repository's `cloud-deploy.yml` on `main` for an image | the previous release | Never skip this step. Was the image built by this run? A push from elsewhere, or a copy that lost its referrers, is a security question ([security-incident.md](security-incident.md)). Otherwise re-run the workflow. |
| Migrations | the one-off migrations Job failed (`backoffLimit: 0`) | the previous release, on a schema that may be partly migrated: each file runs in its own transaction, so the files before the failed one stay applied | Read the Job's log (`kubectl logs job/migrate-<run>` in `nexgile-platform-api`, JSON lines). `lock_timeout` (5 s) means a long transaction held a lock: re-run the deploy ([re-run migrations safely](#re-run-migrations-safely)). A failed statement is a bug: fix it in a new migration on `main`, and never edit an applied file. |
| platform-api | the rolling update did not become ready in 10 minutes, or fewer than `minAvailable` pods serve | the old pods: `maxUnavailable: 0` keeps them until new ones are ready | `kubectl rollout status` and the new pods' events and logs. Then [roll back](#roll-back) to the previous release, which also undoes the half-done rollout. |
| Web and frames | an upload failed, or `check-headers` found a header the CDN serves differently from `_headers.json` | the previous `index.html` if the upload stopped before it; if `check-headers` failed, the new build is live with the wrong header | Re-run the deploy for a failed upload. A wrong header usually means the CDN's response headers policy changed (check the drift issue), so [roll back](#roll-back) if the header is a security header. |
| Runner image | writing PLT-07's `runner_image` setting failed | every wake keeps the stable runner image | Re-run the deploy. |
| Smoke tests | `/healthz` or `/readyz` in a pod, the web index, the API through the CDN, or `storage.ts check --replication` failed | the new release, which is already live | Read which check failed. Health or API failure: [roll back](#roll-back) now. A storage check failure, with health fine, is a bucket setting (PLT-17, OPS-06): open the drift issue or apply `infra/tofu`, then re-run. |
| Record the GitHub deployment | the API refused the deployment record | the new release | Re-run only this job. Without a `success` record the promotion check refuses the release. |
| Sign staging's test people in, or SPC-18's journey (`@phase4`) | a test person could not sign in (a changed password, a second factor, a changed sign-in page), or the journey failed | the new release, recorded `failure` by the "Record a failed deploy" step, so it is never promoted | Sign-in: the log names the entry (`<name>: not signed in: …`), never the password. Update the `staging` environment's secret `NEXGILE_STAGING_TEST_USERS` with the account server's owner. Journey: the HTML report and `phase4-journey.json` in the run's artefacts. |

A failed **promotion** stops in the same steps against production. It also has its own first check: the
`promotion-check.ts` step refuses a promotion pull request that lacks the code owner's approval of its last commit, or
whose staging run still had waiting steps. Nothing has changed in production when that step fails.

## Roll back

Run `cloud-rollback.yml` by hand, from `main`. Give it the environment and the `manifest`, the SHA of the release to
go back to: the last one whose deployment record is `success` (the environment's deployments on GitHub, or
`deploy/manifests/` in the run artefacts of the last 90 days).

```bash
gh workflow run cloud-rollback.yml -f environment=production -f manifest=<sha of the earlier release>
```

It verifies the earlier images' signatures, puts platform-api back on the earlier digest, makes the earlier
`index.html` and `frame.html` live (their assets are still on the bucket among the last 10 releases), pins the runners
to the earlier runner image with `canaryPercent: 0`, runs the smoke tests, and records the deployment. It never runs
migrations. The job summary has its start and end times: write them in the incident's timeline.

A rollback cannot bring back an earlier schema. If the earlier release fails on the newer schema, a migration broke
the expand-and-contract rules: see [a migration damaged data](#a-migration-damaged-data).

## Pause the runner canary

A new runner image goes to 10% of wakes first (`canaryPercent: 10`). If runner alerts fire after a deploy
([runner-failed.md](runner-failed.md)), take the canary off without touching platform-api. Roll back with the
current release's own SHA as `manifest`: the runner step pins the stable image with `canaryPercent: 0`, and
platform-api and the web app stay as they are. `deploy.ts runner-promote` (24 hours later, by hand) refuses to move
every wake to the new image while any runner alert fired in those 24 hours. It changes nothing then.

## Re-run migrations safely

`migrate.ts up` is safe to run again. It takes an advisory lock, so two runs never overlap, and it applies only the
files `schema_migrations` does not list, each in its own transaction with `lock_timeout = 5s` and
`statement_timeout = 15min`. To run it again, re-run the failed deploy job: it starts a new Job from the same image. Never run
a migration from a laptop against staging or production, never edit or delete an applied file, and never insert a
row into `schema_migrations` by hand. A migration that needs a long lock follows the expand-and-contract rules instead
(a new column first, a backfill in batches, a constraint `NOT VALID` then `VALIDATE`).

## A migration damaged data

When a release's migration changed or deleted data it should not have:

1. **Stop the harm.** Turn the affected feature off with its kill switch ([kill-switches.md](kill-switches.md)) so no
   one writes more of the damaged data. [Roll back](#roll-back) the code to the release before the migration. The
   earlier code runs on the newer schema.
2. **Find the time.** The migrations Job's log has the time each file finished (JSON lines, `migration applied`).
   The restore target is a minute before the bad file started.
3. **Restore beside the database, never over it.** Follow [restore-database.md](restore-database.md): point-in-time
   recovery into a new instance at that time, then copy the damaged rows back, checked by a second person. The live
   database keeps everything written since.
4. **Fix forward.** A new migration on `main` that corrects the schema, or the data where it can, goes through staging
   and the promotion pull request like any change. Then turn the feature back on.

Raise it as an incident ([incident-response.md](incident-response.md)) as soon as customer data is involved.

## Infrastructure drift

The nightly drift check (`cloud-drift.yml`) runs `tofu plan -detailed-exitcode` on staging and production, with each
environment's read-only drift role. Exit 2 opens the issue "Infrastructure drift in &lt;env&gt;", or comments on it,
with each resource the plan would change (addresses and actions only), and `DriftOrCleanupFailed` raises a ticket.
The first night without drift closes the issue.

1. Read the plan in the run's log. "Changed outside OpenTofu" lists what someone or something changed in the cloud,
   and "What applying the code would do" lists what `tofu apply` would put back.
2. **An unexplained change** (a security group opened, a role's policy, a bucket's policy, a key's policy) is a
   security question first: follow [security-incident.md](security-incident.md) before you change anything, so the
   evidence stays.
3. **A known hand change**, made during an incident, is either brought into `infra/tofu` (a pull request, reviewed)
   or undone by applying the code ([docs/cloud/infrastructure.md](../cloud/infrastructure.md#changing-an-environment)).
   Never leave it: the issue stays open, and each night adds a comment.
4. **A change in the code** that was merged and not yet applied also shows as drift. Apply it, staging first.

Exit 1 is a failed plan, not drift: the issue is left as it is and the alert fires. The causes are expired or missing
role variables, a state the state-reader role cannot read, or the cluster's API not answering. The log says which.

## The staging clean-up failed

`cloud-staging-cleanup.yml` deletes, once a day, the organisations named "E2E …" that the test people own and that
are older than 24 hours. It uses the public API, so OPS-07's deletion steps run for them as for any customer. Its log
gives one line per person, by position, with no names.

- `person N: not cleaned: … did not send the browser back …`: that person's password changed or now needs a second
  factor. Update `NEXGILE_STAGING_TEST_USERS` with the account server's owner.
- `… left for the next run (the API allows 10 deletions an hour)`: not a failure. The rest go on the next days.
- `refusing <host>`: the base URL is not staging's app URL. Check the `staging` environment's `NEXGILE_STAGING_DOMAIN`.
  The script never cleans anything else.
- `a deletion failed: 4xx …`: read the code. `reauth_required` twice means the account server's sessions are shorter
  than PLT-04's 5 minutes.

## When to escalate

- A failed production promotion whose rollback also fails, or a smoke test failing in production: raise the severity
  per [incident-response.md](incident-response.md) and call OPS-03's developer.
- Data changed by a migration, or drift you cannot explain: an incident, with OPS-02's developer for the
  infrastructure and OPS-06's for a restore.
