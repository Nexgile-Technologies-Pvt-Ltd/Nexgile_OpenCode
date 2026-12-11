---
owner: OPS-04
last_reviewed: 2026-12-10
alerts: [RunnerHandshakeKeyFailures, RunnerTrustRecordMismatch, RunnerCannotPush, RunnerCloneFailures, RunnerGitLabRequestsFailing, RunnerCredentialsLocked, RunnerDiskFull, RunnerBrowserCrashLoop, RunnerBrowserPrivateAddresses, RunnerBrowserFramesDropped, RunnerTerminalHostRestarts, RunnerChannelErrors, RunnerLanguageServerRestarts, RunnerArtifactJobsFailing, RunnerMissedSchedule, RunnerAutoResumeLimit, RunnerSilent, RunnerCaExpiring, RunnerCaExpiringSoon, RunnerEgressProbing, RunnerOutOfMemory, RunnerFileToolRefusals, RunnerProviderSetupsFailing, RunnerSignInReplay, RunnerNotReady, RunnerUnhandledRejections, RunnerEventLoopLag, RunnerTelemetryDropped, RunnerUsageNotMetered, RunnerExits]
---
# Runner tickets

Status: Draft (OPS-04 M2, #463). The ticket alerts of the RUN issues' "Alerts" rows, in
`infra/observability/alerts/runners.yaml` (and `RunnerExits` in `infra/observability/alerts/logs/platform-logs.yaml`).
Each opens a ticket for the owner named in its `owner` label; none pages. The runner's pages have runbooks of their
own: [runner-volume-claim.md](runner-volume-claim.md), [runner-metadata-address.md](runner-metadata-address.md),
[runner-sandbox.md](runner-sandbox.md). How the runner works is [apps/cloud-runner/README.md](../../apps/cloud-runner/README.md);
its metrics and log events are listed there and in `apps/cloud-runner/src/telemetry/metrics.ts`.

Most of these are about one workspace (the alert carries `nexgile_workspace_id`); a few are across runners. One
workspace: read its runner's lines, fix or tell its people. Across runners: look for a deploy first.

## What it means

### Runner handshake keys

RUN-01: runners refused browser connections because the connection token's signature or issuer did not verify
(`runner.handshake` with `reason` `signature` or `issuer`). Either the runner's copy of the platform's signing keys is
stale (`runner.jwks_fetch` failing; a signing key rotated, `KeyRotationOverdue`), or someone presents tokens we did not
sign. People cannot open the workspace. Fix the key fetch (the platform's keys route, the runner's egress to it); a
restart of the runner fetches the keys again. Tokens we did not sign from many addresses: [security-incident.md](security-incident.md).

### Trust record mismatch

RUN-05: the workspace's two trust records disagreed, or one could not be read (`trust.record_mismatch`). The runner
treats the folder as not trusted until they agree, so hooks and project settings do not run. Usually a volume restored
from an older snapshot, or a write cut by a crash; read `trust.reconcile` for what it did. The person can trust the
folder again; repeated mismatches on one workspace go to RUN-05.

### Workspace cannot push

RUN-03: the runner could not refresh the workspace's GitHub installation token while Git asked it for credentials
(`github.token_refresh` errors with `git.credential_request`), so pushes and fetches fail. Causes: the GitHub App was
removed from the repository or the installation suspended (the organisation's admin fixes it in GitHub), the
platform's token route failing (`runner.platform_call` errors), or GitHub down ([github-outage.md](github-outage.md)).

### Clone failures

RUN-03: more than 10% of clones across runners failed for 30 minutes (`github.checkout` lines with their error).
GitHub down or rate limiting (`GitHubRateLimitLow`), the egress allow-list refusing a host after a change, or a
platform token problem as above.

### GitLab requests failing

RUN-19: more than 20% of the runners' GitLab API calls failed for 30 minutes (`gitlab.request` by operation and
result). GitLab down, tokens expired or revoked (`git.host_tokens`), or a self-managed GitLab the egress rules do not
reach.

### Credentials locked

RUN-04: the workspace's credential store could not be read with its data keys for 5 minutes (`credentials.locked`,
`data_key.fetch`). Saved AI connections and Git host tokens are unavailable to the workspace. The platform's data key
route failing (see [secret-decryption.md](secret-decryption.md) if platform-api fails to decrypt too), or the volume's
store damaged. A restart retries the fetch; a damaged store means the person signs in again.

### Runner disk

RUN-09: the workspace's `/data` volume is more than 90% full (`runner.disk`). Writes fail when it is full: files, Git,
the session store. Tell the workspace's people (big build outputs, caches, `node_modules` of many worktrees); a larger
resource class gets a larger volume. Many workspaces at once after a release: a runner change writes too much
(`runner.trash`, `runner.uv_cache`).

