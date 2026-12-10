# Runbooks

Status: Draft (OPS-04 M1, #463; the index, the front matter and the reviews OPS-09, #407). The on-call rota, paging,
severities and the incident process (`incident-response.md`, `postmortem-template.md`, `game-days.md`) come with OPS-04
M3; until then a page reaches nobody and these runbooks are followed by whoever sees the alert.

Every runbook starts with front matter: its owner (the issue whose developer answers for it, as the alert rules'
`owner` label), the day it was last reviewed, and the alert rules that name it (`[]` for a runbook people start, such
as a support case or a rotation):

```yaml
---
owner: OPS-04
last_reviewed: 2026-12-03
alerts: [ApiLatencyP95, ApiLatencyP99]
---
```

`scripts/__tests__/runbook-index.test.ts` checks that every runbook has it, that its `alerts` are exactly the rules
that name the runbook, and that the table below has one row per runbook with the same owner, alerts and last review
(`scripts/runbooks/runbooks.ts`). For the runbooks written before OPS-09, `last_reviewed` is the day of their last
change.

Every alert rule in `infra/observability/alerts/*.yaml` names its runbook in `runbook_url`. A runbook is
`docs/runbooks/<alert>.md` with these five sections, in this order, which `scripts/__tests__/runbook-links.test.ts`
checks for every rule that is turned on:

1. `## What it means`: what fired, what customers feel, what it does not mean.
2. `## Dashboard`: where to look (the dashboards of OPS-04 step 5 once M2 has them; until then the Explore queries).
3. `## First 5 minutes`: checks, in order, that tell the likely causes apart.
4. `## Mitigations`: what to do for each cause, safest first.
5. `## When to escalate`: when to raise the severity, page the second person or call the owner of the issue named in the
   rule's `owner` label.

A runbook people start (its `alerts` is `[]`) has no fixed sections: it says when to use it, the steps, and when to
escalate.

Rules for every runbook: no secret, token, customer data or email address in a runbook, a query or a pasted log line;
logs are found by `request_id`, `trace_id`, `org_id` or `workspace_id` (docs/cloud/observability.md). A rule written for a
metric whose issue is not on `main` yet carries `enabled: "false"` and `waits_for`; that issue adds its runbook.

## Runbooks

| Runbook | Owner | Alerts | Severity | Last reviewed |
|---|---|---|---|---|
| [abuse.md](abuse.md) | OPS-13 | `AbuseMining` (page), `AbuseSignal`, `AbuseDetectorStale`, `AbuseSourceFailing` (ticket) (OPS-13); also suspending and unsuspending, started from abuse reports and security incidents | page, ticket | 2026-12-10 |
| [account-recovery.md](account-recovery.md) | PLT-03 | started by people: a person cannot sign in; both paths of D4, single sign-on and the break-glass (PLT-03) | by the case | 2026-12-03 |
| [ai-provider-outage.md](ai-provider-outage.md) | OPS-09 | started by people: tasks fail with an AI provider's errors; telling a provider's outage from ours, one person's key | by the case | 2026-12-03 |
| [api-availability.md](api-availability.md) | OPS-04 | `ApiAvailabilityBudgetBurnFast`, `ApiAvailabilityBudgetBurnSlow` (page), `ApiAvailabilityBudgetBurnTicket`, `ApiServerErrors` (ticket) | page, ticket | 2026-11-30 |
| [api-latency.md](api-latency.md) | OPS-04 | `ApiLatencyP95` (page), `ApiLatencyP99` (ticket) | page, ticket | 2026-11-30 |
| [backups.md](backups.md) | OPS-06 | `BackupDumpMissing`, `BackupBucketUnprotected` (page), `BackupDumpLate`, `BackupVolumesOverdue`, `BackupCopiesOverdue`, `DrDrillOverdue`, `DrDrillFailed`, `DrRestoreOverTarget` (ticket) (OPS-06) | page, ticket | 2026-12-10 |
| [cannot-connect.md](cannot-connect.md) | PLT-08 | started by people: a person cannot connect to their workspace; the gateway's close codes and metrics (PLT-08) | by the case | 2026-12-03 |
| [capacity.md](capacity.md) | OPS-13 | `RunnersNearCapacity` (OPS-13) | ticket | 2026-11-30 |
| [code-index.md](code-index.md) | SAG-07 | `CodeIndexSearchesFailing` (SAG-07); also rebuilding one workspace's index and the switch `specs.code_index` | ticket | 2026-12-02 |
| [collector-dropping-data.md](collector-dropping-data.md) | OPS-04 | `CollectorDroppingData` | ticket | 2026-11-30 |
| [comms-templates.md](comms-templates.md) | OPS-09 | started by people: status page and email texts for an incident's start, updates, resolved, planned maintenance and a security notice | n/a | 2026-12-03 |
| [data-breach.md](data-breach.md) | OPS-07 | started from security-incident.md when personal data may have been exposed: who decides, who is told and by when, the decision log (OPS-07) | at least SEV2 | 2026-12-03 |
| [dr-drill-log.md](dr-drill-log.md) | OPS-06 | started by people: every restore drill and real restore, with the RPO and RTO achieved (OPS-06) | n/a | 2026-12-10 |
| [email-delivery.md](email-delivery.md) | PLT-12 | started by people: an email that did not arrive, an outbox backlog, bounces and suppressions (PLT-12) | by the case | 2026-12-03 |
| [gateway-token.md](gateway-token.md) | HND-05 | `GatewayTokenHandshakeFailuresHigh` (ticket) (HND-05): the desktop app's token connections to cloud workspaces | ticket | 2026-12-10 |
| [github-app.md](github-app.md) | PLT-05 | started by people: rotating the App's private key, webhook secret and client secret; redelivering lost webhooks (PLT-05) | by the case | 2026-12-03 |
| [github-outage.md](github-outage.md) | PLT-05 | started by people: GitHub is down or degraded; what still works, the status page, catching up (PLT-05) | by the case | 2026-12-03 |
| [handoff-cloud-runs.md](handoff-cloud-runs.md) | HND-02 | `HandoffCloudRunsFailing`, `HandoffRunnerUnavailable` (HND-02) | ticket | 2026-12-03 |
| [keys.md](keys.md) | PLT-09 | started by people: rotating the master key, a suspected key leak, decrypt failures (PLT-09) | at least SEV2 for a leak | 2026-12-03 |
| [kill-switches.md](kill-switches.md) | OPS-16 | `KillSwitchChanged`, `FlagRulesUnreadable` (OPS-16); also how to turn a feature off during any incident | ticket | 2026-12-03 |
| [oauth.md](oauth.md) | HND-06 | `OAuthVerifyErrors` (page), `OAuthRegistrationsHigh`, `OAuthRefreshReuseHigh` (ticket) (HND-06); also revoking an OAuth client's grants | page, ticket | 2026-12-02 |
| [object-storage.md](object-storage.md) | PLT-17 | started by people: `storage.ts check` failures, stuck uploads, quota disputes, restoring an object version (PLT-17) | by the case | 2026-12-03 |
| [privacy-requests.md](privacy-requests.md) | OPS-07 | `PrivacyDeletionOverdue`, `PrivacyDeletionStepFailing`, `PrivacyExportsFailing` (OPS-07); also requests that arrive by email: deleting an account, "what do you hold about me", content inside an organisation | ticket | 2026-12-02 |
| [region-failover.md](region-failover.md) | OPS-06 | started by people: bringing an environment back in its backup region after a region loss (OPS-06) | SEV1 | 2026-12-10 |
| [restore-database.md](restore-database.md) | OPS-06 | started by people: rows deleted or changed by mistake, a corrupted database; point in time or a dump into a new database (OPS-06) | by the case | 2026-12-10 |
| [restore-object.md](restore-object.md) | OPS-06 | started by people: an object in `objects` deleted or overwritten by mistake, back to its previous version (OPS-06) | by the case | 2026-12-10 |
| [restore-secrets.md](restore-secrets.md) | OPS-06 | started by people: a platform secret lost, overwritten or leaked, a key scheduled for deletion (OPS-06) | by the case | 2026-12-10 |
| [restore-workspace.md](restore-workspace.md) | OPS-06 | started by people: a workspace volume lost or corrupted, restored from its snapshot (OPS-06) | by the case | 2026-12-10 |
| [runner-failed.md](runner-failed.md) | PLT-07 | started by people: a workspace stuck in `failed`; restoring a deleted workspace within its retention time (PLT-07) | by the case | 2026-12-03 |
| [runner-wake.md](runner-wake.md) | RUN-08 | started by people: a runner that does not wake, scheduled times missed, threads resumed too often (RUN-08) | by the case | 2026-12-03 |
| [security-incident.md](security-incident.md) | OPS-05 | started from other runbooks (OPS-05) | at least SEV2 | 2026-12-03 |
| [source-sign-in-misuse.md](source-sign-in-misuse.md) | WEB-16 | `SourceSignInMisuse` (WEB-16) | ticket | 2026-12-01 |
| [specs-automations.md](specs-automations.md) | SAG-04 | `SpecsAutomationsSchedulerLag`, `SpecsAutomationRunsFailing` (SAG-04); also finding a run, pausing one organisation, the switch `specs.automations` and webhook refusals | ticket | 2026-12-04 |
| [specs-attachment-jobs.md](specs-attachment-jobs.md) | SPC-17 | `SpecsAttachmentJobsDead` (SPC-17); also an attachment stuck in "Still checking this file" | ticket | 2026-12-03 |
| [specs-agent-chat.md](specs-agent-chat.md) | SAG-09 | `SpecsAgentChatTurnsFailing`, `SpecsAgentChatToolsUnreachable` (SAG-09); also ending a stuck answer and the switch `specs.agent_chat` | ticket | 2026-12-04 |
| [specs-agent-jobs.md](specs-agent-jobs.md) | SAG-01 | `SpecsAgentJobsFailing`, `SpecsAgentDailyCostReached` (SAG-01); also finding a job by id and ending stuck jobs | ticket | 2026-12-02 |
| [specs-checks-stopped.md](specs-checks-stopped.md) | SPC-08 | `SpecsChecksStopped` (SPC-08) | ticket | 2026-12-02 |
| [specs-collab-not-syncing.md](specs-collab-not-syncing.md) | SPC-02 | `SpecsCollabFanoutDisconnected` (page), `SpecsCollabMaterializeFailing`, `SpecsCollabSchemaRejections` (ticket) (SPC-02); also for "documents not syncing" reports from people (SPC-02's runbook item for OPS-09) | page, ticket | 2026-11-30 |
| [specs-collab-persist-slow.md](specs-collab-persist-slow.md) | SPC-02 | `SpecsCollabPersistSlow`, `SpecsCollabBufferHigh` (SPC-02) | page | 2026-11-30 |
| [specs-mcp.md](specs-mcp.md) | HND-01 | `SpecsMcpToolFailures` (page), `SpecsMcpRateLimitedHigh` (ticket) (HND-01) | page, ticket | 2026-12-03 |
| [specs-pr-sync.md](specs-pr-sync.md) | SPC-12 | `SpecsPrSyncDeliveriesLost`, `SpecsPrSyncGraphqlErrors`, `SpecsPrSyncJobsDead` (SPC-12) | ticket | 2026-12-03 |
| [specs-drift-checks.md](specs-drift-checks.md) | SAG-06 | `SpecsDriftChecksCouldNotRun`, `SpecsDriftGitHubErrors` (SAG-06); also finding a pull request's checks and retrying stale ones | ticket | 2026-12-03 |
| [specs-feedback.md](specs-feedback.md) | SAG-05 | `SpecsFeedbackFormSpam`, `SpecsFeedbackFormErrors` (SAG-05); also rotating a form's link, the switch `specs.feedback_form` and removing spam | ticket | 2026-12-03 |
| [specs-link-checks.md](specs-link-checks.md) | SPC-09 | `SpecsLinkChecksFailing` (SPC-09); also what people see while checks fail | ticket | 2026-12-03 |
| [specs-search-index.md](specs-search-index.md) | SPC-14 | `SpecsSearchIndexBehind` (SPC-14); also rebuilding a project's search index | ticket | 2026-12-04 |
| [specs-search-slow.md](specs-search-slow.md) | SPC-14 | `SpecsSearchSlow` (SPC-14) | ticket | 2026-12-04 |
| [specs-skills-library.md](specs-skills-library.md) | SAG-03 | `SpecsSkillsLibraryRunnerBundlesFailing` (SAG-03); also started by people: a bad library skill, finding a version by its SHA-256, forcing a sync, the switch `specs.skills_library` | ticket | 2026-12-10 |
| [specs-knowledge.md](specs-knowledge.md) | SAG-02 | `SpecsKnowledgeIngestFailing`, `SpecsKnowledgeExtractUnavailable`, `SpecsKnowledgeJobsDead` (SAG-02); also a person's report of one knowledge file that fails | ticket | 2026-12-03 |
| [specs-restore-mismatch.md](specs-restore-mismatch.md) | SPC-06 | `SpecsVersionRestoreMismatch` (SPC-06) | page | 2026-12-03 |
| [specs-suggestions-apply.md](specs-suggestions-apply.md) | SPC-04 | `SpecsSuggestionsApplyFailing` (SPC-04) | ticket | 2026-12-02 |
| [specs-versions-prune.md](specs-versions-prune.md) | SPC-06 | `SpecsVersionsPruneDead` (SPC-06) | ticket | 2026-12-03 |
| [specs-work-items-generate.md](specs-work-items-generate.md) | SPC-10 | `SpecsWorkItemsGenerateDead`, `SpecsWorkItemsSyncFailing` (SPC-10); also generating the items of one spec by hand | ticket | 2026-12-03 |
| [specs-work-items-list-slow.md](specs-work-items-list-slow.md) | SPC-11 | `SpecsWorkItemsListSlow` (SPC-11); also finding a slow view's filters and plan | ticket | 2026-12-03 |
| [sso.md](sso.md) | PLT-18 | `SsoSignInFailuresHigh`, `SsoBreakGlassFrequent`, `SsoCertificateExpiring` (PLT-18) | ticket | 2026-12-02 |
| [support-escalation.md](support-escalation.md) | OPS-09 | started by people: when a support ticket becomes an incident | n/a | 2026-12-03 |

## Reviews

A runbook that is not read against the system goes wrong quietly: a renamed metric, a command that changed, a
dashboard that moved. So every runbook is reviewed at least every 90 days.

- **Monthly.** On the first of each month the Runbook review workflow (`.github/workflows/runbook-review.yml`, running
  `scripts/runbooks/review-due.ts`) keeps one open issue, "Runbooks due for review" (label `runbooks: review due`),
  listing every runbook whose `last_reviewed` is more than 90 days old, with its owner. It updates the issue while it
  stays open and closes it when none is due. Run it by hand with `today` set to a later date to see what a future
  month opens, or with `dry_run`.
- **Quarterly.** In the first week of each quarter, on-call and the owners of the runbooks due go through the issue: for
  each runbook, read it against the system as it is (every command, query, dashboard and link still works and says
  what it does), fix what is wrong, then set `last_reviewed` to the day of the review in its front matter and in the
  table above, in the same commit.
- **After an incident.** A runbook that was followed during an incident is reviewed as part of its follow-up; a
  runbook that was missing is written then.
