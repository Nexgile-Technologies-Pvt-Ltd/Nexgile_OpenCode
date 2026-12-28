# The audit log

Who did what, when and from where in an organisation: who invited a member, changed a role, connected a repository,
changed a secret. platform-api writes one audit event per security-relevant change, in the same transaction as the
change (PLT-10). Owners, admins and the members they make [auditors](organisations-and-roles.md#auditors) read and export
their organisation's log; the platform keeps events that belong to no organisation (sign-ins, refusals of outsiders) in a log of its own.

## How a module records an event

Every product writes through one interface, `AuditSink` (`apps/platform-api/src/audit/sink.ts`), which handlers get as
`deps.auditSink`:

```ts
await deps.auditSink.record(
  {
    action: 'member.role_changed',            // an entry of the catalogue below; another name does not compile
    orgId: tx.orgId,                          // null for a platform event
    actor: { type: 'user', id: userId },
    target: { type: 'user', id: memberId },
    outcome: 'success',
    details: { from: 'viewer', to: 'editor' }, // checked against the action's schema
    requestId: ctx.requestId, ip: ctx.clientIp, userAgent,
  },
  orgScope(ctx).tx,                           // the change's own transaction
)
```

- **Same transaction.** The row commits or rolls back with the change, so a failed audit write fails the change. An
  organisation route that names its action (`audit: 'org.updated'`) gets its success row written by the binder inside
  the route's transaction. Refusals (`authz.denied`) and failures are written on their own: nothing changed.
- **Catalogue.** `action` must be an entry of `src/audit/catalogue.ts`; `details` is parsed with the action's
  `z.strictObject` schema and `target.type` checked against the entry. A row with the outcome `denied` or `failure` may lack
  details: many are known only once the change is made. In `development` and `test` a mismatch throws.
  In `staging` and `production` the row is stored with `details = { "invalidDetails": true }` and
  `audit_details_invalid_total{action}` is incremented, so a wrong schema never blocks the person's action.
- **Text PostgreSQL refuses.** A NUL character or an unpaired UTF-16 surrogate anywhere in `details` or the text fields
  becomes U+FFFD, so such input can never make a change go unrecorded.
- **Ids, not people.** Rows hold ids, codes and counts, never a person's name or email address (an invitation stores
  the address only as its SHA-256), and never a secret. `ip` and `user_agent` stay in their columns for security
  review. Names are joined at read time, so deleting a person never rewrites a row.
- **Only the audit module writes `audit_events`.** `src/audit/__tests__/catalogue.test.ts` fails when another source
  file names the table, and when platform-api imports the `@nexgile/shared/audit` barrel (which pulls in the desktop's
  session storage) instead of `@nexgile/shared/audit/chain`, `/csv` or `/types`.