### Browser crash loop

RUN-06: the agent's Chromium crashed more than 3 times in 10 minutes, so browser calls pause for 5 minutes
(`runner.browser` lines). Usually memory (`RunnerOutOfMemory` on the same workspace) or one page that crashes the
renderer. Across many workspaces after a runner image deploy: the Chromium in the image; `cloud.browser_tool`
([kill-switches.md](kill-switches.md)) stops it while the image is rolled back.

### Browser probing private addresses

RUN-06: the agent's browser was refused more than 20 private addresses in 10 minutes (`runner.browser_refused`,
`reason="private_address"`). The refusals worked; the pattern is a page or a prompt injection steering the agent to
scan the network. Read what the agent was browsing; repeated or many workspaces: [abuse.md](abuse.md).

### Browser frames dropped

RUN-14: the browser live view dropped more than half of its frames across runners for 15 minutes (`runner.browser_counters`).
Watchers are too slow: the gateway's added latency (`GatewayAddedLatencyP95`, [gateway-latency.md](gateway-latency.md))
or the egress bandwidth of the runner hosts. The agent's work is not affected, only the view.

### Terminal host restarts

RUN-07: the workspace's terminal host (the pty host) restarted more than 3 times in 10 minutes (`pty_host.exited`,
`pty_host.error`). Open terminals are lost each time. Memory (`RunnerOutOfMemory`), or a bug in the pty host after a
runner image deploy.

### Channel errors

RUN-10: more than 5% of runner calls across runners ended `HANDLER_ERROR` for 15 minutes (`runner_rpc_requests_total`
by `namespace`; `runner.captured_error` lines with the request id). A handler throwing: almost always a runner image
deploy. Group by namespace to find it; roll the image back if it is broad.

### Language server restarts

RUN-13: language servers of the workspace restarted more than 20 times in 30 minutes (`lsp.server_state` by
language). One server crash-looping on that repository (a version the repository pins, memory); the person loses
diagnostics and go-to-definition, nothing else. A ticket for RUN-13 with the language.

### Artifact jobs failing

RUN-15: more than 20% of artifact jobs (render checks, drawn exports, posters) across runners failed in 30 minutes,
with at least 50 jobs (`artifact.job` by kind and result). The headless browser or the renderer in the image; one kind
failing alone is that kind's bug.

### Missed schedule

RUN-08: a scheduled task of the workspace passed while its runner was stopped (`schedule.missed`), while task starts
were on (the alert waits while `cloud.tasks.start` is off). A wake at the task's time failed: follow
[runner-wake.md](runner-wake.md) ("A runner that does not wake").

### Auto-resume limit

RUN-08: a thread of the workspace reached the limit of automatic resumes after wakes (`thread.auto_resumed` with the
limit result). Something stops the runner while the thread runs, again and again: [runner-wake.md](runner-wake.md)
("Threads resumed too often").

### Silent runner

RUN-08: platform-api shows a runner as running, but it has not sent a heartbeat for more than 90 s
(`runner_heartbeat_age_seconds`). The runner process is hung or cannot reach the platform. The reconciler's readiness
checks decide whether to restart it; if it stays silent, stop and start the workspace and read its last lines
(`heartbeat.sent`, `runner.platform_call`).

### Runner CA expiring

