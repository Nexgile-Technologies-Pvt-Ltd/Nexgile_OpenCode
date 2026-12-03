# Runbooks

Status: Draft (OPS-04 M1, #463). The on-call rota, paging, severities and the incident process (`incident-response.md`,
`postmortem-template.md`, `game-days.md`) come with OPS-04 M3; until then a page reaches nobody and these runbooks are
followed by whoever sees the alert.

Every alert rule in `infra/observability/alerts/*.yaml` names its runbook in `runbook_url`. A runbook is
`docs/runbooks/<alert>.md` with these five sections, in this order, which `scripts/__tests__/runbook-links.test.ts`
checks for every rule that is turned on:

1. `## What it means`: what fired, what customers feel, what it does not mean.
2. `## Dashboard`: where to look (the dashboards of OPS-04 step 5 once M2 has them; until then the Explore queries).
3. `## First 5 minutes`: checks, in order, that tell the likely causes apart.
4. `## Mitigations`: what to do for each cause, safest first.
5. `## When to escalate`: when to raise the severity, page the second person or call the owner of the issue named in the
   rule's `owner` label.

Rules for every runbook: no secret, token, customer data or email address in a runbook, a query or a pasted log line;
logs are found by `request_id`, `trace_id`, `org_id` or `workspace_id` (docs/cloud/observability.md). A rule written for a
metric whose issue is not on `main` yet carries `enabled: "false"` and `waits_for`; that issue adds its runbook.

## Runbooks

| Runbook | Alerts | Severity |
|---|---|---|
| [abuse.md](abuse.md) | started from abuse reports and security incidents: suspending and unsuspending (OPS-13); the abuse detector's alerts come with OPS-13 M3 | at least ticket |
| [api-availability.md](api-availability.md) | `ApiAvailabilityBudgetBurnFast`, `ApiAvailabilityBudgetBurnSlow` (page), `ApiAvailabilityBudgetBurnTicket`, `ApiServerErrors` (ticket) | page, ticket |
| [api-latency.md](api-latency.md) | `ApiLatencyP95` (page), `ApiLatencyP99` (ticket) | page, ticket |
| [capacity.md](capacity.md) | `RunnersNearCapacity` (OPS-13) | ticket |
| [code-index.md](code-index.md) | `CodeIndexSearchesFailing` (SAG-07); also rebuilding one workspace's index and the switch `specs.code_index` | ticket |
| [collector-dropping-data.md](collector-dropping-data.md) | `CollectorDroppingData` | ticket |
| [kill-switches.md](kill-switches.md) | `KillSwitchChanged`, `FlagRulesUnreadable` (OPS-16); also how to turn a feature off during any incident | ticket |
| [oauth.md](oauth.md) | `OAuthVerifyErrors` (page), `OAuthRegistrationsHigh`, `OAuthRefreshReuseHigh` (ticket) (HND-06); also revoking an OAuth client's grants | page, ticket |
| [privacy-requests.md](privacy-requests.md) | `PrivacyDeletionOverdue`, `PrivacyDeletionStepFailing`, `PrivacyExportsFailing` (OPS-07); also requests that arrive by email: deleting an account, "what do you hold about me", content inside an organisation | ticket |
| [specs-attachment-jobs.md](specs-attachment-jobs.md) | `SpecsAttachmentJobsDead` (SPC-17); also an attachment stuck in "Still checking this file" | ticket |
| [specs-agent-jobs.md](specs-agent-jobs.md) | `SpecsAgentJobsFailing`, `SpecsAgentDailyCostReached` (SAG-01); also finding a job by id and ending stuck jobs | ticket |
| [specs-checks-stopped.md](specs-checks-stopped.md) | `SpecsChecksStopped` (SPC-08) | ticket |
| [specs-collab-not-syncing.md](specs-collab-not-syncing.md) | `SpecsCollabFanoutDisconnected` (page), `SpecsCollabMaterializeFailing`, `SpecsCollabSchemaRejections` (ticket) (SPC-02); also for "documents not syncing" reports | page, ticket |
| [specs-collab-persist-slow.md](specs-collab-persist-slow.md) | `SpecsCollabPersistSlow`, `SpecsCollabBufferHigh` (SPC-02) | page |
| [specs-drift-checks.md](specs-drift-checks.md) | `SpecsDriftChecksCouldNotRun`, `SpecsDriftGitHubErrors` (SAG-06); also finding a pull request's checks and retrying stale ones | ticket |
| [specs-restore-mismatch.md](specs-restore-mismatch.md) | `SpecsVersionRestoreMismatch` (SPC-06) | page |
| [specs-suggestions-apply.md](specs-suggestions-apply.md) | `SpecsSuggestionsApplyFailing` (SPC-04) | ticket |
| [specs-versions-prune.md](specs-versions-prune.md) | `SpecsVersionsPruneDead` (SPC-06) | ticket |
| [specs-work-items-generate.md](specs-work-items-generate.md) | `SpecsWorkItemsGenerateDead`, `SpecsWorkItemsSyncFailing` (SPC-10); also generating the items of one spec by hand | ticket |
| [specs-work-items-list-slow.md](specs-work-items-list-slow.md) | `SpecsWorkItemsListSlow` (SPC-11); also finding a slow view's filters and plan | ticket |
| [specs-pr-sync.md](specs-pr-sync.md) | `SpecsPrSyncDeliveriesLost`, `SpecsPrSyncGraphqlErrors`, `SpecsPrSyncJobsDead` (SPC-12) | ticket |
| [source-sign-in-misuse.md](source-sign-in-misuse.md) | `SourceSignInMisuse` (WEB-16) | ticket |
| [sso.md](sso.md) | `SsoSignInFailuresHigh`, `SsoBreakGlassFrequent`, `SsoCertificateExpiring` (PLT-18) | ticket |
| [security-incident.md](security-incident.md) | started from other runbooks (OPS-05) | at least SEV2 |
| [data-breach.md](data-breach.md) | started from security-incident.md when personal data may have been exposed: who decides, who is told and by when, the decision log (OPS-07) | at least SEV2 |