- **Runner events.** Actions that happen inside a workspace runner (RUN-05's `repository.trusted`, RUN-11's
  `llm_connection.saved` and `llm_connection.deleted`, RUN-18's `browser_secret.*` and `browser_project_file.*`)
  arrive as PLT-15 runner events; `auditRunnerEventSink` (`src/audit/runner-event-sink.ts`) records the types the catalogue lists with
  `actor.type = 'runner'` and the person the event names. PLT-15's `createRunnerControl` wires it, with the
  activity sink, as its default sinks ([runner-control-channel.md](runner-control-channel.md#events)).
- **Deliveries to runners.** `git.token.issued` names the runner instance when PLT-15 hands a token to a runner;
  `runner.protector_key_delivered` lists key ids and `secret.delivered` secret names (once per runner instance and
  secrets version), never a key or a value.

### Adding an action

Add its entry to `AUDIT_ACTIONS` in the same change as the code that records it: the target type, a
`z.strictObject` of ids, codes and counts (every string with a `max()` of at most 200; no key named `email`, `name`,
`displayName`, `token`, `secret`, `password`, `key` or `value`), an optional `activity` verb, a one-line description and
a sample. Then regenerate the table below:

```sh
cd apps/platform-api && bun scripts/audit.ts catalogue --markdown
```

## The hash chain

Each organisation's events form one chain; events without an organisation form the platform chain (`chain_id`
`00000000-0000-0000-0000-000000000000`). A row is written unsealed, then the `audit.seal` job of the worker role
(every 2 s, `Db.system('audit.seal')`) gives it its place: `seq` (1, 2, … per chain), `prev_hash` (the previous row's
hash, 64 zeros for the first) and `hash` = sha256(`prev_hash` + the row's canonical line), and moves the chain's head
in `audit_chain_heads` in the same transaction.

- **Canonical line** (`apps/platform-api/src/audit/canonical.ts`): `JSON.stringify({ seq, prevHash, type:
  'platform_event', id, orgId, timestamp, actor: { type, id }, action, target, outcome, requestId, ip, userAgent,
  details })`, with `null` for missing values, `timestamp` as ISO 8601 UTC with milliseconds and `details` keys sorted
  at every depth (PostgreSQL `jsonb` does not keep key order).
- **Order.** Rows are sealed in batches of up to 1,000 per chain `order by occurred_at, id`. A row committed late is
  sealed in a later batch with a higher `seq`: `seq` is the order of the chain, not of `occurred_at`. Writes never wait
  for the chain; two sealers on one chain take turns on its head row, so `seq` never repeats, and a sealing
  transaction that fails or whose worker dies is rolled back whole.
- **Who may change what.** `nexgile_app` (requests) may only insert and read audit rows. `nexgile_system` may set
  `seq`, `prev_hash`, `hash` and `sealed_at`, once, on an unsealed row, and delete rows older than 90 days. The trigger
  `audit_events_guard` refuses, for every role, any other change, a change to a sealed row and the deletion of a row
  younger than 90 days. `chain_id` is set by an insert trigger from `org_id`, so a release that does not know the
  column still writes valid rows.

### What the chain proves, and what it does not

Editing, deleting or reordering sealed rows is detected unless the person also rewrites every later hash, the chain
head and every anchor, including the copies of the heads in the log store (`audit.anchor` log lines). It does not
prevent changes: someone with superuser rights can still change rows; the chain makes it visible.

## Who can read it

Owners and admins of an organisation (`audit.read`, PLT-04), and every member they make an
[auditor](organisations-and-roles.md#auditors), through a session or an API token with the `audit:read`
scope (PLT-14). Any other editor or viewer gets 403 and someone outside the organisation 404; each refusal is itself an
`authz.denied` event. Platform events (no organisation) are in no organisation's log. Rows hold ids, never names or
email addresses of the organisation's people: the list shows a person's current display name next to their id, and
`null` for someone who is no longer a member, so no sealed row ever needs rewriting. An operator of Nexgile is the one
actor whose id is not made by the platform: it is what the operator gave the admin command as `--operator`, by the
runbooks their work address. The list shows "Nexgile support" for it; the details of the event and an export hold it,
so an organisation sees who of support acted for it.

## Searching

`GET /api/v1/orgs/:orgId/audit-events` (route `audit.list`), newest first (`occurredAt`, then `id`), 25 a page by
default (`limit` 1 to 100, `nextCursor` for the next page):

| Query | Meaning |
|---|---|
| `from`, `to` | ISO 8601 with `Z` or an offset; `from` inclusive, `to` exclusive. At most 400 days apart; the last 30 days when `from` is left out. Without `to` there is no upper bound. |
| `action` | Up to 20 values (repeat the key); each an action name (`member.removed`) or a prefix (`member.*`). |
| `actorType`, `actorId` | `user`, `api_token`, `runner`, `system`, `webhook`, `anonymous` or `operator`; the actor's id. |
| `targetType`, `targetId` | The target of the event (`organization`, `user`, `invitation`, …), as the table of [what is recorded](#what-is-recorded) names it: a change to a member has the target `user`. |
| `outcome` | `success`, `denied` or `failure`. |

Each item: `{ id, occurredAt, actor: { type, id, displayName }, action, target, outcome, ip, userAgent, requestId,
details, sealed, chainSeq }`. `sealed` is false for the few seconds before the sealer puts the row in its chain. The
list allows 60 calls a minute per person (an API token counts as its person, and has [its own limits](rest-api.md#rate-limits)
on top) and 600 a minute per organisation; answers are never cached (`Cache-Control: no-store`).

```sh
curl -s -b jar.txt "$BASE/api/v1/orgs/$ORG/audit-events?action=member.*&limit=10"
```

## Following it from a monitoring system

A monitoring system (SIEM: Splunk, Microsoft Sentinel, Elastic and others), or a script, follows the log with
`GET /api/v1/orgs/:orgId/audit-events/follow` (route `audit.follow`) and an API token with the scope `audit:read`. The page Audit log
shows the address and a call to try under **Connect a monitoring system**.

| Query | Meaning |
|---|---|
| `after` | the place in the hash chain after which to read: the `after` of the last answer. 0, the default, is from the oldest event kept; `latest` answers no events and the place to go on from, for whoever wants only what happens from now on |
| `limit` | 1 to 1,000 events, 1,000 by default |

The answer is `{ items, after, more }`: the events as `audit.list` gives them, oldest first; the `after` of the next question; and
whether there are more already.

```sh
after=0
while true; do
  answer=$(curl -fsS -H "Authorization: Bearer $NEXGILE_TOKEN" "$BASE/api/v1/orgs/$ORG/audit-events/follow?after=$after") || { sleep 60; continue; }
  jq -c '.items[]' <<<"$answer" >> audit.jsonl
  after=$(jq .after <<<"$answer")
  [ "$(jq .more <<<"$answer")" = true ] || sleep 60
done
```

- **Nothing is missed and nothing comes twice**, because the events come in the order of the chain (`chainSeq`), which only grows at
  its end. Reading by time could miss an event: one that is committed late has an earlier `occurredAt` than what was read before.
- An event comes when the sealer has given it its place, a few seconds after it happened.
- Keep `after` with what you stored. If the system stops, it goes on from there when it runs again, for as long as the
  [retention](#retention) keeps the events: the `chainSeq` of the first event is `after` + 1, and more when older events are gone already.
- 60 calls a minute for a person or token, and 600 for the organisation, separate from the ones of the list.
- Use a service token (**Settings**, **API tokens**) with the role Admin and only this scope: it does not depend on one person. An
  auditor makes one of their own, which ends with their right.

## Exporting

`POST /api/v1/orgs/:orgId/audit-events/export` (route `audit.export`; in cookie mode with `Origin` and
`X-CSRF-Token`) with `{ "format": "jsonl" | "csv", "from": "…", "to": "…", "filters": { … } }`, where `filters` takes
the query fields above (`action` as an array). The answer is the file itself, with
`Content-Disposition: attachment; filename="audit-<slug>-<from date>-<to date>.<ext>"` and `Cache-Control: no-store`;
in code, `client.download('audit.export', …)` returns the raw `Response`.

- Only sealed rows, in chain order, up to the chain head when the export started (the header's `sealedThrough`): when
  sealing is behind, the newest events are not in the file yet.
- JSON Lines (`application/x-ndjson`): an `audit_export` header (`scope`, `requestedBy`, `filters`, `sealedThrough`),
  one `platform_event` per event, and `audit_export_end` with `counts.platformEvents`; the records are described in
  [Audit export](../audit-export.md). The file is hash-chained like a desktop export, so the desktop's Settings,
  Enterprise, "Verify a file…" checks it, as does `verifyAuditJsonl` (`packages/shared/src/audit/chain.ts`):

  ```sh
  bun -e "import { verifyAuditJsonl } from './packages/shared/src/audit/chain.ts'; console.log(verifyAuditJsonl(await Bun.file('/tmp/audit.jsonl').text()))"
  ```

  Each event also carries the database chain's `chainSeq` and `chainHash`, and the fields that chain hashes, so an
  unfiltered export can be checked row by row against `audit_chain_heads` and the daily anchors.
- CSV (`text/csv`): the columns `seq, timestamp, actor_type, actor_id, actor_name, action, target_type, target_id,
  outcome, ip, user_agent, request_id, details, chain_seq, chain_hash`. Every cell, and every string inside the
  `details` JSON, that starts with `=`, `+`, `-`, `@`, tab or CR gets a leading `'`, so a spreadsheet never runs it as
  a formula. CSV is for reading; only JSON Lines can be verified.
- Limits: one export at a time per organisation (409 `conflict` with `reason: "export_running"`), 5 an hour per
  organisation (429 `rate_limited`), at most 1,000,000 rows (409 `conflict` with `reason: "export_too_large"`; narrow the
  range or the filters), a range of at most 400 days and 20 `action` values (400 `validation_failed`).
- Every export is itself an `audit.exported` event (format, range, filters, rows), written when the download ends:
  outcome `success` once the last line was produced, `failure` when the client went away first or a page could not be
  read.
- One export at a time is a row in `audit_export_locks` (migration 0008) that the running export refreshes with every
  page of 1,000 rows; a server that stops mid-export leaves the row to expire after a minute. Bun 1.3.10 produces a
  response body as fast as the server can, whether or not the client reads it, so a slow download is held in the
  server's memory; the row cap and one export per organisation bound that.

## Activity

A lighter feed than the audit log, for every member of the organisation (`org.read`):
`GET /api/v1/orgs/:orgId/activity` (route `activity.list`; `workspaceId`, `limit` 1 to 100, `cursor`), newest first,
120 calls a minute per person. Each item: `{ id, occurredAt, actor: { type, id, displayName, isMember }, verb,
object: { type, id, displayName }, workspaceId, visibility, summary }`. `object.displayName` is the name of the member a
change is about (whose role it was); a name is only ever given of somebody who is a member now. It holds display fields only (no addresses, user agents, request ids or
`details`), is not chained, cannot be exported, and is kept `PLATFORM_ACTIVITY_RETENTION_DAYS` (90 by default; the
daily `audit.retention` job deletes older rows in batches of 5,000).

Where rows come from:

- A successful event whose catalogue entry has `activity` (the table above) writes its activity row in the same
  transaction as the change and its audit row; refusals and failures add none. Its `summary` is the details fields
  the verb's schema lists (`ACTIVITY_VERBS` in `apps/platform-api/src/audit/activity.ts`), so `org.updated` shows
  which fields changed and not the old slug.
- The runner events `thread.finished`, `thread.failed` and `task.finished` (PLT-15) through `activityRunnerEventSink`:
  a `resource` row of the workspace with the thread or task id, its title (cut to 200 characters) and counts; nothing
  else of the event, never message or tool content.
- A runner heartbeat with `diskFull: true` (PLT-15): one `runner.warning` `resource` row of the workspace per runner
  instance; nobody is notified (RUN-09 owns disk limits).
- A connection to a workspace that ends adds one `workspace.disconnected` row. Each reload of the page ends one, so the feed
  gives only the last in 24 hours for one person and one workspace.

| Verb | Summary |
|---|---|
| `org.created` | `slug` |
| `org.updated` | `fields` |
| `org.transferred` | (none) |
| `member.role_changed` | `from`, `to` |
| `member.left`, `member.removed` | `role` |
| `member.joined`, `member.let_in` | `role` |
| `thread.finished` | `sessionId`, `threadId`, `title`, `messages`, `toolCalls`, `durationMs` |
| `thread.failed` | `sessionId`, `threadId`, `title`, `durationMs` |
| `task.finished` | `sessionId`, `taskId`, `title`, `durationMs` |
| `runner.warning` | `warning` (`disk_full`), `runnerInstanceId` |

Who sees what: `org` rows are visible to every member. `resource` rows only to people the visibility rule of their
`object_type` admits; a type without a rule is visible to nobody. The module that owns a resource type registers its
rule once at startup:

```ts
import { registerActivityVisibility } from './audit/activity.ts'

// PLT-07 (apps/platform-api/src/modules/runners/access.ts): the people on a workspace's access list see its rows.
registerActivityVisibility('workspace', (sql, userId) => sql`exists (
  select 1 from workspace_access wa join workspaces w on w.id = wa.workspace_id
  where wa.user_id::text = ${userId} and w.kind = 'interactive' and w.state <> 'deleted'
    and (wa.workspace_id = a.workspace_id or wa.workspace_id::text = a.object_id))`)
```

So a workspace's owner, editors and viewers (everyone with `workspace.connect`) see its rows; organisation admins who
were not added see none, and nobody sees the rows of a `specs_agent` workspace.

A rule returns an `exists (…)` condition over the row alias `a`, written with `tx.fragment` (packages/db), so the
person's id is a bound parameter and no SQL is built from text. The rules are part of the list query, never applied
after its `LIMIT`: a page is full whenever enough visible rows exist, and nothing about hidden rows shows.

## Verifying

```sh
cd apps/platform-api && bun scripts/audit.ts verify --all          # or --org <id>, or --platform
```

It walks each chain in `seq` order from the genesis hash, or from the chain's newest `retention` anchor, recomputing
every hash, and prints one line per chain: `ok chain <id>: <n> rows checked, seq <from>..<to>`, or
`BROKEN chain <id> at seq <n>: <reason>` (a changed row, a missing row, rows out of order, rows missing after the last
one, or an anchor that no longer matches its row). It exits 1 when any chain is broken. It reads `DATABASE_URL`
(and `DATABASE_SYSTEM_URL`, required outside development and test) and only reads.

The weekly `audit.verify` job runs the same check on every chain; a broken chain logs `audit.chain_broken` at error
level (chain id, seq, reason) and increments `audit_chain_verify_failures_total`. A broken chain is reported, never
repaired automatically: follow the security-incident runbook (OPS-05, `docs/runbooks/security-incident.md`).

The daily `audit.anchor` job copies every chain head into `audit_anchors` (`reason = 'daily'`) and logs it
(`msg: "audit.anchor"`, `chainId`, `seq`, `hash`), so an independent copy of each head lives in the log store.

## Retention

| Variable | Default | Rule |
|---|---|---|
| `PLATFORM_AUDIT_RETENTION_DAYS` | 400 | Sealed audit rows older than this are deleted daily; startup refuses less than 90. |
| `PLATFORM_ACTIVITY_RETENTION_DAYS` | 90 | Activity events older than this are deleted daily. |

The daily `audit.retention` job, per chain, takes the last row older than the limit that has no newer row before it
in the chain, writes it as a `retention` anchor in the same transaction as the first batch of deletions, and deletes
sealed rows up to it in batches of 5,000. `verify` then starts from that anchor. A soft-deleted organisation keeps its
audit rows until retention or OPS-07 removes them.

## Operations

- Metrics: `audit_events_written_total{outcome}`, `audit_details_invalid_total{action}`, `audit_unsealed_rows`,
  `audit_seal_lag_seconds`, `audit_chain_verify_failures_total`, `audit_exports_total{format,result}` (`result`:
  `success`, `aborted`, `error`, `running`, `too_large`, `rate_limited`), `activity_events_written_total{verb}`.
- An export that seems stuck: `select org_id, started_at, heartbeat_at from audit_export_locks`; a row whose heartbeat
  is more than a minute old is taken over by the next export.
- Suggested alerts (OPS-04): `audit_seal_lag_seconds` p99 above 60 s for 10 minutes (ticket); `audit_unsealed_rows`
  above 100,000 (page); any `audit.chain_broken` log line or increase of `audit_chain_verify_failures_total` (page,
  security-incident runbook); any increase of `audit_details_invalid_total` (ticket for the team that owns the action).
- A missing event: every row carries the request id of its request's log lines (`request_id`). Sealing progress:
  `select chain_id, seq, updated_at from audit_chain_heads`.

## What is recorded

<!-- catalogue:start (generated by `bun scripts/audit.ts catalogue --markdown`; catalogue.test.ts checks it) -->
| Action | Target | Details | Activity | What it records |
|---|---|---|---|---|
| `user.created` | `user` | `provider` |  | A person signed in for the first time and their account was made. |
| `user.disabled` | `user` | `reason` |  | A person was disabled; their sessions end and they cannot sign in. |
| `user.name_changed` | `user` | (none) |  | A person changed their own name (the name itself is not kept in the event). |
| `user.git_identity_linked` | `user` | `provider`, `relinked` |  | A person linked their GitHub account (GitHub's user id and login are kept, never a token), or linked another one in its place (BRN-4). |
| `user.git_identity_unlinked` | `user` | `provider` |  | A person unlinked their GitHub account; with "Agents read only repositories the person can open" on, their agent reads only public repositories from then on (BRN-4). |
| `auth.sign_in.succeeded` | `session` | `provider`, `user_id` |  | A person signed in and a session started. |
| `auth.sign_in.failed` | `user` | `reason`, `provider`, `stage`, `provider_unavailable`, `provider_error` |  | A sign-in was refused (state, token, provider, disabled or suspended person, domain); the person is named when known. |
| `auth.sign_out` | `session` | (none) |  | A person signed out. |
| `legal.accepted` | `user` | `document`, `version` |  | A person accepted a version of the terms of service, the acceptable use policy or the privacy notice; one event per document (OPS-14). |
| `legal.subprocessor_list_requested` | varies | (none) |  | Someone sent the subprocessors page's form to join the email list of subprocessor changes (OPS-14). Every address is answered the same way; a new or unconfirmed one is sent a confirmation email, at most one an hour. |
| `legal.subprocessor_list_confirmed` | `email_address` | (none) |  | An address on the email list of subprocessor changes was confirmed through the link of its confirmation email (OPS-14), so it gets the notices from now on. The target id is the SHA-256 of the lower-cased address, never the address. |
| `legal.subprocessor_list_unsubscribed` | `email_address` | `via` |  | An address left the email list of subprocessor changes (OPS-14) through an unsubscribe link: a mail client's RFC 8058 one-click request or the unsubscribe page. Its entry is deleted. The target id is the SHA-256 of the address. |
| `legal.subprocessor_notice_sent` | `subprocessor_notice` | `provider`, `starts_on`, `recipients` |  | An operator sent the notice of a new subprocessor to every confirmed address of the list (`bun run admin subprocessors notify`, OPS-14), at least 30 days before the date it starts processing customer data. The emails go out through the `legal.subprocessor_email` job. |
| `auth.session.revoked` | `session` | `reason`, `user_id`, `by` |  | A session was ended other than by signing out (replaced, revoked by its person, or the person was disabled or suspended). |
| `api_token.created` | `api_token` | `kind`, `scopes`, `role`, `expires_at`, `source` |  | An API token was created (personal for its creator, or a service token with a role). |
| `api_token.revoked` | `api_token` | `kind`, `reason` |  | An API token stopped working before its expiry: revoked by a person, or its member, organisation or person went away. |
| `api_token.expired` | `api_token` | `kind` |  | An API token reached its expiry (recorded by the daily job). |
| `auth.api_token_rejected` | `api_token` | `kind`, `reason` |  | A known API token that is expired or revoked was sent; at most one row per token an hour. |
| `authz.denied` | varies | `action`, `reason` |  | A request was refused by authorize(): the action asked for and why (not a member, role, resource). |
| `org.created` | `organization` | `slug`, `personal` | `org.created` (org) | An organisation was created; its creator is its owner. `personal` marks a person's personal space (ADR 0014). |
| `org.updated` | `organization` | `fields`, `slug` | `org.updated` (org) | An organisation's name or slug changed (the slug change is recorded, the name is not). |
| `org.egress_changed` | `organization` | `added`, `removed`, `count` |  | The organisation's egress allow list changed: the hosts added and removed. |
| `org.specs_web_search_changed` | `organization` | `enabled` |  | The Specs agent's web search was turned on or off for the organisation (AGT-8). |
| `org.agent_helpers_changed` | `organization` | `at_once` |  | How many helpers an answer of the Specs agent may have at work at the same time was changed for the organisation (LIV-3; 0: none). |
| `org.cowork_specs_changed` | `organization` | `enabled` |  | Whether Cowork workspaces know the spec projects of their repositories by themselves was turned on or off for the organisation (CWK-1). |
| `org.describe_pictures_changed` | `organization` | `enabled` |  | The agent was allowed to look at the pictures in knowledge files to describe them, or no longer (DRD-8). |
| `org.time_zone_changed` | `organization` | `time_zone` |  | The time zone whose calendar decides which day it is for the organisation was chosen, or taken back to UTC (TRC-4). |
| `org.refuse_secret_files_changed` | `organization` | `enabled` |  | A file with a line that looks like a secret is refused as a whole, or read without that line again (DRD-9). |
| `org.keep_recordings_changed` | `organization` | `enabled` |  | The recordings of meetings are kept beside their transcripts from now on, or deleted once the transcript is there (DRD-14). |
| `org.domain_join_changed` | `organization` | `from`, `to` |  | People with an address at the organisation's confirmed domains may join by themselves with this role, or no longer (null). |
| `org.domain_only_here_changed` | `organization` | `enabled` |  | People with an address at the organisation's confirmed domains can no longer make an organisation or a personal space of their own, or can again. |
| `org.personal_data_policy_changed` | `organization` | `changes` |  | What happens with a kind of personal data that is found (ask, mask, refuse, allow) was changed for the organisation (DSI-6). |
| `org.deleted` | `organization` | `invitations_revoked` |  | An organisation was deleted (soft delete; its data goes when retention or OPS-07 removes it). |
| `org.transferred` | `user` | `from_user_id`, `previous_role` | `org.transferred` (org) | Ownership moved to another member; the previous owner became an admin. |
| `member.role_changed` | `user` | `from`, `to` | `member.role_changed` (org) | A member's role changed. |
| `member.left` | `user` | `role` | `member.left` (org) | A member left the organisation. |
| `member.domain_joined` | `user` | `role` | `member.joined` (org) | A person joined by themselves, because their confirmed address is at a domain of the organisation that lets its people join. |
| `member.end_changed` | `user` | `from`, `to` |  | The last day of a membership was set, moved or taken away (null: none), by the actor (SGN-10). |
| `member.studio_approver_changed` | `user` | `from`, `to` |  | An owner or admin let a member approve in Studio whatever their role, or took this away: entries of the business map, test cases, releases and apps for the store. |
| `member.auditor_changed` | `user` | `from`, `to` |  | An owner or admin let a member read the audit log whatever their role, or took this away. |
| `member.removed` | `user` | `role`, `reason` | `member.removed` (org) | A member was removed by an owner or admin, by the system because the last day of the membership was over (`last_day`, SGN-10), or because the company's directory switched them off (`directory`). |
| `member.work_passed_on` | `organization` | `from_user_id`, `removed`, `projects`, `groups` |  | An owner or admin passed on what a member looks after, or looked after before they left (SGN-9): how many things of each kind and to whom, and whether the member was removed with it. |
| `member.deputy_set` | `user` | `deputy_user_id`, `from`, `until`, `projects` |  | Somebody was made the deputy of the member (SGN-8): who, the first and the last day, and in how many projects (null: in all). The member did it, or an owner or admin for them. |
| `member.deputy_changed` | `user` | `deputy_user_id`, `from`, `until`, `projects` |  | A deputy of the member got other days or other projects, or somebody else took the deputy's place (SGN-8): what holds now. |
| `member.deputy_ended` | `user` | `deputy_user_id`, `from`, `until`, `projects` |  | A deputy of the member was ended before the last day (SGN-8): by the member, the deputy, or an owner or admin. |
| `member.handover_answered` | `user` | `kind`, `object_id`, `from_user_id`, `accepted` |  | Somebody who was asked to look after a connection said yes or no (SGN-9). |
| `invitation.created` | `invitation` | `email_sha256`, `role`, `replaced_invitation_id`, `start`, `start_id` |  | Someone was invited (the address is stored only as its SHA-256). `start`: the spec or agent they see first; with a spec they get a role on its project when they join. |
| `invitation.revoked` | `invitation` | (none) |  | An open invitation was revoked. |
| `invitation.resent` | `invitation` | (none) |  | An invitation was sent again with a new link. |
| `invitation.accepted` | `invitation` | `role` | `member.joined` (org) | An invitation was accepted; the person joined with its role. |
| `join_request.made` | `join_request` | `email_sha256` |  | Somebody whose confirmed address is at a domain of the organisation asked to be let in (the address is stored only as its SHA-256). |
| `join_request.accepted` | `user` | `request_id`, `role` | `member.let_in` (org) | Somebody who had asked to be let in was made a member with this role. |
| `join_request.declined` | `join_request` | `user_id` |  | Somebody who had asked to be let in was declined. They can ask again after 7 days. |
| `role_request.made` | `role_request` | `role` |  | A viewer asked for the role Editor. |
| `role_request.accepted` | `user` | `request_id`, `role` |  | A viewer who had asked for the role Editor got it; a `member.role_changed` row stands beside this one. |
| `role_request.declined` | `role_request` | `user_id` |  | A viewer who had asked for the role Editor was declined. They can ask again after 7 days. |
| `setup.handed_over` | `setup_handover` | `step`, `email_sha256`, `replaced_handover_id` |  | A step of the setup was handed over to a colleague for 7 days (the address is stored only as its SHA-256). |
| `setup.handover_accepted` | `setup_handover` | `step` |  | The colleague opened the step that was handed over to them. |
| `setup.handover_extended` | `setup_handover` | `step` |  | A colleague got 7 more days for a step of the setup, also after it had ended for them. Their link is a new one. |
| `setup.handover_finished` | `setup_handover` | `step`, `with_note` |  | The colleague said that they are done with the step that was handed over to them, which ended their access to it. |
| `setup.handover_revoked` | `setup_handover` | `step` |  | A step of the setup that was handed over was taken back. |
| `secret.created` | `secret` | `label`, `scope`, `kind`, `workspace_id`, `share_with_workspaces` |  | A secret was created (its label, scope and kind; never its value). |
| `secret.updated` | `secret` | `label`, `scope`, `kind`, `workspace_id`, `share_with_workspaces` |  | A secret's value was replaced (its label, scope and kind; never the value). |
| `secret.deleted` | `secret` | `label`, `scope`, `kind`, `workspace_id`, `reason` |  | A secret was deleted, by a person or with its workspace (reason workspace_deleted). |
| `keys.master_rotated` | `master_key` | `org_rows_rewrapped`, `signing_rows_rewrapped`, `failures`, `rows_left` |  | `keys.ts rotate-master` re-wrapped the organisation and signing keys under a new master key (counts only). |
| `keys.org_rotated` | `organization` | `from_versions`, `to_version`, `values_reencrypted`, `protector_rows_reencrypted` |  | `keys.ts rotate-org` gave an organisation a new data key and re-encrypted its secrets and workspace keys (counts only). |
| `keys.signing_rotated` | `signing_key` | `immediate`, `active_from`, `retiring` |  | A new signing key was published (it signs from active_from; immediate for a suspected leak). |
| `git.installation.started` | `organization` | `provider` |  | An admin started installing the GitHub App for the organisation (the install URL was handed out). |
| `git.installation.attached` | `git_installation` | `provider`, `external_id`, `account_type`, `repository_selection`, `reattached` |  | A GitHub App installation was attached to the organisation, after the installer proved they can see it. |
| `git.installation.attach_refused` | `organization` | `provider`, `reason`, `external_id` |  | An install callback attached nothing (cancelled, approval_requested, not_owner, personal_not_installed, already_attached, state_invalid, github_unavailable). |
| `git.settings_changed` | `organization` | `agent_reads_person_access` |  | An owner or admin turned "Agents read only repositories the person can open on the Git host" on or off (BRN-4). |
| `git.installation.detached` | `git_installation` | `provider`, `external_id`, `repositories_removed` |  | An admin detached a GitHub App installation; its repositories are marked removed (the App stays installed on GitHub). |
| `git.connection.created` | `git_installation` | `provider`, `host`, `kind`, `scopes`, `expires_at`, `repositories`, `validation_path`, `sign_in` |  | An admin connected a GitLab project or group, or a Git server, with an access token, or an Azure DevOps organisation with a service principal or a personal token (`sign_in`), or a workspace, project or repository of Bitbucket with an access token, after it was validated (PLT-06, RPO-3.1, RPO-4). |
| `git.connection.token_rotated` | `git_installation` | `provider`, `host`, `scopes`, `expires_at`, `sign_in`, `repositories_removed` |  | An admin replaced a connection's token with a new one that was validated first (PLT-06). `repositories_removed` counts those that the new one cannot read. |
| `git.connection.validation_failed` | `git_installation` | `provider`, `host`, `reason`, `operation` |  | A connection's token or host did not pass validation (missing scope, refused token, a host that may not be called): on create, rotate or adding repositories nothing was stored or changed; the daily validation marks the token invalid or expired (PLT-06). |
| `git.connection.repositories_changed` | `git_installation` | `added`, `removed` |  | An admin added or removed repositories of a generic Git connection (PLT-06). |
| `git.connection.webhook_enabled` | `git_installation` | `provider`, `host`, `method`, `replaced` |  | An admin set up the webhook of a GitLab connection with a signing token or a new secret token, or the service hooks of an Azure DevOps one with a new password, or the webhooks of a Bitbucket one with a new secret; a previous one stops working at once (PLT-06, RPO-3.3, RPO-4; never the token). |
| `git.webhook.rejected` | `git_installation` | `provider`, `reason` |  | A webhook of GitLab or Azure DevOps was refused with 401: no signature, secret token or password, a wrong one, or a timestamp more than 5 minutes off (PLT-06, RPO-3.3; at most one row per connection a minute). |
| `git.installation.removed_on_github` | `git_installation` | `provider`, `external_id`, `repositories_removed`, `delivery_id` |  | The App was uninstalled on GitHub (installation.deleted webhook); the installation and its repositories are marked removed. |
| `git.installation.suspended` | `git_installation` | `provider`, `external_id`, `state`, `delivery_id` |  | The installation was suspended or unsuspended on GitHub; no tokens are issued while it is suspended. |
| `git.repositories.synced` | `git_installation` | `provider`, `external_id`, `trigger`, `total`, `added`, `updated`, `removed` |  | An installation's repository list was synced from GitHub (counts only). |
| `git.token.issued` | `git_installation` | `provider`, `external_id`, `repositories`, `permission_set`, `purpose`, `cached`, `runner_instance_id`, `host` |  | An installation access token was handed out (how many repositories, which permission set and for what, and the runner instance for a runner; never the token). |
| `workspace.created` | `workspace` | `kind`, `resource_class`, `repositories`, `idle_stop_minutes` |  | A workspace was created (its kind, resource class, how many repositories and its idle time). |
| `workspace.updated` | `workspace` | `fields`, `resource_class`, `idle_stop_minutes` |  | A workspace was renamed or its resource class, idle time or time zone changed (field names; never the name). |
| `workspace.started` | `workspace` | `reason`, `from_state` |  | Someone or something asked a workspace to run (api_start, connect, scheduled, github_event, gitlab_event, azure_devops_event, bitbucket_event, platform_call). |
| `workspace.stopped` | `workspace` | `reason`, `from_state` |  | A workspace was asked to stop: by a person (api_stop) or by the platform (idle, quota, repository_removed, owner_left, owner_changed; suspended, and abuse by the abuse detector, OPS-13). |
| `workspace.deleted` | `workspace` | `from_state`, `volume_retention_days` |  | A workspace was deleted: its runner is removed at once, its volume after the retention time. |
| `workspace.volume_deleted` | `workspace` | `stored_values_deleted`, `protector_versions_deleted` |  | A deleted workspace's volume, own secrets (stored_values_deleted) and protector keys were deleted after the retention time. |
| `workspace.access_granted` | `workspace` | `user_id`, `role`, `previous_role` |  | The owner added a member to a workspace as editor or viewer, or changed their role. |
| `workspace.access_revoked` | `workspace` | `user_id`, `role`, `reason` |  | A member's workspace access was removed, by the owner or because they left the organisation. |
| `workspace.transferred` | `workspace` | `from_user_id`, `to_user_id` |  | An admin gave a workspace whose owner left the organisation to a new owner. |
| `workspace.owner_changed` | `workspace` | `from_user_id`, `to_user_id`, `spec_project_id` |  | A project agent's workspace got the spec project's new owner (SAG-01), or the workspace of Studio's assistant another owner of the organisation (STU-3, without `spec_project_id`); its runner is stopped first. |
| `workspace.repositories_changed` | `workspace` | `spec_project_id`, `added`, `removed`, `repositories`, `on_demand` |  | A project agent's workspace took its spec project's connected repositories (SAG-01): the ones added and removed, how many it has now, and how many of them it opens on demand (RPO-5.1). |
| `workspace.connected` | `workspace` | `connection_id`, `runner_instance_id`, `role` |  | A person's browser connected to the workspace's runner through the gateway, with their workspace role. |
| `gateway.token_connected` | `workspace` | `workspace_id`, `grant_id`, `client_id` |  | A person's desktop app opened the workspace through the gateway with an OAuth token: the workspace, the OAuth grant and its client (HND-05). |
| `workspace.file_uploaded` | `workspace` | `transfer_id`, `size_bytes`, `sha256` |  | A file a person uploaded through object storage was written into the workspace by its runner (the transfer, the size and the SHA-256). |
| `workspace.file_downloaded` | `workspace` | `transfer_id`, `size_bytes` |  | A workspace file a person asked to download was stored in object storage for them (the transfer and the size). |
| `source.signed_in` | `workspace` | `source_slug`, `result`, `provider_error` |  | A person came back from a source's OAuth sign-in through the hosted callback (WEB-16): the source, how it ended (ok, denied, error, expired, workspace_unavailable) and the provider's standard OAuth error code when it gave one; never the code, the state or a token. |
| `runner.failed` | `workspace` | `reason`, `runner_instance_id`, `restarts` |  | A workspace ended failed: start_timeout, crash_loop, provider_error or quota (the owner presses Start to try again). |
| `runner.orphan_removed` | `workspace` | `runner_instance_id`, `provider` |  | A runner the provider still ran without an active runner instance was removed (orphan clean-up, every 10 minutes). |
| `runner.registered` | `workspace` | `runner_instance_id`, `runner_version`, `protocol_version`, `image_digest` |  | A runner instance spent its bootstrap token and got its first session token (its version and image digest). |
| `runner.register_refused` | `workspace` | `reason`, `runner_instance_id` |  | A register call was refused: token_invalid (no such token; organisation null), token_used, token_expired, token_revoked or instance_stopped. |
| `runner.token_refreshed` | `workspace` | `runner_instance_id` |  | A runner instance exchanged its session token for a new one (the old one works 60 s more). |
| `runner.protector_key_delivered` | `workspace` | `runner_instance_id`, `current_id`, `previous_ids` |  | A runner instance got its workspace's protector keys (the current one's id and the retired ones' ids; never a key). |
| `secret.delivered` | `workspace` | `runner_instance_id`, `version`, `count`, `names`, `platform_names` |  | A runner instance got its workspace's secrets: their names and version, once per instance and version (never a value); `platform_names` lists the platform's own values sent for its engine, when any. |
| `platform.setting_changed` | `platform_setting` | `setting`, `deleted`, `changed_fields`, `image`, `canary_image`, `canary_percent` |  | A platform setting was set or removed by an operator or a deploy job (runner_image: its images and canary share). |
| `admin.flag_changed` | `feature_flag` | `flag`, `change_id`, `kill_switch`, `enabled`, `changed_fields`, `percent`, `deny_orgs`, `allow_orgs`, `allow_users`, `reason` |  | An operator changed a feature flag's rules (OPS-16): whether it is a kill switch, the master switch, which fields changed, the counts of listed organisations and people, and the reason. |
| `admin.studio_test_runtime_changed` | `studio_runtime` | `lent`, `before`, `reason` |  | An operator said which Runtime of Nexgile every organisation may try drafts in (STU-10), or that none is: the Runtime, the one before it, and the reason. |
| `admin.beta_allowlist_changed` | `beta_allowlist_entry` | `change`, `kind`, `entry_id`, `waitlist_id`, `org_id` |  | An operator added or removed a beta allow-list entry, or invited someone from the waitlist (OPS-16): the kind and ids, never the email or domain. |
| `admin.suspended` | varies | `target_kind`, `org_id`, `reason`, `runners_stopped`, `sessions_ended` |  | An operator (or the abuse detector, actor system abuse.detect) suspended a person, an organisation or a workspace (OPS-13): what, the reason, and how many runners were stopped and sessions ended. |
| `admin.unsuspended` | varies | `target_kind`, `org_id`, `reason` |  | An operator lifted the suspension of a person, an organisation or a workspace (OPS-13), with the reason. |
| `admin.breach_notice_sent` | `organization` | `incident`, `owners`, `data` |  | An operator told the organisation's owners that a security incident affected its data (OPS-07, data-breach.md): the incident's reference, how many owners and which kinds of data. |
| `waitlist.joined` | varies | (none) |  | Someone sent the beta waitlist form (OPS-16); the entry is in the waitlist table, and a repeated address is answered the same way. |
| `privacy.deletion_requested` | varies | `request_id`, `subject_type`, `source`, `hard_delete_after`, `reason` |  | Deleting an organisation, a workspace or an account was requested; its data goes after hard_delete_after (OPS-07). An operator's request carries its ticket as the reason. |
| `privacy.deletion_cancelled` | varies | `request_id`, `subject_type`, `reason` |  | A deletion request was cancelled before its data went: an owner restored the organisation, or an operator brought a deleted account back and gave its ticket as the reason (OPS-07). |
| `privacy.export_requested` | varies | `export_id`, `kind` |  | An export of an organisation's data (owners and admins) or of a person's own data was requested; the privacy.export job builds it (OPS-07). |
| `privacy.export_downloaded` | varies | `export_id`, `kind`, `object_id` |  | A download link of an export was issued to the person who requested it (valid 24 hours; OPS-07). |
| `repository.trusted` | `workspace` | `runner_event_id`, `runner_instance_id`, `session_id`, `thread_id`, `repository`, `commit`, `path` |  | A person trusted a workspace's repository checkout in the cloud, so its project settings may run (RUN-05). |
| `repository.untrusted` | `workspace` | `runner_event_id`, `runner_instance_id`, `session_id`, `thread_id`, `repository`, `path`, `reason` |  | A workspace's repository checkout lost its trust (taken back, or its record no longer matched) (RUN-05). |
| `llm_connection.saved` | `workspace` | `runner_event_id`, `runner_instance_id`, `session_id`, `thread_id`, `slug`, `provider_type`, `access_method`, `host` |  | A cloud workspace's AI connection was added or changed (setup, save or duplicate): its slug, provider type, access method (API key, sign-in, …) and host (RUN-11). |
| `llm_connection.deleted` | `workspace` | `runner_event_id`, `runner_instance_id`, `session_id`, `thread_id`, `slug`, `provider_type`, `access_method`, `host` |  | A cloud workspace's AI connection was removed with its credentials (RUN-11). |
| `browser_secret.set` | `workspace` | `runner_event_id`, `runner_instance_id`, `session_id`, `thread_id`, `test_account` |  | A member saved the value of a cloud workspace's browser test account (`secret:<key>` of a project's .nexgile/browser.json): its key name, never the value (RUN-18). |
| `browser_secret.deleted` | `workspace` | `runner_event_id`, `runner_instance_id`, `session_id`, `thread_id`, `test_account` |  | A member deleted the value of a cloud workspace's browser test account (RUN-18). |
| `browser_project_file.approved` | `workspace` | `runner_event_id`, `runner_instance_id`, `session_id`, `thread_id`, `repository`, `path`, `content_hash` |  | The workspace owner approved a project's .nexgile/browser.json, so its sites open in the cloud browser for every member: the file's path in its repository and the SHA-256 the approval is bound to (RUN-18). |
| `browser_project_file.revoked` | `workspace` | `runner_event_id`, `runner_instance_id`, `session_id`, `thread_id`, `repository`, `path`, `content_hash` |  | The workspace owner took back the approval of a project's .nexgile/browser.json (RUN-18). |
| `specs.project.created` | `spec_project` | `visibility` |  | A spec project was created; its creator is its first owner, and it starts with the three writing-rules skills (SSK-2). |
| `specs.project.copied` | `spec_project` | `project_id`, `source_project_id`, `parts`, `status` |  | A spec project was made as a copy of another one (SPJ-1): the project it was copied from, the parts copied (documents, skills, templates, labels, phases, settings, automations) and whether every part asked for was copied. Never a name or a text. |
| `specs.project.updated` | `spec_project` | `fields` |  | A spec project's name, description, visibility or key changed (which fields; never their text). |
| `specs.project.archived` | `spec_project` | `specs` |  | A spec project was deleted (archived); it is purged after 30 days. |
| `specs.project.restored` | `spec_project` | `specs` |  | An archived spec project was restored before its purge date, with its specs, members and settings (SPJ-2). |
| `specs.private_area.handed_over` | `spec_project` | `project_id`, `from_user_id`, `to_user_id`, `files`, `reason` |  | Support gave what somebody who left a project (`project_id`) had kept there for themselves (`from_user_id`) to a colleague (`to_user_id`), as an owner of the organisation asked in writing (KNW-3). The target is the private project it became, whose Owner is the colleague. |
| `specs.project.deleted` | `spec_project` | `specs`, `documents` |  | An archived spec project was purged with its specs, documents, versions and activity. |
| `specs.area_member.changed` | `user` | `project_id`, `role`, `areas`, `added` |  | A person was given a role on parts of a spec project only (SGN-7), or their role or their parts changed. `areas`: how many features they were given. |
| `specs.area_member.removed` | `user` | `project_id` |  | The role of a person on parts of a spec project was taken away. |
| `specs.member.added` | `user` | `project_id`, `role` |  | A person was added to a spec project with a role. |
| `specs.member.role_changed` | `user` | `project_id`, `from`, `to` |  | A spec project member's role changed. |
| `specs.member.removed` | `user` | `project_id`, `role` |  | A person was removed from a spec project (their role when removed). |
| `specs.repository.connected` | `spec_project_repository` | `project_id`, `git_repository_id` |  | A repository of the organisation (PLT-05) was connected to a spec project. |
| `specs.repository.reading_changed` | `spec_project_repository` | `project_id`, `git_repository_id`, `agent_reads` |  | A project admin chose whether the agent keeps a connected repository checked out (`kept_open`) or opens it when it needs it (`when_needed`; RPO-5.1). |
| `specs.repository.disconnected` | `spec_project_repository` | `project_id`, `git_repository_id` |  | A repository was disconnected from a spec project. |
| `specs.repository.creation_started` | `repository_creation` | `project_id`, `template_id`, `provider` |  | A person was sent to the Git host's page to create a repository for a spec project from one of the organisation's templates. The entry does not name the repository. |
| `specs.repository.created_from_template` | `spec_project_repository` | `project_id`, `git_repository_id`, `template_id`, `provider`, `from_template` |  | A repository that a person created on the Git host from a template was connected to the spec project it was made for. `from_template` is what the host says about where it came from (null: the host does not say). |
| `specs.parity_plan.created` | `parity_plan` | `project_id`, `old_project_id`, `same_project` |  | A parity plan was started: what an old system does, compared with the new one (never the names of features). |
| `specs.parity_plan.updated` | `parity_plan` | `project_id`, `renamed`, `sides` |  | A parity plan was renamed, or compares other folders than before (`sides`). |
| `specs.parity_plan.deleted` | `parity_plan` | `project_id` |  | A parity plan was deleted with its decisions and their history. |
| `specs.parity.paired` | `parity_plan` | `project_id`, `level`, `pairs` |  | A feature or rule of the old system was paired with others of the new one (`pairs`: how many it has now). |
| `specs.parity.decided` | `parity_plan` | `project_id`, `decision`, `items`, `waiting` |  | A person decided on features or rules of the old system: kept, changed, dropped, or open again. `waiting` of them wait for a second person. The entry does not hold the reason. |
| `specs.parity.answered` | `parity_plan` | `project_id`, `agreed`, `items` |  | The second person agreed that features or rules of the old system are dropped, or refused it. |
| `specs.parity.proved` | `parity_plan` | `project_id`, `old`, `new` |  | A test case, and the runs in which it passed on the old and on the new system, were named as the proof of a feature or rule. |
| `specs.parity.proposed` | `parity_plan` | `project_id`, `features`, `without_partner` |  | The agent looked at features of the old system for the person of the entry and proposed what stands for them in the new one; for `without_partner` of them it found nothing. The entry does not hold a name or a rule. |
| `specs.parity.proposals_answered` | `parity_plan` | `project_id`, `answer`, `items`, `accepted`, `decided` |  | A person answered the agent's proposals for features of the old system. `accepted`: features paired by it; `decided`: features and rules decided as the comparison suggested. |
| `specs.parity.undone` | `parity_plan` | `project_id`, `items` |  | What one earlier request paired and decided in a parity plan was taken back. |
| `specs.transition.changed` | `parity_plan` | `project_id`, `change`, `steps`, `features`, `records` |  | The transition steps of a parity plan were changed: a step or a kind of record added, changed or deleted, what a step says about features and records, or a spec made from its rules for copying. `steps`: with a moved date also the later steps that moved. The entry holds no name and no rule. |
| `specs.parity_runs.changed` | `parity_plan` | `project_id`, `change`, `rows`, `fresh`, `groups` |  | The compared runs of a parity plan were changed: a run came in or was deleted, somebody decided on differences, or changed the expected ones or how many runs without a new difference are wanted. The entry holds counts, no key of a case, field, value or reason. |
| `specs.measurement.imported` | `measurement_import` | `project_id`, `rows`, `names` |  | Somebody imported what was measured of the system that runs today. The entry holds how many rows and names the file had, no name and no value. |
| `specs.measurement.deleted` | `measurement_import` | `project_id`, `rows`, `names` |  | Somebody deleted an import of measured values. Targets that were set from it keep their own copy. |
| `specs.shared_requirement.published` | `shared_requirement` | `project_id`, `version`, `places` |  | Somebody published a requirement of a project for the other projects of the organisation, or its next version: which version, and how many places use the requirement. |
| `specs.shared_requirement.withdrawn` | `shared_requirement` | `project_id`, `version`, `places` |  | Somebody withdrew a requirement that a project shared. The places that use it keep their text, and each is asked whether the requirement stays. |
| `specs.platform_upgrade.created` | `platform_upgrade` | `project_id`, `platform`, `files` |  | An upgrade of SAP or Salesforce was added to a project, with the files that hold the vendor's notes. The entry holds how many files, no name. |
| `specs.platform_upgrade.changed` | `platform_upgrade` | `project_id`, `platform`, `files` |  | The name, the day or the files of an upgrade of SAP or Salesforce were changed. `files`: how many it has now, when these changed. |
| `specs.platform_upgrade.deleted` | `platform_upgrade` | `project_id`, `platform` |  | An upgrade of SAP or Salesforce was deleted, with what was found and said about it. |
| `specs.platform_upgrade.checked` | `platform_upgrade` | `project_id`, `platform`, `components` |  | Somebody, or the agent for them, said what an upgrade does to components of a project. The entry holds how many, no name and no reason. |
| `specs.platform_inventory.asked` | `spec_project` | `project_id`, `platform` |  | Somebody had the repositories of a project read for its components on SAP and Salesforce. `platform`: to compare an upgrade of it again. |
| `specs.platform_risk.changed` | `spec_project` | `project_id`, `platform`, `way`, `risk` |  | Somebody changed how much an upgrade puts at risk what is made in one way on SAP or Salesforce, or took that back (`usual`). The reason is in the project, not in the entry. |
| `specs.closing.changed` | `parity_plan` | `project_id`, `change`, `points` |  | What has to be done to close the old system of a parity plan was changed: points added, changed, deleted, proved or confirmed by a second person, work items made from them, a proposal of the agent, or a later date added, changed, deleted or ticked. The entry holds no name, no proof and nothing that was written. |
| `specs.feature_retirement.changed` | `spec_document` | `project_id`, `change` |  | The plan to retire a feature was made, changed, sent to its approver again, withdrawn, approved or refused, open work on the feature was decided about, or work items were made for what it leaves behind. The entry holds no reason, no note and no name. |
| `specs.feature_retirement.retired` | `spec_document` | `project_id` |  | A feature was retired: on the day of its approved plan by the platform, or at once when its approver said yes on that day or later. |
| `specs.feature_retirement.brought_back` | `spec_document` | `project_id` |  | A retired feature was brought back. The entry does not hold the reason. |
| `specs.product_merge.changed` | `product_merge` | `project_id`, `change`, `rows` |  | Something changed where two or three products become one: it was started, renamed or deleted, rows were chosen for, changed, joined or split, a proposal of the agent came or was answered, or the choices were carried out in the target. The entry holds no name of a feature, no reason and nothing that was written. |
| `specs.closing.closed` | `parity_plan` | `project_id`, `side`, `open` |  | The old system of a parity plan was closed. One entry for the plan's project (`side` new) and one for the old system's project, which can only be read from then on (`side` old). `open`: points without a proof, for which a person wrote a reason; the entry does not hold it. |
| `specs.closing.reopened` | `parity_plan` | `project_id`, `side` |  | A closed system was opened again. One entry for the plan's project (`side` new) and one for the old system's project, which can be changed again (`side` old). |
| `specs.contents.changed` | `spec_project` | `project_id`, `folder_id`, `change`, `folders`, `specs`, `documents` |  | The folders of a project's specification or the order in them were changed: a folder was made, renamed, described or deleted, or folders, specs and documents were moved. Deleting a folder deletes nothing that was in it. The entry holds no name. |
| `specs.places.changed` | `spec_project` | `project_id`, `change`, `places`, `features`, `cells` |  | The places of a project (its countries, customers or sites) or the state of its features in them were changed, or a change was taken back. The entry holds no name of a place or a feature. |
| `specs.places.exported` | `spec_project` | `project_id`, `names`, `places`, `features` |  | Where the features of a project are live was exported as CSV. `names`: with the names of the places, which can be those of customers. |
| `specs.cutover.changed` | `cutover_plan` | `project_id`, `change`, `steps` |  | A plan for a switch-over was made, changed or deleted: its window and people, a step, or the answer to what the agent proposed. The entry holds no name and no word of the plan. |
| `specs.cutover.run_started` | `cutover_plan` | `project_id`, `run_id`, `kind`, `steps` |  | A rehearsal of a switch-over or its real run began. Starting it changes no system. |
| `specs.cutover.entered` | `cutover_plan` | `project_id`, `run_id`, `kind`, `entry` |  | Somebody pressed a button in a run of a switch-over: a step begun, done or with a problem, a condition ticked, a decision, a note, or going back. The words are in the log of the run only. |
| `specs.cutover.run_ended` | `cutover_plan` | `project_id`, `run_id`, `kind`, `outcome`, `entries`, `late_minutes` |  | A run of a switch-over ended: every step was over, everything was taken back, or somebody stopped it. From then on its record cannot be changed. `late_minutes`: behind the plan; less than none: ahead of it. |
| `specs.feature_recheck.changed` | `feature_recheck` | `project_id`, `change`, `features`, `changed`, `suggestions` |  | Somebody looked what changed in the code since the rules of the feature documents were read, the look was done or failed, the reading of what changed was started, stopped or done, or somebody said that a feature is right as the code is now, by the person of the entry or by the service. `features`: those looked at, or read; `changed`: those whose code may do something else now; `suggestions`: those the agent made. The entry holds no path, no name and no rule. |
| `specs.old_specs.changed` | `old_spec_plan` | `project_id`, `change`, `files`, `run`, `reason` |  | The old specs of a folder or a connected source are compared with the documents of today: somebody sorted the files, started or stopped the comparison, went on with it or deleted it, by the person of the entry, or a run compared some files, or the comparison paused, went on or was done, by the service. `files`: those of the plan, or those the run compared; `run`: its number; `reason`: why it paused. The entry holds no name of a file and no statement. |
| `specs.code_sort.changed` | `code_sort` | `project_id`, `change`, `repositories`, `pieces`, `kind`, `reason` |  | The code of a project is sorted into business and technical: somebody had repositories cut into pieces (`created`), started or stopped the agents, went on with them, said what some pieces are (`decided`) or deleted the sorting, by the person of the entry; or a repository was read for the first time, or the sorting paused, went on for new code or was done, by the service. `pieces`: those that wait, those that a person decided, or all when it is done; `kind`: what the person said; `reason`: why it paused. The entry holds no path, no name and nothing of the code. |
| `specs.old_system.changed` | `old_system` | `project_id`, `change`, `repositories`, `budget_usd`, `step` |  | An old system of a project, a group of its repositories (OLD-1): somebody named it (`created`), changed its name, its repositories or what it is compared with (`changed`), or took the group away; let its paid steps go on by themselves for at most `budget_usd` from then on (`auto_on`), or no more (`auto_off`); or one of them did, as the person who allowed it (`auto_started`, with what the `step` may cost). The entry holds no name. |
| `specs.product_fork.changed` | `product_fork` | `project_id`, `change`, `forks`, `cells`, `findings`, `behind` |  | Somebody said which repository of a project is the base of a product and which are its forks (`named`), had forks compared with it (`asked`), had the agent read what is different (`started`) or stopped that; or a comparison was finished (`compared`), its reading was done, or it failed, by the service. The target is the fork, or the project when it is about several. `cells`: features and folders that are different and wait to be read, or were read; `findings`: the differences the agent named; `behind`: commits of the base that the fork does not have. The entry holds no name of a customer, no path and nothing of the code. |
| `specs.recovery_run.changed` | `recovery_run` | `project_id`, `change`, `areas`, `files`, `budget_usd` |  | A long recovery run was planned, started, paused, continued or ended, what it may cost was set, or an area of its plan was changed, by the person of the entry or by the service. `areas` and `files`: those the change was about. The entry holds no path, no name and no reason. |
| `specs.parity.exported` | `parity_plan` | `project_id`, `rows`, `old_words` |  | A parity plan was exported as CSV. `old_words`: with the words of the old project's rules (the person may read them). |
| `specs.repository_template.created` | `repository_template` | `provider`, `usable_by` |  | A repository was added to the organisation's templates for new repositories. |
| `specs.repository_template.updated` | `repository_template` | `provider`, `usable_by` |  | One of the organisation's repository templates was changed. |
| `specs.repository_template.deleted` | `repository_template` | `provider`, `usable_by` |  | A repository was taken off the organisation's templates (the repository itself stays). |
| `specs.repository_name_rule.updated` | `organization` | `set` |  | The organisation's rule for the names of new repositories was set or taken away (never the rule). |
| `specs.repository.code_rules_changed` | `spec_project_repository` | `project_id`, `git_repository_id`, `choice` |  | A folder of a project's repository was set to count as its own code or to be left out of the code coverage, the code index and the drift lists, or its choice was taken back (rules). The entry does not name the folder. |
| `specs.repository.code_areas_changed` | `spec_project_repository` | `project_id`, `git_repository_id`, `folders` |  | The folders of a project's repository that its code index takes first, when it has no room for all files, were chosen, put in another order or taken away. The entry says how many there are, never which. |
| `specs.code_owner.people_changed` | `spec_project` | `project_id`, `people` |  | Who an owner in the CODEOWNERS file of a project's repository is was chosen, changed or taken back (RPO-12). The entry says how many people were chosen, never the owner's name. |
| `specs.repository.code_page_changed` | `spec_project_repository` | `project_id`, `git_repository_id`, `code_page` |  | The EBCDIC code page in which the mainframe files of a project's repository are read was named, changed or taken away (null). |
| `specs.spec.created` | `spec` | `project_id`, `type`, `flow`, `documents`, `template` |  | A spec was created with its starter documents (type, flow, how many documents, and the template it started from when it was not the usual one). |
| `specs.spec.updated` | `spec` | `project_id`, `fields` |  | A spec's title changed (never its text). |
| `specs.spec.features_changed` | `spec` | `project_id`, `added`, `removed`, `features` |  | The feature documents a spec changes were set (DOC-1): how many were added and removed, and how many it has now. |
| `specs.rule_change.created` | `spec_rule_change` | `project_id`, `spec_id`, `document_id`, `action` |  | A person said what a criterion of a spec does to a rule of a feature document (IMP-3): change, replace or remove it. Never the rule's words or the reason. |
| `specs.rule_change.proposed` | `spec_rule_change` | `project_id`, `spec_id`, `document_id`, `action` |  | The drafting agent proposed what a criterion does to a rule of a feature document (IMP-3); it counts once a person accepts it. |
| `specs.rule_change.updated` | `spec_rule_change` | `project_id`, `spec_id`, `document_id`, `fields` |  | What a criterion does to a rule was changed, or the agent's proposal accepted (`status`, IMP-3): the fields, never their values. |
| `specs.rule_change.deleted` | `spec_rule_change` | `project_id`, `spec_id`, `document_id`, `action` |  | A criterion no longer changes a rule, or the agent's proposal was dismissed (IMP-3). |
| `specs.rule.confirmed` | `feature_rule` | `project_id`, `document_id`, `imported` |  | A person said that a rule of a feature document is right (RUL-2); `imported`: an import of the repository brought the confirmation back. Never the rule's words. |
| `specs.rule.unconfirmed` | `feature_rule` | `project_id`, `document_id` |  | A person took back the confirmation of a rule of a feature document (RUL-2). |
| `specs.overlap.found` | `spec` | `project_id`, `conflicts`, `areas` |  | Other open specs were found that change a rule this spec changes (`conflicts`, also a wording that changed after an agreement), or a feature or file it works on (`areas`): how many. Written by the job that compares them. |
| `specs.overlap.agreed` | `spec_overlap` | `project_id`, `spec_id`, `other_spec_id` |  | A person said that two open specs that change the same were settled. Never how. |
| `specs.overlap.agreement_withdrawn` | `spec_overlap` | `project_id`, `spec_id`, `other_spec_id` |  | What was agreed about two open specs that change the same was taken back. |
| `specs.rule_check.sent` | `spec_project` | `project_id`, `rules`, `checks`, `people` |  | Somebody sent rules of feature documents to people to check: how many rules, checks (a rule and a person) and people. |
| `specs.rule_check.answered` | `rule_check` | `project_id`, `document_id`, `answer`, `corrected`, `again` |  | A person who was asked about a rule answered; `corrected`: with what is right, as a suggestion; `again`: they had answered before. |
| `specs.rule_check.passed_on` | `spec_project` | `project_id`, `rules` |  | Rules that waited for one person wait for another one now: by the person who was asked, or by an editor. |
| `specs.rule_check.taken_back` | `spec_project` | `project_id`, `rules` |  | An editor took rules back that waited for a person: they wait for nobody. |
| `specs.expert_interview.started` | `expert_interview` | `project_id` |  | Somebody had an agent write questions for a person who knows the work. |
| `specs.expert_interview.sent` | `expert_interview` | `project_id`, `questions` |  | The questions went to the person, or go on after they were stopped: how many. |
| `specs.expert_interview.stopped` | `expert_interview` | `project_id` |  | Somebody stopped an interview: the person sees its questions no more until it goes on. |
| `specs.expert_interview.answered` | `expert_interview` | `project_id`, `answer` |  | The person answered a question, or said that they do not know. |
| `specs.expert_interview.passed_on` | `expert_interview` | `project_id`, `questions` |  | A question that the person does not know was asked of somebody else. |
| `specs.expert_interview.decided` | `expert_interview` | `project_id`, `answer` |  | The person read a sentence that an agent made of their answer: it is right, and becomes a proposed rule, or it is not. |
| `specs.expert_interview.done` | `expert_interview` | `project_id` |  | No question waits any more, and the person has read everything. |
| `specs.new_code.left_out` | `spec_project_repository` | `project_id`, `folder_id`, `files` |  | A folder of new code that no document links was left out of the list (RPO-8): its entry and how many files it had. Never the folder or the reason. |
| `specs.new_code.put_back` | `spec_project_repository` | `project_id`, `folder_id`, `files` |  | A folder of new code that was left out is on the list again (RPO-8): its entry and how many files it has. Never the folder. |
| `specs.new_code.settings_changed` | `spec_project` | `project_id`, `fields`, `weekly`, `alert_files`, `alert_days` |  | A project's notices about new code without a document were changed (RPO-8): which, whether the weekly summary is sent, and after how many files and days a folder is worth a notice (none when null). |
| `specs.release_fixes.found` | `spec_project_repository` | `project_id`, `fix_id` |  | A push to a release branch made a change that the default branch does not have: it is on the list (RPO-14). Never the branch, the commit or a path. |
| `specs.release_fixes.on_main` | `spec_project_repository` | `project_id`, `fix_id` |  | A push brought a fix of a release branch to the default branch: it left the list (RPO-14). |
| `specs.release_fixes.taken_back` | `spec_project_repository` | `project_id`, `fix_id` |  | A push took a fix back on its release branch: it left the list (RPO-14). |
| `specs.release_fixes.item_made` | `spec_project_repository` | `project_id`, `fix_id`, `work_item_id` |  | A work item was made of a fix that is on a release branch and not on the default branch (RPO-14). Never the branch, the commit or a path. |
| `specs.release_fixes.not_needed` | `spec_project_repository` | `project_id`, `fix_id` |  | A person said that the default branch does not need a fix of a release branch (RPO-14). Never the reason. |
| `specs.release_fixes.opened` | `spec_project_repository` | `project_id`, `fix_id` |  | A fix of a release branch that was closed as not needed is open again (RPO-14). |
| `specs.impact.asked` | `spec_impact_report` | `project_id`, `spec_id`, `names`, `wake` |  | A person had a spec's impact looked at (IMP-1): how many names they added to start from, and whether the agent's machine was woken for it. Never the names. |
| `specs.impact.reported` | `spec_impact_report` | `project_id`, `spec_id`, `starts`, `repositories`, `missing` |  | The impact report of a spec was worked out: how many places it started from, the repositories whose code graph answered, and the parts that could not be looked at. Written by the job. |
| `specs.impact.marked` | `spec_impact_report` | `project_id`, `spec_id`, `mark`, `entries` |  | A person marked entries of an impact report as looked at or as not affected, or took their marks back (`none`): how many. Never the entries or the reason. |
| `specs.impact.held` | `spec_impact_report` | `project_id`, `spec_id`, `rules`, `by_hand`, `items` |  | A person had today's behaviour of rules held before their spec changes them (IMP-2): of how many rules, how many of them by hand, and how many work items were made for it. Never the rules. |
| `specs.impact.outdated` | `spec_impact_report` | `project_id`, `spec_id` |  | A push changed a file of an impact report, or more than 50 commits came since it was made. |
| `specs.api_callers.asked` | `spec_document` | `project_id`, `spec_id`, `wake` |  | A person had the code of the project's repositories looked at for callers of a contract's API (IMP-4), and whether the agent's machine was woken for it. |
| `specs.api_callers.found` | `spec_document` | `project_id`, `repositories`, `missing`, `calls` |  | Callers of an API were looked for (IMP-4): how many repositories were read, how many could not be, and how many calls were found. Never a file or a route. Written by the job. |
| `specs.api_callers.log_imported` | `spec_document` | `project_id`, `rows`, `matched`, `routes`, `callers`, `replaced` |  | A person imported a log of who calls an API (IMP-4): its rows, those with a route of the contract, the routes and callers in them, and how many earlier imports it took the place of. Never a name or a route. |
| `specs.api_callers.log_removed` | `spec_document` | `project_id`, `spec_id` |  | A person took an imported log of the callers of an API away (IMP-4). |
| `specs.api_callers.caller_added` | `spec_document` | `project_id`, `spec_id`, `routes` |  | A person added a caller of an API by hand (IMP-4), and of how many routes. Never its name or its contact. |
| `specs.api_callers.caller_changed` | `spec_document` | `project_id`, `spec_id`, `routes` |  | A person changed a caller of an API that was added by hand (IMP-4), and of how many routes it is now. Never its name or its contact. |
| `specs.api_callers.caller_removed` | `spec_document` | `project_id`, `spec_id` |  | A person took a caller of an API away that was added by hand (IMP-4). |
| `specs.api_callers.plan_set` | `spec_document` | `project_id`, `spec_id`, `changes`, `told` |  | A person wrote or changed the plan for the breaking changes of an API contract (IMP-4): how many changes it is for, and how many are told. Never the version, the day, the note or who is told. |
| `specs.api_callers.plan_removed` | `spec_document` | `project_id`, `spec_id` |  | A person took the plan for the breaking changes of an API contract away (IMP-4). |
| `specs.urgent_fix.recorded` | `urgent_fix` | `project_id`, `work_item_id`, `origin`, `owner_id`, `due_on`, `has_pull_request` |  | An urgent fix was recorded (IMP-5), by a person or by the label of a pull request: the work item made for it, who owes the spec and until when. Never the text. |
| `specs.urgent_fix.updated` | `urgent_fix` | `project_id`, `fields` |  | An open urgent fix was changed (IMP-5): the fields, never their values. |
| `specs.urgent_fix.draft_started` | `urgent_fix` | `project_id`, `job_id` |  | The agent started to write from the difference of the merged pull request what an urgent fix changed (IMP-5): after the merge, or because a person asked again. |
| `specs.urgent_fix.closed` | `urgent_fix` | `project_id`, `as`, `test`, `overdue` |  | The spec of an urgent fix was written, or it was no urgent fix (IMP-5): whether a test case or a test file was named or a person said why there is none, and whether its date had passed. Never the reason or the note. |
| `specs.urgent_fix.reopened` | `urgent_fix` | `project_id`, `from` |  | A closed urgent fix was opened again (IMP-5): it owes its spec as before. |
| `specs.urgent_fix.exported` | `spec_project` | `quarter`, `rows` |  | The urgent fixes of a quarter were exported as CSV (IMP-5): the quarter and the number of rows, never their content. |
| `specs.urgent_fix.settings_changed` | `spec_project` | `project_id`, `fields`, `working_days`, `block_at` |  | A project's settings for urgent fixes were changed (IMP-5): which, the working days until the spec is owed, and the number of open ones that stops new ones. Never the label. |
| `specs.guest.invited` | varies | `project_id`, `spec_id`, `documents`, `with_area`, `whole_project`, `questions`, `role`, `ends_on`, `threads_kept`, `added` |  | Somebody outside the organisation was invited to a spec or to documents of it, or is asked questions (SCP-6, `questions`), with a role and a last day (SGN-2). `added`: they were a guest already and saw it at once. The target is the invitation, or the guest. Never the address, nor the words of the invitation. |
| `specs.guest.invitation_resent` | `guest_invitation` | `project_id` |  | An invitation of a guest was sent again with a new link; the old one stopped working (SGN-2). |
| `specs.guest.invitation_revoked` | `guest_invitation` | `project_id` |  | An invitation of a guest was withdrawn before they accepted it (SGN-2). |
| `specs.guest.access_changed` | varies | `project_id`, `grant_id`, `from`, `to`, `ends_on`, `ended_on_before` |  | What a guest (or an invited person) may do with a spec, a document or a project, or until when, was changed (SGN-2). `ended_on_before`: the last day before an extension (or a shorter access), whose giver is the actor (SGN-10). |
| `specs.guest.access_confirmed` | varies | `project_id`, `grants`, `resumed` |  | An Owner or Admin of a project said that accesses of its guests are still right (SGN-10): how many, and how many of them were paused and give again what they gave. |
| `specs.guest.access_paused` | varies | `project_id`, `grant_id` |  | Nobody confirmed the access of a guest in the days there were for it, so it gives nothing until somebody does (SGN-10, by the system). |
| `specs.guest.access_ended` | varies | `project_id`, `grant_id`, `reason` |  | A guest's access to a spec or document ended (SGN-2): somebody ended it, or its last day was over (`expired`, by the system). |
| `guest.accepted` | `guest` | `invitations`, `again` |  | An invited person accepted and is a guest of the organisation (SGN-2): how many open invitations of their address that took up, and whether they were a guest already. |
| `guest.document_read` | `spec_document` | `guest_id` |  | A guest read a document (its text, comments or files), once a guest, document and day (SGN-2). |
| `guest.ended` | `guest` | `reason` |  | Somebody is no guest of the organisation any more (SGN-2): their access was ended, or the last of it was over. What they wrote and approved stays. |
| `guest.invitation_withdrawn` | `guest_invitation` | (none) |  | An open invitation of a guest was withdrawn from the overview of guests, or with the end of all guests of its mail domain (SGN-2). |
| `guest.settings_changed` | `organization` | `enabled`, `domains`, `allow_with_sso`, `review_months`, `agent`, `agent_answers` |  | The organisation's rules for guests were changed (SGN-2): whether it has any, from how many listed mail domains (0: every one), and whether beside its enforced sign-in; every how many months projects confirm their guests (0: never), and whether guests of a project may ask the agent and for how many answers a month (SGN-10). |
| `specs.project_request.sent` | `project_request` | `project_id`, `request`, `side`, `needed_by` |  | A project asked another one of the organisation for something it needs by a date (SGN-5). Like every `specs.project_request` action it is written in both projects (`side`): with the person in their own, without a person in the other. Never what is needed. |
| `specs.project_request.edited` | `project_request` | `project_id`, `request`, `side`, `fields` |  | The asking project changed an open request (SGN-5): the fields, never their values. |
| `specs.project_request.withdrawn` | `project_request` | `project_id`, `request`, `side` |  | The asking project took a request back (SGN-5). |
| `specs.project_request.accepted` | `project_request` | `project_id`, `request`, `side`, `accepted_for`, `late`, `item` |  | The receiving project accepted a request for a date (SGN-5): whether that is after the one it is needed by, and whether a work item was made for it or one that existed answers it. |
| `specs.project_request.refused` | `project_request` | `project_id`, `request`, `side` |  | The receiving project refused a request (SGN-5). Never the reason. |
| `specs.project_request.moved` | `project_request` | `project_id`, `request`, `side`, `accepted_for`, `late` |  | The date promised for a request changed with the due date of the work item that answers it (SGN-5), in the asking project; the change of that work item is recorded in its own. |
| `specs.project_request.done` | `project_request` | `project_id`, `request`, `side` |  | The work item that answers a request was finished, so the request is done (SGN-5), in the asking project. |
| `specs.project_request.reopened` | `project_request` | `project_id`, `request`, `side` |  | The finished work item that answers a request was opened again or canceled, so the request waits again (SGN-5), in the asking project. |
| `specs.project_request.settings_changed` | `spec_project` | `project_id`, `fields`, `allowed` |  | A project's settings for requests from other projects were changed (SGN-5): which, and whether it takes them. Never who hears of them. |
| `specs.programme.project_added` | `spec_project` | `project_id`, `other_project_id`, `side` |  | A project was taken into a programme (SGN-4), which gives nobody a right on it. Like every `specs.programme` action it is written in both (`side`): with the person in their own, without a person in the other. |
| `specs.programme.project_removed` | `spec_project` | `project_id`, `other_project_id`, `side` |  | A project left a programme (SGN-4): by the people of the programme, or of the project. |
| `specs.programme.publishing_changed` | `spec_project` | `project_id`, `other_project_id`, `side`, `publishes` |  | The people of a project let a programme read its numbers, or no longer (SGN-4). |
| `specs.programme_release.created` | `programme_release` | `project_id`, `release_id` |  | A release of a programme was planned (SGN-4.2). `project_id` is the programme, as in every action of its own. |
| `specs.programme_release.updated` | `programme_release` | `project_id`, `release_id`, `fields` |  | The name, the date or the note of a planned release of a programme was changed; never what they say. |
| `specs.programme_release.deleted` | `programme_release` | `project_id`, `release_id` |  | A planned release of a programme was deleted. A frozen one cannot be. |
| `specs.programme_release.left_out` | `programme_release` | `project_id`, `other_project_id`, `side`, `release_id`, `left_out` |  | A project was left out of a planned release of a programme, or taken in again. Written in both (`side`). |
| `specs.programme_release.named` | `programme_release` | `project_id`, `other_project_id`, `side`, `release_id`, `readiness` |  | The people of a project named its release for a release of a programme, or said that it is ready to be frozen, or took that back (`readiness`: where the project stands since). Written in both (`side`). |
| `specs.programme_release.frozen` | `programme_release` | `project_id`, `release_id`, `projects` |  | A release of a programme was frozen, with the release of each of its projects in the same transaction; each project's log has its own `specs.release.frozen`. |
| `specs.programme_week.written` | `programme_week` | `project_id`, `week_id`, `written_by` |  | The page of a programme's weekly state that waits to be sent was written or changed (SGN-4.2): from the numbers alone, by the agent, or by a person. Without a person when a project left the programme or stopped publishing, and the page was written again without it. |
| `specs.programme_week.sent` | `programme_week` | `project_id`, `week_id` |  | A person sent the page of a programme's weekly state to its members; from then on it does not change. |
| `specs.programme_week.deleted` | `programme_week` | `project_id`, `week_id` |  | A page of a programme's weekly state that was not sent was deleted. |
| `specs.handover.passed_on` | `spec_project` | `project_id`, `from_user_id`, `groups` |  | What a person looks after in a project, or looked after before they left, was passed on in one action (SGN-9): how many things of each kind and to whom. Never what they are. |
| `specs.spec.deleted` | `spec` | `project_id` |  | A spec was deleted; it can be restored for 30 days. |
| `specs.spec.restored` | `spec` | `project_id` |  | A deleted spec was restored. |
| `specs.spec.purged` | `spec` | `project_id`, `documents` |  | A spec deleted more than 30 days ago was purged with its documents, versions and activity. |
| `specs.document.changed` | `spec_document` | `project_id`, `revision`, `size_bytes`, `previous_size_bytes` |  | A document's Markdown copy has a new revision (live editing or a server change; never its text). |
| `specs.document.reviewed` | `spec_document` | `project_id`, `open_findings` |  | An agent finished the review of a document that a person or an automation asked for; with the number of findings that are open now. |
| `specs.document.shared` | `user` | `project_id`, `document_id`, `role` |  | A document was shared with a member of the organisation, as Viewer or Commenter on that document only. |
| `specs.document.share_changed` | `user` | `project_id`, `document_id`, `from`, `to` |  | The role of a person's share of a document changed. |
| `specs.document.unshared` | `user` | `project_id`, `document_id`, `role` |  | A person's share of a document was taken back (their role when it was); their open session of it closes. |
| `specs.suggestion.created` | `spec_suggestion` | `project_id`, `document_id`, `source`, `kind`, `before_bytes`, `after_bytes` |  | A suggestion was proposed on a document (by a person, an agent, an automation, an MCP client or an API token). |
| `specs.suggestion.accepted` | `spec_suggestion` | `project_id`, `document_id`, `source`, `kind`, `before_bytes`, `after_bytes` |  | A suggestion was accepted: its change is now in the document. |
| `specs.suggestion.rejected` | `spec_suggestion` | `project_id`, `document_id`, `source`, `kind`, `before_bytes`, `after_bytes` |  | A suggestion was rejected: the document keeps its text. |
| `specs.suggestion.withdrawn` | `spec_suggestion` | `project_id`, `document_id`, `source`, `kind`, `before_bytes`, `after_bytes` |  | The author took their suggestion back. |
| `specs.suggestion.outdated` | `spec_suggestion` | `project_id`, `document_id`, `source`, `kind`, `before_bytes`, `after_bytes` |  | The text a suggestion changed is gone from the document, so it can no longer be decided. |
| `specs.source.added` | `requirement_source` | `project_id`, `document_id`, `kind`, `proposed` |  | A source was attached to a place of a document (a criterion, a requirement or a heading): its kind, and whether it waits with a suggestion. |
| `specs.source.removed` | `requirement_source` | `project_id`, `document_id`, `kind`, `proposed` |  | A source was taken away from a place of a document; the versions that had it still show it. |
| `specs.source.confirmed` | `requirement_source` | `project_id`, `document_id`, `kind`, `proposed` |  | A person looked at what a source says now (lines of code that a push had changed, the passage of a new version of a file, a frame in Figma, a value of a configuration table or a measurement) and said that the place of the document rests on it still. |
| `specs.source.different` | `requirement_source` | `project_id`, `document_id`, `kind`, `proposed` |  | A person said that a place which uses a requirement of another project differs from it on purpose (SGN-6). The reason is not in the entry. |
| `specs.source.changed` | `requirement_source` | `project_id`, `document_id`, `count` |  | A knowledge file has other words where a document quotes it (TRC-2), a push changed lines of code that a rule rests on, took them away or brought them back (RUL-1), or a frame in Figma, a value of a configuration table, a measurement or a requirement of another project is another one now: once for the document and the new text or push, with how many of its sources are to be looked at; the target is the first of them. |
| `specs.source.withdrawn` | `requirement_source` | `project_id`, `document_id`, `count` |  | Knowledge files were withdrawn that a document quotes (TRC-3): with how many of its sources are to be looked at; the target is the first of them. |
| `specs.source.ending` | `requirement_source` | `project_id`, `document_id`, `count` |  | What a document quotes from knowledge files ends within 30 days (TRC-4): with how many of its sources are to be looked at; the target is the first of them. |
| `specs.source.ended` | `requirement_source` | `project_id`, `document_id`, `count` |  | What a document quotes from knowledge files holds no more since yesterday (TRC-4): with how many of its sources are to be looked at; the target is the first of them. |
| `specs.source.dated` | `requirement_source` | `project_id`, `document_id`, `kind`, `proposed` |  | A person said from which and until which day the passage holds that a source quotes, or that the days of its file count again (TRC-4). |
| `specs.source.returned` | `requirement_source` | `project_id`, `document_id`, `count` |  | Withdrawn knowledge files that a document quotes count again (TRC-3): with how many of its sources nobody had looked at, and need not any more; the target is the first of them. |
| `specs.open_point.created` | `open_point` | `project_id`, `point`, `kind`, `state`, `sides`, `links` |  | An open point was added, or proposed by an agent (state `proposed`): how many sides it has and how many specs, documents and places it concerns. |
| `specs.open_point.updated` | `open_point` | `project_id`, `point`, `kind`, `fields` |  | The title, the note, the owner or the date of an open point, or what an assumption says, was changed; RUL-4: the bug of a rule that is to be fixed was filed later, or its new words were suggested; IMP-7: who relies on an oddity, the places of its code or its date were changed, or a test that holds it was planned (the field names only). |
| `specs.open_point.decided` | `open_point` | `project_id`, `point`, `kind`, `outcome`, `follows_side` |  | A person accepted a proposed open point, decided or dismissed one, said that an assumption holds or was wrong, that a rule that looks wrong stays, is to be fixed or is unknown for now (RUL-4), the same of an oddity (IMP-7), or opened one again; `follows_side`: whether the decision is what one of its sides says. |
| `specs.open_point.commented` | `open_point` | `project_id`, `point`, `kind` |  | Someone commented on an open point (never the comment). |
| `specs.open_point.linked` | `open_point` | `project_id`, `point`, `kind`, `to` |  | An open point was linked to a spec, a document or a place of one that it concerns. |
| `specs.open_point.unlinked` | `open_point` | `project_id`, `point`, `kind`, `to` |  | A spec, a document or a place was taken off an open point. |
| `specs.change_request.created` | `change_request` | `project_id`, `request`, `copied_from` |  | A change request was written, or made as a copy of a decided one (`copied_from`). |
| `specs.change_request.updated` | `change_request` | `project_id`, `request`, `fields` |  | A change request that was not sent yet was changed (the field names only). |
| `specs.change_request.deleted` | `change_request` | `project_id`, `request` |  | A change request that was not sent yet was deleted. |
| `specs.change_request.sent` | `change_request` | `project_id`, `request`, `decided_by`, `requirements`, `specs`, `work_items`, `clauses` |  | A change request was sent for decision, by the project's rule or by one person from outside: how many requirements, specs, work items and clauses of a contract its effect names. |
| `specs.change_request.taken_back` | `change_request` | `project_id`, `request` |  | A change request that waited for its decision was taken back to change it; what was decided so far no longer counts. |
| `specs.change_request.approval_given` | `change_request` | `project_id`, `request`, `decision`, `outside`, `forUserId` |  | A person accepted a change request that still waits for other people; `forUserId` when a deputy did it for this person (SGN-8). |
| `specs.change_request.decided` | `change_request` | `project_id`, `request`, `decision`, `outside`, `forUserId` |  | A change request was accepted, refused or postponed (never the reason); `outside`: by a guest of the organisation (SGN-2); `forUserId` when a deputy did it for this person (SGN-8). |
| `specs.change_request.done` | `change_request` | `project_id`, `request`, `how` |  | The change of an accepted request is made: every phase reopened for it is approved again (`approved`), or an Admin or Owner of the project said so (`person`). |
| `specs.change_request.exported` | `spec_project` | `project_id`, `rows` |  | A project's change requests and urgent fixes were exported as CSV (how many rows). |
| `specs.change_request.settings_changed` | `spec_project` | `project_id`, `fields`, `required`, `template_id` |  | Whether reopening a phase after a frozen version needs an accepted change request, or which approval template decides them, was changed. |
| `specs.project_document.created` | `spec_document` | `project_id`, `kind`, `from_template`, `size_bytes`, `uploaded` |  | A product or steering document, a project skill or a feature document was created (its kind, whether from a starter template, its size, and for a skill whether it was uploaded from a file). |
| `specs.project.writing_rules_added` | `spec_project` | `project_id`, `count` |  | The system added the writing-rules skills a project made before them lacked (how many). |
| `specs.skill.builtin_updated` | `spec_document` | `project_id`, `skill_source`, `version` |  | A person updated a project's copy of a built-in skill to the version Nexgile ships (the source and that version); the text before stays in the document's history. |
| `specs.skill.builtin_kept` | `spec_document` | `project_id`, `skill_source`, `version` |  | A person kept a project's copy of a built-in skill as it is: the notice of that version (and older ones) no longer shows. |
| `specs.skill.published` | `spec_document` | `project_id`, `library_skill_id`, `version`, `review` |  | A person published a project skill to the organisation Skills Library as a Specs agent skill: the library skill and the version made, pending review or approved at once (the library's own `skills.version_published` row is written too). |
| `specs.skill.library_updated` | `spec_document` | `project_id`, `library_skill_id`, `version` |  | A person updated a project's copy of an organisation library skill to the library's newest approved version (Update from source); the text before stays in the document's history. |
| `specs.skill.library_kept` | `spec_document` | `project_id`, `library_skill_id`, `version` |  | A person kept a project's copy of an organisation library skill as it is: the notice of that library version (and older ones) no longer shows. |
| `specs.skill.library_merged` | `spec_document` | `project_id`, `library_skill_id`, `version`, `suggestions`, `conflicts`, `skipped` |  | A person merged an organisation library skill's newer version into the project's copy (Merge with mine): how many agent suggestions were made, how many passages both had changed (each with an agent comment) and how many differences were not offered. |
| `specs.contract.created` | `spec_document` | `project_id`, `spec_id`, `from`, `size_bytes` |  | An API contract (an OpenAPI or AsyncAPI file) was added to a spec: from a file or pasted text, from a connected repository's file, from the small file a new contract starts with, or by an import. |
| `specs.contract.updated` | `spec_document` | `project_id`, `spec_id`, `fields` |  | An API contract's file name changed, or the repository file it is compared with. |
| `specs.contract.replaced` | `spec_document` | `project_id`, `spec_id`, `revision`, `size_bytes`, `before_version_id` |  | An API contract's whole text was replaced by a file; the text before is a version of the document. |
| `specs.contract.deleted` | `spec_document` | `project_id`, `spec_id` |  | An API contract was taken out of its spec (it is purged 30 days later). |
| `specs.project_document.renamed` | `spec_document` | `project_id`, `kind`, `fields` |  | A product or steering document's, a project skill's or a feature document's name (its file or folder name in a repository) or title changed. |
| `specs.area_step.dismissed` | `spec_project` | `answer` |  | The next step of an area of the product was dismissed on the project's home: what happens with the area (never its name). |
| `specs.area_step.restored` | `spec_project` | `answer` |  | A dismissed next step of an area of the product shows on the project's home again. |
| `specs.code_drift_offer.hidden` | `spec_project` | `days` |  | A person pressed Not now on the offer to check pushes against the project's documents (Detect code drift): it stays away for so many days, for everybody in the project. |
| `specs.project_document.moved` | `spec_document` | `project_id`, `kind`, `level`, `top`, `spread` |  | A feature document was moved in the feature tree: the level it is at now, whether it is at the top, and whether its siblings got new order keys. |
| `specs.project_document.deleted` | `spec_document` | `project_id`, `kind` |  | A product or steering document, a project skill or a feature document was deleted; it is purged after 30 days and its name stays taken until then. |
| `specs.steering.front_matter_changed` | `spec_document` | `project_id`, `kind`, `revision`, `fields` |  | A product or steering document's front matter changed: which fields (inclusion, file patterns, description, name, other keys), never their values. |
| `specs.design_document.created` | `spec_document` | `project_id`, `scope`, `repository_id`, `default_export_path`, `size_bytes` |  | A system design document was created from its scope's template (its scope, repository, whether it exports to the default path, and its size). |
| `specs.design_document.updated` | `spec_document` | `project_id`, `fields` |  | A system design document's name, title, scope, category (DOC-3), export path or repository changed (the field names only). |
| `specs.design_document.export_path_changed` | `spec_document` | `project_id`, `repository_id`, `repository_changed` |  | The file a system design document is exported to changed: another path, or another connected repository (never the path itself). |
| `specs.design_document.deleted` | `spec_document` | `project_id`, `scope` |  | A system design document was deleted; it is purged after 30 days and its name and export path stay taken until then. |
| `specs.document.release_changed` | `spec_document` | `project_id`, `release_id`, `previous_release_id` |  | A project document was said to describe a release, whose code its links are then checked at, or the project as it is today again (the two releases). |
| `specs.template.updated` | `spec_template` | `project_id`, `template_type`, `size_bytes` |  | A project's template of a document type was saved: new documents of that type start from it (its type and size). |
| `specs.template.reset` | `spec_template` | `project_id`, `template_type` |  | A project's template of a document type was reset to the built-in text. |
| `specs.template.copied` | `spec_project` | `project_id`, `count` |  | A new project copied the organisation's templates as its own (how many). |
| `specs.writing_standard.updated` | `spec_project` | `project_id`, `changed`, `requirement_ids`, `terminology`, `behaviour_rules`, `language`, `source_required` |  | A project's writing standard for requirements was saved: stable or numbered IDs, the Terminology and Behaviour and rules sections of new requirements documents, the language of new documents, and whether every requirement needs a source. |
| `specs.org_template.updated` | `organization` | `template_type`, `size_bytes` |  | An organisation template of a document type was saved: projects created afterwards copy it (its type and size). |
| `specs.org_template.reset` | `organization` | `template_type` |  | An organisation template was reset to the built-in text; projects that copied it keep their copy. |
| `specs.term.created` | `spec_term` | `project_id`, `language`, `state` |  | A term was added to a project, or proposed by the agent (state `proposed`; its language and state, never the word). |
| `specs.term.updated` | `spec_term` | `project_id`, `language`, `state`, `fields` |  | A project's term was changed or agreed (the field names only). |
| `specs.term.deleted` | `spec_term` | `project_id`, `language`, `state` |  | A term of a project was deleted (or a proposed one was not taken). |
| `specs.org_term.created` | `spec_term` | `language`, `state` |  | A term was added to the organisation's list, the base of every project's. |
| `specs.org_term.updated` | `spec_term` | `language`, `state`, `fields` |  | A term of the organisation's list was changed (the field names only). |
| `specs.org_term.deleted` | `spec_term` | `language`, `state` |  | A term of the organisation's list was deleted. |
| `specs.quality_entry.created` | `quality_entry` | `hidden` |  | An entry of the organisation's own was added to its quality targets. |
| `specs.quality_entry.updated` | `quality_entry` | `of`, `hidden`, `fields` |  | An entry of the organisation's quality targets was changed, hidden or shown (the field names only; `words`: back to the product's words). |
| `specs.quality_entry.reset` | `quality_entry` | `of` |  | The organisation's change to a quality target of the product was taken back, or an entry of its own was deleted. |
| `specs.feature_pair.answered` | `spec_document` | `other_document_id`, `answer` |  | Somebody said that two features of different projects are not the same, or took that back (`open`; `same`: they are the same after all). The target is one of the two, `other_document_id` the other. |
| `specs.feature_comparison.changed` | `feature_comparison` | `change`, `features`, `rows`, `different` |  | A comparison of the same capability in several projects was made, got a feature or lost one, was given to an agent, got its table, was downloaded or deleted, by the person of the entry or by the service. `features`: those it is about, or that came or went; `rows`: those of its table; `different`: those where the systems differ. |
| `specs.own_topic.created` | `own_topic` | (none) |  | A topic of the organisation's own was added to the list that projects are checked against. |
| `specs.own_topic.updated` | `own_topic` | `fields` |  | A topic of the organisation's own was changed (the field names only). |
| `specs.own_topic.deleted` | `own_topic` | `projects` |  | A topic of the organisation's own was deleted, with what projects said about it (in how many projects). |
| `specs.topics.systems_set` | `spec_project` | `project_id`, `systems` |  | A person chose which kinds of system a project is, so which topics its documents should speak of. |
| `specs.topics.checked` | `spec_project` | `project_id`, `covered`, `partly`, `missing`, `not_relevant` |  | The agent checked topics of a project's documents (how many it found covered, partly covered, missing or not relevant). |
| `specs.topic.excluded` | `spec_project` | `project_id`, `topic` |  | A person said that a topic does not matter in a project (the topic; never the reason). |
| `specs.topic.included` | `spec_project` | `project_id`, `topic` |  | A person took back that a topic does not matter in a project. |
| `specs.topic.point_set` | `spec_project` | `project_id`, `topic`, `point` |  | An open point was linked to a topic of a project, or taken away from it (no `point`). |
| `specs.variants.changed` | `spec_project` | `project_id`, `dimensions`, `variants` |  | A person changed for which countries, customers or editions a project is written (in how many ways it differs, and how many variants there are; never their names). |
| `specs.scope.changed` | `spec_document` | `project_id`, `fields`, `from`, `to` |  | A person changed what stands beside a requirement: its importance (from which to which), value, effort, who said so, or what it needs. |
| `specs.scope.plan_set` | `spec_project` | `project_id`, `spec_id`, `release_id`, `capacity_days`, `until` |  | A person said how many days there are for a spec or a release, or by when a spec has to be ready. |
| `specs.scope.cut_taken` | `spec_project` | `project_id`, `spec_id`, `release_id`, `left_out`, `returned`, `capacity_days` |  | A person took the proposed cut of a spec or a release: how many requirements became "not now", and how many came back because others need them. |
| `specs.scope.cut_undone` | `spec_project` | `project_id`, `spec_id`, `release_id`, `restored` |  | A person took back the cuts of a spec or a release: how many requirements are as important as before. |
| `specs.scope.settings_changed` | `spec_project` | `project_id`, `small_days`, `medium_days`, `large_days`, `must_share` |  | A project changed the days that S, M and L stand for, or the share of "must" its Scope boards warn at. |
| `specs.goals.changed` | `spec_project` | `project_id`, `added`, `changed`, `removed` |  | A product document was stored with other goals than before: how many are new, have other words or are gone. What one person writes within an hour is one entry for each goal. |
| `specs.goals.explained` | `spec_project` | `project_id`, `goal_id`, `change_id`, `has_reason` |  | A person wrote why a goal changed, or took the reason away (never the reason). |
| `specs.goals.proposed` | `spec_project` | `project_id`, `proposed` |  | An agent proposed which goals requirements serve; each waits for a person. |
| `specs.goals.decided` | `spec_project` | `project_id`, `action`, `requirements`, `goal_id` |  | A person said which goal requirements serve, answered what an agent proposed, or decided what becomes of requirements whose goal changed: how many, and the goal they were linked to or kept for. |
| `specs.goals.work_decided` | `spec_project` | `project_id`, `action`, `items` |  | A person cancelled open work items that were only for dropped requirements, or said that they stay. A cancelled one has its own entry too. |
| `specs.question_set.created` | `question_set` | `project_id`, `questions`, `people` |  | A set of questions for a role was written: by a person as a draft, or by an agent as a proposal. How many questions it has and people it names. |
| `specs.question_set.deleted` | `question_set` | `project_id` |  | A set of questions that was never sent was deleted. |
| `specs.question_set.sent` | `question_set` | `project_id`, `questions`, `people`, `outside`, `due_on` |  | A set of questions was sent: how many questions, to how many people, how many of them outside the organisation, and the last day of an answer. |
| `specs.question_set.answered` | `question_set` | `project_id`, `again` |  | A person who was asked answered all their questions of a set; `again`: they had before, and others were added since, or they changed an answer. |
| `specs.question_set.closed` | `question_set` | `project_id`, `early`, `missing` |  | A set of questions was closed: by a person (`early`), or because its last day was over. How many answers were missing. |
| `specs.question_set.until_changed` | `question_set` | `project_id`, `due_on`, `reopened` |  | A sent set of questions got another last day; `reopened`: it was closed and is answered again. |
| `specs.question_set.people_changed` | `question_set` | `project_id`, `added`, `removed`, `outside`, `passed_on` |  | Somebody was added to a set of questions that was sent, or taken out of it; `outside`: they are not of the organisation; `passed_on`: a person who was asked said that they know. |
| `specs.question.settled` | `question_set` | `project_id`, `outcome`, `answers`, `by_itself` |  | What became of the answers to a question: a requirement was suggested, an open point was made or got a comment, or a person settled it. `by_itself`: the answers differ, and the point was made without a person. |
| `specs.demand_list.created` | `demand_list` | `project_id`, `kind`, `sections`, `is_limited` |  | A list of demands was made from knowledge files (its kind, in how many sections its source is read, and with `is_limited` whether it is for named people alone). |
| `specs.demand_list.people_changed` | `demand_list` | `project_id`, `is_limited`, `people`, `added`, `removed` |  | A list of demands is for named people alone now, for other ones, or for everybody again (`is_limited: false`): how many people, and how many of them are new or were taken off. Its files are read by the same people. Whoever manages the project can do it without being one of them. |
| `specs.contract_scope.marked` | `spec_project` | `project_id`, `mark`, `features`, `specs`, `work_items` |  | A person said why features, specs or work items are done that no clause of a contract asks for (how many of each), or took that back (`none`). |
| `specs.demand_list.updated` | `demand_list` | `project_id`, `fields` |  | A list of demands got another name or kind, or another address or date of its official text (the field names only). |
| `specs.demand_list.deleted` | `demand_list` | `project_id`, `kind`, `demands` |  | A list of demands was deleted with its answers (how many demands counted in it). |
| `specs.demand_list.edition_started` | `demand_list` | `project_id`, `edition`, `sections`, `same_sections` |  | A newer version of the source of a list of demands is read (`same_sections`: the ones with the same text as before, which are not read again). |
| `specs.demands.found` | `demand_list` | `project_id`, `sections`, `found` |  | The agent or a person read sections of the source of a list of demands (how many demands wait for a decision because of it). |
| `specs.demands.decided` | `demand_list` | `project_id`, `decision`, `added`, `changed`, `dropped` |  | A person accepted or declined found demands, or changes between two versions of the source, or took back declined demands (`restore`). |
| `specs.demand.created` | `demand` | `project_id`, `list_id` |  | A person added a demand to a list by hand. |
| `specs.demand.updated` | `demand` | `project_id`, `list_id`, `state`, `fields` |  | A project's answer to a demand changed (its state and the field names; never the answer). |
| `specs.demands.changed` | `demand_list` | `project_id`, `demands`, `fields`, `is_undo` |  | A project's answers to many demands changed in one step (how many, and the field names; `is_undo`: an earlier change was taken back). |
| `specs.demands.reopened` | `spec_document` | `project_id`, `opened`, `restored` |  | Requirements of a document were deleted, so the demands they answered are open again; or they are there again, and so is the state of their demands (`restored`). |
| `specs.demand.requirement_linked` | `demand` | `project_id`, `list_id`, `document_id` |  | A person linked a demand to a requirement that answers it (the document of the requirement). |
| `specs.demand.requirement_unlinked` | `demand` | `project_id`, `list_id`, `document_id` |  | A person took a requirement away from a demand (the document of the requirement). |
| `specs.demands.requirements_proposed` | `demand_list` | `project_id`, `proposed` |  | The agent proposed requirements that answer demands of a list (how many wait for a decision because of it). |
| `specs.demands.requirements_decided` | `demand_list` | `project_id`, `decision`, `requirements` |  | A person accepted or declined proposed requirements of demands. |
| `specs.demand_list.exported` | `demand_list` | `project_id`, `format`, `demands` |  | A person downloaded the demands of a list with their answers, as CSV or filled into a copy of the customer's Excel file (how many demands). |
| `specs.demand_list.taken_up` | `demand_list` | `project_id` |  | A project uses a list of controls that belongs to the organisation. |
| `specs.demand_list.left` | `demand_list` | `project_id` |  | A project stopped using a list of the organisation: its answers, requirements and proofs for the list were deleted. |
| `specs.control_proof.added` | `demand` | `project_id`, `list_id`, `proof_id`, `kind`, `good_until` |  | A person added a proof to a control (what it is, and until when it is good). |
| `specs.control_proof.changed` | `demand` | `project_id`, `list_id`, `proof_id`, `kind`, `good_until` |  | A person renewed a proof of a control or gave it another title. |
| `specs.control_proof.deleted` | `demand` | `project_id`, `list_id`, `proof_id`, `kind`, `good_until` |  | A person took a proof away from a control. |
| `specs.control.checked` | `demand` | `project_id`, `list_id` |  | A person looked at a control whose words had changed: its requirements and proofs still hold. |
| `specs.design_category.created` | `spec_design_category` | `project_id`, `starting_text_chars` |  | A project admin added a design category (the length of its starting text). |
| `specs.design_category.updated` | `spec_design_category` | `project_id`, `fields` |  | A design category's name or starting text changed (the field names only); its documents keep their text. |
| `specs.design_category.deleted` | `spec_design_category` | `project_id`, `documents` |  | A design category was deleted; its documents (how many) stay, without a category. |
| `specs.comment.thread_created` | `spec_comment_thread` | `project_id`, `document_id`, `thread_id`, `anchor`, `comment_id`, `source`, `body_chars`, `mentions`, `members_only`, `kind` |  | A comment thread was started on a document (by a person, an agent, an MCP client or an API token), with its kind when it says what is wrong. |
| `specs.comment.replied` | `spec_comment` | `project_id`, `document_id`, `thread_id`, `anchor`, `comment_id`, `source`, `body_chars`, `mentions`, `members_only` |  | A reply was added to a comment thread. |
| `specs.comment.edited` | `spec_comment` | `project_id`, `document_id`, `thread_id`, `anchor`, `comment_id`, `source`, `body_chars`, `mentions`, `members_only` |  | The author changed their comment. |
| `specs.comment.deleted` | `spec_comment` | `project_id`, `document_id`, `thread_id`, `anchor`, `comment_id`, `source`, `body_chars`, `mentions`, `members_only` |  | A comment was deleted: its text and mentions are gone, its author and time stay. |
| `specs.comment.resolved` | `spec_comment_thread` | `project_id`, `document_id`, `thread_id`, `anchor`, `rating` |  | A comment thread was resolved; on a thread an agent started, with the rating given (useful or not). |
| `specs.comment.reopened` | `spec_comment_thread` | `project_id`, `document_id`, `thread_id`, `anchor` |  | A resolved comment thread was opened again. |
| `specs.comment.audience_changed` | `spec_comment_thread` | `project_id`, `document_id`, `thread_id`, `anchor`, `members_only` |  | Somebody changed who reads a comment thread: members only, or everybody who reads the document, guests too. |
| `specs.comment.kind_changed` | `spec_comment_thread` | `project_id`, `document_id`, `thread_id`, `anchor`, `kind`, `was` |  | A person set, changed or took away the kind of a comment thread (what is wrong with its passage); none is a normal comment. |
| `specs.comment.orphaned` | `spec_comment_thread` | `project_id`, `document_id`, `thread_id`, `anchor` |  | The text a comment thread was on was removed from the document; the thread stays listed with its quote. |
| `specs.phase.approval_added` | `approval` | `specId`, `phase`, `approvalId`, `versionId`, `count`, `required`, `stepId`, `forUserId`, `guestId`, `signatureId`, `contracts`, `breaking_changes`, `reasons` |  | A person approved a spec's phase (one approval, bound to an `approval` version of the document); `count` of `required` open approvals, over all steps; `stepId` for a phase with steps, `forUserId` when a deputy gave it for this person (SGN-8), `guestId` when a guest of the organisation gave it (SGN-2), `signatureId` when they signed it after signing in again (SGN-11). For a Design phase with API contracts: how many of them, their breaking changes against the last approved versions and how many reasons were given (never a reason's text). |
| `specs.phase.approved` | `approval` | `specId`, `phase`, `versionId`, `people` |  | A spec's phase is approved (its open approvals reached the policy's count): the document is locked at the version named; `people` approved it. |
| `specs.phase.approval_withdrawn` | `approval` | `specId`, `phase`, `approvalId`, `reason`, `count`, `required` |  | An approval of a phase was withdrawn: by the approver, by a reopen, because the approver may no longer approve, or because it fits no open step of a changed policy. |
| `specs.phase.reopened` | `approval` | `specId`, `phase`, `reopenId`, `cause`, `withdrawn`, `phases`, `changeRequest`, `urgentFixId`, `forUserId` |  | A phase was reopened (by Reopen, or by accepting a suggestion on its approved document): it and every later phase need approval again. `changeRequest` or `urgentFixId`: the accepted change request (SCP-3) or the urgent fix it was reopened for; `forUserId` when a deputy did it for this person (SGN-8). |
| `specs.phase.sent_back` | `approval` | `specId`, `phase`, `sendBackId`, `stepId`, `threadId`, `withdrawn`, `forUserId` |  | An approval step sent an open phase back (SGN-1); the reason is the comment thread named. `withdrawn`: the approvals the policy withdrew with it; `forUserId` when a deputy did it for this person (SGN-8). |
| `specs.phase.review_requested` | `approval` | `specId`, `phase`, `requestId`, `recipients` |  | Someone asked people who may approve to review a phase. |
| `specs.rehearsal.added` | `spec` | `project_id`, `rehearsal_id`, `checks`, `failed`, `held` |  | A rehearsal of a spec that moves data was entered (RPL-2): how many checks it has, how many of them did not hold, and whether every one held. Never a name or a value. |
| `specs.rehearsal.deleted` | `spec` | `project_id`, `rehearsal_id`, `left` |  | A rehearsal of a spec that moves data was deleted (RPL-2), and how many the spec has left. |
| `specs.approval_policy.changed` | `approval` | `specId`, `fields`, `approverRoles`, `approvers`, `required`, `withdrawn`, `steps` |  | A spec's approval policy changed (which fields; the roles, how many people are named and the count required); `withdrawn` open approvals it no longer counts; `steps`: how many steps it has, when it has any. |
| `specs.code_import.version_added` | `spec_code_import` | `project_id`, `version`, `database`, `objects`, `unreadable`, `masked`, `bytes` |  | The export of a database was imported into a project as code: which version of the import it is, the database's name, how many objects it has, how many of them cannot be read, how many values were hidden, and the size of the upload. |
| `specs.code_import.deleted` | `spec_code_import` | `project_id`, `versions` |  | An imported database was deleted from a project, with its files, its repository and every version. |
| `specs.code_upload.version_added` | `spec_code_import` | `project_id`, `version`, `files`, `left_out`, `bytes`, `unpacked_bytes` |  | An uploaded folder of code became a version of its repository in a project: which version it is, how many files it has, how many were left out, the size of the upload and of its files. |
| `specs.code_upload.deleted` | `spec_code_import` | `project_id`, `versions` |  | Uploaded code was deleted from a project, with its files, its repository and every version. |
| `specs.document_file.made` | varies | `project_id`, `format`, `include`, `documents`, `bytes`, `parity_plan_id`, `old_rules`, `cutover_plan_id` |  | A file was made from a document, a spec or a page's documents for the person who asked for it (the target): its format, what it holds besides the accepted text, and how many documents and bytes. A parity plan's list also names the plan, and says whether the old system's rules may be in it. |
| `specs.word_template.changed` | `organization` | `bytes`, `styles`, `missing_styles`, `header`, `footer` |  | An owner or admin uploaded the organisation's Word template: the size of the upload, how many styles it has and lacks, and whether it has a header and a footer. |
| `specs.word_template.removed` | `organization` | (none) |  | The organisation's Word template was taken away: Word files have the built-in look again. |
| `specs.approval_default.changed` | `spec_project` | `project_id`, `template_id` |  | A project chose the approval template its new specs start with (`template_id`; null: Standard). Specs that exist keep their policy. |
| `specs.approval_template.created` | `organization` | `template_id`, `steps` |  | An organisation made a template of an approval policy (the most steps a phase has in it). |
| `specs.approval_template.updated` | `organization` | `template_id`, `steps` |  | An approval template was renamed or changed; specs that started with it keep their policy. |
| `specs.approval_template.deleted` | `organization` | `template_id`, `projects` |  | An approval template was deleted; `projects` that chose it start new specs with Standard again. |
| `specs.work_item.created` | `work_item` | `item`, `fields`, `statusFrom`, `statusTo` |  | Someone made a work item (on its own, for a spec, or from a task line of `tasks.md`); `fields` names those set besides the title. |
| `specs.work_item.updated` | `work_item` | `item`, `fields`, `statusFrom`, `statusTo` |  | A work item's fields changed (`fields`); a status change also names the status before and after. |
| `specs.work_item.canceled` | `work_item` | `item`, `fields`, `statusFrom`, `statusTo` |  | A work item was canceled (its task line leaves `tasks.md`, so the Conductor does not run it). |
| `specs.work_item.restored` | `work_item` | `item`, `fields`, `statusFrom`, `statusTo` |  | A canceled work item was restored to the status it had. |
| `specs.work_item.deleted` | `work_item` | `item`, `fields`, `statusFrom`, `statusTo` |  | An admin deleted a work item (one with no linked pull request or thread); its key is never used again. |
| `specs.work_item.linked` | `work_item` | `item`, `fields`, `statusFrom`, `statusTo`, `linkId`, `linkKind`, `origin` |  | A pull request or a cloud thread was linked to a work item. |
| `specs.work_item.unlinked` | `work_item` | `item`, `fields`, `statusFrom`, `statusTo`, `linkId`, `linkKind`, `origin` |  | A pull request or a cloud thread was unlinked from a work item. |
| `specs.work_item.context_linked` | `work_item` | `item`, `fields`, `statusFrom`, `statusTo`, `linkId`, `contextKind`, `targetId` |  | A document (or one of its headings), a knowledge file, a feedback item or a theme was added to a work item's Context. |
| `specs.work_item.context_unlinked` | `work_item` | `item`, `fields`, `statusFrom`, `statusTo`, `linkId`, `contextKind`, `targetId` |  | A link was removed from a work item's Context. |
| `specs.work_item.ticket_changed` | `work_item` | `item`, `there`, `problems` |  | JSY-2: the ticket that a work item follows was found (`there`), is not in its project of the tracker any more, or has other values than before that cannot be applied (the fields in `problems`). The item itself did not change. |
| `specs.work_item.commented` | `work_item` | `item`, `commentId`, `source`, `body_chars` |  | Someone wrote in a work item's discussion (the comment's id, source and length; never its text). |
| `specs.test_case.created` | `test_case` | `projectId`, `caseId`, `case`, `fields`, `statusFrom`, `statusTo` |  | Someone made a test case in a project; `fields` names those set (title, steps and status always). |
| `specs.test_case.updated` | `test_case` | `projectId`, `caseId`, `case`, `fields`, `statusFrom`, `statusTo` |  | A test case's fields changed (`fields`); a status change also names the status before and after. |
| `specs.test_case.deleted` | `test_case` | `projectId`, `caseId`, `case`, `fields`, `statusFrom`, `statusTo` |  | A project admin deleted a test case (it leaves the list, search and the criteria counts; its history stays). |
| `specs.test_case.rule_linked` | `test_case` | `projectId`, `caseId`, `case`, `documentId` |  | Someone said that a test case checks a rule of a feature document (DBR-7; never the text of either). |
| `specs.test_case.rule_unlinked` | `test_case` | `projectId`, `caseId`, `case`, `documentId` |  | Someone took a rule of a feature document away from a test case, or declined the one that the agent proposed for it. |
| `specs.test_case_rules.proposed` | `spec_project` | `projectId`, `links` |  | The agent proposed which rules of features test cases check (how many links wait for a person because of it). |
| `specs.test_case_rules.decided` | `spec_project` | `projectId`, `decision`, `links` |  | A person accepted or declined proposed links between test cases and rules. |
| `specs.test_case.commented` | `test_case` | `projectId`, `caseId`, `case`, `commentId`, `source`, `body_chars`, `mentions` |  | Someone wrote in a test case's discussion (the comment's id, source, length and how many people it mentions; never its text). |
| `specs.test_cases.bulk_updated` | `spec_project` | `projectId`, `count`, `changed`, `fields` |  | Someone changed or deleted many test cases at once from the list (how many were named, how many changed, which fields); each case also has its own row. |
| `specs.test_cases.imported` | `spec_project` | `projectId`, `importId`, `tool`, `created`, `updated`, `leftOut` |  | Someone imported test cases from a file of another tool (DBR-7): how many are new, how many changed and how many rows could not be read; never the name of the file or of a tool that we do not know. |
| `specs.ai_test_set.imported` | `ai_test_set` | `projectId`, `setId`, `version`, `cases`, `leftOut`, `hidden` |  | Someone imported a test set of a feature that uses AI, or a new version of one: how many cases it has, how many rows were left out and in how many cells something was hidden. |
| `specs.ai_test_set.renamed` | `ai_test_set` | `projectId`, `setId` |  | Someone renamed a test set of a feature that uses AI (never its names). |
| `specs.ai_test_set.deleted` | `ai_test_set` | `projectId`, `setId`, `version`, `results` |  | A project admin deleted a test set of a feature that uses AI, with its versions and the results of its runs. |
| `specs.ai_test_set.exported` | `ai_test_set` | `projectId`, `setId`, `version`, `cases` |  | Someone downloaded the cases of a version of a test set as CSV (how many; never their text). |
| `specs.ai_test_result.imported` | `ai_test_set` | `projectId`, `setId`, `resultId`, `version`, `cases`, `right`, `dangerous`, `handedOver`, `reached`, `missed`, `undecided`, `isLatest` |  | Someone imported what a run of a test set came to: how many cases were right, dangerous and handed over to a person (null: the run does not say), whether it is the last run, and how many targets it reaches and misses. |
| `specs.ai_test_result.counted` | `ai_test_set` | `projectId`, `setId`, `resultId`, `version`, `cases`, `right`, `dangerous`, `handedOver`, `reached`, `missed`, `undecided` |  | Someone counted the last run of a test set again, after a target of a requirements document was added or changed. |
| `specs.ai_test_result.deleted` | `ai_test_set` | `projectId`, `setId`, `resultId`, `version` |  | Someone deleted the result of a run of a test set, with the test run that recorded it. |
| `specs.release.created` | `release` | `projectId`, `releaseId`, `kind`, `scope`, `repositories` |  | A project owner or admin made a release or a baseline of a project: its kind, what it is to hold and how many repositories it names. |
| `specs.release.updated` | `release` | `projectId`, `releaseId`, `fields` |  | A project owner or admin changed a planned release (`fields`). |
| `specs.release.frozen` | `release` | `projectId`, `releaseId`, `documents`, `specs`, `features`, `approvals`, `workItems`, `testCases`, `pendingSuggestions`, `openPoints`, `unapprovedPhases`, `versions_written` |  | A project owner or admin froze a release: how many documents, specs, feature documents, approvals, work items and test cases it holds, what it warned about (pending suggestions, open points, phases without approval), and how many document versions were written for it. |
| `specs.release.exported` | `release` | `projectId`, `releaseId`, `documents`, `files`, `bytes` |  | Somebody downloaded a frozen release as a zip: how many documents and files it holds and its size. |
| `specs.release.controls_exported` | `release` | `projectId`, `releaseId`, `listId`, `format`, `controls` |  | Somebody downloaded a list of controls of a frozen release for an auditor: the format, and how many controls it holds. |
| `specs.release.deleted` | `release` | `projectId`, `releaseId`, `state`, `documents`, `reason_chars` |  | A project owner deleted a release: whether it was frozen, how many documents it held and how long the reason is (the reason itself stays with the release). |
| `specs.release_policy.changed` | `spec_project` | `projectId`, `pendingSuggestions`, `openPoints`, `unapprovedPhases` |  | A project owner or admin changed what stops a freeze of the project and what only warns. |
| `specs.test_run.created` | `test_run` | `projectId`, `runId`, `cases`, `skipped` |  | Someone made a test run of a project: how many cases it runs and how many inactive ones were left out. |
| `specs.test_run.updated` | `test_run` | `projectId`, `runId`, `fields`, `added` |  | A test run's details changed (`fields`), or cases were added to it (`added`). |
| `specs.test_run.started` | `test_run` | `projectId`, `runId`, `by` |  | A test run started: with Start run, or when its first result was recorded. |
| `specs.test_run.completed` | `test_run` | `projectId`, `runId`, `untested`, `pass`, `fail`, `blocked`, `skipped`, `invalid` |  | Its owner or a project admin ended a test run: its results are locked; how many executions had each result. |
| `specs.test_run.exported` | `test_run` | `projectId`, `runId`, `rows` |  | Someone downloaded a test run's executions as CSV (how many rows; never their text). |
| `specs.test_run.deleted` | `test_run` | `projectId`, `runId`, `executions` |  | A project admin deleted a test run (it leaves the lists; its evidence goes with the retention sweep). |
| `specs.test_execution.recorded` | `test_execution` | `projectId`, `runId`, `executionId`, `caseId`, `case`, `resultFrom`, `resultTo`, `source`, `comment_chars`, `evidence_deleted` |  | A result was recorded on a test run's execution (the results before and after, the comment's length; a reset to Untested also counts the evidence it deleted). |
| `specs.test_executions.assigned` | `test_run` | `projectId`, `runId`, `count`, `changed`, `testerId` |  | Someone gave executions of a test run to a tester, or to nobody (how many were named and how many changed). |
| `specs.test_agent_run.started` | `test_run` | `projectId`, `runId`, `agentRunId`, `executions`, `maxCostUsd`, `testAccounts` |  | Someone started Run with agent on a test run (how many executions it takes, its cost cap, whether test accounts were chosen). |
| `specs.test_agent_run.stopped` | `test_run` | `projectId`, `runId`, `agentRunId`, `done`, `executions` |  | Someone pressed Stop on a test run's agent run: the running turn is stopped and the executions it had not reached stay Untested. |
| `specs.test_agent_run.finished` | `test_run` | `projectId`, `runId`, `agentRunId`, `status`, `errorCode`, `done`, `executions`, `costUsd` |  | A test run's agent run ended: every execution had its turn, or it stopped (Stop, the kill switch, the run left In progress, its cost cap) or failed (the runner, the AI connection), with what it cost. |
| `specs.test_accounts.approved` | `spec_project` | `projectId`, `digest`, `previousDigest`, `repository`, `path` |  | A project admin approved the content of the .nexgile/browser.json the project's agent workspace reads (its SHA-256, the one approved before, and where the file is): its test accounts may be typed in Run with agent. |
| `specs.test_accounts.revoked` | `spec_project` | `projectId`, `digest` |  | A project admin took back the approval of the project's .nexgile/browser.json (the SHA-256 it was bound to): only accounts whose values are not secret are typed again. |
| `specs.test_accounts.secret_set` | `spec_project` | `projectId`, `testAccount`, `replaced` |  | A project admin set the value of a test account's secret:<key> for the project's agent workspace (the key as testAccount, since audit details hide any field named key, and whether it replaced a value; never the value). |
| `specs.test_accounts.secret_deleted` | `spec_project` | `projectId`, `testAccount` |  | A project admin deleted the value of a test account's secret:<key> for the project's agent workspace. |
| `specs.standards.settings_changed` | `organization` | `enabled`, `dailyCostUsd`, `kinds` |  | An Owner or Admin changed how the organisation checks its designs against its standards: on or off, what a day's checks may cost, and how many kinds of project it names. |
| `specs.standards.file_added` | `design_standard` | `standardId`, `fileId`, `ownerId` |  | An Owner or Admin made a knowledge file of the organisation one of its standards (its numbered rules are what designs are checked against), and said who owns its rules. |
| `specs.standards.file_removed` | `design_standard` | `standardId`, `fileId` |  | An Owner or Admin took a file off the standards: its rules, their results and their exceptions are gone; the file itself stays. |
| `specs.standards.owner_changed` | `design_standard` | `standardId`, `fileId`, `ownerId` |  | An Owner or Admin gave a standards file's rules another owner, who decides about their exceptions. |
| `specs.standards.rule_changed` | `design_standard` | `standardId`, `ruleId`, `level`, `kinds`, `ownerId` |  | An Owner or Admin changed one rule: must or should, how many kinds of project it is for (0: every project), or its owner (null: the file's). A rule's words change with its file only. |
| `specs.standards.project_kinds_changed` | `spec_project` | `projectId`, `kinds` |  | An Admin or Owner of a project changed which of the organisation's kinds of project it is (how many now), and so which standards its designs are checked against. |
| `specs.standards.exception_requested` | `design_standard_exception` | `projectId`, `exceptionId`, `ruleId`, `documentId`, `until` |  | Someone asked for an exception from a rule of the standards, for one design (documentId) or the whole project, until a day. |
| `specs.standards.exception_decided` | `design_standard_exception` | `projectId`, `exceptionId`, `ruleId`, `decision`, `until` |  | The rule's owner approved or rejected an exception (for a rule without an owner in the organisation, an Owner or Admin of it). |
| `specs.standards.exception_ended` | `design_standard_exception` | `projectId`, `exceptionId`, `ruleId`, `was` |  | Someone took a request for an exception back, or ended an approved one before its last day. (One whose last day passes ends by itself, without a row.) |
| `specs.security_contacts.changed` | `spec_project` | `projectId`, `added`, `removed` |  | A project Owner changed the project's security contacts (who was named and who no longer is; none named: the project's Owners are the contacts). |
| `specs.finding.reported` | `spec_security_finding` | `projectId`, `findingId`, `outcome` |  | The Specs agent reported a security finding for the person it worked for: a new one, one that was there already, or a fixed one that is open again. |
| `specs.findings.listed` | `spec_project` | `projectId`, `findingIds` |  | Someone opened a project's list of security findings and saw the titles of these (only findings they are on the list of). |
| `specs.finding.viewed` | `spec_security_finding` | `projectId`, `findingId` |  | Someone on the list of a security finding opened it. |
| `specs.finding.updated` | `spec_security_finding` | `projectId`, `findingId`, `stateFrom`, `stateTo`, `severityFrom`, `severityTo` |  | Someone changed where a security finding stands, or how bad it is. |
| `specs.finding.person_added` | `spec_security_finding` | `projectId`, `findingId`, `userId` |  | Someone on the list of a security finding let another person of the project see it. |
| `specs.finding.person_removed` | `spec_security_finding` | `projectId`, `findingId`, `userId` |  | Someone took a person off the list of a security finding: they no longer see it. |
| `specs.finding.work_item_made` | `spec_security_finding` | `projectId`, `findingId`, `workItemId` |  | Someone made a work item from a security finding (its title does not say what the finding is). |
| `specs.test_bug.created` | `test_bug` | `projectId`, `bugId`, `bug`, `fields`, `statusFrom`, `statusTo`, `runId`, `executionId`, `caseId`, `workItemId`, `workItemOrigin` |  | Someone filed a bug in a project, on its own or from a run or an execution (which it names); `fields` names those set. |
| `specs.test_bug.updated` | `test_bug` | `projectId`, `bugId`, `bug`, `fields`, `statusFrom`, `statusTo`, `runId`, `executionId`, `caseId`, `workItemId`, `workItemOrigin` |  | A bug's fields changed (`fields`), or a work item was linked to it, made from it or removed from it (`workItemId`); a status change names the status before and after. |
| `specs.test_bug.resolved` | `test_bug` | `projectId`, `bugId`, `bug`, `fields`, `statusFrom`, `statusTo`, `runId`, `executionId`, `caseId`, `workItemId`, `workItemOrigin` |  | A bug became Resolved: set by a person, or by itself (source automation) when every linked work item was done. |
| `specs.test_bug.deleted` | `test_bug` | `projectId`, `bugId`, `bug`, `fields`, `statusFrom`, `statusTo`, `runId`, `executionId`, `caseId`, `workItemId`, `workItemOrigin` |  | A project admin deleted a bug (it leaves the lists; its number is not used again; its history stays). |
| `specs.test_bug.commented` | `test_bug` | `projectId`, `bugId`, `bug`, `commentId`, `source`, `body_chars`, `mentions` |  | Someone wrote in a bug's discussion (the comment's id, source, length and how many people it mentions; never its text). |
| `specs.attachment.added` | `spec_attachment` | `project_id`, `attachment_id`, `target_type`, `target_id`, `content_type`, `size_bytes` |  | An image or a file was attached to a spec document, a comment or a work item, and passed its checks (ids, type and size). |
| `specs.attachment.deleted` | `spec_attachment` | `project_id`, `attachment_id`, `target_type`, `target_id`, `content_type`, `size_bytes` |  | An attachment was deleted; a document image a version still uses stays readable until no version uses it. |
| `specs.work_items.bulk_updated` | `spec_project` | `count`, `changed`, `fields` |  | Someone changed many work items at once from a view (how many were named, how many changed, which fields); each item also has its own `specs.work_item.updated` row. |
| `specs.work_items.exported` | `spec_project` | `rows`, `columns`, `filters` |  | Someone downloaded a view of a project's work items as CSV: how many rows, which columns, and which filters were set (their names, never their values). |
| `specs.view.created` | `saved_view` | `viewId`, `kind`, `shared` |  | Someone saved a view of work items (table, board or roadmap), for themselves or shared with the project. |
| `specs.view.shared` | `saved_view` | `viewId`, `kind`, `shared` |  | A saved view was shared with the project (`shared: true`) or made personal again (`shared: false`). |
| `specs.view.deleted` | `saved_view` | `viewId`, `kind`, `shared` |  | A saved view was deleted (by its owner, or a shared one by an admin). |
| `specs.phase.created` | `phase` | `phaseId`, `fields` |  | Someone added a phase to a project's work items (which fields were set; never its name). |
| `specs.phase.updated` | `phase` | `phaseId`, `fields` |  | A phase was renamed, moved among the others or given other dates (which fields). |
| `specs.phase.deleted` | `phase` | `phaseId`, `items` |  | A phase was deleted; `items` work items moved to "No phase". |
| `specs.work_item_statuses.updated` | `work_item_statuses` | `project_id`, `statuses`, `added`, `renamed`, `reordered`, `removed`, `itemsMoved`, `defaultCategory`, `first` |  | A project's work item statuses were replaced: how many it has now, how many were added, renamed, moved or removed, how many items moved to another status of their category with a removed one, the default's category, and whether the project customised them for the first time. |
| `specs.work_item_statuses.reset` | `work_item_statuses` | `project_id`, `removed`, `items` |  | A project's work item statuses went back to the seven built-in ones: how many of its own were removed, and how many items had one (each keeps its category). |
| `specs.pr_sync.settings_changed` | `spec_project` | `project_id`, `changed`, `moveItems`, `doneOnMerge`, `commentOnPr` |  | A project's pull request settings changed: which switches, and all three as they are now. |
| `specs.pr_sync.rescanned` | `spec_project_repository` | `project_id`, `git_repository_id` |  | Someone asked for a connected repository's open and recently merged pull requests to be read again (Re-scan). |
| `work_item.cloud_run_requested` | `work_item` | `runId`, `item`, `status`, `source`, `workspaceId`, `repositoryId`, `budgetUsd`, `mode`, `forcedWaits`, `items`, `waitsFor`, `errorCode`, `spentUsd`, `durationMs` |  | Someone asked for a cloud run of a work item (Run in cloud, or an automation), or an automation started a cloud task (no item, so no target): its workspace, repository, budget and mode. |
| `work_item.cloud_run_started` | `work_item` | `runId`, `item`, `status`, `source`, `workspaceId`, `repositoryId`, `budgetUsd`, `mode`, `forcedWaits`, `items`, `waitsFor`, `errorCode`, `spentUsd`, `durationMs` |  | A cloud run's thread started on the workspace's runner (durationMs: from the request). |
| `work_item.cloud_run_finished` | `work_item` | `runId`, `item`, `status`, `source`, `workspaceId`, `repositoryId`, `budgetUsd`, `mode`, `forcedWaits`, `items`, `waitsFor`, `errorCode`, `spentUsd`, `durationMs` |  | A cloud run ended: finished, failed, stopped, or refused (by the runner, the kill switch or the plan), with its error code and what it spent. |
| `work_item.cloud_run_stopped` | `work_item` | `runId`, `item`, `status`, `source`, `workspaceId`, `repositoryId`, `budgetUsd`, `mode`, `forcedWaits`, `items`, `waitsFor`, `errorCode`, `spentUsd`, `durationMs` |  | Someone stopped a cloud run (the person who asked, the workspace owner or a project Admin); its thread is told to stop. |
| `work_item.cloud_run_taken_over` | `work_item` | `runId`, `item`, `previousAssigneeId` |  | A cloud run took over a work item assigned to someone else, who was told. |
| `code_index.rebuild_requested` | `workspace` | `workspace_id`, `repository_id` |  | Someone asked a workspace's runner to read every file of a repository's code index again (Rebuild index). |
| `specs.agent_job.requested` | `spec_agent_job` | `project_id`, `spec_id`, `document_id`, `kind`, `target`, `source`, `status`, `error_code`, `has_instruction`, `has_selection`, `source_count`, `guess_count`, `max_cost_usd`, `cost_usd`, `input_units`, `output_units`, `suggestion_count`, `skipped_count`, `duration_ms` |  | Someone asked the project's agent to draft or refine a spec document (its answer becomes suggestions). |
| `specs.agent_job.canceled` | `spec_agent_job` | `project_id`, `spec_id`, `document_id`, `kind`, `target`, `source`, `status`, `error_code`, `has_instruction`, `has_selection`, `source_count`, `guess_count`, `max_cost_usd`, `cost_usd`, `input_units`, `output_units`, `suggestion_count`, `skipped_count`, `duration_ms` |  | Someone cancelled an agent job before it ended; it made no suggestion. |
| `specs.agent_job.finished` | `spec_agent_job` | `project_id`, `spec_id`, `document_id`, `kind`, `target`, `source`, `status`, `error_code`, `has_instruction`, `has_selection`, `source_count`, `guess_count`, `max_cost_usd`, `cost_usd`, `input_units`, `output_units`, `suggestion_count`, `skipped_count`, `duration_ms` |  | An agent job ended: succeeded with its suggestions, failed, cancelled, or refused by the kill switch. |
| `specs.agent_chat.turn_finished` | `spec_agent_chat` | `project_id`, `chat_id`, `message_id`, `status`, `error_code`, `cost_usd`, `tool_calls`, `tools_unreachable`, `citation_count`, `proposal_count`, `question_count`, `duration_ms`, `proposal_id`, `kind`, `document_id`, `target_type`, `target_id`, `count`, `skipped_count`, `message_count`, `share_id`, `work_item_id` |  | An Ask the agent answer ended: done, failed (error_code) or cancelled, with what it cost and how many sources, proposals and questions it carried. |
| `specs.agent_chat.proposal_applied` | `spec_agent_chat` | `project_id`, `chat_id`, `message_id`, `status`, `error_code`, `cost_usd`, `tool_calls`, `tools_unreachable`, `citation_count`, `proposal_count`, `question_count`, `duration_ms`, `proposal_id`, `kind`, `document_id`, `target_type`, `target_id`, `count`, `skipped_count`, `message_count`, `share_id`, `work_item_id` |  | Someone applied a proposal of an Ask the agent answer: suggestions (Suggest this change), work items or a new document (Create; count is how many suggestions or items were made), a rename, move or deletion (target_type and target_id name the item), or Draft test cases (Create drafts, TST-2; count is how many cases were made, target_id their spec), or a change to the project's feedback (Apply, FB-3: kind feedback; the theme, item, quote and link changes have their own feedback.* rows). |
| `specs.agent_chat.deleted` | `spec_agent_chat` | `project_id`, `chat_id`, `message_id`, `status`, `error_code`, `cost_usd`, `tool_calls`, `tools_unreachable`, `citation_count`, `proposal_count`, `question_count`, `duration_ms`, `proposal_id`, `kind`, `document_id`, `target_type`, `target_id`, `count`, `skipped_count`, `message_count`, `share_id`, `work_item_id` |  | Someone deleted one of their Ask the agent chats (its messages are removed within 24 hours). |
| `specs.agent_chat.shared` | `spec_agent_chat` | `project_id`, `chat_id`, `message_id`, `status`, `error_code`, `cost_usd`, `tool_calls`, `tools_unreachable`, `citation_count`, `proposal_count`, `question_count`, `duration_ms`, `proposal_id`, `kind`, `document_id`, `target_type`, `target_id`, `count`, `skipped_count`, `message_count`, `share_id`, `work_item_id` |  | Someone shared one of their Ask the agent chats on a work item of its project (again: a new copy replaced the old one); everyone who may open the item reads the copy. |
| `specs.agent_chat.unshared` | `spec_agent_chat` | `project_id`, `chat_id`, `message_id`, `status`, `error_code`, `cost_usd`, `tool_calls`, `tools_unreachable`, `citation_count`, `proposal_count`, `question_count`, `duration_ms`, `proposal_id`, `kind`, `document_id`, `target_type`, `target_id`, `count`, `skipped_count`, `message_count`, `share_id`, `work_item_id` |  | A chat shared on a work item was removed from it, by the person who shared it or a project Admin or Owner; the copy is deleted. |
| `specs.status_proposal.accepted` | `work_item_status_proposal` | `project_id`, `spec_id`, `job_id`, `proposal_id`, `work_item_id`, `state`, `base_commit` |  | Someone accepted a status proposal of an agent check: its work item moved to Done. |
| `specs.status_proposal.rejected` | `work_item_status_proposal` | `project_id`, `spec_id`, `job_id`, `proposal_id`, `work_item_id`, `state`, `base_commit` |  | Someone rejected a status proposal of an agent check; its work item did not change. |
| `specs.status_proposals.accepted_all` | `spec_agent_job` | `project_id`, `spec_id`, `job_id`, `count`, `base_commit` |  | Someone accepted every open done proposal of an agent check at once (Accept all done); count is how many moved to Done. |
| `specs.difference.found` | `drift_difference` | `project_id`, `difference_id`, `number`, `found_by`, `before_merge` |  | A check of a pull request, an automation or a person found a difference between code and documents (DFT-1); `before_merge`: in a pull request that is not merged yet. Never what the sides say. |
| `specs.difference.merged` | `drift_difference` | `project_id`, `difference_id`, `number`, `found_by` |  | A difference that was found in a pull request before its merge is on the default branch now, so somebody has to answer it (DFT-1). |
| `specs.difference.decided` | `drift_difference` | `project_id`, `difference_id`, `number`, `was`, `answer` |  | A person said which side of a difference is wrong, or that it is none (DFT-1). Never the reason. |
| `specs.difference.asked` | `drift_difference` | `project_id`, `difference_id`, `number`, `asked_user_id` |  | A person asked somebody else which side of a difference is right (DFT-1). Never the words. |
| `specs.difference.handed_over` | `drift_difference` | `project_id`, `difference_id`, `number`, `from`, `to` |  | A difference has another person who looks after it, or none (DFT-1). |
| `specs.difference.gone` | `drift_difference` | `project_id`, `difference_id`, `number`, `was`, `why`, `repository_id`, `commit`, `document_id`, `revision`, `same_as` |  | A difference ended by itself (DFT-1): its sides agree again, with the commit or the change of a document that did it; its pull request was closed without a merge; or it turned out to be another one. |
| `specs.difference.reopened` | `drift_difference` | `project_id`, `difference_id`, `number`, `was`, `by` |  | A difference is open again (DFT-1): a person took an answer back, a check found it again, or a push or a change of a document put its sides out of step again. |
| `specs.drift.settings_changed` | `spec_project` | `project_id`, `changes` |  | A project's drift check settings changed: each changed setting from and to, including the person drift checks are attributed to (who saved them). |
| `specs.drift.retry_requested` | `drift_check` | `project_id`, `drift_check_id`, `repository_id`, `pr_number` |  | Someone asked for a stale drift check's GitHub writes again (Retry). |
| `specs.drift.check_completed` | `drift_check` | `driftCheckId`, `repositoryId`, `prNumber`, `conclusion`, `itemCount` |  | A drift check of a pull request completed on GitHub (actor system): its conclusion and how many work items it read. |
| `specs.feedback.created` | `feedback_item` | `itemId`, `projectId`, `source`, `number` |  | A feedback item arrived in a project's inbox (the activity event SAG-04's `feedback_created` trigger reads): its id, source and number (`FB-<number>`, FB-3: an automation's run names the item by its key). |
| `specs.feedback.verdict_changed` | `feedback_theme` | `projectId`, `themeId`, `number`, `verdict`, `before`, `by` |  | What a feedback theme is was worked out and is another answer than before (FDB-1): known, new, a bug, back again or not clear, by the agent or by the dates and links alone (`rule`). Never the sentence or the question. The same answer found again writes no row. |
| `specs.feedback.theme_answered` | `feedback_theme` | `projectId`, `themeId`, `number`, `answer`, `before`, `itemId`, `specId`, `asked` |  | Somebody decided what should happen with a feedback theme (FDB-2): raise the work item, fix it now, write a requirement or not now, the answer it takes the place of, and the work item or spec it is about. `asked`: the person may not start Cowork, and somebody who may was asked. Never the reason, which stays in the theme's history. |
| `specs.feedback.theme_answer_returned` | `feedback_theme` | `projectId`, `themeId`, `number` |  | The day of a theme's Not now came (FDB-2; actor system): the question what should happen is open again. |
| `feedback.item_created` | `feedback_item` | `project_id`, `number`, `source` |  | A feedback item was stored (`FB-<number>`): actor `anonymous` for the public form and for a customer's own application (BTN-1), `api_token` for a token, `user` for a member or an MCP client acting for one. |
| `feedback.item_updated` | `feedback_item` | `project_id`, `number`, `fields`, `status` |  | A feedback item was triaged: the names of the fields that changed and the item's status after the change. |
| `feedback.theme_created` | `feedback_theme` | `project_id`, `number` |  | A feedback theme was created (`THM-<number>`). |
| `feedback.theme_updated` | `feedback_theme` | `project_id`, `number`, `fields`, `status` |  | A feedback theme changed: the names of the fields that changed (FB-2 adds type, priority, feature, assignee, labels and brief), never their text, and the theme's status after the change. |
| `feedback.case_saved` | `feedback_theme` | `project_id`, `number`, `fields`, `state` |  | A feedback theme's business case was started or changed (SCP-8): the names of the fields that changed and how far the case is, never a text or an amount. |
| `feedback.case_removed` | `feedback_theme` | `project_id`, `number` |  | A feedback theme's business case was removed (SCP-8; only one that nobody decided about). |
| `feedback.case_decided` | `feedback_theme` | `project_id`, `number`, `decision`, `from` |  | A decision about a feedback theme's business case (SCP-8): yes, no, later or reopened, and the state before it. Never the reason, which stays in the case's history. |
| `feedback.case_returned` | `feedback_theme` | `project_id`, `number` |  | The date of a decision Later came, so the feedback theme's business case waits for a decision again (SCP-8; by the system). |
| `feedback.case_result` | `feedback_theme` | `project_id`, `number`, `result` |  | Someone said whether the promised value of a business case came true, after its theme shipped (SCP-8): yes, partly or no, never the note. |
| `feedback.theme_merged` | `feedback_theme` | `project_id`, `number`, `into_id`, `into_number`, `items`, `quotes` |  | A feedback theme was merged into another (FB-3, the project agent's Groom themes, applied or approved by a person): how many of its feedback items and quotes moved to `into`. The theme itself is archived (its own `feedback.theme_updated` row). |
| `feedback.proposals_accepted` | `spec_agent_job` | `project_id`, `jobId`, `count` |  | Someone accepted theme proposals of a Suggest themes agent job (`group_feedback`): once for one Accept and once per Accept all, count is how many items got their theme. The themes it made and the items it triaged have their own rows. |
| `feedback.proposal_rejected` | `feedback_theme_proposal` | `project_id`, `jobId`, `item_id` |  | Someone rejected a theme proposal of a Suggest themes agent job; its item did not change. |
| `feedback.attachment_added` | `feedback_attachment` | `project_id`, `item_id`, `content_type`, `size_bytes` |  | A file attached to a feedback item passed its checks and shows on the item: the item, its type and size (never its name or bytes). Actor `user` for a person, `api_token` for an upload through the API. |
| `feedback.link_added` | `feedback_link` | `project_id`, `from_kind`, `from_id`, `to_kind`, `to_id` |  | A feedback item or theme was linked to a spec, a work item or an external address (also when Create work item or Create spec made the target); an external address is not recorded. |
| `feedback.link_removed` | `feedback_link` | `project_id`, `from_kind`, `from_id`, `to_kind`, `to_id` |  | A link of a feedback item or theme to a spec, a work item or an external address was removed. |
| `feedback.quote_added` | `feedback_quote` | `project_id`, `theme_id`, `item_id`, `start`, `end` |  | Words of a feedback item were quoted in a theme (FB-1): the theme, the item and where the words are in the item's text (never the words). |
| `feedback.quote_removed` | `feedback_quote` | `project_id`, `theme_id`, `item_id`, `start`, `end` |  | A quote of a feedback item was removed from its theme (FB-1). |
| `feedback.form_changed` | `spec_project` | `project_id`, `enabled`, `allowAnonymous`, `introChanged` |  | A project's public feedback form was changed: whether it is on and takes anonymous posts after the change, and whether its intro text changed (never the text). |
| `feedback.form_rotated` | `spec_project` | `project_id` |  | A project's public feedback form got a new link (Rotate link): the old link answers 404 at once. |
| `feedback.sender_added` | `feedback_sender` | `project_id`, `addresses` |  | A sender was added to a project (BTN-1): a place its feedback button stands in, with a public key that can only send, and how many addresses may send with it (never the key or the addresses). |
| `feedback.sender_changed` | `feedback_sender` | `project_id`, `fields`, `enabled` |  | A feedback sender got another name or other allowed addresses, or was switched on or off (BTN-1): which of them, never their values. |
| `feedback.sender_key_changed` | `feedback_sender` | `project_id` |  | A feedback sender got a new public key (BTN-1): the old one ended at once. |
| `feedback.sender_secret_made` | `feedback_sender` | `project_id`, `replaced` |  | A secret key was made for a feedback sender, with which the organisation's own server signs messages (BTN-1); `replaced`: another one ended with it. Never the key. |
| `feedback.sender_secret_removed` | `feedback_sender` | `project_id` |  | The secret key of a feedback sender was removed (BTN-1): signed messages are refused. |
| `feedback.sender_removed` | `feedback_sender` | `project_id` |  | A feedback sender was deleted (BTN-1): its key ended, its messages stay. |
| `feedback.submitter_erased` | varies | `items`, `reason` |  | Support removed an outsider's name and email from the organisation's feedback items for a deletion request (`bun run admin feedback-find --erase`; actor the operator, reason the ticket); never the address. |
| `specs.tracker.added` | `tracker_project` | `project_id`, `connection_id`, `kind`, `again` |  | JSY-1: a project of the tracker was chosen to be copied into a Specs project, through `connection_id`. `again`: its copy was here from before, without a connection. |
| `specs.tracker.updated` | `tracker_project` | `project_id`, `changed`, `fields`, `comments` |  | JSY-1: the reading of a project of the tracker was paused or resumed, other own `fields` are copied, by number, or (JSY-3) other `comments`, or the list of programs whose comments are left out was changed. |
| `specs.tracker.read_asked` | `tracker_project` | `project_id` |  | JSY-1: a person had a project of the tracker read now. |
| `specs.tracker.removed` | `tracker_project` | `project_id`, `copy`, `tickets` |  | JSY-1: a project of the tracker is not read any more. `keep`: its copied `tickets` stay as they are; `delete`: they are deleted. |
| `specs.tracker.mapped` | `tracker_project` | `project_id`, `types`, `statuses`, `changed`, `by_age`, `group_by` |  | JSY-1: a person kept what the tickets of a project of the tracker become: how many `types` and `statuses` it names, how many of them are `changed` from Nexgile's proposal, whether old tickets are left out (`by_age`), and how an import groups them. |
| `specs.tracker.mapping_set_saved` | `tracker_mapping_set` | `again` |  | JSY-1: a mapping was kept as a set that every project of the organisation can start from; `again`: it replaced the one of the same name. |
| `specs.tracker.mapping_set_removed` | `tracker_mapping_set` | (none) |  | JSY-1: such a set was removed. The projects that started from it keep their mapping. |
| `specs.tracker.sync_changed` | `tracker_project` | `project_id`, `on`, `set_by_jira`, `set_here`, `priorities`, `people`, `statuses`, `new_tickets` |  | JSY-2: a person changed how work items and the tickets of a project of the tracker are kept in step: whether they are (`on`), the fields that the tracker sets and those that are set here and sent, how many names of priorities and how many statuses got a meaning, for how many accounts of Jira it was said who they are, and whether new tickets become work items by themselves. |
| `specs.tracker.sending_started` | `tracker_project` | `project_id`, `set_here`, `new_access`, `expires_at` |  | JSY-2: a person started that changes of work items are sent to their tickets: the fields that are set here, and whether they gave a token that may write (never the token itself) with its end. |
| `specs.tracker.sending_refused` | `tracker_project` | `project_id`, `reason` |  | JSY-2: the sending was not started because the tracker refused the sign-in, or it lacks a right. Nothing was stored. |
| `specs.tracker.sending_stopped` | `tracker_project` | `project_id`, `access_deleted`, `other_projects` |  | JSY-2: a person stopped the sending of a project. `access_deleted`: they deleted the token that may write too, which stopped `other_projects` of the same connection. |
| `specs.tracker.sending_retried` | `tracker_project` | `project_id` |  | JSY-2: a person asked that every change is tried again that a ticket did not take. |
| `specs.tracker.ticket_made` | `tracker_project` | `project_id`, `item` |  | JSY-2: a person made a ticket of a work item (`item`: its key). |
| `specs.tracker.spec_tickets_asked` | `tracker_project` | `project_id`, `spec_id`, `levels` |  | A person had the tickets of a whole spec made that are missing: for the spec (`epic`), its requirements (`story`) and its work items (`task`), as `levels` says. |
| `specs.tracker.spec_tickets_made` | `tracker_project` | `project_id`, `spec_id`, `made`, `refused`, `stopped` |  | The making that `specs.tracker.spec_tickets_asked` started is over, for the person who asked: how many tickets were `made` and how many the tracker `refused`. `stopped`: some are missing still, because it could not go on. |
| `specs.tracker.webhook_made` | `tracker_project` | `project_id`, `by`, `again` |  | JSY-2: a webhook was made by which the tracker tells of changed tickets: by a `person` there, with the address and secret of the answer, or by `nexgile` through the connection. `again`: it replaced one. |
| `specs.tracker.webhook_removed` | `tracker_project` | `project_id`, `by` |  | JSY-2: the webhook was taken away; its messages are refused from then on. `by`: who had made it there. |
| `specs.tracker.webhook_refused` | `tracker_project` | `reason` |  | JSY-2: a message of a project's webhook was refused with 401, because its signature or secret is missing or wrong (at most one row per webhook a minute). |
| `specs.figma.file_added` | `spec_project` | `project_id`, `connection_id`, `file_id`, `again` |  | DSI-5: a file in Figma was chosen for a project, through `connection_id`: its frames can become sources of requirements. `again`: it was there before, with frames that sources name. |
| `specs.figma.file_removed` | `spec_project` | `project_id`, `file_id`, `frames` |  | DSI-5: a file in Figma was taken off a project: it is not read any more. The `frames` that sources name stay as they were read last. |
| `specs.figma.settings_changed` | `spec_project` | `project_id`, `ready_only` |  | DSI-5: whether only frames that are marked ready for development in Figma can become sources in a project. |
| `specs.systems.changed` | `spec_project` | `project_id`, `connection_id`, `on` |  | A connected system that has an MCP server was switched on or off for a project: whether the project's agent may look there. What the agent asks is recorded as `mcp.tool_called`. |
| `specs.systems.signed_in` | `knowledge_connection` | `renews` |  | A person signed in at a connected system with their own account, so that the agent sees there what they may see. `renews`: the system lets Nexgile renew the sign-in without them. |
| `specs.systems.signed_out` | `knowledge_connection` | (none) |  | A person ended their own sign-in at a connected system: their tokens are deleted here, and given back there where the system takes that. |
| `specs.publishing.target_added` | `publish_target` | `kind`, `sign_in`, `expires_at` |  | SRC-17: a space of Confluence or a folder of SharePoint was added as a place to publish approved specs to, with a credential that may write there and in no other place that it sees. `sign_in` `relay`: a relay in the customer's network has the credential. `expires_at`: when the credential ends, where that is known. |
| `specs.publishing.target_refused` | `publish_target` | `kind`, `operation`, `reason`, `places` |  | SRC-17: a place to publish to, or a new credential of one, was refused, and nothing of it is stored. `reason`: a word such as `credential_refused`, `place_read_only` or `writes_elsewhere`; `places`: in how many other places the credential could write. |
| `specs.publishing.target_checked` | `publish_target` | `kind`, `result` |  | SRC-17: somebody had a place to publish to checked. `result`: `ok`, or why it does not work. |
| `specs.publishing.target_credential_changed` | `publish_target` | `kind`, `sign_in`, `expires_at` |  | SRC-17: a place to publish to got a new credential, which was checked first. The earlier one is gone. |
| `specs.publishing.target_removed` | `publish_target` | `kind`, `projects` |  | SRC-17: a place to publish to was removed with its credential. The `projects` that published there publish nowhere now; the pages stay there. |
| `specs.publishing.project_changed` | `spec_project` | `target_id`, `specs`, `marked` |  | SRC-17: where a project publishes its approved specs. `target_id`: null when it publishes nowhere any more; `specs`: every one, or those that somebody publishes by hand; `marked`: how many that were approved already are published at once. |
| `specs.publishing.asked` | `spec` | `project_id`, `limited_sources` |  | SRC-17: somebody published a spec by hand, or tried again. `limited_sources`: how many of its sources only some people can read, to which they said yes. |
| `specs.publishing.stopped` | `spec` | `project_id` |  | SRC-17: approvals do not publish a spec any more. Its pages stay there. |
| `specs.publishing.published` | `spec` | `project_id`, `kind`, `documents`, `made`, `changed` |  | SRC-17: the approved versions of a spec were written to the place its project publishes to: `made` new pages or files, `changed` ones that were there. Actor: the system. |
| `specs.publishing.edits_found` | `spec` | `project_id`, `kind`, `suggestions`, `comments` |  | SRC-18: somebody changed the text of a published page, which became `suggestions` and `comments` in the documents of the spec. Nothing of it is published until they are decided, for 14 days at most. Actor: the system. |
| `specs.config_table.imported` | `config_table` | `project_id`, `table_id`, `version`, `rows`, `columns_left_out`, `columns_kept_with_reason`, `sources_changed` |  | DBR-2: an export of a configuration table was imported (`version` counts the imports of the table). `columns_kept_with_reason`: columns that hold personal data and stay, for which the person gave a reason. `sources_changed`: sources of requirements whose cell has another value now, or is gone. |
| `specs.config_table.removed` | `config_table` | `project_id`, `table_id`, `sources` |  | DBR-2: a configuration table was taken off a project, with its rows. The `sources` that name a cell of it keep the value they rest on. |
| `specs.usage_list.imported` | `usage_list` | `project_id`, `list_id`, `kind`, `names`, `called`, `dropped`, `days` |  | DBR-8: a list of what production called was imported: its `names`, how many of them were `called`, and how many `days` it counts. `dropped`: names that were not taken over, since they look like personal data or a secret. |
| `specs.usage_list.removed` | `usage_list` | `project_id`, `list_id` |  | DBR-8: such a list was removed. What only it said of the code is no longer known. |
| `specs.unused_code.marked` | `spec_project` | `project_id`, `connection_id`, `kept` |  | DBR-8: a person put a piece of code that is probably never used back into the runs that write documents from code (`kept`), or took that back. |
| `specs.config_table.map_written` | `config_table` | `project_id`, `table_id`, `document_id`, `created`, `suggestions`, `with_code` |  | DBR-6: the map of a plan of batch jobs was written: a new system design document (`created`), or `suggestions` in the one that was there. `with_code`: it says what the code of a repository says too. |
| `specs.lost_program.created` | `lost_program` | `project_id`, `program_id`, `kind`, `test_system`, `production_addresses` |  | DBR-10: a program whose source is lost was added to a project. `test_system`: the person said that its address is a test system, where values may be tried. `production_addresses`: how many addresses of the real system are marked. |
| `specs.lost_program.updated` | `lost_program` | `project_id`, `program_id`, `test_address_changed`, `test_system`, `production_addresses` |  | DBR-10: the name, the description or the addresses of such a program were changed. |
| `specs.lost_program.deleted` | `lost_program` | `project_id`, `program_id`, `screens` |  | DBR-10: such a program was deleted, with what was recorded of its `screens`. The document made of it stays. |
| `specs.lost_program.screen_changed` | `lost_program` | `project_id`, `program_id`, `screen_id`, `change`, `fields`, `buttons`, `messages` |  | DBR-10: a screen was recorded, changed, accepted by a person or deleted, or a person added or deleted a value that was tried on it. The counts are what it has afterwards (of a deleted one: what it had). |
| `specs.lost_program.note_changed` | `lost_program` | `project_id`, `program_id`, `note_id`, `kind`, `change` |  | DBR-10: a person changed what is still to be looked at (`wish`, `aside`: an entry that is not looked at) or a question about such a program. `settled`: it was looked at, or answered. |
| `specs.lost_program.document_written` | `lost_program` | `project_id`, `program_id`, `document_id`, `created`, `rules` |  | DBR-10: the observed rules of such a program were written into its document: a new one (`created`), or as suggestions in the one that was there. |
| `specs.lost_program.session_started` | `lost_program` | `project_id`, `program_id`, `session_id`, `max_cost_usd` |  | DBR-10: somebody let the test agent go through such a program. |
| `specs.lost_program.session_ended` | `lost_program` | `project_id`, `program_id`, `session_id`, `status`, `error`, `screens`, `tries`, `cost_usd` |  | DBR-10: such a session ended. `error`: why it ended before the agent was done (`production_address`: it came to an address that is marked as the real system). Actor: who stopped it, else the system. |
| `specs.past_version.taken_over` | `spec_document` | `project_id`, `document_id`, `origin`, `entries`, `names_left_out` |  | A person took earlier versions or approvals of a document over from before Nexgile: from a file the agent read (`file`), a connected source, a table, or written by hand (`person`). They are no approval made in Nexgile. |
| `specs.past_version.removed` | `spec_document` | `project_id`, `document_id`, `taken_over`, `proposed` |  | A person removed entries from what was taken over as the history of a document, or discarded proposed ones. |
| `specs.version.named` | `spec_document_version` | `project_id`, `document_id`, `kind`, `revision`, `name_chars` |  | A version of a document was given a name: the document's current state named, or an existing version named. |
| `specs.version.renamed` | `spec_document_version` | `project_id`, `document_id`, `kind`, `revision`, `name_chars` |  | A version's name was changed. |
| `specs.version.unnamed` | `spec_document_version` | `project_id`, `document_id`, `kind`, `revision`, `name_chars` |  | A version's name was removed (an unnamed automatic version may then be pruned). |
| `specs.version.restored` | `spec_document_version` | `project_id`, `document_id`, `revision`, `before_version_id`, `restore_version_id`, `size_bytes`, `spec_restore` |  | A document was restored to this version for everyone: a "Before restore" version of the text before it, then a `restore` version of the result. |
| `specs.version.restore_failed` | `spec_document_version` | `project_id`, `document_id`, `before_version_id`, `expected_sha256`, `actual_sha256` |  | A restore did not give the version's text byte for byte and was undone (the text before it was applied back): a defect of the document codec. |
| `specs.spec.restored_to` | `spec` | `project_id`, `at`, `documents`, `unchanged` |  | Every document of a spec that differed was restored to its version at a point in time (each also has its own `specs.version.restored`); the workflow is unchanged. |
| `specs.versions.pruned` | `organization` | `deleted`, `states_dropped`, `bytes_freed`, `versions`, `version_bytes` |  | The hourly retention job deleted unnamed automatic versions of the organisation's documents and dropped the editing state of old ones; what the versions hold after it. |
| `specs.search.reindexed` | `organization` | `project_id`, `documents`, `threads`, `work_items`, `test_cases`, `open_points`, `chunks`, `chunks_inserted`, `chunks_updated`, `chunks_deleted` |  | The search index of the organisation (or of one project) was rebuilt from its documents, comments, work items, test cases and open points (specs:search:reindex); the chunks it holds after it and what was written. |
| `specs.repo.exported` | `spec_export` | `repository_id`, `status`, `files`, `specs`, `pr_number`, `findings` |  | Specs were exported to a connected repository: a pull request was opened, or the commit was added to the project's open export pull request (`updated`). |
| `specs.repo.export_failed` | `spec_export` | `repository_id`, `step`, `error`, `github_status`, `paths` |  | An export stopped before its pull request: the step it reached, the error code (`repository_changed`, `secret_in_export`, `feature_disabled`, …), GitHub's status, and how many paths the error names. |
| `specs.repo.import_previewed` | `spec_import` | `repository_id`, `files`, `conflicts`, `refused` |  | A branch or commit of a connected repository was read and an import planned: how many files, how many conflict and how many were refused. Nothing changed yet. |
| `specs.repo.imported` | `spec_import` | `repository_id`, `files`, `specs_created`, `approvals` |  | An import was applied: the files applied, the specs it made and the phases approved from the repository's workflow.json (as the importing person, source import). |
| `specs.repo.import_failed` | `spec_import` | `repository_id`, `error`, `applied` |  | Applying an import stopped at a file: the error code (`stale_revision`, `document_locked`, `unresolved_conflicts`, a GitHub refusal, …) and how many files were applied before it (they stay; applying again continues). |
| `specs.repo.downloaded` | varies | `what`, `files`, `bytes` |  | A spec's or a whole project's files were downloaded as a zip in the repository layout (the target is the spec or the project). |
| `specs.repo.combined_downloaded` | `spec_project` | `module`, `documents`, `bytes` |  | A page's documents were downloaded as one Markdown file with a table of contents (requirements, specs, product or design documents, or the complete specification): how many and the file's size, never their text. |
| `specs.knowledge.file_added` | `knowledge_file` | `project_id`, `version`, `kind`, `size_bytes`, `content_type`, `attached_to`, `via` |  | A knowledge file or note was added to a project (or to the organisation when `project_id` is null), or a new version of one: its version, size and type. `attached_to` is the saved email it was attached to. `via: email`: the person sent it to the address of the project (SRC-13). |
| `specs.knowledge.file_changed` | `knowledge_file` | `project_id`, `version`, `kind`, `content_type` |  | The text of a new version of a project's knowledge file was read and takes the place of the one before (TRC-2): once for each version, uploaded, pushed or copied from a source. Automations that wait for a changed file start with it. |
| `specs.knowledge.recording_agreed` | `knowledge_file` | `version`, `content_type`, `size_bytes` |  | A person who uploads a recorded meeting said that everyone in it agreed to be recorded and that it is written down (DRD-14). The upload is refused without it. |
| `specs.knowledge.recording_transcribed` | `knowledge_file` | `version`, `seconds`, `speakers`, `kept` |  | A recorded meeting was written down and its transcript took its place: its length, how many speakers were heard, and whether the recording is kept (`kept`) or was deleted right then. No name and no word is recorded. |
| `specs.knowledge.recording_deleted` | `knowledge_file` | `version`, `waited` |  | A person deleted a recording that was kept beside its transcript, or (`waited`) one that was not written down within 7 days was deleted. A recording that goes with its file, or because values of its text are hidden, has no row of its own. |
| `specs.knowledge.speakers_named` | `knowledge_file` | `version`, `named` |  | A person named speakers of a transcript, which made this version of it: how many. The names are not recorded. |
| `specs.knowledge.file_renamed` | `knowledge_file` | `project_id` |  | A knowledge file was renamed (neither name is recorded). |
| `specs.knowledge.file_described` | `knowledge_file` | `project_id`, `described` |  | An image's description was set (`described`: true) or removed (KB-1); the text is not recorded. The image is converted again with it. |
| `specs.knowledge.picture_described` | `knowledge_file` | `project_id`, `by_agent`, `corrected` |  | A person confirmed what the agent wrote about a picture in a knowledge file (`by_agent`; `corrected`: with other words), or wrote it (DRD-8). The words are not recorded. |
| `specs.knowledge.picture_description_removed` | `knowledge_file` | `project_id`, `by_agent`, `confirmed` |  | A person took away the description of a picture in a knowledge file (`confirmed`), or refused what the agent proposed (DRD-8). |
| `specs.knowledge.page_corrected` | `knowledge_file` | `project_id`, `version`, `page`, `taken_back` |  | A person corrected the text that was read on a scanned page of a knowledge file, or took the correction back (`taken_back`; DRD-5). The text is not recorded. |
| `specs.knowledge.copies_decided` | `knowledge_file` | `project_id`, `decision`, `files` |  | A person decided about near-copies of a knowledge file (REG-2): the file counts and others are replaced by it (`only_this`), that was taken back (`undo`), it counts again although another one replaced it (`counts`), it is no copy of the others (`this_too`) or none of them is one (`all`), or that was taken back (`ask_again`). `files`: how many files it is about. |
| `specs.knowledge.state_set` | `knowledge_file` | `project_id`, `state`, `version` |  | A person said of this version of a knowledge file that it is a draft, valid, replaced or none of them (`unknown`), or took back what was said (null; REG-3). The words of the file that were shown are not recorded. When a person names the file that counts instead, the row is `specs.knowledge.copies_decided`. |
| `specs.knowledge.thread_saved` | `knowledge_source` | `project_id`, `kind`, `again` |  | SRC-13: somebody sent a thread of a chat (`kind`) to a project with **Save to Specs**; `again`: it was there, and is read once more. The sync that reads it writes what came of it. |
| `specs.knowledge.thread_refused` | `knowledge_connection` | `kind`, `reason` |  | SRC-13: a message that named the workspace or tenant of a connection was refused with 401, because it was not signed with the signing secret of the Slack app, or its token was not one of Microsoft (at most one row per connection a minute). |
| `specs.knowledge.mail_address_made` | `spec_project` | `project_id`, `replaced` |  | SRC-13: a project got an address for forwarded emails; `replaced`: it had one before, which takes no emails any more. |
| `specs.knowledge.mail_address_removed` | `spec_project` | `project_id` |  | SRC-13: the address of a project for forwarded emails was taken away. The files that came by it stay. |
| `specs.knowledge.trust_set` | `knowledge_file` | `project_id`, `level`, `before`, `version` |  | SRC-16: a person said how much a knowledge file counts when another one says something else, or took that back (null), so that its source's level counts again. `before` is the level it had. Only an Owner or Admin of the organisation gives `approved`, and it ends when the file's text changes, without a record of its own. |
| `specs.knowledge.label_set` | `knowledge_file` | `project_id`, `label_id`, `before`, `rule` |  | A person gave a knowledge file a confidentiality label, or took the one away that a person had given (null) (SRC-15). `rule` is what holds for files with it. The labels that its source or the file itself names are not in it. |
| `specs.knowledge.label_contents_removed` | `knowledge_file` | `project_id`, `versions`, `quotes_cleared`, `deleted` |  | SRC-15: a label says that nothing of this file is kept here, so its text, its stored versions and the words that others quote from it were removed. `deleted`: a file attached to an email went as a whole; any other stays in the list, without its contents. |
| `specs.knowledge.label_added` | `knowledge_label` | `origin`, `rule`, `connections` |  | SRC-15: an Owner or Admin added a confidentiality label: one of the organisation's own, or a label of Confluence pages that counts from now on. `connections`: how many AI connections may get its files. |
| `specs.knowledge.label_changed` | `knowledge_label` | `origin`, `rule`, `before`, `connections`, `contents_removed` |  | SRC-15: an Owner or Admin changed what may happen to files with this confidentiality label (null: the rule for labels nobody decided on). `contents_removed`: how many files lost their text and stored copies because of it. |
| `specs.knowledge.label_asks_set` | `knowledge_label` | `origin`, `asks` |  | TRC-9: an Owner or Admin chose whether people are asked before text that rests on a file with this confidentiality label is shown to a project, and whether the document says so. |
| `specs.restricted.text_decided` | `spec_project` | `project_id`, `choice`, `origin`, `sources`, `limited`, `labelled`, `text_id`, `tool`, `card`, `document_id`, `chat_id`, `job_id` |  | TRC-9: a person decided on a text that rests on restricted files, before the project saw it: sent anyway, written again without the files, or dropped. Which files, by number only. |
| `specs.restricted.mark_removed` | `spec_document` | `project_id`, `document_id`, `sources`, `label` |  | TRC-9: an Admin took the mark "Rests on restricted sources" off a document. The reason is with the document, not here. |
| `specs.restricted.accepted` | varies | `way`, `documents`, `sources`, `limited`, `labelled` |  | TRC-9: a person was asked before a text that rests on restricted files left its project (or reached people who may not read them), and went on. |
| `specs.knowledge.label_deleted` | `knowledge_label` | `origin`, `rule` |  | SRC-15: an Owner or Admin deleted a confidentiality label that no file had. |
| `specs.knowledge.label_settings_set` | `organization` | `default_rule`, `before`, `every_confluence_label`, `contents_removed` |  | SRC-15: an Owner or Admin changed what holds for confidentiality labels nobody decided on, or whether every label of a Confluence page counts as one. `contents_removed`: how many files lost their text and stored copies because of it. |
| `specs.knowledge.owner_set` | `knowledge_file` | `project_id`, `by_person`, `owner_user_id`, `has_label` |  | A person said who keeps a knowledge file: a member (`owner_user_id`) or a role or team (`has_label`), or took that back, so that its source's owner counts again (`by_person` false) (TRC-5). The words of a role or team are not recorded, nor whom a source names. |
| `specs.knowledge.validity_set` | `knowledge_file` | `project_id`, `by_person`, `valid_from`, `valid_to`, `version` |  | A person said from which and until which day a knowledge file holds, or that it has no such days (`by_person`), or took that back, so that its source's days count again (TRC-4). The file's words are not recorded, nor what a source says. |
| `specs.knowledge.withdrawal_set` | `knowledge_file` | `project_id`, `withdrawn`, `reason`, `version` |  | A person said that a knowledge file without a source does not count any more and why, or that it counts again (TRC-3). What they wrote about it is not recorded. What a source withdraws is in `specs.knowledge.source_synced` and `specs.knowledge.source_checked`, as counts. |
| `specs.knowledge.file_moved` | `knowledge_file` | `from_project_id`, `to_project_id` |  | A knowledge file was moved between a project and the organisation's own files (null: the organisation). |
| `specs.knowledge.file_published` | `knowledge_file` | `project_id`, `as`, `document_id` |  | A person made a file or a page that they had kept for themselves a normal one of the project (`as: knowledge`), or a requirement of it (`as: requirement`: the private page is deleted) (KNW-3). `document_id`: the document that has its words now. Its older versions went with it. Neither its name nor its words are recorded. |
| `specs.knowledge.file_kept_private` | `knowledge_file` | `project_id` |  | A person took a knowledge file that they had just added out of the project (`project_id`), for themselves alone, before anybody else opened it (KNW-3). |
| `specs.knowledge.private_copy_made` | `knowledge_file` | `project_id`, `from_file_id` |  | A person made a copy of a knowledge file (`from_file_id`) that they alone read (KNW-3). The target is the copy. |
| `specs.knowledge.file_deleted` | `knowledge_file` | `project_id`, `versions` |  | A knowledge file left search and its links at once; the `knowledge.purge` job deletes its stored versions within minutes. |
| `specs.knowledge.file_removed` | `knowledge_file` | `project_id`, `reason`, `removal_id`, `versions`, `quotes_cleared`, `never_copied` |  | SRC-19: a knowledge file was removed because its original had to go: by the rule of its source for files that are gone there (`source`, by the system), or by an Owner or Admin for legal reasons (`legal`; `never_copied`: no sync and no script brings its original back). One row for each file, also for the files attached to it and the other copies of its original. `quotes_cleared`: the quotes in links to it that went with it. The report (`removal_id`) says where its words still stand. |
| `specs.knowledge.ingest_retried` | `knowledge_file` | `version` |  | A person asked to convert a knowledge file again that had failed or was refused for a secret. |
| `specs.knowledge.password_entered` | `knowledge_file` | `version` |  | A person entered a password for a locked knowledge file, which is then converted with it. The password is kept nowhere; a wrong one is followed by `specs.knowledge.file_failed` with the reason `wrong_password`. |
| `specs.knowledge.file_downloaded` | `knowledge_file` | `version`, `size_bytes` |  | A download link of one version of a knowledge file was handed out (5 minutes, as an attachment). |
| `specs.knowledge.recording_downloaded` | `knowledge_file` | `version`, `size_bytes` |  | A download link of the recording that is kept beside its transcript was handed out (5 minutes, as an attachment; DRD-14). |
| `specs.knowledge.file_refused` | `knowledge_file` | `version`, `rule`, `line`, `page` |  | The ingest job refused a version because the secret check found a rule at a line (the rule and line only, never the value); it is not searchable. `page` is the scanned page whose recognised text has that line (DRD-5). |
| `specs.knowledge.lines_hidden` | `knowledge_file` | `version`, `hidden` |  | Lines of a version that look like a secret were hidden and the rest of the file was read (DRD-9): what the secret check found in each and where (`line`, up to `to` for a private key, on `page` of a PDF), never the value. |
| `specs.knowledge.personal_data_found` | `knowledge_file` | `version`, `state`, `found` |  | Personal data was found in a version, by kind and count: the file waits for a decision and nobody reads it (`held`), it was stored before and is listed for a decision (`listed`), or the policy refused it and its bytes are deleted (`refused`). |
| `specs.knowledge.personal_data_decided` | `knowledge_file` | `version`, `found`, `decision`, `hidden`, `kept`, `columns_left_out`, `reason` |  | A person decided about the personal data in a version: it is not stored (`discard`), values are hidden or left out (`hide`), or all of it stays (`keep`). `reason` is why the `kept` kinds stay, in the words of the person; one that holds personal data itself is refused. |
| `specs.knowledge.personal_data_expired` | `knowledge_file` | `version`, `days` |  | A version that waited for a decision about its personal data was deleted, because nobody decided in time. |
| `specs.knowledge.file_failed` | `knowledge_file` | `version`, `reason` |  | A version could not be converted: it took too long, its text or memory was over the limit, the converter could not read it, or it is locked (it needs a password, the one entered is wrong, or it is under rights management). The file stays downloadable. A recorded meeting (DRD-14) also has no transcript when nobody speaks in it, when it is too long, or when it was deleted before it was written down. |
| `specs.knowledge.note_document_created` | `knowledge_file` | `project_id`, `document_id`, `migrated`, `size_bytes` |  | KB-3: a note's text became a document of the Specs editor (`document_id`), at New note, or (`migrated`) the first time a note written before KB-3 was opened, its text unchanged. Never its name or text. |
| `specs.knowledge.folder_created` | `knowledge_folder` | `project_id`, `parent_id` |  | KB-2: a knowledge folder was made in a project (or in the organisation's own knowledge when `project_id` is null), under `parent_id` or at the top, by itself or for a page that got its first page below (KNW-2). Its name is not recorded. |
| `specs.knowledge.folder_renamed` | `knowledge_folder` | `project_id` |  | KB-2: a knowledge folder was renamed (neither name is recorded). |
| `specs.knowledge.folder_moved` | `knowledge_folder` | `project_id`, `from_parent_id`, `to_parent_id` |  | KB-2: a knowledge folder, or a page with others below it (KNW-2), was moved under another folder of the same place, or to the top (null), with what it holds. The same folder twice: it was put elsewhere in the order there. |
| `specs.knowledge.folder_deleted` | `knowledge_folder` | `project_id` |  | KB-2: an empty knowledge folder was deleted (a folder that holds files or folders is refused). |
| `specs.knowledge.file_filed` | `knowledge_file` | `project_id`, `from_folder_id`, `to_folder_id` |  | KB-2: a knowledge file or note was moved into a folder of its place, or out of every folder (null). The same folder twice: it was put elsewhere in the order there (KNW-2). |
| `specs.knowledge.source_created` | `knowledge_source` | `project_id`, `kind`, `originals` |  | SRC-1: a source of knowledge files was made in a project (or for the organisation's own files when `project_id` is null). `api`: a script pushes the files; another kind: a connection copies them (SRC-4), or reads them for their text only (`originals`, SRC-11). Its name is not recorded. |
| `specs.knowledge.source_counted` | `knowledge_source` | `project_id`, `kind`, `of` |  | SRC-4: somebody chose what a new source of a connection shall read, and had it counted: a `space`, a `page` with everything below it, a `label`, a `library`, a `folder`, a `list` or the `pages` of a site; or `filters`, other filters of a source that is copied already. Nothing is copied before the source is made (`source_created`) or its filters are changed (`source_filters_changed`). No name, title or key is recorded. |
| `specs.knowledge.source_renamed` | `knowledge_source` | `project_id` |  | SRC-1: a source of knowledge files was renamed (neither name is recorded). |
| `specs.knowledge.source_checked` | `knowledge_source` | `project_id`, `withdrawn`, `returned` |  | SRC-1: a full run of a source did not find `withdrawn` of its files any more (they stay here) and found `returned` again. A run that changes nothing is not recorded. |
| `specs.knowledge.source_deleted` | `knowledge_source` | `project_id`, `kind`, `files` |  | SRC-1: a source of knowledge files was deleted; its `files` stayed, as files without a source. |
| `specs.knowledge.connection_created` | `knowledge_connection` | `kind`, `sign_in`, `expires_at`, `places`, `closed`, `excess_rights`, `writable` |  | SRC-2: a connection to a document system was made, after a first sign-in. `sign_in` is the kind of its credential, `expires_at` the end of it; `places` were chosen, `closed` of them could not be read yet. `excess_rights` (the document system's own names) and `writable` places say what the credential could do besides reading, which the person accepted. |
| `specs.knowledge.connection_updated` | `knowledge_connection` | `kind`, `changed`, `places` |  | SRC-2: the name, the chosen places or, of an MCP server, the tools that are on of a connection were changed (none is recorded); it has `places` now. |
| `specs.knowledge.connection_states_mapped` | `knowledge_connection` | `kind`, `words`, `files` |  | REG-3: what the words of a connection's documents for their state mean here was changed: how many `words` are mapped now, and how many `files` are read differently by it. The words are not recorded. |
| `specs.knowledge.connection_owner_set` | `knowledge_connection` | `kind`, `column` |  | TRC-5: which column of a connection's libraries names who keeps a file was changed: whether there is one now. Its name is not recorded. |
| `specs.knowledge.connection_responsible_set` | `knowledge_connection` | `kind`, `from_user_id` |  | SRC-9: the actor looks after a connection from now on, and is told before its access ends. `from_user_id` did before; null: nobody did. |
| `specs.knowledge.connection_validity_set` | `knowledge_connection` | `kind`, `from`, `to` |  | TRC-4: which columns of a connection's libraries say `from` which and until (`to`) which day a file holds was changed: whether each has one now. The names of the columns are not recorded. |
| `specs.knowledge.connection_checked` | `knowledge_connection` | `kind`, `result`, `places`, `closed`, `excess_rights`, `writable` |  | SRC-2: a person had a connection checked. `result` is `ok` or why it does not work; `closed` of its `places` could not be read. `excess_rights` and `writable` places say what its credential could do besides reading; absent when the check did not get that far. |
| `specs.knowledge.connection_credential_changed` | `knowledge_connection` | `kind`, `sign_in`, `expires_at`, `excess_rights`, `writable` |  | SRC-2: the credential of a connection was replaced with one that was tried first. The old one is gone. `excess_rights` and `writable` as in `connection_created`. |
| `specs.knowledge.connection_paused` | `knowledge_connection` | `kind`, `sources` |  | SRC-2: a connection was paused: its `sources` are not synced and nothing is called. |
| `specs.knowledge.connection_resumed` | `knowledge_connection` | `kind`, `sources` |  | SRC-2: a paused connection was resumed; its `sources` go on. |
| `specs.knowledge.connection_removed` | `knowledge_connection` | `kind`, `copies`, `sources`, `files` |  | SRC-2: a connection was removed with its credential. `keep`: the `files` of its `sources` stay, without a connection; `delete`: they are deleted with their versions and bytes. For a tracker (JSY-1, JSY-4), the projects and their tickets. |
| `specs.knowledge.relay_code_made` | `knowledge_connection` | `again` |  | SRC-10: somebody asked for the one-time code that pairs a relay with the connection. The code is not recorded. `again`: a relay is paired already, and the one that uses the code takes its place. |
| `specs.knowledge.relay_paired` | `knowledge_connection` | `version`, `again` |  | SRC-10: a relay in the customer's network used the code, and reads for this connection from now on. `again`: it took the place of another one, whose requests are refused since. |
| `specs.knowledge.relay_refused` | `knowledge_connection` | `reason`, `order`, `system` |  | SRC-10: a relay did not do what it was asked for, because its own file does not have the source (`source_not_listed`), or does not list the host that the source, or something in it, is on (`host_not_listed`). RPO-9: of a request to a Git server also, because the file does not list the repository (`repository_not_listed`) or lets nobody push to it (`push_not_allowed`), or because a relay passes on no such request (`request_not_allowed`). Of a request to a Jira also, because the file does not list the project (`project_not_listed`) or allows no change in it (`write_not_allowed`), and of one to a Confluence that is published to, because it is about another space than the file names (`space_not_listed`). Neither the source's name, the repository, the project nor the host is recorded. The same within an hour is one row. |
| `specs.knowledge.connection_refused` | `knowledge_connection` | `kind`, `reason`, `operation` |  | SRC-2: a connection, a place or a credential was refused, by the document system or because the address may not be called. Nothing was stored. |
| `specs.knowledge.source_disconnected` | `knowledge_source` | `project_id`, `kind`, `files` |  | SRC-2: the connection of a source was removed and its `files` stayed; the source is not synced any more. |
| `specs.knowledge.source_removed` | `knowledge_source` | `project_id`, `kind`, `files` |  | SRC-2: the connection of a source was removed with the copies: its `files` and then the source are deleted by a job. |
| `specs.knowledge.source_sync_asked` | `knowledge_source` | `project_id` |  | SRC-5: a person started a sync of a connected source (Sync now). |
| `specs.knowledge.source_filters_changed` | `knowledge_source` | `project_id`, `kind`, `files`, `bytes`, `left_out`, `gone`, `filters` |  | SRC-3: an Owner or Admin changed what a source of a connection leaves out, after they saw the numbers: `files` files with `bytes` bytes are copied, `left_out` are not, and `gone` were here and are marked as gone. `filters`: which ones are set, never their values. |
| `specs.knowledge.source_sync_set` | `knowledge_source` | `project_id`, `every_minutes` |  | SRC-5: how often a connected source is synced was changed, to every `every_minutes`. |
| `specs.knowledge.source_deletion_set` | `knowledge_source` | `project_id`, `delete_after_days` |  | SRC-19: an Owner or Admin set after how many days the copy of a file is deleted that is gone at the source, or that the copies stay (null). |
| `specs.knowledge.source_trust_set` | `knowledge_source` | `project_id`, `level`, `before` |  | SRC-16: an Owner or Admin of the organisation changed how much the files of a source count when another file says something else. |
| `specs.knowledge.source_synced` | `knowledge_source` | `project_id`, `kind`, `run`, `added`, `changed`, `updated`, `withdrawn`, `left_out`, `failed` |  | SRC-5: a sync of a connected source ended: files it added, gave a new version (`changed`), renamed, moved or found again (`updated`), found gone (`withdrawn`, the copies stay), did not take (`left_out`) and could not read (`failed`). One row for the run, by the system; its files have none of their own. A run that changes nothing is not recorded. |
| `specs.knowledge.source_withdrawal_asked` | `knowledge_source` | `project_id`, `files`, `of` |  | SRC-5: a sync found so many files of a connected source gone (more than 20 % and at least 50) that it stopped before marking them as withdrawn and asks an Admin: `files` of the source's `of` files wait for the answer. |
| `specs.knowledge.source_withdrawal_answered` | `knowledge_source` | `project_id`, `answer`, `files` |  | SRC-5: an Admin answered a sync that asked before a mass withdrawal: `files` files were marked as withdrawn, or kept as they are. |
| `specs.knowledge.source_readers_set` | `knowledge_source` | `project_id`, `rule`, `from`, `people` |  | SRC-6: an Admin said who may read the files that a connected source copies: `source`, the people who may open the file there; `people`, `people` persons they chose; `everyone`, who may read the project or the organisation's files, which they confirmed. `from` is the rule before. No person is named. |
| `specs.knowledge.source_shared` | `knowledge_source` | `only`, `was`, `added`, `removed`, `projects` |  | SRC-8: an Owner or Admin said for which projects a source of the organisation's own files is: `only` for the ones it is shared with, or (false) for everyone in the organisation; `was` is the same before. `added` and `removed` are the ids of the projects that changed, and `projects` is how many it is shared with now. |
| `specs.knowledge.source_originals_set` | `knowledge_source` | `project_id`, `kind`, `originals`, `files`, `bytes` |  | SRC-11: an Admin changed what is kept of the files of a connected source: `at_source`, only their text and address, so that the stored copies of `files` files with `bytes` bytes are deleted; `copied`, their copies too, so that the next sync reads `files` files with `bytes` bytes again. |
| `specs.knowledge.file_language_set` | `knowledge_file` | `project_id`, `language` |  | LNG-2: a person chose the language the search reads a knowledge file in (its code), or went back to the languages found (null). |
| `specs.knowledge.link_added` | `knowledge_link` | `file_id`, `target_type`, `target_id` |  | A knowledge file was linked to a work item or a spec document: its text comes first in that target's agent snippets. |
| `specs.knowledge.link_removed` | `knowledge_link` | `file_id`, `target_type`, `target_id` |  | A link between a knowledge file and a work item or a spec document was removed. |
| `audit.exported` | `organization` | `format`, `from`, `to`, `filters`, `rows` |  | The audit log was exported (format, range, filters, rows); outcome failure when the download stopped early. |
| `object.uploaded` | `object` | `class`, `size_bytes` |  | An object was stored: an upload passed storage.verify, or the service stored a file it made (class and size). |
| `object.rejected` | `object` | `class`, `reason` |  | An upload was refused and deleted: storage.verify found it missing, larger, of another type or with another hash, a scanner found it infected, or it was not verified within 2 hours. |
| `object.deleted` | `object` | `class` |  | An object was deleted with every stored version. |
| `object.download_url_issued` | `object` | `class` |  | A download link of an export was signed (other classes are not recorded, so ordinary downloads do not flood the log). |
| `notification.preferences_changed` | `user` | `changes` |  | A person turned notifications of some types on or off, in-app or by email, for one organisation (or, on the platform chain, for every organisation). |
| `email.suppressed` | `email_address` | `reason`, `source` |  | An address stopped getting email: a bounce or complaint the provider reported, a send that bounced, an operator (`scripts/emails.ts suppress`) or an unsubscribe from every email. The target id is the SHA-256 of the lower-cased address, never the address. |
| `email.unsubscribed` | `user` | `scope`, `type`, `via` |  | A person turned email off through an unsubscribe link: a mail client's RFC 8058 one-click request or WEB-15's unsubscribe page. One type, the digests' types, or every email (then the address is on the suppression list). The actor is the person the link was made for. |
| `email.unsuppressed` | `email_address` | `reason`, `source` |  | An address gets email again: an operator removed it from the suppression list (`scripts/emails.ts unsuppress`), or the person turned email back on. The target id is the SHA-256 of the address. |
| `quota.exceeded` | `organization` | `limit_name`, `limit`, `used` |  | A request was refused by a limit of the organisation's plan (PLT-11); at most one row per organisation and limit an hour. |
| `plan.assigned` | `organization` | `plan_id`, `previous_plan_id`, `operator`, `overrides` |  | An operator put the organisation on a plan (`scripts/plans.ts assign`), with the keys it overrides; PLT-16 does it from billing events. |
| `plan.overrides_changed` | `organization` | `plan_id`, `operator`, `overrides` |  | An operator changed the organisation's limit overrides on the same plan (`scripts/plans.ts assign`); the keys it overrides now. |
| `billing.subscription_changed` | `organization` | `subscription_id`, `provider`, `from_status`, `to_status`, `from_plan_id`, `to_plan_id` |  | A billing event changed the status of the organisation's subscription or its plan (PLT-16): from and to. |
| `billing.plan_downgraded` | `organization` | `reason`, `from_plan_id`, `subscription_id` |  | The organisation went back to the default plan: its subscription ended, or its payment failed and the grace period passed (PLT-16). Nothing is deleted. |
| `billing.checkout_started` | `organization` | `plan_id` |  | An owner opened the billing provider's checkout for a plan (PLT-16); the plan changes when the provider says the payment succeeded. |
| `billing.portal_opened` | `organization` | (none) |  | An owner opened the billing provider's customer portal (plan changes, cards, invoices; PLT-16). |
| `billing.email_changed` | `organization` | `created_customer` |  | An owner changed the organisation's billing address (sent to the provider; the address itself is not in the log; PLT-16). |
| `billing.webhook_rejected` | varies | `provider`, `reason` |  | A billing webhook was refused for its signature, its timestamp or its body (PLT-16); at most one row a minute per provider, the rest in the log. |
| `usage.exported` | `organization` | `from`, `to` |  | A member downloaded the organisation's usage as CSV (PLT-11). |
| `storage.org_purged` | `organization` | `objects`, `versions`, `replica_versions`, `rows` |  | OPS-07 deleted the organisation's stored objects with every version, here and in the replica (this run's counts). |
| `sso.domain.added` | `org_domain` | `domain` |  | An owner added an email domain to verify for single sign-on (PLT-18); it is pending until its TXT record is found. |
| `sso.domain.verified` | `org_domain` | `domain`, `previous_state` |  | An owner's Verify found the domain's TXT record: the organisation owns the domain (PLT-18). |
| `sso.domain.lapsed` | `org_domain` | `domain`, `missing_days`, `missing_since` |  | The daily re-check missed a verified domain's TXT record 7 days in a row; the domain is no longer verified and its owners were told (PLT-18). |
| `sso.domain.removed` | `org_domain` | `domain`, `state`, `reason` |  | An email domain left single sign-on, in the state it was in: an owner removed it (`removed`) or its organisation was deleted (`org_deleted`, actor `system`) (PLT-18). |
| `sso.provider.created` | `org_identity_provider` | `kind`, `host` |  | An owner added an identity provider for single sign-on, as a draft, with the host of its issuer (OIDC) or SSO URL (SAML) (PLT-18). |
| `sso.provider.updated` | `org_identity_provider` | `fields`, `reset` |  | An owner changed an identity provider: the names of the fields; `reset` when a new issuer, client id or secret, or SAML entity id, SSO URL or certificates, made it a draft again (PLT-18). |
| `sso.provider.tested` | `org_identity_provider` | `reason` |  | An owner's test sign-in through an identity provider; on success a draft becomes tested, otherwise the sign-in error code (PLT-18). |
| `sso.provider.activated` | `org_identity_provider` | (none) |  | An owner activated a tested identity provider; sign-ins of the organisation's verified domains go to it (PLT-18). |
| `sso.provider.disabled` | `org_identity_provider` | `previous_state` |  | An owner disabled an identity provider; the sessions it made are revoked (PLT-18). |
| `sso.provider.removed` | `org_identity_provider` | `kind`, `state`, `reason` |  | An owner removed an identity provider, or its organisation was deleted (`reason`); the sessions it made are revoked (PLT-18). |
| `auth.sso.sign_in.succeeded` | `session` | `provider_id`, `user_id`, `created`, `linked`, `jit`, `jit_skipped` |  | A person signed in through the organisation's identity provider: whether the account was made or linked by its verified email, and what just-in-time membership did (PLT-18). |
| `auth.sso.sign_in.failed` | `user` | `provider_id`, `reason` |  | A sign-in through the organisation's identity provider was refused, with the sign-in error code, or for SAML the check that refused it (signature_invalid, audience_mismatch, expired, replayed, not_in_response_to, attribute_missing); the person is named when known (PLT-18). |
| `sso.member.jit_added` | `user` | `role`, `group`, `provider_id` | `member.joined` (org) | Just-in-time membership added a person who signed in through the organisation's identity provider, with the role of their `group` there, or the default role (PLT-18). |
| `sso.member.role_changed` | `user` | `from`, `to`, `group`, `provider_id` | `member.role_changed` (org) | At a sign-in through the organisation's identity provider a member got the role that their `group` there has here, or, with no group that gives one any more (null), the default role. |
| `directory.member_added` | `user` | `role`, `group` | `member.joined` (org) | The company's directory switched on somebody who has an account here, and they became a member, with the role of their `group`, the one they had before, or the default role. |
| `directory.person_changed` | `directory_person` | `change`, `fields`, `user_id` |  | The company's directory added, changed, switched on or off, or removed a person: the names of the fields, and their account here when it is known. What it did to their membership has a row of its own. |
| `directory.group_changed` | `directory_group` | `change`, `group`, `joined`, `left` |  | The company's directory added, changed or removed a group: its name, and how many people were put into it and taken out. |
| `directory.refused` | `directory_person` | `reason`, `user_id` |  | The company's directory wanted to switch off the only owner of the organisation. Nothing changed: somebody else has to become an owner first. |
| `directory.forgotten` | `organization` | `people`, `groups`, `connections` |  | An owner disconnected the directory: what it had sent was deleted and its tokens (`connections`) were revoked. Memberships stayed as they were. |
| `sso.settings.changed` | `org_identity_provider` | `fields`, `enforced` |  | An owner changed the single sign-on settings of the active identity provider: the names of the fields, and whether enforcement is on afterwards (PLT-18). |
| `sso.break_glass_used` | `org_identity_provider` | `via` |  | An owner reached the organisation without its enforced identity provider (the default sign-in, a personal API token or an OAuth token): recorded once per session, token or grant, and the other owners are told (PLT-18, HND-06). |
| `oauth.client_registered` | `oauth_client` | `client_id`, `client_kind`, `scopes`, `resources`, `reason` |  | An app registered itself as an OAuth client (RFC 7591), anonymously from the address in the row; it may ask for the MCP endpoint only (HND-06). |
| `oauth.grant_created` | `oauth_grant` | `client_id`, `client_kind`, `scopes`, `resources`, `reason` |  | A person allowed an OAuth client to act for them on the consent page: the scopes and resources it got (HND-06). |
| `oauth.grant_extended` | `oauth_grant` | `client_id`, `client_kind`, `scopes`, `resources`, `reason` |  | A person allowed an OAuth client more than its grant had: the grant's scopes and resources after the change (HND-06). |
| `oauth.grant_revoked` | `oauth_grant` | `client_id`, `client_kind`, `scopes`, `resources`, `reason` |  | An OAuth grant and every token of it stopped working: `reason` person (Connected apps), refresh_reuse, grant_limit (the 51st grant of a person ended the one used longest ago), admin (an operator revoked the client) or account_deleted (HND-06). |
| `oauth.refresh_reuse` | `oauth_grant` | `client_id`, `client_kind`, `scopes`, `resources`, `reason` |  | A refresh token that had already been used came back more than 10 seconds later, so it may have been stolen: the grant was revoked (HND-06). |
| `oauth.client_changed` | `oauth_client` | `client_id`, `client_kind`, `disabled`, `grants_revoked`, `reason` |  | An operator revoked every grant of an OAuth client, and may have turned it off or back on (`bun run admin oauth revoke-client` or `enable-client`, docs/runbooks/oauth.md) (HND-06). |
| `mcp.tool_called` | varies | `tool`, `code`, `durationMs`, `clientId`, `clientName`, `clientVersion`, `grantId`, `projectId` |  | An MCP client called a tool of the Specs MCP endpoint for the person (HND-01), through an OAuth grant or a personal API token (HND-04, actor api_token): the tool, its outcome and code, the client and the grant; the target is the item key, document or project named, never the arguments. |
| `oauth.consent_denied` | `oauth_client` | `client_id`, `client_kind`, `scopes`, `resources`, `reason` |  | A person chose Cancel on the consent page of an OAuth client (HND-06). |
| `ai_connection.created` | `org_ai_connection` | `slug`, `preset_id`, `provider_type`, `workspace_scope`, `workspaces`, `models` |  | An admin added a shared AI connection for the organisation's cloud workspaces (its slug, preset and scope; never the API key). |
| `ai_connection.updated` | `org_ai_connection` | `slug`, `changed`, `workspace_scope`, `workspaces` |  | An admin changed a shared AI connection (which fields, and its scope after the change; never the API key). |
| `ai_connection.key_rotated` | `org_ai_connection` | `slug` |  | An admin replaced a shared AI connection's API key (never the key). |
| `ai_connection.deleted` | `org_ai_connection` | `slug` |  | An admin deleted a shared AI connection; runners remove it from their workspaces at their next heartbeat. |
| `ai_connection.delivered` | `workspace` | `runner_instance_id`, `version`, `connection_ids`, `count`, `hosted_model` |  | A workspace's runner received the organisation's AI settings with the keys of these connections (once per runner instance and version); `hosted_model`: also Nexgile's own model with the platform's key (ACC-5), never the key itself. |
| `ai_policy.updated` | `organization` | `changed`, `allowed_models`, `allowed_mcp_servers`, `default_permission_mode`, `allow_bypass_permissions`, `allow_workspace_connections`, `default_connection_slug` |  | An admin changed the organisation's AI policies for cloud workspaces: the keys that changed and their new values. |
| `agent_limits.updated` | `organization` | `changes` |  | An admin changed what the agents of the organisation may spend or do at once: each limit that changed, with the number before and after (US dollars, or a count). |
| `ai_hosted_model.updated` | `organization` | `enabled` |  | An owner turned Nexgile's own model for the Specs agent on or off for the organisation (Settings > AI). |
| `automations.created` | `automation` | `project_id`, `trigger`, `triggers`, `action`, `run_as_user_id`, `enabled`, `recommended_id`, `recommended_version` |  | A person created an automation in a spec project: its trigger and action types and the person it runs as; with several triggers (AUTO-3), the type of each in order (`trigger` is the first); added from the Recommended catalogue (AUTO-2), the entry and its version. |
| `automations.recommended_updated` | `automation` | `project_id`, `entry_id`, `from_version`, `to_version` |  | A person updated an automation added from the Recommended catalogue (AUTO-2) to its entry's newer version: the action's instructions, skill and tools were replaced; the trigger, restrictions and run-as person stayed. |
| `automations.notes_changed` | `automation` | `project_id`, `version`, `added`, `removed`, `no_room`, `keeps`, `run_id`, `restored_version` |  | An automation's notes changed (LRN-3): a run that ended well left some for the next one (actor `system`, `run_id`), or a person changed them, took a version back or turned them on or off (`keeps`). How many notes came and went and how many found no room, never their words. |
| `specs.skill_proposal.made` | `skill_proposal` | `project_id`, `kind`, `places`, `people`, `days`, `automation_id`, `run_id` |  | A nightly run of **Improve our skills** proposed a change for a person to decide (LRN-4; actor `system`): its kind and how many places, people and days speak for it, never its words. No skill changed. |
| `specs.skill_proposal.rejected` | `skill_proposal` | `project_id`, `kind`, `with_reason` |  | A person rejected a proposal of **Improve our skills** (LRN-4), and whether they gave a reason, never its words. |
| `automations.updated` | `automation` | `project_id`, `fields`, `awaiting_take_over` |  | A person changed an automation: the names of the fields that changed, and whether a new run-as person or wider restrictions now wait for Take over (never the prompt, body template, headers or URL). |
| `automations.deleted` | `automation` | `project_id` |  | A person deleted an automation; its run history went with it. |
| `automations.enabled` | `automation` | `project_id`, `was_paused` |  | A person turned an automation on (which also ends an automatic pause, named here). |
| `automations.disabled` | `automation` | `project_id` |  | A person turned an automation off: its triggers start no runs until it is turned on. |
| `automations.run_requested` | `automation_run` | `project_id`, `automation_id`, `status`, `skipped_reason`, `test`, `trigger`, `trigger_index`, `first_run` |  | A person pressed Run now on an automation: the run it made, queued or skipped with its reason. A Test (AUTO-3) adds `test`, and the type and position of the trigger it ran as (the record it ran on is not named). The first run a person started when they added a Recommended automation (SYNC-1.2) adds `first_run`. |
| `automations.run_as_requested` | `automation` | `project_id`, `requested_user_id`, `reason` |  | A person asked a member to run an automation as themselves, or the run-as person to agree to wider restrictions; nothing changes until that member presses Take over. |
| `automations.run_as_accepted` | `automation` | `project_id`, `previous_user_id` |  | A member pressed Take over: the automation now runs as them, with the restrictions they agreed to. |
| `automations.paused` | `organization` | `canceled_runs` |  | An owner or admin pressed Pause all automations: new runs are skipped and the runs still going were canceled. |
| `automations.resumed` | `organization` | (none) |  | An owner or admin pressed Resume: the organisation's automations run again on their next trigger. |
| `automations.run_finished` | `automation_run` | `automationId`, `runId`, `status`, `skippedReason`, `errorCode`, `costUsd` |  | An automation run ended (actor `system`): succeeded, failed with its error code, skipped with its reason, or canceled; and what it cost. |
| `automations.call_approved` | `automation_run` | `automationId`, `callId`, `tool`, `code` |  | AUTO-1.2: a person approved a tool call an automation's agent run kept for approval; it ran as the run-as person and answered `code` (`ok`, or the tool's refusal). Never the call's arguments. |
| `automations.call_rejected` | `automation_run` | `automationId`, `callId`, `tool` |  | AUTO-1.2: a person rejected a tool call an automation's agent run kept for approval; it was not made. Never the call's arguments or the person's note. |
| `skills.version_published` | `library_skill` | `version`, `sha256`, `fileCount`, `sizeBytes`, `review`, `source`, `from`, `workspaceId`, `highFindings`, `target` |  | A new version of a Skills Library skill was published from the desktop or a cloud workspace: pending review, or approved at once when the organisation does not require review. `from: nexgile` is a skill Nexgile ships, published by the system (`skills.seed_builtin`) into a new organisation, approved and For everyone (CAG-2). `from: specs_project` with `target: specs_agent` is a spec project's skill shared for the Specs agent (SSK-4); rows before SSK-4 have no `target` (coding agents). |
| `skills.version_approved` | `library_skill` | `version`, `sha256`, `selfReview`, `reactivated` |  | An Admin approved a pending version, which desktop apps and runners then load; `selfReview` when the only Admin or Owner approved their own version, `reactivated` when it made a deprecated skill active again. |
| `skills.version_rejected` | `library_skill` | `version`, `sha256` |  | An Admin rejected a pending version (the `skills.retention` job deletes it 30 days later). |
| `skills.deprecated` | `library_skill` | `approvedVersion` |  | An Admin deprecated a skill: desktop apps and runners stop loading it at their next sync (running workspaces are told at once); its versions stay. |
| `skills.for_everyone_changed` | `library_skill` | `from`, `to` |  | An Admin turned For everyone on or off for a skill (on: every desktop app and cloud workspace of the organisation loads it). |
| `skills.settings_changed` | `organization` | `from`, `to` |  | The Skills Library settings changed: whether Admins approve new skills and versions, and the scan level (loosening either needs an Owner who signed in within 10 minutes). |
| `skills.installed` | `library_skill` | `scope`, `workspaceId` |  | A skill was installed in a cloud workspace, or for the actor's own desktop apps (`person`). |
| `skills.uninstalled` | `library_skill` | `scope`, `workspaceId` |  | A skill was uninstalled from a cloud workspace, or from the actor's own desktop apps (`person`). |
| `studio.project.created` | `studio_project` | `files`, `sizeBytes`, `copiedFrom`, `access` |  | A person made a project in Studio, empty, with the files of its first version, or as a copy of a version of another project (`copiedFrom`). `access`: only its maker sees it at first. |
| `studio.project.described` | `studio_project` | `changed` |  | A person changed a project's title or its description. |
| `studio.project.deleted` | `studio_project` | `version` |  | A person deleted a project. It can be brought back for 30 days, then `studio.projects.purge` deletes it with all its versions. |
| `studio.project.brought_back` | `studio_project` | `version` |  | A person brought a deleted project back. |
| `studio.version.saved` | `studio_project` | `version`, `basedOn`, `joined`, `madeBy`, `changedFiles`, `writtenBy`, `moreWriters` |  | A new version of a project's package was saved: on which version it was based, whether it was joined with what others had saved since, and who wrote it (a person, the assistant for them, the customer's Git, or nobody: `review` when a person only approved an entry of the map). `writtenBy`: everybody else whose words came in with it, such as whoever wrote an entry of the map before it was approved; `moreWriters`: how many of them the row does not name. |
| `studio.version.restored` | `studio_project` | `version`, `restoredFrom`, `changedFiles` |  | A person took the files of an old version again, as a new version. |
| `studio.versions.put_together` | `studio_project` | `versions`, `left`, `freedBytes` |  | A project was full, so before the next change was saved, versions from the middle of old sittings were put into the next version that stays: how many, how many versions are left, and how many bytes that freed. One row for all of them. |
| `studio.access.set` | `studio_project` | `access`, `was` |  | A person who manages a project said who sees it: everybody in the organisation (`everyone`), or only the people and groups that it names (`people`). |
| `studio.access.given` | `studio_project` | `kind`, `whoId`, `may`, `was` |  | A person, a group of the organisation or a group of the company's directory got a right on a project, or another one than before (`was`). It never gives more than the role in the organisation does. |
| `studio.access.taken_away` | `studio_project` | `kind`, `whoId`, `was` |  | A person took the right on a project away from a person or a group. |
| `studio.access.let_in` | `studio_project` | `may`, `was`, `reason` |  | An owner or admin gave themselves a right on a project that only some people see, and said why. The project shows it, and whoever manages it was told. |
| `studio.access.new_projects` | `organization` | `access`, `was` |  | An owner or admin said whether everybody sees a new project, or its maker alone at first (`people`). The projects that are there stay as they are. |
| `studio.group.created` | `org_group` | (none) |  | An owner or admin made a group of people in the organisation. |
| `studio.group.changed` | `org_group` | `changed` |  | An owner or admin changed the name or the description of a group. |
| `studio.group.deleted` | `org_group` | `people`, `projects` |  | An owner or admin deleted a group. Its people lost the right that they had through it on `projects` projects. |
| `studio.group.person_added` | `org_group` | `userId` |  | An owner or admin put a person into a group. |
| `studio.group.person_removed` | `org_group` | `userId` |  | An owner or admin took a person out of a group. |
| `studio.git.connected` | `studio_project` | `repositoryId`, `mode`, `history`, `again` |  | A person connected a project with a folder of the organisation's repository, or changed the place or the way (`again`): from then on each version is a commit there, at once (`branch`) or with a pull request, and a push that changes the folder is a new version. |
| `studio.git.disconnected` | `studio_project` | `repositoryId` |  | A person disconnected a project from its repository. The files stay in both. |
| `studio.git.decided` | `studio_project` | `problem`, `take`, `version`, `files` |  | A person decided whose files a project and its folder have from now on, where the two did not go together (`problem`): Studio's or Git's; `files` counts those for which it is the other way round. |
| `studio.entry.approved` | `studio_project` | `entry`, `digest`, `version`, `people`, `needed`, `together` |  | A person approved an entry of the business map, exactly in the words that they saw. `people` of `needed` have approved it now; `version` is the version of the project that holds the approval, or null while somebody else still has to approve it. `together`: how many entries this person approved with the same click. |
| `studio.entry.rejected` | `studio_project` | `entry`, `digest`, `version`, `back` |  | A person rejected an entry of the business map: it is out, or (`back`) it says again what was approved before. |
| `studio.entry.changed` | `studio_project` | `entry`, `digest`, `digestAfter`, `version` |  | A person changed an entry of the business map during its review, or took what a machine had found for it. |
| `studio.entry.given` | `studio_project` | `entry`, `digest`, `digestAfter`, `version` |  | A person gave an entry of the business map to another owner, who has to approve it again. |
| `studio.entry.proposal_turned_down` | `studio_project` | `entry`, `digest`, `digestAfter`, `version` |  | A person turned down what a machine had found for an entry that a person changed or approved. |
| `studio.entry.brought_back` | `studio_project` | `entry`, `digest`, `digestAfter`, `version` |  | A person brought an entry back that was out. It is a draft again. |
| `studio.entry.stopped` | `studio_project` | `entry`, `digest`, `digestAfter`, `version` |  | A person took an approval back because the entry is not right any more. |
| `studio.map.approved_fast` | `studio_project` | `count`, `seconds` |  | A person approved very many entries of the business map in a very short time. The map shows it to whoever may approve. |
| `studio.map.drafts_put` | `studio_project` | `from`, `added`, `updated`, `proposed`, `unchanged`, `stayRemoved` |  | A person put drafts of a program into the business map: how many are new, changed, waiting beside what a person wrote, as before, or still out because somebody took them out. |
| `studio.map.service_file_read` | `studio_project` | `host`, `bytes` |  | A person had the file of a service read at an address of the internet, to choose operations for the business map. The row names the host and never the address. |
| `studio.map.checks_put` | `studio_project` | `from`, `passed`, `failed`, `notKnown`, `leftOut` |  | A person put the results of automatic checks beside the entries of the business map: how many entries passed, failed or could not be checked, and for how many the result was not taken. |
| `studio.map.settings_changed` | `studio_project` | `peopleForFinal` |  | A person changed how many people have to approve an action that cannot be taken back. |
| `studio.tests.set_created` | `studio_project` | `setId`, `tests`, `ownerId` |  | A person made a set of settled cases for a rule, an agent or a workflow of the project. |
| `studio.tests.set_changed` | `studio_project` | `setId`, `changed`, `ownerId` |  | A person gave a set of settled cases another title or another owner. `ownerId`: who owns it now. |
| `studio.tests.set_deleted` | `studio_project` | `setId`, `cases` |  | A person deleted a set of settled cases with all its cases. |
| `studio.tests.cases_kept` | `studio_project` | `setId`, `added`, `known`, `open`, `unusable`, `leftOut` |  | A person put settled cases from a file into a set, after they saw a sample without personal data. `open`: somebody has to say who was right. `unusable`: rows of the file that give no case. `leftOut`: cases that the person did not want. |
| `studio.tests.case_decided` | `studio_project` | `setId`, `caseId`, `who`, `because`, `locked` |  | A person said who was right in a settled case: a person of then, the rule, nobody of the two (`other`), or that the case is left out (`nobody`). `because`: why it was a question, or null when the person changed an answer. |
| `studio.tests.locked` | `studio_project` | `setId`, `cases`, `locked`, `all` |  | A person locked settled cases, so that whoever improves the agent sees only how many pass, or opened locked ones. `all`: how many of the set are locked now. |
| `studio.tests.locked_read` | `studio_project` | `cases` |  | A person took all locked cases of a project as tests. |
| `studio.release.asked` | `studio_project` | `releaseId`, `version`, `projectVersion`, `digest`, `forTests` |  | A person asked for a release of the newest version of a project. `digest`: the digest of its files. `forTests`: without a second person and without a test report, for areas that a Runtime marks as test. |
| `studio.release.approved` | `studio_project` | `releaseId`, `version`, `digest`, `reportId`, `unknownWriters` |  | A second person, who changed nothing since the last release, approved a release. `reportId`: the test report that they saw. `unknownWriters`: versions whose author nobody knows, and of which the person said that they wrote none. |
| `studio.release.refused` | `studio_project` | `releaseId`, `version`, `digest`, `wasApproved` |  | A person with the right to release refused one. `wasApproved`: somebody had approved it, and it was not signed yet. |
| `studio.release.withdrawn` | `studio_project` | `releaseId`, `version`, `because` |  | A request for a release ended: a person withdrew it, or somebody asked for a newer version. |
| `studio.release.published` | `studio_project` | `releaseId`, `version`, `digest`, `fileDigest`, `fingerprint`, `forTests` |  | A person signed a release and published it: the connected Runtimes hear of it, and its file can be taken. `fingerprint`: the SHA-256 of the public key, which stands beside the signature. |
| `studio.release.taken_back` | `studio_project` | `releaseId`, `version`, `digest` |  | A person took back a published release: connected Runtimes start nothing new with it. |
| `studio.test_report.added` | `studio_project` | `reportId`, `projectVersion`, `digest`, `source`, `result` |  | A test report about the newest version of a project was added: a file by a person (`file`), or the answer of a connected Runtime that ran the tests (`runtime`). |
| `studio.test_report.exception_given` | `studio_project` | `reportId`, `insteadOf`, `rule`, `until` |  | A person with the right to release allowed that the tests broke a rule, until a day. `insteadOf`: the report without the exception. The reason stands in the report. |
| `studio.signing.key_set` | `organization` | `fingerprint`, `heldBy`, `instead` |  | A person gave the organisation a key that signs its releases: one that Studio made and keeps (`studio`), or the public part of one that stays with the customer (`customer`). `instead`: the key that it replaced. Both are the SHA-256 of the public key. |
| `studio.signing.changed` | `organization` | `reportDays` |  | A person changed for how many days a test report counts for a release in this organisation. Null: what the report itself says decides. |
| `studio.runtime.created` | `studio_runtime` | (none) |  | A person made a place for a Runtime in Studio, and got the one-time code that pairs the program in their network with it. |
| `studio.runtime.renamed` | `studio_runtime` | (none) |  | A person gave a connected Runtime another name. |
| `studio.runtime.code_made` | `studio_runtime` | `again` |  | A person made another one-time code for a Runtime (`again`: one is connected already, and the program that uses the code takes its place). |
| `studio.runtime.paired` | `studio_runtime` | `version`, `again` |  | The Runtime in the customer's network used the code and gave its public key. From then on its signed requests are heard (`again`: it took the place of another one). |
| `studio.runtime.key_taken_back` | `studio_runtime` | `paired` |  | A person took the key of a Runtime back: nothing that it signs is heard any more. It goes on working in its network (`paired`: a Runtime was connected; otherwise only its unused code went). |
| `studio.runtime.deleted` | `studio_runtime` | `paired` |  | A person removed a Runtime from Studio, with the numbers that it had told and its orders. |
| `studio.runtime.ordered` | `studio_runtime` | `kind`, `orderId`, `projectId`, `version` |  | A person let a Runtime run a version of a project in a test area: one try of it, or its tests. |
| `studio.runtime.order_stopped` | `studio_runtime` | `kind`, `orderId` |  | A person stopped a try or a test run that a Runtime had not ended. |
| `studio.store.put_in` | `studio_store_entry` | `number`, `projectId`, `version`, `files`, `sizeBytes` |  | A person put a version of a project in the app store of the organisation, where it waits for its approval. |
| `studio.store.decided` | `studio_store_entry` | `number`, `decision` |  | An owner or admin approved a version in the app store, so that everybody in the organisation sees it, or refused it. |
| `studio.store.taken_back` | `studio_store_entry` | `number` |  | A person took a version that was not approved out of the app store again. |
| `studio.store.withdrawn` | `studio_store_entry` | (none) |  | An owner or admin took a project out of the app store. The projects that were made from it stay. |
| `studio.store.brought_back` | `studio_store_entry` | (none) |  | An owner or admin brought a project back into the app store. |
| `studio.store.deleted` | `studio_store_entry` | `uses` |  | An owner or admin deleted a withdrawn project of the app store for good. `uses`: projects that were made from it, which stay. |
| `studio.store.used` | `studio_store_entry` | `number`, `projectId` |  | A person made a project (`projectId`) from a version of a project in the app store of the organisation. |
| `studio.store.newer_taken` | `studio_store_entry` | `projectId`, `from`, `number`, `version` |  | A person took the changes of a newer version from the app store into a project that was made from an older one (`from`). `version`: that of the project. |
| `studio.text.written` | `studio_text` | `version`, `characters` |  | A person wrote a shared text of the organisation, or a new version of it. No project has it before somebody takes it there. |
| `studio.text.deleted` | `studio_text` | `projects` |  | A person deleted a shared text for good. `projects`: those that have it, which keep it as a skill of their own. |
| `studio.text.taken` | `studio_text` | `projectId`, `from`, `number`, `version`, `agents` |  | A person took a shared text into a project, or its newer version (`number`) in place of an older one (`from`). `version`: that of the project. `agents`: how many of its agents read the text from now on and did not before. |
| `studio.registry.noted` | `studio_registry` | `agents`, `projects`, `what`, `owner`, `ownerId` |  | A person put agents into a folder, changed their tags, or said who answers for them. `agents`: how many are different now. `projects`: those that they belong to, at most 20. `ownerId`: the member who answers for them now. |
| `studio.registry.folder_changed` | `studio_registry` | `folderId`, `change`, `agents` |  | A person made a folder for agents, gave it another name, or deleted it. `agents`: how many lay in a deleted one, and are in no folder now. |
| `studio.registry.outside_changed` | `studio_registry` | `outsideId`, `change`, `hasCard` |  | A person added an agent of another platform to the list of agents, changed what is written about it, or took it out. `hasCard`: Studio asks for its card each hour. |
| `studio.registry.owner_left` | `studio_registry` | `userId`, `agents` |  | A person who answered for agents is no member any more, so nobody answers for these agents now. |
| `studio.registry.settings_changed` | `studio_registry` | `ownersNeeded` |  | An Owner or Admin decided whether a release for the real work needs somebody who answers for each of its agents. |
| `studio.registry.exported` | `studio_registry` | `agents` |  | A person saved the list of agents as a file. `agents`: how many are in it. |
| `studio.assistant.answered` | `studio_project` | `chatId`, `messageId`, `status`, `errorCode`, `costUsd`, `rounds`, `questions`, `durationMs` |  | An answer of Studio's assistant ended: done, failed or stopped, with what it cost, how often it proposed files and how many questions it asked. Nothing of the project changes by it: what the person accepts is a version of its own (`studio.version.saved`). |
| `studio.assistant.chat_deleted` | `studio_project` | `chatId`, `messages` |  | A person deleted a chat of theirs with Studio's assistant, together with the draft in it. It is gone for good a day later. |
<!-- catalogue:end -->