OPS-11: the runner CA that platform-api signs every runner's certificate with (`RUNNER_TLS_CA_FILE` and
`RUNNER_TLS_CA_KEY_FILE`, `RUNNER_PROVIDER=kubernetes`) expires within 45 days (RunnerCaExpiring) or 14 days
(RunnerCaExpiringSoon), by `runner_tls_ca_expiry_timestamp_seconds`, the earliest of the platform-api instances. In
its last 30 days new runners' certificates end when it does; in its last hour no runner is created, and once it has
expired no workspace can start. A value of 0 means the files do not load (a half-written rotation: platform-api logs
`runner CA:` errors on creates). Rotate it as [runner-hosting.md](../cloud/runner-hosting.md#the-runner-ca) says:
the new certificate joins the old one in the CA file and the key is the new one. platform-api reads both files again
when they change, so no restart; the alert clears at the next scrape.

### Egress probing

RUN-09: the workspace was refused more than 50 private addresses in 10 minutes (`egress.decision`,
`reason="private_address"`). The refusals worked; something in the workspace is scanning the network. Read which
process ran (the lines before); repeated: suspend the workspace (`bun run admin suspend --workspace <id> …`) and
follow [abuse.md](abuse.md). The metadata address pages instead ([runner-metadata-address.md](runner-metadata-address.md)).

### Out of memory

RUN-09: processes in the workspace were killed for memory 3 times in 10 minutes (`runner_oom_kills_total`, from the
cgroup's `memory.events`). Builds, test runs or language servers bigger than the resource class. Tell the workspace's
people; a larger class is the fix. Many workspaces after a runner image deploy: the runner itself uses more.

### File tool refusals

RUN-16: the agent's file tools were refused more than 20 runner paths in 10 minutes (`sandbox.file_tool_refused`, by
the path's class). The agent keeps trying to read the runner's own files (tokens, the config folder): a prompt
injection or a confused agent. The refusals worked; read what the agent was doing and tell the organisation if content
steered it.

### Provider setups failing

RUN-11: more than half of one AI provider's connection setups across runners failed in 30 minutes (`provider.setup` by
provider and result). The provider down or changed ([ai-provider-outage.md](ai-provider-outage.md)), or its endpoint
refused by the egress rules (`provider.endpoint_refused`).

### Sign-in replay

RUN-11: more than 20 provider sign-ins across runners came back with a state that did not match in 10 minutes
(`provider.signin`, `state_mismatch`): people pasted the address or code of another sign-in. A few is confusion; many
is someone handing people their own sign-in to paste (phishing for a subscription). `cloud.signin`
([kill-switches.md](kill-switches.md)) stops new sign-ins; [security-incident.md](security-incident.md) if it is an
attack.

### Runner not ready

RUN-12: the workspace's runner has reported not ready for 5 minutes (`runner.ready_changed` names the failing check).
The gateway refuses new connections to it. Fix the check it names (the sandbox: [runner-sandbox.md](runner-sandbox.md);
the platform unreachable: the network); stop and start the workspace if it does not recover.

### Unhandled rejections

RUN-12: the runner logged more than 10 unhandled rejections in 10 minutes (`runner.unhandled_rejection`, with the
stack). Not fatal, but each is a bug and often a feature silently not working. A ticket for the owner of the code in
the stack.

### Event loop lag

RUN-12: the runner's event loop has lagged more than 1 s for 10 minutes. Everything in the workspace is slow: calls,
terminals, the live view. Heavy synchronous work in the runner (a huge file listing, a big diff) or CPU starved by the
workspace's own processes; a restart clears the first, a larger class the second.

### Runner telemetry dropped

RUN-12: more than 10% of runners are dropping telemetry (`runner.telemetry_export_failed`): the collector is down or
slow ([collector-dropping-data.md](collector-dropping-data.md)). Metrics and traces of those runners are missing, so
other runner alerts may be blind meanwhile.

### Usage not metered

RUN-12: the runner dropped usage events (`usage.ai_tokens` or `session.turn_finished`) that never reached the
platform (`runner.events_outbox`). That usage is neither counted nor billed. Check the platform's events route
(`RunnerEventsRejected`, [platform-tickets.md](platform-tickets.md#runner-events-rejected)); the drop is permanent, so
note the workspace and period for PLT-11.

### Runner exits

RUN-12: the workspace's runner exited with code 70 (an internal error) more than 3 times in 30 minutes (platform-api's
`runner_crashed` lines with `exit_code`). PLT-07 restarts it and gives up after `RUNNER_MAX_RESTARTS`
(`RunnerCrashLoop`, [runner-start.md](runner-start.md#runner-crash-loop)). The runner's last lines before each exit
(`runner.crash`) have the error.

## Dashboard

The runners dashboard (by workspace and instance). In Explore, the metric of the alert by `nexgile_workspace_id` and
`instance`, and the runner's lines: `{service_name="nexgile-runner"} | json | workspace_id="<id>"`, with the event
named above. platform-api's view of the workspace: `{service_name="nexgile-platform-api"} | json | workspace_id="<id>"`.

## First 5 minutes

1. One workspace or many? The alert's labels say; for an across-runners alert, group its metric by
   `nexgile_workspace_id`.
2. Many: did a runner image deploy go out (the deploy markers)? Did the platform or a provider (GitHub, GitLab, an AI
   provider) have trouble at the same time?
3. One: read that runner's lines around the first increase, with the event named in the alert's section above.

## Mitigations

The section of each alert says what fixes it. In general: a runner image deploy behind it is rolled back with OPS-03's
`cloud-rollback.yml`; one workspace is stopped and started; abuse is suspended (`bun run admin suspend --workspace
<id>`, OPS-13); a feature that harms is turned off with its switch ([kill-switches.md](kill-switches.md)).

## When to escalate

- The same alert on many workspaces for 30 minutes, or people unable to work: raise an incident (SEV3, SEV2 if a
  feature is down for everyone) and call the owner in the alert's `owner` label.
- Anything that looks deliberate (probing, refused handshakes from many addresses, sign-in replay): follow
  [security-incident.md](security-incident.md).
- Otherwise the ticket goes to the owner in the alert's `owner` label in working hours.
