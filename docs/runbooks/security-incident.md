---
owner: OPS-05
last_reviewed: 2026-12-03
alerts: []
---
# Security incident

Status: Draft, waiting for Aryan's review (OPS-05, #481)
Last changed: 2026-11-29

Use this runbook when a secret may have leaked, one organisation may have seen another's data, a CI or deploy role may be in someone else's hands, or a vulnerability is being exploited. It adds the security steps to OPS-04's incident process (`docs/runbooks/incident-response.md`: declaring, the incident channel, status page updates and the postmortem), which links here.

## Severity

A security incident is at least **SEV2**. It is **SEV1** when data of many customers is exposed or lost (OPS-04's definition), or when a secret that grants production access was used by someone else. Raise the severity as soon as the facts call for it; never lower it until the scope is known.

## Who does what

| Role | Who | Does |
|---|---|---|
| Incident lead | The on-call engineer who declares, until a security owner takes over | Runs the incident, decides containment, keeps the timeline |
| Security owner | Aryan (D12, decided on #481), until he names someone else on #378 | Leads the security steps below, decides on customer and legal notice with OPS-07's breach procedure ([data-breach.md](data-breach.md)) |
| Scribe | Anyone in the channel the lead names | Writes every action and its time in the timeline |

Rules for everyone:

- Talk in the private incident channel, never in a public issue, a pull request or a commit message.
- Never paste a secret, a token, a customer's data or a full log line with one into the channel, the timeline or the postmortem. Name a secret by its name and version only.
- Do not rewrite `main`'s history to remove a leaked value: rotating it makes the old value useless, and the history is evidence.

## Keep the evidence first

Before anything is cleaned up, restarted, redeployed or deleted:

1. Export the logs for the time window (OPS-04's log store) and the audit rows (PLT-10's audit log) for the organisations, people and services involved, from at least 24 hours before the earliest possible start.
2. Snapshot what will be changed: a runner's workspace volume before the runner is stopped (OPS-11), a database row before it is corrected, the cloud and GitHub audit logs before their retention ends.
3. Store the copies in an access-restricted place the security owner chooses, write each file's SHA-256 in the timeline, and keep them until the postmortem is closed and any legal hold ends.

## Cases

### A leaked secret

1. Name the secret, what it grants, when it was exposed and where (a commit, a log, a screenshot, a chat). `docs/runbooks/restore-secrets.md` (OPS-06) lists where each platform secret is stored and who can change it.
2. Rotate it as `docs/cloud/infrastructure.md` (OPS-02) and `docs/runbooks/restore-secrets.md` (OPS-06) say: create the new value, deploy it, then revoke the old one. Write the time the old value stopped working.
3. Revoke what it issued: sessions and runner tokens signed with a leaked signing key (remove its key id from the verifying set, PLT-09), GitHub installation tokens minted with a leaked App key, and anything else the secret could create.
4. Search the logs and the audit log, from the exposure time, for its use: its key id, the tokens it signed, requests from addresses outside the platform.
5. If it was used by someone else, continue with the case that matches what they reached; if it reached personal data, [data-breach.md](data-breach.md) as well.

### A suspected cross-tenant exposure

1. Pause sign-ups and invitations by OPS-10's pause rule (`admin flags kill cloud.signup`, recorded in `docs/launch/<product>.md`).
2. Stop the exposure: turn off the feature with its kill switch (OPS-16, `docs/runbooks/kill-switches.md`), or block the route at the edge (OPS-13).
3. Keep the evidence, then find the scope from the audit log: which organisations, which records, which people, and the time window.
4. If personal data may have been exposed, follow OPS-07's breach procedure ([`docs/runbooks/data-breach.md`](data-breach.md)) for who decides and who is told, and by when.
5. Fix it as a critical finding ([vulnerability management](../security/vulnerability-management.md)), add the case to OPS-12's tenant-isolation suites, and record the restart decision where the pause was recorded.

### A compromised CI or deploy role

1. Revoke the role: remove the trust that lets GitHub Actions assume it (OPS-02's OIDC trust per environment), remove any person or token that should not have it, and stop the deploy workflows until step 3 is done.
2. Rotate OPS-02's OIDC trust and every secret the role or its workflows could read, as `docs/cloud/infrastructure.md` says.
3. Review recent deployments: every deploy and promotion since the earliest possible compromise (OPS-03's deploy log), each running image digest against the digests CI built from `main`, and every change to `.github/workflows/` and to repository settings in that time. Redeploy a known image for anything that does not match.
4. Check the image registry, the GitHub organisation's members, apps, deploy keys and webhooks for anything added in that time.

### A vulnerability being exploited

1. Turn off the affected feature with its kill switch (OPS-16, `docs/runbooks/kill-switches.md`), or block the pattern at the edge (OPS-13), even before the cause is known.
2. Keep the evidence, find what the attacker reached, and continue with the cross-tenant or leaked-secret case if they reached data or secrets.
3. Fix it under the critical deadline of [vulnerability management](../security/vulnerability-management.md) (7 days) through OPS-03's promotion, then turn the feature back on.
4. If a researcher reported it, keep them informed as [`SECURITY.md`](../../SECURITY.md) says.

## After the incident

- Postmortem within 5 business days with OPS-04's template ([postmortem-template.md](postmortem-template.md)), without secrets or customer data.
- Update the [threat model](../security/threat-model.md) when the incident showed a threat or a gap it did not have, and add a test that would have caught it.
- Record any finding not yet fixed as [vulnerability management](../security/vulnerability-management.md) says.

## Exercises

Run the "leaked secret" case on staging at least once before launch: rotate one staging secret only by following this runbook, and record the date, the secret's name and the time from declaring to the old value being revoked below.

The record is kept here, as [data-breach.md](data-breach.md) keeps its tabletop; OPS-04's [`docs/runbooks/game-days.md`](game-days.md) links it (its own log holds only game days, which the launch gate counts). Staging (OPS-03) waits for its AWS account (#580 section A), so the first exercise ran on local staging, the stand-in the 9 December rule names: `bun run cloud:dev` in provider mode with the built web app.

| Date | Environment | Secret | Declared | Old value revoked | Time taken | What was unclear or missing |
|---|---|---|---|---|---|---|
| 2026-12-10 | local staging | `PLATFORM_METRICS_TOKEN` (reads platform-api's `/metrics` on the internal listener) | 01:21:04 UTC | 01:23:20 UTC: the old value answers 401, the new one 200 | 2 min 16 s | Step 1: `restore-secrets.md` (OPS-06) does not exist yet, so [infrastructure.md](../cloud/infrastructure.md)'s secret table named where the value lives and how it rotates (a restart rotation, the collector given the new value in the same change). Step 3: a bearer token issues nothing, so nothing else to revoke. Step 4: from the declaration on, platform-api's access lines for `metrics.scrape` show 61 answers 200 to the two scrapers (the collector and a local Prometheus) and one 401, the exercise's own check with the old value; the internal listener writes no audit event, so the access log is the only record of its use |
