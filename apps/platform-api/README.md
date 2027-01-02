# @nexgile/platform-api

**Product:** Cloud (product 2) and Specs (product 3)

Control plane, specs service, runner gateway and MCP endpoint.

- identity, organisations, members and roles;
- GitHub App installation and short-lived repository tokens;
- workspace and runner lifecycle, and a WebSocket gateway that forwards the RPC channels to a workspace runner;
- the specs module: documents, live co-editing, comments, suggestions, versions, approvals, work items and audit;
- an HTTP MCP endpoint so coding agents (desktop, cloud and others) can read specs and pick up work items.

Its schema and migrations live in `packages/db`.

## Status

The service skeleton (PLT-01) is in place: configuration, the two listeners, the route binder with its startup
refusals, the middleware chain (request id, client IP, security headers, body limit, Origin check, content type, CSRF
token, authentication, rate limits, timeout), the error model, health and readiness, JSON logs, Prometheus
metrics, optional OTLP traces, WebSocket route registration, graceful shutdown, and the image
(`infra/Dockerfile.api`). Sign-in and sessions (PLT-03, `src/modules/identity`) are in place: the OIDC client of the
Nexgile account server, the session cookie, CSRF tokens, the session list and `requireRecentAuth`
([docs/cloud/sign-in.md](../../docs/cloud/sign-in.md)). The other modules (organisations, GitHub, workspaces,
runners, specs, MCP) are added by the issues that own them.

Read [docs/cloud/platform-api.md](../../docs/cloud/platform-api.md) for configuration, route conventions, error
codes and the middleware order.

```bash
bun run --cwd apps/platform-api dev     # public 127.0.0.1:8080, internal 127.0.0.1:8081
bun run --cwd apps/platform-api test
bun run typecheck:platform
```

Start it from this folder (the scripts above do): started from the repository root, the root `bunfig.toml` would
preload the desktop app's AI fetch interceptor, and the service refuses to run with it.

## Layout

- `src/index.ts`: entry; refuses to run with the fetch interceptor, then `main()`.
- `src/main.ts`: roles, listeners, signals and the shutdown sequence.
- `src/config.ts`: every environment variable, checked at startup.
- `src/server.ts`: the two `Bun.serve` listeners and `registerWebSocketRoute`.
- `src/http/`: the apps, `bindRoutes`, the error model, the request context and `middleware/`.
- `src/observability/`: logger, metrics, tracing.
- `src/modules/<area>/`: handlers by area (`health`, `identity`); `src/handlers.ts` joins them.
- `src/specs/`: the specs module (below).
- `scripts/dev-oidc.ts`: the development identity (a local OIDC provider with the seeded people, no password).
- `scripts/seed-specs-load.ts`: the specs list routes under load (below).
- `src/lifecycle.ts` (`onShutdown`), `src/audit.ts`, `src/jobs/worker.ts`.
- `test/`: listener and process tests, `test/helpers/test-app.ts` for building the apps with fake dependencies, and
  `test/helpers/sign-in.ts` (`signIn(baseUrl, email)`) for tests that need signed-in people.

## Specs module

`src/specs/` is the shared spec store of the Specs product (SPC-01): spec projects, their members and connected
repositories, specs, their documents and the project activity. Later SPC issues build on it (co-editing, comments,
suggestions, versions, approvals, work items, export and import).

**Tables** (migration `packages/db/migrations/0012_specs_core.sql`, each with `org_id` and forced row-level security):

| Table | Holds |
|---|---|
| `spec_projects` | a project: key (`NEX`, 2 to 6 capital letters and digits), name, description, visibility (`private` or `organisation`), the next work item number, `archived_at` |
| `spec_project_members` | a person's project role; at least one owner per project (a deferred trigger) |
| `spec_project_repositories` | a repository of the organisation (PLT-05) connected to the project, with its specs and steering folders |
| `specs` | a spec: slug, title, type (`feature` or `bugfix`), the workflow `createSpec` stores, `deleted_at` (restorable for 30 days) |
| `spec_documents` | a document of a spec (requirements or bugfix, design, tasks): its Markdown, hash, size, revision and lock |
| `spec_document_versions` | versions of a document (one `auto` version per new document here; SPC-06 adds the rest) |
| `spec_activity` | one row per change, append-only for the request role; the project feed and SPC-02's event stream |

**Roles.** Owner, Admin, Editor, Commenter and Viewer, combined with the organisation role as
[docs/specs/roles.md](../../docs/specs/roles.md) says (the matrix is `SPECS_MATRIX` in `src/specs/authz.ts`). Every
route declares a `specs.*` action on a project, spec or document resource, and PLT-04's `authorize()` decides through
the resolvers registered in `authz.ts`; no other file reads the matrix (`src/specs/__tests__/sources.test.ts`).
Archiving and restoring a project (`specs.project.delete`) is a project owner's right, and also every organisation
owner's and admin's (SPJ-2); the restore route names its project through the `spec_project_any` resolver, which finds
archived projects too.

**Copy project (SPJ-1, `src/specs/project-copy.ts`).** `POST …/spec-projects/:projectId/copy` makes a new project
from one the person can view (`specs.project.view`), when their organisation role may create projects
(`specs.project.create`, checked in the handler through `mayCreateProjects`: 403 `forbidden` for an organisation
Viewer). The body is New project's (`name`, `key`, `description`, `visibility`) and `parts`, one to ten of
`PROJECT_COPY_PARTS`: `product`, `steering`, `design`, `features` (DOC-1's feature documents, without the specs that
change them), `skills`, `templates`, `labels`, `phases`, `settings`, `automations`. The new project is made as `specs.projects.create` makes one (its creator is its only member and
owner; 409 `key_taken`, 422 `invalid_key`, 422 `limit_reached` at the project limit), with its row in
`spec_project_copies`, in one transaction; then each part runs in a transaction of its own, in that order, and the
row's `done` and `counts` grow with it. A part that fails stops the copy (`status: failed`, `failed_part`, the error
code), and the answer is still 201 with the new project and the record. Automations are created turned off, run as
the person copying, each in its own transaction through `createAutomation`; one that names something of the old
project, or that the person may not set, is skipped and counted. Specs, work items, feedback, members, repository
connections, comments, versions and knowledge files are never copied. One `specs.project.copied` event and audit
entry (ids, part names and the status only). `GET …/:projectId/copy` reads the record of a project made as a copy
(404 for any other). 10 copies an hour per person; `Idempotency-Key` supported.

**A copy that stopped (#2408, `src/specs/project-copy-record.ts`).** A copy writes its record part by part, so the server
that makes it can go away in the middle. Whoever reads the record takes a copy that said nothing for three minutes
(`COPY_SILENT_MS`; a copy that stores many files says every 45 seconds that it goes on) for one that stopped: `failed`
at the first part that is not there, `error: interrupted`. Nothing is written by reading, and no job is needed. The
detail of the project (`unfinishedCopy`) tells whoever may archive it which parts are there and which are not, and:

- `POST …/copy/rest` copies the parts that are not there, from the old project as it is now. It needs what the first
  copy needed: the organisation's `specs.project.create`, and that the person can open all of the old project (404 when
  it is deleted or they cannot). Each part was one transaction, so nothing is there in half and nothing comes twice. What
  people made in the new project meanwhile under the same name stays as it is and is counted as skipped. `attempt` in
  the row tells an older copy that is still alive that somebody else goes on: it then stops without a word.
- `DELETE …/copy/rest` keeps the project as it is: the record is `done` with the parts that are there, and a project
  whose skills were not copied gets the built-in ones.

Of two people who press at the same moment, or while it is still copied, the second gets 409 `conflict` with `reason: copy_running`.

**Endpoints** (schemas and route ids in `packages/platform-client/src/schemas/specs.ts`, all under
`/api/v1/orgs/:orgId`):

| Method and path | Route id | Action |
|---|---|---|
| `GET /spec-projects`, `POST /spec-projects` | `specs.projects.list`, `specs.projects.create` | `org.read` (lists the projects the person can view), `specs.project.create` |
| `GET /spec-projects/by-key/:key` | `specs.projects.getByKey` | `specs.project.view` |
| `GET`, `PATCH`, `DELETE /spec-projects/:projectId` | `specs.projects.get`, `.update`, `.delete` (archive, 202) | `specs.project.view`, `specs.project.manage`, `specs.project.delete` |
| `POST /spec-projects/:projectId/restore` | `specs.projects.restore` (SPJ-2: an archived project, until its `purgeAfter`; 404 after it, 409 `conflict` `not_archived` for a live one, 422 `limit_reached` at the project limit) | `specs.project.delete` |
| `POST /spec-projects/:projectId/copy`, `GET …/copy` | `specs.projects.copy` (SPJ-1: 201 `{ project, copy }`; 10 an hour per person), `specs.projects.copyRecord` (the new project's record; 404 for a project that is not a copy) | `specs.project.view` on the source and the organisation's `specs.project.create`; `specs.project.view` |
| `POST …/:projectId/copy/rest`, `DELETE …/copy/rest` | `specs.projects.copyRest`, `specs.projects.keepCopy` (#2408: a copy that stopped in the middle: the rest of it, or the project as it is; both answer the record; 409 `conflict` `copy_running`) | `specs.project.delete`; the rest also needs the organisation's `specs.project.create` and the old project |
| `GET /archived-spec-projects` | `specs.projects.listArchived` (SPJ-2: the archived projects the person may restore, newest archived first, with `archivedAt`, `purgeAfter` and `specsCount`) | `org.read` (lists only what the person may restore) |
| `GET …/:projectId/members`, `PUT` and `DELETE …/members/:userId` | `specs.members.list`, `.put`, `.remove` | `specs.project.view`, `specs.members.manage` |
| `GET` and `POST …/:projectId/repositories`, `DELETE …/repositories/:repositoryId` | `specs.repositories.list`, `.connect`, `.disconnect` | `specs.project.view`, `specs.repositories.manage` |
| `GET` and `POST …/:projectId/specs`, `GET …/specs/by-slug/:slug` | `specs.specs.list`, `.create`, `.getBySlug` | `specs.document.read`, `specs.spec.create` |
| `GET /spec-projects/:projectId/deleted-specs` | `specs.specs.listDeleted` (the deleted specs that can still be restored, latest deletion first, with `deletedAt` and `purgeAfter`) | `specs.spec.delete` |
| `GET`, `PATCH`, `DELETE /specs/:specId`, `POST /specs/:specId/restore` | `specs.specs.get`, `.update`, `.delete`, `.restore` | `specs.document.read`, `specs.document.edit`, `specs.spec.delete` (delete and restore) |
| `GET /documents/:documentId`, `GET /documents/:documentId/markdown` | `specs.document.get`, `specs.document.markdown` | `specs.document.read` |
| `GET …/:projectId/activity` | `specs.activity.list` | `specs.project.view` |
| `GET …/:projectId/home` | `specs.projects.home` (ACC-3: the project home, session only. `needsAttention`: review requests asking the person that they may still approve, documents with pending suggestions of others (people who may decide them), documents with comment threads of the person's that others wrote in since they opened them, open status proposals (people who may change work items) and the person's blocked work items, each its count and first 10; `prompts`: the prompt chips that apply and the person may act on; `checklist` (ACC-4, people with `spec.create`, empty for others): the five getting-started steps (knowledge, repository, first feature, work items, coding agent), each done or not from the project's state, the coding agent from `audit_events` through 0127's partial index; `areas` (RPL-4, people who may suggest, null without any): the next step of each area Get started saved, until done or dismissed, and the areas not decided (`src/specs/area-steps.ts`). `packages/platform-client/src/schemas/specs-home.ts`) | `specs.project.view` |
| `PUT …/:projectId/area-steps` `{ area, answer, dismissed }` | `specs.projects.areaStep` (RPL-4: dismisses the next step of an area for the project, or takes that back; answers the areas as the home has them. 404 when the area is gone or has another answer now, or while `specs.agent_workflows` is off. Recorded as `specs.area_step.dismissed` and `specs.area_step.restored`, with the answer and never the area's name; the same press twice records once. Migration `0177_area_steps.sql`) | `specs.document.edit` |
| `GET …/:projectId/workflows/:workflow` | `specs.workflows.get` (GRN-1.3: the step of the project's run of a guided workflow, `get_started` or `reverse_engineering`, from `spec_workflow_runs`, with when it was last saved, null before it started, for the agent drawer's progress strip (the step only: the run's names stay with the chat's tools); and `offer`: whether the **Get started** button shows for the person: `get_started` only, the project has no live spec, no product or steering document holds text of its own, the person has `document.suggest`, `specs.agent_chat`, `specs.agent_chat_skills` and `specs.agent_writes` are on, and the run is not `done`. 404 while `specs.agent_workflows` is off; session only, `READS` rate. `packages/platform-client/src/schemas/specs-workflows.ts`) | `specs.project.view` |

Lists are cursor-paginated (`?cursor=&limit=`, 1 to 100, default 25). Limits are `SPECS_MAX_*`
([docs/cloud/platform-api.md](../../docs/cloud/platform-api.md#configuration); 422 `limit_reached`), and rate limits
per person are 600 reads and 120 writes a minute, and 30 new specs an hour (429 `rate_limited`).

**Activity, audit and jobs** (`src/specs/activity.ts`, `src/specs/jobs.ts`). `recordSpecsEvent` writes the activity
row, the audit row (PLT-10) and one job per matching `onSpecsActivity(name, verbs, handle)` subscriber in the
transaction of the change. The worker runs each `specs.activity.<name>` job (retried with backoff until `dead`,
logged as `specs.activity.handler_failed`) and the daily `specs.purge`, which deletes specs deleted and projects
archived more than 30 days ago with their documents, versions and activity. Metrics: `specs_limit_reached_total{limit}`
and `specs_activity_jobs_enqueued_total{subscriber}`. The request span of a Specs route carries `nexgile.org.id` and,
for a route on a project, a spec or a document, `nexgile.spec_project.id` (`traceProject` in `src/specs/http.ts`).

**Kill switch.** OPS-16's `specs.enabled` gates every route id starting with `specs.`: while it is off for an
organisation, they answer 403 `feature_disabled` with `details.flag: 'specs.enabled'` before any handler runs, so
nothing changes ([kill-switches.md](../../docs/runbooks/kill-switches.md#specsenabled)).

**Local data.** The development seed `spec-project` (`infra/dev/seed/spec-project.ts`) gives Acme Dev the project
"Specs demo" (`NEX`) and the spec `demo` ([docs/cloud/local-stack.md](../../docs/cloud/local-stack.md#seeds)).

**Load.** `TEST_DATABASE_URL=… bun apps/platform-api/scripts/seed-specs-load.ts` fills a test database with 500
projects of 500 specs each and prints the p50, p95 and largest time of every list route (budget: p95 under 150 ms);
`--projects`, `--specs` and `--requests` change the sizes.

Tests: `src/specs/__tests__/authz.test.ts` (matrix, caps, sources and scopes), `src/specs/__tests__/api.integration.ts`
(every route), `test/specs-core.integration.ts`, `test/seed-spec-project.integration.ts`, and the route-wide
tenant-isolation and contract suites.

## Security findings

A weakness the Specs agent came across, seen by named people only (IMP-10,
[docs/specs/security-findings.md](../../docs/specs/security-findings.md)): `src/specs/finding-access.ts` who sees one
(the project's security contacts, the rule `visibleTo` in SQL, the resolver `spec_security_finding`, which answers 404
for anyone not on the list), `findings.ts` the agent's report, the changes and the `specs.findings.*` and
`specs.securityContacts.*` routes (a session only), `finding-match.ts` when two reports are one finding. Tables
`restricted_findings`, `restricted_finding_people` and `spec_security_contacts` (migration `0159_restricted_findings.sql`).
Every change and view writes its own audit row by ids; none writes activity, and no other module may read the tables.
The agent's tool is `src/mcp/tools/report-security-finding.ts`, with the kill switch `specs.security_findings`. Tests:
`src/specs/__tests__/findings.integration.ts` and `finding-match.test.ts`.

## Standards for designs

The company's numbered rules, what each design does with them, and exceptions (DSI-2,
[docs/specs/standards.md](../../docs/specs/standards.md)), in `src/standards/`: `rules.ts` reads the marked knowledge
files and says who owns a rule, `checks.ts` finds the rules that are due for a design and asks about them with the agent
job `standards_check`, `exceptions.ts` asks, decides and ends, `sweep.ts` is the job `specs.standards.sweep` (every
minute) and the activity subscriber `standards.review` (a check when a design's review is requested), `routes.ts` has the
14 `specs.standards.*` routes (a session only). Tables: migration `0173_design_standards.sql`. Limits:
`STANDARDS_API_LIMITS` in `packages/platform-client/src/schemas/specs-standards.ts`, and `CHECK_MAX_USD` and
`RUNNING_CHECKS_MAX` in `checks.ts`. Kill switch: `specs.company_standards`. Tests:
`src/standards/__tests__/standards.integration.ts` and `test/skill-harness/standards.test.ts`.

## Document shares

`src/specs/shares.ts` shares one document with a member of the organisation whose project role does not cover it
(EDT-7), as Commenter or Viewer; [docs/specs/roles.md](../../docs/specs/roles.md#sharing-one-document) says what a share
gives. Table `spec_document_shares` (migration `packages/db/migrations/0094_spec_document_shares.sql`; one row per
document and person, forced row-level security, deleted with the document, the project or the person's account).

The routes that read one document's content take the resource `spec_document_shared` (`sharedDocumentResource` in
`src/specs/http.ts`), whose resolver adds the share's actions to the person's project role on that document only:
`specs.document.get` and `.markdown`, `specs.collab.ticket` (always `read` for a share), `specs.comments.listThreads`
and `.createThread`, `specs.suggestions.list` and `.create`, `specs.versions.list` and `.compare`, `specs.documentMarks.get`; the comment, thread,
suggestion, version and attachment resolvers count the share of their document the same way. Every other route keeps
`spec_document` or the project, so nothing across documents opens. `collab/rights.ts` counts shares when a room checks
its connections again, and each share change calls `notifyRightsChanged`.

**Endpoints** (schemas and route ids in `packages/platform-client/src/schemas/specs-shares.ts`, all under
`/api/v1/orgs/:orgId`, session only):

| Method and path | Route id | Action |
|---|---|---|
| `GET /documents/:documentId/shares` | `specs.shares.list` | `specs.members.manage` |
| `PUT /documents/:documentId/shares/:userId` (`{ role }`) | `specs.shares.put` | `specs.members.manage`; 422 `not_org_member`, 422 `limit_reached` (`shares_per_document`, 100) |
| `DELETE /documents/:documentId/shares/:userId` | `specs.shares.remove` (204) | `specs.members.manage`; 404 when there is no share |
| `GET /shared-documents` | `specs.shares.mine` | `org.read` (the caller's shares, newest first, paged) |
| `GET /shared-documents/:documentId` | `specs.shares.mineGet` | `specs.document.read` with a share; 404 without one. Answers `allowed` |

Activity and audit: `specs.document.shared`, `specs.document.share_changed`, `specs.document.unshared` (target the
person; ids and roles only). Tests: `src/specs/__tests__/shares.integration.ts`, the matrix in
`src/specs/__tests__/api.integration.ts`, and `apps/web/e2e/specs/specs-share.e2e.ts`.

## Collaboration

`src/specs/collab/` is live co-editing of spec documents (SPC-02): a Yjs document per open document, synced over a
WebSocket with the `y-protocols` sync and awareness messages. `packages/spec-editor`'s `createCollabProvider` is the
browser side ([README](../../packages/spec-editor/README.md#connecting-live-co-editing)).

1. `POST /api/v1/orgs/:orgId/documents/:documentId/collab-ticket` (`specs.collab.ticket`, `specs.document.read`, 60
   a minute per person) answers `{ ticket, url, expiresAt, access, offlineMaxDays }`. The ticket is 32 random bytes,
   single use, valid 60 s and bound to the person, the session and the document; `spec_collab_tickets` keeps its
   SHA-256 (rows are deleted after a day by the hourly `specs.collab.tickets_cleanup` job). `access` is `write` when
   the person has `specs.document.edit` on the document, it is not approved and OPS-16's kill switch
   `specs.coediting` is on for them, else `read`.
2. `GET /api/v1/orgs/:orgId/collab?ticket=&documentId=` (`specs.collab.socket`, `registerWebSocketRoute` kind
   `specs-collab`) checks the `Origin` (`SPECS_COLLAB_ALLOWED_ORIGINS`), the session cookie when there is one (it must
   be the ticket's session), the ticket and the connection limits, and logs `specs.collab.upgrade` (never the URL).
3. A room (`room.ts`) loads the latest snapshot and the updates after it; a document without either is seeded once
   from its Markdown under an advisory lock. Updates of `read` connections are refused (`read-only`), updates of
   `write` connections pass SPC-15's `validateUpdate` first, and are broadcast at once and stored in group commits
   every 50 ms (`spec_document_updates`, with `spec_doc_clients` mapping CRDT client ids to people). An approved
   document stores nothing: everyone reloads (4409). Compaction after 500 updates or 1 MB since the snapshot. The
   room keeps one Yjs document in memory; what it has stored, which the Markdown copy is made from, it keeps encoded
   (`stored-state.ts`) and builds a document from only while it writes the copy.
4. The Markdown copy (`materialize.ts`): 2 s after the last stored update, and at most every 10 s of continuous
   typing, the room writes the Markdown of what it has stored (never of unstored text) to `spec_documents.markdown`,
   `markdown_sha256`, `size_bytes` and `revision + 1`, with the activity row and audit event `specs.document.changed`
   (ids and byte counts only). After the commit every `onDocumentMaterialized(name, handler)` runs; a failing handler
   is logged (`specs.collab.materialize_handler_failed`). Markdown over `SPECS_MAX_DOCUMENT_BYTES` is not written and
   the room closes growing updates with 4413 until deletions bring it under the limit.
5. Versions (`versions.ts`): `writeDocumentVersion(tx, documentId, { kind, name?, createdBy? }, ctx)` materializes
   the stored state and writes a `spec_document_versions` row with the CRDT state and its Markdown. A room writes an
   `auto` version after `SPECS_VERSIONS_AUTO_IDLE_SECONDS` without a change, at least every
   `SPECS_VERSIONS_AUTO_MAX_SECONDS` of continuous change, and when it unloads with changes since its last version. A bulk
   accept of suggestions writes one of the text before it.
6. Server changes: `applyServerChange(orgId, documentId, { kind, actorUserId?, ref? }, ({ doc, adapter, kind }) => …)`
   runs one CRDT transaction in the document's room (loading it when nobody has it open), under an advisory lock on
   the document, stores it as one `source = 'server'` update with `source_ref`, broadcasts it, materializes at once
   and returns `{ revision, changed }`. Agents, imports, restores, work items and suggestions change documents only
   this way.
7. Fan-out across instances (`fanout.ts`): each group commit locks the document row, so the update ids of a document
   follow commit order, and notifies `spec_collab` with `<documentId>:<lastId>:<instance>:<receivedAt>` (ids and the
   time the oldest update of the batch arrived, for `specs_collab_propagation_seconds`) in its
   transaction. Every instance with the room open reads what was stored after its last id, applies it and broadcasts
   it (never stored again); a group commit also reads, under the same lock, what other instances stored before it.
   A compaction past a room's last id is read as its snapshot. Presence goes on `spec_collab_awareness` (base64,
   under 6 KB). Notifications are hints: every room also compares its last id with the database every 5 s. The
   Markdown copy is never written from a state behind what is stored, and two instances do not write the same
   `auto` version twice. The worker role runs a service without the socket, so its `applyServerChange` reaches the
   api instances the same way.
8. Rights (`rights.ts`): project member changes, a spec's deletion, a project's visibility change or archiving, and
   an organisation member's removal notify `spec_collab_rights` (a project id, or `org:<orgId>`). 150 ms later every
   instance reads the rights of the people of each affected room: `read-only` (`role` or `locked`) and back to
   `write` (`granted`) are access messages on the open socket, lost access closes with 4403 and a deleted document
   with 4404 (`specs.collab.rights_downgraded` is logged). The kill switch `specs.coediting`
   ([runbook](../../docs/runbooks/kill-switches.md#specscoediting)): each room reads it every 10 s for the people
   connected and turns the write connections of those it is off for read-only (`feature_disabled`); once it is on
   again, the room reads their rights and they write again. A write ticket used after it turned off joins read-only.
9. The project event stream (`events.ts`): `GET /api/v1/orgs/:orgId/spec-projects/:projectId/events`
   (`specs.events.stream`, `specs.document.read` on the `spec_project_events` resolver, which every role that views a
   project has; 30 new streams a minute per person) is Server-Sent Events, one event
   `{ id, type, verb, objectType, objectId, documentId?, at }` per `spec_activity` row of the project (ids and types,
   never the row's data; `type` is the row's `event_type` or `<objectType>.changed`). `recordSpecsEvent` notifies
   `spec_activity` in the change's transaction; each stream also reads every 5 s and sends a sign of life (`event: alive`) at once and every
   25 s. A reconnect with `Last-Event-ID` (or `?lastEventId=`) gets every event after it. Each read checks the
   person's access again: a stream ends when they lose the project, and events of documents they cannot read are
   left out, apart from the delete row of a project's own document (`specs.project_document.deleted`,
   `specs.design_document.deleted`: a feature, product or design document, which everyone who reads the project could
   read), so an open feature tree or list drops it at once (DOC-2.2). What the stream's person may do also changes without
   a row of the project, because their role in the organisation decides too: the stream then sends `member.changed` with the
   verb `specs.member.access_changed` to them alone (woken by `membership_changed`), and open pages follow. At most 5 open streams per person and project on an instance (the 6th answers 429 `limit_reached`).
   A connection that died without a word stays open on the server for a quarter of an hour, so a page names itself (`?window=<uuid>`) and its
   new stream ends the one before. A page opens its stream again when it gave no sign of life for a minute. One that no stream reaches, because
   something on the way holds the answer back or the stream is refused, asks every half minute with `?once=true&readMs=`: the same events, a sign
   of life that says that this was all, and the end.
   KB-3: the organisation's knowledge project streams too, to every member (its notes' comments, versions and
   changes reach everyone who has the note open), while its other project routes answer 404.

| Close code | Why | The provider |
|---|---|---|
| 4401 | Ticket invalid, used, expired, for another document or Origin; the session was revoked | New ticket |
| 4403, 4404 | Access lost; the document is gone | `denied` |
| 4408 | No message for `SPECS_COLLAB_IDLE_CLOSE_SECONDS` | Reconnects |
| 4409 | The server dropped updates this client holds (approved document, or an update sent after its connection turned read-only) | Keeps `unsentText()`, reloads |
| 4413 | A message or the document is too large | `too-large` |
| 4422 | An update outside the schema, a text or unreadable frame | Stops |
| 4429 | More than the message rate | Reconnects |
| 4503 | Shutting down (after the rooms stored their updates), or the database could not be written for 60 s or 16 MiB | Reconnects |

The 101st connection to a document and the 21st of a person on one instance get a plain 429 `limit_reached`. The
settings are the `SPECS_COLLAB_*` variables of [docs/cloud/platform-api.md](../../docs/cloud/platform-api.md#configuration).
Metrics (no label carries a document, project or organisation id): `specs_collab_connections`,
`specs_collab_rooms_open`, `specs_collab_messages_total{type}` (`sync_step1`, `sync_update`, `awareness`,
`query_awareness`, `malformed`), `specs_collab_update_bytes_total`, `specs_collab_apply_latency_seconds` (received to
broadcast in the room), `specs_collab_rejected_total{reason}`, `specs_collab_closes_total{code}`,
`specs_collab_persist_latency_seconds`, `specs_collab_persist_failures_total`, `specs_collab_buffered_bytes` (updates
not stored yet), `specs_collab_materialize_seconds`, `specs_collab_materialize_failures_total`,
`specs_collab_fanout_latency_seconds` (notification received to updates applied), `specs_collab_fanout_connected` (1
while the listener is up) and `specs_collab_propagation_seconds` (buckets 10 ms to 5 s: from receipt on the first
instance to the send on the last receiving connection, fan-out included; OPS-04's
`nexgile.coediting.propagation.duration` for the "Specs edit propagation" SLO). Logs: `specs.collab.upgrade`,
`specs.collab.closed` (code), `specs.collab.update_rejected`, `specs.collab.persist_failed`,
`specs.collab.buffer_exceeded`, `specs.collab.materialize_failed`, `specs.collab.locked_drop`,
`specs.collab.rights_downgraded`, `specs.collab.fanout_reconnected`, `specs.collab.listen_failed` (retried every
30 s), `specs.collab.shutdown`, `specs.events.listen_failed`, `specs.events.read_failed`; never a ticket, update bytes
or Markdown. The alert rules are in [infra/observability/alerts/specs.yaml](../../infra/observability/alerts/specs.yaml),
with the runbooks [specs-collab-persist-slow](../../docs/runbooks/specs-collab-persist-slow.md) and
[specs-collab-not-syncing](../../docs/runbooks/specs-collab-not-syncing.md) ("documents not syncing").

Shutdown (SIGTERM): from the first signal upgrades answer 503 and `/readyz` 503; every room stores what it holds,
then closes its connections with 4503 (the clients reconnect to another instance, backing off from 1 s), writes its
Markdown copy and its last `auto` version, at most 8 s in all; connections still open then are closed with 4503 and
`specs.collab.shutdown` logs the rooms, the late closes and the time taken.

Tests: `src/specs/collab/__tests__/` (`room`, `stored-state`, `materialize`, `server-change`, `fanout`, `limits`
and `tickets` unit tests; `collab.integration.ts` through real servers on PostgreSQL, two instances with their own
pools and listeners among them, the lock race 20 times, signed-out sockets; `collab-processes.integration.ts` with
real platform-api processes: propagation across two processes, SIGKILL and restart, a rolling restart with SIGTERM,
and a database cut behind a TCP proxy, 2 s and 6 s by default, 30 s and 90 s against the 60 s buffer with
`SPC02_OUTAGE_FULL=1`) and `packages/spec-editor/src/collab/__tests__/` (`provider`, `events`).

Scripts (`scripts/`, headless clients built on `createCollabProvider`; `collab-harness.ts` is what they share). With
no `--base` they make a local stack on `TEST_DATABASE_URL`: a new database, people, a project and documents, and
platform-api processes started from `test/fixtures/platform-process.ts`, all gone at the end.

- `collab-cli.ts --as <email> --org acme-dev --project NEX --spec demo --doc requirements [--base http://localhost:5180]`:
  the manual check against `bun run cloud:dev`. It signs in through the development sign-in, appends each line typed
  to the document and prints other people's changes (`+ line`, `- line`) and its state (`* offline`, `* read-only`).
- `collab-load.ts --editors 20 --minutes 10 [--doc-bytes 524288 --opens 10] [--instances 2] [--watchers 80]`: each
  editor types 5 characters a second into its own paragraph and the other clients time each character from send to
  apply. It prints p50, p95 and p99 of propagation (target p95 300 ms, `--target-ms`), the cold open of large
  documents stored as a snapshot plus 500 updates (target p95 1.5 s), the memory the server frees when the open
  document closes, after a full garbage collection (budget 10 times its CRDT state plus 1 MiB per connection;
  measured through the fixture's `GET /api/v1/test/memory`, which also answers the open rooms), RSS, CPU (under 1
  core), the commit and the machine, and exits 1 when a target is missed. With `--doc-bytes` the typed document is
  smaller by what the run types, so that it stays under `SPECS_MAX_DOCUMENT_BYTES`.
- `collab-soak.ts --editors 20 --minutes 30 [--instances 2]`: clients with an offline copy in fake IndexedDB type
  for the run, each socket is cut every 5 to 30 s, and each client is killed once with offline edits pending and
  started again from its offline copy. Every character is logged; afterwards every client, the stored state and the
  Markdown copy must hold all of them (0 lost), or it exits 1.
- The soak's clients keep their offline copies in fake-indexeddb, all in one process; `collab-harness.ts` replaces its
  choice of each database's next transaction (a scan of every transaction the database ever had, which slowed a
  20-client soak to a crawl) with the same choice made from the transactions not finished yet.

`--base <url> --as <email,…>` runs the load and soak scripts against a running stack instead (staging: OPS-08's load
run, with `--target-ms 500`).

## Suggestions

`src/specs/suggestions.ts` is tracked suggestions on spec documents (SPC-04): proposed insertions, deletions and
replacements that people with `specs.suggestion.decide` accept or reject. SAG-01 (the spec agent), SAG-04
(automations), HND-01 (MCP clients) and PLT-14 (API tokens) propose through these routes or `createSuggestion`; people
see them in the spec page's Suggesting mode and Suggestions panel ([docs/specs/suggestions.md](../../docs/specs/suggestions.md)).

A suggestion is marks in the document plus a `spec_suggestions` row (migrations `0040_specs_suggestions.sql` and
`0042_specs_suggestion_ids.sql`: the key is `(org_id, id)`, so an id is unique within its organisation only). An
insertion is text carrying `suggestionInsert { suggestionId }`, a deletion is existing text carrying
`suggestionDelete { suggestionId }`, a replacement is both with one id (SPC-15's schema). The Markdown copy, the
markdown route and exports hold the text as if every pending suggestion were rejected, so a pending one never reaches
a repository. `source` (`person`, `agent`, `automation`, `mcp`, `api`) and `sourceRef` (the agent run and model, the
automation, the MCP client and version, the token's id and name) come from the authenticated caller
(`SuggestionActor`), never from a body.

**Endpoints** (schemas and route ids in `packages/platform-client/src/schemas/specs-suggestions.ts`, all under
`/api/v1/orgs/:orgId`):

| Method and path | Route id | Action |
|---|---|---|
| `POST /documents/:documentId/suggestions` `{ kind, anchor, text?, note?, baseRevision?, answersThreadId?, typed? }` | `specs.suggestions.create` (201, `Idempotency-Key`) | `specs.document.suggest` |
| `POST /documents/:documentId/suggestions/register` `{ id, kind, anchor }` | `specs.suggestions.register` | `specs.document.edit` |
| `POST /documents/:documentId/suggestions/written` `{ id, on, steps }` | `specs.suggestions.write` | `specs.document.suggest` |
| `GET /documents/:documentId/suggestions?status=pending\|outdated\|decided\|all&limit=&cursor=&order=asc\|desc` | `specs.suggestions.list` | `specs.document.read` |
| `GET /suggestions/:suggestionId` | `specs.suggestions.get` | `specs.document.read` |
| `POST /suggestions/:suggestionId/accept`, `…/reject` `{ note? }` | `specs.suggestions.accept`, `.reject` | `specs.suggestion.decide` |
| `POST /documents/:documentId/suggestions/decide` `{ decision, ids?, authorUserId?, source? }` | `specs.suggestions.decide` | `specs.suggestion.decide` |
| `POST /documents/:documentId/suggestions/undo` `{ ids }` (LIV-5) | `specs.suggestions.undo` | `specs.suggestion.decide` (the caller's own decisions of the last day) |
| `POST /suggestions/:suggestionId/withdraw` | `specs.suggestions.withdraw` | the author |
| `GET /spec-projects/:projectId/pending-suggestions?author=&source=&chat=&drift=&after=&limit=` | `specs.suggestions.pendingDocuments` | `specs.project.view` |

- **Anchors.** `{ quote: { exact, prefix?, suffix? } }` (at most 4,000, 64 and 64 characters) or `{ relative: { start,
  end }, quote? }` (Yjs relative positions, from `yjsAdapter.anchorAt`). Relative positions are tried first, then the
  one occurrence of `prefix + exact + suffix` in the current text: none is 409 `anchor_not_found`, more than one 409
  `anchor_ambiguous` with `details.count`. A `baseRevision` older than the document's is accepted while the anchor
  resolves.
- **Create** writes the marks in one `applyServerChange` (source `server`, `source_ref { kind: <source>, ref: <id> }`)
  and then the record. The same `Idempotency-Key` and body answer the first record again with `Idempotent-Replayed:
  true`. `register` is for writers in Suggesting mode, whose editor writes the marks: the same id from its author
  answers 200 with the record, from anyone else in the organisation 409 `suggestion_id_taken` (an id another
  organisation uses makes the caller's own suggestion, as an unused one does); the record's texts are filled from the
  marks after the next Markdown copy, or by its decision when that comes first. `written` is for what a dialog of the app
  writes as a whole (blocks, lines and words at several places) while nobody may write in the document, as in an approved
  one: the steps of the editor's change (`@nexgile/spec-editor/suggestion-steps`), which must make this one suggestion and
  give the document back as it was when it is rejected (else 400, `body.steps`); 409 `conflict` with the reason
  `document_changed` when the text is another one by now.
- **Typed in the text** (`typed: true` on create, for a person): it is an edit of what the page shows, where they may correct
  what they suggested themselves (`proposeTyped` of `@nexgile/spec-editor`). Their own suggested words that it deletes go, what
  they struck is not struck twice, and a change in the words of a pending suggestion of theirs, or at its edge less than 30
  seconds after they last wrote it (`TYPED_ON_MS`), changes that one: the answer is its record, 201 as for a new one. One
  without any words left is `withdrawn`. Everything else is a new suggestion. A program's `typed` says nothing.
- **New items of a list.** Lines that a person writes below a list item (`source` `person`) are items of their own once the suggestion
  is accepted, with the next free number in a list of criteria (`newItemsOf`, `toItems` of `@nexgile/spec-editor`), below everything that
  belongs to the item above. A program writes Markdown, where one line break goes on with the item; its further criteria are blocks
  (`newLinesPlace`). A criterion, step or task whose whole text an accepted suggestion deletes goes with its `_Key: value_` lines
  (`deleteEmptyLine`); one with other lines below it stays without words.
- **Accept and reject** lock the record (`for update`), run one server change (source `suggestions`) and update the
  record in one transaction: accept keeps inserted text and deletes deleted text, reject the other way round. Only a
  pending record is decided (409 `already_decided` with who and when; the second of two people at once gets it).
  Marks that are gone make the record `outdated` (409 `suggestion_outdated`); after every Markdown copy the
  `suggestions.outdated` handler marks every pending record whose marks are gone, and a writer's registered record
  whose marks never came after 10 minutes. On an approved document the check registered with
  `registerLockedDecisionCheck` decides (`reopen_then_decide` or `refuse`); without one, 409 `document_locked`.
- **Bulk decisions** (`decide`): the document's pending suggestions with these `ids` (an id of another document is
  404), or by `authorUserId`, or from `source` (the filters given all apply; none is every pending one), at most 500,
  in one server change, all or none. The answer is `{ decided, skipped }`; `skipped` lists ids with `already_decided`,
  `outdated` or `changed_after_proposal`: a bulk accept leaves a program's suggestion alone when its marked text is
  no longer what it proposed (SHA-256 of the inserted text, `after_sha256`), because someone typed in it; it can still
  be accepted on its own.
  A bulk accept first keeps the text as an `auto` version when no version holds it yet (`keepTextBefore`): what somebody
  typed in the last two minutes would otherwise first be in a version together with everything accepted. That it could not
  be kept is logged (`specs.suggestion.version_not_kept`) and does not refuse the decision.
- **Answering a comment thread** (SYNC-4, migration `0144_spec_suggestion_answers_thread.sql`): `answersThreadId` on
  create (also through the MCP tool `suggest_spec_change`'s `answersThread`) names an open comment thread of the same
  document that the suggestion answers, such as a drift comment it fixes; it is kept as the record's
  `answersThreadId`. Any other thread (another document's or organisation's, a resolved one, an unknown id) is 400
  `validation_failed` at `body.answersThreadId`, and naming one while `specs.suggestion_answers` is off is 403
  `feature_disabled` (`details.flag`). Accepting the suggestion (one or in bulk) resolves the thread in the same
  transaction, as the person who accepted it, with a comment of theirs naming the change ("Resolved: the suggestion
  that answers this comment was accepted (replace “…” with “…”).", each text cut at 120 characters); the thread's
  starter gets `specs.comment.resolved`. Accepting needs no right on comments. Rejecting or withdrawing leaves the
  thread open; a thread no longer open (resolved meanwhile) is left as it is, and while the flag is off nothing is
  resolved. A thread deleted for good sets `answersThreadId` to null.
- **Sources of a requirement** (TRC-1, `src/specs/requirement-sources.ts`, migration `0151_requirement_sources.sql`,
  [sources.md](../../docs/specs/sources.md)): `GET`/`POST …/documents/:documentId/sources`, `DELETE …/sources/:sourceId`
  and `GET …/document-versions/:versionId/sources`. A place of a document (a criterion, a requirement, a heading) names
  a file's version, a page, a work item, a comment or a person's word, with the words it rests on: they are looked for
  in the text of the file (422 `source_refused` when they are not there). Adding needs `specs.document.edit`, or
  `specs.document.suggest` for the person's own waiting suggestion. Reading checks the reader's right on what is named:
  without it only the place, the kind and the date are answered. The rows follow the text in `materializeInTx`
  (`src/specs/source-rows.ts`), and every version keeps the list of its time. Kill switch `specs.requirement_sources`.
  An agent names sources with a suggestion (TRC-1.2): `sources` of `suggest_spec_change` and `propose_document`
  (`src/mcp/tools/named-sources.ts`: one wrong source refuses the call, nothing is written) and the `sources` block of a
  Draft or Refine (`parseSpecAgentNamedSources`; a wrong one is left out and counted in the log event
  `specs.agent_job.sources`). `checkNamedSources` checks files and words as the person, `placeSources` finds the places
  in the change that writes the suggestion's marks; the rows wait with the suggestion, and its decision activates or
  deletes them in its transaction (`activateSourcesInTx`, `dropSourcesInTx`). The daily job `specs.sources.from_notes`
  (`src/specs/sources-from-notes.ts`) links the files that notes of older suggestions cite. Prompts ask for sources only
  where the person may read a knowledge file (`hasReadableKnowledge`). **Add source** in the app reads the sentences of a
  file from `GET /knowledge/:fileId/quotes` (`specs.knowledge.quotes`, `knowledge.read`; `quotePieces` of
  `@nexgile/spec-model`), each of which the server finds again when it is named. A number that the text has twice names
  its places `1.2`, `1.2~2` (`source-anchors.ts`). Exports, archives and imports carry the sources of a spec as
  `sources.json` (`repo-sync/sources-file.ts`; no name, headings or quote of a file that not everyone here may read).
  Tests: `requirement-sources.integration.ts`, `suggestion-sources.integration.ts`,
  `repo-sync/__tests__/sources-file.integration.ts`, `agent-jobs/__tests__/jobs.integration.ts`,
  `test/mcp-agent-writes.integration.ts`.
- **Open points** (REG-1, `src/specs/open-points/`, migration `0206_open_points.sql`,
  [open-points.md](../../docs/specs/open-points.md)): `/spec-projects/:projectId/open-points` lists, adds, changes,
  decides, comments on and links what is not settled. `service.ts` holds the rights and the changes, `store.ts` the reads
  (each side only for a reader who may open its source, through TRC-1's `sourceViews`), `notify.ts` whom a change is told,
  `reminders.ts` the hourly job `specs.open_points.due`. Sides are checked as TRC-1 checks a source (`checkSourceTarget`),
  a document's words in its text (`documentPassages` of `@nexgile/spec-model`). A point about the same passages is refused
  409 `open_point_exists` (`samePassages`). Every change names the `updatedAt` it saw, under a row lock (409
  `version_conflict`, `already_decided`, with the point in `details.current`). A criterion a point concerns has a
  `requirement_sources` row of the kind `open_point`, which the decision replaces (`placesFollowDecision`), and
  `POST …/decision-log` writes the decision as a decision document (`logDecision`, `decidedDocMarkdown`). The routes
  take a session only; agents read with `list_open_points` and propose through `agent.ts`: the chat with
  `propose_open_point`, a draft with an `open-points` block after its document (`agent-jobs/document-kinds.ts`). Kill
  switch `specs.open_points`. **Assumptions** (REG-4, migration `0238_open_points_assumptions.sql`): `questions.ts` keeps a
  chat's unanswered questions, `rests.ts` finds what rests on a point (its places, the designs that name them, the work
  items that build them) and which assumptions an item rests on, `changes.ts` the agent job `point_changes` that suggests
  what a wrong one changes and proposes follow-ups, `brief.ts` the brief's section. **Rules that look wrong** (RUL-4,
  migrations `0259_rule_decisions.sql`, `0260_rule_decisions_indexes.sql`): `behaviour.ts` decides one (`decideRule`: kept, or
  a bug through `src/testing/bugs.ts`) and says whether a rule has a point already (`ruleThere`: by the rule and the hashes of
  its lines of code), `behaviour-rows.ts` reads them and works out how far a fix is (`RuleFixStage`), `wording.ts` files a
  bug later and suggests the new words. `GET …/documents/:id/rules` has each rule's decision; what is right is never the source of
  today's rule (`isStatement`). Kill switch `specs.rule_decisions`. **Oddities** (IMP-7, migration `0300_oddities.sql`,
  [oddities.md](../../docs/specs/oddities.md)): `oddities.ts` reads the files somebody names (`readPlaces`), finds one that is there
  (`oddityThere`), decides it and makes the work item of its test (`makeTestItem`), `oddity-rows.ts` has their places,
  `warned.ts` whom a change concerns (`placesInFiles` for the impact report, `placesAround` for a work item), `named-files.ts` the
  files a text names, `oddity-brief.ts` the brief's section and the item's list. Kill switch `specs.oddities`. Tests:
  `src/specs/__tests__/open-points.integration.ts`, `open-points-assumptions.integration.ts`,
  `open-points-behaviour.integration.ts`, `oddities.integration.ts`, `open-points-agent.integration.ts`,
  `agent-jobs/__tests__/jobs.integration.ts`.
- **Documents with pending suggestions** (`pendingDocuments`, EDT-2, for the review bar's **Next document**): the
  project's documents that have pending suggestions under the filters (`author` a user id, `source`, `chat` an agent
  chat's id, `drift` a drift check's id; all given apply), each with its spec's id, slug and name, its kind, name,
  title, whether it is approved and its `pending` count. In the project's order: its live specs oldest first, each
  one's documents in workflow order (requirements, bugfix, design, tasks), then the project's own documents by kind
  and name; with `chat`, in the order the chat first changed them (its first suggestion or comment there). `after` (a
  document id) starts the list at the document after it, wrapping around, and leaves it out; an id that is not one of
  the project's documents is ignored. `limit` is 1 to 50 (default 50); `total` counts every matching document, also
  those past `limit`. Deleted documents and documents of deleted specs are left out. Every member of the project may
  read it (it names nothing they cannot open); a person outside the project gets 404, as for the project itself, and a
  share of one document does not reach it. 600 a minute per person (`docs/cloud/limits.md`).
- **Failures.** When the change cannot be stored the record stays pending, nothing is half applied, and the route
  answers 503 `unavailable` (`specs_suggestions_apply_failures_total`, log `specs.suggestion.apply_failed` with the
  suggestion ids, the document id and the error name). The panel shows `specs.suggestions.errors.notApplied` with
  Retry.

**Limits.** At most `SPECS_MAX_PENDING_SUGGESTIONS` (default and maximum 500) pending per document (422
`limit_reached`, `details.limit: 'pending_suggestions'`; create and register); `text` at most 64 KB (400; the record
keeps the first 16 KB of each text with `truncated`, the document the whole text); `note` at most 2,000 characters;
creation 60 a minute per person (the route) and 30 a minute per API token or MCP client (429 `rate_limited` with
`Retry-After`). A program source (one agent run, automation, MCP client or token) that made 200 suggestions in a
document in the last hour is paused there until the oldest of them is an hour old: 429 `suggestions_paused` with
`Retry-After`, `specs_suggestions_paused_total{source}`, the log `specs.suggestion.paused` (the source kind, a digest of
its ref and the document id), and one `specs.suggestion.proposed` notification (reason `paused`) to the people who
may decide. Agents' suggestions stop with OPS-16's `specs.agent_drafting` (403 `feature_disabled`); every route stops
with `specs.enabled`.

## Product and steering documents

`src/specs/project-docs.ts` is the documents a project keeps next to its specs (SPC-08): product documents (the
problem, users, measures of success, constraints) and steering documents (product, technology, structure: the rules a
coding agent follows). They are `spec_documents` rows with `spec_id` null and a `name`, their text is written only by
live editing (SPC-02), and SPC-13 exports each one to `<steering_root>/<name>.md`, where the desktop agent reads it as
a steering file ([docs/specs/product-documents.md](../../docs/specs/product-documents.md)).

**Endpoints** (schemas and route ids in `packages/platform-client/src/schemas/specs-project-docs.ts`, all under
`/api/v1/orgs/:orgId`):

| Method and path | Route id | Action |
|---|---|---|
| `GET /spec-projects/:projectId/documents?kind=product\|steering\|system_design` | `specs.projectDocs.list` | `specs.document.read` |
| `POST /spec-projects/:projectId/documents` `{ kind, name, title, template? }` | `specs.projectDocs.create` (201, `Idempotency-Key`) | `specs.spec.create` |
| `POST /spec-projects/:projectId/documents/starter-set` | `specs.projectDocs.starterSet` (`{ created }`) | `specs.spec.create` |
| `PATCH /documents/:documentId` `{ title?, name? }` | `specs.projectDocs.update` | `specs.document.edit` |
| `DELETE /documents/:documentId` | `specs.projectDocs.delete` (204; restorable 30 days) | `specs.spec.delete` |

- **Summaries** carry the front matter as the desktop reads it (`inclusion`, `fileMatchPattern`, `description`,
  `name`, and `complex` for front matter over 16 KB or with an alias chain, which is not parsed past its `inclusion:`
  line), `promptChars` (the body's characters that reach a chat), never the text. Without `kind` the list is the
  product and steering documents; `kind=system_design` lists the system design documents (SPC-09), which the web
  app's Design tab opens by name.
- **Names** match `^[a-z0-9][a-z0-9-]{0,63}$` and are unique in the project across product and steering documents
  (migration `0045_specs_project_doc_names.sql`, a partial unique index that keeps a deleted document's name for its 30
  days) and the export files of system design documents (`design-<name>.md`, SPC-09): 409 `name_taken`. Creating
  locks the project row (as `createSpec` does) and inserts with `on conflict do nothing`, so two starter-set calls at
  once create each document once. Once SPC-13 has exported a document (`registerExportedDocumentCheck`), its name is
  its file name in a repository: a rename is 409 `name_locked`. Another kind of document is 409 `conflict`
  (`details.reason: 'not_project_document'`).
- **The starter set** creates the seven documents of `STARTER_PROJECT_DOCS` (`@nexgile/spec-model/project-docs`) the
  project does not have by name (deleted ones count), each with its template's text and a first `auto` version.
- **Limits.** 200 product and steering documents a project (422 `limit_reached`, `project_documents_per_project`),
  within SPC-01's documents a project; 256 KB of Markdown each (`documentByteLimit`: co-editing refuses growth past
  it, so the desktop never cuts an exported file).
- **Audit and activity.** `specs.project_document.created|renamed|deleted` (kinds, template use, sizes and field
  names), and `specs.steering.front_matter_changed` when a Markdown copy changes the front matter (the fields that
  changed, never their values). Logs: `specs.project_document.created`. Deleted documents are removed by
  `specs.purge` after 30 days.

**Checks** (SPC-08; schemas in `packages/platform-client/src/schemas/specs-checks.ts`, code in `src/specs/checks/`,
the checks themselves in [docs/specs/checks.md](../../docs/specs/checks.md)):

| Method and path | Route id | Action |
|---|---|---|
| `GET /specs/:specId/checks` | `specs.checks.get` | `specs.document.read` |
| `GET /documents/:documentId/checks` | `specs.document.checks` (a spec's document: its whole spec) | `specs.document.read` |
| `GET /specs/:specId/traceability` | `specs.traceability.get` | `specs.document.read` |

- `runSpecChecks` of `@nexgile/spec-model/checks` on the stored Markdown, the function the web app's Checks tab runs
  in the browser, with ART-23's credential check added (`SPEC_SECRET`: the line and the rule's name, never the value).
  Findings in one shape (at most 1,000, `omitted` counts the rest) and each check's own result.
- The traceability is the same run's (`traceSpec`): each criterion of `requirements.md` or `bugfix.md` with the tasks
  of `tasks.md` whose `_Requirements:_` name it (id, title, state, line), `covered` and `total`; the criteria with no
  task are the `SPEC104` findings (none while `tasks.md` has no tasks). At most 2,000 criteria and 50 tasks under
  one, titles cut to 300 characters (`omitted`, `omittedTasks`). A spec without either document answers
  `hasCriteria: false`.
- Runs on two worker threads (`runner.ts`), never on the request's thread; a run longer than 2 s is stopped and
  answers 503 `unavailable` with `Retry-After: 5` (`details.reason: 'checks_stopped'`), as does a queue of 32 waiting
  runs. Results are kept per set of document revisions (256 sets), so a revision is checked once.
- 60 calls a minute a person on each route. Metrics: `specs_checks_cache_total{result}`,
  `specs_checks_runs_stopped_total`, `specs_checks_findings_total{code}`; alert `SpecsChecksStopped`
  ([runbook](../../docs/runbooks/specs-checks-stopped.md)).

**Notifications** (PLT-12, in the transaction of the change; payloads carry ids only: `projectKey`, `specSlug`,
`documentKind`, `documentId`, `suggestionId`, never a text):

- `specs.suggestion.decided` to the author of a suggestion someone else accepted or rejected: one per author and call,
  with `count` (a bulk decision of 12 of theirs is one notification) and the decider's name. Deciding one's own tells
  nobody. `decision` is `overtaken` for one that became outdated because another suggestion for the same text was accepted
  (not when one decision was about two of the same author); `hasReason` says that whoever rejected it wrote why (`decisionNote`).
- `specs.suggestion.proposed` to the people who may decide (`specs.suggestion.decide` on the document) when an agent or
  automation suggests: at most once per document in 10 minutes (`dedupeKey` `suggestions:<documentId>:<window>`;
  the person the program acts for is not told of their own program's work), and once per pause (`reason: 'paused'`).

**Activity and audit:** `specs.suggestion.created`, `accepted`, `rejected`, `withdrawn` and `outdated` with ids, the
source, the kind and byte counts (never the texts), through `recordSpecsEvent`; the project event stream sends them
as `suggestion.changed`.

Metrics: `specs_suggestions_created_total{source}`, `specs_suggestions_decided_total{decision}`,
`specs_suggestions_outdated_total`, `specs_suggestions_anchor_failures_total{reason}` (`not_found`, `ambiguous`),
`specs_suggestions_apply_failures_total` and `specs_suggestions_paused_total{source}`. The alert
`SpecsSuggestionsApplyFailing` (ticket) is in [infra/observability/alerts/specs.yaml](../../infra/observability/alerts/specs.yaml)
with the runbook [specs-suggestions-apply](../../docs/runbooks/specs-suggestions-apply.md).

Measured on the local stack (`suggestions.integration.ts`, which prints them): creating through the API with up to 500
pending suggestions in the document, p95 about 90 ms (budget 300 ms); accepting 500 at once, about 0.7 s (budget 2 s).

Tests: `src/specs/__tests__/suggestions.test.ts` (anchors, texts, sources), `src/specs/__tests__/suggestions.integration.ts`
(real servers on PostgreSQL with SPC-02's rooms: every source, accept and reject byte for byte, two deciders at once,
outdated, withdraw, approved documents, register, bulk decisions, notifications, limits, the pause with the test clock,
500 pending with a fault injected into the persistence step, two instances), the route matrix of
`src/specs/__tests__/api.integration.ts`, `packages/spec-editor/src/__tests__/suggestion-marks.test.ts` and the web
app's `apps/web/src/specs/suggestions/__tests__/` and `e2e/specs/specs-suggestions.e2e.ts`.

## Project skills

`src/specs/skills.ts` and the skill branches of `src/specs/project-docs.ts` are a project's skills for the Specs agent
(SSK-1): `spec_documents` rows of kind `skill` with `spec_id` null and a `name`, whose front matter holds `name`,
`description` (what the agent reads to decide whether the skill fits, at most 1,024 characters) and `category`
(`general`, `knowledge`, `requirements`, `design`, `work_items`, `feedback`, `tests`). Their text is written only by
live editing (SPC-02), so versions, suggestions, comments, search and the checks work as on any document. SPC-13
exports each one to `.nexgile/skills/<name>/SKILL.md` and imports it back
([docs/specs/skills.md](../../docs/specs/skills.md)). Migration `0098_specs_skills.sql` allows the kind.

**Endpoints** (schemas and route ids in `packages/platform-client/src/schemas/specs-skills.ts` and
`specs-project-docs.ts`, all under `/api/v1/orgs/:orgId`):

| Method and path | Route id | Action |
|---|---|---|
| `GET /spec-projects/:projectId/skills` | `specs.skills.list` | `specs.document.read` |
| `POST /spec-projects/:projectId/documents` `{ kind: 'skill', name, title, description?, category?, markdown? }` | `specs.projectDocs.create` (201, `Idempotency-Key`) | `specs.spec.create` |
| `PATCH /documents/:documentId` `{ title?, name? }` | `specs.projectDocs.update` | `specs.document.edit` |
| `DELETE /spec-projects/:projectId/skills/:documentId` | `specs.skills.delete` (204) | `specs.document.edit` |
| `GET /spec-projects/:projectId/skills/builtin` | `specs.skills.builtinList` | `specs.document.read` |
| `POST /spec-projects/:projectId/skills/builtin` `{ source }` | `specs.skills.addBuiltin` (201, `Idempotency-Key`) | `specs.spec.create` |
| `POST /spec-projects/:projectId/skills/:documentId/builtin/update` `{ revision }` | `specs.skills.updateBuiltin` | `specs.document.edit` |
| `POST /spec-projects/:projectId/skills/:documentId/builtin/keep` `{ version }` | `specs.skills.keepBuiltin` | `specs.document.edit` |
| `GET /spec-projects/:projectId/skills/ratings?month=YYYY-MM` | `specs.skills.ratings` (EDT-8) | `specs.project.manage` |
| `POST /spec-projects/:projectId/skills/:documentId/publish` | `specs.skills.publish` (SSK-4, 201, `Idempotency-Key`) | `specs.document.edit` |
| `GET /spec-projects/:projectId/skills/library` | `specs.skills.libraryList` (SSK-4) | `specs.document.read` |
| `POST /spec-projects/:projectId/skills/library` `{ skillId }` | `specs.skills.addFromLibrary` (SSK-4, 201, `Idempotency-Key`) | `specs.spec.create` |
| `POST /spec-projects/:projectId/skills/:documentId/library/update` `{ revision }` | `specs.skills.updateFromLibrary` (SSK-4) | `specs.document.edit` |
| `POST /spec-projects/:projectId/skills/:documentId/library/merge` `{ version }` | `specs.skills.mergeLibrary` (SSK-4) | `specs.document.edit` |
| `POST /spec-projects/:projectId/skills/:documentId/library/keep` `{ version }` | `specs.skills.keepLibrary` (SSK-4) | `specs.document.edit` |
| `GET /spec-projects/:projectId/skill-proposals?state=waits\|decided&cursor` | `specs.skillProposals.list` (LRN-4) | `specs.document.read` |
| `GET /spec-projects/:projectId/skill-proposals/:proposalId` | `specs.skillProposals.get` (LRN-4: the change against the skill as it is now, and the places the reader may open) | `specs.document.read` |
| `POST /spec-projects/:projectId/skill-proposals/:proposalId/reject` `{ reason? }` | `specs.skillProposals.reject` (LRN-4, `Idempotency-Key`) | `specs.document.edit` |
| `POST /spec-projects/:projectId/skill-proposals/:proposalId/accept` `{ revision? }` | `specs.skillProposals.accept` (LRN-5, `Idempotency-Key`, as the four below; `revision`: the skill as it was shown, needed for a change of one; 409 `stale_revision`, `already_decided`, or `conflict` with `details.reason`) | `specs.document.edit`, and for a new automation the person it is for |
| `POST /spec-projects/:projectId/skill-proposals/:proposalId/go-back` | `specs.skillProposals.goBack` (LRN-5: 30 days, while what was made is as it was made) | `specs.document.edit` |
| `POST /spec-projects/:projectId/skill-proposals/:proposalId/recommend` `{ recommend }` | `specs.skillProposals.recommend` (LRN-5) | `specs.document.comment` |
| `POST /spec-projects/:projectId/skill-proposals/:proposalId/send` | `specs.skillProposals.send` (LRN-5: one notification to the person a new automation is for) | `specs.document.edit` |
| `GET`, `POST /spec-projects/:projectId/skill-proposals/:proposalId/try` | `specs.skillProposals.tried`, `.try` (LRN-5: what a try asks and costs, and the newest one; POST starts up to ten `skill_try` agent jobs) | `specs.document.edit` |

- **The list** answers each live skill's name, title, front matter fields (`description` cut to 4,096 characters, a
  category it does not know as `general`), `issues` (`description_required`, `description_too_long`,
  `category_unknown`, `front_matter_invalid`), revision, size and times, by category in the order above, then by
  title; never the text.
- **Create** without `markdown` writes the starter text (`newSkillMarkdown`: the front matter, the title as a heading
  and three sections to replace). With `markdown` (an uploaded file, at most 256 KB) the file's text is kept and its
  front matter's `name` set; its own `description` and `category` win over the request's. Front matter that is not YAML,
  or over 16 KB or with an alias chain, is 422 `skill_front_matter_invalid` (`details.problem`) and nothing is made.
  The rate limit is SPC-08's: 30 an hour a person on top of the write limit.
- **Names** match `^[a-z0-9][a-z0-9-]{0,63}$` and are unique among the project's skills only, since each exports to
  its own folder (0012's `spec_documents_project_kind_name_key`, which keeps a deleted skill's name until
  `specs.purge`; not 0045's index of product and steering names, a deviation from the plan's step 1): 409
  `name_taken`. A rename does not change the text: the export writes the right `name` line. Once exported, the name
  is locked (409 `name_locked`), as for every project document.
- **Delete** is `specs.document.edit` (Editors and above), where SPC-08's `DELETE /documents/:documentId` of other
  project documents is `specs.spec.delete`; only a skill of the project in the path is deleted, anything else is 404.
  There is no restore route.
- **Writing rules** (SSK-2.1, `src/specs/writing-rules.ts`). Every project has three skills Nexgile writes
  (`@nexgile/spec-model/skills/writing-rules`): `requirements-writing-rules`, `design-writing-rules`,
  `work-item-writing-rules`. `createProject` adds them in the project's transaction; the hourly
  `specs.skills.seed_writing_rules` job adds them to projects made before (system task `specs.skills.seed`, ids only,
  then each project locked in its organisation). Each copy records its source in `spec_documents.skill_source`
  (migration 0108; 0109's unique index allows one live copy of a source per project); the list answers `source` and
  `protected`. Both delete routes refuse a copy with 409 `skill_protected` (`details.source`), checked after the
  route's rights (a Viewer still gets 403); a rename and an edit work as for any skill. A taken name gets `-2` to `-9`;
  a project without room under 200 skills or SPC-01's documents limit gets none until it has room (logged as
  `specs.writing_rules.skipped` with the reason, never a name). The system adds them: the first version has no
  author; a project's creation stays one activity row (`specs.project.created`), and the backfill records one
  `specs.project.writing_rules_added` by the system (`count`). No `specs.project_document.created` is recorded for
  them, so no automation's "document created" trigger runs.
- **Built-in skills** (SSK-3.1, `src/specs/builtin-skills.ts`). The catalogue (`@nexgile/spec-model/skills/builtin`,
  generated from `packages/spec-model/src/skills/builtin/*.md` and the writing rules) gives each skill a `source`
  (`builtin/<name>` or `writing-rules/<kind>`) and a `version`. `createProject` copies every one in its transaction
  (all or none without room; `-2` to `-9` after a taken name). A copy records `skill_source_version` (migration
  0111), the version its text came from, and `skill_kept_version`, the one its team chose to keep. The list answers
  `sourceVersion` and `newerVersion`: the shipped version when it is higher than both, worked out on each read from
  the catalogue the release ships (no job, no stored flag: a deviation from the plan's step 3).
  - `builtinList` answers the built-in skills the project has no live copy of; `addBuiltin` copies one (404 for a
    source the catalogue does not have, 409 `skill_present` when a live copy exists, 409 `name_taken` when the name
    and `-2` to `-9` are taken, 422 `limit_reached`) and records `specs.project_document.created` like any new skill.
  - `updateBuiltin` (409 `skill_up_to_date` unless a higher version is shipped) inserts the shipped text, with the
    copy's name line, as an `import` version named "Built-in version N" by the person, then restores the document to
    it with SPC-06's restore (its rate limit, "Before restore" version, open editors and 409 `stale_revision`, after
    which the inserted version is removed); the copy then holds N and no kept version. Audit
    `specs.skill.builtin_updated`.
  - `keepBuiltin` `{ version }` records the kept version (409 `skill_up_to_date` when nothing is offered or the version
    is above the shipped one). Audit `specs.skill.builtin_kept`.
  - `updateBuiltins` `{ update: [{ id, revision }], add: [source] }` (`src/specs/builtin-skills-all.ts`, `specs.spec.create`) is **Bring
    skills up to date**: the copies that nobody changed (`changedCopies`) take the shipped text as an `import` version "Built-in version N"
    by the person, and the asked missing skills are added, all or none (422 `limit_reached`, before anything is changed). A copy
    without a live state (`spec_document_snapshots`) is written directly in its row, under a lock its first opening waits for; an opened one
    goes through `applyServerChange`. Answers `{ updated, added, left }`; `left` are the ones that changed meanwhile, have a suggestion
    waiting, or are gone. Audit `specs.project.builtin_skills_updated`, one for all. `builtinList` marks a skill whose copy the team
    deleted in the last 30 days (`deleted`).
  - Copies made with the project record no event of their own. Tests swap the catalogue with `useCatalogueForTests`.
- **Shared through the Skills Library** (SSK-4, `src/specs/library-skills.ts`, `library-merge.ts`). A library skill
  has a `target` (migration 0139): `coding_agent` (every skill before; desktop apps and cloud workspaces load it) or
  `specs_agent` (a spec project's skill). A name is the organisation's once, whatever the target: a publish under a
  name the other target holds is 409 `name_taken` (`details.target`). The library's list answers coding agents'
  skills unless `?target=specs_agent`; `skills.library.get` answers `target`; a Specs agent skill is never installed
  or For everyone (409 `conflict`, `specs_agent_skill`), never in `me/library-skills` or a runner's list, and its
  changes reach no runner.
  - `publish` packs the skill's text (front matter `name` set to the library skill's) as a one-file bundle and runs the
    library's publish (`publishVersion`: its secret check, scan, review setting, rate limit of 20 an hour, and
    `skills.version_published` with `from: specs_project`, `target: specs_agent`). It versions the library skill the
    copy comes from, else the one of the skill's name. A skill that is the team's own (or a copy of that library skill)
    then records it as its source (`skill_source` `library/<id>`) at the version made, unless another live skill of
    the project already does. 422 `skill_front_matter_invalid` while the list shows a front matter issue. Audit
    `specs.skill.published` (ids, version, review).
  - `libraryList` answers the active Specs agent skills with an approved version that the project has no live copy
    of; `addFromLibrary` copies the newest approved version (the bundle read from storage and checked against its
    SHA-256; 404 for anything else, 409 `skill_present`, `name_taken`, `limit_reached` as `addBuiltin`) and records
    `specs.project_document.created`.
  - The list answers `library` (`skillId`, `name`, `state`) for a copy and its `newerVersion`: the newest approved
    version when higher than the copy's and the kept one, while the skill is active and the library is on.
    `updateFromLibrary` works as `updateBuiltin` (a version named "Library version N", then the restore; audit
    `specs.skill.library_updated`); `keepLibrary` as `keepBuiltin` (audit `specs.skill.library_kept`).
  - `mergeLibrary` merges three ways (`merge3Chunks`: the version the copy holds, the copy's text, the newer version;
    a passage both changed takes the library's) and offers the result's differences from the copy as the agent's
    suggestions (`source: agent`, source key `library:<id>:<version>`, by the person who pressed it). Each passage
    both changed has a note on its suggestion and an agent comment quoting the library's text. The copy then holds the
    newer version. 403 `feature_disabled` when the agent's suggestions are off (`specs.agent_drafting`) before any is
    made; 409 `conflict` `base_missing` when the version the copy holds is no longer stored. Audit
    `specs.skill.library_merged` (counts of suggestions, conflicts and differences not offered).
  - The library's kill switch `specs.skills_library` gates all but `keepLibrary` and hides `newerVersion`.
- **Skill rules** (SSK-2.2, `src/specs/agent-chat/skill-rules.ts`, `src/mcp/turn-rules.ts`). A skill's front matter
  may tie it to kinds of writing, `rules: [requirements.write, design.write]` (`SKILL_RULE_ACTIONS`: also
  `work_items.write`, `knowledge.write`, `tests.write`, `feedback.write`; `skillRulesOf`); a writing-rules copy
  without the line is tied to its own kind, `rules: []` unties it, and an unknown word is the issue `rules_unknown`.
  The list answers `rules` (in that order, the default included).
  - A turn's token (Ask the agent, an automation's agent prompt) is held: `suggest_spec_change` (by the document's
    kind, `skillRuleActionOfKind`), `propose_document` (a spec: requirements; a system design: design; a note:
    knowledge), `propose_work_items`, `propose_rename` (a work item, or a document by its kind) and
    `propose_test_cases` (tests) answer the tool error `rules_not_read` (`details.action`, `details.skills`: name and
    title, at most 20) while a live skill of the chat's project tied to that kind is not read in the turn at its
    current revision. Comments, moves, deletes and other MCP clients are never held. Refusals count in
    `specs_agent_limit_refusals_total{limit="rules_not_read"}`. An automation's Confirm call is checked before it is
    kept (`beforeHold` of `defineSpecsTool`), not when the approved call runs.
  - What a turn read is `spec_agent_chat_messages.skill_reads` (migration 0122: `{ "<skill id>": <revision> }`, written
    while the answer streams): `read_skill` records a skill at the call that returns the end of its text, and the turn
    records the rules its prompt carried before the runner takes it.
  - The turn's instructions with the write tools name the skills tied to each kind ("## Writing rules"); a question
    about a document of such a kind carries their text (read as the person, at most 60,000 characters, in `<skill>`
    tags) before the chosen skill and the question, and again in a follow-up only when the chat's last done answer did
    not hold them at their revision.
  - A Draft or Refine job's prompt carries the text of the skills tied to its target's kind
    (`specAgentRuleActionOf`: requirements and bugfix, design, tasks; steering none) as "## The team's writing rules".
  - Kill switch `specs.skill_rules` (default on; nothing is held, prompts leave the rules out). With
    `specs.agent_chat_skills` off nothing is held either (`read_skill` answers `feature_disabled`).
- **Limits.** 200 skills a project (422 `limit_reached`, `skills_per_project`), within SPC-01's documents a project;
  256 KB of Markdown each (`document_bytes`; co-editing refuses growth past it).
- **Checks** (`runSpecChecks` with kind `skill`): `SKILL_DESCRIPTION_MISSING`, `SKILL_DESCRIPTION_TOO_LONG`,
  `SKILL_CATEGORY_UNKNOWN`, `SKILL_FRONT_MATTER_INVALID`, `SKILL_RULES_UNKNOWN`.
- **Repository.** The export writes `skillExportText`: the stored text with its `name` line set to the skill's name
  (byte for byte when it already is), never another file of the folder. The import reads only
  `.nexgile/skills/<name>/SKILL.md`; a bad folder name is `invalid_name`, a file over 256 KB `too_large`, and a new
  skill whose name a deleted skill still holds `name_reserved`. A stored name line that differs only after a rename
  is not a change of ours in the merge.
- **Audit and activity.** `specs.project_document.created|renamed|deleted` with kind `skill` (sizes, whether it was
  uploaded, field names; never a name, title or text).

Tests: `packages/spec-model/src/__tests__/skills.test.ts`, `packages/spec-model/src/__tests__/writing-rules.test.ts`,
`packages/spec-model/src/__tests__/builtin-skills.test.ts`, `src/specs/__tests__/skills.test.ts`,
`src/specs/__tests__/project-skills.integration.ts` (create, upload, names, rights per role, limits, versions, search,
another organisation), `src/specs/__tests__/writing-rules.integration.ts` (the seed on creation and its backfill,
`skill_protected`), `src/specs/__tests__/builtin-skills.integration.ts` (copies, add and add back, newer version,
Update, Keep mine, rights, limits, a stale revision), `packages/spec-model/src/__tests__/skill-rules.test.ts` and
`test/skill-rules.integration.ts` (SSK-2.2: the rules through `/mcp` with real turn tokens), `src/specs/repo-sync/__tests__/` (`layout.test.ts`, `import.test.ts`, the round trip of
`apply.integration.ts`), and the web app's `apps/web/src/specs/skills/__tests__/` and `e2e/specs/specs-skills.e2e.ts`.

## Feature documents

`src/specs/features.ts` and the feature branches of `src/specs/project-docs.ts` are a project's living feature
documents (DOC-1, decision SD-1): `spec_documents` rows of kind `feature` with `spec_id` null, a `name` and a title,
each saying what one feature of the product does today. Specs stay the changes; a spec names the features it changes
(`spec_feature_links`, migration `0116_specs_features.sql`, which also allows the kind). Their text is written only by
live editing (SPC-02), so versions, suggestions, comments and search work as on any document.

**Endpoints** (schemas and route ids in `packages/platform-client/src/schemas/specs-features.ts` and
`specs-project-docs.ts`, all under `/api/v1/orgs/:orgId`):

| Method and path | Route id | Action |
|---|---|---|
| `GET /spec-projects/:projectId/documents?kind=feature` | `specs.projectDocs.list` | `specs.document.read` |
| `POST /spec-projects/:projectId/documents` `{ kind: 'feature', name, title }` | `specs.projectDocs.create` (201, `Idempotency-Key`) | `specs.spec.create` |
| `PATCH /documents/:documentId` `{ title?, name? }` | `specs.projectDocs.update` | `specs.document.edit` |
| `DELETE /documents/:documentId` | `specs.projectDocs.delete` (204) | `specs.spec.delete` |
| `POST /spec-projects/:projectId/specs` `{ …, features?: [documentId] }` | `specs.specs.create` (201) | `specs.spec.create` |
| `GET /specs/:specId/features` | `specs.features.ofSpec` | `specs.document.read` |
| `PUT /specs/:specId/features` `{ documentIds }` | `specs.features.setForSpec` | `specs.document.edit` |
| `GET /documents/:documentId/changes` | `specs.features.changes` | `specs.document.read` |
| `GET /spec-projects/:projectId/features/tree` | `specs.features.tree` | `specs.document.read` |
| `PATCH /documents/:documentId/position` `{ parentId, before?, after? }` | `specs.features.move` | `specs.document.edit` |
| `GET /documents/:documentId/connected` | `specs.features.connected` | `specs.document.read` (no share) |

- **Create** writes the starter text (`newFeatureMarkdown`: the title as a heading and the sections Overview,
  Terminology, Requirements, Behaviour and rules, and Out of scope, each with a line of guidance; no front matter), or with
  `specs.full_depth` the project's [template of a feature](#document-templates) (DPH-2).
  The rate limit is SPC-08's: 30 an hour a person on top of the write limit.
- **Names** match `^[a-z0-9][a-z0-9-]{0,63}$` and are unique among the project's features only, since they export to
  their own folder (`.nexgile/features/<name>.md`, DOC-1.3): 0012's `spec_documents_project_kind_name_key`, which keeps
  a deleted feature's name until `specs.purge` (409 `name_taken`); not 0045's index of product and steering names.
- **A spec's features.** New spec's `features` and PUT name live feature documents of the spec's project (404 for
  anything else: another project's or organisation's feature, a deleted one, a steering or spec document); the same id
  twice counts once. PUT replaces the whole set under the spec's row lock, so two changes at once leave one of the two
  sets. A feature that is not the project's undoes New spec (one transaction). GET lists the live ones by title.
- **A feature's changes** are the specs linked to it that are not deleted (a restored spec is listed again), newest
  link first, each with its workflow, its work item counts (total, Done, Canceled) and `state`: `finished` when every
  phase of its flow is approved and every work item is Done or Canceled with one Done at least (`specFinished` of
  `@nexgile/spec-model/features`; a Quick spec has no phases), else `open`. On a document that is not a feature, 409
  `conflict` (`details.reason: 'not_feature'`).
- **Limits.** 1,000 features a project (422 `limit_reached`, `features_per_project`), within SPC-01's documents a
  project; 20 features a spec (`features_per_spec`); 256 KB of Markdown each (`document_bytes`); a changes list of at
  most 1,000 specs.
- **Audit and activity.** `specs.project_document.created|renamed|deleted` with kind `feature`, and
  `specs.spec.features_changed` (`added`, `removed`, `features`: counts, never a name or title) when a spec's set
  changes.

Tests: `packages/spec-model/src/__tests__/features.test.ts` (the starter text, `specFinished` for each flow and item
mix), `src/specs/__tests__/features.integration.ts` (create, names, limits, links per role, 404s, two changes at once,
where a spec stands, another organisation), the matrix of `api.integration.ts` and `test/isolation-fixtures.ts`.

**A finished spec updates its features (DOC-1.2, `src/specs/feature-updates.ts`, `agent-jobs/kinds/feature-update.ts`,
migration `0119_specs_feature_updates.sql`).**

- **The finish.** The `features.finish` subscriber of the spec's activity (`onSpecsActivity`, verbs of work items,
  phases and the spec; a work item update counts only when its `status` or `spec` changed) locks the spec's row and
  asks `specFinished`. On a new finish it sets `specs.finished_at` and adds one to `specs.finish_count`, marks each live
  link `queued` with that number, and queues one PLT-02 job `specs.feature_update` per linked feature, dedupe key
  `feature-update:<spec>:<feature>:<finish>`: the same finish never updates a feature twice. A reopened phase or item
  sets `finished_at` back to null, so the next finish is a new number and a new run. A reopen and a finish that both
  land before the subscriber looks count as one finish. Log events: `specs.spec.finished`, then
  `specs.feature_update.started` or `specs.feature_update.not_updated` (ids and the reason, never a name or text).
- **The update job** locks the link and runs only for the finish it was queued for. It records `not_updated` with a
  reason instead of starting an agent job when the spec is deleted (`spec_deleted`), the feature is deleted
  (`feature_deleted`), the spec was reopened since (`spec_reopened`), `specs.feature_updates` is off (`turned_off`),
  nobody can be named for it (`no_person`), `specs.agent_drafting` is off (`feature_disabled`), or the agent job is
  refused (its error code, such as `no_ai_connection`). It retries every 2 minutes while another agent job runs on the
  feature, 6 attempts, then records `job_running`. Otherwise it creates an agent job of kind `feature_update` with source
  `automation`, as the person whose change finished the spec (else the spec's author), and marks the link `started`.
- **The agent job** reads the feature document and the spec's documents (`buildFeatureUpdatePrompt` of
  `@nexgile/spec-model/features`: present tense, keep what the spec did not touch, a removed requirement keeps a line
  saying why; a bugfix changes the feature only where its expected behaviour changes) and answers the whole feature
  document. SAG-01's block diff turns it into suggestions of source `agent` on the feature (`agentRunId` is the job), so
  nothing changes until someone accepts. An unchanged answer makes none. A person may start one too:
  `POST …/agent-jobs { kind: 'feature_update', specId, documentId }`, `specs.document.edit`, 422 `invalid_target`
  (`spec_required`, `document_required`, `not_feature_document`, `not_linked`), 409 when a job runs on the feature.
- **The Changes panel** (`GET /documents/:documentId/changes`) gives each spec's `finishedAt` and `update`:
  `{ state, reason, jobId, suggestionCount, at }`, `state` one of `none`, `queued`, `running`, `updated` (the job
  succeeded; `suggestionCount` is its count) or `not_updated` (`reason` from the list above, or the agent job's error
  code when it failed or was canceled).
- **Kill switch** `specs.feature_updates` (default on): off, a finish is still recorded and the feature is
  `not_updated` (`turned_off`); `specs.agent_drafting` off does the same with `feature_disabled`.

Tests: `packages/spec-model/src/__tests__/features.test.ts` (the prompt), `src/specs/__tests__/feature-updates.integration.ts`
(one run per finish with a fake runner, two features, an unchanged answer, a reopened phase and item, both switches
off, a feature or spec deleted or reopened before the job, another job running, a link made after the finish, the
create route per role and other organisation).

**What a meeting decided (KNW-4, SOU-4, `src/specs/meetings/`, migrations `0498_meeting_points.sql` and `0633_meeting_cases.sql`;
[docs/specs/knowledge.md](../../docs/specs/knowledge.md#what-a-meeting-decided)).**

- **The reading.** `spec_meeting_readings` holds one row for a file and a project. The agent job `meeting_points` reads one part of the text (32,000
  characters) with the pages that share its words, and answers a list; `kind.ts` checks each point against the words of the part and the place it
  names, and leaves out what nobody said. The next part is a job of its own, started by the system for the person who asked for the first.
- **The points.** `spec_meeting_points` is only what was found. Row-level security shows a point to whoever may open its file.
- **A press** (`take.ts`) writes each point while its row is held: a suggestion with its source, a comment of the kind `contradicts`, the draft of a
  new page, the note of a phase or a work item. The point is looked at once more there: whether the statement still stands, whether the words
  are still in the file, and whether the person may suggest on that page. Two presses at once make one result.
- **Who may not suggest** on a page asks somebody who may: the points wait on that person's home (`meeting`) with one notice (`specs.meeting.asked`).
- **What a decision needs** (`cases.ts`, `specs.full_depth`). Once the whole meeting was read, the system starts agent jobs of the kind `meeting_cases`,
  each for up to five decisions, those of one page together. `meeting-cases.ts` of `packages/spec-model` checks the answer: the words were said, no
  number is new, the statement stands on the page, and the page does not say it already. A criterion is a point below its decision (`decision_id`). What nobody
  said is a row of `spec_meeting_questions`; its answer (`questions.ts`) makes a criterion with the question as its source, and `askPeople` puts
  the open ones into a draft of questions to people.

| Method and path | Route id | Action |
|---|---|---|
| `GET /spec-projects/:projectId/meetings/:fileId` | `specs.meetings.get` (how far the reading is, and the points as the person may see them) | `specs.project.view` and the file |
| `POST …/read` | `specs.meetings.read` (`{ again }`; 409 when it has no text or only the person can open it; while it is being read nothing new starts) | `specs.document.suggest` in the project |
| `PATCH …/points/:pointId` | `specs.meetings.update` (a tick, or another place) | as `suggest` |
| `POST …/suggest` | `specs.meetings.suggest` (`{ points }`, at most 100; a decision brings its ticked criteria) | `specs.document.suggest` on each page; asks somebody else where it is missing |
| `POST …/cases` | `specs.meetings.cases` (`{ points? }`: an agent goes through the cases of these decisions, or of all where that is still to do) | as `read` |
| `PATCH …/questions/:questionId` | `specs.meetings.answer` (one of the answers, own words, skip, or open again) | as `suggest` |
| `POST …/ask` | `specs.meetings.ask` (`{ questions }`: a draft of questions to people) | `specs.document.edit` in the project |

Tests: `src/specs/meetings/__tests__` and `packages/spec-model/src/__tests__/meeting-points.test.ts` with three made-up meetings.

**A finished spec updates designs (MAP-4, `src/specs/feature-designs/`, migrations `0483_feature_designs.sql` and `0484_feature_design_indexes.sql`;
[docs/specs/features.md](../../docs/specs/features.md#how-a-feature-works-inside)).**

- **The document.** A `system_design` document of the scope `feature` names its feature (`featureId`, `design_feature_id`); a feature has one live
  design (409 `conflict`, `details.reason: 'feature_has_design'`).
- **The finish.** In the same transaction as the updates above, a spec whose design somebody wrote queues one `specs.design_update` job for the
  design of each of its live features and for the design of each part or piece that its own design names (at most 10). The job keeps the rules, the reasons and
  the switches of `specs.feature_update`; its state is in `spec_design_updates`, one row for each spec and design.
- **The agent job** `design_update` reads the design and every finished spec that is not in it (the newest 20), and answers the whole document with a
  second block of reasons. The block diff makes suggestions whose note names the spec, why, and what stood there; a passage that tells of the change is
  left out and counted as skipped. Pending suggestions of an earlier run are withdrawn with the answer of the newer one.

| Method and path | Route id | Action |
|---|---|---|
| `GET /spec-projects/:projectId/feature-designs?featureId=` | `specs.featureDesigns.list` (each live feature with its design, its `state`, the finished specs that are not in it and why) | `specs.document.read` |
| `POST /spec-projects/:projectId/feature-designs` `{ featureIds }` (1 to 20) | `specs.featureDesigns.write` (202 `{ items: [{ featureId, documentId, jobId, reason }] }`; a feature that a job works on already answers that job) | `specs.document.edit` |

Tests: `packages/spec-model/src/__tests__/feature-design.test.ts` (the prompt, the notes, what tells of a change),
`src/specs/feature-designs/__tests__/feature-designs.integration.ts`.

**In a repository and in the web app (DOC-1.3).**

- **Repository.** SPC-13's export writes each feature to `.nexgile/features/<name>.md` (`featureFilePath` of
  `@nexgile/spec-model/features`, `layout.ts`), its stored text as it is (a feature has no front matter), whatever the
  repository's specs and steering folders are; `paths.ts` allows only `<name>.md` with a feature's name directly in
  that folder. The import reads the same files: a known one (by its sync state, else by name) is planned like any
  document; a new one is created through `createProjectDoc` with the title of its first `# ` heading
  (`featureTitleOf`: at most 200 characters, no control characters; else the name). A bad file name is
  `invalid_name`, a file in a folder under it or not `.md` is left alone, over 256 KB is `too_large`, a name a deleted
  feature still holds is `name_reserved`, and a new feature past the project's 1,000 stops the apply as any failed file
  does (`limit_reached`).
- **Web app** (`apps/web/src/specs/features/`): the project's **Features** tab (`/o/:org/specs/:key/features`: the
  feature tree of DOC-2.2 below, **New feature**, and Rename, Delete and the moves on the selected feature by right),
  the feature's page in the editor
  (`/o/:org/specs/:key/features/:name`) with its **Changes** side panel (the changes route, read again on the
  project's events and every 15 seconds while an update is queued or running), the **Features** choice in New spec,
  and the **Features** field of a spec's header with Edit (`specs.features.setForSpec`). People read about it in
  [docs/specs/features.md](../../docs/specs/features.md).

Tests: `src/specs/repo-sync/__tests__/layout.test.ts`, `import.test.ts` and `apply.integration.ts` (export, import
back to the same document, a new one in another project with its heading's title, a reserved name), the web app's
`src/specs/features/__tests__/features.test.tsx` and `e2e/specs/specs-features.e2e.ts`.

**The feature tree (DOC-2.1, `src/specs/feature-tree.ts`, migrations `0125_specs_feature_tree.sql` and
`0126_specs_feature_tree_index.sql`).** A feature sits under another feature of its project (`spec_documents.parent_id`)
at an order key among its siblings (`position`: the fractional keys of `@nexgile/spec-model/order-key` that work
items use, compared as bytes). Only a feature has either (two checks).

- **The tree** (`specs.features.tree`): every live feature of the project, depth first and siblings by key (one
  without a key last, by title), each with `parentId`, `position`, `level` (1 to 5), `updatedAt`, the person's
  `unreadThreads` (open comment threads of the feature where someone else wrote a comment, not deleted, since the
  person last opened the thread: `spec_comment_reads`, as the comments panel counts them), and the live specs linked
  to it (`specs`: open ones first, then by title; at most 50, with `specCount` the whole number), each with its type,
  `state` (`open` or `finished`, as the Changes list says), `finishedAt` and its own `unreadThreads` (the threads of
  its documents). A feature whose stored parent is not live is shown at the top. The route answers the tree on its own
  rather than through the documents list, which keeps its shape for every other kind.
- **A move** (`specs.features.move`) names the new parent (`null`: the top) and at most one of `before` and `after`,
  a feature under that parent (neither: last). It runs under the project's row lock, so two moves at once cannot make a
  cycle between them. 404 for a document or parent that is not a live feature of the project (another project's, a
  deleted one, a steering or spec document); 409 `conflict` (`details.reason: 'not_feature'`) for a document that is
  not a feature; 409 `tree_invalid` with `details.reason` `cycle` (under itself or one of its own sub-features),
  `too_deep` (the feature and its sub-features would pass 5 levels; `details.max`) or `not_sibling` (`before`/`after`
  is not under that parent). 400 for both `before` and `after`. The new key lies between its neighbours'; when they
  have none, are out of order or the key would pass 48 characters, the siblings' keys are spread again. A move to where
  the feature is changes nothing and records nothing. A move changes neither the text nor `updated_at` (the Recently
  edited view is about edits). Answer: `{ id, parentId, position, level }`.
- **New, deleted and copied.** A new feature goes last at the top. When a feature is deleted its sub-features move up
  to where it was (under its parent, in their order, between its key and the next sibling's; the siblings' keys are
  spread again when there is no room), so no live feature is left under a deleted one; its deleted sub-features move
  up too. Copy project's `features` part keeps the tree (each copy under its parent's copy, with its key). Features
  made before 0125 got keys in the order of their titles.
- **The agent.** AGT-2's `propose_move` takes `feature` (the document's id) instead of `item`, `parent` (a feature's
  id or null) and `before` or `after`; the tool checks the move against the tree as it is (cycle, depth, siblings) and
  the person's `specs.document.edit`, and applying it (after the confirmation) moves the feature through the same code,
  so a tree changed since is 409 `tree_invalid` and the proposal stays open.
- **Audit and activity.** `specs.project_document.moved` (`project_id`, `kind: 'feature'`, `level`, `top`, `spread`:
  ids and numbers, never a name or title), which the project's event stream passes to every open page.
- **Limits.** The routes' rate limits (600 tree reads and 120 moves a minute a person, `docs/cloud/limits.md`); 5
  levels; a key of at most 64 characters (the column's check).

Tests: `src/specs/__tests__/feature-tree.test.ts` (the order, the arrangement with an orphan and a cycle, the keys a
move writes and when they spread), `feature-tree.integration.ts` (nesting, reordering and lifting; a move to where it
is; cycles, depth, siblings, 400s and 404s; two moves at once; a deleted parent; unread threads per person on a feature
and on its specs; rights per role and another organisation), `project-copy.integration.ts` (the copy keeps the
tree), `test/mcp-agent-writes.integration.ts` and `agent-chat/__tests__/chat.integration.ts` (`propose_move` of a
feature, and applying it), the matrix of `api.integration.ts` and `test/isolation-fixtures.ts`.

**The state of each rule (IMP-3, `src/specs/feature-rules.ts`, migration `0165_feature_rules.sql`).** Each line of a
feature's **Requirements** and **Behaviour and rules** is a rule with a row in `feature_rules`; a criterion of a spec says
in `spec_rule_changes` which rule it changes, replaces or removes. People read about it in
[docs/specs/features.md](../../docs/specs/features.md#live-planned-or-retired).

| Method and path | Route id | Action |
|---|---|---|
| `GET /documents/:documentId/rules` | `specs.featureRules.list` | `specs.document.read` |
| `GET /specs/:specId/rule-changes` | `specs.ruleChanges.list` | `specs.document.read` |
| `POST /specs/:specId/rule-changes` `{ criterionId, ruleId, action, reason? }` | `specs.ruleChanges.create` | `specs.document.edit` |
| `PATCH /specs/:specId/rule-changes/:changeId` `{ action?, reason?, status? }` | `specs.ruleChanges.update` | `specs.document.edit` |
| `DELETE /specs/:specId/rule-changes/:changeId` | `specs.ruleChanges.delete` (204) | `specs.document.edit` |

- **Reading the rules.** `syncFeatureRules` matches the lines to the rows after each revision (`onDocumentMaterialized`)
  and before any answer when the rows are behind (`spec_documents.rules_revision`): by the id the line begins with, by
  its words, then by likeness (`packages/spec-model/src/feature-rules.ts`), so a rule keeps its row while its words
  change. RUL-1 and the stories after it hang their data on these rows.
- **States.** `specRuleState` works out planned, in work, finished and canceled from the workflow and the work items at
  each read; no column holds one. A finished spec's change lands when the text of the feature has it
  (`landed_at`, and `live_since` or `retired_at` on the rule, with the spec's `finished_at`); `reopenRuleChanges` takes
  that back. The `features.finish` subscriber calls both.
- **The link follows its criterion**: `followRuleChangesInTx` (`src/specs/rule-change-rows.ts`) runs in
  `materializeInTx`, as the sources of TRC-1 do. A criterion that is gone keeps the link without words
  (`criterion_gone_at`), and it decides nothing once the spec is finished.
- **Agents.** A draft or refine of requirements reads the rules of the spec's features and may propose links
  (`proposeRuleChanges`, status `proposed`); the feature update of a finished spec gets the accepted ones
  (`changesForUpdate`), and `keepUnlinkedRules` puts back every other rule its answer changed. `feature-rules-agent.ts`
  tells coding agents and the chat which rules are only planned.
- **Limits, audit, switch.** 2,000 rules a feature, 200 links a spec (422 `limit_reached`, `rule_changes_per_spec`);
  `specs.rule_change.created|proposed|updated|deleted` (ids and codes, never a rule's words); kill switch
  `specs.rule_states`.

**Ids of rules and evidence from code (RUL-1, `src/specs/rule-ids.ts`, `src/specs/rule-evidence/`, migration
`0196_rule_evidence.sql`, `0212_rule_evidence_pushes.sql`).** What people read about it: [docs/specs/rule-evidence.md](../../docs/specs/rule-evidence.md).

| Method and path | Route id | Action |
|---|---|---|
| `POST /documents/:documentId/rule-ids` | `specs.ruleIds.create` | `specs.document.suggest` |
| `POST /documents/:documentId/sources/:sourceId/confirm` | `specs.sources.confirm` | `specs.document.edit` |
| `POST /documents/:documentId/sources/:sourceId/difference` `{ changedAt }` or `{ words }` | `specs.differences.fromSource` (QAL-2: the lines of code that a source names do something else than the text says; answers the number of the difference) | as `specs.sources.confirm` |
| `GET /documents/:documentId/code-files` | `specs.sources.codeFiles` | `specs.document.read` and a role on the project |

- **Ids.** `allocateRuleIds` gives the next numbers of a prefix under the lock of its row in `feature_rule_prefixes`;
  `noteRuleIds` raises the counters to ids people wrote, after each revision of a feature. Whatever an agent writes goes
  through `claimRuleIds`, `claimOrRenumber` (`mcp/tools/rule-ids.ts`) or, for a feature's whole text,
  `settledFeatureText`. The pure part is `packages/spec-model/src/feature-rule-ids.ts`.
- **Evidence** is a source of TRC-1 with the kind `code`; its lines are in `requirement_source_code`. `checkCodeSources`
  (`rule-evidence/check.ts`) reads each file once through `GitHostClient.readFileAt` (GitHub, GitLab, Azure DevOps and Bitbucket) within 8 s and
  answers the file's own lines or a `problem`; what a silent host leaves is `unchecked`, and the job
  `specs.evidence.check` (`rule-evidence/jobs.ts`, one per document and minute, 12 attempts) compares it later.
- **Rights.** Lines are read by whoever has a role on the project (`codeOf` in `rule-evidence/rows.ts`); naming one needs
  the repository connected to the project and, for an agent, the person's own access to it (BRN-4).
- **Pushes** (`rule-evidence/pushes.ts`, worker role). The subscriber `specs.rule_evidence.pushes` of the Git event bus
  queues `specs.evidence.push` (one per connection and commit, 12 attempts) for a push to a default branch. The job
  compares the commit each piece was last right at (`seen_commit_sha`) with the branch's head in one call per commit,
  reads only changed files that hold evidence, and lets the pure `followCode` (`follow.ts`) say where the lines are:
  `checked` at a new place, `changed` with the new lines in `now_*`, or `gone`. A forced push is worked out from the
  lists of files, and sets `commit_gone`. Each update names the state and commit it started from, so two pushes at once
  do not undo each other. Evidence that is written after a push but was read before it queues the same job for the next full minute
  (`followNamedCode` in `jobs.ts`; the last push is `repositories.head_commit`). Files are read without the numbers of a mainframe's cards (`codeFileLines` in `file-text.ts`, `cardCode` in
  `packages/shared/src/codebase-index/mainframe-code.ts`), here and wherever lines are kept or compared. What was said of rules whose lines only
  moved goes along (`rule-verdicts/moved.ts`).
- **Readers of it.** `touched.ts` finds evidence by file for `list_linked_documents` and for `linkedFilesOnly`;
  `coverage.ts` counts a document's linked files with evidence.
- **Logs** say counts and ids (`specs.rule_evidence.checked`, `specs.rule_evidence.followed`), never a path or a line. Kill switch
  `specs.rule_evidence`. Tests: `rule-evidence/__tests__/`, `feature-rules.integration.ts` (the feature update),
  `repo-sync/__tests__/sources-file.integration.ts`.

**Read, concluded, confirmed (RUL-2, `src/specs/rule-certainty.ts`, `src/specs/rule-confirmations.ts`, migrations
`0224_rule_certainty.sql`, `0225_rule_certainty_index.sql`).** What people read about it:
[docs/specs/rule-evidence.md](../../docs/specs/rule-evidence.md#read-concluded-or-confirmed).

| Method and path | Route id | Action |
|---|---|---|
| `PUT /documents/:documentId/rules/:ruleId/confirmation` | `specs.featureRules.confirm` | `specs.document.edit`, or on an approved document `specs.suggestion.decide` |
| `DELETE /documents/:documentId/rules/:ruleId/confirmation` | `specs.featureRules.unconfirm` | the same |

- **One place says the state.** `rulesOfFeature` and `certaintyOf` (`rule-certainty.ts`) work it out from the evidence, the
  conclusions and the confirmation; it is stored nowhere. The document, the Rules tab, the project's home
  (`markedRules`), `read_spec_document`, `get_code_coverage` and the drafting prompts read it there.
- **Of which words.** `wordingKey` is the hash of a rule's words where neither spaces nor case count. `feature_rules.text_key`
  is that of the words now; evidence and conclusions (`requirement_sources.wording_key`) and the confirmation
  (`confirmed_key`) have that of the words they were said of, and count only while both are equal. Evidence from before
  0224 gets the key of its rule's words the first time the rules are read (`keyOldEvidence`).
- **Only a person confirms.** The routes are `auth: 'session'`, `confirmRule` refuses every actor whose `source` is not
  `person`, and `states` of the agents' tools has no word for it.
- **In a repository** `sealConfirmation` signs each confirmation for the organisation, the feature's name and the words
  with the key of the unsubscribe links (`config.notifications`); `importConfirmations` takes over only what the seal shows was confirmed here, for the words the
  rule has, unless `unconfirmed_at` is later.
- **Events** `specs.rule.confirmed` (`imported` for one from an import), `specs.rule.unconfirmed`: ids only. Kill switch
  `specs.rule_certainty`. Tests: "RUL-2" in `rule-evidence/__tests__/rule-evidence.integration.ts`,
  `specs/__tests__/rule-confirmations.test.ts`, `specs/__tests__/feature-rules.integration.ts` and
  `repo-sync/__tests__/sources-file.integration.ts`.

**"Why?" beside a rule (DBR-3.2, `src/specs/rule-why/`, migrations `0265_rule_why.sql`, `0266_rule_why_index.sql`).** What
people read about it: [docs/specs/rule-evidence.md](../../docs/specs/rule-evidence.md#why-a-rule-is-as-it-is).

| Method and path | Route id | Action |
|---|---|---|
| `GET /documents/:documentId/rules/:ruleId/why` | `specs.ruleWhy.get` | `specs.document.read`, with a role on the project |
| `POST /documents/:documentId/rules/:ruleId/why` | `specs.ruleWhy.ask` (202) | `specs.document.suggest` |
| `POST /documents/:documentId/rules/:ruleId/why/source` | `specs.ruleWhy.keep` (201) | `specs.document.edit` |

- **The job** `explain_rule` (`kind.ts`) is the first with a `collect` step (`AgentJobRequestPlan.collect` in
  `agent-jobs/service.ts`): it runs once the agent workspace is up and before the turn, may ask the runner, and answers the prompt
  or the job's end. `collect.ts` asks `codeHistory:lines` of the runner, then the Git host through `pullRequestsOf` and
  `readIssue` of `GitHostClient` (GitHub with the permission set `change_reason`, GitLab with the project's token; an import has
  neither), and `tracker_items` for Jira keys; at most 45 seconds and 4 calls at once. A host that failed is not asked again, and
  the answer's `notRead` says so.
- **The prompt and the check of the answer** are `packages/spec-model/src/change-reason.ts`. A reason whose quote is not in the
  text it names becomes `no_reason` (`counts.refused` of the report). `withoutNames` takes the people out of the texts before
  the agent reads them, and out of its answer.
- **Stored** in `agent_jobs.result` with the ids of the repositories it was read from. Every read compares them with what the person
  can open (BRN-4, `personScopeCheck`); `jobJson` answers only the counts of such a report. There is no table of its own.
- **A kept reason** is a source of the kind `change` (`changeSource`, `attachSource` in `requirement-sources.ts`). Reading the
  sources of a document asks the Git host only when BRN-4 is on and there is such a source.
- **Logs** `specs.rule_why.host_silent` (warn): the repository's id and what was asked for. Kill switch `specs.rule_why`. Tests:
  `rule-why/__tests__/`, `repo-sync/__tests__/change-texts.test.ts`, `packages/spec-model/src/__tests__/change-reason.test.ts`.

**Rules sent to people who know them (RUL-3, `src/specs/rule-checks/`, migration `0233_rule_checks.sql`).** What people read
about it: [docs/specs/rule-checks.md](../../docs/specs/rule-checks.md). All paths are under `/spec-projects/:projectId/rule-checks`.

| Method and path | Route id | Action |
|---|---|---|
| `GET …` `?by=me\|everyone` | `specs.ruleChecks.progress` | `specs.document.edit` |
| `POST …` `{ areas, states, needed }` | `specs.ruleChecks.send` | `specs.document.edit` |
| `GET …/areas` | `specs.ruleChecks.areas` | `specs.document.edit` |
| `GET …/rules` `?show=&documentId=&personId=&cursor=&limit=` | `specs.ruleChecks.rules` | `specs.document.edit` |
| `POST …/pass-on` `{ from, to, documentId? }` | `specs.ruleChecks.passOn` | `specs.document.edit` |
| `GET …/mine` `?show=waiting\|answered&first=&cursor=&limit=` | `specs.ruleChecks.mine` | `specs.project.view` |
| `PUT …/:checkId/answer` | `specs.ruleChecks.answer` | `specs.document.suggest`, and the check is the caller's |

- **One row for a rule and a person** (`store.ts`, `ask`): sent again it adds nothing, unless the rule has other words since the
  answer or its confirmation was taken back. Whether a rule still waits is asked of the rule too: a confirmed one waits for
  nobody. `rule_check_answers` has every answer.
- **An answer** (`answerCheck`) names the words the person saw (409 `reworded`). A correction is `createWrittenSuggestion` on the
  words that differ (`correction.ts`), made before the answer is stored, with an id that follows from the answer, so a request
  that is repeated writes one; an answer that is not stored takes it back.
- **What the answers mean together** is `settle.ts`: enough say right and nobody not right confirms the rule through RUL-2
  (`writeConfirmation`); a contradiction makes an open point in a transaction of its own. An accepted correction confirms
  after the document's next revision (`followCorrections`, on `onDocumentMaterialized`).
- **Locks** go one way: the organisation's advisory lock of a send or hand-over, the document's row, the rule's, its checks' by id.
- **Leaving**: the kind `rule_check` of `src/handover/kinds/work.ts`.
- **Reminders** (`reminders.ts`, worker role): the hourly job `specs.rule_checks.remind`, after 5 and 10 working days.
- **Events** `specs.rule_check.sent|answered|passed_on|taken_back`: ids and counts. Kill switch `specs.rule_checks`. Tests:
  `rule-checks/__tests__/`.

**The same capability in several systems (RPO-16, `src/specs/comparisons/`, migration `0290_feature_comparisons.sql`).** What
people read about it: [docs/specs/compare-systems.md](../../docs/specs/compare-systems.md). All paths are under
`/api/v1/orgs/:orgId/feature-comparisons`, and each is a member's (`org.read`): a comparison is of several projects, so
`access.ts` asks for the person's role on every one of them. One that they may not read makes the answer 404; a change
takes `specs.document.edit` on at least one.

| Method and path | Route id |
|---|---|
| `GET …/candidates?projects=a,b` | `specs.comparisons.candidates` |
| `POST …/look` | `specs.comparisons.look` |
| `PUT …/pairs` | `specs.comparisons.answer` |
| `GET …`, `GET …/:comparisonId`, `GET …/:comparisonId/export.md` | `specs.comparisons.list`, `.get`, `.export` |
| `DELETE …/:comparisonId`, `DELETE …/:comparisonId/features/:documentId` | `specs.comparisons.delete`, `.removeFeature` |
| `POST …/:comparisonId/compare` | `specs.comparisons.compare` |

- **The look** (`look.ts`, job `specs.comparisons.look`) reads the features of the projects (`features.ts`), has the search's
  language model (LNG-1) read those whose text is new, and scores the pairs (`score.ts`, pure; `code-names.ts` finds names of
  tables and routes in evidence). Without the model it goes by words and names, and the answer says so. The unit tests score
  made-up systems with similarities that were measured with the real model (`__tests__/made-up-systems.ts`).
- **An answer** (`service.ts`): the same puts both features into one comparison, not the same is kept in
  `feature_pair_refusals`, and no look offers the pair again.
- **The table** (`compare.ts`, agent job `compare_features`): the agent gets rules and no file. `packages/spec-model/src/
  feature-comparison.ts` writes the prompt and reads the answer: a rule is in one row, two rules with different numbers are
  never "the same", and what was named by no row is listed. A cell without a rule is `not_found` or `not_compared`; no
  value means "the system does not do this". The words are read from the documents each time, so a rule that changed
  since says that it did.
- **Audit** `specs.feature_pair.answered`, `specs.feature_comparison.changed`: ids and counts. Kill switch
  `specs.compare_systems`. Tests: `comparisons/__tests__/`, `test/skill-harness/compare-systems.test.ts`.

**The forks of a product (RPO-15, `src/specs/product-forks/`, migration `0339_product_forks.sql`).** What people read about it:
[docs/specs/product-forks.md](../../docs/specs/product-forks.md). All paths are under
`/api/v1/orgs/:orgId/spec-projects/:projectId/forks`.

| Method and path | Route id | Action |
|---|---|---|
| `GET …`, `GET …/cells/:cellId` | `specs.forks.get`, `.cell` | `specs.document.read` |
| `PUT …` | `specs.forks.set` | `specs.repositories.manage` |
| `POST …/comparisons`, `…/comparisons/start`, `…/comparisons/:comparisonId/stop` | `specs.forks.compare`, `.start`, `.stop` | `specs.document.edit` |
| `POST …/cells/:cellId/suggestions` | `specs.forks.suggest` | `specs.document.suggest` |

- **The look** (`look.ts`, job `specs.forks.look`, one fork of a project at a time) costs nothing. `history.ts` reads both histories
  page by page (`GitHostClient.historyPage`) until a commit is in both. `files.ts` (pure) follows each file from that commit to both
  sides, which says who changed it, and sorts the pairs by feature and folder. `cells.ts` reads those that differ and takes out what
  only looks different, with the comparison of RUL-7 (`feature-rechecks/differences.ts`).
- **The reading** (`reading.ts`, job `specs.forks.read`, agent job `fork_difference`) takes three cells at a time. The code is read from
  both hosts again while the prompt is made, and secrets are taken out. `packages/spec-model/src/fork-differences.ts` writes the
  prompt and reads the answer; lines that the prompt did not show are not kept. A cell with the same `digest` in the next comparison
  takes over what was said, so only what changed costs again.
- **The variants** (`variants.ts`): one difference becomes suggestions in the feature through `suggestDifferences` of SCP-10. The id
  of the suggestion is kept with the finding, so the page says what became of it.
- **Left out elsewhere**: a fork is not the project's own code for the coverage, the list of new code and recovery runs
  (`forkOf` of `design-docs/code-rules.ts`).
- **Audit** `specs.product_fork.changed`: ids, codes and counts. Kill switch `specs.product_forks`. Tests: `product-forks/__tests__/`
  (the made-up product with three forks is `test/fakes/product-forks.ts`), `test/skill-harness/compare-forks.test.ts`.

**What changed since the rules were read (RUL-7, `src/specs/feature-rechecks/`, migration `0282_feature_rechecks.sql`).** What
people read about it: [docs/specs/feature-rechecks.md](../../docs/specs/feature-rechecks.md). All paths are under
`/spec-projects/:projectId/feature-rechecks`.

| Method and path | Route id | Action |
|---|---|---|
| `GET …` | `specs.rechecks.latest` | `specs.document.read` |
| `POST …` | `specs.rechecks.create` | `specs.document.edit` |
| `POST …/:recheckId/start`, `/stop` | `specs.rechecks.start`, `.stop` | `specs.document.edit` |
| `POST …/:recheckId/features/:documentId/settle` | `specs.rechecks.settle` | `specs.document.edit` |
| `POST …/:recheckId/features/:documentId/take-lines` | `specs.rechecks.takeLines` | `specs.document.edit` |

- **From where** (`commits.ts`): `feature_code_commits` has a commit for each feature and repository. A push keeps the first one
  before it moves the evidence on (`rememberFirstCommits` in `rule-evidence/pushes.ts`); after that only a look, a reading or a
  person moves it.
- **The look** (`look.ts`, job `specs.recheck.look`) reads the lists of files at both commits, brings the evidence up to now
  (`followEvidence`), pairs the files (`feature-files.ts`) and takes out what only moved or is written differently
  (`differences.ts`); both of these are pure. No agent, and only names of files are stored.
- **The reading** (`reading.ts`, job `specs.recheck.read`) has at most three agent jobs of the kind `feature_recheck` at a time,
  as the person who started it. The prompt reads the difference from the host again. A refusal of one feature marks that
  feature, one of the organisation or the person stops the run.
- **What it found** (`findings.ts`) is one suggestion for each rule, with its lines as evidence. For a confirmed rule
  `rule-checks/store.ts` `propose` puts it into the queue of who confirmed it.
- **Events** `specs.feature_recheck.changed`: ids, counts and what happened. Kill switch `specs.feature_rechecks`. Tests:
  `feature-rechecks/__tests__/`.

**A second look at the code of a feature (RUL-6, `src/specs/second-look/`, migration `0288_second_look_index.sql`).** What people
read about it: [docs/specs/second-look.md](../../docs/specs/second-look.md). All paths are under `/documents/:documentId/second-look`.

| Method and path | Route id | Action |
|---|---|---|
| `GET …` | `specs.secondLook.get` | `specs.document.read`, with a role on the project |
| `POST …` | `specs.secondLook.start` | `specs.document.suggest` |
| `POST …/take` | `specs.secondLook.take` | `specs.document.suggest` |

- **The reading** is the agent job `feature_second_look` (`kind.ts`), one for a document at a time, as the person who started it. The
  prompt (`packages/spec-model/src/second-look.ts`) names files to begin with (`places.ts`) and not that there are rules. The
  answer's lines are compared with the files before anything is kept.
- **The result** is the job's report (`agent_jobs.result`, cleared after 90 days): pairs of rules from `compareRules`
  (`packages/spec-model/src/rule-comparison.ts`). The job routes answer its counts only, for the report can hold what a person
  may not have the agent read (BRN-4); `service.ts` reads it after that check.
- **Taking over** claims the pairs under the job's row lock, then writes suggestions with `feature-rechecks/findings.ts`
  `writeFindings`. A contradiction with a confirmed rule becomes a proposed open point at once (`points.ts`).
- Kill switch `specs.second_look`. Tests: `second-look/__tests__/`, `packages/spec-model/src/__tests__/rule-comparison.test.ts`.

**Questions to a person who knows the work (RUL-5, `src/specs/expert-interviews/`, migration `0306_expert_interviews.sql`).** What
people read about it: [docs/specs/expert-interviews.md](../../docs/specs/expert-interviews.md). Below `/spec-projects/:projectId`:

| Method and path | Route id | Action |
|---|---|---|
| `GET /expert-interviews` | `specs.expertInterviews.list` | `specs.document.edit` |
| `POST /expert-interviews` | `specs.expertInterviews.start` | `specs.document.edit` |
| `GET /expert-interviews/:interviewId` | `specs.expertInterviews.get` | `specs.document.edit` |
| `PUT /expert-interviews/:interviewId/questions` | `specs.expertInterviews.write` | `specs.document.edit` |
| `POST /expert-interviews/:interviewId/state` | `specs.expertInterviews.state` | `specs.document.edit` |
| `POST /expert-interviews/:interviewId/read` | `specs.expertInterviews.read` | `specs.document.edit` |
| `POST /expert-interviews/:interviewId/questions/:questionId/pass` | `specs.expertInterviews.pass` | `specs.document.edit` |
| `POST /expert-interviews/:interviewId/statements/:statementId/place` | `specs.expertInterviews.place` | `specs.document.edit` |
| `GET /expert-questions` | `specs.expertQuestions.mine` | `specs.project.view` |
| `PUT /expert-questions/:questionId` | `specs.expertQuestions.answer` | `specs.document.suggest`, one's own only |
| `PUT /expert-questions/statements/:statementId` | `specs.expertQuestions.decide` | `specs.document.suggest`, one's own only |

- **The agent** has two kinds of job, which only this module creates: `expert_questions` (gaps of `gaps.ts`, the knowledge search,
  the checkout) and `expert_answers` (no files, no tools). `parseExpertAnswers` (`packages/spec-model/src/expert-interview.ts`) keeps a
  sentence only when it rests on words of the answer and has no number that nobody said. One job works on an interview at a time;
  an answer that comes meanwhile is read by the next one (`onInterviewJobFinished`).
- **What becomes of a sentence** (`carry.ts`): a suggestion with the source `statement`, a rule that looks wrong
  (`rule-checks/code-wrong.ts` `pointAgainstCode`), a confirmation or a source, in the person's name. The suggestion's id is the
  sentence's, so that a second try makes none. Once it is accepted, `followStatements` confirms the rule.
- **Events** `specs.expert_interview.*`: ids and counts, never a question or an answer. Kill switch `specs.expert_interviews`. Tests:
  `expert-interviews/__tests__/`, `packages/spec-model/src/__tests__/expert-interview.test.ts`,
  `test/skill-harness/expert-interview.test.ts`.

**All old specs of a folder or a source, compared with today's documents (RUL-9, `src/specs/old-specs/`, migration
`0336_old_specs.sql`).** What people read about it: [docs/specs/old-specs.md](../../docs/specs/old-specs.md). All paths are under
`/spec-projects/:projectId/old-specs`.

| Method and path | Route id | Action |
|---|---|---|
| `GET …` | `specs.oldSpecs.list` | `specs.document.read` |
| `POST …` | `specs.oldSpecs.create` | `specs.document.edit` |
| `GET …/:planId`, `…/:planId/findings` | `specs.oldSpecs.get`, `.findings` | `specs.document.read` |
| `POST …/:planId/start`, `/stop` | `specs.oldSpecs.start`, `.stop` | `specs.document.edit` |
| `DELETE …/:planId` | `specs.oldSpecs.delete` | `specs.document.edit` |
| `GET …/:planId/differences` | `specs.oldSpecs.differences` | `specs.document.read` |
| `POST …/:planId/decisions` | `specs.oldSpecs.decide` | `specs.document.edit` |
| `GET /old-specs-of/rules/:ruleId`, `/old-specs-of/files/:fileId` (under the project) | `specs.oldSpecs.ofRule`, `.ofFile` | `specs.document.read` |

- **Which files** (`sort.ts`, pure; `store.ts` `filesNow`): the folder with those in it, or the source, as far as the person may read.
  Files without a text are left out; of near-copies (`knowledge_similar_files`) the newest is read whole and of the others only the
  paragraphs it does not have (`ownParagraphs` in `packages/spec-model/src/old-specs.ts`), or nothing.
- **The runs** (`work.ts`, job `specs.old_specs.work`): one agent job at a time, as the person who started the plan, with up to ten
  files. The job looks at the plan when it starts, when a run ended (`old_specs.job_finished`), when a file of it has a new version
  (`onTextChanged` of `knowledge/version-texts.ts`), and every 15 minutes while it waits for the day's limit, or some of what it found
  for room for open points. Budget, pauses and tries are those of a long recovery run; its tables are its own, since that one is about areas of code.
- **The agent job** `compare_old_specs` (`kind.ts`): the old texts are in the prompt, today's documents are read with the Specs
  tools, the code in a checkout of the first repository. A statement, a passage or lines of code that are not where the answer says
  do not count.
- **Open points** (`points.ts`): `behaviour` for a rule of a feature, else `contradiction`. The same statement of near-copies, and
  another old spec about the same passage, are more sources of one point (`addSide` in `open-points/service.ts`).
- **The other direction** (OLD-4): once all files are compared, the agent job `find_rules_in_old_specs` (`rules-kind.ts`) looks for the
  rules of the code in them, 30 a run. `sort-rules.ts` (pure) says which are left, `rules.ts` keeps them in `old_spec_rules`. Only rules
  with lines of code count, and none whose lines are all technical (OLD-2). Kill switch `specs.old_specs_from_code`.
- **The differences** (`differences.ts`): one list, read once, from which the bars, the lists and the numbers of "Old system" come. The rows
  are read as the platform and everything of an old file as the person: who may not read the file sees the kind and today's side only.
  `packages/spec-model/src/old-spec-kinds.ts` says when two amounts are the same in other units, and of which kind a difference is.
- **What a person says of them** (`decide.ts`): a row in `old_spec_decisions`, known again by the sentences of both sides (`known.ts`,
  pure), and the open point decided with it. "The handbook is right" files a bug; an expert gets the rule in their queue, or an open
  point. All or nothing.
- **Events** `specs.old_specs.changed`: ids, counts and codes. Kill switch `specs.old_specs`. Tests: `old-specs/__tests__/`,
  `packages/spec-model/src/__tests__/{old-specs,old-spec-kinds,old-spec-rules}.test.ts`.

**Why the rules are as they are (SOU-5, `src/specs/rule-reasons/`, migration `0655_rule_reasons.sql`).** What people read about it:
[docs/specs/rule-evidence.md](../../docs/specs/rule-evidence.md#why-the-rules-are-as-they-are). All paths are under `/spec-projects/:projectId/rule-reasons`.

| Method and path | Route id | Action |
|---|---|---|
| `GET …` | `specs.ruleReasons.get` | `specs.document.read` |
| `GET …/rules`, `…/rules/:ruleId`, `…/wishes`, `…/report.xlsx` | `specs.ruleReasons.rules`, `.rule`, `.wishes`, `.report` | `specs.document.read` |
| `POST …/compare`, `/stop` | `specs.ruleReasons.compare`, `.stop` | `specs.document.edit` |
| `POST …/decisions` | `specs.ruleReasons.decide` | `specs.document.edit` |

- **What is read** (`gather.ts`, job `specs.rule_reasons.gather`): the copied tickets, the entries of files of Knowledge (`packages/spec-model/src/change-requests.ts`), the merged
  work with its pull requests, and which commits wrote the lines of each rule. Part by part, each written with where the next one begins; the second time from where it was.
- **Near each other** (`rank.ts`, `packages/spec-model/src/rule-reasons.ts`): at most five for each rule, without a model. Only what is new waits for an agent.
- **The agent** (`work.ts`, job `specs.rule_reasons.work`; `kind.ts`, agent jobs `match_tickets`): up to 20 rules a job on the model that sorts, up to six jobs at once and one place of the
  organisation's left free. What an answer may say is checked in `packages/spec-model/src/rule-reasons-prompt.ts`.
- **What people say** (`service.ts`): `decideReasons` keeps it and writes or takes away the source of the rule. With `seen`, the second of two people is told (409 `decided_meanwhile`).
- **Who sees what** (`read.ts`): `hiddenFrom` leaves out closed files and repositories, also from the numbers.
- **For agents** (`agent.ts`): the brief section `sou-5.rule-reasons`, "Why these rules are as they are". `read.ts`'s `bestReasons` gives it, the connections (`connections/links.ts`) and the Excel of
  the rules (`old-system-files/collect.ts`) what fits a rule with 80 or more, or what a person kept.
- **To try it out**: `scripts/seed-rule-reasons.ts` writes a comparison into a project of a database on this machine, without an agent. With a real model:
  [bench/rule-reasons](bench/rule-reasons/README.md).
- **What is new** (`follow.ts`, job `specs.rule_reasons.follow`, every 15 minutes, system task `rule_reasons.follow`): at most once an hour for a project.
- **Events** `specs.rule_reasons.changed`: counts and codes. Switch `specs.full_depth`. Tests: `rule-reasons/__tests__/`, `packages/spec-model/src/__tests__/rule-reasons*.test.ts`.

**The work that is already done (PAS-1 and PAS-2, `src/specs/past-work/`, migrations `0585_past_work.sql`, `0598_past_work_taken_over.sql`, `0599_past_work_taken_over_indexes.sql`, `0668_past_work_again_days.sql`).**
What people read about it: [docs/specs/work-items.md](../../docs/specs/work-items.md#the-work-that-is-already-done). All paths are under
`/spec-projects/:projectId/past-work`.

| Method and path | Route id | Action |
|---|---|---|
| `GET …` | `specs.pastWork.get` | `specs.document.read` |
| `GET …/items`, `…/items/:itemId`, `…/left-out`, `…/years` | `specs.pastWork.items`, `.item`, `.leftOut`, `.years` | `specs.document.read` |
| `POST …/start`, `/stop` | `specs.pastWork.start`, `.stop` | `specs.document.edit` |
| `DELETE …` | `specs.pastWork.delete` | `specs.document.edit` |
| `POST …/corrections` | `specs.pastWork.correct` | `specs.workItem.write` |
| `POST …/take-over`, `/take-back` | `specs.pastWork.takeOver`, `.takeBack` | `specs.workItem.write`; `changedToo` also `specs.workItem.delete` |
| `GET …/left-to-build` | `specs.pastWork.leftToBuild` | `specs.document.read` |
| `POST …/left-to-build` | `specs.pastWork.makeItems` | `specs.workItem.write` |

- **The repositories** (`collect.ts`, job `specs.past_work.collect`, one repository): `codeHistory:merged` of the project's agent machine, part
  by part ([docs/cloud/code-history.md](../../docs/cloud/code-history.md#what-was-merged)), then the host's list of merged pull requests (`requests.ts`). Every part is
  written with where the next one begins, so a try that breaks off loses one part. A host that may not list them costs the links to the pull requests and nothing else.
- **One piece of work** (`joining.ts`, `join.ts`, `left-out.ts`): when every repository is read or failed, what belongs together is joined and what
  is not told gets its reason, without an agent.
- **The work** (`work.ts`, job `specs.past_work.work`): agent jobs `read_past_work` (`kind.ts`, prompts in `packages/spec-model/src/past-work.ts`): `read` says what
  up to 120 pieces were, `gather` puts a long list together, `phases` names the times. It looks when a repository was read, when a job ended
  (`past_work.job_finished`), and every 15 minutes while it waits for the day's limit. What no agent says anything about in three tries keeps its own title.
- **Who sees what** (`reads.ts`): an item with a source in a repository that the person may not open is in no answer and in no number.
- **Corrections** (`correct.ts`): one transaction each, with the `version` of every item and phase that the person saw (409 `changed` with the names). A later reading
  changes nothing that a person corrected, took out or took over (`store.ts`: `dropEmptyItems`, `renameFeatures`, `itemsOfTickets`).
- **Taken over and back** (`taking-over.ts`): one transaction with a few statements for each thousand items, under the project's lock. It writes one entry about all of them and none of
  single items, which notifications, automations, webhooks and trackers follow; the search index follows the one entry (`search/index.ts`). `CHANGED` says what counts as
  touched by somebody. Whoever adds something that hangs on a work item adds it there.
- **What is left to build** (`left-to-build.ts`, `requirements.ts`): criteria without code, from the evidence of the rules.
- **For agents** (`agent.ts`): the section "Earlier work on this feature" of a brief, and `doneBefore` in `search_specs`.
- **To try it out**: `scripts/seed-past-work.ts` writes the past of a made-up shop into a project of a database on this machine.
- **Events** `specs.past_work.changed`: counts and codes. Switch `specs.full_depth`. Tests: `past-work/__tests__/`, `packages/spec-model/src/__tests__/past-work.test.ts`.

**The code of an old system, sorted into business and technical (OLD-2, `src/specs/code-sorts/`, migration `0432_code_sorts.sql`).**
What people read about it: [docs/specs/business-or-technical.md](../../docs/specs/business-or-technical.md). All paths are under
`/spec-projects/:projectId/code-sorts`.

| Method and path | Route id | Action |
|---|---|---|
| `GET …` | `specs.codeSorts.list` | `specs.document.read` |
| `POST …` | `specs.codeSorts.create` | `specs.document.edit` |
| `GET …/:sortId`, `…/:sortId/pieces`, `…/:sortId/pieces/:pieceId` | `specs.codeSorts.get`, `.pieces`, `.piece` | `specs.document.read` |
| `POST …/:sortId/decisions`, `/start`, `/stop` | `specs.codeSorts.decide`, `.start`, `.stop` | `specs.document.edit` |
| `DELETE …/:sortId` | `specs.codeSorts.delete` | `specs.document.edit` |

- **The pieces** (`read.ts`, job `specs.code_sorts.read`, one repository): `codePieces` of
  `packages/shared/src/codebase-index/code-pieces.ts` cuts the files of the head, one read each. A file is read again when its blob is
  another one, and a piece that says the same (`words_hash`) keeps its row. It runs when a sorting is made or started, and after a push
  (`pushes.ts`). Where a file goes, its pieces stay without one until the reading ends, so that code which moved finds what is known of it.
- **The work** (`work.ts`, job `specs.code_sorts.work`): starts agent jobs until as many run as the organisation allows but one. It looks
  when a sorting starts, when a reading or a job ended (`code_sorts.job_finished`), and every 15 minutes while it waits for the
  day's limit. Pauses and tries are those of a long recovery run.
- **The agent job** `sort_code` (`kind.ts`): the code of up to 30 pieces is in the prompt, read from the host outside of a transaction;
  no tools, no checkout. `packages/spec-model/src/code-kinds.ts` has the three prompts and says when two or three agents settle a
  piece. The prompts of the first two say nothing of each other; `code-sorts.integration.ts` reads them.
- **Events** `specs.code_sort.changed`: ids, counts and codes. Kill switch `specs.code_sorts`. Tests: `code-sorts/__tests__/`,
  `packages/spec-model/src/__tests__/code-kinds.test.ts`, `packages/shared/src/codebase-index/__tests__/code-pieces.test.ts`; how well
  real models do it: `bench/old-systems/`.

**Each rule checked against its code (OLD-3, `src/specs/rule-verdicts/`, migration `0450_rule_verdicts.sql`).** What people read about
it: [docs/specs/rule-verdicts.md](../../docs/specs/rule-verdicts.md). It is a part of the long recovery runs, whose routes make, start and
stop a run of the kind `check`, too.

| Method and path | Route id | Action |
|---|---|---|
| `GET /spec-projects/:projectId/recovery-runs/:runId/rules` | `specs.ruleVerdicts.list` | `specs.document.read` |
| `GET …/rules/:verdictId/code` | `specs.ruleVerdicts.code` | `specs.document.read` |
| `POST …/rules/:verdictId/decision` | `specs.ruleVerdicts.decide` | `specs.document.edit` |

- **How a rule goes on** is pure, in `packages/spec-model/src/rule-verdicts.ts`, with the prompts and how an answer is read; `course.ts` puts
  it into rows. `collect.ts` takes the rules of proposals and of the project, `code.ts` reads what a rule is shown with
  (`packages/shared/src/codebase-index/code-around.ts`), and `place.ts` brings the outcome into the proposal, a suggestion or an open point.
- **The work** (`work.ts`) is called by each look at a run (`recovery/work.ts`) and starts agent jobs of the kinds `check_rules` and
  `rewrite_rules` (`kind.ts`): the rules and their code are in the prompt, no tools, no checkout. They count in the run's budget and in the
  day of the long runs, not in the day of the agent jobs.
- **Nothing is read twice:** a rule is known by its words and by a digest of its files and what its lines say (`evidence.ts`). A push that
  only moves the lines moves the digest too, also that of a graded rule and of a decided point (`moved.ts`). `marks.ts` tells the
  documents and the pages what was said last.
- **Words for code that is gone are taken back** (`take-back.ts`): a push that changes the lines of a rule queues `specs.rule_verdicts.code_changed`
  (5 attempts) where words of an agent wait. It withdraws their suggestions, as `place.ts` does before it writes newer ones for the same rule. The rule is
  then `skipped`, `code_changed`.
- Kill switch `specs.rule_verdicts`. Tests: `rule-verdicts/__tests__/`, `packages/spec-model/src/__tests__/rule-verdicts.test.ts`,
  `packages/shared/src/codebase-index/__tests__/code-around.test.ts`.

**A sample of the rules, graded by experts (OLD-5, `src/specs/rule-samples/`, migration `0487_rule_samples.sql`).** What people read about it:
[docs/specs/rule-checks.md](../../docs/specs/rule-checks.md#how-sure-can-we-be). All paths are under `/spec-projects/:projectId/rule-samples`.

| Method and path | Route id | Action |
|---|---|---|
| `GET …?system=&sample=` | `specs.ruleSamples.get` | `specs.document.read` |
| `GET …/plan?system=&share=&within=` | `specs.ruleSamples.plan` | `specs.document.edit` |
| `POST …` | `specs.ruleSamples.create` | `specs.document.edit` |
| `PATCH …/:sampleId` | `specs.ruleSamples.update` | `specs.document.edit` |
| `POST …/:sampleId/next` | `specs.ruleSamples.next` | `specs.document.suggest`, and asked to grade |
| `POST …/:sampleId/rules/:ruleId/grade` | `specs.ruleSamples.grade` | the same, and the rule was given to the caller |
| `GET …/:sampleId/rules?show=` | `specs.ruleSamples.rules` | `specs.document.read`; answers of others only with `specs.document.edit` |
| `GET …/:sampleId/workbook?rules=&code=&language=` | `specs.ruleSamples.workbook` | `specs.document.suggest` |
| `GET …/:sampleId/files` | `specs.ruleSamples.files` | `specs.document.edit` |
| `POST …/:sampleId/files?name=&expert=` | `specs.ruleSamples.bringFile` | `specs.document.edit`; the body is the file |
| `GET …/:sampleId/files/:fileId?show=` | `specs.ruleSamples.file` | `specs.document.edit` |
| `PATCH …/:sampleId/files/:fileId` | `specs.ruleSamples.decideFile` | `specs.document.edit` |
| `POST …/:sampleId/files/:fileId/take` | `specs.ruleSamples.takeFile` | `specs.document.edit` |
| `POST …/:sampleId/files/:fileId/take-back` | `specs.ruleSamples.takeFileBack` | `specs.document.edit` |
| `DELETE …/:sampleId/files/:fileId` | `specs.ruleSamples.dropFile` | `specs.document.edit` |

- **The draw and the figure** are pure, in `packages/spec-model/src/rule-samples.ts`; `draw.ts` gives it the rules and the ranks (a digest of seed and rule).
  `turn.ts` is pure too: who gets which rule, and when it is enough. `store.ts` has the rows; whoever changes a sample holds its row.
- **What a grade does** in the project is the answer to a check of the rule (`rule-checks/service.ts`), in transactions of its own after the grade is
  kept, and only while the rule has the words of the draw.
- **Verdicts in Excel** (EAS-6, `verdict-files/`, migrations `0674_verdict_files.sql` and `0675_verdict_files_indexes.sql`,
  [docs/specs/rule-checks.md](../../docs/specs/rule-checks.md#verdicts-in-excel)): `send.ts` writes the table, `read-file.ts` reads one that came back,
  `place.ts` (pure) says what each row means, `look.ts` what would become of it, `files.ts` takes it over and back, and `effects.ts` does at the rules what it asks for.
- **Events** `specs.rule_sample.changed`: ids, counts and codes. Kill switch `specs.rule_samples`. Tests: `rule-samples/__tests__/`,
  `packages/spec-model/src/__tests__/rule-samples.test.ts` (1,000 simulated samples).

**One word instead of another in all rules (OLD-6, `src/specs/word-changes/`, migration `0499_word_changes.sql`).** What people read about it:
[docs/specs/terms.md](../../docs/specs/terms.md#change-a-word-everywhere). All paths are under `/spec-projects/:projectId/word-changes`.

| Method and path | Route id | Action |
|---|---|---|
| `GET …` | `specs.wordChanges.list` | `specs.document.read` |
| `POST …/look` | `specs.wordChanges.look` | `specs.document.read`; stores nothing; what it may cost only for who may start agents |
| `POST …` | `specs.wordChanges.create` | `specs.document.edit`; makes the trial of ten |
| `GET …/:changeId` | `specs.wordChanges.get` | `specs.document.read` |
| `GET …/:changeId/texts?kind=&show=&cursor=` | `specs.wordChanges.texts` | `specs.document.read` |
| `POST …/:changeId/make` | `specs.wordChanges.make` | `specs.document.edit`; with `budgetUsd` when agents are asked |
| `POST …/:changeId/put` | `specs.wordChanges.put` | `specs.document.edit` |
| `POST …/:changeId/follow` | `specs.wordChanges.follow` | `specs.document.edit`; the names, or the test cases (only with the caller's `tests.write`) |
| `POST …/:changeId/decide` | `specs.wordChanges.decide` | `specs.document.edit` |
| `POST …/:changeId/stop`, `…/back` | `specs.wordChanges.stop`, `.back` | `specs.document.edit`, also while the switch is off |

- **Which words change** is pure, in `packages/spec-model/src/word-changes.ts` (`wordExchange`, on the forms of `terms.ts`): never a word in a word, in a
  quotation, in code or in a name in braces. The prompts and what counts as an answer are in `word-changes-prompt.ts`.
- `look.ts` collects the texts, for the preview and for the change alike. `work.ts` starts the agents (`kind.ts` reads their answers, `course.ts` says
  what an answer makes of a text, `estimate.ts` what the rest costs). Until a person presses, nothing is in a document.
- `put.ts` writes, as the person who pressed, one document after the other, and only over words that still are what they were (`document.ts`). A
  confirmed rule gets a suggestion. `moved.ts` carries over what was said of a rule when only a word is another one; `terms.ts` keeps the list of terms.
- **Events** `specs.word_change.changed`: ids, counts and codes, never a word. Kill switch `specs.word_changes`. Tests: `word-changes/__tests__/`,
  `packages/spec-model/src/__tests__/word-changes.test.ts`.

**A changed value is changed everywhere (SOU-3, `src/specs/value-changes/`, migration `0594_value_changes.sql`).** What people read about it:
[docs/specs/value-changes.md](../../docs/specs/value-changes.md). All paths are under `/spec-projects/:projectId/value-changes`; a session only, no token.

| Method and path | Route id | Action |
|---|---|---|
| `GET …?documentId=` | `specs.valueChanges.list` | `specs.document.read` |
| `GET …/:changeId` | `specs.valueChanges.get` | `specs.document.read` |
| `POST …/:changeId/change` | `specs.valueChanges.change` | `specs.document.suggest`; each place by the rights that the person has there |
| `POST …/:changeId/flag` | `specs.valueChanges.flag` | `specs.document.comment` |
| `POST …/:changeId/other` | `specs.valueChanges.other` | `specs.document.suggest` |
| `POST …/:changeId/back` | `specs.valueChanges.back` | `specs.document.suggest`, also while the switch is off |
| `POST …/:changeId/item` | `specs.valueChanges.item` | `specs.workItem.write` |

- **What is the same value** is pure, in `packages/spec-model`: `written-values.ts` reads the values of a sentence (`valuesIn`, `valueKey`), `value-places.ts` says
  where else a value, a name or a rule stands (`placesOfValue`), `written-as.ts` what it says there afterwards (`writtenAs`), `what-changed.ts` what is another one
  between two texts of a page (`whatChanged`), and `value-meaning.ts` holds the prompt of the agent. Take these and no second reading of numbers.
- `notice.ts` keeps the text of a page before its change, in the transaction that writes the new one. `look.ts` compares the two when nobody types any more (4
  seconds; at once after an accepted suggestion), finds out who decided it, and collects the places (`find.ts`). `work.ts` starts the agent (`kind.ts`), then the
  code is looked through. `put.ts` writes, as the person who pressed, one page after the other, only where the words still are what they were (`document.ts`), and
  as a suggestion or a comment where that person may do no more.
- `for-agent.ts`: `suggest_spec_change` tells an agent that suggests another value where else the old one stands, as far as its person may open it. The
  comparison of a requirement with the code (`spec-model/differences.ts`) reads the values of a document with `valuesIn`, too.
- **Events** `specs.value_change.changed`: ids, counts and codes, never a value or a sentence. Switch `specs.full_depth`. Tests: `value-changes/__tests__/`,
  `packages/spec-model/src/__tests__/{written-values,written-days,written-numbers,value-places,what-changed,value-meaning}.test.ts`.

**What to do in other systems (NXT-1, `src/specs/outside-actions/`, migration `0706_outside_actions.sql`).** What people read about it:
[docs/specs/outside-actions.md](../../docs/specs/outside-actions.md). A session only: no token and no agent says yes. The first paths are under
`/spec-projects/:projectId/outside-actions`, the last ones under the organisation.

| Method and path | Route id | Action |
|---|---|---|
| `GET …?before=` | `specs.outsideActions.lists` | `specs.document.read` |
| `POST …` | `specs.outsideActions.look` | `specs.workItem.write` (201); an agent looks |
| `GET …/:listId` | `specs.outsideActions.get` | `specs.document.read` |
| `POST …/:listId/approve` | `specs.outsideActions.approve` | `specs.workItem.write`; each entry with the version and the digest that were shown, and an account of one's own there |
| `POST …/:listId/leave-out` | `specs.outsideActions.leaveOut` | `specs.workItem.write` |
| `PUT …/:listId/entries/:entryId` | `specs.outsideActions.change` | `specs.workItem.write` |
| `POST …/:listId/entries/:entryId/again`, `…/back` | `specs.outsideActions.again`, `.back` | `specs.workItem.write` |
| `GET`, `PUT /outside-action-kinds` | `specs.outsideActionKinds.get`, `.set` | `org.read`; to change them `knowledge.connect` |
| `GET /outside-action-accounts`, `PUT`, `DELETE …/:connectionId` | `specs.outsideActionAccounts.list`, `.set`, `.remove` | `org.read`; one's own only |

- **What is sent is what was seen.** `packages/spec-model/src/outside-text.ts` makes the text that is shown, stored and sent from one place: no hidden signs, and each sign escaped
  for the system that it goes to. `digestOf` (`content.ts`) is over the kind, the target and the content; an approval names it.
- **Once.** `do.ts` notes `attempt_at` in a transaction of its own before it calls the other system. After that the entry is never sent again for the same yes: when the answer is
  lost, `there.ts` looks for what was made (after 90 seconds, 3 and 10 minutes). A yes counts for 15 minutes.
- **Whose account.** `accounts.ts` keeps a person's token with the organisation's key and asks the other system whose it is. The connection's own token only reads.
- **What the agent gets** is in `material.ts` and `places.ts`, all as the person who asks; the prompt and what counts as an answer are in `packages/spec-model/src/outside-actions.ts`.
  It has no tools. Its answer names a place only by a number that it was given.
- **A new kind** needs its line in `OUTSIDE_ACTION_KINDS`, its doing, its looking (`there.ts`) and, where the system can, its way back, and its words in the web app.
- **Events** `specs.outside_actions.*`: ids, kinds, counts and codes, never a word. Switch `specs.outside_actions`. Tests: `outside-actions/__tests__/` (one with 500 made-up courses and
  attacks), `src/trackers/send/`, `packages/spec-model/src/__tests__/outside-*.test.ts`.

**What an old system does, published (OLD-7, `src/specs/old-system-files/`, migration `0506_old_system_files.sql`).** What people read about it:
[docs/specs/publish-old-system.md](../../docs/specs/publish-old-system.md). All paths are under `/spec-projects/:projectId/old-systems/:systemId/publications`.

| Method and path | Route id | Action |
|---|---|---|
| `GET …` | `specs.oldSystemFiles.list` | `specs.document.read` |
| `POST …/now` | `specs.oldSystemFiles.now` | `specs.document.read`; counts, stores nothing |
| `POST …` | `specs.oldSystemFiles.publish` | `specs.document.read` (202); the same choice of the same rights asked for meanwhile is the same one |
| `PUT …/names` | `specs.oldSystemFiles.names` | `specs.project.manage` |
| `GET …/:publicationId`, `…/changes` | `specs.oldSystemFiles.get`, `.changes` | `specs.document.read` |
| `GET …/:publicationId/files/:form` | `specs.oldSystemFiles.download` | `specs.document.read` (302); only for who may open all that is in it |

- **One content, four forms.** `collect.ts` reads everything once, with the rights of the person who asked. `form.ts` is the described form of it, and the
  JSON file is that. `sheets.ts` and `excel.ts` write the workbook, `pages.ts` the pages, `pdf.ts` the PDF, each pure and from the content alone, in a program
  of its own (`writer.ts`) so that a large system does not stop the service. `docs/specs/publish-old-system.schema.json` is made from `form.ts`; `files.test.ts` compares them.
- **The same content is the same file.** `compare.ts` works out the check number of the content and what is different from the publishing before with the same choice. Of
  that one only digests are kept. A publishing with a known number takes the time of the first one, so that its bytes are the same.
- **The job** (`work.ts`) writes the files to the object storage, then the rows, in one transaction: a run that stops leaves no file. Files go after 30 days, and with a
  handbook that they quote (`dropFilesQuoting`, called where knowledge is removed).
- **Events** `specs.old_system_files.changed`; notifications `specs.old_system_files.ready` and `.failed`. Kill switch `specs.old_system_files`: what is made can still be
  downloaded. Tests: `old-system-files/__tests__/`.

**An old system on one page, with its seven steps (OLD-1, `src/specs/old-system/`, migration `0435_old_systems.sql`).** What people
read about it: [docs/specs/old-systems.md](../../docs/specs/old-systems.md). All paths are under `/spec-projects/:projectId/old-system`.

| Method and path | Route id | Action |
|---|---|---|
| `GET …?system=` | `specs.oldSystem.get` | `specs.document.read`; what the steps cost only for who may edit the documents |
| `POST …` | `specs.oldSystem.create` | `specs.document.edit` |
| `PATCH …/:systemId` | `specs.oldSystem.update` | `specs.document.edit`; `auto` only for who manages the project (`project.manage`) |
| `DELETE …/:systemId` | `specs.oldSystem.delete` | `specs.document.edit` |

- **The numbers** (`facts.ts`): asked of the services of the steps, each behind a savepoint, so that one that fails is `unavailable` and the
  others stand. What each number means for the state of its step is in `steps.ts` (pure), as is which step is next (`nextOf`).
- **Steps that go on by themselves** (`go-on.ts`): a worker looks at a system when a sorting, a recovery run or a comparison of its project
  changed (`onSpecsActivity`), a minute after the last proposed document was created, and when somebody allowed it (job `specs.old_system.go_on`).
  It holds the system's row, starts one step with what is left of the amount, as the person who allowed it, and writes why it does not.
- **Events** `specs.old_system.changed`: ids, counts and codes. No kill switch of its own: each step has one. Tests: `old-system/__tests__/`.

**Tests of the system that runs today (RUL-8, `src/testing/`, migration `0326_rule_tests.sql`).** What people read about it:
[docs/specs/tests.md](../../docs/specs/tests.md#test-the-system-that-runs-today).

| Method and path | Route id | Action |
|---|---|---|
| `GET /test-runs/:runId/cases.csv` | `specs.testRuns.exportCases` | `tests.read` |
| `POST /test-runs/:runId/results` | `specs.testRuns.importResults` | `tests.write` |
| `GET /spec-projects/:projectId/test-environments` | `specs.testAccounts.environments` | `tests.write` |

- **Rules of a case** (`rules.ts`, DBR-7's links): `PUT …/rules/:ruleId` takes a limit of the rule and its side. `test_case_rules.rule_key`
  is the key of the rule's words (`feature_rules.text_key`) when a person last said that the case checks it; other words since mark the link
  `changed`. `casesMissing` (`packages/spec-model/src/rule-limits.ts`) says which rules and which sides of a limit have no case,
  `rule-tests.ts` what stands beside the rules of a feature.
- **What a run says of a rule** (`rule-sightings.ts`): a result on a run with the system `old` writes `rule_sightings` in the
  same transaction, for the rules the case names then, and one that did not pass adds one open point for each rule
  (`specs.open_points`, `specs.rule_decisions`), or a comment to the one that waits. A run on another system never does. `productRun`
  (`store.ts`) is the condition for everything that asks whether the new system passed: use it in every new reading of results.
- **Files of a script** (`results-csv.ts`): what is wrong with the table refuses the file, what is wrong with a row that row.
- **Production** (`test-environments.ts`): the agent's job reads `.nexgile/browser.json` in the workspace before each case and ends
  with `production_environment` (`productionEnvironment` of `@nexgile/platform-client`, the web app's check too).
- Kill switch `specs.rule_tests`. Tests: `src/testing/__tests__/rule-tests.integration.ts`, `results-csv.test.ts`,
  `test/skill-harness/feature-test-cases.test.ts`, `packages/spec-model/src/__tests__/rule-limits.test.ts`.

Tests: `packages/spec-model/src/__tests__/feature-rules.test.ts`, `src/specs/__tests__/feature-rules.integration.ts` (the
finish, reopening, cancelling, two specs on one rule, a renumbered spec, the coding agent's answer, drafts, roles, limits),
the matrix of `api.integration.ts`, `test/isolation-fixtures.ts`, the web app's `src/specs/feature-rules/__tests__/` and
`e2e/specs/specs-feature-rules.e2e.ts`.

**Requests between projects (SGN-5, `src/specs/project-requests/`, migration `0202_project_requests.sql`).** A project asks
another project of its organisation for something it needs by a date. People read about it in
[docs/specs/project-requests.md](../../docs/specs/project-requests.md). All paths are under
`/spec-projects/:projectId/requests`; the project in the path is the side the caller stands on, and a request that has
nothing to do with it answers 404.

| Method and path | Route id | Action |
|---|---|---|
| `GET …` `?side=asked\|received&show=&specId=&cursor=&limit=` | `specs.projectRequests.list` | `specs.project.view` |
| `POST …` `{ toProjectId, title, need, neededBy, item or specId }` | `specs.projectRequests.create` (201) | `specs.workItem.write` |
| `GET …/targets` `?q=` | `specs.projectRequests.targets` | `specs.workItem.write` |
| `PUT …/settings` `{ allowed, personId }` | `specs.projectRequests.settings` | `specs.project.manage` |
| `GET …/:requestId` | `specs.projectRequests.get` | `specs.project.view` |
| `PATCH …/:requestId` `{ version, title?, need?, neededBy? }` | `specs.projectRequests.update` | `specs.workItem.write`, the asking project |
| `POST …/:requestId/withdraw` `{ version }` | `specs.projectRequests.withdraw` | `specs.workItem.write`, the asking project |
| `POST …/:requestId/accept` `{ version, date, item? }` | `specs.projectRequests.accept` | `specs.workItem.write` and `mayAnswer` |
| `POST …/:requestId/refuse` `{ version, reason }` | `specs.projectRequests.refuse` | `specs.workItem.write` and `mayAnswer` |
| `POST …/:requestId/date` `{ version, date }` | `specs.projectRequests.move` | `specs.workItem.write` and `mayAnswer` |

- **Who answers** (`mayAnswer`, `store.ts`): the receiving project's Owners and Admins, and the person its settings name
  while they may edit work items there. Anyone else with a role there gets 403.
- **What a side sees of the other** is decided in one place, `summaryJson`: the project's name (its key only for someone
  with a role there) and the key of its work item. The other side's people, titles and ids are never in an answer.
- **The date** of a promise is the due date of the item that answers. `work-items/service.ts` calls `requestsFollowItem`
  in the transaction of each status or date change, also one from a pull request, so the two never differ.
- **Waiting.** While a request is `sent` or `accepted`, its item is `blocked=true` in the lists, `openRequests` counts them
  beside `waitsFor`, a run in the cloud answers 409 `waits_for_open`, and the brief has a section "Other projects".
- **Circles** over several projects answer 409 `dependency_cycle` with `details.projects`. `lockCircles` lets one change of
  what waits for what be checked at a time; it is taken before any work item is locked, so nothing deadlocks.
- **`tasks.md`.** The line of the item has `_Request: NEX-R4_` with the keys that stand (sent, accepted or done), written
  by the same write-back as its box; other words on that line stay.
- **Limits, audit, switch.** 20 open requests an item and 500 a project (422 `limit_reached`);
  `specs.project_request.sent|edited|withdrawn|accepted|refused|moved|done|reopened|settings_changed` in both projects,
  the person in their own only (ids, keys, dates and field names, never the words); `specs.project_requests.remind`, hourly
  from 06:00 UTC, tells the asking side once when nobody answered for five working days; kill switch
  `specs.project_requests`.

Tests: `src/specs/__tests__/project-requests.integration.ts` (its own table of roles on both sides, circles closed at the
same moment, one side archived or deleted, a moved clock), `src/specs/work-items/__tests__/sync.test.ts`,
`src/specs/repo-sync/__tests__/apply.integration.ts` (the line through an export and an import),
`test/handoff.integration.ts`, `test/isolation-fixtures.ts`, the web app's `src/specs/requests/__tests__/` and
`e2e/specs/specs-project-requests.e2e.ts`.

**A part of a project (SGN-7, `src/specs/areas/`, `src/authz/area-routes.ts`, `src/mcp/area-tools.ts`, migrations
`0293_project_areas.sql` and `0294_project_area_policies.sql`).** A member of the organisation has a role on chosen features
with everything under them, and gets 404 for the rest of the project. People read about it in
[docs/specs/areas.md](../../docs/specs/areas.md); the design is [ADR 0027](../../docs/adr/0027-project-areas.md).

| Method and path | Route id | Who |
|---|---|---|
| `GET /spec-projects/:projectId/area-members` | `specs.areas.list` | `specs.members.manage` (the project's Owners and Admins) |
| `PUT /spec-projects/:projectId/area-members/:userId` `{ role, documentIds }` | `specs.areas.put` | the same |
| `DELETE /spec-projects/:projectId/area-members/:userId` | `specs.areas.remove` (204) | the same |
| `GET /spec-projects/:projectId/people/:userId/sees` | `specs.areas.sees` | the same |
| `GET /spec-projects/:projectId/area-readers` `?documentIds=` | `specs.areas.readers` | `specs.document.edit`: who gains and who loses when features move or a spec changes others |

- **Two locks.** A route admits somebody because of a part only when its id is in `AREA_ROUTES`, a tool only when it is in
  `AREA_TOOLS`; what they may do there is `AREA_ACTIONS` of `src/specs/authz.ts`. Under that, the restrictive policy
  `area_limit` hides every row that is not theirs from the transaction, whatever a query forgets.
- **What belongs to a part** is worked out by `area_documents_of` and the functions beside it, never stored, so moving a
  feature or tying a spec to another one counts at once.
- **For whom a transaction reads.** The person of the request; for a job, nobody (it reads everything) or the person it works
  for (`asReader`: the agent's turn, live events, open documents, notifications).
- **Refusals.** 422 `not_org_member`; 409 `project_member` (they have a role on the whole project), 409 `project_open`; 400
  `validation_failed` for a feature that is none of this project's; 422 `limit_reached` (`area_members_per_project`); 403
  `outside_area` for a change that would put something outside the person's own part.
- **Audit.** `specs.area_member.changed|removed`: the person, the role and the ids of the features, never a title.
- **Switch.** `specs.areas`.

Tests: `src/specs/areas/__tests__/` (the rule against a table of what each person sees, every table of the database, the
agent, live events, notifications) and `test/area-routes.integration.ts` (every route as a supplier); in the web app
`src/specs/areas/__tests__/` and `e2e/specs/specs-areas.e2e.ts`.

**Guests (SGN-2, `src/specs/guests/`, `src/authz/guest.ts`, migration `0211_guests.sql`).** Somebody outside the
organisation reads, comments on or approves chosen documents or one spec, and gets 404 for everything else. People read
about it in [docs/specs/guests.md](../../docs/specs/guests.md); the design is
[ADR 0025](../../docs/adr/0025-guests.md).

| Method and path | Route id | Who |
|---|---|---|
| `GET /spec-projects/:projectId/guests` `?specId=&documentId=` | `specs.guests.list` | `specs.members.manage` (the project's Owners and Admins) |
| `POST /spec-projects/:projectId/guests` `{ email, specId or documentIds or wholeProject, role, endsOn?, message? }` | `specs.guests.invite` (201) | the same |
| `POST /spec-projects/:projectId/guest-invitations/:invitationId/resend`, `DELETE …/:invitationId` | `specs.guests.resend`, `specs.guests.revoke` (204) | the same |
| `PATCH`, `DELETE /spec-projects/:projectId/guest-grants/:grantId` `{ role?, endsOn? }` | `specs.guests.updateGrant`, `specs.guests.endGrant` (204) | the same |
| `POST /spec-projects/:projectId/guest-grants/confirm` `{ grantIds }` | `specs.guests.confirm` | the same |
| `GET /guests` `?state=current\|ended&domain=&cursor=&limit=` | `guests.list` | `guest.manage` (the organisation's owners and admins) |
| `POST /guests/end` `{ guestIds or domain }` | `guests.end` | the same |
| `GET`, `PUT /guest-settings` `{ enabled, allowedDomains, allowWithSso, reviewMonths?, agent?, agentAnswers? }` | `guests.settings`, `guests.updateSettings` | the same |
| `POST /api/v1/guest-invitations/lookup`, `…/accept` `{ token }` | `guest.invitations.lookup`, `guest.invitations.accept` | the signed-in person |
| `GET /api/v1/me/guest-orgs` | `guest.orgs` | the signed-in person |
| `GET /guest/documents`, `GET /guest/documents/:documentId` | `guest.documents.list`, `guest.documents.get` | a guest (404 for a member) |
| `POST /guest/documents/:documentId/approve` `{ revision, note?, stepId?, contracts? }`, `…/withdraw-approval`, `…/send-back` `{ reason }` | `guest.documents.approve`, `.withdrawApproval`, `.sendBack` | a guest who is an Approver of the document |
| `GET /guest/evidence/check?sha256=` | `guest.evidence.check` | a guest: whether a file of evidence is as it was made in a project in which something is theirs now |

- **Default deny.** `authorize()` looks for a guest only when the route's `authz` says `guests: true`: besides the routes above
  the live document's ticket, the comments and the pictures of a document. An API token, an OAuth client and a service are
  never a guest. `test/guest-routes.integration.ts` calls every other route with something to find and expects 404.
- **Two transactions.** A guest's GET runs in `Db.withGuest`, where row-level security shows the rows of their own documents
  and no others, whatever a query forgets. A change runs in the organisation's transaction after the check, through the
  functions members' changes use.
- **Who is a guest now** is one rule, `guest_stays_of()` and `guest_documents_of()` in the database: a stay that has not
  ended, of a live account that is no member, in a live organisation whose settings let them in; a grant whose last day is
  not over, on a live document of a live spec in a project that is not archived.
- **A role on a whole project** (SGN-10, [ADR 0028](../../docs/adr/0028-guests-of-a-project.md)) is a grant without a spec and a
  document. Such a guest uses the project's own routes: `authorize()` lets them in when the route is in `GUEST_PROJECT_ROUTES`
  (`src/authz/guest-project-routes.ts`), an API token of theirs too, and a tool when it is in `AREA_TOOLS`. The policies `area_limit`
  and `guest_limit` close the other projects and the organisation, `specs/agent-chat/guest-limit.ts` counts the answers of the agent.
- **Closing open pages.** Each change calls `notifyRightsChanged` (a project) or `notifyOrgRightsChanged` (the organisation);
  the live connection asks for the right again and closes with 4403 or 4404.
- **Approvals.** `spec_phase_approvals` keeps `signed_name` and `guest_domain`. `guestApprovers` names the guests who may
  approve; for the Design phase only those who may read every API contract. 409 `name_missing` without a display name.
- **Limits.** 50 guests on a document or spec (422 `limit_reached`, `guests_per_document`), `guests.max` of the plan (402),
  20 invitations an hour for a person, 50 an hour and 100 a day for an organisation (429).
- **Audit.** `specs.guest.invited|invitation_resent|invitation_revoked|access_changed|access_ended`, `guest.accepted|ended|
  invitation_withdrawn|settings_changed`, and `guest.document_read` once a guest, document and day; ids and counts, never an
  address, a title or a message.
- **Jobs.** `guests.expire`, every minute, for each organisation with something due: ends accesses (`specs/guests/leave.ts` revokes the
  tokens and lists what they looked after) and memberships (`modules/orgs/ending.ts`) whose last day is over, asks 14 days and 1 day
  before, has the projects' Owners confirm their guests and pauses what nobody confirmed (`review.ts`); `guests.cleanup`, daily, deletes
  invitations 7 days after their link stopped working. Kill switches `specs.guests` and
  `specs.project_guests`.

Tests: `src/specs/__tests__/guests.integration.ts` (inviting, row-level security, approving, the live connection, the
organisation's rules, two organisations, the last day), `test/guest-routes.integration.ts` (every route as a guest),
`src/specs/guests/__tests__/` and `test/guest-project-routes.integration.ts` (a role on a whole project, and what ends by itself),
`test/isolation-fixtures.ts`, `src/notifications/email/__tests__/templates.test.ts` (what their emails leave out).

**When somebody leaves (SGN-9, `src/handover/`, migration `0228_handover.sql`).** Lists what a person looks after and gives
it to others in one step, before or after they leave. People read about it in
[docs/specs/handover.md](../../docs/specs/handover.md). `:from` is a person's id, or `deleted` for everybody whose account is
gone.

| Method and path | Route id | Action |
|---|---|---|
| `GET /orgs/:orgId/handover` | `handover.org.people` | `member.remove` |
| `GET /orgs/:orgId/handover/:from` `?left=` | `handover.org.things` | `member.remove` |
| `POST /orgs/:orgId/handover/:from` `{ groups: [{ kind, to }], left?, remove? }` | `handover.org.passOn` | `member.remove` |
| `GET …/spec-projects/:projectId/handover` | `handover.project.people` | `specs.project.view` |
| `GET …/spec-projects/:projectId/handover/:from` `?left=` | `handover.project.things` | `specs.members.manage` |
| `POST …/spec-projects/:projectId/handover/:from` `{ groups, left? }` | `handover.project.passOn` | `specs.members.manage` |
| `GET /orgs/:orgId/handover-requests` | `handover.requests.list` | `org.read`, the caller's own questions |
| `POST /orgs/:orgId/handover-requests/:requestId` `{ accept }` (204) | `handover.requests.answer` | `org.read`, the person asked |

- **One function per kind** (`kind.ts`, `kinds/`): what of it a person has, what is still open of what they left, how it is
  given to somebody, and the columns it `covers`. `__tests__/columns.integration.ts` reads every column with a person from
  the migrated schema and fails for one that neither a kind covers nor `person-columns.ts` explains.
- **`handover_things`** has a row for each thing somebody left, that was given to nobody, or that waits for a yes. It is a
  note, never the truth: a thing that was assigned, finished or deleted meanwhile is no longer listed, and its row goes.
- **Leaving.** `registerOnMemberRemoved` with `first` writes these rows in the transaction that ends the membership, before
  the other hooks unassign anything, so all three ways (removed, left, taken out by the system) are the same step. The job
  `handover.left` tells the project's Owners and Admins, or the organisation's, what was not passed on in the same action.
- **Who may take what** is asked per thing and person with the rules of its own module (`rolesOn`, the approval rules); what
  they cannot take is in `stayed` with a reason and a count, and keeps its place.
- **Never silent.** An automation is paused and asks its new person (the module of automations does both); a connection
  writes a row in state `asked`. Private chats and private views are no kind, so nothing names or counts them.
- **At once.** An advisory lock on the person passed on from makes two presses one after the other; the second finds nothing
  and answers zeros. 1,000 things of a kind an action, then `more: true`.
- **Audit and switch.** `member.work_passed_on` and `member.handover_answered` in the organisation's log,
  `specs.handover.passed_on` once for each project (kinds, counts and ids, never titles); kill switch `specs.handover`.

Tests: `src/handover/__tests__/` (each kind, three ways to leave, roles, 200 items, two at once, the columns),
`test/isolation-fixtures.ts`, the web app's `src/specs/handover/__tests__/` and `e2e/specs/specs-handover.e2e.ts`.

**Deputies (SGN-8, `src/specs/deputies/`, migrations `0236_deputies.sql`, `0237_deputies_indexes.sql`).** Somebody who
stands in for a person from one day to another. People read about it in
[docs/specs/deputies.md](../../docs/specs/deputies.md).

| Method and path | Route id | Action |
|---|---|---|
| `GET /orgs/:orgId/spec-deputies` `?projectId=` | `specs.deputies.list` | `org.read`; one's own, and what the caller may change |
| `POST /orgs/:orgId/spec-deputies` `{ deputyUserId, from, until, timeZone, projectIds, userId? }` | `specs.deputies.set` | `org.read`; `userId` for somebody else |
| `PATCH /orgs/:orgId/spec-deputies/:deputyId` | `specs.deputies.change` | `org.read`, the person or who may set it for them |
| `DELETE /orgs/:orgId/spec-deputies/:deputyId` (204) | `specs.deputies.end` | the same, and the deputy |

- **For somebody else**: the organisation's owners and admins, and a project's Owners and Admins in projects they run (the
  service decides; 404 for a deputy that is none of the caller's business). A signed-in person only, never a token.
- **No job ends it.** `starts_at` and `ends_at` are the moments of the days in their time zone; `deputiesAt` gives the clock
  of the action to every question (`standsInFor`, `deputiesOf`, `deputiesToTell`), and null while the kill switch
  `specs.deputies` is off, when nobody stands in for anybody.
- **The role.** 422 `deputy_role_missing` with `missing: [{ project, needs, has }]`; a project the caller cannot see is left
  out of it. Other refusals: 409 `conflict` (`deputy_overlaps`), 422 `limit_reached` (`deputies_per_person`).
- **Approvals** ask `actingOf`, `turnToApprove` and `deputyNeeds`: the own right first, one vote for both, never through
  two deputies. `for_user_id` and `as_deputy` of `spec_phase_approvals` and `for_user_id` of `spec_phase_reopens` keep whom it
  was for; answers say `standingInFor`.
- **Audit**: `member.deputy_set`, `member.deputy_changed`, `member.deputy_ended`, about the person; notification
  `specs.deputy.changed`.

Tests: `src/specs/deputies/__tests__/`, `test/isolation-fixtures.ts`, the web app's `src/specs/deputies/__tests__/` and
`e2e/specs/specs-deputies.e2e.ts`.

**New code without a document (RPO-8, `src/specs/new-code/`, migration `0241_uncovered_code.sql`).** The files a push adds
to the default branch and that no document links, by folder. People read about it in
[docs/specs/new-code.md](../../docs/specs/new-code.md); its routes are in the table of the documents below.

- **The look.** `pushes.ts` queues one `specs.new_code.look` job for each project a pushed repository is connected to
  (both hosts, the worker). `look.ts` starts from the commit of the last look, reads the host's comparison, or both lists
  of files when it is cut (`changes.ts`, moves told by the files' hashes), and leaves out what needs no document
  (`@nexgile/shared/codebase-index/worth-documenting`) and what is linked (`isCovered`). `folders.ts` (pure) makes the
  rows of it. A host that limits calls is asked again later, 12 times.
- **Reading.** `view.ts` takes away what documents link by now, for the route, the notices and `get_code_coverage`.
- **Notices.** `specs.new_code.notices`, hourly from 06:00 UTC: the weekly summary on Mondays, and folders that wait long
  where a project asked for it. The projects are found with the system role `specs.new_code`.
- **Off.** The kill switch `specs.new_code`; looks also stop with `specs.repo_sync`.

Tests: `src/specs/new-code/__tests__/` (the folders and moves; pushes of both hosts, a forced push, the first push of a
branch, the routes and the notices), `apps/web/e2e/specs/specs-new-code.e2e.ts`.

**Fixes on release branches (RPO-14, `src/specs/release-fixes/`, migration `0307_release_fixes.sql`).** Changes that were made on
a release branch and that the default branch does not have. People read about it in
[docs/specs/release-fixes.md](../../docs/specs/release-fixes.md); its routes are in the table of the documents below.

- **Which branches.** `watched.ts`: those that a code push trigger with `releaseBranches` watches, by the project's releases or by
  a pattern; the automations' own runs for them start in `src/automations/triggers/code-push.ts`.
- **The look.** `pushes.ts` queues one `specs.release_fixes.look` job for each project a pushed repository is connected to; a push
  to the default branch queues `specs.release_fixes.recheck` where fixes are open. `look.ts` walks the branch's own commits since
  the last look, `answers.ts` reads the files, and `change.ts` (pure) says whether a change is there, by its lines and not by its
  commit. Only hashes of the lines are stored. A host that fails is asked again, 12 times; a comparison that it cannot make is
  left out from the 4th time.
- **Reading and answering.** `view.ts` (the list), `work-item.ts` (the item's text), `routes.ts`.
- **The notice.** `specs.release_fixes.tell`: once a day at most for a project, a day after a fix was found.
- **Off.** The kill switch `specs.release_fixes`; looks also stop with `specs.repo_sync`.

Tests: `src/specs/release-fixes/__tests__/` (changes compared; pushes to three branches of both hosts, the routes, the notice),
`src/automations/__tests__/triggers.integration.ts`, `apps/web/e2e/specs/specs-release-fixes.e2e.ts`.

**Differences (DFT-1, `src/drift/differences/`, migration `0428_drift_differences.sql`).** Places where code and documents, or two
documents, say different things. People read about it, and about the states, in
[docs/specs/drift-checks.md](../../docs/specs/drift-checks.md#differences); the routes are in the table of the documents below.

- **What is one difference.** `@nexgile/spec-model/differences` (pure): whether two finds are the same, whether the sides agree, the value a
  side comes to after a change, and where code is now. `record.ts` writes what a check found under the project's lock, so two checks at
  one moment make one record; asked with `read` (the text the check read) it follows a passage to the text of now.
- **How it ends and opens again.** `follow-text.ts` runs in the transaction that changes a document
  (`specs/collab/materialize.ts`), `follow-code.ts` in the job `drift.differences.push` after a push to a default branch (12 attempts, a host that
  does not answer is asked again); `taken-back.ts` knows by the evidence of the rules when the code is again what a text was written from, and by the files of
  the push after which an automation's run found the difference (`automation_runs.trigger_summary`) when all of it was taken back. At most 10 such
  pushes are compared at the host in one run. `settlePullRequest` counts what a pull request brought at its merge. `states.ts` has every change of a
  state with its audit row (`specs.difference.*`).
- **Locks.** The project's advisory lock, then its documents by id, then the differences by id.
- **What people do.** `decide.ts` (answer, ask, hand over, open again), `view.ts` (what a reader may see), `store.ts` (lists and counts, less
  than 100 ms with 1,000 differences), `routes.ts`.
- **The notice.** `drift.differences.tell`: two minutes after a find, one message for each person with the number.
- **What a pull request brings (DFT-2).** `drift-check-kind.ts` gives the differences of the agent's answer to `recordFindingsOfCheck`
  (`pull-request.ts`), which looks at each quote and each extract again (`check-text.ts`, `check-code.ts`; the agent's tool
  `report_difference` uses the same two) and leaves out what a pull request changed on both sides. The end of a pull request is read from
  its host by `drift.differences.pull_request`, queued by a delivery, by every check, and once a day by `drift.differences.pull_requests_look`.
  `shown.ts` is all that a comment may say, `comment.ts` writes it again when the state of a difference changes.
- **The mark on a document (DFT-2, migrations `0439_difference_marks.sql` and `0440_difference_marks_index.sql`).** `marks.ts` keeps one thread of the
  kind Differs for each passage of a document (`drift_difference_places.thread_id`). `recordOf` in `states.ts` queues the job
  `drift.differences.marks` with every change of a state, in the same transaction. The job locks the marks of the difference, never the
  difference: whoever changes one holds that lock already. `of-threads.ts` gives a comment the number and the state of its difference.
  The same job runs when what a place says changes and it still differs: `renewFirstComment` (`comments.ts`) writes the words anew.
- **Off.** The kill switch `specs.drift_differences`.

Tests: `src/drift/__tests__/differences.integration.ts` (pushes of GitHub and GitLab, documents, people at one moment, 1,000 rows),
`differences-pull-request.integration.ts` (from the check to the merge), `differences-marks.integration.ts` (the comments on the documents), `differences-on-host.ts` (the same steps on each of the other hosts),
`packages/spec-model/src/__tests__/differences.test.ts` (the same or not, 18 cases). The browser tests write differences down with
`scripts/spec-difference.ts`, which has no model.

**Programmes (SGN-4, `src/specs/programmes/`, migrations `0245_programmes.sql` and `0262_programme_releases.sql`).** Several projects that build one thing,
with documents of their own. People read about it in [docs/specs/programmes.md](../../docs/specs/programmes.md).

| Method and path | Route id | Action |
| --- | --- | --- |
| `GET /orgs/:orgId/programmes` | `specs.programmes.list` | `org.read`; those the caller may open |
| `POST /orgs/:orgId/programmes` `{ name, key, description?, visibility? }` (201) | `specs.programmes.create` | `specs.project.create` |
| `GET /orgs/:orgId/programmes/:programmeId` | `specs.programmes.get` | `specs.project.view` on the programme |
| `POST /orgs/:orgId/programmes/:programmeId/projects` `{ projectId }` | `specs.programmes.addProject` | `specs.project.manage` on the programme, and any role on the project |
| `DELETE /orgs/:orgId/programmes/:programmeId/projects/:projectId` (204) | `specs.programmes.removeProject` | `specs.project.manage` on the programme |
| `GET /orgs/:orgId/spec-projects/:projectId/programmes` | `specs.programmes.ofProject` | `specs.project.manage` on the project |
| `PATCH /orgs/:orgId/spec-projects/:projectId/programmes/:programmeId` `{ publishes }` | `specs.programmes.publish` | the same |
| `DELETE /orgs/:orgId/spec-projects/:projectId/programmes/:programmeId` (204) | `specs.programmes.leave` | the same |
| `GET /orgs/:orgId/programmes/:programmeId/releases` | `specs.programmeReleases.list` | `specs.project.view` on the programme |
| `POST /orgs/:orgId/programmes/:programmeId/releases` `{ name, date?, note? }` (201) | `specs.programmeReleases.create` | `specs.project.manage` on the programme |
| `GET .../releases/:releaseId` | `specs.programmeReleases.get` | `specs.project.view` |
| `GET .../releases/:releaseId/export.csv` | `specs.programmeReleases.export` | `specs.project.view` |
| `PATCH .../releases/:releaseId` `{ version, name?, date?, note? }` | `specs.programmeReleases.update` | `specs.project.manage` |
| `DELETE .../releases/:releaseId` (204) | `specs.programmeReleases.delete` | `specs.project.manage`; a planned one |
| `PUT .../releases/:releaseId/projects/:projectId` `{ leftOut }` | `specs.programmeReleases.leaveOut` | `specs.project.manage` |
| `POST .../releases/:releaseId/freeze` `{ version }` | `specs.programmeReleases.freeze` | `specs.project.manage` on the programme; no role on the projects |
| `GET /orgs/:orgId/spec-projects/:projectId/programme-releases` | `specs.programmeReleases.ofProject` | `specs.project.manage` on the project |
| `PUT .../programme-releases/:releaseId` `{ projectReleaseId, readyVersion }` | `specs.programmeReleases.name` | the same |
| `GET /orgs/:orgId/programmes/:programmeId/weeks` `?cursor=&limit=` | `specs.programmeWeeks.list` | `specs.project.view` on the programme |
| `POST /orgs/:orgId/programmes/:programmeId/weeks` | `specs.programmeWeeks.write` | `specs.project.manage`; takes the place of the page that waits |
| `GET .../weeks/:weekId` | `specs.programmeWeeks.get` | `specs.project.view` |
| `PATCH .../weeks/:weekId` `{ version, markdown }` | `specs.programmeWeeks.edit` | `specs.project.manage`; one that was not sent |
| `POST .../weeks/:weekId/send` `{ version }` | `specs.programmeWeeks.send` | the same |
| `DELETE .../weeks/:weekId` (204) | `specs.programmeWeeks.delete` | the same |

- **A programme is a `spec_projects` row** with `kind` `programme`, made by the same `createProject`: documents, members,
  search and the rest have no code of their own. What asks for a project takes one too, except `org_knowledge`, which has
  no members. The web's list of projects leaves programmes out (`listViewableProjects`), MCP's `list_projects` says
  `kind`.
- **No right from it.** Nothing outside this folder reads `programme_projects`. A project the caller has no role on is
  answered with its name, whether it is archived and whether it publishes, without its key.
- **Adding** a project the caller may not see, an archived one, a programme or one that does not exist is the same 400
  `validation_failed` (`body.projectId`). Adding twice changes nothing. 422 `limit_reached`: `programmes_per_org`,
  `projects_per_programme`.
- **Audit**: `specs.programme.project_added`, `.project_removed`, `.publishing_changed`, one entry on each side (`side`): with
  the person on their own, without on the other. Notification `specs.programme.joined` to the project's Owners and Admins.
- **Releases** (SGN-4.2). `numbers.ts` counts what the project's own lists show. A caller with no role on a project gets its
  numbers while it publishes; of a frozen release, when it did then. `readyVersion` is the version of the project's release
  its people agreed to, so a later change of that release makes it `named` again. The freeze is one transaction for all
  projects: 409 `programme_not_ready` with `details.projects` (`id`, `name`, `reason`) and nothing frozen. 409
  `release_frozen`, `release_name_taken`, `version_conflict`; 422 `limit_reached` `programme_releases_per_programme`.
- **Weekly state** (SGN-4.2). One row waits (`sent_at` null). 422 `week_sentence_unproven` with `details.sentences`; 409
  `week_sent` for one that was sent. Only a signed-in person changes or sends one; the agent's tool `write_programme_week`
  (`src/mcp/tools/programme-week.ts`) writes the one that waits, from published numbers alone. Notification
  `specs.programme.week_sent` to the programme's members.
- **Audit** of both: `specs.programme_release.created`, `.updated`, `.deleted`, `.left_out`, `.named`, `.frozen`,
  `specs.programme_week.written`, `.sent`, `.deleted`: ids and counts, never a name or a text.

Tests: `src/specs/programmes/__tests__/`, `test/isolation-fixtures.ts`, `test/skill-harness/programme-week.test.ts` (the
page the automation writes, scripted), the web app's `src/specs/programmes/__tests__/` and
`e2e/specs/specs-programme.e2e.ts`.

**Urgent fixes (IMP-5, `src/specs/urgent-fixes/`, migration `0179_urgent_fixes.sql`).** A fix that went live before its
spec, and who owes that spec until when. People read about it in
[docs/specs/urgent-fixes.md](../../docs/specs/urgent-fixes.md).

| Method and path | Route id | Action |
|---|---|---|
| `GET /spec-projects/:projectId/urgent-fixes` `?show=&cursor=&limit=` | `specs.urgentFixes.list` | `specs.project.view` |
| `POST /spec-projects/:projectId/urgent-fixes` `{ text, pullRequestUrl?, workItemId?, ownerId? }` | `specs.urgentFixes.create` (201) | `specs.workItem.write` |
| `GET /spec-projects/:projectId/urgent-fixes/export.csv` `?quarter=2026-Q4` | `specs.urgentFixes.export` | `specs.project.view` |
| `PUT /spec-projects/:projectId/urgent-fixes/settings` `{ label, workingDays, blockAt }` | `specs.urgentFixes.settings` | `specs.project.manage` |
| `GET /urgent-fixes/:fixId` | `specs.urgentFixes.get` | `specs.project.view` |
| `PATCH /urgent-fixes/:fixId` `{ version, text?, ownerId?, pullRequestUrl?, dueOn? }` | `specs.urgentFixes.update` | `specs.workItem.write` (`dueOn`: `specs.project.manage`) |
| `POST /urgent-fixes/:fixId/draft` `{ version }` | `specs.urgentFixes.draft` | `specs.workItem.write` |
| `POST /urgent-fixes/:fixId/close` `{ as: 'done' \| 'withdrawn', version, … }` | `specs.urgentFixes.close` | `specs.workItem.write` |
| `POST /urgent-fixes/:fixId/reopen` `{ version }` | `specs.urgentFixes.reopen` | `specs.workItem.write` |

- **Recording.** `service.ts` writes the row and its bug (or marks `workItemId`) in one transaction. A label does the
  same through the webhooks of both hosts: `src/drift/` calls `label.ts` before it compares a pull request, and
  `src/drift/urgent.ts` ends that check `neutral` with the date. A pull request is recorded once per project
  (`urgent_fixes_pull_request_key`).
- **The pull request.** `specs.urgent_fix.pull_request` reads it from its host after a webhook, a change, or the daily
  `specs.urgent_fixes.refresh`; once it is merged, `queueDraft` starts the draft.
- **The draft** is an agent job of the kind `urgent_fix` (`draft.ts`; prompt, reply and edits are pure, in
  `packages/spec-model/src/urgent-fix.ts`). It runs for the person who owes the spec, writes suggestions on the features
  that take some, and keeps a report on the row, which outlives the job. A failed one leaves a code: `cost_limit` and
  `jobs_limit` are the organisation's of a day and start again the next day, `job_cost_limit` is the job's own and does not.
- **Closing** (`closeUrgentFix`) is refused with 409 `suggestions_open` or `draft_running` while the draft is not
  decided. `done` names a test case, a test file of the report, or why there is no test.
- **Reminders** (`reminders.ts`): `specs.urgent_fixes.remind`, hourly from 06:00 UTC, marks a row in the transaction that
  tells its people, so each goes out once for a date.
- **Limits, audit, switch.** 5,000 rows an export, and the project's own `blockAt` (422 `limit_reached`,
  `rows_per_export` and `open_urgent_fixes`); `specs.urgent_fix.recorded|updated|draft_started|closed|reopened|exported|
  settings_changed` (ids, dates and counts, never its words); kill switch `specs.urgent_fixes`.

Tests: `packages/spec-model/src/__tests__/urgent-fix.test.ts`, `src/specs/__tests__/urgent-fixes.integration.ts` (both
ways of recording against the fake GitHub and the fake GitLab, the check, the draft from a difference, closing, reminders
with a moved clock, the export, roles, the switch), the matrix of `api.integration.ts`, `test/isolation-fixtures.ts`, the
web app's `src/specs/urgent/__tests__/` and `e2e/specs/specs-urgent-fixes.e2e.ts`.

**The feature tree in the web app (DOC-2.2, `apps/web/src/specs/features/`).** `FeatureTree.tsx` draws the tree route's
answer as an ARIA tree (`role="tree"`, rows with `aria-level`, `aria-posinset`, `aria-setsize` and `aria-expanded`,
one row in the tab order) on the Features tab and, through `FeatureNavigator.tsx`, beside a feature's and a spec's
page (from 1280 px; a disclosure below that). `tree-model.ts` holds what is pure: the rows of the Tree, A-Z and Recently
edited views, the title filter (NFKC, any case; in Tree a match's parents stay), the keyboard model (arrows, Home,
End, Enter; Alt with the arrows moves), where a drop goes (top or bottom quarter of a row: before or after; the
middle: under), and the tree after a move. `useFeatureTree.ts` reads the tree route at once, on the project's events,
when the person opens an unread comment thread on the page, and every minute; a move (`specs.features.move`) shows at
once, goes back with the reason when refused (`moveProblem` of `model.ts`), and moves made quickly one after another are
sent in order. The view and filter are in the address (`?view=az&q=card`). People read about it in
[docs/specs/features.md](../../docs/specs/features.md#on-the-page). Tests: `src/specs/features/__tests__/tree-model.test.ts`
(the views, the filter, the keyboard model, drops and refusals), `features.test.tsx` (the page per right, the toolbar,
the address, the refusal sentences), `src/specs/collab/__tests__/collab.integration.ts` (a project document's delete
reaches the stream) and `e2e/specs/specs-features.e2e.ts` (drag, Alt+arrows, the toolbar, a reload, a second person
within a second, the refused cycle, the views and the filter, Mia's unread mark, the specs under a feature, a slow and
a failed move, a deleted feature leaving another's tree, a Viewer, 320 px, axe, the navigator on a feature and a spec).

**Everything connected to a feature (DOC-6, `src/specs/feature-connected.ts`).** `specs.features.connected` assembles a
feature's **Connected** tab from the tables that already hold each link; it writes nothing and answers ids, keys,
titles and statuses, never a document's text. The groups: the live specs linked to it (`spec_feature_links`; open
first, then by title, each with `state` as the Changes list says and its work item counts); those specs' live
`design` documents; the project's live system design documents the feature links to (its stored `document` links,
SPC-09) or whose stored external links name the feature's page in the web app (`namesFeaturePage`: `http(s)://…/o/<any
of the organisation's slugs>/specs/<KEY>/features/<name>`, with or without a trailing slash, query or fragment; a
feature has no file, so no path link reaches it), each with `direction` `to`, `from` or `both`; those specs' work
items with `status` and the project's own `statusName`; the feature's `code` links with their check status; the live
test cases linked to a criterion of those specs (`test_case_criteria`), **null** unless the person has `tests.read` on
the project while `specs.tests` is on for them (a token's scopes count); and the feedback themes it mentions
(`spec_document_mentions`, DOC-4), that are set to it (`feedback_themes.feature_id`, FB-2) or that are linked to one
of those specs or their work items (`feedback_links`), each with `via` (`feature`, `mention`, `spec`, `work_item`), **null** without `feedback.read`. Rights: `specs.document.read` on `spec_document` without the
document's shares, so a person with only a share of the feature, someone with no role on a private project and
another organisation get 404, as for the links and backlinks routes; 409 `conflict` (`details.reason: 'not_feature'`)
for a document that is not a feature. Limits: `FEATURE_CONNECTED_MAX` rows a group (100 specs, designs and system
designs, 500 work items, 200 code links and test cases, 100 themes) with `counts` the whole numbers; 600 reads a minute
a person (`docs/cloud/limits.md`). The web app's tab (`apps/web/src/specs/features/ConnectedPanel.tsx`, registered by
`features/index.ts` for feature documents, not on a shared one) reads it at once and on the project's events (a quiet
read that fails keeps the list), and **Show as a graph** draws it with the Mermaid preview's renderer in a dialog
(`connected-model.ts`: at most 12 items a group, labels without quotes, angle brackets or backticks). People read about
it in [docs/specs/features.md](../../docs/specs/features.md#everything-connected-to-a-feature). Tests:
`src/specs/__tests__/feature-connected.integration.ts` (the Checkout feature's groups, both directions, deleted and
unlinked items leaving, rights per role, a share only, another organisation, signed out, not a feature, `specs.tests`
off, the caps, the page addresses), the matrix of `api.integration.ts`, `test/isolation-fixtures.ts`, the web app's
`src/specs/features/__tests__/connected.test.tsx` and `e2e/specs/specs-feature-connected.e2e.ts`.

**Everything connected to anything (LNK-1, #1905, `src/specs/connections/`).** `specs.connections.get`
(`GET /spec-projects/:projectId/connections?of=<kind>:<id>&depth=1..3`) answers for every kind of page, for a requirement and a
criterion, a work item, a theme, a knowledge file, a test and a pull request, in one shape: `nodes`, `edges` with a meaning, and `groups`
with counts and states (`packages/platform-client/src/schemas/specs-connections.ts` has the contract). `refs.ts` names things, `links.ts`
has every table that holds a link and what it means, `details.ts` reads titles and states, `reader.ts` goes the steps, `proof.ts` says
whether a criterion is proved, `answer.ts` makes the answer, `service.ts` asks for a person.

- **Steps.** A step goes on in the way it came: up to the sources, or down to the design, the work, the code and the tests. So three
  steps from a criterion are its chain, and never the whole project. A link that is only a reference (`refers_to`) is an end.
- **Six queries at most**: the start, one statement for each step, the titles and states, and the rights on the files. A new kind of link is one arm
  in `links.ts`, not another query.
- **Rights.** Whoever calls has a role on the whole project. Something they may not open is `{ ref, kind, hidden: true }`, one for
  each link to it, so two links to one file do not show that it is one. `closed` names what they may not read at all.
- **A part that fails** (`missing`) leaves the rest: the first failure rolls back, and everything is read once more, each part under a
  savepoint. The log has `specs.connections.part_failed`.
- **Readers of it**: the route, `feature-connected.ts` (the tab above) and the MCP tool `get_connections`. Tests:
  `src/specs/connections/__tests__/`, `src/specs/__tests__/connections.integration.ts` (each kind, ten pages against the lists of
  today, rights, circles, 5,000 connections, failing parts, p95 with 200 connections, the tool).

**Retiring a feature (IMP-11, #1034; migration `0335_feature_retirements.sql`; guide
[docs/specs/features.md](../../docs/specs/features.md#retiring-a-feature)).** `src/specs/retirement/`: `service.ts` (the plan, its answer, the day,
bringing back), `store.ts` (the rows, and what the feature still has), `reads.ts` (the answer of every route), `job.ts` (the worker's job
`specs.retirement.due`, every hour), `agent.ts` (what agents are told of such a feature).

| Route below `/orgs/:orgId/documents/:documentId/retirement` | Who | |
| --- | --- | --- |
| `GET` | `specs.document.read`, with a role on all of the project | The plan, open specs and work items, code, test cases (`tests.read`), earlier plans; also while the kill switch is off |
| `POST`, `PATCH`, `POST /withdraw` | `specs.document.edit` | A plan (`Idempotency-Key`), another one in its place, its end |
| `POST /decision` | the plan's approver, or who stands in for them | `approve`, or `refuse` with a note |
| `PUT /work`, `POST /work-items` | who edits the project's documents | What becomes of an open spec or work item; a work item for each part it leaves behind |
| `POST /bring-back` | who edits the project's documents | Also while the kill switch is off |

`spec_documents.retired_at` is the one mark of a retired feature: whatever lists, counts, links, drafts from or exports the features of
today asks for `retired_at is null`; a read by id, the search and the versions do not. New code that asks "what does the product do" has to
ask it too. `lock = 'approved'` keeps the text. A feature has at most one plan that is not over (a partial unique index); plans have versions (409
`conflict` with one of `RETIREMENT_REFUSALS`), and every change holds the project's row and the document's. The day is a date in UTC; a plan
that is approved on it or later is carried out in the same transaction. Audit entries and activity hold ids and codes, a notification the title and the day too;
none has the reason or who is touched. Kill switch `specs.feature_retirement`.

### What is open on a page (PGE-6)

`src/specs/page-alerts/`, migration `0502_page_alerts.sql` (`spec_alert_answers`, and `spec_documents.text_changed_at`), guide
[docs/specs/checks.md](../../docs/specs/checks.md#alerts-beside-a-page). Whoever may read the document with a role on its project:

| Method and path | Route id |
|---|---|
| `GET /documents/:documentId/alerts` | `specs.alerts.get` |
| `PUT /documents/:documentId/alerts/:kind` `{ answer: later \| not_a_problem \| not_my_part \| show }` | `specs.alerts.answer` |
| `POST /documents/:documentId/alerts/:kind/tell` | `specs.alerts.tell` |

- `read.ts` has one query for each of the nine kinds (`value_elsewhere` reads `../still-says.ts`), each in a savepoint of its own: one that fails is named in `missing`. No model, no
  job and no cache: the same functions feed `page_alert` of "Waits for you" (`home-waits/read.ts`) for many pages at once.
- An alert has its **causes** by their ids. `answers.ts` keeps the causes that "Not now" was said to; an alert with another cause is there
  again. An answer of one person is read by that person only (row-level security); one for everybody has no `user_id`, and is audited.
- `service.ts` says who may act (`RIGHTS`), and whom `tell` tells: the person who looks after the page (`drift/differences/looked-after.ts`), or
  the project's Owners and Admins.

### The one-page summary (PGE-7)

`src/specs/summaries/`, migration `0509_document_summaries.sql`, guide [docs/specs/one-page-summary.md](../../docs/specs/one-page-summary.md), kill
switch `specs.one_page_summaries`. The page is a product document; `document_summaries` holds what it is about, what it
rests on and who said that it is right.

| Method and path | Route id | Action |
|---|---|---|
| `GET /documents/:documentId/one-page-summary` | `specs.summaries.get` | `specs.document.read` |
| `PUT /documents/:documentId/one-page-summary` `{ right, seen }` | `specs.summaries.confirm` | `specs.document.edit` |
| `GET /spec-projects/:projectId/one-page-summaries` | `specs.summaries.list` | `specs.project.view` |

- `sources.ts` reads a page, a phase, a release, an open point, a theme, a work item or a knowledge file as one kind of thing: its title, its
  address, and a **mark** (a hash of what a summary may say of it), always with the rights of a person. Another mark later is a change.
- `check.ts` holds statements against the sources they name: `checkStatements` is pure, and the skill harness uses it too. The rules of the page
  (parts, words, numbers and days) are in `@nexgile/spec-model/one-page-summary`, for the web app as well.
- `facts.ts` is what the agent gets before it writes. `mcp/tools/propose-summary.ts` is the tool, `specs/agent-chat/proposals.ts` its Create.
- `service.ts`: `suggestSummary` makes one block suggestion for each part that is different; `behindSources` feeds the alert `summary_behind`
  (`page-alerts/read.ts`). Audit entries and activity hold ids and a number, never a word of the page.
- Tests: `src/specs/summaries/__tests__/summaries.integration.ts`, `test/mcp-summary.integration.ts`, and the skill's
  `test/skill-harness/executive-summary.test.ts`.

### What a spec touches (IMP-1)

`src/specs/impact/`, migrations `0246_spec_impact.sql` and `0267_spec_impact_marks.sql`, guide [docs/specs/impact.md](../../docs/specs/impact.md), kill switch
`specs.impact`.

| Method and path | Route id | Action |
|---|---|---|
| `GET /specs/:specId/impact` | `specs.impact.get` | `specs.document.read` |
| `POST /specs/:specId/impact` `{ names?, wake? }` (202) | `specs.impact.look` | `specs.document.edit` |
| `PUT /specs/:specId/impact/marks` `{ keys, mark, reason? }` | `specs.impact.mark` | `specs.document.edit` |
| `POST /specs/:specId/impact/holds` `{ reportId, rules: [{ key, byHand? }] }` (201) | `specs.impact.hold` | `specs.workItem.write` |

- **Asking** (`routes.ts`): one report of a spec is under way at a time; the same question joins it, another one replaces
  it. `wake` starts the agent's machine (`code-uses/machine.ts`); without it nothing is woken.
- **Making it** (`job.ts`, job `specs.impact.report`): `starts.ts` reads what the spec starts from, each connected repository
  is asked once for all of it (`codeGraph:reach`, 60 s), `join.ts` makes one list of the answers (each piece once, with a key
  that does not move with its lines), and `nexgile.ts` adds rules, documents, specs, work items, test cases and projects. No
  row is held while a runner is asked. What failed is named in `missing`. After `wake` the job looks again every 15 s for
  15 minutes.
- **Reading** (`read.ts`): the stored entries keep the project or repository they are in; what the reader may not open is
  only counted. The stored digests of the starts and of the design are compared with today's.
- **Pushes** (`pushes.ts`, job `specs.impact.push`): a push to a default branch compares it with the commit of each report
  that looked at the repository, once for a commit, and counts commits and touched files.
- **Marks** (`marks.ts`, table `spec_impact_marks`): one open mark for each person and entry; another mark, or none, ends the
  row and never overwrites it. A mark holds the `print` of the entry it was given for and counts while that is the entry's,
  in the next reports too. `mark: null` takes one's own back.
- **Approvals** (`approval.ts`, table `spec_impact_approvals`): each approval keeps the newest report, and
  `GET ...?approval=<id>` reads it with the marks of that moment. The step rule `requireImpactLookedAt` refuses the approval
  of the design with 409 `impact_not_looked_at` (`count`, or `reason: 'no_report'`); it counts the listed entries that the
  approver may open and nobody marked. A newer report sets `replaced_at`, and pushes compare only the newest.
- **Agent**: the read tool `get_spec_impact` (`src/mcp/tools/get-spec-impact.ts`).
- **Tests of today's behaviour** (IMP-2, `src/specs/holds/`, migration `0281_spec_rule_holds.sql`, guide
  [docs/specs/hold-behavior.md](../../docs/specs/hold-behavior.md), kill switch `specs.hold_behavior`): a report asks each
  graph a second time which test code reaches the evidence of its rules (`job.ts`), and `tested` is null while nobody knows
  it. `service.ts` makes a work item for each module, whose text comes from `@nexgile/spec-model/hold-behavior`; `waits.ts`
  makes the spec's items wait for them, also after each generation and sync of `tasks.md`; `agent.ts` is the section of the
  agent's brief. `src/drift/held.ts` compares a pull request with the rules that are held and keeps the test files that
  name each.

Tests: `holds/__tests__/holds.integration.ts`, `src/drift/__tests__/held.test.ts`, `impact/__tests__/join.test.ts` and
`impact.integration.ts` (its runner answers from a graph the packed engine built),
`impact-marks.integration.ts` (marks, the policy, the report of an
approval), the matrix of `api.integration.ts` and `test/isolation-fixtures.ts`.

### Who calls an API (IMP-4)

`src/specs/api-callers/`, migration `0340_api_callers.sql`, guides [docs/specs/api-callers.md](../../docs/specs/api-callers.md) and
[docs/specs/export-api-logs.md](../../docs/specs/export-api-logs.md) (shown at `/guides/api-logs`), kill switch `specs.api_callers`.

| Method and path | Route id | Action |
|---|---|---|
| `GET /contracts/:documentId/callers` | `specs.apiCallers.get` | `specs.document.read` |
| `POST /contracts/:documentId/callers/look` `{ wake? }` (204) | `specs.apiCallers.look` | `specs.document.edit` |
| `POST /contracts/:documentId/callers/logs?check=&name=&from=&to=…` (the file) | `specs.apiCallers.importLog` | `specs.document.edit` |
| `DELETE /contracts/:documentId/callers/logs/:logId` (204) | `specs.apiCallers.deleteLog` | `specs.document.edit` |
| `POST /contracts/:documentId/callers/by-hand` (201), `PUT` and `DELETE …/by-hand/:callerId` | `specs.apiCallers.add`, `.change`, `.remove` | `specs.document.edit` |
| `PUT` and `DELETE /contracts/:documentId/plan` | `specs.apiCallers.setPlan`, `.deletePlan` | `specs.document.edit` |
| `GET /specs/:specId/impact/apis` | `specs.impact.apis` | `specs.document.read` |

- **An API** (`spec_apis`) is a file name of contracts in a project, so the contracts of several specs have the same callers. A plan
  belongs to one contract.
- **Callers in code** (`job.ts`, job `specs.api_callers.look`): `question.ts` takes the routes and fields of the contract as it is and
  of what clients have, each connected repository is asked once (`codebaseIndex:apiCalls`), and `answer.ts` checks what comes back. A
  repository that cannot be read keeps what the last look found in it. No row is held while a runner is asked.
- **Logs** (`import.ts`): `log-file.ts` reads CSV and `.xlsx`, finds the columns by their headings and refuses a file with personal
  data or secrets, by heading and by value. `log-rows.ts` matches the rows with the routes. The file is read before a transaction is
  open and never stored, and what was refused is in no log line.
- **Reading** (`read.ts`): `coveredDays` is what all logs cover together, `quietMonths` what they say of a route. Calls in
  repositories the person may not open on the host are counted only.
- **Whom a change touches** (`changes.ts`): `reachOf` turns a breaking change into a route, a field that is read or one that must be
  sent, and compares it with the names near each call. `spec.ts` does it for all contracts of a spec.
- **The policy** `requireBreakingChangePlans` refuses the approval of the design with 409 `breaking_change_plan_missing`
  (`contracts`). The plan is kept with the approval.
- **Agent**: `read_spec_document` has the callers of a contract, `get_spec_impact` what the spec's contracts break.

Tests: `api-callers/__tests__/log.test.ts`, `callers.integration.ts` (a look with a runner, import, rights, kill switch),
`changes.integration.ts` (whom changes touch, the plan, the policy), the matrix of `api.integration.ts`, and
`packages/shared/src/codebase-index/api-calls/__tests__/` (the finder, over three made-up services).

### Open specs that change the same (IMP-6)

`src/specs/overlaps/`, migration `0231_spec_overlaps.sql`, guide [docs/specs/overlaps.md](../../docs/specs/overlaps.md),
kill switch `specs.overlaps`.

| Method and path | Route id | Action |
|---|---|---|
| `GET /specs/:specId/overlaps` | `specs.overlaps.list` | `specs.document.read` |
| `PUT /specs/:specId/overlaps/:overlapId/agreement` `{ how, key }` | `specs.overlaps.agree` | `specs.document.edit` |
| `DELETE /specs/:specId/overlaps/:overlapId/agreement` | `specs.overlaps.withdraw` | `specs.document.edit` |

- **Finding** (`job.ts`): the subscriber `overlaps` of `onSpecsActivity` runs after a change of a spec's rule links, features,
  documents or state, and after a repository is connected or disconnected. It reads the files of the design again
  (`files.ts`, `filesOfDesign` of `@nexgile/spec-model/spec-overlaps`), compares the spec with every other one in three
  queries, and adds a row to `spec_overlaps` for each pair it finds the first time. The jobs of an organisation take an
  advisory lock, so two changes at once tell of a pair once.
- **Reading** (`store.ts`): what a pair shares, whether both are open (`specRuleState`) and the verdict on two wordings
  (`compareRuleChanges`) are worked out for each answer, so nothing has to be taken back when a spec is finished or a link
  is removed. At most 50 pairs are listed, conflicts nobody agreed on first.
- **Telling** (`people.ts`): `specs.overlap.conflict`, `.area` (in the app only), `.reworded`, once for each pair, and
  `.asked` to the managers of a project whose spec an author may not see. A notice names the recipient's own spec only.
- **Agreeing** (`service.ts`): `key` is a digest of the shared rules' wordings; 409 `conflict` with `details.reason`
  `wording_changed` when it is not the one the server has; 403 for somebody who may not see the other spec.

## System design documents

`src/specs/design-docs/` and `project-docs.ts` (SPC-09): a project's documents about its system as a whole, one
service or one module, kept next to its specs and exported by SPC-13 to a file of their own. They are `spec_documents`
rows of kind `system_design` with `spec_id` null, created through the same `POST …/documents` route as product and
steering documents, with three columns of their own (migration `0070_specs_design_docs.sql`): `design_scope`,
`export_path` and `repository_id` ([docs/specs/design-documents.md](../../docs/specs/design-documents.md)).

**Endpoints** (schemas in `packages/platform-client/src/schemas/specs-project-docs.ts` and `specs-design-docs.ts`,
all under `/api/v1/orgs/:orgId`):

| Method and path | Route id | Action |
|---|---|---|
| `POST /spec-projects/:projectId/documents` `{ kind: 'system_design', name, title, scope, categoryId?, featureId?, exportPath?, repositoryId? }` | `specs.projectDocs.create` (201, `Idempotency-Key`) | `specs.spec.create` |
| `PATCH /documents/:documentId` `{ title?, name?, scope?, categoryId?, featureId?, exportPath?, repositoryId? }` | `specs.projectDocs.update` | `specs.document.edit` |
| `GET /spec-projects/:projectId/design-documents?scope=` | `specs.designDocs.list` (with each document's link counts, and RPO-1's `missingHere` when other repositories may hold links missing here) | `specs.document.read` |
| `GET /documents/:documentId/links` | `specs.designDocs.links` (the document's links with their status, its last check, and `filePath`: its file in the repository, which the web app's links are relative to) | `specs.document.read` |
| `GET /documents/:documentId/backlinks` | `specs.designDocs.backlinks` (the documents whose links point at it) | `specs.document.read` |
| `POST /documents/:documentId/links/check` | `specs.designDocs.check` (202: a check queued now, with the last one; 6 a minute per person) | `specs.document.read` |
| `GET /spec-projects/:projectId/design-map?level=system\|<part>` | `specs.designMap.get` (MAP-1: the boxes, arrows, decisions and "do not touch" marks of the system or of one part, made from the design documents; `src/specs/design-map/`) | `specs.document.read` |
| `GET /spec-projects/:projectId/design-map/marks?documentId=\|component=` | `specs.designMap.marks` (MAP-5: what is not to be touched beside a design document or a component, with the places the reader may open) | `specs.document.read` |
| `GET /spec-projects/:projectId/design-map/features` | `specs.mapFeatures.get` (DGN-4: every feature with the boxes of the map on which it lives and what says so, its flags, work and tests; for somebody with a part of the project their features and the masked map; switch `specs.full_depth`) | `specs.document.read` |
| `GET /spec-projects/:projectId/design-map/about?box=\|feature=` | `specs.mapFeatures.about` (DGN-4: what stands behind one box or one feature: flags, work, tests, lines of code, designs, the way of a request) | `specs.document.read` |
| `PUT /documents/:documentId/map-places` | `specs.mapFeatures.place` (DGN-4: a person says on which boxes a feature lives and on which it does not; `version` is what they saw, 409 `changed_meanwhile`; browser session only) | `specs.document.edit` |
| `POST /spec-projects/:projectId/design-map/from-code` | `specs.designMap.fromCode` (MAP-1: suggests the parts and arrows that the repositories show and the map does not have; 6 a minute per person, `Idempotency-Key`) | `specs.document.suggest` |
| `POST /spec-projects/:projectId/design-map/changes` | `specs.designMap.change` (MAP-2: what a form of the map says is written into the document it belongs to: a new part or piece, another name or line, an arrow; `result` is `changed` for whoever may edit the document, else `suggested`; 409 with a `reason` when the map does not take it, `Idempotency-Key`) | `specs.document.suggest` |
| `PUT /documents/:documentId/release` | `specs.designDocs.setRelease` (RPO-10: the release a project document describes, or none; queues a check) | `specs.document.edit` |
| `GET /spec-projects/:projectId/repositories/:repositoryId/paths?q=` | `specs.designDocs.paths` (the path picker: the 50 best files and folders; 60 a minute per person) | `specs.project.view` |
| `GET /spec-projects/:projectId/code-coverage` | `specs.designDocs.coverage` (BRN-2: per connected repository, the files the documents' code links cover, two levels of folders and the uncovered ones, and what is not counted by reason (CIX-1); 30 a minute per person) | `specs.project.view` |
| `GET /spec-projects/:projectId/code-coverage/left-out?repositoryId=&reason=&label=` | `specs.designDocs.coverageLeftOut` (CIX-1: the first 200 files of one row of what is not counted; no `label`: the reason's files no other row names; `no-store`; 30 a minute per person) | `specs.project.view` |
| `POST /spec-projects/:projectId/links/elsewhere` | `specs.designDocs.elsewhere` (RPO-1: looks up the links that are missing in their document's own repository in the project's other ones and suggests those found in exactly one, with the repository's name; 25 documents a request, 6 a minute per person, `Idempotency-Key`) | `specs.document.suggest` |
| `GET /spec-projects/:projectId/repositories/:repositoryId/code-rules` | `specs.codeRules.get` (CIX-5: the folders of a repository that are not counted as its own code, with the reason and the project's choices, at most 200; an `error` and the choices alone when it cannot be read; 30 a minute per person) | `specs.project.view` |
| `PUT /spec-projects/:projectId/repositories/:repositoryId/code-rules` `{ folder, choice: 'count' \| 'leave_out' \| null }` | `specs.codeRules.set` (CIX-5: a choice for one folder, null takes it back; the new list; 409 `conflict` with `details.reason` `folder_not_found`, `never_counted`, `ignore_file` or `repository_removed`, 422 `limit_reached` at 100; audited; kill switch `specs.code_rules`) | `specs.repositories.manage` |
| `POST /spec-projects/:projectId/repositories/:repositoryId/code-rules/note-seen` | `specs.codeRules.noteSeen` (204; CIX-5: puts away the note that the repository's coverage figure changed) | `specs.repositories.manage` |
| `GET /spec-projects/:projectId/repositories/:repositoryId/code-areas` | `specs.codeAreas.get` (RPO-6: the folders of a repository that the code index takes first, each with its files and how many are indexed; how much of the repository is indexed; the folders it could put first; an `error` and the folders alone when it cannot be read; `no-store`; 30 a minute per person) | `specs.project.view` |
| `PUT /spec-projects/:projectId/repositories/:repositoryId/code-areas` `{ folders, previous }` | `specs.codeAreas.set` (RPO-6: the whole list, at most 50; `previous` is the list as it was read: 409 `conflict` with `details.reason` `changed` when another one was saved meanwhile, `folder_not_found`, `never_counted` (with `details.folder`) or `repository_removed`; audited; kill switch `specs.code_areas`) | `specs.repositories.manage` |
| `PUT /spec-projects/:projectId/repositories/:repositoryId/code-page` `{ codePage }` | `specs.codePage.set` (CIX-9: the EBCDIC code page of the repository's mainframe files, null for none; the links into the repository are checked again; the same page again changes nothing; audited; kill switch `specs.code_files`) | `specs.repositories.manage` |
| `GET /spec-projects/:projectId/code-uses?repository=&symbol=&match=&column=&steps=&tests=&kind=&offset=` | `specs.codeUses.get` (DBR-4: what uses a table, a column or a routine of a connected repository, from the code graph on the project agent's machine: names, files and lines, 200 at a time; or `asleep`, `starting`, `not_fetched`, `building`, `no_graph`, `unavailable`; never wakes the machine; 403 `forbidden` with `repository_not_read` where the person cannot open the repository on its host and the organisation asks for that; `no-store`; 30 a minute per person; kill switch `cloud.code_graph`) | `specs.project.view` |
| `POST /spec-projects/:projectId/code-uses/start` | `specs.codeUses.start` (202: starts the machine of the project's agent, as a message to the agent does, and gives it repositories that were connected since; 409 `no_repository`, `no_project_owner`; 6 a minute per person, `Idempotency-Key`) | `specs.project.view` |
`Idempotency-Key`)`PUT /spec-projects/:projectId/repositories/:repositoryId/code-areas` `{ folders, previous }` | `specs.codeAreas.set` (RPO-6: the whole list, at most 50; `previous` is the list as it was read: 409 `conflict` with `details.reason` `changed` when another one was saved meanwhile, `folder_not_found`, `never_counted` (with `details.folder`) or `repository_removed`; audited; kill switch `specs.code_areas`) | `specs.repositories.manage` |
| `GET /spec-projects/:projectId/new-code` | `specs.newCode.list` (RPO-8: the folders of new code no document links, those left out, and the notices' settings; `state` `off`, `no_repository`, `no_links` or `ready`) | `specs.project.view` |
| `POST /spec-projects/:projectId/new-code/:folderId/leave-out` `{ reason }` | `specs.newCode.leaveOut` (the new list; audited `specs.new_code.left_out`, without the folder or the reason) | `specs.document.edit` |
| `POST /spec-projects/:projectId/new-code/:folderId/put-back` | `specs.newCode.putBack` (the new list) | `specs.document.edit` |
| `POST /spec-projects/:projectId/new-code/:folderId/link` `{ documentId }` | `specs.newCode.link` (a link at the end of a system design document: `linked`, or `suggested` for who may only suggest and in an approved document; 409 `conflict` with `details.reason` `nothing_new` or `not_linkable`; `Idempotency-Key`) | `specs.document.suggest` |
| `PUT /spec-projects/:projectId/new-code/settings` `{ weekly, alert }` | `specs.newCode.settings` (the two notices) | `specs.project.manage` |
| `GET /spec-projects/:projectId/differences?state=&mine=&documentId=&repositoryId=&pullRequest=&limit=&cursor=` | `specs.differences.list` (DFT-1: places where code and documents say different things, the newest first; a side that the reader may not see is there with `readable: false`) | `specs.project.view` |
| `GET /spec-projects/:projectId/differences/counts` | `specs.differences.counts` (how many wait for the reader, wait, are decided and gone, and the documents they are in) | `specs.project.view` |
| `GET /spec-projects/:projectId/differences/:number` | `specs.differences.get` | `specs.project.view` |
| `POST /spec-projects/:projectId/differences/:number/decide` `{ answer, reason?, userId?, words?, version? }` | `specs.differences.decide` (`code_wrong`, `text_wrong`, `not_a_difference` with a reason, or `asked` with a person; the same answer again changes nothing; 409 `conflict` with `details.reason` `decided`, `changed` or `gone`; audited without the words) | `specs.workItem.write` (`code_wrong`), `specs.suggestion.decide` (`text_wrong`, `not_a_difference`), either (`asked`) |
| `POST /spec-projects/:projectId/differences/:number/hand-over` `{ userId, words? }` | `specs.differences.handOver` (DFT-5: who is asked from now on, with a line for them; null: whoever fits by the rule) | `specs.workItem.write` or `specs.suggestion.decide` |
| `POST /spec-projects/:projectId/differences/:number/reopen` | `specs.differences.reopen` (takes an answer back) | `specs.workItem.write` or `specs.suggestion.decide` |
| `GET /spec-documents/:documentId/looked-after` | `specs.differences.lookedAfter` (DFT-5: who looks after a spec, a feature or a design page, and why; nobody for guests and people of a part) | `specs.document.read` |
| `PUT /spec-documents/:documentId/looked-after` `{ userId }` | `specs.differences.lookAfter` (chooses a person who may answer differences; null: nobody is chosen; audited `specs.looked_after.changed`) | `specs.document.edit` on the project |
| `GET /spec-projects/:projectId/release-fixes` | `specs.releaseFixes.list` (RPO-14: the changes on release branches that the default branch does not have, the last 20 closed ones, the branches that releases name, and whether an automation watches any; `state` `off` or `ready`) | `specs.project.view` |
| `POST /spec-projects/:projectId/release-fixes/:fixId/work-item` | `specs.releaseFixes.makeItem` (the new list; one item for a fix, however often it is asked; audited `specs.release_fixes.item_made`) | `specs.workItem.write` |
| `POST /spec-projects/:projectId/release-fixes/:fixId/close` `{ reason }` | `specs.releaseFixes.close` (not needed on the default branch; of two people at once the first reason stays; audited without the reason) | `specs.workItem.write` |
| `POST /spec-projects/:projectId/release-fixes/:fixId/open` | `specs.releaseFixes.open` (a fix that was said not to be needed is listed again; 409 `conflict` for one that a push closed) | `specs.workItem.write` |
| `GET /spec-projects/:projectId/code-uses?repository=&symbol=&match=&column=&steps=&tests=&kind=&offset=` | `specs.codeUses.get` (DBR-4: what uses a table, a column or a routine of a connected repository, from the code graph on the project agent's machine: names, files and lines, 200 at a time; or `asleep`, `starting`, `not_fetched`, `building`, `no_graph`, `unavailable`; never wakes the machine; 403 `forbidden` with `repository_not_read` where the person cannot open the repository on its host and the organisation asks for that; `no-store`; 30 a minute per person; kill switch `cloud.code_graph`) | `specs.project.view` |
| `POST /spec-projects/:projectId/code-uses/start` | `specs.codeUses.start` (202: starts the machine of the project's agent, as a message to the agent does, and gives it repositories that were connected since; 409 `no_repository`, `no_project_owner`; 6 a minute per person, `Idempotency-Key`) | `specs.project.view` |
| `GET /spec-projects/:projectId/repositories/:repositoryId/code-areas` | `specs.codeAreas.get` (RPO-6: the folders of a repository that the code index takes first, each with its files and how many are indexed; how much of the repository is indexed; the folders it could put first; an `error` and the folders alone when it cannot be read; `no-store`; 30 a minute per person) | `specs.project.view` |
| `PUT /spec-projects/:projectId/repositories/:repositoryId/code-areas` `{ folders, previous }` | `specs.codeAreas.set` (RPO-6: the whole list, at most 50; `previous` is the list as it was read: 409 `conflict` with `details.reason` `changed` when another one was saved meanwhile, `folder_not_found`, `never_counted` (with `details.folder`) or `repository_removed`; audited; kill switch `specs.code_areas`) | `specs.repositories.manage` |
| `GET /documents/:documentId/mentions` | `specs.designDocs.mentions` (DOC-4: the document's mentions with what each names now: an item's title and status, a document's title, whether a heading link's heading is there) | `specs.document.read` |
| `GET /spec-projects/:projectId/mentions?kind=&ref=` | `specs.designDocs.mentionedIn` (DOC-4: the documents that mention a work item, knowledge file, feedback item or theme, as backlinks) | `specs.document.read` |
| `GET /spec-projects/:projectId/mention-targets?q=&kind=` | `specs.designDocs.mentionTargets` (DOC-4: what `@` offers: at most 8 documents, work items, knowledge files, feedback items and themes each; with `kind=component`, what `#` offers (DOC-3); 120 a minute per person) | `specs.document.read` |
| `GET /spec-projects/:projectId/design-components` | `specs.designDocs.components` (DOC-3: the component registry, every block by name, each marked `duplicate` when its name is defined twice, with the components that use it (`usedBy`) and, DSI-3, the questions a sheet leaves open (`missing`); `integrations` says whether the sheets of outside systems are answered) | `specs.document.read` |
| `GET /spec-projects/:projectId/design-components/:name` | `specs.designDocs.component` (DOC-3: the blocks that define a name, in any case, with what they say; none for a name no live document defines) | `specs.document.read` |
| `GET /spec-projects/:projectId/design-categories` | `specs.designCategories.list` (DOC-3: the project's categories with their document counts) | `specs.document.read` |
| `POST /spec-projects/:projectId/design-categories` `{ name, startingText? }` | `specs.designCategories.create` (201, `Idempotency-Key`) | `specs.project.manage` |
| `PATCH /design-categories/:categoryId` `{ name?, startingText? }` | `specs.designCategories.update` | `specs.project.manage` |
| `DELETE /design-categories/:categoryId` | `specs.designCategories.delete` (204; its documents stay, without a category) | `specs.project.manage` |

- **Templates.** `scope` picks the starting text (`newDesignDocMarkdown` of `@nexgile/spec-model/project-docs`):
  overview, service, module or decision (DOC-3: Context, Decision, Consequences, Status "Proposed" and today's Date),
  each with front matter `inclusion: manual`, `kind: system-design` and `scope:`, so the exported file is a steering
  file the desktop reads only when a chat names it. Scope `category` needs `categoryId`, a category of the project (404
  for any other; 400 `validation_failed` without one, or with one on another scope): the document starts with its
  title and the category's starting text, and its front matter names the category (`category: "<name>"`), which an
  import of the file maps back to the project's category of that name (else overview).
- **Design categories** (DOC-3, `design-docs/categories.ts`, `spec_design_categories`): a name (1 to 60 characters,
  unique in the project in any case: 409 `name_taken`) and a starting text (at most 20,000 characters); 50 a project
  (422 `limit_reached`, `design_categories_per_project`). Changing one never changes the documents made from it;
  deleting one sets their category to null (they keep scope `category` and the Design page lists them as without a
  category). The `spec_design_category` resolver finds a category's project, so another organisation's id is 404.
- **Component registry** (DOC-3, `design-docs/registry.ts`, `spec_design_components`): with the links, a revision
  stores the document's ```component and ```model blocks that parse (`@nexgile/spec-model/design-blocks`, YAML inside
  the fence: name, responsibility, interfaces, depends_on, owner; or name and fields of name, type and note), at most
  200 a document; a malformed block is left out and its text is kept as written. Names are unique per project only as
  a warning: both blocks are listed, marked `duplicate`. `#Name` in a document is a mention of kind `component`
  (`…/design/components/<Name>`) stored with the name's lower-case key, so the component's page lists the documents
  that mention it in any case; its chip says the defining document's title and the block's kind.
- **Integrations** (DSI-3): an ```integration block, the sheet of an outside system, is a third kind of the registry. A
  sheet with what looks like a credential is left out as a malformed block is (`findSecretsInContent`; the document's
  checks name the line, `SPEC_SECRET`). `missing` lists the questions of `INTEGRATION_QUESTIONS` it does not answer, and
  `usedBy` of every entry the components whose `depends_on` names it, in any case (at most 20). While
  `specs.integration_sheets` is off, the sheets stay stored, neither route answers one, and `integrations` is false.
- **Decision log** (DOC-3): the list route returns each decision's `status` (the first line under `## Status`) and
  `date` (a `YYYY-MM-DD` under `## Date`), decisions last, oldest date first (the day it was made when it has none).
- **Export path** (`design-docs/export-path.ts`), checked when the document is made and when it changes, not only at
  export: SPC-13's path rules (at most 400 characters, relative, no `..`, `.` or empty segment, no backslash or control
  character, no `.git` segment, not under `.github/`), a `.md` file, and not under the repository's specs folder; else
  422 `path_not_allowed` with `details.path` and `details.reason`. Default `<steering_root>/design-<name>.md` of its
  repository (`.nexgile/steering` without one). Unique per repository among system design documents (deleted ones
  for their 30 days included, and one without a repository clashes with every repository) and against the files of
  product and steering documents: 409 `export_path_taken` (also the unique index of `0071`, for a race). Once SPC-13 has
  exported the document, its export path and repository are 409 `export_path_locked` and its name 409 `name_locked`.
- **Repository.** `repositoryId` is a repository connected to the project (404 for any other id, another
  organisation's included); default the project's first one, null when none is connected. An export to a repository
  writes the system design documents of that repository and those of none.
- **Links** (`design-docs/links.ts`, `store.ts`): after each new revision of any document (SPC-02's
  `onDocumentMaterialized`), the links of its Markdown are stored in `spec_document_links`: its Markdown links (in
  tables too) and its `#[[file:…]]` and `#[[folder:…]]` references, outside code, front matter and images. A link with a scheme or starting `//` is `external` (never fetched); a relative path is resolved against the
  document's own file, so `../../src/a.ts#L10-L20` from a spec's design is `src/a.ts` lines 10 to 20; a path that leaves
  the repository root is `outside_repo`; the file of another document of the project (spec documents, product,
  steering and system design documents) is a `document` link (`ok`); any other path is a `code` link, `unchecked`
  until a check reads the repository. At most 1,000 links a document (hrefs over 2,048 characters are skipped); a
  revision whose links are the same writes nothing, and a code link to the same path keeps its last status. When a
  document is made, moved or deleted, the links that point at its file become document or code links.
- **Links that name a repository** (RPO-1, `@nexgile/spec-model/code-reference`, `design-docs/link-repository.ts`):
  `#[[file:owner/name//src/a.ts#L10-L20]]` points into that repository, by its full name in any letter case (a GitLab
  project's whole path); every other link points into the document's own repository (a system design document's, else
  the project's first connected one). The name is stored in `link_repository`, the project's connection to it in
  `link_repository_id` (null while there is none: the link stays `unchecked` and no request is made). `linkRepositoryOf`,
  and `linkRepositorySql` inside a query, answer the repository of a link for the checks, the push re-checks, moved
  files, coverage, the drift checks' uncovered files and `list_linked_documents`, so no link is looked up by its path
  alone. Connecting a repository resolves the links that name it again and queues their check; disconnecting it makes
  them `unchecked`; one renamed on its host keeps the links stored with its connection. A link that names a repository
  is a `document` link only when the document's file is in that repository. In the API a link that names a repository
  has `repository: { name, id }`; another has no such field.
- **Mentions** (DOC-4, `design-docs/mentions.ts`): with the links, a revision stores in `spec_document_mentions` (migration
  `0085`) the work items, knowledge files, feedback items and themes its links name through the web app's address
  (`/o/<org>/specs/<KEY>/items/<KEY-n>`, `…/feedback/<FB-n>`, `…/feedback/themes/<THM-n>`, `…/knowledge?file=<id>`, any
  host), only of the document's own organisation (any of its slugs) and project, one row per item (at most 1,000). A
  link to another organisation's or project's item stays an outside link. Mentions of documents and headings are the
  document links above; a heading link is found by its slug (`agentChatHeadingSlug`), so a renamed heading shows as
  broken while the backlink stays. The picker matches titles (and a key or its number) with `ilike`, a title that
  starts with the query first, because SPC-14's full-text search has no prefix match for a word being typed.
- **Link checks** (`design-docs/link-check.ts`, `jobs.ts`, `tree-cache.ts`): the PLT-02 job `specs.links.check` (5
  attempts) checks a document's first 500 code links against the default branch head of its repository (a system
  design document's own, else the project's first), through SPC-13's `GitHostClient` with PLT-05's `spec_link_check`
  tokens (contents and metadata read, narrowed to the repository; 10 s per GitHub call). It is queued for the end of
  the minute after a revision whose links changed and hold a code link (dedupe `specs-links:<id>:m:<minute>`), by
  the check route (`…:r:<minute>`) and, to run now, by a push (`…:p:<commit>`, below). The recursive tree is read once per head commit and kept 10 minutes per instance
  (20 trees); a path in it is `ok`, else `missing`, or `unchecked` when GitHub truncated the tree; a line anchor reads
  its file once per blob when at most 1 MB and keeps only the line count. Statuses are written by `href`, with the
  commit; `spec_document_link_checks` keeps the last success and the last try. RPO-1: links that name other connected
  repositories are checked in the same job, grouped by repository, so each tree is read once per commit; each has its
  own last success and last try in `spec_document_link_repository_checks` (`check.others` in the links route), a failed
  one does not stop the others, and the job tries again when any failure is worth it. A failure keeps the statuses and
  records `github_unavailable` (retried with backoff), `rate_limited` (retried at the reset), `installation_suspended`,
  `installation_removed` or `repository_removed` (not retried) or `no_repository`. RPO-2.1: a GitLab repository is checked
  with its connection's token (`host_unavailable`, `access_refused`, `missing_scope`; `repo-sync/host-errors.ts` tells the
  hosts' failures apart). GitLab lists files 100 at a time, so `design-docs/tree-store.ts` keeps the list of a commit in
  `repository_trees` (migration 0185): read once, by the first caller (20 pages) and then the PLT-02 job
  `specs.trees.read`, saved on the way, made from the last list and one comparison after a push, the two newest kept
  (`reading_files` meanwhile). RPO-6: GitHub cuts a list at 100,000 entries or 7 MB; such a tree is read folder by folder
  (`readTreePart`) and kept there too, and after a push only the folders that changed are read (kill switch
  `specs.code_areas`). The path search, the coverage and the code folders read the same lists. Kill switch
  `specs.gitlab_code`. While `specs.repo_sync` is off for
  the organisation, the check and path routes answer 403 `feature_disabled`, a queued check does nothing and the links
  route says `paused`. Metrics `specs_link_check_duration_seconds{result}`, `specs_link_check_github_calls_total{result}`,
  `specs_link_check_gitlab_calls_total{result}`, `specs_link_check_azure_devops_calls_total{result}`, `specs_link_check_bitbucket_calls_total{result}`, `specs_link_tree_cache_total{result}`,
  `specs_links_status_total{status}`; logs `specs.links.checked`, `specs.links.check_failed`, `specs.links.check_waits`,
  `specs.trees.read` and `specs.trees.failed` (ids, counts, commit, the host's status: never paths); alert
  `SpecsLinkChecksFailing`, runbook [docs/runbooks/specs-link-checks.md](../../docs/runbooks/specs-link-checks.md).
- **Rechecks on a push** (BRN-3.1, `design-docs/push-rechecks.ts`): the Git event bus subscriber
  `specs.links.pushes` (worker role) takes pushes of GitHub and GitLab (RPO-2.2: `pushOf(event)`, see
  [Pushes](#pushes-of-every-host)) to a repository's default branch (the branch the
  message names, else `repositories.default_branch`; not another branch, a tag or a deletion) and queues one
  `specs.links.recheck` job (5 attempts) per project connected to the repository, payload `{ projectId, repositoryId,
  commit }`, dedupe `specs-links-recheck:<projectId>:<repositoryId>:<commit>` (a redelivery or a second delivery of the
  commit adds nothing). The job queues `specs.links.check` now for each live document of the project with a code link
  into that connection (not deleted, not of a deleted spec), so statuses follow the push without an
  edit and the links route's `nextCheckAt` shows the check. With `specs.repo_sync` off a push queues nothing and a
  queued recheck queues no checks. Without such a document the job reads the repository's CODEOWNERS file itself
  (`code-owners/pushes.ts`), unless the push lists all its files and that one is not among them. Logs
  `specs.links.recheck_requested`, `specs.links.recheck_skipped` and `specs.links.recheck_queued` (ids, a short commit,
  counts).
- **Moved and deleted files** (BRN-3.2, `design-docs/moved-links.ts`): when a check finds links `missing` that were
  `ok` at an earlier commit, before it writes the statuses it asks GitHub's compare (`GET
  /repos/{owner}/{repo}/compare/{base}...{head}`, `GitHostClient.compareCommits`, first page only: GitHub lists at
  most 300 files) what happened between the two commits. A file Git reports `renamed` to a path of the head's tree, or
  a folder whose renamed files all went to one folder of the tree, moved: the document's links and `#[[file:…]]` /
  `#[[folder:…]]` references to it are rewritten (relative links stay relative to the document's file; the line
  anchor, query and angle brackets are kept; link text that spelled the old path or its name spells the new one; never
  in code, front matter or raw HTML) and each changed block becomes a whole-block suggestion (SAG-01's
  `planSuggestions` and `placeHunk`) with a note naming both paths and commits. A file reported `removed`, or a folder
  whose files were only removed, gets one comment thread per path on the link's text (on the document when the text
  cannot be found), naming the default branch and both commits; at most 20 a document per check. Both are source
  `agent` (`sourceRef` `links:<head>`, `headSha`), for the person who connected the repository, else the project's
  creator, the first who still has `document.suggest` and `document.comment`; nothing is written with neither, or with
  `specs.agent_drafting` off for them. Once per document and head commit (`agent:links:<head>` suggestions; one comment
  per path), so a retried check writes nothing twice. RPO-1: only the links into the repository that was read are
  rewritten or commented; one that names it keeps the name, the note or comment names the repository, and its source
  is `links:<head>:<connection>`. A compare that fails is logged `specs.links.follow_failed` and
  the statuses are still written; anything the comparison cannot tell (not listed, renames to several folders, a
  commit a force push took away) is left `missing` (`specs.links.follow_skipped`). Logs `specs.links.followed` (counts,
  a short commit: never a path). On GitLab the comparison is `GET /projects/:id/repository/compare` (RPO-2.1).
- **Code coverage** (BRN-2, `design-docs/coverage.ts`): for each connected repository (at most 50), the files the code
  index takes (`classifyPath` of `@nexgile/shared/codebase-index/file-rules`, no submodule or symbolic link) in the
  link checks' tree of its default branch head (cached; the head the cache saw in the last 30 seconds), less the
  connection's specs and steering folders and the export paths of system design documents bound to it. A file is
  covered when a code link of a live document (not deleted, not in a deleted spec) into that repository
  (`linkRepositorySql`) names it or a folder above it. The answer has the counts, the documents that cover at
  least one file, the code links into it, two levels of folders (at most 500 rows, top-level ones first) and the
  uncovered folders by name (top-level ones with nothing covered, and empty second-level ones of a top-level one that
  has some; at most 200). Each other file has one reason (CIX-1, `leftOut`: `LeftOutCounter`'s rows by reason and
  extension or folder, at most 40, and `manyUnknown` past 5 % of unknown types); `projectLeftOut` names a row's files,
  404 for a repository not connected and 503 when GitHub does not answer. A repository GitHub cannot read answers why (`failureOf`'s errors), `not_supported` for one
  that is not GitHub's, and every one `paused` while `specs.repo_sync` is off (no GitHub call, and the route still
  answers 200). The Design page's panel and MCP's `get_code_coverage` answer the same `projectCoverage`; logs
  `specs.coverage.repository_failed` (connection, error, GitHub's status), never a path.
- **Submodules** (RPO-11, `design-docs/submodules.ts`; kill switch `specs.submodules`): `submodulesOf` reads the tree's submodule
  entries and `.gitmodules` at the commit, places each (`locateSubmodule` of `@nexgile/shared/codebase-index/git-pointers`: a
  connection of the project, or why it is none) and goes on in a connected one at the pinned commit, three levels down and 100 in all. The link
  check looks a link's path up there (`linksIntoSubmodules`) and writes `submodule_repository_id` and `submodule_path` of
  `spec_document_links`; every reader of links takes the pair where it is set (`linkFileRepositorySql`, `linkFilePathSql`;
  `''` is the whole repository), so the coverage, the drift checks, a rule's evidence and the linked documents count the file for
  its own repository. Connecting a repository checks documents with undecided links again, disconnecting it clears the pair. The
  coverage names the submodules of each repository (`submodules`). No request goes to a repository that is not connected. Logs
  `specs.submodules.unavailable` and `specs.coverage.submodules_failed` (connection, error, status), never a path.
- **A document about a release** (RPO-10, `document-release.ts`). `spec_documents.code_release_id` names a release of the project. The link
  check asks the host for the commit of the release's branch, tag or commit (`getReleaseCommit`) and reads its files (`treeAt` in
  `submodules.ts`): from the whole list on GitHub, from the folders of the links on GitLab, Azure DevOps and Bitbucket. These lists are never kept as
  the default branch's. The document is in no list about the default branch: the checks after a push to it, the drift checks,
  `list_linked_documents`, the coverage of today. A push to the release's ref, a changed or a deleted release queues a check.
  `release_not_found` and `release_without_code` are answers, not failures: they are not tried again and not counted as errors.
- **Path picker.** The tree of the link checks, searched with `fuzzyFilter` (`@nexgile/shared/search`): a name that
  starts with the query's last word first, then the shorter name, then the fuzzy rank; the branch head is asked at
  most every 30 seconds per repository. `q` is 1 to 200 characters (400 otherwise); a repository not connected to the
  project is 404; 503 when the GitHub App is not configured or GitHub does not answer.
- **Limits.** 200 system design documents a project (422 `limit_reached`, `design_documents_per_project`); 256 KB of
  Markdown each; 500 code links checked a document; link checks on request 6 a minute, path searches 60 a minute and
  code coverage reads 30 a minute per person (one rate-limit rule each: two rules with the same key and window share
  one bucket).
- **Audit.** `specs.design_document.created|updated|export_path_changed|deleted` (scope, repository, field names,
  never paths or text); `specs.design_category.created|updated|deleted` (DOC-3: text length, field names, document
  count; never a name or text); `specs.document.release_changed` (RPO-10: the two releases' ids). A failed rebuild of a document's links logs `specs.links.rebuild_failed` (document id, revision,
  error name) and is made again at the next revision.

## Agent jobs

`src/specs/agent-jobs/` is SAG-01's agent drafting: "Draft with agent" and "Ask agent" on a spec document (requirements,
bugfix, design, tasks) or one of the project's three steering documents (`product`, `tech`, `structure`). A job runs one
read-only turn in the spec project's agent workspace (PLT-07's `createAgentWorkspace`, owned by the project's owner, kept
in `spec_projects.agent_workspace_id`), and the answer becomes whole-block SPC-04 suggestions with `source: 'agent'`,
by the person who asked. Nothing is applied until a person accepts it.

**Endpoints** (schemas and route ids in `packages/platform-client/src/schemas/specs-agent-jobs.ts`, all under
`/api/v1/orgs/:orgId`):

| Route | Id | Action |
|---|---|---|
| `POST /spec-projects/:projectId/agent-jobs` `{ kind, target, specId?, documentId?, instruction?, selection?, sources? }` | `specs.agentJobs.create` (202 `{ job }`, `Idempotency-Key`) | by kind: `specs.document.edit` (draft, refine, `feature_update`, `requirement_form`), `specs.document.suggest` (`analyze_requirements`), `specs.workItem.write` (`check_against_code`) |
| `GET /spec-projects/:projectId/agent-jobs?specId=&documentId=&status=&kind=&limit=&cursor=` | `specs.agentJobs.list` | `specs.project.view` |
| `GET /agent-jobs/:jobId` | `specs.agentJobs.get` | `specs.project.view` |
| `POST /agent-jobs/:jobId/cancel` | `specs.agentJobs.cancel` | the person who asked or a project Admin |
| `GET /spec-projects/:projectId/agent-readiness` | `specs.agentJobs.readiness` (`{ ready, reason, canFix, connection, hostedModel? }`, ACC-2; `hostedModel` `in_use` or `turned_off`, ACC-5) | `specs.project.view` |
| `GET /agent-jobs/:jobId/status-proposals` | `specs.statusProposals.list` | `specs.project.view` |
| `POST /status-proposals/:proposalId/accept` | `specs.statusProposals.accept` | `specs.workItem.write` |
| `POST /status-proposals/:proposalId/reject` | `specs.statusProposals.reject` | `specs.workItem.write` |
| `POST /agent-jobs/:jobId/status-proposals/accept-all` | `specs.statusProposals.acceptAll` (`{ accepted, proposals }`) | `specs.workItem.write` |

- **Create** (`createAgentJob`, service.ts; SAG-04, SAG-05, SAG-06 and SAG-08 call it with their own kinds, registered
  with `registerAgentJobKind`): the kill switch, the kind's target and permission (document-kinds.ts: 422
  `invalid_target`, 409 `phase_gate` with `gateBlockReason`'s text, 409 `phase_approved`, 422 `document_too_large`
  over 200,000 characters without a selection), one job not final per document (409 `job_running`, naming who started
  it), text PostgreSQL cannot store (400: NUL; half of an emoji, in a selection cut inside one, becomes U+FFFD), the
  per-person hour, the day's cost and PLT-11's `specs.agent_jobs.daily`; a person's job also needs an AI connection
  the agent can use (ACC-2, below: 409 `agent_not_ready` with `details.reason`, nothing queued or counted); on
  Nexgile's own model (ACC-5, `modules/ai-settings/hosted-model.ts`) the day's cost limit is
  `PLATFORM_HOSTED_MODEL_DAILY_COST_USD` and the plan's `ai.cost_estimate_microusd.monthly` must have room for the job's
  cap (402 `quota_exceeded`); then the row (`queued`), the
  `specs.agent_job.dispatch` job (dedupe key `agent-job:<jobId>`, 4 attempts), the `specs.agent_jobs` usage record and
  `specs.agent_job.requested`, in one transaction under the organisation's agent-jobs lock.
- **Dispatch** (dispatcher.ts, worker role): skips a job that is not `queued`; with the kill switch off it ends
  `refused`; without an AI connection the agent can use (an automation's job, or Nexgile's model turned off since the
  request) it ends `refused` / `no_ai_connection` with the reason in `error_detail`, and no runner is woken; on
  Nexgile's model the request names `llmConnection: org-platform-default`, the connection PLT-15's AI settings give the
  organisation's Specs agent workspaces only; at `SPECS_AGENT_ORG_CONCURRENT_JOBS` it waits 10 s; otherwise it builds the prompt from the stored Markdown,
  marks the job `dispatched`, enqueues its watchdog, opens `specs:agentJobFinished` and calls `specs:runAgentJob`
  (PLT-15, service `specs-agent`, `wake: true`). A runner that cannot be reached is retried with PLT-02's backoff and
  ends `runner_unavailable` after the 4th attempt. The wait reads the job every 2 s (a cancel stops the runner's turn)
  and the kill switch every 10 s.
- **Nexgile's model** (ACC-5, ADR 0018, `src/modules/ai-settings/hosted-model.ts`): offered to an organisation when
  `PLATFORM_HOSTED_MODEL_API_KEY` is set and the rollout flag `specs.hosted_model` allows it; in use there while no
  default shared connection is set, its owners have not turned it off (`GET`/`PUT /ai-hosted-model`, `ai.hostedModel.get`
  with `org.read`, `ai.hostedModel.put` with `billing.manage`, audited `ai_hosted_model.updated`) and its allowed models
  let one through. Readiness is then ready with `hostedModel: 'in_use'`, jobs and Ask the agent turns name
  `org-platform-default` (a chat on its own model of AGT-7 keeps it, and the organisation's own limits; agent-chat
  `turnOnHostedModel`), and the heartbeat of an agent workspace raises the AI settings version when that changes
  (`syncHostedDelivery`). Docs: [docs/cloud/organisation-ai.md](../../docs/cloud/organisation-ai.md#nexgiles-model).
- **Recommended, Strong and Quick** (CWK-7, `src/modules/ai-settings/model-words.ts`): an organisation says once which model stands
  behind each word (`GET`/`PUT /ai-model-words`, `ai.modelWords.get` with `org.read`, `ai.modelWords.put` with `org.update`, audited
  `ai_model_words.updated`; `org_ai_policies.model_words`), and a work item, a run, an automation and a skill name a word. An automation's
  job keeps it in `agent_jobs.model_word`; the dispatcher asks `modelByWord` for the connection and the model (`AgentJobKind.work`: checking is hard work).
  A person's job names none. A run gets the models of its agents when a round starts (`src/handoff/models.ts`). `specs.modelWords.get` tells a
  project what the words stand for. The kill switch is `specs.model_words`. Docs:
  [docs/cloud/organisation-ai.md](../../docs/cloud/organisation-ai.md#models-for-hard-and-for-simple-work).
- **The Specs read tools** (KB-1.2): `draft` and `refine` get them while `specs.agent_job_tools` and `specs.mcp` are
  on for the organisation and the person who asked (the dispatch transaction reads the organisation's slug and the
  project's key for the prompt; `AgentJobBuildContext.specsTools`, `AgentJobRequestPlan.specsTools`). The request's
  `mcp` is `SPECS_AGENT_MCP_URL` and a `specs:read` token of that person (HND-06's `issueInternalAgentToken`, client
  `nexgile-specs-agent`: with no turn and no `specs:write`, the read tools only, never AGT-2's writes), living `SPECS_AGENT_JOB_TIMEOUT_MS` plus 60 s, at most 900 s
  (`agentJobTokenSeconds`). It is revoked when the wait ends and on every path that does not reach it (a runner that
  cannot be reached, a checkout error, a job canceled meanwhile); one that cannot be issued leaves the job without tools.
  The runner (`spec-agent-jobs.ts`) gives the session a `specs-job-<id>` source with read-only patterns
  (`SPEC_AGENT_READ_TOOL_PATTERNS`) when the server answers, and answers `toolsReachable`; a `read_knowledge_file` page
  through a `specs-job-`/`specs-chat-` source gets the guide cap of large tool results (`isSpecsKnowledgeRead`), so it
  reaches the model whole, not summarized; the log line `specs.agent_job.dispatched` says `specs_tools` (`on`, `off`,
  `unreachable`). Snippets carry their file's id (`file-id`) for `read_knowledge_file`. Never logged: the token.
- **Chosen sources** (GRN-6.1, sources.ts): `draft` and `refine` take `sources`, 1 to 20 of AGT-4's references but a
  member (`AgentJobSource`: `document` with an optional `headingId` or `passage`, `workItem`, `feedbackItem`, `theme`,
  `knowledgeFile`; passages at most 64 KB in all; 400 `validation_failed` for another kind of job). `checkedJobSources`
  resolves each with the person's rights in the job's project, as AGT-4's `checkedReferences` does: one of another
  project or organisation, deleted, made up or that the person may not read answers 404 `not_found` with
  `details.reason: 'source_not_found'` and the source's `index`, before anything is queued or counted; the same item
  twice is kept once. The job keeps them in `agent_jobs.sources` (migration 0115) and answers them as `sources`
  (`{ kind, id, label, passage }`); `specs.agent_job.requested` counts them (`source_count`). At dispatch
  (`promptJobSources`) each is read again as the person who asked; one they may no longer read, or that is gone, is
  left out and the prompt says how many were. With the Specs read tools the prompt names, for each document, section,
  work item and knowledge file, the tool and the argument that read it (`read_spec_document`, `get_work_item`,
  `read_knowledge_file`, `view_knowledge_image`), and holds the text of passages, feedback items and themes only;
  without the tools it holds every source's text. Texts share `JOB_SOURCE_PROMPT_CHARS` (100,000 characters), the
  shorter whole first, the rest cut and marked. Each source sits in an `<untrusted_source>` tag; the agent is told to
  cite `(Source: <title>, <section>)`, and each suggestion's note lists the citations of picked sources its text holds
  (`specAgentSourceCitations`, `@nexgile/spec-model`). The kill switch `specs.agent_job_sources` (default on) refuses
  a request with sources (403 `feature_disabled`) and leaves the sources out of jobs dispatched while it is off.
- **Guesses** (GRN-6.2, document-kinds.ts `writeGuessComments`): a `draft` or `refine` that a person asked for is
  dispatched with `guesses` while `specs.agent_job_guesses` is on (default on): the prompt's "Where you had to guess"
  asks for a fenced `guesses` block after the document, one JSON line `{ "quote", "text" }` per place where the agent
  assumed something nothing it read gave it. `parseSpecAgentGuesses` (`@nexgile/spec-model`) reads the last such
  block: at most `SPEC_AGENT_GUESSES_MAX` (10), a quote of at most 300 characters and a text of at most 1,000, the
  same quote once. When the answer made suggestions, each guess becomes an SPC-05 thread (`createThread` with a quote
  anchor, stored as a `range`) by the agent for the person who asked (`source: 'agent'`, `source_ref` with the run's
  `agentRunId` and model; an automation's job, by the automation), with the person's rights, so the comment limits
  and the secret check apply: a guess whose quote is not in the document, or is there twice, or whose text holds a
  credential, is left out; any other error stops the rest (log `specs.agent_job.guesses_stopped`). The job keeps how
  many it made in `agent_jobs.guess_count` (migration 0121) and answers `guessCount`; `specs.agent_job.finished`
  carries `guess_count` when there were any. The kill switch is read at dispatch and again when the answer arrives:
  off, the agent is not asked and an answer's guesses are ignored. Ask the agent (`agent-chat-prompt.ts`) is told
  the same: a guess while it drafts or changes a document is a `comment_on_document` thread on that passage.
- **The web app's box** (GRN-6.2, `apps/web/src/specs/agent/`): Draft with agent opens the Agent tab's box as Refine
  does (`Composing.kind`), with **Use these sources** (`SourcesPicker.tsx`, `sources.ts`) while
  `specs.agent_job_sources` is on: Ready knowledge files of the project and the organisation
  (`specs.knowledge.*.list`), and with a search of two characters or more the project's documents and work items
  (`specs.search.query`), the job's own document left out; at most 20. The status line counts suggestions and
  guesses, and **Open comments** opens the Comments tab.
- **The answer** (block-diff.ts): the reply's last fenced `markdown` block is diffed block by block against the
  Markdown the prompt used; each run of changed blocks is a suggestion (a run of new blocks split before each heading of
  its level), placed in the live document with SPC-02's `applyServerChange`. A block a person changed meanwhile is
  skipped (`skipped_count`); with a selection only the blocks it touches are proposed.
- **Final statuses**: `succeeded`, `failed` (`runner_unavailable`, `turn_failed`, `cost_limit`, `timeout`,
  `no_document`, `lost`, `too_many_pending`, `target_gone`), `canceled` (`canceled`, `feature_disabled`) and `refused`
  (`feature_disabled`, `no_ai_connection`). The job keeps the model, tokens and cost; its instruction and selection are set to null,
  and its sources lose a passage's text (a check of migration 0115 refuses a final row that keeps one).
  `specs.agent_job.watchdog` ends a job still running `SPECS_AGENT_JOB_TIMEOUT_MS + 60 s` after dispatch `lost`;
  `specs.agent_job.retention` deletes rows after a year.

**The AI connection (ACC-2, readiness.ts)**: the agent works in the project's agent workspace on the organisation's
default shared connection (WEB-17's AI settings, `org_ai_policies.default_connection_slug`). `agentReadiness` answers
the first reason that holds: `feature_disabled` (the kill switch), `no_default_connection` (the policy names none, or
one that is gone), `connection_not_shared` (the default is shared with selected workspaces and the project's agent
workspace is not one of them, or does not exist yet), `connection_failing` (its last reported error is one of
`AGENT_BLOCKING_CONNECTION_ERRORS`, reported in the last 15 minutes: a refused or expired key, or a model that the agent's
own workspace asked for in vain; replacing the key or editing the models clears it, and otherwise the next turn is a try). Any other error (a rate limit, an outage, billing) does not stop the agent: errors are kept until the
connection changes, and those may pass by themselves. `GET …/agent-readiness` answers `canFix` for
organisation owners and admins (`secret.org.manage`) and gives them the connection's last error; nobody gets key data.
`createAgentJob` (a person's jobs) and Ask the agent's `sendMessage` refuse with 409 `agent_not_ready`.

**Limits** (env, [platform-api.md](../../docs/cloud/platform-api.md)): `SPECS_AGENT_JOB_MAX_COST_USD` (1),
`SPECS_AGENT_JOB_TIMEOUT_MS` (600000), `SPECS_AGENT_ORG_DAILY_COST_USD` (25; 402 `quota_exceeded`,
`details.limitKey: 'specs.agent.daily_cost'`), `SPECS_AGENT_ORG_CONCURRENT_JOBS` (3) and
`SPECS_AGENT_PERSON_JOBS_PER_HOUR` (30; 429 `rate_limited` with `Retry-After`, automations not counted). Route rules:
create 30 an hour (a body of at most 512 KiB, for 20 sources and their passages), reads 120 a minute, cancel 30 a
minute per person.

Audit and activity: `specs.agent_job.requested`, `.canceled` and `.finished` (ids, kind, target, status, error code,
token counts and cost; never an instruction, a document or an answer). Metrics: `specs_agent_jobs_total{kind,status}`,
`specs_agent_job_failures_total{kind,error_code}`, `specs_agent_job_duration_seconds{kind}`,
`specs_agent_job_cost_usd{kind}`, `specs_agent_limit_refusals_total{limit}` and `specs_agent_daily_cost_orgs`. The
alerts `SpecsAgentJobsFailing` and `SpecsAgentDailyCostReached` are in `infra/observability/alerts/specs-agents.yaml`
with the runbook [specs-agent-jobs](../../docs/runbooks/specs-agent-jobs.md); the kill switch is `specs.agent_drafting`
(and `specs.agent_job_tools` for the Specs read tools of drafts, KB-1.2, `specs.agent_job_sources` for the sources
a person picks, GRN-6.1, and `specs.agent_job_guesses` for the guesses that become comments, GRN-6.2).

**Agent checks (SAG-08, `agent-jobs/kinds/`)**: two kinds that read a spec and report, in the job's `result` (at most
256 KB; `specs.agent_job.retention` clears it 90 days after the job ended, keeping `counts`).

- `analyze_requirements` (`{ kind, specId }` on a spec's requirements or bugfix document): the desktop's
  `analyzeRequirements` runs in the insert transaction, so `result.deterministic` comes with the 202, before any runner
  call (at most 1,000 findings kept, the counts whole). The agent's answer (`parseAnalyzeRequirementsJobReply`) adds
  `result.agent.findings`; each kept EARS rewrite of a known criterion replaces that criterion's text and SAG-01's block
  diff makes it one suggestion, named by the finding (`suggestionId`); the others carry `rewriteDropped`. No JSON block
  ends the job `failed`/`no_verdict` with the deterministic findings kept.
- `check_against_code` (`{ kind, specId, workItemIds? }`, ids or keys of the spec's items, else its open items): 409
  `no_repository` without a connected repository, 422 `too_many_items` over 100 (`details.max`, `details.count`), 422
  `invalid_target` with none open. The runner reads a detached checkout at `refs/heads/<default branch>` (300 s for the
  call), and its commit is the job's `base_commit`; a checkout that fails ends the job `checkout_failed`
  (`errorDetail` `fetch_failed` or `ref_not_found`). Each `done` or `partial` key of the verdict is a row of `work_item_status_proposals` with the item's
  version when the job started and its evidence masked and cut to 500 characters. The job has no document, so it runs
  beside a draft.
- **Decisions** (status-proposals.ts): accept moves the item to Done with SPC-10's `updateWorkItem` at the stored
  version, as the person, and adds the comment "Marked Done after agent check <job> at <commit>: <evidence>"; an item
  changed since makes the proposal `stale` (409 `stale`), as does accepting a rejected one; a `partial` one answers 400
  `validation_failed`. A second accept answers the accepted proposal unchanged. Accept all done takes each open `done`
  proposal in its own transaction and skips stale ones. Audit: `specs.status_proposal.accepted`, `.rejected` and
  `specs.status_proposals.accepted_all` (once per call), with ids, the state and the commit, never the evidence; metric
  `specs_status_proposals_total{state}`. Route rules: decisions 120 and accept-all 30 a minute per person.

**Feedback from a customer's own application (BTN-1, #1926; migrations `0436_feedback_senders.sql` and
`0437_feedback_senders_indexes.sql`, `src/feedback/senders.ts`, `send.ts`, `sender-gate.ts`; guide
[docs/specs/feedback.md](../../docs/specs/feedback.md#from-your-own-application), security notes
[docs/security/feedback-senders.md](../../docs/security/feedback-senders.md))**: a project's senders, each with a public key that
stands in a page and can only send, a list of addresses (origins) and an optional secret key.

| Route | Id | Who |
|---|---|---|
| `GET /spec-projects/:projectId/feedback-senders` | `specs.feedbackSenders.list` (the public key is null for who may not triage) | `feedback.read` |
| `POST /spec-projects/:projectId/feedback-senders` `{ name, addresses }` | `specs.feedbackSenders.create` (201; 409 `name_taken`, 422 `limit_reached` over 20) | `feedback.triage` |
| `PATCH /feedback-senders/:senderId` `{ name?, addresses?, enabled? }`, `DELETE …` | `specs.feedbackSenders.update`, `.delete` | `feedback.triage` |
| `POST /feedback-senders/:senderId/key` `{ key }` | `specs.feedbackSenders.changeKey` (`key` is the one that ends: pressed twice, it changes once) | `feedback.triage` |
| `POST /feedback-senders/:senderId/secret` `{ secretMadeAt }`, `DELETE …` | `specs.feedbackSenders.makeSecret` (201, the secret this once; 409 `stale` when another one was made since), `.removeSecret` | `feedback.triage` |
| `POST /api/v1/feedback/:key` | `specs.feedback.send` (201 `{ received, picture, files }` with a one-time address for each announced file) | public: the key |
| `PUT /api/v1/feedback/:key/files/:token` | `specs.feedback.sendFile` (the bytes; 200 `{ received }`) | public: the key and the address |

- **The order of the checks** of a message is at the top of `send.ts`. Nothing is cached, so a changed key and a switch count
  from the next request on. `keepRawBody: true` of the route definition gives the handler the bytes a signature is over.
- **CORS** is the gate's (`feedbackSenderGate`, before the binder, `corsByModule`): the sender's addresses only, without credentials.
- **Repeats**: `itemOfMessage` (store.ts), under the sender's row lock. The same `id`, or signature, within a day is that message; the
  same words, kind and person within 60 seconds are the same item (`times`, `last_at`).
- **Files** go through this service (`ObjectService.putFromServer`) after `inspectAttachment`, not through a signed URL of the
  storage: a page of somebody else's cannot be let into the storage's CORS.
- **Metrics and logs**: `feedback_application_rejected_total{reason}`, `feedback_items_total{source="application"}`,
  `feedback_form_request_seconds{route="send"|"file"}`; `feedback.application_rejected` (reason, status),
  `feedback.application_file_no_room`. Audit: `feedback.sender_*`, and `feedback.item_created` with the actor `anonymous`. Kill switch
  `specs.feedback_button`.

**The page Connect (BTN-3, #1928; migration `0494_feedback_connect.sql`, `src/feedback/connect.ts`, `src/feedback/mail/`; guide
[docs/specs/feedback.md](../../docs/specs/feedback.md#connect))**: what a sender's button looks like, a work item for Cowork that adds it, tests, and
feedback by email.

| Route | Id | Who |
|---|---|---|
| `GET /spec-projects/:projectId/feedback-tests` | `specs.feedbackSenders.tests` (the newest 10 of the project) | `feedback.read` |
| `POST /feedback-senders/:senderId/work-item` | `specs.feedbackSenders.workItem` (200 `{ sender, workItem }`; the open item of before, with the text of now, or a new one) | `feedback.triage` |
| `GET`, `POST` `{ replace? }`, `DELETE /spec-projects/:projectId/feedback-mail` | `specs.feedbackMail.get`, `.make`, `.remove` | `feedback.read`; `feedback.triage` |

- **The text of the work item** is `agentTask` of `@nexgile/feedback-button/prompt`, the one that the page copies. The address of the app, the key and the
  settings come from the database, never from the request.
- **A test** (`test: true` of `specs.feedback.send`) is stored in `feedback_tests` and nowhere else; the job `feedback.tests_sweep` deletes it after a day. From the
  app's own origin only tests are taken.
- **An email** comes through `POST /api/v1/webhooks/mail` (SRC-13) and goes to the project's inbox when its address is one of `feedback_mail_addresses`.

**Alarms from production (BTN-4, #1929; migration `0466_feedback_alarms.sql`, `src/feedback/alarms/`; guide
[docs/specs/feedback.md](../../docs/specs/feedback.md#alarms-from-production))**: a monitoring tool posts to a project's address, and the same alarm
stays one item of source `alarm`.

| Route | Id | Who |
|---|---|---|
| `GET /spec-projects/:projectId/feedback-alarms` | `specs.feedbackAlarms.read` (`{ address }`, null for none; never the secret) | `feedback.read` |
| `POST /spec-projects/:projectId/feedback-alarms` `{ madeAt }` | `specs.feedbackAlarms.make` (201 with the address this once; `madeAt` is when the one that ends was made, else 409 `stale`) | `feedback.triage` |
| `PATCH …` `{ enabled }`, `DELETE …` | `specs.feedbackAlarms.update`, `.remove` | `feedback.triage` |
| `POST /api/v1/feedback/alarms/:secret` | `specs.feedback.alarm` (200 `{ received, alarms }`) | public: the secret |

- **Reading** (`read.ts`): each form is known by its fields; the stored examples are in `__tests__/examples`. `hide.ts` takes out keys, servers and
  addresses of people before anything is stored. `same.ts` makes the mark (SHA-256) before that, so that two servers stay two.
- **Counting** (`count.ts`): one transaction at a time for an address, under its row lock. Calls that wait are stored together (`batches`,
  receive.ts, at most 50), so 600 calls in a second are a dozen transactions. Counting changes neither `updated_at` nor the activity.
- **What was merged before** (`look.ts`, `merges.ts`): the job `feedback.alarm_look`, 15 seconds after an alarm began or came back, every five
  minutes for a project at most.
- **What the agent is told** (`view.ts` `alarmFactsOf`): in the prompts of a theme's verdict and of Suggest themes, and as `alarm` of the MCP tool
  `get_feedback_item`. An alarm that goes on, or comes and goes, asks for no new verdict; one that began after a merge does.
- **Metrics and logs**: `feedback_alarms_total{tool,outcome}`, `feedback_alarm_rejected_total{reason}`,
  `feedback_form_request_seconds{route="alarm"}`; `feedback.alarm_rejected`, `feedback.alarms_looked_at`, `feedback.alarm_look_failed`. Audit:
  `feedback.alarm_address_*`, and `feedback.item_created` with the actor `webhook`. Kill switch `specs.feedback_alarms`.

**When it is live (FDB-3, #1925; migration `0474_theme_lives.sql`, `src/feedback/live.ts`, `lives.ts`, `tell.ts`, `told.ts`; guide
[docs/specs/feedback.md](../../docs/specs/feedback.md#when-it-is-live))**: a theme is live, comes back, and the people who wrote are told once.

| Route | Id | Who |
|---|---|---|
| `POST /themes/:themeId/live` `{ on?, version? }` | `specs.themes.live` (200 with the theme, also when it was live already) | `feedback.triage` |
| `DELETE /themes/:themeId/live` | `specs.themes.notLive` | `feedback.triage` |
| `POST /themes/:themeId/live/message` `{ live, toldAt, subject, words }` | `specs.themes.tell` (409 `conflict` with the reason `not_live`, `told_already` or `nobody`) | `feedback.triage` |
| `DELETE /themes/:themeId/live/message` | `specs.themes.holdMessage` (it does not go out by itself) | `feedback.triage` |
| `DELETE /feedback/:itemId/sender` | `specs.feedback.forgetSender` (the name and address, from every item of the project they stand on) | `feedback.triage` |

- **What a page shows** is `live` of a theme's own answer: `now`, `back`, `told` and `tell` (null for who may not send), and `liveSince` in the list.
  None of it says who wrote or what their address is.
- **When it is live** (`settleLive`, inside `lookAtTheme`, ten seconds after a change): every work item of the theme is Done and in a release that is
  out. A merged pull request alone never says it. A person says it with the route, or with the status `shipped`.
- **Who is told** (`audienceOf`): who wrote before it was live, or on an older version than the fix. Outsiders only with `submitter.agreedAt`; members in Nexgile
  (`specs.feedback.live`); reports through a ticket are listed, for a person to answer there.
- **Once**: `feedback_told_items` has a unique key for a report and a theme, and one for a report as a whole. All of it runs under the theme's row lock.
- **The email** `feedback.live` goes through the outbox. The sender asks `mayStillTell` before it and writes what became of it with `noteTold`, in the
  transaction of its own row. Its link (`UnsubscribeScope` `feedback`) deletes the address; the copies in the outbox go with the job `feedback.forget_emails`.
- **By itself** (`feedback_forms.tell_by_itself`, only after a person sent one in the project): the job `feedback.tell_by_itself`, ten minutes after it is live,
  with words that name nothing of the team's. A theme that a person marked as live always waits for a person.
- **Activity, audit and logs**: `specs.feedback.theme_live`, `.theme_not_live`, `.theme_back`, `.people_told`, `feedback.sender_forgotten`: numbers only. Kill switch
  `specs.feedback_told`.

**Suggest themes (SAG-05, `src/feedback/group-feedback-kind.ts`, `proposals.ts`, `theme-proposal-routes.ts`)**: the
kind `group_feedback`, created only by `POST /spec-projects/:projectId/feedback/suggest-themes`
(`specs.feedback.suggestThemes`, `feedback.triage`, 202 `{ job }`, 10 an hour per person; 422 `invalid_target` with
`details.reason: 'no_new_items'`). Its prompt (`buildGroupFeedbackPrompt`, `@nexgile/shared/specs/feedback-grouping`)
holds the oldest 200 New items without a theme (key, title, 500 characters of the body) and the open themes, as
untrusted data, never a sender, metadata or file; the turn gets no working folder (`AgentJobRequestPlan.noFiles`).
`result.counts` has `items` and `more` at once, then `proposals`, `newThemes` and `skipped`. Each kept assignment is a
`theme_proposals` row (an existing theme, or `new_theme` `{ ref, title, description }`), written once per job under the
job's row lock; no JSON answer ends the job `no_verdict`.

| Route | Id | Action |
|---|---|---|
| `GET /agent-jobs/:jobId/theme-proposals` | `specs.themeProposals.list` | `feedback.read` |
| `POST /theme-proposals/:proposalId/accept` | `specs.themeProposals.accept` | `feedback.triage` |
| `POST /theme-proposals/:proposalId/reject` | `specs.themeProposals.reject` | `feedback.triage` |
| `POST /agent-jobs/:jobId/theme-proposals/accept-all` | `specs.themeProposals.acceptAll` (`{ accepted, proposals }`) | `feedback.triage` |

The job routes resolve `feedback_job` (another kind of job is 404 there) and decisions `feedback_theme_proposal`.
Decisions run in their own transactions and take the job's row lock, so a new theme is made once (every proposal of
the job naming its ref then points at it); the item gets the theme and Triaged through `triageItem` with its version.
An item triaged meanwhile, or a theme gone, makes the proposal `stale` (409 `stale`, stored before the answer).
Audit: `feedback.proposals_accepted` (`{ project_id, jobId, count }`, once per call) and `feedback.proposal_rejected`,
besides the theme's and the item's own rows. Route rules: decisions 120 and accept-all 30 a minute per person.

**The project agent's feedback writes (FB-3, `src/mcp/tools/feedback-writes.ts`, `get-feedback-item.ts`,
`get-feedback-theme.ts`, `src/feedback/agent-changes.ts`)**: no new route. The MCP reads `get_feedback_item` and
`get_feedback_theme` (`feedback.read`, every client) and the agent-only writes `triage_feedback`,
`update_feedback_theme` and `merge_feedback_themes` (`feedback.triage`): a chat turn's call adds a `feedback` proposal
to the answer (Apply above); an automation run's call is held by AUTO-1.2's pending calls (Confirm by default,
`automations/agent-prompt.ts` `AGENT_FEEDBACK_WRITE_TOOLS`; `beforeHold` checks it first) and, approved, made as the
run-as person with `stale: false` on the item as it is then; an automation never moves an item a person triaged
(`version_conflict`, `already_triaged`). `triage_feedback`'s `also` (FDB-1) quotes the item in a theme for each further wish of the
message, in the same transaction. `specs.feedback.created`'s activity data carries the item's `number`, so its
run's trigger summary names `feedback` (`FB-n`). Kill switch `specs.feedback_agent` (registry; tools unlisted and
`feature_disabled`, Apply 403, the run's first message without the writes, the Recommended entry `triage-feedback`
hidden). No migration.

**Quotes (FB-1, `src/feedback/routes.ts`, `service.ts` `addQuote` and `removeQuote`, `store.ts`)**: words of a feedback
item quoted in a theme, one `feedback_quotes` row each (the exact text, 1 to 1,000 characters, and its `start` and
`end` in the item's body in UTF-16 code units).

| Route | Id | Action |
|---|---|---|
| `GET /themes/:themeId/quotes` | `specs.themeQuotes.list` (`{ quotes, total }`, newest first, at most 500) | `feedback.read` |
| `POST /themes/:themeId/quotes` | `specs.themeQuotes.create` (`{ itemId, text, start, end }`, 201 `{ quote }`, `Idempotency-Key`) | `feedback.triage` |
| `DELETE /feedback-quotes/:quoteId` | `specs.themeQuotes.delete` | `feedback.triage` |

The create checks the words with `checkQuoteFields` against the item's body (422 `invalid_feedback`, `body.text`,
rule `required`, `max_chars` or `not_in_item`, also for offsets that split an emoji) and that the item is of the
theme's project (400 `validation_failed` naming `body.itemId`), under the item's row lock so an item holds at most 100
quotes (422 `limit_reached`). The same theme, item and place answers the quote that is there. The delete resolves
`feedback_quote`. An item's answer lists its `quotes` (with their themes, in body order), a theme's answer and the
themes list hold `quoteCount`, and `specs.themes.list` takes `sort` (`number`, `quotes`, `items`). Audit:
`feedback.quote_added` and `feedback.quote_removed` (`{ project_id, theme_id, item_id, start, end }`, never the words).
Route rules: reads 600 and writes 120 a minute per person, as the other feedback routes.

**A theme's details (FB-2, migration `0141`, `src/feedback/service.ts` `updateTheme`, `store.ts` `themeExtras`,
`listThemes`, `sortThemes`)**: `feedback_themes` gains `type` (`bug`, `feature_request`, `enhancement`, `other`, null),
`priority` (the work item priorities, default `none`), `feature_id` (a `spec_documents` row of the organisation, set
null when it is deleted), `assignee_id` (`users`, set null when the person is deleted) and `brief` (Markdown, 1 to
8,192 bytes); `feedback_theme_labels` holds its labels (the project's `work_item_labels`, removed with the label or
the theme; RLS by organisation). `PATCH /themes/:themeId` (`specs.themes.update`, `feedback.triage`) takes `type`,
`priority`, `featureId`, `assigneeId`, `labels` (names: at most 20, none twice in any case; a name the project lacks
is created as `labelIds` does for work items) and `brief` (trimmed; blank clears it), null clearing each. The feature
must be a live feature of the theme's project and the assignee a person with `feedback.triage` on it (else 400
`validation_failed` naming `body.featureId` or `body.assigneeId`); the brief goes through `checkThemeFields` (422
`invalid_feedback`, rule `max_bytes` or `control_characters`). A refused field leaves the whole call unsaved; a call
that changes nothing writes no audit row. Audit `feedback.theme_updated` lists the changed `fields`, never the brief.
`specs.members.put` and `.remove` call `unassignThemesUnlessTriager`, so a person who leaves a project or loses
`feedback.triage` on it stops owning its themes. A theme's answer and the themes list hold `type`, `priority`,
`feature` (`{ id, name, title }` of a live feature, else null), `assignee` (`{ userId, name, former }`: `former` once
they left the organisation, whose name PLT-04's `users` policy then hides), `labels` (`{ id, name, colour }`, by name)
and `hasBrief`; only the theme's answer holds `brief`. `specs.themes.list` takes `type` (or `none`), `priority`,
`feature` (an id or `none`, which also matches a feature in the trash), `assignee` (an id, `me` or `none`; `me` with a
token of no person matches nothing), `label` (any case) and `sort` (`number`, `quotes`, `items`, `priority`, `type`,
`feature`, `assignee`, `labels`: missing values last, ties by number), and answers `{ items, labels }`, `labels`
being those the project's themes have, for the filter. `GET /documents/:documentId/connected` lists the themes set to the feature with `via`
`feature`. The organisation export's `themes.json` holds the new columns (`feedback_theme_labels` is not exported:
its labels are in `work_item_labels`).

**A theme's business case (SCP-8, #1059; migration `0167_theme_cases.sql`, `src/feedback/cases.ts`, `case-routes.ts`,
`case-reminders.ts`; guide [docs/specs/feedback.md](../../docs/specs/feedback.md#business-cases))**: at most one row of
`feedback_theme_cases` per theme, and its decisions in `feedback_theme_decisions`, never changed or deleted.

| Route | Id | Right |
|---|---|---|
| `GET /spec-projects/:projectId/theme-cases?sort&state&themes` | `specs.themeCases.list` (at most 1,000, with their theme) | `feedback.read` |
| `PUT /themes/:themeId/case` `{ state, …fields, updatedAt }` | `specs.themeCases.save` | `feedback.triage` |
| `DELETE /themes/:themeId/case` | `specs.themeCases.remove` (204; only one nobody decided) | `feedback.triage` |
| `POST /themes/:themeId/case/decisions` `{ decision, reason, laterOn?, updatedAt }` | `specs.themeCases.decide` (201, `Idempotency-Key`) | `feedback.triage` |
| `POST /themes/:themeId/case/result` `{ result, note? }` | `specs.themeCases.result` | `feedback.triage` |

- **States.** `idea`, `working` and `to_decide` are open and written by `PUT`; `yes`, `no` and `later` come from a decision
  only and close the case. A theme's answer holds `case` (null without one) and `casesOn`, the lists `caseState`.
- **Refusals.** 409 `version_conflict` (`details.current`) for a version that is not the one seen, 409 `case_decided` for a
  change of a decided case, 422 `case_reason_same` for the last decision's reason said again (any case and spacing), 409
  `case_not_shipped` for a result without a shipped yes, 422 `limit_reached` past 199 decisions
  (`decisions_per_theme_case`), 403 `feature_disabled` while `specs.theme_cases` is off (reads go on).
- **Dates.** The worker's `specs.theme_cases.due` runs every hour: it finds the cases due with the system role (ids only)
  and writes each inside its own organisation, where the date, the switch and the archived state are checked again.
  A `later` reads as `to_decide` from its UTC day on, written or not. Notifications `specs.theme_case.returned` and
  `specs.theme_case.value_check` go to the person who decided and the theme's assignee, once.
- **A spec from a yes.** `specs.themes.createSpec` puts the case at the start of the new spec's first document and keeps it
  as its first requirement source (`caseIntroduction`, `caseStatement`).
- **The agent.** `update_feedback_theme` takes a draft as `case`; `@nexgile/spec-model/theme-case` refuses a number that is
  neither in the source it names nor marked as a guess. `applyCaseDraft` writes it as the person who applies it.
- **Events**: `feedback.case_saved`, `case_removed`, `case_decided`, `case_returned` and `case_result`: ids, field names
  and states, never a text, a reason or an amount.

**What a theme is (FDB-1, #1923; migrations `0426_theme_verdicts.sql` and `0427_theme_verdict_jobs_index.sql`,
`src/feedback/verdicts.ts`, `verdict-*.ts`, `theme-verdict-kind.ts`; the rules are pure, in
`@nexgile/spec-model/feedback-verdict`; guide [docs/specs/feedback.md](../../docs/specs/feedback.md#what-a-theme-is))**: known, new, a
bug, back again or not clear, in `feedback_theme_verdicts`, the newest row counting.

| Route | Id | Right |
|---|---|---|
| `POST /themes/:themeId/verdict` | `specs.themeVerdicts.ask` (answers the state; `pending` while the agent works) | `feedback.triage` |
| `GET /themes/:themeId/verdicts` | `specs.themeVerdicts.list` (the newest 50) | `feedback.read` |

- **One way to a verdict**: `lookAtTheme` (verdict-work.ts), for a person and for the job `feedback.theme_verdict`, with the
  theme's row locked. `ruleVerdict` decides from the dates alone and is the only one that says `back_again`; else the agent
  job `theme_verdict` is started (never by a body of `specs.agentJobs.create`); without an agent `linkedVerdict` reads the links.
- **What starts it**: `queueThemeVerdicts` in the transaction of a change (verdict-queue.ts: triage, quotes, links, the theme's
  words, a merge of themes, a merged pull request) and the activity subscriber `feedback.verdicts` for work items, specs, documents, approvals and
  releases. `facts`, `links` and `rests` are digests: a job too many finds nothing changed and ends.
- **The job** has no repository, no files and no tools, runs on `quickModelOf` the project, costs at most US$0.10, and counts
  into the day's limit. An answer that names something the prompt did not give, or no word of ours, ends it `no_verdict`;
  the verdict there was stays. It stores ids only (`rests_on`), read again when they are shown.
- **Refusals** of a person's question: 403 `feature_disabled` (`specs.feedback_agent`), 409 `agent_not_ready`, 402
  `quota_exceeded`, 429 `rate_limited` (the person's agent jobs an hour). By itself, a refusal leaves the links' answer, and a used-up day is tried again after
  the next UTC midnight.
- **Events**: activity and audit `specs.feedback.verdict_changed` when the answer is another one: ids and words, never a
  sentence.

**What should happen with a theme (FDB-2, #1924; migration `0444_theme_answers.sql`, `src/feedback/answers.ts`,
`answer-routes.ts`, `answer-reminders.ts`, `evidence.ts`; guide
[docs/specs/feedback.md](../../docs/specs/feedback.md#what-should-happen))**: a person raises the work item, fixes it now, writes
a requirement or says not now. One row of `feedback_theme_answers` for each decision; the one that counts has no `ended_at`.

| Route | Id | Right |
|---|---|---|
| `POST /themes/:themeId/answers` | `specs.themeAnswers.give` (201; with an `Idempotency-Key`) | `feedback.triage`; `specs.workItem.write` for `raise` and `fix`, `specs.spec.create` for `write` |
| `GET /themes/:themeId/answers` | `specs.themeAnswers.list` (every decision, the newest first) | `feedback.read` |
| `GET /themes/:themeId/reports` | `specs.themeAnswers.reports` (what people said and where it came from, never who; page by page) | `feedback.read` |

- **One transaction under the theme's row lock**: the priority, the comment, the link, the new item or spec, the record and the
  notifications are written together or not at all. `seen` is the decision the page showed: 409 `version_conflict` with the
  current one when somebody decided meanwhile.
- **`fix` starts nothing**: the page shows what a run costs and starts it (`specs.cloudRuns.create`). Who may not start one
  (`ThemeDetail.next.fix: 'ask'`) sends `specs.theme_answer.asked` to somebody who may (`whoMayStart`).
- **How many people** (`evidence.ts`): `personKey` and `isReportOf` are the one way they are counted, also in LNK-1's
  connections. A week is seven days that end now.
- **`not_now`** is over on its UTC day: every read says so at once (`isOver`), the hourly `specs.theme_cases.due` job writes it,
  queues a look of the agent and sends `specs.theme_answer.returned`.
- **Events**: activity and audit `specs.feedback.theme_answered` and `specs.feedback.theme_answer_returned`: ids and words, never
  a reason. Notifications: `specs.work_item.raised`, `specs.theme_answer.asked`, `specs.theme_answer.returned`.

The web app (`apps/web/src/specs/agent/`, [docs/specs/agent-jobs.md](../../docs/specs/agent-jobs.md)) shows **Draft with
agent** and **Refine with agent** in the document toolbar, **Ask agent** in the selection menu, and the Agent tab: the
document's newest job (`?documentId=…&limit=1`), read every 2 s until final, with Cancel and "Accept all from this run"
(SPC-04's bulk decision with the run's suggestion ids).

Tests: `src/specs/agent-jobs/__tests__/block-diff.test.ts`, `limits.test.ts`, `alerts.test.ts` and `readiness.test.ts`,
`readiness.integration.ts` (ACC-2: each reason, who sees what, the refusals), and
`jobs.integration.ts` (PostgreSQL, SPC-02's rooms, PLT-02's queue and a fake runner: every target, the gates and
refusals, idempotency, two requests at once, Ask agent, the runner's failures and retries, the day's cost with 10
requests at once, the person's hour, the kill switch, cancel, concurrency, the watchdog, retention, audit, metrics,
usage, no AI connection (409, and an automation's job refused with no runner call), and no instruction or answer text
in a log, an audit row or a job payload).

## Ask the agent

`src/specs/agent-chat/` is SAG-09's chat with a spec project's agent. A person asks a question in a project (or on one
of its documents); the agent answers from the specs, the knowledge base and the code, citing what it read, and may
propose changes that become SPC-04 suggestions (**Suggest this change**) or SPC-10 work items (**Create**) only when the
person presses the button. Chats are personal: every read filters on the caller, and someone else's chat answers 404,
the same as a chat that is not there, to project members, admins and other organisations alike.

**Endpoints** (schemas and route ids in `packages/platform-client/src/schemas/specs-agent-chat.ts`, all under
`/api/v1/orgs/:orgId`; every route needs `specs.project.view`, the chat routes then the chat's owner):

| Route | Id | Notes |
|---|---|---|
| `GET /spec-projects/:projectId/agent-chats?documentId=&limit=&cursor=&archived=` | `specs.agentChats.list` | the caller's chats, pinned first, then newest first; `archived` `exclude` (the default), `include` or `only` (AGT-5) |
| `GET /spec-projects/:projectId/agent-models` | `specs.agentModels.list` (`{ default, models }`) | AGT-7; anyone who may read the project; the models of the shared connections that reach the project's agent, within Allowed models (below); 403 `feature_disabled` while `specs.agent_chat_models` is off |
| `POST /spec-projects/:projectId/agent-chats` `{ context?, model? }` | `specs.agentChats.create` (201 `{ chat }`) | 30 an hour; AGT-1's context (below), or `{ documentId }` as before; 404 for a target the person may not read; AGT-7's `model` `{ connection, model }` or null (below) |
| `GET /agent-chats/:chatId` | `specs.agentChats.get` (`{ chat, messages }`) | |
| `GET /agent-chats/:chatId/events?lastEventId=` | `specs.agentChats.events` (Server-Sent Events) | 60 new streams a minute, 5 open per person on an instance (429); `delta`, `done`, and LIV-1's `step` `{ messageId, seq, step }` and `todo` `{ messageId, seq, todo }`, all in one `seq` |
| `GET /agent-chats/:chatId/messages/:messageId/steps?limit=&cursor=` | `specs.agentChats.steps` (`{ items, nextCursor }`) | LIV-1; what the agent did for an answer, in order, 100 a page; the answer itself has `todo` and `stepCount`; 404 for a message that is no answer of the chat |
| `POST /agent-chats/:chatId/messages` `{ text, context?, references?, attachmentIds?, skillId?, delivery?, planOnly? }` | `specs.agentChats.send` (202 `{ messageId, question, answer, delivered }`, `Idempotency-Key`) | 20 a minute; `context` absent: the chat's, `null`: none; AGT-4's `references` (below), 30 at most; AGT-4.2's `attachmentIds`, 20 at most; AGT-3's `skillId` (below), not with `answers`; AGT-9's `delivery` `queue` or `steer` while an answer streams (below; `delivered` `started`, `queued` or `steered`); GRN-7's `planOnly` (below), not with `answers` or a steer; a body of 512 KiB |
| `POST /agent-chats/:chatId/cancel` | `specs.agentChats.cancel` (`{ canceled, message }`) | |
| `DELETE /agent-chats/:chatId/queued/:messageId` | `specs.agentChats.removeQueued` (204) | AGT-9; 60 a minute with the other chat changes; a message of the chat sent with `delivery` that waits or was not asked; 409 `not_queued` once it started; its files go back to the chat's unsent files |
| `DELETE /agent-chats/:chatId` | `specs.agentChats.delete` (204) | the chat is purged 24 hours later |
| `PATCH /agent-chats/:chatId` `{ title?, pinned?, archived?, model? }` | `specs.agentChats.update` (`{ chat }`) | AGT-5; 60 a minute; a title of 1 to 200 characters (400); 10 pinned a person and project (422 `limit_reached`, `details.limit` `pinned_chats`); not `pinned` and `archived` both true; AGT-7's `model` (below); a body of 4 KiB |
| `POST /agent-chats/:chatId/read` | `specs.agentChats.read` (204) | AGT-5; 120 a minute; the chat's finished answers are read |
| `GET /agent-chats/:chatId/export.md?timeZone=` | `specs.agentChats.export` (`text/markdown`, an attachment `<title>.md`) | AGT-5; 10 a minute; every message in order, citations as links, times in `timeZone` (an IANA name; UTC otherwise) |
| `POST /agent-chats/:chatId/messages/:messageId/apply` `{ proposalId }` | `specs.agentChats.apply` (`{ message, proposal }`) | 60 an hour; the person's own `specs.document.suggest` or `specs.workItem.write` (403); `tests.write` for test cases; `feedback.triage` for a feedback change (FB-3) |
| `GET /agent-chats/:chatId/changes` | `specs.agentChats.changes` (`{ chatId, documents, truncated, canDecide }`) | EDT-1; at most 200 documents, the first changed first |
| `POST /agent-chats/:chatId/changes/decide` `{ decision, documentIds? }` | `specs.agentChats.decideChanges` (`{ decision, documents }`) | EDT-1; 30 a minute; per document the person's own `specs.suggestion.decide` |
| `POST /agent-chats/:chatId/attachments` `{ name, contentType, sizeBytes, sha256 }` | `specs.agentChats.createAttachment` (201 `{ attachment, upload, objectId }`, `Idempotency-Key`) | AGT-4.2; 120 an hour; 25 MB, the knowledge types and images (413, 415); 20 not yet sent (422 `limit_reached`) |
| `GET /agent-chats/:chatId/attachments` | `specs.agentChats.attachments` (`{ attachments }`) | AGT-4.2; the chat's files no question took yet, at most 40, oldest first |
| `GET /agent-chats/:chatId/attachments/:attachmentId` | `specs.agentChats.attachment` (`{ attachment }`) | AGT-4.2; 600 a minute with the file route |
| `DELETE /agent-chats/:chatId/attachments/:attachmentId` | `specs.agentChats.deleteAttachment` (204) | AGT-4.2; 120 a minute; 409 `attachment_sent` once a question took it |
| `GET /agent-chats/:chatId/attachments/:attachmentId/file` | `specs.agentChats.readAttachment` (302 to a signed URL) | AGT-4.2; 409 `object_not_ready`, 404 once refused or failed, 410 `gone` |
| `GET /agent-chats/:chatId/shares` | `specs.agentChats.shares` (`{ items }`) | AGT-6; the items the caller's own chat is shared on (404 for anyone else's chat) |
| `POST /agent-chats/:chatId/shares` `{ item }` | `specs.agentChats.share` (201 `{ share }`, `Idempotency-Key`) | AGT-6; 60 an hour with unshare; the caller's own chat, a role with `specs.document.comment` (403); an item of the chat's project (400 `body.item`); a finished answer (400 `chatId`); 20 an item and 400,000 characters a copy (422 `limit_reached`); again on the same item replaces the copy |
| `GET /work-items/:key/shared-chats` | `specs.agentChats.itemShares` (`{ items }`) | AGT-6; `specs.project.view` on the item; `canUnshare` for the sharer and `specs.project.manage` |
| `GET /work-items/:key/shared-chats/:shareId` | `specs.agentChats.itemShare` (the summary with `messages`) | AGT-6; the copy as shared |
| `DELETE /work-items/:key/shared-chats/:shareId` | `specs.agentChats.unshare` (204) | AGT-6; the sharer or `specs.project.manage` (403); 404 once gone |

- **A person's history** (AGT-5, `history.ts`, migration `0130_agent_chat_history.sql`): the chat's own
  `pinned_at`, `archived_at` and `last_read_at`, since a chat is its person's alone. **update** renames (bidirectional
  controls taken out, control characters and line breaks made spaces, then trimmed), pins (at most 10 live pinned
  chats a person has in a project, counted under an advisory lock of the person and project, so two tabs cannot pass
  it together) and archives; archiving unpins, pinning unarchives, and none of them moves the chat in the list
  (`updated_at` stays). A chat is `unread` while an answer finished (done or failed; a canceled one does not count)
  after `last_read_at`; **read** moves it to the latest finished answer, and each question marks the answers before it
  read and brings an archived chat back. **export** writes the chat as Markdown (`Content-Disposition` with the title,
  reserved characters taken out, `chat.md` when nothing is left; `nosniff`, `private, no-store`): the project, the
  start, every question and answer with its time, its items, files and skill, the proposals and a Questions card's
  questions, and citations as links to the web app. None of the three is behind the kill switch `specs.agent_chat`;
  each is the chat's owner's alone (404 for anyone else), with no audit event (a person's own view of their chat).
- **The model of a chat** (AGT-7, `models.ts`, migration `0134_agent_chat_model.sql`): `spec_agent_chats`'
  `model_connection` and `model_id` (both null: the default). **agentModels.list** gives the models of each shared AI
  connection that reaches the project's agent workspace (scope `all`, or `selected` with that workspace; a project
  without one yet lists no `selected` connection) that the AI policy's Allowed models match (`isModelAllowed`, the globs
  the runner enforces), by connection name, and the default: the default connection's default model when allowed, else
  its first allowed model, else none (null when there is no default connection). **create** and **update** take
  `model` `{ connection, model }` (a connection's slug, without `org-`) only from that list, or null for the default:
  anything else is 400 `validation_failed` at `body.model` with the key `specs.agent.chat.model.notAllowed`, and an
  update writes nothing else then. Choosing does not move the chat (`updated_at`). Each turn (`turns.ts`) checks the
  choice again: still offered, the request names `llmConnection` `org-<slug>` and `model`; no longer offered, the turn
  uses the default and the answer is marked `model_fallback` (`modelFallback: true`), while the chat keeps its choice.
  The runner keeps a chat's session only for the same connection and model. With the kill switch
  `specs.agent_chat_models` off the list and a `model` on create or update answer 403 `feature_disabled`, and every
  turn uses the default without the mark. No key is read: names, slugs and model ids only. The personal export carries
  the chat's `model` and each answer's `modelFallback`.
- **A chat's changes** (EDT-1, `changes.ts`): the suggestions with source `agent` and `sourceRef.agentChatId` = the
  chat (made by its agent through the Specs tools, AGT-2, or applied from its answers) and the comments its agent wrote,
  found through two partial indexes (`0097_spec_agent_chat_changes_indexes.sql`). **changes** lists each document the
  chat changed with its title, its spec's slug and name (null for a project document), whether it is approved, the
  chat's suggestions by status and its comments (deleted comments, documents and specs left out), and whether the
  person's role may decide (`canDecide`). **decideChanges** goes through each document with pending suggestions of the
  chat (or each one of `documentIds`, in the list's order) on its own: the person's `specs.suggestion.decide` there
  (else `refused` / `forbidden`, nothing changed), then SPC-04's bulk decision of the chat's pending suggestions there
  (`decideSuggestions` with `agentChatId`; one server change, all or nothing). Each entry says `decided` (with the ids
  decided and skipped: `changed_after_proposal` for a suggestion someone typed in since), `refused` (`forbidden`,
  `document_locked` for an approved document, `not_found` for a document the chat did not change or one deleted
  meanwhile) or `failed` (`unavailable`: that document's change was not stored, its suggestions are pending). One
  document's refusal or failure never stops the next. The activity and audit rows are the bulk decision's
  (`specs.suggestion.accepted|rejected`). Neither route is behind the kill switch `specs.agent_chat`: what the agent
  already suggested can still be decided when chats are off.

- **The context** (AGT-1, context.ts): what the agent reads first. `AgentChatContext` is `{ kind: 'document', documentId,
  headingId? }`, `{ kind: 'workItem', itemId }`, `{ kind: 'feedbackItem', itemId }`, `{ kind: 'theme', themeId }`,
  `{ kind: 'knowledgeFile', fileId }` or `{ kind: 'page', page }` (a project tab's name). The chat keeps the one it was
  started on (`spec_agent_chats.context`; a chat stored as `{ documentId }` reads as a document); each question stores
  its own in `spec_agent_chat_messages.context` (migration 0093; a document's may carry the passage the person
  selected, `{ exact, prefix?, suffix? }`), `{}` for none and null for questions from before. `readableContext` checks
  that the target is the chat's project's (a knowledge file may be the organisation's), not deleted (a work item of a
  deleted spec neither) and the person's to read (`documentAccess`, `knowledge.read` with `specs.knowledge` on); any
  other answers 404 `not_found` with `details.reason` `context_not_found` (so the web app tells it from a chat that is
  gone), on create and send alike, and nothing is stored. The turn reads it again as the person
  (`promptContextOf`) and puts it first in the instructions inside its `<untrusted_…>` tag: a work item with its
  description, a feedback item with its theme (never its submitter), a theme with its newest 20 items, a knowledge
  file's text, a page's name; a heading the document no longer has is left out. A follow-up (`followUp`) carries the
  context only when it changed since the person's previous question, or when they may no longer read it.
- **References** (AGT-4.1, references.ts): what a question points the agent at besides its context (the web app's @
  picker and Add to chat). `AgentChatReference` is `{ kind: 'document', id, headingId?, passage? }` (the whole
  document, the section under a heading, or text the person selected in it), `{ kind: 'workItem' | 'feedbackItem' |
  'theme' | 'knowledgeFile', id }` or `{ kind: 'member', id }` (a person with a role on the project); 30 at most and
  65,536 bytes of passages in all (400 `validation_failed`). `checkedReferences` reads each as the person with
  `readableContext`'s rules, a member by their role on the project: one that is not there or not theirs to read answers
  404 `not_found` with `details` `{ reason: 'reference_not_found', index }` (the first refused) and nothing is stored;
  the same item twice is kept once; a heading the document lacks is dropped. The question stores them in
  `spec_agent_chat_messages.refs` (migration 0100) with what each chip shows as sent (`AgentChatMessageReference`: a
  title, a heading's text, a key, a number, a name; a passage's first 200 characters and its length), and the passages'
  text, which the API never answers. The turn reads them again as the person (`promptReferencesOf`) and puts them right
  before the question inside `<untrusted_reference>` tags (`agentChatReferenceLines`): a document's text or its
  heading's section, a passage, a work item's description, a feedback item's text (never its submitter), a theme with
  its newest items, a knowledge file's text, a member's name and role; their texts 200,000 characters in all
  (`AGENT_CHAT_PROMPT_SOURCE_CHARS`; the shorter kept whole, the longer cut evenly, saying which tool reads the rest),
  and fewer when a message would be over the runner's `SPEC_AGENT_CHAT_PROMPT_MAX_CHARS` (`agentChatFitSources`: the
  references' text gives way, down to their tags alone); one the person may no longer read is left out and counted. A new session's conversation names an earlier question's
  references, without their text. Kill switch `specs.agent_chat_references`: off, a question with references answers 403
  `feature_disabled` and a turn leaves them out. They are in the person's export, and go with the chat.
- **Files** (AGT-4.2, attachments.ts, attachment-class.ts, migration 0112): files the person attaches to a question
  (the web app's drop, paste and paperclip). Each is a PLT-17 object of the class `agent_chat_attachment` (25 MB, the
  browser uploads it) and a row of `spec_agent_chat_attachments` (`uploading`, `processing`, `ready`, `refused`,
  `failed`). The routes above answer 404 for anything but the caller's own live chat, whatever their role. Once stored
  and checked, `agent_chat.attachments.extract` converts a document with the knowledge module's extractor
  (KNOWLEDGE_EXTRACT_MODE, KNOWLEDGE_INGEST_CONCURRENCY) and keeps its text (at most 2,000,000 characters, `too_large`
  past it) and its reading report (`reading_report`, DRD-1, as a knowledge file's); an image keeps its pixels and must be the type it was uploaded as; text with a credential is refused
  (`secret_in_attachment:<rule>:<line>`, never the value); a refused or failed file is deleted. **send** takes
  `attachmentIds` (20 at most; ready files of this chat no question took: 404 `attachment_not_found` with
  `details.index`, 409 `attachment_not_ready` or `attachment_sent`) and keeps their chips on the question
  (`spec_agent_chat_messages.attachments`: id, name, type, size, pixels; the messages answer them as `attachments`).
  The turn puts each file in its `<untrusted_attachment>` tag before the question, a document's text within the
  200,000 characters it shares with the references, an image as a line that says to look at it with the Specs tool
  `read_chat_attachment` (mcp/tools/read-chat-attachment.ts, the chat's own client only: a document's text by pages,
  an image as MCP `image` content for a model that takes images). A file is cited `[file:<id>]` (a `file` citation:
  the file's id, name and type, only a file of the chat that a question sent). Delete chat deletes the files at once;
  the purge and the deletion step `agent_chat.person` with their chats; the daily `agent_chat.attachments.sweep`
  removes uploads never finished (24 hours), refused and failed files (a day), files no question took (7 days) and
  objects left without their row. Kill switch `specs.agent_chat_attachments`: off, an upload and a question with files
  answer 403 `feature_disabled`, a turn leaves the files out and `read_chat_attachment` finds nothing; files already
  attached can still be listed, opened and deleted. The files are in the person's export (`agent-chat-files/`).
- **Skills** (AGT-3, skills.ts, migration 0117): SSK-1's project skills (`spec_documents` of kind `skill`). **send**
  takes `skillId`, one skill of the chat's project the person may read (`documentAccess`; else 404 `not_found` with
  `details.reason` `skill_not_found`, nothing stored; 400 with `answers`). The question stores it in
  `spec_agent_chat_messages.skill_ids` (uuid[], at most 20, a check constraint). The answer records the skills that
  reach the agent, while it streams: the chosen one first once the runner took the turn with it (`recordChosenSkill`;
  not when it was deleted or is no longer readable by then, the switch is off, or the runner refused or could not take
  the turn), and each skill the agent reads with `read_skill` (`recordSkillUse`). The messages answer them as `skills`
  (id, name, title, `deleted`). The turn reads the chosen skill again as the person and puts its instructions (front
  matter removed, at most 60,000 characters) in a `<skill>` tag before the question, as instructions; the instructions
  with tools list the project's skills (50 at most, by category, title and name) for the agent to load with
  `read_skill`. The tools `list_skills` and `read_skill` (mcp/tools/list-skills.ts, read-skill.ts, `specs:read`, the
  chat's own client only) read the chat's own project only when the token is bound to a turn. Kill switch
  `specs.agent_chat_skills`: off, a question with a skill answers 403 `feature_disabled`, a turn leaves skills out and
  both tools answer `feature_disabled`. The ids are in the person's export (`skillIds`).
- **Shared chats** (AGT-6, shares.ts, migration 0128): the owner shares a read-only copy of their chat on a work item
  of its project (`spec_work_item_shared_chats`, one row per item and chat, an upsert on sharing again): the finished
  turns only (a turn still answered is left out whole), each message's text, status, citations, skill titles, a
  Questions card's questions and the answers given; never its references or files. Everyone who may open the item
  reads the copies; the sharer and the project's Admins and Owners unshare (a delete). The copy has no foreign key to
  the chat: it stays when the chat is deleted or purged, is not in the person's export, and goes with the item.
  `read_shared_chats` (mcp/tools/read-shared-chats.ts, `specs:read`, every client) answers an item's copies as one
  Markdown transcript in pages of 100,000 characters; bound to a turn, the chat's own project only. Kill switch
  `specs.agent_chat_sharing`: off, share answers 403 `feature_disabled` and the tool `feature_disabled`; reading and
  unsharing go on.
- **Web search** (AGT-8, [ADR 0017](../../docs/adr/0017-specs-agent-web-search.md), mcp/tools/web.ts, migration 0135):
  `search_web` and `read_web_page` (`specs:read`, a person's turn only: `chatOnly`, an automation's run refused) ask the
  project's agent workspace's runner to open the results page (`SPECS_WEB_SEARCH_URL`, DuckDuckGo's HTML page by
  default) or a page (`specs:agentWebOpen`, service `specs-agent`, as the person, no wake), then judge and cut its
  answer again (`webPageBlock`: a captcha, 403, 429 or 5xx is blocked). Under the answer's row lock they count the
  answer's 8 searches and 20 pages and keep, in `spec_agent_chat_messages.web_reads`, the results and pages (address
  and title, at most 100) and 12-character hashes of the links of the pages read (at most 2,000): `read_web_page`
  opens only one of those or an address the person wrote in the chat (403 `forbidden` otherwise, before the runner is
  asked), and `[web:…]` citations are kept only for those pages (citations.ts, web-reads.ts). The person must still
  have a role on the project. The organisation's setting, `GET`/`PUT /api/v1/orgs/:orgId/settings/specs-web-search`
  (`orgs.specsWebSearch.get|set`: `org.read` and `org.update`, 300 and 60 a minute, audit
  `org.specs_web_search_changed` once per change, `settings.specs.webSearch`, absent is on), and the kill switch
  `specs.agent_web_search` answer `feature_disabled`; a turn's prompt then says web search is turned off here. No query,
  address or page text is logged or audited.
- **Helpers** (LIV-3, helpers.ts, migration `0443_agent_chat_helpers.sql`, [ask-the-agent.md](../../docs/specs/ask-the-agent.md#helpers)):
  with the kill switch `specs.agent_helpers` on and what the organisation set (`GET`/`PUT /api/v1/orgs/:orgId/settings/agent-helpers`,
  `orgs.agentHelpers.get|set`: `org.read` and `org.update`, 300 and 60 a minute, audit `org.agent_helpers_changed`,
  `settings.specs.helpers` 0 to 4, absent is 3), a turn's request carries `helpers`: how many at once, what each is told, and a second
  token of the turn with `oauth_tokens.agent_chat_helper` set. For it the Specs MCP server lists and answers `SPEC_AGENT_HELPER_TOOLS`
  alone (mcp/agent-turn.ts `helperToolRefusal`) and counts it apart from the agent's own calls (`turn:<answer>:helpers`). A runner that is
  older refuses the request, and gets it without helpers. The runner's `helper` events are written with the steps (one `seq`),
  each step names its helper, and the end of the answer ends what still works. The first helper gives the turn a workflow's
  caps (workflow-caps.ts). `GET …/messages/:messageId/helpers/:helperId` is one with what it told the agent, `POST …/stop` ends it
  (60 a minute, 503 `unavailable` while the runner cannot be told); both are the chat owner's, 404 for anybody else. Titles
  and results are neither logged, audited nor in a shared copy.
- **Going on in a new chat** (LIV-6, conversation.ts, summary.ts, summary-turn.ts, migrations `0485_agent_chat_continued.sql` and
  `0486_agent_chat_continued_index.sql`, [ask-the-agent.md](../../docs/specs/ask-the-agent.md#going-on-in-a-new-chat)):
  `GET …/:chatId/memory` (600 a minute) says how much of the chat the next answer gets: it reads the chat as `prepare` does, for the same
  model and without the same files, and asks the same `agentChatMemoryOf` as the prompt. `POST …/:chatId/continue` (30 an hour, 409
  `chat_empty` and `turn_in_progress`, 403 with `specs.agent_chat` off, and every limit of a question) makes, under the old chat's lock,
  one new chat with `continued_from` and a turn with `summary`: `connectionOf` names the quick model (`quickModelOf`), the request has
  `reads: { places: [] }` and no `mcp`, and its end (`endOfSummary`) keeps text and citations only. Pressed again before somebody asked in
  the new chat it answers with that chat, and writes a summary that failed again. `PATCH …/:chatId/summary` corrects it before the first
  question (409 `summary_closed` afterwards). Every later turn's prompt has the summary before the conversation (`summaryOf`), the first
  one in a new session. All three are the chat owner's, 404 for anybody else.
- **Queue and steer** (AGT-9, queue.ts, migration `0140_agent_chat_queue.sql`): a send while an answer streams needs
  `delivery` (409 `turn_in_progress` without it, 400 with `answers`) and the kill switch `specs.agent_chat_queue` (403
  `feature_disabled`). In the chat's lock it checks that at most `AGENT_CHAT_LIMITS.queuedPerChat` (3) messages wait
  (422 `limit_reached`, `details.limit` `queued_messages`), the chat's 200 messages counting the waiting ones (409
  `chat_full`) and, for `queue`, the person's answers of the day counting the waiting ones (429 `rate_limited`); it
  stores the message `queued` (or `steering`) with `delivery` and `queued_at`, and attaches its files and passages as a
  question does. **Queue** answers `delivered: 'queued'`. **Steer** is text only (400 on `context`, `references`,
  `attachmentIds` or `skillId`); after the commit it asks the turn's runner `specs:agentChatSteer`
  (`[runnerWorkspaceId, { chatId, messageId, text }]`, no wake, 15 s): the runner hands the text
  (`renderAgentChatSteer`) to the session that processes the chat's turn (the engine's `steer`), which reads it before
  its next model request. Taken: the message is `done` with `steered_into` the answer (`delivered: 'steered'`; the
  next turns and the copies show it above that answer with `AGENT_CHAT_STEER_NOTE`). Not taken (the turn was ending,
  the runner could not be reached): it waits as a queued one does (`delivered: 'queued'`), or starts at once when the
  answer ended meanwhile (`started`). A job `agent_chat.start_queued` 65 s later backs it up. **The next one**: the
  transaction that ends an answer (`finishTurnIn`, done, failed, canceled, the kill switch, the watchdog) starts the
  first waiting message in order of `queued_at` (`startQueuedIn`: the same checks as a send, then its `streaming`
  answer and watchdog) and the holder hands it to the runner after the commit; one that cannot start (a kill switch,
  the chat full, the day's answers or cost, the project gone) ends `failed` with `limit_reached`,
  `feature_disabled` or `runner_unavailable` and the next is tried. An instance that shuts down, or a failed start,
  leaves it to the job `agent_chat.start_queued`. `specs:agentChatCancel` names its answer (`[runnerWorkspaceId,
  chatId, messageId]`), so a late stop never ends the next turn, and a send the runner refuses because the turn before
  is still ending ("still running") is made again for up to 8 s. **Remove** deletes a waiting or not-asked message
  (its files' `message_id` set back to null); not audited, as the chat's other changes. Waiting messages are left out
  of `lastMessage`, `needsInput`, the prompt's conversation and shared copies; the Markdown download marks them.
- **Plan first** (GRN-7, migration `0143_agent_chat_plan_first.sql`): `planOnly: true` with a question (queued too;
  400 with `answers` or a steer) behind the kill switch `specs.agent_plan_first` (403 `feature_disabled` with
  `details.flag`) stores `plan_only` on the question and its answer (`planOnly: true` on both messages, absent on
  others; in the person's export). Its turn (turns.ts `prepare`) writes nothing: the token holds `specs:read` alone
  whatever `specs.agent_writes` says, the instructions describe no write tool, and a `## Plan first` section after the
  question's skills (`agentChatPlanFirstLines`, shared) says to offer two or three options and end with one Questions
  card ("Which option should I carry out?"), or a numbered list without the cards or the tools; with no chosen skill
  it carries the project's Plan skill (`skill_source` `builtin/plan`, read as the person), which the answer records as
  used. A write tool of the chat called with that token answers the tool error `insufficient_scope` (mcp/tools/index.ts,
  read from the answer's `plan_only` only then) instead of `forbidden`. The answers to that answer's card start a turn
  with the usual scopes and a `## Carry out the plan` section (`agentChatCarryOutPlanLines`; `## The plan`, change
  nothing, for a skip). A Plan first question that waits starts as one, and fails `feature_disabled` when the switch
  went off meanwhile.
- **Send** (`sendMessage`, service.ts): in one transaction under the chat's row lock and the organisation's agent lock
  (SAG-01's `lockOrgAgentJobs`), the kill switch `specs.agent_chat` (403 `feature_disabled`), one streaming answer per
  chat (409 `turn_in_progress`; a partial unique index holds it too), an AI connection the agent can use (ACC-2's
  409 `agent_not_ready`, see agent jobs above), 200 messages per chat (409 `chat_full`),
  `SPECS_AGENT_CHAT_TURNS_PER_PERSON_PER_DAY` (429 `rate_limited`, `Retry-After` to the next UTC midnight; deleted
  chats count) and the organisation's daily agent cost shared with agent jobs (402 `quota_exceeded`,
  `specs.agent.daily_cost`; a streaming answer reserves `SPECS_AGENT_CHAT_MAX_COST_USD`). BRN-1.1
  (`workflow-caps.ts`): a turn that runs a workflow skill (the chosen skill, else the last one chosen in the chat, has
  `skill_source` `builtin/get-started`, `builtin/reverse-engineering`, `builtin/demand-list`, `builtin/parity`,
  `builtin/missing-topics`, `builtin/compare-releases` or, as a run of `reverse_engineering`,
  `builtin/prototype-to-product`) has `SPECS_AGENT_CHAT_WORKFLOW_MAX_COST_USD`
  and `SPECS_AGENT_CHAT_WORKFLOW_TIMEOUT_MS` instead (the cap it reserves, the runner's cap, its wall time, its
  watchdog and its token), for a person who may suggest, with `specs.agent_chat_skills` and `specs.agent_workflows`
  on, and only when the day's agent cost has room for it (else the turn's own; the log line `turn_started` says which
  in `workflow_caps`). A turn whose agent reads such a skill by itself gets them while it runs (`raiseTurnCaps`, and
  `specs:agentChatLimits` on its runner; #1346), and so do the questions after it. It stores the question and a
  `streaming` answer and the answer's watchdog job, titles the chat with its first question, then hands the turn to the
  runner (`startTurn`). Without a runner the answer ends `failed` / `runner_unavailable` at once.
- **Longer work** (TIM-1, migration `0588_answer_work.sql`, only with `specs.full_depth`): an answer that writes, by the words of its question
  (`asksToWrite`), its first call of a writing tool or its own list, goes on over several turns ("parts") under one `streaming` row. `work.ts` has the
  state (`work`: part, `until`, caps, what the parts cost) and decides what follows a part (`afterPart`); `go-on.ts` does it in the transaction that ends the
  part (`goOnIn` from `finishTurnIn`): it keeps the part's text, proposals and steps, asks for the money of the next one under the organisation's agent lock
  (`capOfPart`: at most 5 USD, a third of what is left of the day, and of the request), and hands it to the runner with a new token, or lets it wait
  (15 s to 4 min) when the model or the workspace did not answer. The holder says every 15 s that it has the answer (`work_beat_at`), and asks every 10 s
  whether its person may still write and has not signed out everywhere (`whyNotGoOn`); the watchdog job looks every 45 s, and takes over from a server that is
  gone. A write of a part that is over changes nothing (`ofPart`). `written_pages` has the titles each page planned and has (`written-pages.ts`), from
  `outline` of `propose_document` and `suggest_spec_change`; `goesOn` joins the next piece to the page on its card (`page-pieces.ts`). `work-notice.ts` tells who did not
  see the end (`specs.agent_work.ended`). Metric `specs_agent_chat_writing_total{outcome}`.
- **The turn** (turns.ts, the instance that stored it holds it): the prompt is made here (`agent-chat-prompt.ts`: the
  project, the chat's document with its text, the other documents the person reads with text within 120,000
  characters, the repositories, the conversation); with OPS-16's `specs.mcp` on, the person's internal agent token
  (the longest the turn may get plus a minute, at most 15 minutes). PLT-15's `subscribeRunner('specs:agentChatEvent')` is opened
  before `callRunner('specs:agentChatSend', [runnerWorkspaceId, request])` (`service: 'specs-agent'`, acting for the
  person) on the project's agent workspace (made on its first job or chat). Text is appended at most every 250 ms;
  each write bumps `seq` and sends `pg_notify('agent_chat', '<chatId>:<messageId>:<seq>')` in its transaction. The
  holder reads the answer's status every 2 s (cancel and delete end it in the database, then the runner is told with
  `specs:agentChatCancel`) and the kill switch every 10 s (`canceled` / `feature_disabled`); its own deadline is the
  timeout plus 30 s (`timeout`); a lost runner connection is `runner_unavailable`; an instance that shuts down ends
  its turns `lost`. The PLT-02 job `agent_chat.watchdog` ends an answer still streaming two minutes after its timeout
  `failed` / `lost` (the instance went away). The token is revoked when the turn ends, however it ends.
- **The runner** (`packages/server-core/src/handlers/rpc/spec-agent-chat.ts`): one hidden, unattended Explore session
  per chat, kept 30 minutes for the next question (`followUp` then carries the new question only), with the chat's own
  source `specs-chat-<id>` holding `/mcp` and the token (refreshed each turn), the tools limited to the read tools;
  when `/mcp` does not answer in 5 s the turn runs without the source (`promptWithoutTools`) and says so. Its text is
  pushed as `specs:agentChatEvent` deltas to the connection that asked, then `done` (text, usage, the commit of each
  repository) or `error` (`cost_limit`, `timeout`, `canceled`, `turn_failed`).
- **The answer stream** (events.ts): `event: delta` `{ messageId, seq, offset, text }` and `event: done` `{ message }`,
  SSE id `<messageId>:<seq>`; each instance listens to `agent_chat` once and wakes the chat's streams, which also read
  every 5 s. `Last-Event-ID` (or `?lastEventId=`) resumes: a later `seq` sends the answer's text whole again.
- **The end of a turn** (`finishTurn`): the answer's fenced `json` block becomes its proposals (`checkedProposals`:
  suggestions only on documents the person reads, work items with their spec only when it is one of the chat's project;
  ids `p1`…); its markers become citations (citations.ts: a document the person reads, with a heading's slug as the
  block and where its chip leads, the spec's slug or the project document's name; a knowledge file they may read; a file of a repository connected to the project, linked at the commit the turn
  read, RPO-2: a GitLab project by its whole path, `[code:group/sub/name/<path>:<line>]`, under its `/-/blob/` address; AGT-1's `[item:NC-12]`, a work item of the chat's project by its key, while the person has a role there and its
  spec is not deleted). Every other marker is removed from the text. One `specs.agent_chat_turns` usage event for a turn that reached a
  model.
- **Apply** (`applyProposal`): work items are made in one transaction with the mark (source ref
  `agent-chat:<chatId>`). WI-1's `source` (`specs/work-items/extract.ts`): the document must still be one the person
  may read in the chat's project (404 `not_found` otherwise, nothing made); Creates from one document take a
  transaction lock on it (`lockExtraction`) and leave out an item whose `titleKey` an item not Canceled and linked to
  the document has (`applied.duplicates`, by key); each made item gets the document in its Context as the person
  (WI-3's `addContext`). Suggest this change marks the proposal first (a second press is 409 `proposal_applied`), then
  makes one agent suggestion (`sourceRef.agentChatId`) per change found once in the document, skipping the others; when
  none is found the mark is taken back and 409 `anchor_not_found` answers. `specs.agent_drafting` off refuses it.
  TST-2's `test_cases` (proposals.ts `createProposedTestCases`): TST-1's `createTestCase` for each case in the mark's
  transaction (all or none), status `draft`, source `agent` with `source_ref` `agent-chat:<chatId>`, the person as
  `created_by`, criteria as `<spec slug>:<id>` of the proposal's spec now; needs `tests.write` (403 `forbidden`) and
  `specs.tests` on (403 `feature_disabled`); 404 when the spec was deleted, 422 `invalid_test_case` (rule
  `not_a_criterion`, `details.criterionId`) when a criterion left the requirements, 422 `limit_reached` past TST-1's
  5,000 cases. The answer's `applied.testCases` holds each case's id and number.
  WI-2's `work_item_changes` (proposals.ts `applyItemChanges`, `workItem.write`): reads the project's items and phases
  again (`specs/work-items/planning.ts`), refuses an item deleted since (404 `details.item`), a phase deleted since
  (409 `conflict`, `phase_gone`), a kept item canceled since (409 `duplicate_canceled`) and an order now wrong
  (409 `phase_order`, `details.problems`, `phaseOrderProblems` of `@nexgile/spec-model/phase-order`), then sets the
  phases with `bulkUpdateWorkItems` (one call per phase, each item at its proposed `version`: a stale one is 409
  `version_conflict` with `details.item`) and cancels with `cancelWorkItem` (open sub-tasks: 409 `has_children`), all
  in the mark's transaction. A merge (`duplicateOf`) adds `mergedIntoNote` and `mergedFromNote` to the two discussions
  as the person, outside the comment rate limit; a discussion at its 200 comments skips its note. The answer's
  `applied.changed` lists each item's id and key.
  FB-3's `feedback` (`src/feedback/agent-changes.ts` `applyFeedbackChange`, with `stale: true`): the change the tool
  `triage_feedback`, `update_feedback_theme` or `merge_feedback_themes` resolved (ids, never text the item does not
  hold), made as the person through SAG-05's and FB-1's services (`triageItem`, `createTheme`, `addQuote`,
  `updateTheme`, the links) with their audit rows, and a merge through `mergeThemes` (`moveThemeContents`: items, quotes
  and links move to `into`; each merged theme archived, one `feedback.theme_merged` row each). Needs `feedback.triage`
  (403 `forbidden`) and `specs.feedback_agent` on (403 `feature_disabled`); an item whose status or theme changed since,
  a theme archived since, answers 409 `stale` and changes nothing. `applied.theme` (`id`, `number`) and, for a merge,
  `applied.moved` (`items`, `quotes`).
- **The writes of a turn** (AGT-2.3, `mcp/agent-turn.ts` `withTurnWrite`, `specs/agent-chat/limits.ts`): the
  message's `turn_writes` (migration 0101, `{suggestions, comments, documents: {id: n}}`) is reserved under its row
  lock before each `suggest_spec_change`, `comment_on_document` and `add_comment` of the turn and given back when the
  write fails. One answer makes at most `SPECS_AGENT_CHAT_SUGGESTIONS_PER_TURN` (200) suggestions, in at most
  `SPECS_AGENT_CHAT_DOCUMENTS_PER_TURN` (30) documents, and `SPECS_AGENT_CHAT_COMMENTS_PER_TURN` (20) comments; past
  one the tool answers `limit_reached` (`details.limit`, `.max`) and the agent says what it did not do. A turn's
  writes do not count in the MCP grant's 60 writes an hour (its 600 calls still do), and SPC-04's hourly pause still
  counts the chat as one source (`agent:agent-chat:<chatId>`). A comment of the agent mentions at most 5 members of
  the project; any other mention is left as a plain name and listed in `droppedMentions`.
- **What an answer changed** (AGT-2.4, `changes.ts` `turnChanges`): per answer, the documents its suggestions and
  comments are in (`sourceRef.agentChatMessageId`, set by the turn's tools and by Create of a `document` proposal),
  with their counts and the first comment thread, the first changed first; deleted documents and specs and deleted
  comments are left out. Read from EDT-1's indexes on the chat reference in one query per chat; the chat route adds it
  to every answer (`AgentChatMessage.changes`), the answer stream to its `done`, and cancel and apply to the answer
  they return. The document's history names the chat too: SPC-06's collection (`src/specs/collab/authors.ts`) gathers
  the `agentChatId` of the suggestions that updates of source `agent` inserted into `agent_chats_since_version`, a
  version keeps them as `agent_chats` (migration 0113), and the version routes answer the reader's own ones as
  `agentChats` (a chat is its person's alone; a deleted chat is named to nobody).
- **The internal agent token** (`src/modules/oauth/internal-agent.ts`): the turn calls `/mcp` as the person with a token
  of the first-party client `nexgile-specs-agent` (migration 0073): `specs:read` only, at most 15 minutes, no refresh
  token, revoked when the turn ends. The client is refused by the authorization endpoint, its grants are not in
  Connected apps, and HND-01's `CLIENT_TOOL_ALLOW_LIST` gives it the read tools only.
- **Data** (privacy.ts): the daily `agent_chat.purge` removes deleted chats after 24 hours and chats unused for
  `SPECS_AGENT_CHAT_RETENTION_DAYS` (180); OPS-07's deletion step `agent_chat.person` removes a person's chats; both
  delete the files of their questions with them (AGT-4.2). The personal export holds `agent-chats.json`, and
  `agent-chat-files.json` with each file under `agent-chat-files/<chat id>/`.

Audit: `specs.agent_chat.turn_finished`, `.proposal_applied`, `.deleted`, `.shared` and `.unshared` (ids, status,
counts, cost; never a question, an answer or a citation). Metrics: `specs_agent_chat_turns_total{outcome}`,
`specs_agent_chat_first_token_seconds`, `specs_agent_chat_turn_seconds`, `specs_agent_chat_cost_usd`,
`specs_agent_chat_sse_connections`, `specs_agent_chat_proposals_applied_total{kind}`,
`specs_agent_chat_tools_unreachable_total` and `specs_agent_limit_refusals_total{limit}` (`chat_turns_daily`,
`chat_daily_cost`, and AGT-2.3's `chat_suggestions_per_turn`, `chat_documents_per_turn`, `chat_comments_per_turn`),
and AGT-4.2's `specs_agent_chat_attachments_total{outcome}`. The alerts `SpecsAgentChatTurnsFailing` and `SpecsAgentChatToolsUnreachable` are in
`infra/observability/alerts/specs-agent-chat.yaml` with the runbook
[specs-agent-chat](../../docs/runbooks/specs-agent-chat.md).

Tests: `src/specs/agent-chat/__tests__/limits.test.ts`, `citations.test.ts` and `alerts.test.ts`,
`packages/shared/src/specs/__tests__/agent-chat-prompt.test.ts`, `chat.integration.ts` (PostgreSQL: personal
404s, start and list, send and its limits, idempotency, finishing a turn, citations and proposals, cancel, delete,
apply, the kill switches, retention, deletion, export, the internal token, metrics, and no question, answer or token in
a log or an audit row), `turns.integration.ts` (PostgreSQL and a fake runner: the prompts and the token, the stream on
two instances and resume, owner-only streams and their limit, `specs.mcp` off, a poisoned document through the real
`/mcp`, cost, Cancel within 5 s, the kill switch, the deadline, runner failures, the watchdog, the first workspace,
two people at once, first text p95 under 5 s, 200 open streams under 100 MB) and
`packages/server-core/src/handlers/rpc/spec-agent-chat.test.ts` (the runner's session, source, follow-ups, stops and
cleanup).

### Whose access the agent reads with

BRN-4 (`src/modules/repository-rights/person-access.ts`, `git-settings.ts`, `identity-handlers.ts`, `github/identity-link.ts`,
`src/specs/agent-jobs/person-scope.ts`; [docs/cloud/github-app.md](../../docs/cloud/github-app.md#a-persons-github-account),
[docs/specs/ask-the-agent.md](../../docs/specs/ask-the-agent.md#whose-access-the-agent-reads-with)). Schemas and ids in
`packages/platform-client/src/schemas/git-identities.ts`:

| Route | Id | Rights and limits |
|---|---|---|
| `GET /api/v1/me/git-identities` | `me.gitIdentities.list` (`{ identities, github: { available } }`) | the signed-in person (a session, not a token); 120 a minute |
| `POST /api/v1/me/git-identities/github` | `me.gitIdentities.link` (`{ url }`) | the signed-in person; 10 in 10 minutes; 503 without the GitHub App; GitHub sends the person back to PLT-05's callback |
| `DELETE /api/v1/me/git-identities/github` | `me.gitIdentities.unlink` (204) | the signed-in person; 30 a minute; 404 when none is linked |
| `GET /api/v1/orgs/:orgId/git/settings` | `git.settings.get` (`{ agentReadsPersonAccess, updatedAt }`) | every member (`repo.list`); 120 a minute |
| `PUT /api/v1/orgs/:orgId/git/settings` `{ agentReadsPersonAccess }` | `git.settings.update` | owners and admins (`git.installation.manage`); 30 a minute; audited `git.settings_changed` once per change; turning it off deletes the limited agent workspaces |

While the setting is on, Ask the agent turns (`turns.ts`), person-started agent jobs (`dispatcher.ts`), test agent
runs (`testing/agent-run.ts`) and the MCP tools `get_code_coverage` and `get_push_changes` read only the repositories
`personRepositoryAccess` gives the person (GitHub's collaborator permission with a `person_access` installation token,
kept 10 minutes per person and repository, failing closed); the rest are named in the prompt and in the answer's
`repositoriesNotRead`, and their code citations are dropped. Logs: `github_link_refused`,
`specs.agent_chat.repositories_not_read`. Tests: `test/git-person-access.integration.ts` (PostgreSQL and the fake
GitHub), `apps/web/e2e/git-accounts.e2e.ts`.

## Drift checks

`src/drift/` is SAG-06: a pull request on a connected repository that names a project's work items gets the GitHub
check run "Nexgile drift check" on its head commit; an agent job of the kind `drift_check` compares the pull request
with the items and their spec; the check run completes with a summary, and proposed spec changes become SPC-04
suggestions with `source: 'automation'` (`sourceRef.driftCheckId`, `prNumber`), attributed to the project's responsible
person. What people see: [docs/specs/drift-checks.md](../../docs/specs/drift-checks.md); operators:
[docs/runbooks/specs-drift-checks.md](../../docs/runbooks/specs-drift-checks.md).

**Endpoints** (`packages/platform-client/src/schemas/specs-drift.ts`, under `/api/v1/orgs/:orgId`):

| Route | Id | Action |
|---|---|---|
| `GET /spec-projects/:projectId/drift/settings` | `specs.drift.settings` | `specs.project.view` |
| `PATCH /spec-projects/:projectId/drift/settings` `{ checks?, conclusionOnDifference?, comment?, forkPullRequests? }` | `specs.drift.updateSettings` (the caller becomes the responsible person) | `specs.project.manage` |
| `GET /spec-projects/:projectId/drift/checks?limit=&cursor=` | `specs.drift.checks` | `specs.project.view` |
| `POST /drift-checks/:driftCheckId/retry` | `specs.drift.retry` (202, a `stale` check's GitHub writes enqueued again) | `specs.project.manage` |

- **Webhooks** (`webhooks.ts`, worker role): PLT-05's Git event bus, `pull_request` (`opened`, `synchronize`,
  `reopened`, `ready_for_review`) and `check_run` `rerequested` of our check. The subscriber only enqueues the PLT-02 job
  `drift.pull_request` (ids, dedupe key per delivery).
- **`/nexgile drift`** (`command.ts`, SYNC-6): an `issue_comment` `created` on a pull request whose first line is the
  command, by a person (not a bot), enqueues `drift.command` (ids, the login, 6 attempts). The job asks GitHub for the
  commenter's permission (`GET /repos/{owner}/{repo}/collaborators/{login}/permission`, `drift_check` token): only
  `admin` or `write` (`maintain`) read the pull request's head and enqueue `drift.pull_request` with the trigger
  `command`, which starts a finished check of the head over like a re-run. Anything else changes nothing
  (`drift.command_ignored`, the outcome only).
- **GitLab merge requests** (SYNC-6): PLT-06's `Merge Request Hook` (`open`, `reopen`, `update` with `oldrev` or
  `changes.draft` to false) enqueues the same `drift.pull_request` (its `prNumber` is the merge request's `iid`; public
  when `project.visibility_level` is 20 or the stored repository is public). The job reads the merge request with the
  connection's token (`gitlabHost`, `GET /projects/:id/merge_requests/:iid`) and also skips `read_only` (no `api`
  scope) and every fork. The agent checks out `refs/merge-requests/<iid>/head`. `drift.github_write` sets the commit
  status "Nexgile drift check" (`POST /projects/:id/statuses/:sha`, `ref` the source branch; pending for queued and
  running, success, failed, skipped, canceled; not written again when GitLab shows it already) and, after a verdict,
  the merge request's note (found by the marker and the token user's id, updated in place). Errors end in the same
  `stale` reasons; metrics ops `gitlab_read_merge_request`, `gitlab_status`, `gitlab_note_create`, `gitlab_note_update`.
- **Uncovered files** (`uncovered.ts`, SYNC-6): once the verdict arrives, the changed files (GitHub `pulls/{n}/files`,
  GitLab `merge_requests/:iid/diffs`, the first 300) that no code link of the project's live documents covers (BRN-2's rules), at most 50 paths in the
  report's `verdict.uncovered` and the count in `counts.uncovered`; information only, never the conclusion.
- **`drift.pull_request`** (`pull-request-job.ts`): the skip rules (kill switch `specs.drift_checks`, no App, closed,
  draft, head moved, no linked item, setting off, fork), the project with the most named items, one `drift_checks` row
  per head commit, the hourly cap per repository (`DRIFT_CHECKS_PER_REPOSITORY_PER_HOUR`, 20), and the cancel of older
  heads' checks.
- **The agent job** (`drift-check-kind.ts`): SAG-08's detached checkout of `refs/pull/<n>/head` with `diffBase` and
  `maxFiles` 300; the prompt (`buildDriftCheckPrompt`, `packages/spec-model/src/agent-jobs-drift.ts`) is made after the
  dispatch transaction (`prepare`), from the pull request's title and body read with the `drift_check` token and never
  stored. `onResult` parses the verdict, masks secrets, writes suggestions per section (`sections.ts`), and completes
  the row (`conclusion.ts`).
- **GitHub writes** (`github-writes.ts`, `summary.ts`, `comment.ts`): `drift.github_write` jobs (4 attempts; `stale`
  with `github_access_lost` or `github_unavailable`), the public-repository cut (counts only), the optional marker
  comment on private repositories.
- **Metrics**: `drift_checks_total{conclusion,outcome}`, `drift_check_seconds`, `drift_github_requests_total{op,status}`;
  alerts in `infra/observability/alerts/specs-drift.yaml`.

## Automatic review of pull requests

`src/review/` reads each pull request by itself and writes beside its lines (PRQ-1, PRQ-2 and PRQ-3, migrations `0619_auto_review.sql`, `0669_review_rules.sql` and `0696_review_hosts.sql`, switch `cloud.auto_review`), on GitHub, GitLab, Azure DevOps and Bitbucket. People and
developers read about it in [docs/cloud/automatic-review.md](../../docs/cloud/automatic-review.md), with a table of the files.

| Route | Id | Permission |
|---|---|---|
| `GET /review/repositories` | `reviews.repositories.list` | `repo.list` |
| `PUT /review/repositories/:repositoryId` | `reviews.repositories.update` | `git.installation.manage` |
| `GET /review/overview?month=` | `reviews.overview` | `repo.list`; numbers of the repositories in workspaces that the person may open |
| `GET /review/numbers.csv?from=&to=&separator=` | `reviews.numbers.export` | `repo.list`, the same |
| `POST /review/missed` | `reviews.missed.run` | `git.installation.manage` |
| `GET /review/repositories/:repositoryId/rules` | `reviews.rules.get` | `repo.list` |
| `POST /review/repositories/:repositoryId/rules/lines` | `reviews.rules.add` | `workspace.create` |
| `PATCH /review/repositories/:repositoryId/kinds` | `reviews.kinds.update` | `workspace.create` |
| `GET /review/pull-request?repositoryId=\|repository=\|url=&number=` | `reviews.get` | `repo.list` |
| `POST /review/pull-request/again` | `reviews.again` | `cowork.threads.start` |
| `PATCH /review/findings/:findingId` | `reviews.findings.update` | `workspace.create` |

Approving small pull requests by a rule (PRQ-9, migration `0726_review_approvals.sql`, switch `cloud.auto_approve`, [docs/cloud/approval-rules.md](../../docs/cloud/approval-rules.md)):

| Route | Id | Permission |
|---|---|---|
| `GET /review/approvals` | `reviews.approvals.overview` | `repo.list`; rules of the repositories in workspaces that the person may open |
| `PUT /review/approvals/lock` | `reviews.approvals.lock` | `git.installation.manage` closes it; `review.approvals.unlock` (owners) with a sign-in of the last 5 minutes opens it |
| `POST /review/approvals/rules` | `reviews.approvals.rules.create` | `git.installation.manage`, with a sign-in of the last 5 minutes |
| `PATCH /review/approvals/rules/:ruleId` | `reviews.approvals.rules.update` | `git.installation.manage`; to approve or to change what it asks for, with a sign-in of the last 5 minutes |
| `DELETE /review/approvals/rules/:ruleId?version=` | `reviews.approvals.rules.delete` | `git.installation.manage` |
| `GET /review/approvals/records?view=&ruleId=&query=&cursor=&limit=` | `reviews.approvals.records` | `repo.list`, as the first one |
| `POST /review/approvals/records/:approvalId/take-back` | `reviews.approvals.takeBack` | `workspace.create` |

- **Jobs**: `review.pull_request` (is there a review, and at which commit), `review.run` (the review), `review.show` (its check on the code host),
  `review.fix_command` (what a comment asks for), `review.look_sweep` (every 5 minutes) with `review.look` for each repository of GitLab, Azure DevOps and Bitbucket of which no
  webhook tells, `review.approval` (a pull request held against the rules) with `review.approval_sweep` (every 5 minutes), and `review.retention` (daily).
- **Metrics**: `pull_request_reviews_total{status,reason}`, `pull_request_review_seconds`, `pull_request_review_findings_total{severity}`, `pull_request_approvals_total{end,why}`.

Tests: `src/review/__tests__/` (the normal way, the routes, `review-rules` and `review-limits` with what a team sets, `review-team` with the numbers, `review-trouble` with the model, the runner, GitHub, the database and the service itself away, and `review-hosts` with the same tests on every code host).

## Comments

`src/specs/comments.ts` is threaded comments on spec documents (SPC-05). Comments are stored outside the co-edited
document (`spec_comment_threads`, `spec_comments`, `spec_comment_reads`; migration `0046_specs_comments.sql`):
commenting needs no write access and adds no change to the document. HND-01 (MCP clients), SAG-01 (the spec agent)
and PLT-14 (API tokens) comment through these routes or `createThread`; `source` and `sourceRef` come from the
authenticated caller (`CommentActor`), never from a body.

**Endpoints** (schemas and route ids in `packages/platform-client/src/schemas/specs-comments.ts`, all under
`/api/v1/orgs/:orgId`):

| Method and path | Route id | Who |
|---|---|---|
| `GET /documents/:documentId/comment-threads?status=open\|resolved\|all&limit=&cursor=` | `specs.comments.listThreads` | `specs.document.read` |
| `POST /documents/:documentId/comment-threads` `{ anchor, body, membersOnly? }` | `specs.comments.createThread` (201, `Idempotency-Key`) | `specs.document.comment` |
| `POST /comment-threads/:threadId/comments` `{ body, reopen? }` | `specs.comments.reply` (201, `Idempotency-Key`) | `specs.document.comment` |
| `PATCH /comments/:commentId` `{ body }` | `specs.comments.edit` | the author, within 7 days |
| `DELETE /comments/:commentId` | `specs.comments.delete` | the author, or `specs.comment.moderate` |
| `POST /comment-threads/:threadId/resolve` `{ rating? }`, `…/reopen` | `specs.comments.resolve`, `.reopen` | the thread's author, or `specs.comment.moderate` |
| `POST /comment-threads/:threadId/read` | `specs.comments.markRead` (204) | `specs.document.read` |
| `PUT /comment-threads/:threadId/audience` `{ membersOnly }` | `specs.comments.setAudience` | the thread's author, or `specs.comment.moderate`; never a guest |

- **Anchors.** `{ type: 'range', start, end, quote }` (Yjs relative positions from the editor's selection with
  `yjsAdapter.anchorAt`, and the quoted text: at most 4,000, 64 and 64 characters), `{ type: 'quote', quote }` (agents
  and MCP clients: the one occurrence of `prefix + exact + suffix` in the live document, turned into a range there;
  more than one is 409 `anchor_ambiguous` with `details.count`, none 409 `anchor_not_found`), or `{ type: 'document' }`.
- **Ratings** (EDT-8). Resolving a thread whose first comment an agent wrote (source `agent`, or `automation` from
  an agent run or chat answer: `byAgent` in the thread) may carry `{ rating: 'up' | 'down' }`. The thread keeps one
  rating (`agentRating`, `ratedBy`, `ratedByName`, `ratedAt`): a later one replaces it, the same one again by the same
  person changes nothing (no second event), a resolve without one and a reopen keep it, and a rating on a thread
  already resolved is stored with a `specs.comment.resolved` event. It copies the skills of the answer its
  `sourceRef.agentChatMessageId` names into `rated_skill_ids`, so the counts outlive the chat. A rating on another
  thread is 400 `validation_failed` (`details.reason` `not_agent_thread`). The audit event and the activity carry
  `rating`; nobody is notified of it. `GET /spec-projects/:projectId/skills/ratings?month=YYYY-MM`
  (`specs.skills.ratings`, `specs.project.manage`, the current UTC month by default) counts them per skill and month
  for the Skills page: `items` (`skill` null for comments of an answer without a skill or of an agent job; `deleted`
  for a skill deleted since), most rated first, and `total` counting each thread once.
- **For members only** (migration `0417_members_only_comments.sql`; [comments.md](../../docs/specs/comments.md#only-for-members)).
  `membersOnly: true` on a thread keeps it from every guest. The policies `members_only` do that for whatever reads it, so a new
  query over threads, comments, their files, passages or activity needs nothing; a function that reads as its owner asks
  `no_guest()` itself, as `spec_search_languages()` does. Without the field a person's thread is for everybody who reads the
  document, and one of any other `source` for members only while a guest may open it, unless it mentions a guest. A guest who asks for
  it gets 403, a mention of a guest in one is 422 `mention_not_member`, and a thread that a guest wrote in cannot become one (409
  `conflict`, `details.reason` `guest_in_thread`). `specs.members.list` with `documentId` says `guestsReadDocument`.
- **Orphans.** After every Markdown copy, and after stored updates that changed suggestion marks only (a rejected
  suggestion's inserted text, which the Markdown never held; GRN-6.2), the `comments.orphaned` handler places the
  document's open range threads with `commentPlaces`: on their words, or on what somebody wrote in their place, and with new positions in the
  anchor where the words were moved; a thread whose text is gone gets `orphanedAt` (activity `specs.comment.orphaned`, source `system`;
  `specs_comment_threads_orphaned_total`) and loses it when the text comes back. It stays listed and can be resolved.
- **Bodies.** Markdown, 1 to 4,000 characters after trimming (400 beyond). A mention is written
  `@[Display Name](user:<uuid>)` (`commentMention`); every mentioned person must be able to read the document (422
  `mention_not_member` with `details.userIds`), at most 10 people (422 `too_many_mentions`). A body that
  `findSecretsInContent` flags is refused with 422 `secret_in_comment` naming the rule, never the value, and nothing
  is stored. Refusals are counted in `specs_comments_refused_total{reason}` and logged as `specs.comment.refused`
  (reason and ids).
- **Replies** are stored in the order they arrive (the thread row is locked). A reply leaves a resolved thread
  resolved unless it says `reopen: true`, which needs the right to reopen. The same `Idempotency-Key` and body answer
  the first reply again.
- **Edit and delete.** An edit is the author's within 7 days (403 `edit_window_closed` after); it tells only the
  people it newly mentions. Deleting overwrites `body` and `mentions` in the database (the row keeps its author and
  time, so the thread reads "Comment deleted"); nothing of the text is kept.
- **Unread.** A thread is `unread` for a person when someone else wrote in it after they last opened it (`…/read`); `newFrom` is then the
  first of these comments.
- **Notifications** (PLT-12, in the comment's transaction, ids only: `projectKey`, `specSlug`, `documentKind`,
  `documentId`, `threadId`, `actorName`): `specs.comment.mentioned` to the people a comment mentions,
  `specs.comment.replied` to the others who wrote in the thread (batched in email), `specs.comment.resolved` to the
  thread's author. One per person per thread per 5 minutes (`dedupeKey` `comment:<threadId>:<userId>:<window>`), and a new
  one within that time when the one before was read or was no mention (`renews`); an unread `replied` or `resolved` of the
  same thread is archived for it (`outdates`). Never about one's own comment; PLT-12 leaves out anyone who cannot read the document.
- **Activity and audit.** `specs.comment.thread_created|replied|edited|deleted|resolved|reopened|orphaned` with ids,
  source, the anchor's type, the body's length and the number of mentions, never the text. The project event stream
  carries them as `comment.changed`.

**Limits.** 30 comments (new threads and replies) a minute per person (429 `rate_limited` with `Retry-After`), 200
comments a thread and 2,000 threads a document (422 `limit_reached`, `details.limit` `comments_per_thread` or
`threads_per_document`), and the routes' own rules ([limits.md](../../docs/cloud/limits.md)). A person's comments and
read markers are in their personal export (`comments.json`, `comment-reads.json`); when they delete their account
their comments stay with the organisation with the author set to null ("Deleted user").

## Approvals

`src/specs/approvals.ts` is approvals of a spec's phases (SPC-07; migration `0048_specs_approvals.sql`). A spec's
`approval_policy` says who may approve and how many approvals a phase needs; each approval is bound to an `approval`
version of the document (the exact text approved); when a phase's open approvals reach `required`, `specs.workflow`
becomes `approvePhase(workflow, phase)` of `@nexgile/spec-model` and the document is locked (`lock = 'approved'`), so
SPC-02's group commit refuses every person's update and live editors turn read-only. `specs.workflow` is only ever
changed by `approvePhase` and `reopenPhase`, so it stays valid for `workflow.json` (SPC-13).

**Endpoints** (schemas and route ids in `packages/platform-client/src/schemas/specs-approvals.ts`, all under
`/api/v1/orgs/:orgId/specs/:specId`; each route checks `specs.document.read`, the service the rest):

| Method and path | Route id | Who |
|---|---|---|
| `GET /approvals` | `specs.approvals.get` | anyone who can read the spec |
| `GET /approval-candidates` | `specs.approvals.candidates` (the people a policy can name and count: Editors and up) | owners and admins |
| `PATCH /approval-policy` `{ approverRoles?, approvers?, required?, blockOnOpenComments?, blockOnPendingSuggestions?, blockOnOpenPoints?, requireRehearsal?, steps?, phases?, allowSamePerson?, earlierApprovals?, remindAfterDays? }` (`null` takes `steps`, `phases` or the reminder away) | `specs.approvals.updatePolicy` (the policy, and `dropped`) | owners and admins (a person) |
| `POST /phases/:phase/approve` `{ revision, note?, stepId? }` | `specs.phases.approve` | the policy's approvers, with steps those of an open one |
| `POST /phases/:phase/send-back` `{ reason }` | `specs.phases.sendBack` | the people of an open step |
| `POST /phases/:phase/approvals/withdraw` | `specs.phases.withdrawApproval` | the approver, before the phase is approved |
| `POST /phases/:phase/finish` | `specs.phases.finish` | the policy's approvers, when `required` was lowered |
| `POST /phases/:phase/reopen` `{ reason }` | `specs.phases.reopen` | owners, admins and the policy's approvers |
| `POST /phases/:phase/review-requests` `{ userIds }` | `specs.phases.requestReview` (201, `Idempotency-Key`) | editors and up |

- **`GET /approvals`** is the web app's workflow bar and Approvals tab: per phase of the flow its state, open
  approvals and review requests, the document's `revision`, `pendingSuggestions` and `openComments` (the Approve
  dialog), `openPoints` (REG-1.3: how many open points concern the spec and the first 20, absent while
  `specs.open_points` is off), and what the caller may do (`mayApprove`, `mayFinish`, `mayReopen`, `approvedByMe`); the people who may
  approve (`approverCount`, and `approvers` by name for Request review, at most 500); the history, newest first.
- **Who may approve.** The person's effective project role is in `approverRoles` (default owner and admin), or their
  id is in `approvers` and their role is at least editor. A person always may; an API token or MCP client only with
  the scope `specs:approve` (for a person who may); an agent or an automation never (403).
- **Approve** locks the spec row and then the document row (`for no key update`), so two approvers are counted one
  after the other: with `required: 2` both are stored and the phase is approved once. Refusals, in order: 409
  `already_approved` (`details.approvalId`), 409 `not_current_phase` (`details.currentPhase`; a Quick spec has no
  gates), 409 `pending_suggestions`, `open_comments` or `open_points` when the policy blocks on them
  (`details.count`; the last for every phase and for Finish too, see `blockOnOpenPoints` below), 409
  `rehearsal_missing` for the last phase when the policy's `requireRehearsal` is on and the latest rehearsal did not
  hold (`details.reason`: `no_checks`, `none` or `failed`; [Rehearsals](#rehearsals-of-a-data-migration)), 422
  `limit_reached` when the version cannot be written, 409 `stale_revision` when the document changed after the
  revision the person looked at (`details.revision`: the one to look at again). Nothing is stored on a refusal.
- **`blockOnOpenPoints`** (REG-1.3) is kept in `specs.approval_steps`, not in `approval_policy`: a release that does
  not know a field there leaves it out, where one in `approval_policy` would make it read none of the policy. `createSpec`
  writes it for every new spec; a spec without it has it off, a template without it starts its specs with it on.
- **Withdraw** takes back one's own open approval (404 without one); after the phase is approved it is 409
  `phase_approved` (reopen instead). **Finish** completes a phase whose open approvals already reach a lowered
  `required` (409 `approvals_missing` otherwise); lowering `required` approves nothing by itself.
- **Reopen** withdraws the open approvals of the phase and every later one (reason `reopened`), unlocks their
  documents, stores `reopenPhase(workflow, phase)` and the reason in `spec_phase_reopens`; 409 `phase_not_approved`
  when there is nothing to reopen. Accepting a suggestion on an approved document (SPC-04) reopens it first when the
  person may reopen (cause `suggestion`), and is 403 otherwise.
- **Approvers who lose the right.** Removed from the project or the organisation, demoted (project or organisation
  role) or taken out of the policy: their open approvals are withdrawn with reason `approver_removed` in the same
  transaction (`withdrawStaleApprovals`, the member routes, `registerOnMemberRemoved` and
  `registerOnMemberRoleChanged`). A person who leaves the organisation is also taken out of its policies and review
  requests.
- **Policy.** `required` 1 to 5 and not more than the people who may approve (422 `not_enough_approvers`), named
  approvers must be members of the organisation (422 `not_org_member`).
- **Review requests** ask approvers to review the current phase: one a phase every 10 minutes (429 with `Retry-After`),
  1 to 20 people who may approve (400 otherwise). They close when the phase is approved or reopened.
- **Steps** (SGN-1; migrations `0154` and `0155`; the pure rules are `@nexgile/spec-model/approval-steps`). A policy may
  have `steps` (1 to 10: `id`, `name`, `order`, roles, people and `required`) and a rule of its own for a phase
  (`phases`), kept in `specs.approval_steps`. A policy without them is one step (`default`) and answers exactly as
  before: every field about steps is absent. `approval_policy` then holds the steps' people and total (at most 5), which
  is what an older reader gets.
  - A phase is approved when every step has its approvals. Steps with the same `order` are open side by side; the next
    ones when all of them are done. An approval counts in one step (`spec_phase_approvals.step_id`) and a person in one
    step of a phase, unless `allowSamePerson`. Someone of several open steps is counted where the others can still fill
    the rest, or in `stepId`.
  - 409 `step_not_open` for a person whose step is not open, with the sentence and `details.waitingFor` (the names of
    the open steps); 403 for someone of no step. The refusals of a phase with steps come in this order: the turn, the
    revision, suggestions and comments. `GET` answers `steps` (state, count, people, `mine`, `mayApprove`), `progress`
    (the totals) and `maySendBack`; for owners and admins `shortSteps`, the steps nobody can fulfil any more.
  - An approval of an earlier text (its version's `markdown_sha256` is not the document's) is `outdated` and does not
    count until given again; `earlierApprovals: 'keep'` lets it count. Its approver is told once.
  - **Send back** keeps the phase open and writes the reason as a comment on the whole document; with
    `earlierApprovals: 'withdraw'` the open approvals go at once (`sent_back`), else they stand until the text changes.
  - A changed policy keeps every open approval that fits a step (`refitApprovals`); the others are withdrawn
    (`policy_changed`) and answered as `dropped`. 422 `not_enough_approvers` names the step.
  - `specs.approvals.remind` (the worker, every 6 hours) tells the people of an open step again after each
    `remindAfterDays` days since it opened: since the last approval of the step before, or the review request.
  - The kill switch `specs.approval_steps` refuses new steps (403 `feature_disabled`) and stops the reminders; steps that
    are set go on counting.
- **Approval templates** (`approval-templates.ts`, `approval_policy_templates`): an organisation keeps at most 50 policies
  under a name. `GET|POST /approval-templates` and `PATCH|DELETE /approval-templates/:templateId` (`org.read`; `org.update`
  to write, a person only), `GET|PUT /spec-projects/:projectId/approval-default` (`specs.document.read`;
  `specs.project.manage`). `createSpec` copies the chosen template into the spec whatever made the spec; a template that
  changes or goes changes no spec, and one that goes leaves its projects with Standard (`DEFAULT_APPROVAL_POLICY`, no row).
  409 `name_taken`; 422 `not_enough_approvers` only for a step of named people that needs more than it names. Audit
  `specs.approval_template.created|updated|deleted` and `specs.approval_default.changed`, ids and counts only.
- **Notifications** (PLT-12, ids only): `specs.phase.step_opened` to the people of a step when it opens (once),
  `specs.phase.step_reminder`, `specs.phase.sent_back` to the spec's creator, the approvers and the people who asked for
  review, `specs.phase.approval_outdated` (these four with the step's name); `specs.review.requested` to the people asked, `specs.phase.approved` to the
  spec's creator and the people who asked for review, `specs.phase.reopened` to the approvers of the phases reopened.
  What a deputy does for somebody (SGN-8) goes to that person as `specs.phase.done_for_you` (`act`), in place of the notice about the same act.
- **Activity and audit.** `specs.phase.approval_added|approved|approval_withdrawn|reopened|sent_back|review_requested` and
  `specs.approval_policy.changed` with ids, phases and counts, never a note or a reason; the project event stream
  carries them as `approval.changed`. SPC-10 subscribes to `specs.phase.approved`.

Metrics `specs_phase_approvals_total{result}`, `specs_phase_reopens_total{cause}`, `specs_approval_duration_seconds`; logs
`specs.approval.refused` (code and ids) and `specs.approval.locked`. 30 approve, withdraw, finish and reopen calls a
minute per person. Tests: `src/specs/__tests__/approvals.test.ts` and `approvals.integration.ts` (PostgreSQL and live
co-editing sockets: locks seen within 2 s, two approvers at once 100 times, approving while two people type 50 times,
the 512 KB timing), and `approval-steps.integration.ts` (steps: order, side by side, a changed text, send back, a changed
policy, people who leave, two approvals at once in the last step 100 times, reminders, the kill switch).

## Work items

`src/specs/work-items/` is the project's work items (SPC-10; migration `0050_specs_work_items.sql`): a backlog item
of the project, or an item of one of its specs. An item's key is the project's key and its number (`NEX-12`), taken
from `spec_projects.next_item_number` in the transaction that creates it, so parallel creates never share a number and
a number is never used again (a deleted item leaves a gap). The first item locks the project's key (409 `key_locked`).
The routes take a key or an id wherever they say `:key`; the `spec_work_item` resolver (`records.ts`) finds its project.

**Endpoints** (schemas and route ids in `packages/platform-client/src/schemas/specs-work-items.ts`, all under
`/api/v1/orgs/:orgId`; viewers read, editors write, admins delete, commenters comment):

| Method and path | Route id | Action |
|---|---|---|
| `GET /spec-projects/:projectId/work-items?…` (SPC-11's `WorkItemQuery`: filters, sort, `fields`, `limit`, `cursor`; see [Work item views](#work-item-views)) | `specs.workItems.list` | `specs.project.view` |
| `POST /spec-projects/:projectId/work-items` `{ title, specId?, status?, priority?, type?, assigneeId?, parent?, phaseId?, startDate?, dueDate?, labels?, description?, requirementIds?, blockedReason? }` | `specs.workItems.create` (201, `Idempotency-Key`) | `specs.workItem.write` |
| `GET /work-items/:key?include=brief` | `specs.workItems.get` | `specs.project.view` |
| `PATCH /work-items/:key` `{ version, …fields }` | `specs.workItems.update` | `specs.workItem.write` |
| `POST /work-items/:key/cancel` `{ version?, children? }`, `/restore` `{ version? }` | `specs.workItems.cancel`, `.restore` | `specs.workItem.write` |
| `DELETE /work-items/:key` | `specs.workItems.delete` (204) | `specs.workItem.delete` |
| `POST /work-items/:key/dependencies` `{ waitsFor }`, `DELETE …/dependencies/:otherKey` | `specs.workItems.addDependency`, `.removeDependency` | `specs.workItem.write` |
| `POST /work-items/:key/links` `{ kind: 'pull_request', url }`, `{ kind: 'thread', workspaceId, threadId, url? }` or (WI-7) `{ kind: 'external', url, title? }` (an `https` address, at most 20 an item, never fetched), `DELETE …/links/:linkId` | `specs.workItems.addLink` (201, or 200 with the link already there; 422 `limit_reached` `external_links_per_item`), `.removeLink` (204) | `specs.workItem.write` |
| `GET /work-items/:key/context` (WI-3) | `specs.workItems.context` → `{ links, total }` | `specs.project.view` |
| `POST /work-items/:key/context` `{ kind: 'document' \| 'knowledge_file' \| 'feedback_item' \| 'theme', targetId, heading? }`, `DELETE …/context/:linkId` | `specs.workItems.addContext` (201, or 200 with the same link already there; `Idempotency-Key`; 422 `limit_reached` `context_links_per_item`; 403 `feature_disabled` for a knowledge file while `specs.knowledge` is off), `.removeContext` (204) | `specs.workItem.write` |
| `GET /spec-projects/:projectId/context-targets?kind=&q=` or `?id=` | `specs.workItems.contextTargets` → `{ items }` (at most 20 a kind; one document by id comes with its headings) | `specs.project.view` |
| `PUT /work-items/:key/ticks` `{ line, ticked }` (WRK-3) | `specs.workItems.tick` (session only) | `specs.workItem.write` |
| `GET /work-items/:key/events` | `specs.workItems.events` | `specs.project.view` |
| `GET /spec-projects/:projectId/work-item-statuses` (WI-4) | `specs.workItemStatuses.list` → `{ projectId, custom, revision, items }` | `specs.project.view` |
| `PUT /spec-projects/:projectId/work-item-statuses` `{ revision?, statuses: [{ id?, name, category, isDefault?, builtin? }] }`, `DELETE …` (back to the built-in ones) | `specs.workItemStatuses.replace`, `.reset` (both answer the list) | `specs.project.manage` |
| `GET`, `POST /work-items/:key/comments` `{ body }` | `specs.workItems.comments`, `.comment` (201) | `specs.project.view`, `specs.document.comment` |
| `POST /specs/:specId/work-items/generate` | `specs.workItems.generate` → `{ created, linked, notNow }` | `specs.workItem.write` |
| `GET /specs/:specId/plan` | `specs.workItems.plan` → `{ spec, stories, others }`: the spec as an epic, its requirements as stories, the steps of `tasks.md` as tasks with their items (`plan.ts`; nothing of it is stored) | `specs.project.view` |
| `GET /spec-projects/:projectId/epics` | `specs.workItems.epics` → `{ epics, withoutSpec }`: the project's specs with how many of their tasks are to do, going on and done | `specs.project.view` |

- **The item** (`WorkItemDetail`): its fields, `labels`, the description (`purpose`, the item's own `acceptance`
  lines, `outOfScope`), `requirementIds` and `criteria` (each linked criterion with its text in the spec's requirements
  or bugfix document now, null when it is not there any more), `waitsFor` and `blocks`, `links`, `children`, and
  `version`. An assignee who left the organisation stays assigned with `assigneeFormer: true` ("Former member").
- **The brief** (`?include=brief`, `brief.ts`) is the Markdown text HND-01 and HND-02 hand to coding agents: the key
  and title, status and people, purpose, acceptance criteria with their text, out of scope, the spec's files
  (`.nexgile/specs/<slug>/requirements.md`, `design.md`, `tasks.md`) and what the item waits for. Later issues add
  sections with `registerBriefSection(id, build)` (SAG-02's "Reference files"): they follow the built-in ones in
  registration order; one that answers null is left out; one that throws or takes over 2 s is left out and logged
  (`specs.work_items.brief_section_failed`); a second registration of an id throws. At most 64 KB, cut with a note.
- **Changes.** `PATCH` names the `version` it read: an older one is 409 `version_conflict` with the item as it is now
  in `details.current`. A change that changes nothing writes nothing. Blocked needs `blockedReason` (422
  `blocked_reason_required`); another status clears it. Cancel remembers the status the item had and restore brings it
  back (Blocked comes back as Ready). Restore also puts back an item whose task line was deleted from `tasks.md`
  ("Put back in tasks.md"); for any other item it is 409 `conflict`, `details.reason: 'not_canceled'`. An assignee
  must be able to edit the project's items, a parent must be an item of the project and not one under the item, and a
  due date not before the start date (400 `validation_failed`). The title, parent and requirement ids of an item with
  a task line belong to the line (400 on the record).
- **Programs** (sources `agent`, `automation`, `mcp`, `api`; `rules.ts`'s `statusRefusal`) may set In progress, In
  review and Blocked, and move Blocked back to In progress; Done needs a merged pull request linked to the item, and
  Canceled, Backlog and Ready are for people (403 `needs_person`).
- **Dependencies.** An item waits for items of the same project (400 otherwise), at most 50 (422 `limit_reached`). A
  dependency that would close a loop is 409 `dependency_cycle` with the loop's keys in `details.path`; adds of one
  project take its dependency lock, so two parallel adds cannot close one between them.
- **Links.** A pull request's `owner/name` must be a GitHub repository connected to the project (422
  `repository_not_connected`); nothing calls GitHub here (`title`, `state`, `checks` and `review` stay null until SPC-12
  reads the pull request). A pull request or thread is linked to an item once at a time: linking it again answers 200
  with that link. At most 50 links (422). Unlinking keeps the row with `unlinked_at`. Deleting an item with links is 409
  `work_item_linked`.
- **Context** (WI-3, `context.ts`, migration `0092_work_item_context_links.sql`). An item links to a document of its
  project (all of it, or a heading: the slug of `agentChatHeadings`, the text the editor shows, checked against the
  document when linked and marked `missing` when it is gone), a feedback item or a theme (`work_item_context_links`),
  or a knowledge file of the project or the organisation (SAG-02's `knowledge_links`, created and deleted by
  `knowledge/links.ts`, so the file's page lists the item). Another project's target is 400 for someone who may read
  it there and 404 for anyone else; a target missing, deleted or not readable is 404. The 50 count the links whose
  target is live, both tables together, under the item's row lock and the `knowledge-links:work_item:<id>` advisory
  lock (`context-count.ts`), so the two routes cannot pass the limit between them. The list shows only what the reader
  may read (`contextReader`: `document.read`, `feedback.read`, `knowledgeReadScopes`), sorted by when linked, with
  `total` counting every live link. The brief gets a "Context" section (documents with their heading and repository
  path, feedback and themes inside `<untrusted_context>`, text escaped with `escapeUntrustedData`; knowledge files stay
  in "Reference files"); MCP `get_work_item` answers `context`. History field `context`, activity and audit
  `specs.work_item.context_linked|context_unlinked` (`linkId`, `contextKind`, `targetId`; never names). The list's
  filters `linked` (kinds) and `linkedTo` (target ids, a spec's id for any of its documents, a knowledge file's id)
  keep items with a live link.
- **Comments.** Markdown of at most 4,000 characters, 200 an item, 30 a minute per person (SPC-05's limits); a body
  that looks like a credential is 422 `secret_in_comment` naming the rule, and nothing is stored.
- **Statuses of a project's own** (WI-4, `statuses.ts`, migration `0099_work_item_statuses.sql`). A project has the
  seven built-in statuses until an admin replaces them (`spec_work_item_statuses`): each status belongs to one of the
  seven categories, and `work_items.status` stays the category, so every rule (Blocked's reason, `statusRefusal`, claims,
  pull request sync, `tasks.md`, the views' Done) reads it unchanged. `work_items.status_id` names the item's status;
  the trigger `work_items_status_id` keeps it a status of the item's project and category, or sets the category's first
  (lowest `position`) when it is null or not one, so a writer that only sets `status` (programs, sync, an older
  release) lands in the first status of the category. Items answer `statusId` and `statusName` (null for a project
  without its own statuses); creates, updates, moves and bulk edits take `statusId` (400 for another project's, for a
  `status` that is not its category, and for a Canceled one where Cancel has its own route). The PUT replaces the
  whole list in order: at least one status per category, at most 20, names of 1 to 40 characters unique ignoring case,
  exactly one default (Backlog or Ready) for new items; a status keeps its category; one left out is deleted and its
  items move to the first status left in its category without a new version; with `revision`, a list changed meanwhile
  is 409 `version_conflict` (`details.current`), and an id deleted meanwhile is 409 `conflict` `status_gone`. In a
  project's first list, a new status marked `builtin` keeps its category's items wherever it is placed. A project
  advisory lock orders replaces. Cancel keeps `canceled_from_status_id` so restore brings the same status back. The
  status sort is the category's place times 100 plus the status's place; `groupBy=status` groups by status id, and the
  filter `statusId` takes ids. History field `customStatus` (`{ id, name }` before and after) beside `status`. Audit and
  activity `specs.work_item_statuses.updated|reset` (counts, never names); the project event stream carries them with
  object type `work_item_statuses`. MCP answers name the status (`statusName`), and a category a program sets puts the
  item in its first status.
- **History** (`work_item_events`): one row per field changed, with the source (`person`, a program, `tasks_md`,
  `github` or `system`) and the person; description sections are recorded without their text.
- **Activity and audit.** `specs.work_item.created|updated|canceled|restored|deleted|linked|unlinked|commented` with the
  item's key (`item`; the audit log redacts detail keys that contain "key", so the issue's `itemKey` is named `item`),
  the field names and, when the status changed, `statusFrom` and `statusTo`; never description text. The project event
  stream carries them as `work_item.changed`.
- **Claims** (`claims.ts`). A program that moves an unassigned item to In progress assigns it to the person it acts
  for; on another person's item it is 409 `assigned_to_other` (`details.assignee`, or "Former member") unless the
  body says `takeOver: true` and the caller may edit the item. People are never refused. Later issues add refusals for
  everyone with `registerClaimCheck(check)` (HND-02's `run_active`).
- **tasks.md** (`generate.ts`, `sync.ts`, `tasks-doc.ts`, `status-mapping.ts`; the words are in
  [docs/specs/work-items.md](../../docs/specs/work-items.md)). A task line names its item with an `_Item: NEX-12_` meta
  line, matched by key, never by task number. `generateWorkItems(env, orgId, specId, actor)` makes an item for each
  line without a valid key, under the spec's advisory lock: the items are committed first with `pending_link`, then
  every `_Item:` line goes in one `applyServerChange` (source `work_items`), then `_Depends:_` ids become dependencies
  of origin `tasks`. A run stopped between the two links its pending items on the retry instead of making new ones;
  a second run makes nothing. It runs when the tasks phase is approved (`onSpecsActivity('work-items.generate',
  ['specs.phase.approved'])`, as the approver; dead jobs are counted in `jobs_dead_total{kind="specs.activity.work_items.generate"}`),
  and from the route for the "Create work items" button. `reconcileSpec` keeps both sides in step after each new
  revision of a `tasks.md` (`onDocumentMaterialized('work-items.sync')`) and in the worker's
  `specs.work_items.reconcile` job that each record change of a linked item enqueues: what the document changed goes
  to the records (history source `tasks_md`), what the records changed goes to the document (boxes, removed lines of
  canceled items, new lines of restored items and of items made on the record for the spec). A canceled item's line
  is removed; cancelling one whose line has open sub-task items is 409 `conflict` (`details.reason: 'has_children'`,
  their keys) until the body says `children: true`.
- **Notifications** (`notify.ts`, PLT-12, in the change's transaction): `specs.work_item.assigned` to the new assignee
  (not when people assign themselves), `specs.work_item.unassigned` to the previous assignee when someone else takes
  the item over, `specs.work_item.taken_back` to the assignee and the creator when a merged pull request took the item's
  change back (from the pull request sync, once per pull request), `specs.work_item.blocked` to the assignee and the creator when a program or another person sets
  Blocked, with the reason. Payloads carry the project id and key, the item key, who acted and (Blocked) the reason;
  `dedupeKey` is `work-item:<key>:<type>:<5-minute window>`. Changes from `tasks.md` and the platform notify nobody.
  `specs.work_item.reworded` goes from `completePhase` (`approvals.ts`) to whoever has an item that was begun with other words.
- **What a requirement said when the work began** (QAL-1, `begun-with.ts`, migration `0556_begun_with.sql`, table `work_item_requirement_words`):
  `writeEvents` keeps the words of an item's criteria when it gets them and, anew, when somebody begins (`keepWords`), and
  `materializeInTx` compares them with each new text of the requirements (`followWordsInTx`) and marks what differs, so that no list, alert or home reads
  a document. `rewordedOf` works out before, now and `movedTo` for the item's page and its brief (`reworded-brief.ts`);
  `POST /work-items/:key/still-fits` keeps the words of now.
- **What a program changed goes back** (QAL-1, `program-work.ts`, `program-work-routes.ts`, migration `0559_item_words_before.sql`):
  `GET /spec-projects/:projectId/program-work/:entryId` says of the piece of work that a line of the feed (`spec_activity`) belongs to what would
  go back, and `POST …/take-back` does it with `updateWorkItem`, `deleteWorkItem` and `cancelWorkItem` as the person. The values come from the
  history (`work_item_events.old`, and `old_words` for the sections of the description, of which the newest 50 of an item are kept). What an item
  that a program made is used by comes from the places of `agent-chat/take-back.ts`, which a test holds against the foreign keys of the database.
- **Members.** Removing a person from the project unassigns their open items there in the same transaction, with a
  history event of source `system` and no notification.
- **Limits.** 20,000 items a project, 50 dependencies, 50 links and 50 Context links an item, 500 labels a project and 20 an item (422
  `limit_reached`, `details.limit`); titles 1 to 300 characters, each description section 16 KB (400); 20 statuses a
  project with names of 40 characters (400); the routes' own rules ([limits.md](../../docs/cloud/limits.md)).

Metrics: `specs_work_items{status}` (a gauge the worker samples every minute through
`db.system('specs.work_items.count')`, summed over every project), `specs_work_items_sync_seconds`,
`specs_work_items_sync_conflicts_total{reason}`, `specs_work_items_sync_failures_total`,
`specs_work_items_generated_total`. Logs: `specs.work_items.generate_failed`, `specs.work_items.sync_failed`,
`specs.work_items.sync_conflict`, `specs.work_items.count_failed`. Alerts and the runbook:
`infra/observability/alerts/specs.yaml`, [specs-work-items-generate.md](../../docs/runbooks/specs-work-items-generate.md).

**For later issues.** The development seed `spec-work-items` (`infra/dev/seed/spec-work-items.ts`) makes `NEX-1` to
`NEX-5` from the demo spec's tasks; `createWorkItemsFixture(db, specsFixture)` in
`src/specs/work-items/__tests__/fixtures.ts` does the same for tests and returns the items by key and by task line.
Both use `withLiveDocuments` (`standalone.ts`): this process's co-editing service, or one started for the call.

Tests: `src/specs/work-items/__tests__/{routes,dependencies,brief,status-mapping,generate,sync,claims}.test.ts`,
`work-items.integration.ts`, `statuses.integration.ts` (WI-4) and `fixtures.integration.ts`, `test/seed-spec-work-items.integration.ts`; the role
matrix of every route is in `src/specs/__tests__/api.integration.ts`.

## Work item views

`src/specs/work-items/{query,bulk,views,view-routes,seed-large,views-export}.ts` are the views of a project's work items
(SPC-11; migrations `0057_specs_saved_views.sql` and `0058_specs_work_items_view_indexes.sql`; the words are in
[docs/specs/work-item-views.md](../../docs/specs/work-item-views.md)): one query for the table, board, roadmap and "My
work", the counts of their groups, bulk edit, moving a card, saved views and phases.

**Endpoints** (schemas in `packages/platform-client/src/schemas/specs-work-items.ts` and `specs-views.ts`, all under
`/api/v1/orgs/:orgId`):

| Method and path | Route id | Action |
|---|---|---|
| `GET /spec-projects/:projectId/work-items?status=&priority=&type=&assignee=me\|none\|<id>&label=&labeled=&dated=&phase=none\|current\|previous\|next\|past\|upcoming\|<id>&tz=<IANA time zone>&specId=none\|<id>&parent=none\|<key>&id=&hasPullRequest=&blocked=&due=overdue\|this_week\|before:<date>\|after:<date>&dates=<from>..<to>&q=&updatedSince=&sort=&fields=&limit=&cursor=` | `specs.workItems.list` → `{ items, nextCursor }` | `specs.project.view` |
| `GET /spec-projects/:projectId/work-items/groups?groupBy=status\|assignee\|priority\|phase\|type\|label\|spec&…filters&tz=` | `specs.workItems.groups` → `{ groupBy, total, groups, truncated }` | `specs.project.view` |
| `GET /spec-projects/:projectId/work-items/export.csv?…filters&sort=&columns=<table columns>&tz=` (WI-6) | `specs.workItems.export` → `text/csv` (a file; 422 `limit_reached` `rows_per_export` over 10,000 items; 10 a minute per person) | `specs.project.view` |
| `PATCH /spec-projects/:projectId/work-items/bulk` `{ items: [{ key, version }], set: { status?, blockedReason?, assignee?, priority?, phase?, labelsAdd?, labelsRemove?, dueDate? } }` | `specs.workItems.bulk` → `{ changed, items }` (`Idempotency-Key`) | `specs.workItem.write` |
| `POST /work-items/:key/move` `{ version, before?, after?, status? \| priority? \| type? \| assigneeId? \| phaseId?, blockedReason?, children? }` | `specs.workItems.move` → the item (`Idempotency-Key`) | `specs.workItem.write` |
| `GET /work-items?…` (the same query; `assignee` defaults to `me`) | `specs.workItems.myWork` | `org.read`, then only projects the person can view |
| `GET`, `POST /spec-projects/:projectId/views` `{ name, kind, query, layout?, shared? }` | `specs.views.list`, `.create` (201, `Idempotency-Key`) | `specs.project.view` (sharing: `specs.workItem.write`) |
| `GET`, `POST /my-work/views` `{ name, kind, query, layout? }` | `specs.views.myWorkList`, `.myWorkCreate` (201) | `org.read` |
| `PATCH /views/:viewId` `{ name?, query?, layout?, shared?, position? }`, `DELETE /views/:viewId` | `specs.views.update`, `.delete` (204) | its owner; a shared view also the project's admins (`specs.project.manage`) |
| `GET`, `POST /spec-projects/:projectId/phases` `{ name, position?, startDate?, targetDate? }` | `specs.phases.list`, `.create` (201, `Idempotency-Key`) | `specs.project.view`, `specs.workItem.write` |
| `PATCH /phases/:phaseId` `{ name?, position?, startDate?, targetDate? }`, `DELETE /phases/:phaseId` | `specs.phases.update`, `.delete` (204) | `specs.workItem.write` |

- **The query** (`WorkItemQuery`, strict): an unknown key, `q` over 200 characters, more than 50 values in a filter, a
  `limit` over 200, a sort key or column outside the fixed lists, or a cursor this service did not make for this sort
  answers 400 `validation_failed` naming the field, before any transaction opens. Each filter and sort key picks a
  fragment written in `query.ts`, and every value is a bound parameter. Values of one filter are or-ed, filters and-ed;
  `blocked=true` is the Blocked status or waiting for an item that is not Done or Canceled; `labeled=false` keeps items
  without a label (the table's "No label" group), `dated=false` the items with neither date (the roadmap's
  Unscheduled list) and `id=` the items named (the web views read again, with their own
  filters, the items an event of the project stream named). One or two sort keys (`-`
  reverses one); the item's key ends every sort, and nulls come last both ways. `fields` returns those columns and
  `id`, `key`, `number`, `projectId`, `version`, `updatedAt` (`pullRequests`, `waitsFor` and `agentRun`, the run of an agent that is
  at work on the item now, are only there when asked).
- **Phases** (WRK-4): each comes with `itemCount`, `doneCount`, `openCount` (Canceled counts in neither of the two) and `finishedAt`, the
  last change to Done of a phase that has done items and no open one. They are counted for what the person may see.
- **Pages.** The cursor is the last row's sort values, base64url JSON with a checksum, tied to the sort it was made
  for. A page is two reads: the ids in order (`specs.work_items.query`, keyset, `limit + 1`), then the items.
- **Groups.** Statuses, priorities and types in their fixed order, empty ones too; people, phases (by position) and
  labels (by name) with their counts, the "none" group last, at most 1,000 (`truncated`). `total` counts an item once.
- **Bulk edit** locks the items in id order and refuses the whole edit (409 `version_conflict`, `details.stale`: each
  stale key and its version now) when any was read at an older version; any other refusal names its item. Each item
  gets its own history rows and `specs.work_item.updated`, and the edit one `specs.work_items.bulk_updated`.
- **Move.** `before` and `after` are items of the same project; the new place is a key between theirs
  (`keyBetween`, `@nexgile/spec-model`'s `order-key.ts`, compared with `collate "C"`), under the project's
  `work_item_order` advisory lock. When a neighbour has no key yet, or the new key would pass 48 characters, every key
  of the project is spread again first (`spreadOrder`). A grouped field goes through SPC-10's `updateWorkItem` (Canceled
  through `cancelWorkItem`), so its rules and history apply; a place alone adds one version and one activity entry
  (`fields: ['order']`) and no history row. 409 `version_conflict` (`specs_work_items_move_conflicts_total`), or 409
  `conflict` with `details.reason: 'phase_gone'` when the phase was deleted meanwhile.
- **Saved views** (`spec_saved_views`): a personal view is its owner's alone (another person's answers 404), a shared
  one is seen by everyone who can view the project. The stored query is parsed again on each read: one that no longer
  parses is answered `outdated: true` (`specs_views_outdated_total`) and never used. Limits: 100 personal views per person
  in a project (and in "My work"), 50 shared views per project (422 `limit_reached`). When a person leaves the organisation the
  member hook `specs.saved_views` deletes their personal views; their shared views stay, with `ownerFormer: true`, and
  admins may change them. A person's views are in their personal export (`saved-views.json`, `views-export.ts`).
- **Phases** (`spec_project_phases`): names unique in a project ignoring case (409 `conflict`, `phase_name_taken`), a
  position (the others shift), dates; at most 200 (422). Deleting one moves its items to no phase, each with a new
  version and a history row. Events `specs.phase.created|updated|deleted`.
- **CSV export** (WI-6, `export-csv.ts`): the list's filters and sort (`WorkItemExportQuery`: no `fields`, `limit` or
  `cursor`; `columns` are the table's column ids, key and title always first when left out, the table's defaults when
  none). It counts first (`specs.work_items.count`) and refuses more than `WORK_ITEM_EXPORT_LIMITS.rows` (10,000) with
  422 `limit_reached` (`details`: `limit: 'rows_per_export'`, `max`, `count`), then reads at most that many with
  `queryItems` and the phases' and live specs' names. The file: a UTF-8 byte order mark, a header row of en.json's column
  names, CRLF lines, en.json's words for statuses, priorities and types; each cell through `csvCell`
  (`@nexgile/shared/audit/csv`: `=`, `+`, `-`, `@`, tab and carriage return get a leading `'`). An `authz-only` route
  (a file answer): it reads and writes `specs.work_items.exported` (rows, columns, filter names) in one `withOrg` of
  its own; `Content-Disposition` names `<KEY>-work-items-<date>.csv`, `Cache-Control: private, no-store`.
- **Phases relative to today** (WI-5, `phase-filters.ts`): `phase=current|previous|next|past|upcoming` is replaced,
  before the query is built, by the ids of the dated phases it names today (`specs.work_items.dated_phases`; the
  project's phases, or every project's for "My work", each project on its own), so a saved view keeps the word and
  follows the calendar. Today is the date in `tz` (an IANA name, list and groups queries only, not stored in a view;
  UTC without it). Current: start ≤ today ≤ target (a phase with one date lasts that day; undated phases never count);
  past and upcoming: ended before or starts after today; previous and next: the last past and the first upcoming in
  the project's order (position, then id). A value that names no phase keeps no items.
- **Large test data.** `bun scripts/seed-work-items.ts --org <slug> --project <KEY> --items <n> --seed <number>` (from
  `apps/platform-api`, development and test only: it exits 1 for any other `NEXGILE_ENV`) makes the project if needed,
  one phase per 500 items and the items, the same for the same seed, through SPC-10's service in the organisation's
  transactions (`seedLargeProject`; the organisation is found through `db.system('specs.work_items.seed')`).

Metrics: `specs_work_items_bulk_edits_total` and `specs_work_items_bulk_items_total` (their ratio is the mean size of a
bulk edit), `specs_work_items_move_conflicts_total`, `specs_views_outdated_total`,
and PLT-01's request metrics for each route id. Log: `specs.work_items.slow_query` (project id, filter keys, never
values, and the time) for a query over 1 s. Alert `SpecsWorkItemsListSlow` in `infra/observability/alerts/specs.yaml`,
runbook [specs-work-items-list-slow.md](../../docs/runbooks/specs-work-items-list-slow.md).

Tests: `src/specs/work-items/__tests__/views.test.ts`, `phase-filters.test.ts` (relative phases across dates and time
zones), `export-csv.test.ts` (the CSV's cells and escaping), `views.integration.ts` (each filter and sort against SQL,
bulk, 1,300 moves, views, phases and relative phases, the CSV export against the list and its 10,000 limit, "My work",
member removal, the export part) and `views-scale.integration.ts` (20,000 items:
p95 of 50 mixed requests under 200 ms, `EXPLAIN` reads indexes); `packages/platform-client/test/specs-work-item-views.test.ts`;
`packages/spec-model/src/__tests__/order-key.test.ts`.

## Pull requests that follow work items

`src/specs/github/` is SPC-12: a pull request whose title, description or head branch names a work item key is linked
to the item, and the item's status follows it. GitLab's merge requests and the pull requests of Azure DevOps and Bitbucket
do the same: only the read differs.

- `mentions.ts` finds the keys (a whole word, upper case in the title and description, fenced code skipped; any case in
  the branch), at most 20 a pull request; `status-rules.ts` gives the status a set of linked pull requests asks for,
  with the project's `settings.prSync` switches (`moveItems`, `doneOnMerge`, `commentOnPr`).
- `queries.ts` reads a pull request (and a page of a repository's) through GitHub's GraphQL API with an installation
  token of PLT-05's `spec_pr_sync` set, and summarises it with `@nexgile/shared`'s `summarizePr`, as the desktop does.
- `repo-sync/followed-request.ts` is what a read of any host answers (`FollowedRequest`): the host clients of
  `src/specs/repo-sync/` read it (`followedRequest(number)`, and `followedRequests` for a list), with the checks and
  the review put in GitHub's words by `@nexgile/shared/threads/host-checks`, which the cloud runner's cards use too.
  `repo-sync/host-comments.ts` writes the PR comment there.
- `apply.ts` applies one read in one organisation transaction under a lock per pull request: links from mentions
  (origin `mention`; never one a person removed), each link's `ref`, and the status rules for new links and changed
  states, written by `linkMentioned` and `applyStatusFromPullRequest` (`work-items/service.ts`) with the
  host as the history's source (`github`, `gitlab`, `azure_devops`, `bitbucket`) and the pull request as `source_ref`. A status set this way writes the task line's checkbox back.
- `pr-sync.ts`: the Git event subscriber `specs.pr-sync` (worker role) records each delivery in
  `spec_github_deliveries` and queues one `specs.pr_sync.read` per pull request per 5-second window; the jobs
  `specs.pr_sync.read`, `.backfill` (after a repository is connected), `.comment` (the PR comment, `comment.ts`),
  `.reconcile` (every 6 hours, `db.system('specs.pr_sync.reconcile')`), `.look_sweep` and `.look` (every hour, the
  repositories of the other hosts that no webhook told of in the last day) and `.deliveries_cleanup` (daily, 7 days); and
  the activity subscribers `pr-sync.link`, `pr-sync.unlink` and `pr-sync.backfill` (both roles enqueue them). OPS-16's
  `specs.pr_sync` switches all of it off; links keep their last state.
- `routes.ts`: the routes below. A re-scan locks the connections of the repository (every project that uses it), so
  one per 10 minutes holds across projects and instances; it queues `specs.pr_sync.backfill`.

**Endpoints** (schemas and route ids in `packages/platform-client/src/schemas/specs-prs.ts`, all under
`/api/v1/orgs/:orgId`; how it works for people: [docs/specs/pull-requests.md](../../docs/specs/pull-requests.md)):

| Method and path | Route id | Action |
|---|---|---|
| `GET /work-items/:key/pull-requests` | `specs.workItems.pullRequests` → `{ items: [{ id, ref, origin, createdBy, createdAt }] }` | `specs.project.view` |
| `GET /spec-projects/:projectId/settings` | `specs.projects.settings` → `{ prSync, runVideos, pullRequests: { lastDeliveryAt, repositories } }` | `specs.project.view` |
| `PATCH /spec-projects/:projectId/settings` `{ prSync?: { moveItems?, doneOnMerge?, commentOnPr? }, runVideos?: { days?, pictureInPullRequest? } }` | `specs.projects.updateSettings` | `specs.project.manage` |
| `POST /spec-projects/:projectId/repositories/:repositoryId/rescan` | `specs.repositories.rescan` (202 → `{ repositoryId, rescannedAt, rescanAvailableAt }`; 429 `rescan_too_soon` with `Retry-After` within 10 minutes) | `specs.repositories.manage` |

A link's `ref` holds its host (`provider`, absent for GitHub) and that host's `title`, `state`, `checks`, `review`, `headRef`, `author`, `updatedAt` and `mergedAt` once
the pull request was read, and `staleSince` while the host does not return it ("Not reachable"). Each repository of the
settings says whether the comment can be written there (`canComment`: the installation grants pull requests write, or the
connection's token may), and when it was last re-scanned. An item's history (`GET …/events`) names the pull request of a
change that one made in `sourceRef`. Audit:
`specs.pr_sync.settings_changed` (which switches, and all three as they are now), `specs.run_videos.settings_changed` (CWK-5: how long the videos of
runs are kept, and whether the first picture stands in the pull request) and `specs.pr_sync.rescanned`.

Metrics: `specs_pr_sync_deliveries_total{result}`, `specs_pr_sync_latency_seconds`,
`specs_pr_sync_graphql_calls_total{status}`, `specs_pr_sync_host_reads_total{provider,status}`,
`specs_pr_sync_reconcile_corrections_total`. Logs: `specs.pr_sync.applied`,
`specs.pr_sync.read_failed`, `specs.pr_sync.stale`, `specs.pr_sync.disabled`, `specs.pr_sync.comment_skipped`,
`specs.pr_sync.reconcile`, `specs.pr_sync.backfilled`. Alerts and the runbook: `infra/observability/alerts/specs.yaml`,
[specs-pr-sync.md](../../docs/runbooks/specs-pr-sync.md).

Tests: `src/specs/github/__tests__/{mentions,status-rules,queries,comment,webhooks,alerts}.test.ts` and
`pr-sync.integration.ts` (every criterion against OPS-01's fake GitHub, whose `_dev/pulls` routes change its pull
requests and send their webhooks, and the routes), `pr-sync-hosts.integration.ts` (the same journeys on simulated
GitLab, Azure DevOps, Bitbucket Cloud and Data Center) and `repo-sync/__tests__/followed-request.test.ts`; the web views in `apps/web/src/specs/prs/__tests__/`; the journey in
`apps/web/e2e/specs/specs-prs.e2e.ts`; Globex against Acme's routes in `infra/tests/isolation/specs.isolation.ts`.

## Cloud runs of work items

`src/handoff/` is HND-02's Run in cloud: a work item runs as a thread in one of the person's cloud workspaces, on one
repository of that workspace, and the item follows the thread. One row of `work_item_runs` (migrations 0059 and 0062)
per run. How it works for people: [docs/specs/run-in-cloud.md](../../docs/specs/run-in-cloud.md).

- `handlers.ts`: `specs.cloudRuns.options` (the person's workspaces as owner or editor that hold a repository connected
  to the item's project, the default one, the budgets, the open items it waits for, the active run), `.create` (202,
  `Idempotency-Key`), `.list`, `.get` and `.stop` (the person who asked, the workspace's owner or a project Admin), and
  the `work_item_run` resolver (a run's project).
- `service.ts`: `createCloudRun` in the route's transaction: the item (not done or canceled), the budget (cents, above 0,
  at most the maximum: 422 `budget_invalid`), the workspace (404 deleted or unknown, 403 without owner or editor), the
  repository (held by the workspace and connected to the project), the items it waits for (409 `waits_for_open` unless
  `force`), then under `pg_advisory_xact_lock(hashtext('handoff:' || org_id))` one active run per item (409
  `run_active`), the claim rule (409 `assigned_to_other` unless `takeOver`, which reassigns the item and tells the
  previous assignee), the person's hour (429), the organisation's active runs and the day's budget (402
  `quota_exceeded`). It assigns the item, inserts the run and enqueues `handoff.dispatch` and `handoff.watchdog`.
  `stopCloudRun`, `stopRunnerThread`, and SPC-10's claim check `handoff.run_active` (a claim by anyone else while a run
  is active answers 409 `run_active`).
- `dispatcher.ts`: PLT-02's jobs. `handoff.dispatch` (3 attempts) checks the kill switch, the person, the workspace and
  the repository again, builds the brief and criteria as the person (SPC-10), adds the spec's documents unless a merged
  SPC-13 export of the spec is on the base branch, and calls `threads:startWorkItemThread` (PLT-15, service `handoff`,
  acting for the person; it wakes a stopped runner). A refusal ends the run `refused` with the runner's code; a runner
  that does not answer is tried again by PLT-02's backoff (the runner answers the first thread of a run again), then
  ends `failed` / `runner_unavailable`. `handoff.watchdog` fails a run still not started after
  `RUNNER_START_TIMEOUT_SECONDS` and a minute; `handoff.resync` reads a quiet run's thread again every 10 minutes
  (`threads:getProject`, without waking the runner) for 7 days.
- `sync.ts`: the runner event sink `work_item_thread.changed` (PLT-15 gives the organisation and workspace of the
  runner's credential): an event of another workspace or an unknown run is ignored, a repeated one changes nothing.
  The run follows the thread's state; the item follows it with `workItemSyncFor` (In progress, Blocked with the
  summary, In review with the pull request linked, one comment when it fails or stops), as the person with source
  `agent`, until a person changes its status during the run (status sync off). A done or canceled item is never
  changed, and a run never sets Done (SPC-12 does, on a merge). Thread text is masked and cut to 2,000 characters.
  The runner reports Finished before the branch's pull request: an open or draft pull request reported after Finished
  is the move to In review, and "finished without a pull request" is commented only by `handoff.resync` with `noPr`,
  `NO_PR_GRACE_MS` (a minute) later, when the run still has none. A pull request whose address names the run's
  repository is linked by its github.com address (`prLinkUrl`).
- `steps.ts`, `steps-shown.ts`, `changes.ts` (CWK-2, behind `specs.run_steps`): the six steps of a run that builds, round by
  round. `makeSteps` writes a round's rows when it is asked for; `applyRunSteps` takes the runner's `work_item_thread.steps` and
  believes them only where the platform cannot look itself (`believed`: a pull request is done when the run's is known);
  `closeSteps` settles them when the run ends; `shownSteps` is what the API answers. With `specs.run_check` a round has the step of the
  second agent (CWK-3); what its checks left for the person comes with the last report (`left_over`), and the API answers it as `left`. `askForChange` queues the run again
  with the next round, under the same locks and limits as a new run.
- `tries.ts`, `asked.ts`, `pull-requests.ts` (CWK-4): how a run's change was tried out in the running application. `applyRunTry` keeps the
  runner's `work_item_thread.tried`, the last one of each round (`work_item_run_tries`). Once the step "Tries it out" ended, the job
  `handoff.tried` stores the results as a test run of the branch, for the lines that a test case checks (`recordTry`), and writes into the
  pull request at whichever Git host it is (`tellPullRequest` of `pull-request-text.ts`), each once: how it was tried out in its first lines, and what the
  second agent's checks left under "Left for you". Both parts are written at once, and only here. `askedOf` is the one place that says which
  lines a run was asked for, and what each of them is of.
- `films/` (CWK-5): the film of a try, one for the last try of each round (`work_item_run_films`). `receive.ts` takes it from the workspace's runner in parts,
  again and in any order; `store.ts` finds the film of a try by its moment (either may come first) and says what is told of it (`filmNote`); `routes.ts` gives it to
  whoever may see the run, with a link of 15 minutes for the video, and the first picture to a Git host; `keep.ts` ends what is over, once a day.
- `start-cloud-task.ts`: `startCloudTask` for SAG-04's automations, as the person the automation runs as (`runAs`):
  with `workItemId`, `createCloudRun` with `source: 'automation'`; without, `createCloudTaskRun`, a run with no item
  whose thread's task is the prompt (title: its first line; `task_prompt` is set to null once the run is running or
  final). `permissionMode: 'safe'` runs mode `chat`, `ask` and `allow-all` mode `code`; `openPullRequest: false` opens
  none; `enabledSourceSlugs` limits the thread's sources. The workspace is `workspaceId` or `runAs`'s most recently
  used one holding a project repository (`workspaces.ts`, shared with the options route); without one they may work in
  (owner or editor) it refuses with 403 `run_as_no_access`. The kill switch, the budget, the active runs and the day's
  budget apply; an automation has no hourly rate. A task run's changes touch no item, and its audit rows have no
  target and no `item`.
- `store.ts` (rows, `runJson`), `limits.ts` (the counts under the lock), `env.ts` (the environment from the app's
  dependencies; `main.ts` configures it, registers the jobs, the sink, the resolver and the claim check).

**Limits** (env, [platform-api.md](../../docs/cloud/platform-api.md)): `HND_CLOUD_RUN_DEFAULT_BUDGET_USD` (5),
`HND_CLOUD_RUN_MAX_BUDGET_USD` (50), `HND_CLOUD_RUNS_PER_PERSON_PER_HOUR` (20), `HND_CLOUD_RUNS_ACTIVE_PER_ORG` (20) and
`HND_CLOUD_RUN_ORG_DAILY_BUDGET_USD` (200). Route rules: create 20 an hour, stop 60 a minute, reads 120 a minute per
person. OPS-16's kill switch `specs.run_in_cloud` gates the create route and queued runs.

Audit: `work_item.cloud_run_requested`, `_started`, `_finished`, `_stopped` and `_taken_over` (ids, the key, status,
codes and amounts; never brief or thread text). Metrics: `handoff_cloud_runs_total{outcome,source,error_code}`,
`handoff_cloud_run_start_seconds`, `handoff_sync_events_total{result}`, `handoff_budget_refusals_total{limit}`. Logs:
`handoff.*` (run id, the item's key as `item`, workspace and thread ids). Alerts and the runbook:
`infra/observability/alerts/handoff.yaml`, [handoff-cloud-runs.md](../../docs/runbooks/handoff-cloud-runs.md).

Tests: `src/handoff/__tests__/*.test.ts` and `test/handoff.integration.ts` (the routes, jobs and runner events on
PostgreSQL with PLT-15's fake runner calls; it also prints the p95 from Run in cloud to the thread record over 20
runs, under 5 seconds). `bench/handoff-sync.ts --events 6000` replays a thread's recorded events through PLT-15's event
intake at 100 a second for a minute and fails when the hook ends 2 seconds or more behind.

## Code index

`src/code-index/` is SAG-07's platform side of the hosted code index ([docs/cloud/code-index.md](../../docs/cloud/code-index.md)).
Each workspace's runner indexes the default branch of its repositories; platform-api keeps it current and uses it.

- `push-events.ts`: a Git event bus subscriber (worker role) that enqueues one `code_index.refresh` job per workspace
  checking out a repository whose default branch was pushed, on GitHub or GitLab (`defaultBranchCommit(pushOf(event))`;
  dedupe `code-index:<workspace>:<repository>:<commit>`).
- `refresh-job.ts`: the job. A running workspace's runner gets `codebaseIndex:refresh` (PLT-15, service `code-index`,
  acting for the automation `code-index`, `wake: false`); a stopped one is never woken, the push is kept pending
  (`index_pending_commit`, `index_pending_pushes`) and the runner catches up at its next start.
- `handlers.ts`: `GET /api/v1/orgs/:orgId/workspaces/:workspaceId/code-index` (anyone who can see the workspace; live
  from the runner, else `cached: true`; 60 a minute) and `POST …/code-index/rebuild` `{ repositoryId }` (owner or
  organisation admin; 202, 409 `workspace_not_running`; audited `code_index.rebuild_requested`; 6 an hour).
- `search.ts`: `searchCode` and `searchCodeAcross`, null when there is no index to use (asleep, indexing, switched off,
  the runner failing), every hit masked with `redactSecretsInText`. SAG-01's design drafts add up to 5 hits (6,000
  characters) to their prompt (`specs/agent-jobs/code-query.ts` builds the query).
- `store.ts`: the columns of migration `0047_code_index.sql` on `workspace_repositories`; `keptStatus` keeps no runner
  folder and no path. What the index left out (CIX-1, `leftOut`) is kept with the status, checked row by row: a known
  reason, a short label, a number.
- `status.ts`: `freshIndexRows`, the states as fresh as the runner can say (asked while the workspace runs, 5 seconds,
  acting for the person; else the kept ones, `cached`), for the status route and the MCP tool `get_code_index_status`
  (`mcp/tools/get-code-index-status.ts`, BRN-1.1, `specs:read`, every client, Viewers and above): one entry per
  repository connected to a project, `not_indexed` for one the agent workspace does not check out yet, `ready` when
  at least one is connected and all are ready, `paused` while `specs.code_index` is off (no runner call).

**Repositories opened on demand** (RPO-5.1, [docs/cloud/code-index.md](../../docs/cloud/code-index.md#repositories-opened-on-demand)). A
project may have 200 repositories; its agent workspace checks five out and opens the others when a question needs them.

- `specs/agent-jobs/project-repositories.ts`: `readingSplit` decides which are the five main ones (chosen `kept_open` first, then the ones
  nobody chose for, in the order they were connected; `spec_project_repositories.agent_reads`). `specs/reads.ts` has the same rule
  in SQL for the settings page's list; a test keeps the two equal.
- `modules/runners/agent-workspace.ts` (`setAgentWorkspaceRepositories`): the main ones and the reading ones
  (`workspace_repositories.reading`) of an agent workspace; the runner gets the second kind as `readingRepositories`.
- `code-index/reading.ts`: the runner's `codeReading:open` and `codeReading:status`, and what is kept of them
  (`reading_state`, cleaned by `keptReading`: codes, numbers and the commit). A stopped workspace's `open` and `opening` read as `kept`.
- `mcp/tools/open-repository.ts`: the tool of the project agent's answers. It waits 20 seconds a call; each step is written on the answer
  (`specs/agent-chat/code-read.ts`, `spec_agent_chat_messages.code_read`), and the answer's stream sends it.
- `mcp/tools/search-code-all.ts` (RPO-5.2): words in the indexes of all the project's repositories, open or not
  (`searchReading`, the runner's `codeReading:search`), without those the person may not read; `code_read.search` keeps how many
  were searched. Kill switch `specs.search_all_code`.
- `specs/code-repositories.ts`: `GET /spec-projects/:projectId/code-repositories` (`specs.codeRepositories.get`), how much of
  the code is read: files read of how many, what was left out, branch, commit and time, and why one waits or failed (HLP-4); the
  chat panel, the settings and the first steps say it. Every project role, 60 a minute, never starts a workspace.
- `POST /spec-projects/:projectId/code-repositories/read` `{ repositoryId? }` (`specs.codeRepositories.read`, HLP-4; 202
  `{ state: "running" | "starting" }`): starts the agent's machine as a question does, so that it reads the code; on one that runs,
  `repositoryId` is fetched once more (the runner's `codeReading:again`). `specs.repositories.manage`; 404 for a repository that is not
  connected, 409 `repository_removed`, `no_repository`, `no_project_owner`; 6 a minute per person, `Idempotency-Key`.
- An answer that begins while a main repository is not read whole has a note on that in the agent's message, and
  `code_read.notWhole` for the line under it (`codeNotWhole`, `specs/agent-chat/turns.ts`).
- `PATCH /spec-projects/:projectId/repositories/:repositoryId` `{ agentReads }` (`specs.repositories.update`): project
  admins; 409 `five_kept_open` for a sixth; audited as `specs.repository.reading_changed`.

Kill switch `specs.open_repository`. Tests: `specs/__tests__/open-repository.integration.ts` (12 repositories, a fake
runner and agent, every role), `test/workspaces.integration.ts` ("RPO-5.1").

**Processes and decision tables in words** (CIX-8, [docs/cloud/code-index.md](../../docs/cloud/code-index.md#processes-and-decision-tables-in-words)).
`@nexgile/shared/codebase-index/readers` turns BPMN, DMN and Drools files into lines of words that know their lines of the file; and load
packages of SSIS, reports of SSRS, programs of SAS and notebooks
([CIX-10](../../docs/cloud/code-index.md#loads-reports-programs-of-sas-and-notebooks-in-words)). Exports of ServiceNow, Power Platform and SAP
have words in place of their text, for the evidence too (`textOfFile`, [DBR-9](../../docs/cloud/code-index.md#exports-of-platforms-in-words)).

- `mcp/tools/read-code-file-as-rules.ts`: the tool of every client (`specs:read`, Viewers and above): one file of a connected repository at a
  commit, in pages. Kill switch `specs.rule_files`; with it on, the turn's prompt names the tool (`ruleFiles`, `specs/agent-chat/turn-prompt.ts`).
- `specs/rule-evidence/in-words.ts`: a quote of evidence may be a line in words; `check.ts` keeps the file's own lines.
- Tests: `mcp/__tests__/read-code-file-as-rules.integration.ts` (every role, another organisation, a fake GitHub that fails),
  `mcp/__tests__/read-code-file-as-rules.test.ts`, `specs/rule-evidence/__tests__/in-words.test.ts`.

Kill switch `specs.code_index`; metrics `code_index_refresh_jobs_total{result}`, `code_index_search_total{result}`,
`code_index_search_seconds`; alert `CodeIndexSearchesFailing` ([runbook](../../docs/runbooks/code-index.md)).

Tests: `src/code-index/__tests__/push-events.test.ts`, `search.test.ts`, `alerts.test.ts` and
`code-index.integration.ts` (PostgreSQL, signed webhooks through the route, PLT-02's jobs and a fake runner: running
and stopped workspaces, pending pushes, the runner's failures, stored errors without paths, the status and rebuild
routes with their access, limits and audit row, `searchCode`, the kill switch and the metric labels);
`src/specs/agent-jobs/__tests__/code-query.test.ts` and the SAG-07 case of `jobs.integration.ts`.

## Versions

`src/specs/versions/` is the history of spec documents (SPC-06). Every `spec_document_versions` row is written by
SPC-02's `writeDocumentVersion` (`src/specs/collab/versions.ts`): an `auto` version after a pause in a document's changes,
a `named` one when a person names the current state, `approval` (SPC-07), `import` and `export` (SPC-13), `restore`, and
`baseline` (a freeze of the project, [Releases](#releases)).
Migrations `0051_specs_versions.sql` and `0052_specs_versions_indexes.sql` add the columns below and the timeline,
retention and restore-source indexes. People read the history in the spec page's History tab
([docs/specs/versions.md](../../docs/specs/versions.md)).

- **Authors.** A version lists the people whose changes are in it and not in the previous version (`authors`), and the
  kinds of server changes among them (`sources`: `agent`, `import`, `restore`, `suggestions`, …). They are gathered on
  `spec_documents` (`authors_since_version`, `sources_since_version`, up to `authors_upto_update_id`) from the stored
  updates when compaction folds updates into a snapshot, before it deletes them, and when a version is written
  (`collab/authors.ts`), so deleting old updates never loses who changed what. A new version copies both lists and
  empties them. Compaction and version writes lock the document's row before the compaction lock, as group commits do.
- **When the text was written.** `text_at` (migration `0561_version_text_at.sql`) is `spec_documents.text_changed_at` when the version is written.
  A restore to a point in time takes the latest version whose text was written by then, not the latest one that was saved by then.
- **Names.** 1 to 100 characters, unique among the document's versions (409 `name_taken`, checked under the document's
  row lock); `named_by` and `named_at` say who gave it and when.

**Endpoints** (schemas and route ids in `packages/platform-client/src/schemas/specs-versions.ts`, all under
`/api/v1/orgs/:orgId`; a version resolves to its document's project as `spec_document_version`):

| Method and path | Route id | Action |
|---|---|---|
| `GET /documents/:documentId/versions?kind=&named=true&limit=&cursor=` | `specs.versions.list` | `specs.document.read` |
| `POST /documents/:documentId/versions` `{ name }` | `specs.versions.create` (201, `Idempotency-Key`) | `specs.version.name` |
| `GET /document-versions/:versionId` | `specs.versions.get` (with `markdown`) | `specs.document.read` |
| `GET /document-versions/:versionId/download` | `specs.versions.download` (`text/markdown; charset=utf-8`, attachment `<kind>-<yyyy-mm-dd-hhmm>.md`, `nosniff`) | `specs.document.read` |
| `PATCH /document-versions/:versionId` `{ name: string \| null }` | `specs.versions.rename` | `specs.version.name` |
| `GET /spec-projects/:projectId/versions?specId=&documentId=&userId=&kind=&since=&until=&limit=&cursor=` | `specs.versions.timeline` | `specs.document.read` on the project |
| `GET /documents/:documentId/compare?from=&to=` (a version id or `current`) | `specs.versions.compare` | `specs.document.read` |
| `POST /document-versions/:versionId/restore` `{ revision }` | `specs.versions.restore` | `specs.version.restore` (Admins, Owners) |
| `GET /specs/:specId/restore-to?at=` | `specs.versions.restoreToPreview` | `specs.document.read` on the spec |
| `POST /specs/:specId/restore-to` `{ at, revisions }` | `specs.versions.restoreTo` | `specs.version.restore` on the spec |

Lists are newest first, 25 a page by default and at most 100. A version summary has no text; `get` and `download` do. The
timeline leaves out deleted documents and the documents of deleted specs; `userId` keeps the versions that person made
or is an author of. Naming the current state materializes the document first and writes a `named` version; renaming
gives any version a name, and `null` removes it. Naming and renaming together: 30 a minute per person (429
`rate_limited` with `Retry-After`).

**Compare** (`versions/compare.ts`): both texts are split into top-level blocks with SPC-15's `splitSpecBlocks`, equal
blocks are paired by their exact text (Myers' shortest edit script over the blocks; past 2,000 block edits, anchored on
the blocks unique on both sides), and the line diff of `@nexgile/shared/artifacts/version-diff` runs only inside each
run of blocks that differ. So two edits far apart are two hunks, and the line diff's size limit applies to one changed
region, never to the document. A hunk has the blocks and line ranges of both sides (line numbers of the whole texts) and
its lines; `stats` counts added, removed and changed lines and changed blocks. 422 `different_documents` for a version
of another document; 60 compares a minute per person; `specs_versions_compare_seconds`.

**Restore** (`versions/restore.ts`, 10 restores a minute per person, including restores of a spec):
1. With the document's row locked: 409 `document_locked` for an approved document, 409 `stale_revision` (with
   `details.documents`) when `revision` is not the document's.
2. `applyServerChange` with source `restore`. Its `precondition` checks the revision again under the document's
   server-change lock, so of two restores over one revision one is applied and the other gets 409 `stale_revision`.
   Its `before` writes a "Before restore" version of the text as it is, with what people typed up to that moment (an
   `auto` version with that name; restoring it undoes the restore); nothing is stored between it and the change, and
   what people type meanwhile stays in the restored text. The change replaces the live text through SPC-15's
   `applyMarkdown` (only the blocks that differ change, so open editors keep their place and their connection). The
   text it gives must have the version's `markdown_sha256`. If it has not, nothing is changed,
   `specs.version.restore_failed` is audited and logged (ids and hashes), and the answer is 500 `restore_mismatch`
   ([runbook](../../docs/runbooks/specs-restore-mismatch.md)).
3. A `restore` version of the result (`restored_from_version_id` is the version restored).
4. Activity `specs.version.restored` with event type `document.restored`. Pending suggestions whose text the restore
   replaced become `outdated` and comment threads on removed text are orphaned, as after any change.

A client offline during a restore sends its edits when it reconnects; they merge into the restored text like any
concurrent edit. **Restore a spec to a point in time** takes, for each live document of the spec, its latest version at
or before `at`; the preview lists each document with `restore` or `unchanged` (`same_text`, `no_version`). The restore
checks every document first (an approved document or a revision other than the preview's refuses the whole request,
with `details.documents`), then restores them one by one; a failure applies every "Before restore" text back. The
spec's workflow and approvals are not changed. `specs.spec.restored_to` sums it up. Metric:
`specs_version_restores_total{result}` (`ok`, `stale`, `locked`, `mismatch`).

**Retention** (`versions/prune.ts`, the hourly `specs.versions.prune` job on the worker role, system task
`retention.sweep`): every version is kept for `SPECS_VERSIONS_KEEP_ALL_DAYS` (30); after that the last unnamed `auto`
version of each hour (UTC) is kept until `SPECS_VERSIONS_KEEP_HOURLY_DAYS` (90), then the last of each day. A named
version, any other kind, a version a restore copied, a version a frozen release holds (SCP-4) and a document's newest
version are never pruned. Past
`SPECS_MAX_VERSIONS_PER_DOCUMENT` (5,000) the oldest prunable versions go first, whatever their age. The CRDT state of
unnamed `auto` versions older than 30 days is dropped (the Markdown stays). Batches of 1,000, one statement each, which
checks the row again; a run stopped halfway and run again deletes exactly what one run would.

Audit and activity: `specs.version.named`, `.renamed` and `.unnamed` (ids, kind, revision and the name's length; never
the name or the text), `specs.version.restored`, `specs.version.restore_failed`, `specs.spec.restored_to`, and one `specs.versions.pruned` row per organisation a retention run changed (counts and bytes,
also logged as `specs.versions.pruned` with what the organisation's versions hold after it). Metrics:
`specs_versions_written_total{kind}`, `specs_versions_pruned_total`, `specs_version_restores_total{result}` and
`specs_versions_compare_seconds`. Alerts: any restore mismatch (page) and a dead prune job (ticket), in
`infra/observability/alerts/specs.yaml`.

Tests: `src/specs/versions/__tests__/retention.test.ts` (the rules over 10,000 generated versions with a test clock),
`routes.test.ts` (cursors, file names), `authors.test.ts` (where authors are collected), `compare.test.ts` (the block
pairing, line numbers, a 512 KB document), `restore.test.ts` (every file of SPC-15's corpus: 50 random edits, then the
restore gives version 1 byte for byte), and `versions.integration.ts` (PostgreSQL: authors of two people and an agent,
authors after compaction, naming, renaming and idempotency, refusals, the timeline, retention at 200 days, a run
stopped halfway, a job that always fails ending `dead`; compare over HTTP; restore with two editors connected, two
restores over one revision, an approved document, a client offline, suggestions and comments, a spec to a point in
time, a room another instance holds, and the restore time).

## History from before Nexgile

`src/specs/past-versions/` (JSY-5, #1094): the versions and approvals a document had in another system, as records with
their proof ([docs/specs/past-versions.md](../../docs/specs/past-versions.md)). An entry is a `spec_past_versions` row
(migration `0191_spec_past_versions.sql`), never a `spec_document_versions` row and never a `spec_phase_approvals` row:
nothing that restores, compares or approves can find one. Forced row-level security with the usual `org_isolation`,
`platform_roles` and `backup_read` policies.

**Endpoints** (schemas and route ids in `packages/platform-client/src/schemas/specs-past-versions.ts`, all under
`/api/v1/orgs/:orgId`, signed-in session only):

| Method and path | Route id | Action |
|---|---|---|
| `GET /documents/:documentId/past-versions` | `specs.pastVersions.list` (the entries; for who may confirm them also what is `proposed`, and `manage`) | `specs.document.read` |
| `POST /documents/:documentId/past-versions` | `specs.pastVersions.add` (201, `Idempotency-Key`; written by hand, with a file or a link) | `specs.version.restore` |
| `POST …/past-versions/read` | `specs.pastVersions.read` (the agent job `read_past_versions`) | `specs.version.restore` |
| `POST …/past-versions/from-source` | `specs.pastVersions.fromSource` (the versions the file's connected source lists) | `specs.version.restore` |
| `POST …/past-versions/confirm` | `specs.pastVersions.confirm` (1 to 200 proposed entries, corrected or not; `withoutNames`; all or none) | `specs.version.restore` |
| `DELETE /documents/:documentId/past-versions` | `specs.pastVersions.remove` (by ids, taken over or proposed; `onlyProposed` refuses when one was taken over meanwhile) | `specs.version.restore` |
| `POST /spec-projects/:projectId/past-versions/table` | `specs.pastVersions.table` (reads a CSV file; with `confirm`, the sum the person saw, takes it over) | `specs.version.restore` on the project |

- **Refusals.** 422 `past_version_refused` with `details.problem`: `day_missing`, `day_too_new` (after the UTC day of
  `spec_documents.created_at`, in `details.madeOn`), `nothing_said`, `already`, `decided` (confirmed or discarded
  meanwhile), `secret`, `file_not_usable`, `no_versions_there`, `not_at_source`, `source_refused`, `table_unreadable`,
  `table_changed`. 409 `job_running`, 422 `limit_reached` (`past_versions_per_document`: 500), 403 `feature_disabled` for
  every change but removing while `specs.past_versions` is off. A knowledge note, another project's file and another
  organisation's document are 404.
- **The proof.** The current version of a knowledge file the person can read (`proofFile`): its name and SHA-256 are
  copied to the entry. `knowledge/proofs.ts` keeps `deleteFile` from deleting it (409 `file_is_proof`) and
  `pruneVersions` from dropping that version; proposals nobody confirmed go with their file.
- **The agent.** `read-kind.ts` registers `read_past_versions`: the prompt and the parts of a long file are
  `@nexgile/shared/specs/past-approvals`, and `checkedPastVersions` drops every name, version, meaning and day of the
  answer that does not stand in the file.
- **Connected sources.** A connector with `listsVersions` gives its readers `versions()`
  (`knowledge/connectors/connector.ts`); `knowledge/connectors/versions.ts` reads the lists of Microsoft Graph
  (`driveItem` versions) and Confluence Cloud (REST v2). The source is asked between two transactions, never inside one.
- **What reads the entries.** `takenOverUntil(tx, documentIds, until)`: a release's export (`releases/export.ts`), and
  the auditor's export (SCP-7, `controls/auditor-export.ts`). When a document that a release holds is purged, its entries move to the
  kept document (`releases/hold.ts`).
- **Activity and audit.** `specs.past_version.taken_over` (origin, how many, whether names were left out) and
  `specs.past_version.removed`, through `recordSpecsEvent`; the project event `document.past_versions_changed`. Never a
  name, a day or a quote; logs hold ids only.

Tests: `src/specs/past-versions/__tests__/past-versions.integration.ts` (order, rights, confirming, sources, the table, no
effect on phases, the proof, the switch), `__tests__/table.test.ts` (the CSV file),
`packages/shared/src/specs/__tests__/past-approvals.test.ts` (reading a signature table, also with an empty line),
`src/knowledge/__tests__/source-versions.test.ts` and `apps/web/e2e/specs/specs-past-versions.e2e.ts`.

## Releases

`src/specs/releases/` freezes a whole project as one version (SCP-4, [docs/specs/releases.md](../../docs/specs/releases.md)),
behind the kill switch `specs.releases`. Migration `0163_specs_releases.sql`; routes `SPECS_RELEASES_ROUTES`.

- `freeze.ts` is the freeze: one transaction locks the scope's documents in the order of their ids, writes a `baseline`
  version (`writeDocumentVersion`) for each whose text is newer than its last version, and then reads everything else and
  writes it down in **one statement**, so documents and states are from one moment. `spec_document_versions.upto_update_id`
  says which documents have no edit since their last version, so only the others are loaded. A deadlock runs the
  transaction again (three times at most); any other failure leaves nothing.
- `scope.ts` is what a release holds (`scopeTables`, the same words for the check and the freeze), the warnings and the
  policy that makes one a stop. `store.ts` lists, plans, changes and deletes; `registerReleaseGuard` lets another module
  refuse a delete (a signed approval, SGN). `authz.ts` has the rights: `releases.read`, `.write` and `.delete`.
- `hold.ts` keeps held versions when `specs.purge` deletes their document: they move, with the files their text shows, to
  a kept document (no text, no spec, deleted from the start, named `frozen-<id>`), which the purge takes once no release
  holds it. **A new job that deletes versions or documents must leave out what `spec_release_documents` names**; the
  foreign key makes its transaction fail otherwise.
- `contents.ts` reads a frozen release: its documents (`heldDocuments`), specs and approvals, one document's text, and the
  recorded states part by part. `heldPath` is the path a document had, for links and the export. A file of a deleted
  document is served while a release holds the document (`onlyInRelease` in `attachments.ts`).
- `compare.ts` compares two releases, or one with the project now (its documents and requirements through
  `compareRequirements` of `@nexgile/spec-model`, which pairs requirements by ID and, once a document was numbered again, by
  their words). One document's comparison is the version comparison's own (`VersionCompare`).
- `export.ts` writes the zip: documents at their repository paths, `CONTENTS.md`, `release.json` and `SHA256SUMS`, with
  the limits, the secret check and the stream of the repository download (`repo-sync/archive.ts`).
- `read_spec_document` of the MCP server takes `release` (`mcp/tools/read-spec-document.ts`).

Audit and activity: `specs.release.created`, `.updated`, `.frozen`, `.exported`, `.deleted` and
`specs.release_policy.changed` (ids, counts and field names; never a name, a note or a reason). Log lines: `specs.release.frozen` (documents, versions written,
time) and `specs.release.freeze_retried`. Versions written count in `specs_versions_written_total{kind="baseline"}`.

Tests: `releases.integration.ts` (PostgreSQL: 300 documents frozen while five people type, what a release holds after
everything changed, failures, pressing twice, scopes, each cleaning job, deletes, rights, limits, the switch, the log),
`releases-read.integration.ts` (reading after renames, deletes and a purge, comparing two releases of 300 documents, the
zip's sums, rights), `compare-export.test.ts` (paths, sums and lists), `test/mcp-releases.integration.ts`, and the web
app's `specs-release.e2e.ts`.

## API contracts

`src/specs/contracts/` holds OpenAPI and AsyncAPI files as documents of a spec (DSI-1,
[docs/specs/api-contracts.md](../../docs/specs/api-contracts.md)), behind the kill switch `specs.contracts`. Migration
`0183_specs_contracts.sql`; routes `SPECS_CONTRACT_ROUTES`. A contract is a row of `spec_documents` of kind `contract`,
so co-editing, versions, comments, suggestions, search and mentions are the document's own.

- `store.ts` adds, lists, renames and deletes under the lock of the project and the spec; `replace.ts` puts a whole new
  text in as the lines that differ, between two versions.
- `runner.ts` and `worker.ts` run the checks and comparisons of `@nexgile/spec-model/contracts` on two threads of their
  own, 10 seconds at most a run, and keep results by the hashes of the texts. `texts.ts` collects the files a contract
  refers to: those of the project now, those of a version's time, those a frozen release holds, or those of one commit
  (`repository.ts`). Nothing here asks the network for a reference.
- `compare.ts` compares a contract with its approved version, a version, a release or the repository's file;
  `approval.ts` does so for the Approve dialog, and refuses an approval without the reasons the policy asks for.
- `draft.ts` and `draft-reading.ts` are the agent's side (`propose_contract`): what is proposed must pass the checks,
  name a criterion for each route and hold no credential. `../../handoff/` gives a cloud run its spec's contracts as
  files, and `../../drift/contracts.ts` compares them with a pull request's.

Audit and activity: `specs.contract.created`, `.updated`, `.replaced`, `.deleted` (ids, sizes and field names; never a
file name or text). Log lines: `specs.contracts.stopped`, `specs.contracts.unavailable`, `drift.contracts_unread`,
`handoff.contracts_unread`. A stopped run counts in `specs_checks_runs_stopped_total`.

Tests: `contracts.integration.ts`, `contracts-approval.integration.ts`, `contracts-agent.integration.ts` and
`contracts-repo.integration.ts` (PostgreSQL), and the engine's own in `packages/spec-model/src/contracts/__tests__/`.

## Imported databases

`src/specs/code-imports/` keeps the definitions of a database, uploaded as the one file that a script of `scripts/db-export`
wrote, as a read-only repository of a project (DBR-1.2, [docs/cloud/database-export.md](../../docs/cloud/database-export.md#import-it)),
behind the kill switch `specs.code_imports`. Migration `0215_code_imports.sql`; routes `SPECS_CODE_IMPORT_ROUTES`. An import is a
row of `repositories` with the provider `import`, so the index, the coverage, links and evidence are those of any repository.

- `service.ts` starts an upload (PLT-17's storage, object class `code-imports`), and its job reads it once storage checked it;
  `object-class.ts` ties the two. `thread.ts` and `worker.ts` run `reading.ts` on a thread of its own, 5 minutes at most:
  unpack with limits, read the export (`@nexgile/shared/db-export`), hide secrets, and make the Git objects of one commit.
- `git-objects.ts` writes blobs, trees, commits and packs without a Git program. `store.ts` keeps each object once, compressed
  (`code_import_objects`), so a later version adds what changed.
- `host.ts` answers what `repo-sync/hosts.ts` asks of a Git host (the head, a tree, a blob) from those rows. `git-http.ts` is
  what a runner's `git clone` and `git fetch` ask, with a token of `token.ts` that names one workspace; a push is refused with
  a sentence.
- `comparison.ts` compares the routines with the SQL files of the project's other repositories (`compare-worker.ts`), after a
  version, a push, a connected or disconnected repository, or when a person asks; asks within a minute are one job.
  `code_import_files` keeps names, lines and signs of a file's routines, never its text.
- `address.ts` is the address of an import and of its files in the web app, for links in answers and evidence.

Audit and activity: `specs.code_import.version_added` and `.deleted` (ids and counts; never a name of the database, an object or
a file). Log lines: `specs.code_import.ready`, `specs.code_import.failed`.

Tests: `code-imports.integration.ts` (PostgreSQL and a real Git: import, a second version, evidence for a rule that is only in a
trigger, the comparison, clone, fetch and a refused push, rights, the switch, delete), `reading.test.ts` (archive attacks,
limits, masking, paths), and the web app's `specs-database-import.e2e.ts`.

### Uploaded code

The same folder keeps folders of code that people upload as a zip, tar or tar.gz (RPO-17,
[docs/cloud/code-upload.md](../../docs/cloud/code-upload.md)), behind the kill switch `specs.code_uploads`: an import of the kind
`archive`, with a repository, a commit for each upload and the same reads. Migration `0330_code_uploads.sql`. What is different:

- `uploads.ts`: the file comes through this service in parts of 8 MiB (`specs.codeUploads.part`), each with its checksum, into one
  multipart upload of object storage; `specs.codeUploads.complete` queues the job that reads it. A run that starts again first drops
  what the last one stored.
- `archives/`: the reader, on a thread of its own, 30 minutes at most, which reads the stored file in ranges and never writes a file:
  `zip.ts` and `tar.ts` list and unpack, `paths.ts` says what a path may be, `entry.ts` counts and hashes, `read.ts` makes blobs,
  trees and the commit. A path or a link out of the folder, a password, a file that grows 500 times and too many files or bytes end
  the reading with a reason and the path (`failure.ts`); a file over 50 MiB, a device and the folders of another version control
  system are left out and listed.
- Its files are not rows: `blobs.ts` writes them into segments of some 16 MB in object storage (class `code_import_pack`), each file
  as Git packs it, and `code_import_objects` knows its place. `git-http.ts` streams a pack from there.
- Secrets stay in the files, as in a connected repository, and are masked where a file is shown and in every answer.
- `kinds.ts` tells an imported database from code: uploaded code comes in the order of the connected repositories, a database last.
- `workspaces.ts` says which uploads a person's own workspace may hold: those of the projects in which they may edit documents. An
  import of a database is in the workspaces of the agents only.
- A version changes the project as a push does: links are checked, new code is listed (`new-code/`), an impact report and the
  comparison with a database are made. Its tag `upload-<n>` is what a release names.

A coding thread in such a repository is told that it cannot push and why (`packages/shared/src/threads/pull-requests.ts`,
`READ_ONLY_COPY_REASON`); a push is refused by `git-http.ts` with the same reason.

Audit and activity: `specs.code_upload.version_added` and `.deleted` (ids and counts; never a name or a path of the code).

Tests: `code-uploads.integration.ts` (PostgreSQL and a real Git), `archives/__tests__/archives.test.ts` (attacks, limits, formats),
and the web app's `specs-code-upload.e2e.ts`.

## Repository sync

`src/specs/repo-sync/` sends a project's specs to a connected repository as a pull request, downloads them in the
repository layout, and imports them back (SPC-13). Migration `0055_specs_repo_sync.sql` adds `spec_sync_states`,
`spec_exports` and `spec_imports`; `0056_specs_repo_import.sql` allows the approval source `import` and adds
`spec_imports.error_details`. People read about it in [docs/specs/repository.md](../../docs/specs/repository.md).

- **Layout** (`layout.ts`, pure): a spec's documents of its type's kinds at `<specs_root>/<slug>/<kind>.md`, its
  `workflow.json` (the stored state through `parseWorkflowState`, without `sessionId`, `JSON.stringify(…, null, 2)`
  and a newline), product and steering documents at `<steering_root>/<name>.md`, system design documents at
  `<steering_root>/design-<name>.md`, skills at `.nexgile/skills/<name>/SKILL.md` and features (DOC-1.3) at
  `.nexgile/features/<name>.md`, sorted by path. Exports, archives and imports share it, so a download holds what
  an export commits. `paths.ts` checks every path before any call to the Git host (422 `path_not_allowed`: nothing
  under `.github/`, no `..`, `.git`, backslash or control character, only `.md` and `workflow.json` in the folders, and
  in a spec's `assets/` folder only `<attachment id>-<name>` with a name of letters, digits, `.`, `_` and `-`).
- **Git host** (`git-host.ts`): `GitHostClient`, with `GitHubHostClient` over PLT-05's client and an installation
  token of the `spec_export` set narrowed to the repository (asked per export, never stored; a 401 asks for a new one
  once). Text up to 256 KB goes inline in the tree, so most exports are one tree and one commit call. The ref moves with
  `force: false`, so a push made meanwhile is never overwritten (`not_fast_forward`). The unit tests use
  `__tests__/memory-host.ts`.
- **Export** (`export.ts`): the route (`startExport`) checks the selection, 10 exports an hour per project, one running
  export per project and repository (the partial unique index `spec_exports_running_key`: 409 `export_running` with
  the running export and who started it; one left 15 minutes is `abandoned` first; while an import is applied, which
  holds the sync's advisory lock that the start shares, 409 `export_running` with `reason: import_running`), the paths, credentials
  (`findSecretsInContent`: 422 `secret_in_export` with the file and line) and the files someone changed in the
  repository since the last sync (409 `repository_changed` with the paths and `choices`, unless
  `overwriteRepositoryChanges`). A refusal is the route's answer and nothing reaches the repository. Then the job
  `specs.repo_sync.export` (dedupe `export:<id>`, 3 attempts) runs the steps `versions` (an `export` version of each
  document), `checked` (the files again, and `lintSpec`'s findings for the pull request), `committed`, `branch` and
  `pull_request`, recording each in `spec_exports.step`, so a deploy resumes it from the next step. A commit goes on
  the open export pull request's branch while its head is still the commit made for it; otherwise on
  `nexgile/specs/<key>-<yyyymmdd-hhmm>[-n]`. A file in the repository counts as changed when it is neither the
  export's text, nor the sync state's base, nor a blob an earlier export of the repository committed.
  RUN-19: a GitLab connection's project is exported through `GitLabHostClient` (`gitlab-host-client.ts`, PLT-06's
  token and `safeFetch`, `routes.ts`' `gitlabHost`): the `api` scope is checked first (409 `api_scope_missing`), the
  commit goes onto the branch itself (`start_sha` for a new one; GitLab cannot move a branch, so a push to it is a new
  branch, or `repository_changed` between the read and the commit), a merge request opens, and GitLab's refusals are
  `gitlab_refused`, `gitlab_unavailable`, `gitlab_rate_limited` and `gitlab_access_unavailable`
  ([docs/cloud/git-hosts.md](../../docs/cloud/git-hosts.md#spec-export-as-a-merge-request)). Roots under `.gitlab/`
  are refused. `specs_repo_exports_total` and `specs_repo_export_duration_seconds` carry `provider`.
  Images (SPC-17, `assets.ts`): a spec document's links to ready images of its project become `assets/<id>-<name>` in
  the exported text and their bytes are committed at `<specs_root>/<slug>/assets/<id>-<name>` (read through `objects`,
  counted toward the 2,000 files, at most 100 MB of images an export, else `limit_reached` with
  `limit: export_asset_bytes`); other documents and
  images of other projects keep their links. Without `objects` the links are left as they are.
- **Archives** (`archive.ts`): the same files as a zip (`fflate`, a fixed time on every entry, so the same documents
  give the same bytes), at most 2,000 files and 50 MB, with the credential check; the images an export would commit
  are in it too.
- **Jobs** (`jobs.ts`): the export job (a queued export fails with `feature_disabled` while `specs.repo_sync` is off),
  and the hourly `specs.repo_sync.sweep`, which finds exports left running through `Db.system('retention.sweep')` and
  abandons them in their organisation; RUN-19's daily `specs.repo_sync.follow` reads the merge request of each open
  GitLab export (`openHostExports`, `Db.system('git.sync')`, at most 500) and closes the exports as the webhook
  would, for connections without a webhook. `specs.repo_sync.merged`, once for each merge, reads the exported files at the
  merge commit and keeps with the export those that a reviewer changed on its branch, for the spec's status.
  `specs.repo_sync.pushed`, queued for a push to the default branch, keeps with the sync states which documents are
  another text there (`changed_there_commit_sha`), for the same line.
- **Plan** (`plan.ts`, pure): one file against the document and the sync base (`spec_sync_states.base_markdown`):
  `unchanged`, `fast_forward` (only the repository changed), `tasks_status_only` (`tasks.md` whose repository side
  changed only check marks and `_Branch:_` lines: `specTaskStatusEdits` writes those states over our text, parents
  recomputed; both sides changing one task's mark differently falls through), `merged` or `conflict`
  (`merge3Chunks` of `@nexgile/shared/artifacts/merge3`, which `merge3` is built on); without a base two different
  texts are one conflicting region. A conflict resolves with `{ take }`, `{ regions }` (a side per region) or
  `{ text }` (no conflict markers, at most a document's size).
- **Import** (`import.ts`): the preview (`previewImport`, 10 an hour per project) resolves the ref (a full sha is a
  commit first, else a branch: 404 `ref_not_found`), lists the tree once and refuses before any read what the layout
  does not allow (`invalid_name`, `not_a_file`, `unknown_file`, over 512 KB `too_large`; past 2,000 files, 200 specs
  or 50 MB, 422 `import_too_large`), reads the rest 8 blobs at a time (not UTF-8: `invalid_text`), and plans each file
  (`type_changed`, `invalid_workflow`, an approved document that would change `document_locked`). The plan is stored
  in `spec_imports.plan` with the conflicting regions' text and no other text. Apply (`applyImport`) needs a
  resolution for each conflict (422 `unresolved_conflicts` with the paths), holds a transaction-level advisory lock
  per project and repository (a second apply, or an export running: 409 `export_running`), reads the blobs again and
  applies in order (SPC-17: a spec folder's `assets/` files are listed and never refused; a link to an image the
  project already holds becomes its URL again; a new image linked from a planned document is planned as `kind: 'asset'`
  and refused for `asset_too_large` unread, `asset_type_not_allowed`, `image_too_large` or `asset_limit_reached`, 200 a
  document and 200 files or 100 MB an import; at apply it is read, checked again, stored with `putFromServer` and added
  as the document's attachment by `addImportedImage` in the document's transaction, and `quota_exceeded` leaves it
  out): a new spec through `createSpec` with the repository's text and the approvals of its
  `workflow.json` (`recordImportedApproval`: source `import`, the importing person, completing the phase); an
  existing document with an `import` version, the plan made again against the current text, `applyServerChange`
  (source `import`, SPC-15's `applyMarkdown`) while the revision holds (3 tries, then 409 `stale_revision`), a second
  `import` version and the sync state; a `workflow.json` adds the approvals it holds; a new steering file, skill or feature goes
  through `createProjectDoc`. The first file that fails stops the apply (`failed`, `applied` keeps what went through) and
  applying again carries on. GitHub is read with a `repository_read` token, a GitLab repository with its connection's
  token through `GitLabHostClient` (RPO-2.2; `routes.ts`' `importEnv`): GitLab's list of files has no sizes, so only the
  specs, steering, skills and features folders are listed, a file is read up to its limit and refused as `too_large`
  past it, and an image is measured when it is read. Before the first call `assertHost` answers what a GitLab connection
  cannot do (`gitlab_access_unavailable`). `discardImport` drops a preview.
- **Webhook follow-up** (`webhook.ts`): the `GitEventBus` subscriber `specs.repo-sync` (worker) reads `pull_request`
  `closed` deliveries of `nexgile/specs/` branches whose number is an export's: merged, each exported file's sync state
  becomes the export version's text at the merge commit (a blob equal to the text with its image links in the
  `assets/` form counts as that text) and the exports are `merged`; closed, they are `closed`. Any
  other pull request changes nothing. RUN-19: a GitLab `Merge Request Hook` (`merge` or `close`, by `iid` and
  `source_branch`) is read the same way, the merge commit being `merge_commit_sha`, else `squash_commit_sha`, else
  `last_commit.id`.
- **Status** (`status.ts`): the spec page's line, from the database only (no GitHub call): for each repository
  connected to the spec's project, the newest sync state of its documents, how many equal their base, the newest
  export of the spec, and the files changed in the repository since the sync, taken from the newest import preview
  (a result other than `unchanged` or `refused`) or `repository_changed` export refusal after the sync, whichever is
  newer, within the spec's folder.

**Endpoints** (schemas and route ids in `packages/platform-client/src/schemas/specs-repo.ts`, all under
`/api/v1/orgs/:orgId`; an export resolves to its project as `spec_export`):

| Method and path | Route id | Action |
|---|---|---|
| `POST /spec-projects/:projectId/exports` `{ repositoryId, specIds?, includeProjectDocuments?, baseBranch?, title?, overwriteRepositoryChanges? }` | `specs.exports.create` (202 `{ exportId }`, `Idempotency-Key`; behind `specs.repo_sync`) | `specs.repo.export` (Editors and up) |
| `GET /spec-exports/:exportId` | `specs.exports.get` (status, step, branch, pull request, files, findings, error) | `specs.project.view` |
| `GET /specs/:specId/archive.zip` | `specs.archives.spec` (`<slug>.zip`) | `specs.document.read` on the spec |
| `GET /spec-projects/:projectId/archive.zip` | `specs.archives.project` (`<key>.zip`) | `specs.document.read` on the project |
| `GET /spec-projects/:projectId/download/combined?module=requirements\|specs\|product\|design&specIds=…` | `specs.downloads.combined` (EDT-6: one Markdown file `<key>-<module>.md` with a table of contents; `specIds` keeps the specs a page's filter shows, comma separated or repeated, 1 to 200; at most 200 specs, 2,000 documents and 50 MB, else 422 `limit_reached` with `specs_per_download`, `documents_per_download` or `download_bytes`; `repo-sync/combined.ts`) | `specs.document.read` on the project |
| `GET /documents/:documentId/markdown?download=1` | `specs.document.markdown` (attachment `<kind>.md` or `<name>.md`) | `specs.document.read` |
| `POST /spec-projects/:projectId/imports` `{ repositoryId, ref?, paths? }` | `specs.imports.create` (201, the plan; `Idempotency-Key`; behind `specs.repo_sync`) | `specs.repo.import` (Admins and the Owner) |
| `GET /spec-imports/:importId` | `specs.imports.get` (status, ref, commit, each file's result and conflicts, applied paths, error) | `specs.document.read` on its project |
| `POST /spec-imports/:importId/apply` `{ resolutions? }` | `specs.imports.apply` (behind `specs.repo_sync`) | `specs.repo.import` |
| `DELETE /spec-imports/:importId` | `specs.imports.discard` (204) | `specs.repo.import` |
| `GET /specs/:specId/repo-status` | `specs.repoStatus.get` (per connected repository: the sync's ref and commit, documents in sync and changed here, the last export with its pull request, files changed in the repository since the sync, the pending import) | `specs.document.read` on the spec |

An export is read at `/spec-exports/:exportId` because `/exports/:exportId` is the organisation's privacy export, and an
import at `/spec-imports/:importId` likewise.
Archives, and one-file downloads apart from them: 60 an hour per person and route on top of the read limit. The job kinds use `repo_sync` because PLT-02's job kinds
allow no hyphen.

Audit and activity: `specs.repo.exported` (repository, status, counts, pull request number), `specs.repo.export_failed`
(step, error code, GitHub's status, how many paths), `specs.repo.downloaded` (spec or project, files, bytes), `specs.repo.combined_downloaded` (module, documents, bytes),
`specs.repo.import_previewed` (files, conflicts, refused), `specs.repo.imported` (files, specs created, approvals) and
`specs.repo.import_failed` (error code, files applied); never a file's text. Logs: `specs.repo.export_step`,
`specs.repo.export_failed`, `specs.repo.import_applied` (file counts by result), `specs.repo.import_failed`,
`specs.repo.export_merged` and `specs.repo.export_closed`. Metrics: `specs_repo_exports_total{result}` (`opened`,
`updated`, `failed`, `abandoned`), `specs_repo_export_duration_seconds`, `specs_repo_imports_total{result}`
(`previewed`, `applied`, `failed`), `specs_repo_import_files_total{result}` and `specs_repo_conflicts_total`; GitHub
calls are `github_api_requests_total{endpoint="git.*"|"pulls.*"}`.

Tests: `src/specs/repo-sync/__tests__/layout.test.ts` (paths, `workflow.json`, clashes, refused paths), `export.test.ts`
(the checks, the branch name, the pull request body, refusals, `GitHubHostClient` against a scripted GitHub),
`archive.test.ts` (an archive's entries are the export's files, byte for byte) and `export.integration.ts` (PostgreSQL
with the in-memory host: the pull request and its files, a second export on the open pull request, a push to its
branch, a resumed export, refusals before anything is written, two exports at once, the hourly limit, abandoned
exports, the kill switch, archives, and the routes' answers); for the import, `plan.test.ts` (each result, the
resolutions and their refusals), `tasks-status-merge.test.ts` (the check mark rule), `import.test.ts` (the listing,
its refusals and limits, and the plan of each file), `webhook.test.ts` and `apply.integration.ts` (PostgreSQL with the
in-memory host, SPC-02's co-editing and SPC-10's sync: a merged export, a tick on `main` that marks a work item Done
while a title edit stays, a conflict and "Take theirs", import before export, refusals, a new spec with its
approvals, front matter round trip, the webhook, a stopped apply resumed, and the routes)). `repo-sync.integration.ts` runs
the whole path against OPS-01's fake GitHub (`startFakeGitHub` with its Git Data routes, webhooks forwarded to the
API): a never-synced export refused as `repository_changed`, an import with "Take mine", the pull request with the
files byte for byte, a second export on it, the `_dev` merge and its webhook, a tick on `main`, two exports at once,
the `Idempotency-Key`, a 401 in the middle, and a 600 KB blob refused unread. The web app's views are
`apps/web/src/specs/repo/__tests__/repo-views.test.tsx` and the browser suite is
`apps/web/e2e/specs/specs-repo-sync.e2e.ts`. An import from a GitLab repository is in `gitlab-export.integration.ts`.

### Pushes of every host

The code index, the link rechecks and the "Code is pushed" automations start from a push, on GitHub and on GitLab (RPO-2.2;
people read about it in [docs/cloud/git-hosts.md](../../docs/cloud/git-hosts.md#pushes)).

- **One shape** (`src/modules/git/push.ts`): `pushOf(event)` gives a Git event's `GitPush`: `branch` or `tag`, `change`
  (`created`, `updated`, `deleted`), `forced` (null when the host does not say, as GitLab), `before`, `after`, `files` with
  `complete`, and `defaultBranch`. `githubPush` and `gitlabPush` are the only functions that read a host's push message, and
  a subscriber reads only `pushOf` or `defaultBranchCommit`. `complete: false` means "ask the host": GitLab's message has
  at most the newest 20 commits.
- **GitLab's webhook** (`gitlab-webhooks.ts`): the `gitlab.webhook` job publishes `Push Hook` (a push of the default branch
  once a head, see below) and `Tag Push Hook`, beside `Merge Request Hook`.
- **Without a webhook** (`push-look.ts`): `git.pushes.sweep`, every 15 minutes, queues one `git.pushes.look` per GitLab or Azure
  DevOps connection. A look asks for the default branch (`GET /projects/:id/repository/branches/:branch`) of at most 300
  repositories, 4 at once, those looked at longest ago first, and queues `git.pushes.found` for a branch that moved,
  which publishes the push. Looked at are repositories somebody used in the last 14 days (in a workspace that ran, or
  connected to a live project where something happened) and of which no webhook reported a push in the last 24 hours. The
  first look keeps the head and starts nothing. A 429, a refused token or three answers in a row that say "not now" end a
  look; what is left goes first in the next one.
- **Once** (`repository-heads.ts`, migration `0205_gitlab_pushes.sql`): `repositories.head_branch`, `head_commit`,
  `head_source` and `head_checked_at` keep the head last heard of, compared and set in one statement, so a push that both
  the webhook and the look see starts one thing. A webhook's delivery that arrives late is still published and does not
  take the newer head back.
- **Read again without a push** (`read-again.ts`, `read-again-queue.ts`): `git.repositories.read_again`, two minutes after a webhook or a sync
  showed another default branch, a repository that came back or a push nobody told of (`askToReadAgain` in the same transaction), for the
  repositories that a workspace or a live project uses. The same look, on GitHub too; what is not a push carries `again` (`GitPush.again`),
  and `code-push.ts` starts nothing for it. What GitHub could not deliver is asked for by `github.deliveries.lost`
  ([The GitHub App](../../docs/cloud/github-app.md#webhooks)). Tests: `test/github-read-again.integration.ts`,
  `test/github-lost-deliveries.integration.ts`.
- **Changed files** (`src/specs/repo-sync/push-files.ts`): GitLab's comparison of the two commits, for `linkedFilesOnly`. A
  comparison GitLab cut short is "not known", never "nothing".

Kill switch `specs.gitlab_pushes` ([kill switches](../../docs/runbooks/kill-switches.md#specsgitlab_pushes)): off, a GitLab
push is `ignored` and nothing is looked at. Logs `git.pushes.sweep`, `git.pushes.looked`, `git.push_found`,
`gitlab_push_known` (ids, counts, a short commit; never a branch or a name); metric
`git_push_looks_total{result}`. Tests: `push.test.ts` (messages of both hosts), `test/gitlab-pushes.integration.ts` and
`apps/web/e2e/specs/specs-gitlab-pushes.e2e.ts`.

### Azure DevOps

`src/modules/git/azure-devops/` (RPO-3.1, #970; migration `0261_azure_devops.sql`; [docs/cloud/git-hosts.md](../../docs/cloud/git-hosts.md#azure-devops-services),
for a customer's administrator [docs/cloud/azure-devops.md](../../docs/cloud/azure-devops.md)): an Azure DevOps Services organisation
as a connection beside GitLab's, through the same routes, table, jobs and audit actions (`connections.ts`).

- **Sign-in** (`entra.ts`): a service principal of the customer's Microsoft Entra tenant, by a certificate (PS256) or a client
  secret, or a person's token. Access tokens last an hour, are kept in memory only (`EntraTokens`), and are asked for once
  however many calls wait. What is stored is encrypted as GitLab's token is.
- **Calls** (`api.ts`, `AzureDevOpsApi`): `dev.azure.com` and `vsaex.dev.azure.com` through `safeFetch`. `Retry-After` is
  honoured with every status, 200 included, and calls are spread out when `X-RateLimit-Remaining` runs low (`AzurePace`, one per
  identity in an organisation, in this process). A request waits at most 15 seconds, a job 2 minutes; then `AzureBusyError`.
- **The check** (`organisation.ts`, `inspectOrganisation`): tenant, credential, organisation, access level, project, in this
  order. What is missing is a 400 whose details name the form's field and one of `AZURE_DEVOPS_PROBLEMS`. At most 2,000
  repositories; push rights are read 500 repositories at a time.
- **Names**: `repositories.full_name` is `<organisation>/<project>/<repository>` as people see it, with spaces and Unicode;
  addresses are percent-encoded (`repositoryAddress`). `external_id` is Azure DevOps' id, so a renamed repository stays.
- **Inside a repository** (RPO-3.2, #971; `src/specs/repo-sync/azure-host-client.ts`, `AzureDevOpsHostClient`): the `GitHostClient`
  that exports, imports, link checks, coverage, rule evidence, new code and `get_push_changes` use, so none of them knows the host.
  It reads trees with sizes, blobs by id and comparisons, makes the diffs that Azure DevOps does not give (`unified-diff.ts`), pushes
  one commit with the commit the branch has to be at, and opens and updates pull requests. `src/specs/repo-sync/hosts.ts`
  (`hostOn`, `azureHost`, `assertHostOn`) picks the client and asks the flag; `host-pages.ts` makes the addresses of files and pull
  requests; `src/drift/connected-host.ts` writes the drift check's status and comment. A new host passes
  `src/specs/repo-sync/__tests__/host-contract.test.ts` (`test/helpers/host-clients.ts`).

- **Events** (RPO-3.3, #972; `webhooks.ts`, `events.ts`, migration `0291_azure_devops_webhooks.sql`): `POST
  /api/v1/webhooks/azure-devops/:installationId` takes `git.push`, `git.pullrequest.created` and `git.pullrequest.updated` with the
  password of Basic authentication; the job `azure_devops.webhook` publishes them on the Git event bus. `azurePushes` and
  `azurePullRequestOf` are the only functions that read their bodies. Without service hooks `push-look.ts` looks as for GitLab.
- **Runners** (RPO-3.3; `runner-token.ts`): `git-credentials` hands out the access token of the connection's application, never its
  secret or certificate ([the runner's side](../cloud-runner/README.md#azure-devops-rpo-33)).

Kill switch `cloud.azure_devops` ([kill switches](../../docs/runbooks/kill-switches.md#cloudazure_devops)): off, connecting, exports, imports and the path search are 403 `feature_disabled`,
link checks and the coverage are paused, events end `ignored`, workspaces get no token, and the jobs skip these connections. The fake is `test/fakes/fake-azure-devops.ts` with a
real Git repository behind it (`fake-azure-git.ts`), for a suite with a database `test/helpers/azure-devops.ts`, in the local stack
`infra/dev/fake-azure-devops.ts` (`AZURE_DEVOPS_FAKE_URL`). Tests: `azure-devops.test.ts`, `events.test.ts`, `azure-host-client.test.ts`,
`test/azure-devops.integration.ts`, `test/azure-webhooks.integration.ts`, `test/azure-pushes.integration.ts`,
`test/azure-workspaces.integration.ts`, `azure-export.integration.ts`, `azure-code.integration.ts`, `drift-azure.integration.ts`,
`apps/web/e2e/azure-devops.e2e.ts` and `apps/web/e2e/specs/specs-azure-devops-code.e2e.ts`.

### Bitbucket

`src/modules/git/bitbucket/` (RPO-4, #973; migration `0313_bitbucket.sql`;
[docs/cloud/git-hosts.md](../../docs/cloud/git-hosts.md#bitbucket), for a customer's administrator
[docs/cloud/bitbucket.md](../../docs/cloud/bitbucket.md) and [bitbucket-server.md](../../docs/cloud/bitbucket-server.md)): a workspace,
a project or a repository of Bitbucket Cloud, or a Bitbucket Data Center server, a project or a repository of it, as a connection
beside GitLab's, through the same routes, table, jobs and audit actions (`connections.ts`).

- **The place** (`place.ts`): what an address names, for Bitbucket Cloud and for a server of the customer's own. It is kept in `base_url`, `account_login` and `account_type`.
- **Calls** (`api.ts`, `BitbucketApi`): the REST API through `safeFetch`, with the token as a bearer. The waits that Bitbucket asks
  for are kept per token for the whole process (`host-pace.ts`, which Azure DevOps uses too). `scopesOf` reads what a token may
  do from an answer, by the names of access tokens. A server's address is a customer's: private ones are refused as GitLab's are.
- **The check** (`cloud.ts`, `inspectCloud`; `server.ts`, `inspectServer`): the list of the repositories; of a server its version,
  the default branches one by one, and the user name that Git needs with a person's token. What is missing is a 400 whose details name the form's
  field and one of `BITBUCKET_PROBLEMS`.
- **Inside a repository** (`src/specs/repo-sync/`): `bitbucket-host-client.ts` reads branches, commits, trees and files over Git
  (`git-fetch.ts`: one request of protocol version 2 for the objects that are needed), and `bitbucket-cloud-client.ts` compares, makes
  commits and pull requests over the REST API. `bitbucket-server-client.ts` does so for a server, and pushes its commits with Git
  (`git-push.ts`), because a server's REST API takes one file a commit. `diff-text.ts` takes one diff apart into its files. `src/drift/connected-host.ts`
  writes the drift check's build status and comment.
- **Events** (`webhooks.ts`, `events.ts`): `POST /api/v1/webhooks/bitbucket/:installationId` takes pushes and pull requests, signed
  with the connection's secret; the job `bitbucket.webhook` publishes them on the Git event bus. What it shares with Azure DevOps is in
  `src/modules/git/host-webhooks.ts`, `host-pull-requests.ts` and `ref-updates.ts`. Without a webhook `push-look.ts` looks as for GitLab.
- **Runners** (`src/modules/git/token-credentials.ts`): `git-credentials` hands out the connection's token
  ([the runner's side](../cloud-runner/README.md#bitbucket-rpo-4)).

Kill switch `cloud.bitbucket` ([kill switches](../../docs/runbooks/kill-switches.md#cloudbitbucket)): off, connecting, exports, imports and the path
search are 403 `feature_disabled`, link checks and the coverage are paused, events end `ignored`, workspaces get no token, and the jobs
skip these connections. The fakes are `test/fakes/fake-bitbucket-cloud.ts` and `fake-bitbucket-server.ts` with real Git repositories behind them (`git-repository.ts`),
for a suite with a database `test/helpers/bitbucket.ts`, in the local stack `infra/dev/fake-bitbucket.ts` (`BITBUCKET_FAKE_URL`).
Tests: `place.test.ts`, `cloud.test.ts`, `server.test.ts`, `events.test.ts`, `git-fetch.test.ts`, `diff-text.test.ts`,
`bitbucket-host-client.test.ts`, `bitbucket-server-client.test.ts`, `host-contract.test.ts`, `test/bitbucket.integration.ts`,
`test/bitbucket-server.integration.ts`, `test/bitbucket-webhooks.integration.ts`, `test/bitbucket-pushes.integration.ts`,
`test/bitbucket-workspaces.integration.ts`, `bitbucket-export.integration.ts`, `bitbucket-code.integration.ts`,
`drift-bitbucket.integration.ts`, `apps/web/e2e/bitbucket.e2e.ts` and `apps/web/e2e/specs/specs-bitbucket-code.e2e.ts`.

### A Git server behind a relay

`src/relay/` and `src/modules/git/relay-*.ts` (RPO-9, #983; migration `0347_git_relay.sql`;
[docs/cloud/git-hosts.md](../../docs/cloud/git-hosts.md#a-server-behind-a-relay), [ADR 0032](../../docs/adr/0032-git-through-the-relay.md), for a
customer's IT [docs/cloud/git-relay.md](../../docs/cloud/git-relay.md)): a Git server that only the relay in the customer's network
reaches ([the relay itself](#knowledge-files), "What a relay reads, as a source").

- **What may be asked** (`relay/git-requests.ts`): the one list of requests, by method and path, which the relay and this service read with the
  same function. A new call of a REST API needs a line there, a new version of the relay, and is then missing until the customer has it.
- **An order** (`relay/git.ts`, `gitRequest`): `git` for what only reads, `git_write` for the rest, which is given to the relay once. What is sent
  along lies in object storage when it is long. `relay/order-rules.ts` has the times.
- **The answer** (`relay/git-stream.ts`): parts of 2 MB, in memory from one request to the other, or through `relay_parts` when they came to
  another process. At most four are ahead of the reader. `relay/git-wire.ts` ends a broken one with a line that Git prints.
- **A connection** (`modules/git/relay-connection.ts`): `viaRelay` is the fetch that GitLab's, Bitbucket's and the generic client get, so nothing
  above it knows of relays. `connections.ts` and `token-validate.ts` read the repositories from the relay's file.
- **A workspace** (`relay/workspace-git.ts`): `/api/v1/git-relay/:connectionId/…` with the token of the workspace's imports. It reads for each
  request which repositories the workspace has.
- **Webhooks** (`relay/git-events.ts` on the relay's side, `modules/git/relay-events.ts` here): `POST /api/v1/relay/events`, then the jobs that
  webhooks from outside have.
- **Words** (`relay/git-errors.ts`): what Git and people read when something is in the way.

Rollout flag `cloud.git_relay` (off; [kill switches](../../docs/runbooks/kill-switches.md#cloudgit_relay)), and `specs.knowledge_relay` for relays at all. Metrics: `relay_orders_total`
with the kinds `git`, `git_write` and `git_repositories`. Tests: `git-requests.test.ts` (every request that a client of ours makes, and what is refused),
`git-events.test.ts`, `git-relay.integration.ts` with a made-up relay, and `git-relay-program.integration.ts` with the real program, a made-up
company (`company-git.ts`), Git itself as a workspace runs it and this service, each in a process of its own, and the relay's
traffic recorded. `RELAY_TEST_CLONE_MB` sets the size of its big repository, `RELAY_TEST_CUTS` how often a clone is cut at random. No test
ran against a real GitLab or Bitbucket behind a relay yet (#1104).

### Systems in a company's network

`src/relay/systems/` (MCH-12, #2337; migration `0631_private_network.sql`; [ADR 0047](../../docs/adr/0047-systems-in-the-company-network.md), for a
customer's IT [docs/cloud/inner-systems.md](../../docs/cloud/inner-systems.md)): what programs in a workspace reach in the customer's network through
the relay, one system at a time.

- **What a relay offers** (`PUT /api/v1/relay/systems`, `service.ts`): the systems of its file and the certificate of its own authority. A
  system that is another one now (`digestOf` in `rules.ts`: kind, address, names, port) is closed. A name that a workspace needs for Nexgile, for its
  packages or for its AI model is refused (`takenHosts`), whatever the file says.
- **For whom one is open** (`routes.ts`, `store.ts`): `network.systems.*`, for Owners and Admins, signed in. Rule sets (CTL-6) are not there yet.
- **A runner** hears in each heartbeat which version of the list there is (`systemsVersion`), and reads the list with `runner.systems`: names, ports,
  certificates and whom to ask, never where a system is.
- **A connection** (`tunnels.ts`, `sockets.ts`): the runner opens a WebSocket on the internal listener, the relay gets an order `tunnel` and opens one on
  the public listener. Both speak `packages/tunnel/src/index.ts`. Each new connection asks the database whether it may be; those that are open are
  asked about every 20 seconds, and at once when something changed (`relay_systems`, `workspace_access`).
- **Two processes** (`crossing.ts`): the relay's line can come to another process than the runner's. It is told so and tries again, and the third
  time what both say goes through `relay_tunnel_parts`, encrypted with the organisation's key.
- **Databases that chats ask** (WIS-4, `data-connections/relayed.ts`): this service is the program then. `dial()` of `tunnels.ts` gives it the end of a tunnel in its own process, without
  the relay's listener for workspaces. A system is open for a connection when the digest that was chosen is the one of now; `relay_system_openings` has nothing to do with it.
- **The record** (`relay_system_uses`): one row an hour for each person, workspace and system, or for each database that chats ask and system. `relay/jobs.ts` deletes it after 90 days.

Rollout flag `cloud.private_network` (off; [kill switches](../../docs/runbooks/kill-switches.md#cloudprivate_network)), with `specs.knowledge_relay` and
`specs.knowledge_connections`. Audit: `network.system_access_changed`. Metrics: `relay_tunnels_total`, `relay_tunnels_open`,
`relay_tunnel_open_seconds`, `relay_tunnel_bytes_total`. Tests: `systems.integration.ts`, and `tunnels.integration.ts` with two copies of this
service in one process.

### Browser sign-ins for the whole organisation

`src/modules/browser-sign-ins/` (SHW-9, #2347; migration `0772_browser_sign_ins.sql`; guide [docs/cloud/browser-sign-ins.md](../../docs/cloud/browser-sign-ins.md)) keeps the
sign-ins at test environments that an Owner or Admin shares, and gives them to the runners whose approved project file names the same environment at the same address.

- **Two steps.** A runner brings an offer (`runner.browserSignIns.offer`), sealed for 15 minutes. The person who pressed the button shares it with their own session
  (`browserSignIns.share`): so the right, a second look at the sign-in of the person and the audit log are those of every other route, and a runner alone can never share one.
- **`browserAddress`** (platform-client) writes an address the same way on both sides: protocol, host, port and path, without a slash at the end. An address of the machine itself has none.
- **One at a time.** `open` locks the place (environment and address), and gives one runner the turn to sign in again for 90 seconds. An answer after that changes nothing.
  Three tries that went wrong stop it until **Renew** or a new sign-in, and the Owners and Admins are told (`browser.sign_in_stopped`).
- **Production.** Every question of a runner names what its file marks as production. These addresses are kept (`browser_production_places`), end a sign-in that is there, and refuse a new one.
- **`browser_sign_ins.sweep`** (hourly) ends what is over and deletes offers, uses after 90 days, and what ended 30 days ago.

Rollout flag `cloud.org_sign_ins` (off; [kill switches](../../docs/runbooks/kill-switches.md)). Audit: `browser_sign_in.shared`, `.renew_asked`, `.renewed`, `.ended`.

### Own sign-ins at sources

`src/modules/person-sources/` (CTL-7, #2387; migration `0666_person_sources.sql`; guide
[docs/cloud/personal-sign-ins.md](../../docs/cloud/personal-sign-ins.md), security
[docs/security/person-source-sign-ins.md](../../docs/security/person-source-sign-ins.md), ADR 0049) lets each person sign in to a source of a workspace
with their own account, and makes the calls that go out with it.

- **A runner tells what its workspace has** (`runner.personSources`): each source's address and how one signs in there. It hears what was chosen for them,
  and which version of that there is with each heartbeat (`personSourcesVersion`).
- **An Owner or Admin chooses** (`personSources.*`, `service.ts`): `own` or `both` for the address, and how one signs in there is asked and kept then
  (`ways.ts`). No row is one for all.
- **A person signs in** (`me.sourceSignIns.*`, `sign-ins.ts`), and comes back over the callback of the workspaces' sources, with a state that begins with
  `ps.`. One request renews a sign-in while the others wait.
- **A call** (`call.ts`): `POST /internal/v1/runner/person-sources/call`, which is no route of the table because its answer is the source's. `who.ts` says
  whose sign-in it is, and `hide.ts` takes what the person is known by out of the answer.
- **It ends** (`hooks.ts`) when the person leaves or is disabled, and with the organisation.

Rollout flag `cloud.personal_sign_ins` (off; [kill switches](../../docs/runbooks/kill-switches.md#cloudpersonal_sign_ins)). Audit:
`person_source.mode_changed`, `.signed_in`, `.signed_out`, `.ended`. Metric: `person_source_calls_total`. Tests: `person-sources.integration.ts`, and
`person-sources-mixed.integration.ts` with 1,000 mixed calls over two copies of this service.

### Demands

`src/specs/demands/` (SCP-1, #1047 and #1048; SCP-2, #1049; migrations `0201_demands.sql`, `0216_demand_requirements.sql` and
`0257_contract_scope.sql`; guide [docs/specs/demands.md](../../docs/specs/demands.md)):
what a tender, a contract or a regulation asks for, quoted from its knowledge files, with the project's answers.
`source.ts` cuts the files into sections (`@nexgile/spec-model/demands`, pure) and reads a stored section again by the hash of
its text, for somebody who may open the file. `finds.ts` looks what the agent or a person names up in the section, stores it as
`found`, and compares a later version of the source with the list once all of it is read. `lists.ts` has the lists and their
versions, `answers.ts` what people decide and answer, `store.ts` the reads. `links.ts` has the requirements that answer a
demand and what follows a document's new text, in the transaction that stores it (`link-rows.ts`). `export.ts` writes the CSV;
`workbook.ts` finds the columns of the customer's Excel file, and `fill-sheet.ts` replaces single cells in its XML and copies
every other byte. `delivery.ts` works out how far the clauses of a contract are from the work items and tasks that name their
requirements; `scope.ts` has what no clause asks for, with its marks (`contract_scope_marks`); `people.ts` who a list is for.

| Route | Who | |
| --- | --- | --- |
| `GET …/spec-projects/:projectId/demand-lists`, `GET …/:listId`, `…/demands` | `specs.document.read` | Lists with their numbers; demands by state, kind, section, owner and words |
| `GET …/:listId/sections`, `…/sections/:sectionId` | `specs.document.read` | The text only for who may open the file; 120 a minute a person |
| `POST …/demand-lists`, `PATCH …/:listId`, `POST …/:listId/editions` | `specs.document.edit` | Make, rename, read a newer version of the source |
| `POST …/sections/read`, `POST …/decisions` | `specs.document.edit` | Take the marked places of a section; accept or decline |
| `POST …/demands`, `PATCH …/demands/:demandId` | `specs.document.edit` | Add one; answer one (`revision`: 409 `stale_revision`) |
| `POST …/:listId/changes` | `specs.document.edit` | Up to 200 answers in one transaction; `changed` in its answer, sent back with `isUndo`, takes it back |
| `POST …/demands/:demandId/requirements`, `DELETE …/requirements/:linkId`, `POST …/requirements/decisions` | `specs.document.edit` | Link a requirement, take it away, decide proposed ones |
| `GET …/:listId/export.csv`, `GET`, `POST …/:listId/workbook` | `specs.document.read` | The exports; 10 a minute a person |
| `PUT …/:listId/people` | `specs.document.edit` | Named people or everybody; who has `specs.project.manage` also for a list they cannot open |
| `GET …/contract-scope`, `PUT …/contract-scope/marks` | `specs.document.read`, `specs.document.edit` | What stands outside the contract; up to 200 marks in one transaction |
| `GET …/demand-requirements`, `GET …/documents/:documentId/demands` | `specs.document.read` | Requirements to link; the demands a document answers |
| `DELETE …/:listId` | `specs.project.manage` | With its answers |

Nobody's words count unless they stand in the section: a quote that is not there is refused (422 `demands_refused`, and
`refused` in the tool `propose_demands`), and the section stays unread. The same section read twice gives no doubles
(`demands_section_key_idx`). At most 50 lists a project (`demand_lists_per_project`) and 2,000 demands a version
(`demands_per_list`); a source with more places is refused before anything is read. Kill switches `specs.demands` and
`specs.contract_scope`.

**A list for named people** and its files are kept to them by the database (policy `limited_people` on `demand_lists` and
`knowledge_files`), for the person of the transaction (`app.user_id`). So a query of `demands`, `demand_sections`,
`knowledge_chunks` or another table below them that answers a person has to join one of the two. A job without a person sees every
row: what it tells somebody is checked with `hidden_knowledge_files_of` or `hidden_demand_lists_of`. Names and kinds of all lists
of a project come from `demand_list_heads`. Tests: `contract-scope.integration.ts` goes through every way in.

### Controls of a regulation

`src/specs/controls/` (SCP-7, #1057, #1058; migrations `0263_controls.sql`, `0276_control_matrix.sql`; guide [docs/specs/controls.md](../../docs/specs/controls.md)):
the state of each demand of a list of the kind `regulation`, worked out when it is asked and stored nowhere as the truth.
Routes `SPECS_CONTROL_ROUTES`; kill switch `specs.controls`.

- `state.ts` says what follows from the facts of a control (pure); `chain.ts` reads the facts of a whole list for any number of
  projects in a fixed number of statements: requirements, their Active test cases, the last result of each, proofs.
- `page.ts` answers a page of controls with the counts of all; `proofs.ts` has what people add and confirm. The file of a proof is an
  attachment (`../attachments.ts`, target `control_proof`), so it has the rights of the project.
- `org-lists.ts`: a list of the organisation lives in its knowledge project, so the routes of a list of demands work for it with the
  organisation's rights (`demandProjectResource`). `demand_list_projects` says who uses it. **What changes a list itself asks
  `requireOwnList`**, which refuses a project that only uses it.
- `follow.ts` is the job `specs.controls.follow` (every 15 minutes): what a control was last seen in (`control_states`), and one
  notice `specs.controls.went_back` for a person and a list.
- `frozen.ts` records the lists and their controls when a whole project is frozen (`spec_release_records`); `auditor-export.ts` makes
  the Word file and the CSV from that record alone, so the same release always gives the same bytes: the Word file has the time of the
  freeze as its own (`DocFileHead.madeAt`). **What the files need must be recorded at the freeze**, never read when they are made.
- `demands/links.ts` `sentenceOf` looks up the sentence an agent quotes for a whole requirement or a section, and refuses one that does
  not stand there.

### Change requests

`src/specs/change-requests/` (SCP-3, #1050; migration `0240_change_requests.sql`; guide
[docs/specs/change-requests.md](../../docs/specs/change-requests.md)): what somebody wants changed after a version was frozen,
with its effect, its cost and a decision. Routes `SPECS_CHANGE_REQUEST_ROUTES`; kill switch `specs.change_requests`.

- `effect.ts` works out what a request touches from its places and suggestions; `phases.ts` which phases a change of a document
  opens again (pure). The effect is stored when the request is sent.
- `service.ts` has the steps of a request under its row lock: `draft` → `in_review` → `decided` → `done`. Triggers of the
  migration refuse a change of a decided request, its effect and its decisions, whatever code asks.
- Who decides comes from `../approver-rules.ts`, which the approvals of phases use too: steps in order or side by side, how many,
  and whether one person counts in two steps. The rule is stored with the request when it is sent.
- `gate.ts` is asked by `approvals.ts` (`specs.phases.reopen`) and by the suggestions (accepting one on an approved document):
  does the project ask for a request, and which one opens this phase. **New code that reopens a phase for a person must ask
  it too.** `finishRequestsOf` marks a request as done when an approval completes its phases.
- `outside.ts` is the guest's side: the documents they were given by name, the others as a number. `places.ts` finds
  requirements and documents by their words; `export.ts` writes the CSV; `notify.ts` tells the people whose turn it is and the
  writer.
- Agents read them with `list_change_requests` (`src/mcp/tools/list-change-requests.ts`); no tool writes or decides one.

Audit and activity: `specs.change_request.*` (keys, counts, field names; never a title, a reason or a name). Tests: `change-requests.integration.ts`, `effect.test.ts` and the web app's `specs-change-request.e2e.ts`.

### Parity plans

`src/specs/parity/` (RPL-1, #1036; migration `0197_parity_plans.sql`; guide
[docs/specs/parity.md](../../docs/specs/parity.md)): does the new system do everything the old one did? A plan compares a
folder of features of an old project with one of its own project. `reconcile.ts` (pure) brings the items up to date with both
sides and works out each state from its decision; `sync.ts` runs it, under the plan's row lock, before every answer when a
feature document of a side changed; `service.ts` has the changes, `reads.ts` the answers, and `csv.ts` the export.

| Route | Who | |
| --- | --- | --- |
| `GET …/spec-projects/:projectId/parity`, `GET …/parity/:planId` | `specs.document.read` | The plans with their numbers |
| `POST …/parity`, `PATCH …/parity/:planId` | `specs.document.edit`, and `document.read` on the old project | Start one; other name or folders |
| `DELETE …/parity/:planId` | `specs.project.manage` | With its decisions and history |
| `GET …/parity/:planId/items`, `…/items/:itemId` | `specs.document.read` | A page of features or rules; one with its history |
| `PUT …/items/:itemId/pairs`, `PUT …/items/:itemId/proof`, `POST …/parity/:planId/decisions` | `specs.document.edit`, and `document.read` on the old project | Pair, name a proof, decide on up to 100 items |
| `POST …/parity/:planId/proposals` | As above | Answer what the agent proposed for up to 100 features: accept (`decide`: and decide on their rules), reject, look again |
| `POST …/parity/:planId/undo` | As above | Take back what one request changed (`batchId`), while nobody changed the same items since (409 `parity_changed_since`) |
| `POST …/parity/:planId/second` | The project's owners and admins, or the person named; never who asked | Agree to a drop or refuse it |
| `GET …/parity/:planId/export.csv` | `specs.document.read` | 10 a minute a person |

Someone who may not read the old project gets names and states, and `text: null` for the words of its rules
(`reads.ts`), on every route, in the export and in the tool `list_parity`. A change names the `version` of the item it is
about, which rises with every change of the words, so nobody decides on words they have not seen (409
`parity_item_changed`). At most 20 plans a project (422 `limit_reached`, `parity_plans_per_project`) and 20,000 items a plan.
Kill switch `specs.parity`.

**What the agent proposes (RPL-1.2, #1037; migration `0214_parity_proposals.sql`).** The built-in skill Parity goes through the
old side with `read_parity_folder` and `propose_parity` (`src/mcp/tools/propose-parity.ts`). `folders.ts` cuts the old side into
folders and pages, `alike.ts` ranks the new features by the words they share, `compare.ts` (pure) checks what the agent says
(every partner needs a rule, a rule with another number is `different`: `@nexgile/spec-model/rule-numbers`), and `propose.ts`
stores it. The rows of `parity_proposals` are the run: the next one begins with the features that have none. `proposals.ts` has
the people's answers and the undo, which puts back what the events of the request had before.

**Old and new side by side (RPL-3, #1039; migration `0221_parity_transition.sql`; guide
[docs/specs/transition.md](../../docs/specs/transition.md)).** `src/specs/parity/transition/`: the steps of a plan, where people
use each feature in them, and which system owns each kind of record.

| Route below `…/parity/:planId/transition` | Who | |
| --- | --- | --- |
| `GET` | `specs.document.read` | The whole table, as every other route answers it too |
| `POST /steps`, `PATCH /steps/:stepId`, `DELETE /steps/:stepId` | `specs.document.edit` | A step; its place (`after`), days and conditions |
| `PUT /steps/:stepId/cells` | `specs.document.edit` | What the step says about up to 500 features or kinds of record; `null` takes it back |
| `POST /steps/:stepId/spec` | `specs.spec.create` | A spec with one requirement for each kind of record that is copied while the step holds |
| `POST /records`, `PATCH /records/:recordId`, `DELETE /records/:recordId` | `specs.document.edit` | A kind of record, and the features that change it |

A step stores only what changes with it; `@nexgile/spec-model/transition` works out the rest and what does not fit together,
for the page, the API's tests and `list_parity` (`steps: true`, `agent.ts`) alike. Every change holds the plan's row. Refusals
(409): `transition_later_steps` (a planned day moves while later steps have one: ask, then send `later`),
`transition_record_exists`, `transition_no_copies`. At most 30 steps and 100 kinds of record a plan (422 `limit_reached`).
Kill switch `specs.transition`.

**Compared results (RPL-6, #1042; migration `0268_parity_runs.sql`; guide
[docs/specs/parallel-runs.md](../../docs/specs/parallel-runs.md)).** `src/specs/parity/runs/`: what the old and the new system of a plan
answered differently on the same input. `read-rows.ts` (pure) reads a CSV or JSON file and refuses it with the name of the column or
the number of the line; `service.ts` sorts the rows under the plan's rules and kinds; `store.ts` has the SQL; `agent.ts` what the agent
reads and suggests (`propose_difference_reasons`); `keep.ts` the daily job `specs.parity_runs.sweep`, which deletes rows after 90 days.

| Route below `…/parity/:planId` | Who | |
| --- | --- | --- |
| `GET /runs`, `GET /runs/:runId/rows` | `specs.document.read` | The page; a page of rows of a run or of one kind (`of`) |
| `POST /runs?day=&cases=&decimal=&replace=` | `tests.write`, also with a token of the scope `specs:write` | A run: `text/csv` or `application/json`, up to 100,000 rows and 24 MiB |
| `DELETE /runs/:runId` | `specs.document.edit` | With its rows and the kinds that only it had |
| `POST /run-decisions` | `specs.document.edit`, for a bug also `tests.write` | One decision for up to 50 kinds |
| `POST /run-rules`, `PATCH` and `DELETE /run-rules/:ruleId` | `specs.document.edit` | An expected difference |
| `PUT /run-goal` | `specs.document.edit` | How many runs in a row are enough |

`@nexgile/spec-model/run-differences` (pure) compares amounts as decimals (`bigint`), says whether a rule holds, and finds the patterns. The rows
come in as one JSON parameter in batches, so that 100,000 of them take a few seconds and the other requests go on. Every change holds
the plan's row. The digest of the rows makes the same file count once; another one for the day is a 409 `parity_run_exists` without
`replace`. The numbers of a run stay as they were found: a decision moves only the rows of the newest run under its rule. At most 200
rules and 5,000 kinds a plan. Kill switch `specs.parity_runs`.

**Closing the old system (RPL-9, #1045; migration `0280_parity_closings.sql`; guide
[docs/specs/close-old-system.md](../../docs/specs/close-old-system.md)).** `src/specs/parity/closing/`: `service.ts` (the list, its proofs, closing, the
later dates), `store.ts` (the rows), `reads.ts` (the page), `agent.ts` (checks what `propose_closing` brings), `switched-off.ts` (the note on the closed
project), `reminders.ts` (the worker's job `specs.closing.due`, every six hours).

| Route below `…/parity/:planId/closing` | Who | |
| --- | --- | --- |
| `GET` | `specs.document.read` | The whole list; also while the kill switch is off |
| `POST`, `POST /points`, `PATCH` and `DELETE /points/:pointId` | `specs.document.edit` | Starts the list; a point |
| `PUT /points/:pointId/proof`, `POST /points/:pointId/confirm` | `specs.document.edit` | A proof, and the second person who looked at it |
| `POST /work-items`, `POST` and `DELETE /proposal` | `specs.document.edit` | Work items for the open points; takes over what the agent proposed, or refuses it |
| `POST /close`, `POST /reopen` | `specs.project.manage` on both projects | Closes the system, or opens it again; the latter also while the kill switch is off |
| `POST /dates`, `PATCH` and `DELETE /dates/:dateId`, `POST /dates/:dateId/done` and `/confirm` | who edits the plan's project, also once that one is closed itself | What comes later |

While a system is closed, `specs/authz.ts` lowers every role on its project to viewer (`heldRole` keeps the real one), so no route needs a rule of its own;
managing who sees the project and taking back what is one's own go by the role people hold. Every change holds the list's row; points, dates and the list have versions (409
`version_conflict`). What does not fit the state is a 409 with one of `CLOSING_REFUSALS`. The reminder looks up who has the role on the day it is sent.
At most 200 points and 500 dates a list (422 `limit_reached`). Kill switch `specs.closing`.

**Products that become one (RPL-8, #1044; migration `0286_product_merges.sql`; guide
[docs/specs/merge-products.md](../../docs/specs/merge-products.md)).** `src/specs/product-merges/`: `service.ts` (the merge and its rows), `load.ts` (its
sides are ordinary parity plans; what is new in a side gets a row), `place.ts` and `tree.ts` (pure: which features stand in one row, and the
target's tree), `make.ts` (makes the features and settles the sides' plans), `reads.ts` (the page), `store.ts` (the rows), `compare.ts` and
`agent.ts` (what `propose_merge` reads and brings).

| Route below `…/spec-projects/:projectId/product-merges` | Who | |
| --- | --- | --- |
| `GET`, `GET /:mergeId`, `GET /:mergeId/rows`, `GET /:mergeId/tree` | `specs.document.read` | The merges, one with its sums, its rows by page (`show`, `q`), the target's tree; also while the kill switch is off |
| `POST`, `PATCH /:mergeId` | `specs.document.edit` (starting: `specs.document.read` on the old projects) | Two or three old projects, or folders of them; the name |
| `DELETE /:mergeId` | `specs.project.manage` | The rows and choices; the sides' parity plans stay |
| `POST /:mergeId/choices`, `/join`, `/split`, `/proposals`, `PATCH /:mergeId/rows/:rowId` | `specs.document.edit`, and `specs.document.read` on every side in the rows (403 `old_side_hidden`) | A choice for up to 100 rows; one row of several; two of one; the agent's proposals; what people type |
| `POST /:mergeId/tree` | `specs.document.edit`, and `specs.document.read` on every side | Makes the features (`version` of the merge; `leaveOpen` while rows have no choice) |

A read brings the merge up to date as it does its sides' plans: a feature that is new in a side gets its row, and a row without features goes; only
then it holds the merge's row, as every change does. A change answers the changed
rows with the merge's sums; rows and merge have versions (409 `version_conflict`). What does not fit is a 409 with one of
`PRODUCT_MERGE_REFUSALS`. A side's plan cannot be deleted (409 `parity_in_merge`). At most 5 merges a project (422 `limit_reached`). Kill switch
`specs.product_merge`; starting and making also need `specs.parity`.

**The plan for a switch-over (RPL-5, #1041; migration `0234_cutover_plans.sql`; guide
[docs/specs/switch-over.md](../../docs/specs/switch-over.md)).** `src/specs/cutover/`: `plans.ts` (the plan, its steps and the
agent's proposal), `runs.ts` (a rehearsal or the real run, and its log), `record.ts` (both as a document), `store.ts` (the rows).

| Route below `…/spec-projects/:projectId/cutover` | Who | |
| --- | --- | --- |
| `GET`, `GET /:planId`, `GET /:planId/runs/:runId` | `specs.document.read` | The plans, one plan, one run; also while the kill switch is off |
| `POST`, `PATCH /:planId`, `DELETE /:planId` | `specs.document.edit` | A plan; `moveSteps` moves the steps' own starts with the window |
| `POST /:planId/steps`, `PATCH` and `DELETE /:planId/steps/:stepId` | `specs.document.edit` | A step; its place (`after`) and what it waits for |
| `POST /:planId/proposal`, `DELETE /:planId/proposal` | `specs.document.edit` | Takes over what the agent proposed (`propose_cutover`), or refuses it |
| `POST /:planId/runs` | `specs.document.edit` | Starts a rehearsal or the real run, with a copy of the plan |
| `POST /:planId/runs/:runId/entries` | `specs.document.read` | A button of the run: editors press all but a decision, a decision is for the person it names or the deputy, and whoever a step names presses its buttons whatever their role |

`@nexgile/spec-model/cutover` (pure) works out the times in the plan's time zone, the longest chain, what does not fit, where a run
stands and how far it is behind, for the page, the files and the API alike. A run is a copy of the plan and a log of
entries; the row of the run is held while an entry is written, so a button that two people press leaves one entry. What does
not fit the state is a 409 with one of `CUTOVER_REFUSALS`. When a run ends, triggers keep it and its log as they are, and the
record of a real run is written as a locked `system_design` document in the same transaction. Each entry is a project event
(`specs.cutover.entered`), which is how the open pages learn of it. At most 20 plans a project, 200 steps and 50 runs a plan,
2,000 entries a run (422 `limit_reached`). Kill switch `specs.cutover`.

**Long recovery runs (RPO-7, #978; migrations `0251_recovery_runs.sql`, `0264_recovery_work.sql` and `0279_recovery_review.sql`; guide
[docs/specs/recovery-runs.md](../../docs/specs/recovery-runs.md)).** `src/specs/recovery/`: `plan.ts` (pure: the areas of a list of
files), `estimate.ts` (pure: the ranges of the cost and of the time that is left), `service.ts` (the run, its states and the changes of its areas), `jobs.ts`
(what reads the Git hosts), `store.ts` (the rows), `work.ts` (the work on the areas), `notices.ts` (what the person it works for is told), `work-store.ts` (its rows and the common
list), `prompt.ts` (pure: what the agent is told, and the pairs the last answer named).

| Route below `…/spec-projects/:projectId/recovery-runs` | Who | |
| --- | --- | --- |
| `GET`, `GET /:runId`, `GET /:runId/areas` | `specs.document.read` | Runs, one run, its areas (200 an answer); also while the kill switch is off |
| `GET /:runId/areas/:areaId/documents` | `specs.document.read` | What an area proposed, a feature before those that go under it, each with the chat and the proposal to apply |
| `POST` | `specs.document.edit` | Plans a run (201); with `budgetUsd` also `specs.project.manage`. 409 `recovery_active` with the run that has not ended |
| `PUT /:runId/budget` | `specs.project.manage` | What the run may cost; not less than what is spent |
| `POST /:runId/start`, `/pause`, `/continue`, `/stop` | `specs.document.edit` | Its states; start and continue need a budget with something left, an area that waits and an agent that can work |
| `PATCH /:runId/areas/:areaId`, `POST …/split`, `POST …/merge` | `specs.document.edit` | An area that has not started |

Creating a run queues `specs.recovery.plan`, which reads each connected repository as the code coverage does and writes the
plan while the run is still `planning`; a list that is still being read makes it wait (60 tries), and a run is never left without
an answer: after the last try it fails. When a run ends, `specs.recovery.compare` counts how many files of each finished area
changed since. A unique index keeps one run a project that has not ended; every change holds the run's row, and an area has a version.
Each change is a project event (`specs.recovery_run.changed`). Kill switch `specs.recovery_runs`.

The work is the job `specs.recovery.work`, which looks at one run: when it starts or goes on, when an answer of it ended, and every
minute while it runs. A look settles what ended (its cost, the area done, tried again or failed), pauses the run, or starts
the next areas, all under the run's row; the limit of the day holds under a lock of the organisation. An area is an answer of
Ask the agent (`agent-chat/service.ts` `storeRecoveryTurn`) in a chat of its own, of the person who started the run, with
its own prompt (`agent-chat/recovery-turn.ts`), a fixed set of tools (`mcp/agent-turn.ts`) and `reads`: the places its runner
lets it read (`packages/shared/src/agent/core/read-scope.ts`). Whoever holds the answer moves its lease on; an answer whose lease
is over is stopped on its runner and its area tried again. `propose_document` writes `recovery_documents` in the transaction of
the proposal, whose unique indexes keep two areas from the same name or title. Such chats are not listed and do not count
as answers of the person, nor in the organisation's daily agent cost, but on Nexgile's own model.

The page of a run (`apps/web/src/specs/recovery`) reads the run every five seconds and its areas only when `areasMark` is another value.
It creates what an area proposed through `specs.agentChats.apply`, one proposal after another; that notes the document
in `recovery_documents.document_id` and moves features that were created earlier under it. The notification types are
`specs.recovery_run.areas_ready` (at most one an hour), `.budget_low` (once for each budget), `.paused` and `.ended`; what was told
already is on the run's row, written in the transaction of the change.

**A run begins with one tree of the whole product (WHL-1, #2244; migration `0596_recovery_readings.sql`; guide
[docs/specs/recovery-runs.md](../../docs/specs/recovery-runs.md#how-the-tree-is-made)).** With `specs.full_depth` on, `createRun` makes a run of the way `tree`.
`specs.recovery.plan` then writes no areas: `planReading` (`recovery/reading-plan.ts`) puts each file in its place (`read-parts.ts`: to read, or left out and why)
and divides the rest into `recovery_readings`, and the run is `reading`. Each look of `specs.recovery.work` is `workReading` (`reading.ts`): it settles the parts whose agent job
ended, pauses for the budget, the day or five failures in a row, and starts the next ones as agent jobs of the kinds `read_product` and `product_tree`
(`reading-kind.ts`). An answer is kept by the job itself in the transaction that ends it, so nothing is read twice.

- Prompts, parsers and the check of names are pure: `@nexgile/spec-model/product-reading`. The model sees short keys (`F12`), never an id; `KeyMeaning` says what each
  stands for. `packages/shared/src/codebase-index/file-outline.ts` makes the outline of a file.
- `reading-tree.ts` says what comes next (`nextStep`: read, make the tree, repair it, compare, write it) and what is asked once more (`toRepair`: names, findings without a
  place, features that hold what one reader held apart, features that only documents describe). `compare` holds the documents of a few features against their code on the
  quick model, as `code` does; the tree and the documents are read by the default one. `tree-places.ts` turns files into places and counts them, `stored-tree.ts`
  writes the tree as WHL-2 keeps it (`tree-store.ts`). The sum of the files of all features, shared parts and files left out is the number of files of the repositories.
- These jobs ask for `thinking: 'off'` (`SpecAgentJobRequest`): thinking took 85 % of the answer and did not end for a tree of 100 findings. So each prompt has the answer
  itself hold what is weighed: both sides of a comparison, the code and the documents of each thing side by side.
- Measure a change of a prompt with a real model before you push it: [`bench/product-tree`](bench/product-tree/README.md).
- `reading-documents.ts` chooses what of Knowledge is read: only files that everybody who reads the project may open. It is asked again when a job starts and when the tree is written.
- `approveTree` calls `cutTree` (`cut.ts`), which makes an area of each branch (`branches.ts`, pure); `recovery_areas.branch` holds its features and neighbours, and
  `branch-prompt.ts` what its agent is told. Such an answer has the whole repository in `reads`.
- Tests: `packages/spec-model/src/__tests__/product-reading.test.ts`, `recovery/__tests__/` (`reading.integration.ts` with a made-up shop of three repositories in `shop.ts`),
  `specs/__tests__/recovery-work.integration.ts` ("the branches of a tree").

**Who owns the code (RPO-12, #986; migration `0304_code_owners.sql`; guide
[docs/specs/code-owners.md](../../docs/specs/code-owners.md)).** `src/specs/code-owners/`: `files.ts` (reads and keeps the CODEOWNERS file),
`pushes.ts` (after a push that no check of links follows), `service.ts` (who an owner is here, whose code a document links to), `store.ts` (the rows). What the file says is read by
`packages/shared/src/codebase-index/code-owners.ts` (pure).

| Route | Action | |
| --- | --- | --- |
| `GET …/spec-projects/:projectId/code-owners` | `specs.document.read` | Each repository's file, its owners and the people they are; whom to choose from only for who may choose |
| `POST …/code-owners/read` | `specs.document.edit` | Reads one repository's file again, at the head of its default branch (10 a minute a person) |
| `PUT …/code-owners/people` | `specs.document.edit` | Who an owner is in this project; nobody: the linked account or the address counts again |
| `GET …/specs/:specId/code-owners` | `specs.document.read` | The owners of the code that a spec's documents and the features it changes link to |

- The file is read where the list of the repository's files is at hand (`ownersAt`): by `recovery/jobs.ts` for a plan, by the check of code
  links (`linkCheckEnv`'s `owners`, which never fails a check), and by the route. The blob's id says whether it changed.
- An owner is, in this order: the people somebody chose; the person of the project who linked that GitHub account (system task
  `specs.code_owners`), for files on GitHub only; the person with that address. Whoever has no role in the project is left out.
- `recovery/plan.ts` divides the code along the owners' folders and says in each place of an area who owns how many files (`paths[].owners`).
  The agent's prompt has the places without the owners. `rule-checks/read.ts` proposes the owners of a feature's code.
- A name from the file is data: it is in no prompt, log line, metric or audit entry. Kill switch `specs.code_owners`. Tests:
  `code-owners/__tests__/`, `recovery/__tests__/plan.test.ts`, `packages/shared/src/codebase-index/__tests__/code-owners.test.ts`.

**The specification in folders (DOC-7; migration `0407_spec_folders.sql`; guide
[docs/specs/spec-folders.md](../../docs/specs/spec-folders.md); [ADR 0035](../../docs/adr/0035-specification-in-folders.md)).**
`src/specs/folders/`: `store.ts` (the rows), `service.ts` (the changes and the headings), `routes.ts`; `spec-tree.ts`, `spec-tree-store.ts` and
`outlines.ts` for the tree beside a document (PGE-4). The rules (order, numbers, what a move changes) are `@nexgile/spec-model/spec-contents`,
which the web app uses too; `@nexgile/spec-model/document-parts` says which parts a document has and which of them an anchor or the words of a
comment are in.

| Route below `…/spec-projects/:projectId/contents` | Who | |
| --- | --- | --- |
| `GET` | `specs.document.read` | Folders, places, every spec with its work item counts, and the project's product, steering and system design documents; also while the kill switch is off |
| `GET /headings?documents=` | `specs.document.read` | The headings of up to 60 documents, each with the block its page opens at; one the person does not read is left out |
| `GET /tree` | `specs.document.read` | Folders, places, specs with their documents, project documents and features, each with its requirements (or headings) and what is open on it (`openFlags`: `open`, and `mine` for the reader). Two questions to the database whatever the size; `counted: false` when the second fails |
| `GET /tree/search?q=` | `specs.document.read` | The parts of up to 200 documents that have all of the words, in their name or their text |
| `POST /folders`, `PATCH /folders/:folderId`, `DELETE /folders/:folderId` | `specs.document.edit` | 409 `name_taken` beside a folder of that name; deleting moves up what is in it and deletes nothing else |
| `POST /move` | `specs.document.edit` | Folders, specs and documents, up to 500 at once; 409 `tree_invalid` (`cycle`, `too_deep`, `not_sibling`) |
| `POST /arrange` | `specs.document.edit` | A structure of folders with what goes into them and new specs, all or nothing; a folder that is there is used |

Every change answers all folders and places. Two writers of one project wait for each other on the project's row. `specs.specs.create` takes a
`folderId`. An entry of the audit log or the activity holds ids and counts, never the name of a folder. Kill switch `specs.folders`.

**Where each feature is live (RPL-7, #1043; migration `0252_feature_places.sql`; guide
[docs/specs/places.md](../../docs/specs/places.md)).** `src/specs/places/`: `store.ts` (the rows), `service.ts` (what a person sees and
changes), `csv.ts` (the export), `agent.ts` (what `list_live_features` and the search answer for one place).

| Route below `…/spec-projects/:projectId/places` | Who | |
| --- | --- | --- |
| `GET`, `GET /export.csv` | `specs.document.read` | The places, every feature with its states, the open steps and the latest changes; also while the kill switch is off |
| `POST`, `PATCH`, `PATCH /:placeId`, `DELETE /:placeId` | `specs.document.edit` | Places, their word and groups; 409 `place_exists` with the positions of the names (`details.at`) |
| `PUT /states` | `specs.document.edit` | One state for every named feature in every named place: one action, one row in `feature_place_changes` |
| `POST /changes/:changeId/undo` | `specs.document.edit` | Puts back the cells that are still as the action left them (`undone`, `kept`); 409 `places_undone` the second time |
| `POST /steps/:stepId` | `specs.document.edit` | Sets what a transition step that is over means for its places, or leaves it; 409 `places_step_answered` |

`GET /api/v1/orgs/:orgId/documents/:documentId/places` (`specs.places.ofFeature`) is one feature in every place, with the old features it
stands for. `names` of places are null with `named: false` for somebody without a role of their own on the project, on every route and in the
tool; the export has them with `names=true` only (403 without the right). Two writers of one project wait for each other on the row of
the project. `@nexgile/spec-model/places` (pure) says which system counts for a state, and what a step means for a feature. At most
300 places a project and 100 kept changes. Kill switch `specs.places`.

### New repositories from a template

`src/specs/repository-templates.ts` (SCP-9, #1060; migration `0194_repository_templates.sql`; guide
[docs/specs/repository-templates.md](../../docs/specs/repository-templates.md)): the organisation's list of templates and
its rule for names, and the steps of a repository that a person creates on the host's own page. Signed-in session only.

| Route | Id | Right |
|---|---|---|
| `GET /repository-templates` | `specs.repositoryTemplates.list` (with the rule and the accounts new ones can go to) | `repo.list` |
| `POST /repository-templates`, `PUT`, `DELETE /repository-templates/:templateId` | `specs.repositoryTemplates.create` (201), `.update` (`revision`), `.delete` (204) | `git.installation.manage` |
| `PUT /repository-name-rule` `{ nameRule }` | `specs.repositoryTemplates.rule` | `git.installation.manage` |
| `GET /spec-projects/:projectId/repository-creations` | `specs.repositoryCreations.list`: the ones that wait | `specs.repositories.manage` |
| `POST …/repository-creations/check`, `POST …/repository-creations` | `specs.repositoryCreations.check`, `.create` (201, `Idempotency-Key`) `{ templateId, installationId, owner, name, description? }` | `specs.repositories.manage` |
| `POST …/repository-creations/:creationId/connect`, `DELETE …/:creationId` | `specs.repositoryCreations.connect`, `.cancel` (204) | `specs.repositories.manage` |

- **No right to create.** The host is read only (`modules/git/template-host.ts`: a repository, a branch, a group), and
  `permission-sets.test.ts` refuses a permission set that could create, delete or administer a repository.
- **Refusals.** 409 `conflict` with `details.reason`: `repository_name_rule`, `repository_name_taken`, `not_a_template`,
  `template_not_readable`, `repository_not_there` (nothing of that name yet), `repository_elsewhere`; `host_…` when the host
  cannot be asked (503 where a later try may work). What the host did not say stops nobody before the page is opened.
- **Connecting** upserts the repository, connects it as `specs.repositories.connect` does, adds the first work item and
  starts the export of the product and steering documents. An export that cannot start is named in the answer
  (`export.reason`) and undoes nothing.
- **Limits**: 50 templates an organisation, 20 open creations a project (422 `limit_reached`). The switch is
  `specs.repository_templates`; lists, removing and giving up work while it is off.

Tests: `src/specs/__tests__/repository-templates.integration.ts` (both hosts' fakes).

## Word files and PDFs

`src/specs/doc-files/` collects documents and runs the job, and `src/doc-files/` makes the file in a process of its
own (SGN-3, #1072), behind the kill switch `specs.document_files`.
People read about it in [docs/specs/word-and-pdf.md](../../docs/specs/word-and-pdf.md). Migrations
`0174_sgn3_document_files.sql` and `0180_sgn3_pdf_files.sql`; routes `SPECS_DOCUMENT_FILE_ROUTES`, every one for a signed-in person's session only:

| Route | Id | Right |
|---|---|---|
| `POST /documents/:documentId/files` `{ format, include, timeZone, onePage }` | `specs.documentFiles.createForDocument` (202) | `specs.document.read` on the document, also through a share; `onePage` (`a4` or `letter`, PGE-7) puts everything on one page, or fails with `not_one_page`; `approvals` needs `specs.project.view`; `code_today` (QAL-2) says where the code does something else today, and nothing without `specs.project.view` |
| `POST /spec-projects/:projectId/document-files` `{ …, of }` | `specs.documentFiles.create` (202; `of` is a spec, a parity plan (`parityPlanId`, RPL-1), or a page's documents with the filter of "Download as one file") | `specs.document.read` |
| `GET /document-files/:fileId` | `specs.documentFiles.get` | the person who asked for it (404 for anyone else) |
| `GET /document-files/:fileId/download` | `specs.documentFiles.download` (302 to a link of 5 minutes) | the same, while they may still read what is in it |
| `POST /documents/:documentId/returned-file` (the bytes of a Word file that came back) | `specs.returnedFiles.read` (what is in it, where it is now; nothing is written) | `specs.document.comment`, also through a share |
| `POST /documents/:documentId/returned-items` `{ items }` | `specs.returnedFiles.add` (what the person chose, at most 50) | the same |
| `GET /word-template` | `specs.wordTemplate.get` | `org.read` |
| `PUT /word-template?name=` (the file's bytes), `DELETE /word-template` | `specs.wordTemplate.put`, `.delete` | `org.update` |

- `files.ts` has the rows and the job `specs.document_files.make`. The job reads **as the person who asked**
  (`collect.ts`: their rights, their pictures, their documents behind links) and writes `job.json`, one JSON file per
  document and the pictures into a new folder. Then `run-maker.ts` starts `maker.ts` on the folder: a child process with
  PATH and TMPDIR as its whole environment, killed above its time or memory, one at a time per process (a job without a
  place comes back after two seconds). What it writes to stderr may quote a document and is dropped.
- `content.ts` is what the maker gets, for any format. The text of each document becomes `documentTree` of
  `@nexgile/spec-editor`, and one document is held in memory at a time.
- `word.ts` makes the Word file: the package comes from the `docx` library, but the body is written as XML by `word-body.ts`
  into the zip as it goes (the library keeps about 75 MB for each megabyte of text). `word-styles.ts` and
  `word-lists.ts` put our styles and lists beside the template's, `diagrams.ts` draws Mermaid with `beautiful-mermaid`
  and `@resvg/resvg-wasm` in a worker that can be stopped, `pictures.ts` turns WebP and GIF into PNG and makes large ones
  smaller.
- `pdf.ts` makes the PDF with Typst, a typesetter compiled to WebAssembly (`@myriaddreamin/typst-ts-web-compiler`):
  `pdf-body.ts` writes the documents as Typst source, `pdf-look.ts` the page and the type, `pdf-template.ts` takes over
  what it can of the Word template, and `pdf-finish.ts` adds the properties and the mark of PDF/UA. **Text only ever goes
  into string literals** (`str` in `typst.ts`), so nothing in a document is read as code, and the compiler has no access
  to files or the network. Letters no font of ours has refuse the file (`no_font`).
  [Why Typst](../../docs/specs/word-and-pdf.md#how-a-pdf-is-made-and-why).
- `items.ts` and `page-layout.ts` (headings, anchors, links, how wide a table is) are the same for both.
- **A new kind of block in the editor** fails the type check in five places until it has its part: `NODE_USE` of
  `document-tree.ts`, the writers in `word-body.ts` and `pdf-body.ts`, and the cases in `__tests__/word.test.ts` and
  `__tests__/pdf.test.ts`.
- **Hidden bookmarks.** Each document starts at `_nxd<n>` and each block of text at `_nx<n>_<place>_<hash>`, and the
  file's properties name the documents with their revisions (`nexgile.document.<n>`), so comments of a file that comes
  back find their paragraphs.
- **A file that comes back** (SGN-3.3) has its own kill switch, `specs.returned_files`, and no table: nothing of the file
  is kept. The same maker process reads it (`word-returned.ts`: comments, answers, tracked changes and the text of each
  paragraph as it was sent), one at a time per process. `returned-places.ts` pairs the file's paragraphs with those of the
  document now, by bookmark and by text, and finds the words of each item: `found`, `unsure` or `gone`. `returned.ts` leaves
  out what is in the document already and answers the list; the page sends back what the person ticked, and each item is
  written with the rules of any other comment or suggestion of that person (rights, secret and personal-data checks,
  limits, activity, notifications; no mention is read from a file). The author's name and time from the file are text in
  `source_ref` (`wordAuthor`, `wordAt`), and `wordKey` there tells the same item of the same file again. The author's
  tracked change on whole blocks becomes a block suggestion, and a change no suggestion can hold becomes a comment.
- `word-template.ts` reads an uploaded template in the same child process and keeps a cleaned copy: styles, lists, the
  last section's page, the header and footer. `template.ts` stores it (object class `word_template`).
- `specs.document_files.sweep` deletes rows after seven days; `storage.sweep` deletes the files.

Audit and activity: `specs.document_file.made` (the format, what it is of, what was included and how many documents) and
`specs.word_template.changed`, `.removed`; never a title or a file's name. Notifications `specs.document_file.ready` and
`.failed`, only for a page's documents and a parity plan.

A parity plan's file (`doc-files/parity.ts`, `parity/document.ts`) is one document built from the editor's nodes, so no name or
rule is read as Markdown. The words of the old system's rules are in it only if the person may read them when they ask
and when it is made; the row says so (`oldRules`), and the download asks again.

Tests: `word.test.ts` and `pdf.test.ts` (a case for every kind of block; the PDF also on `ten-documents.ts`, read back with
PDFium), `word-template.test.ts`, `maker.test.ts` and `files.integration.ts` (PostgreSQL and the memory store: rights,
shares, failures, limits, the switch, the log). Two need a program and run where it is: LibreOffice opens a Word file
(`OFFICE_TESTS=required` fails without it), and veraPDF checks the PDFs in Docker with `PDF_UA_TESTS=required`.

## Attachments

`src/specs/attachments.ts` is images in spec documents and files on comments and work items (SPC-17), on test
cases (TST-1), the evidence of a test run's executions with its videos (TST-3.2), and bugs (TST-5). The bytes are
PLT-17 objects of the class `spec_attachment` (10 MB, the types below, counted toward the storage quota, kept until
deleted; up to 100 MB, for a video of a document: EDT-3, below); `spec_attachments` (migrations `0066_specs_attachments.sql`, `0091_spec_attachment_videos.sql`) says what each one belongs to (`target_type`
`document`, `comment`, `work_item`, `test_case`, `test_execution` (migration `0110_specs_test_runs.sql`) or `test_bug` (migration `0122_specs_test_bugs.sql`), `target_id`, and `document_id` for the first two), its state (`uploading`,
`ready`, `refused` with `refuse_reason` and, for a secret, `refuse_rule`), an image's `width` and `height`, who added it
and when it was deleted. People read about it in [docs/specs/attachments.md](../../docs/specs/attachments.md).

**Endpoints** (schemas and route ids in `packages/platform-client/src/schemas/specs-attachments.ts`, all under
`/api/v1/orgs/:orgId`):

| Method and path | Route id | Who |
|---|---|---|
| `POST /spec-projects/:projectId/attachments` `{ targetType, targetId, name, contentType, sizeBytes, sha256 }` | `specs.attachments.create` (201, `Idempotency-Key`) | a document: `specs.document.suggest` (images), and `specs.document.edit` too for an HTML prototype or a video; a comment: `specs.document.comment` and the caller's own comment; a work item: `specs.workItem.write`; a test case: `tests.write` (403 `feature_disabled` while `specs.tests` is off); an execution: what recording on it needs (its tester, nobody's, or the run's owner or `tests.manage`), 409 `run_completed` once its run is Completed, the same `feature_disabled` |
| `GET /attachments/:attachmentId` | `specs.attachments.read` (302) | `specs.document.read` (document and comment targets), `specs.project.view` (work items) or `tests.read` (test cases and executions) |
| `GET /attachments/:attachmentId/info` | `specs.attachments.info` | the same; an attachment not yet `ready` only to its uploader |
| `GET /attachments/:attachmentId/html` | `specs.attachments.html` (JSON `{ id, html, reaches }`, and `wireframe` for a version of the agent's wireframe, UX-1) | `specs.document.read`, for a document's HTML prototype (EDT-3) |
| `DELETE /attachments/:attachmentId` | `specs.attachments.delete` (204) | the uploader within 24 hours; after that `specs.comment.moderate` (a comment's), `specs.workItem.write` (a work item's), `tests.write` (a test case's) or the right to record on it (an execution's); an execution's evidence never once its run is Completed (409 `run_completed`) |
| `GET /work-items/:key/attachments` | `specs.attachments.listForItem` | `specs.project.view` |
| `GET /test-cases/:caseId/attachments` | `specs.testCases.attachments` (`testing/routes.ts`) | `tests.read` |
| `GET /test-executions/:executionId/attachments` | `specs.testExecutions.attachments` (`testing/routes.ts`) | `tests.read` |

Anyone without a role on the project, and anyone of another organisation, gets 404; signed out, 401. Each comment of
SPC-05's thread payload lists its ready attachments (`attachments`, at most 5).

- **Upload.** In one transaction the create route locks the target's row (an execution with its run), counts what it
  holds (20 per work item, 20 per test case, 10 per execution, 5 per comment, 200 images per document, not counting
  deleted or refused ones: 422 `limit_reached` with `details.limit` `attachments_per_work_item`,
  `attachments_per_test_case`, `attachments_per_test_execution`, `attachments_per_comment` or `images_per_document`),
  and calls PLT-17's
  `createUpload`, whose 413 `payload_too_large`, 415 `unsupported_media_type` (SVG among them) and 402
  `quota_exceeded` pass through; OPS-16's `cloud.uploads` off is 403 `feature_disabled`. It writes the row
  `uploading` and answers the signed `PUT` (`upload`), `objectId` and the attachment's `url`
  (`/api/v1/orgs/<orgId>/attachments/<id>`, what a document's Markdown holds: `![alt](url)`). The browser PUTs the
  bytes, calls `objects.complete` and polls `…/info` until the attachment is `ready` or the route answers its refusal.
  60 uploads per person an hour (429 `rate_limited`).
- **Inspection** (`specs.attachments.inspect`, `attachment-inspect.ts`). When storage.verify makes the object `ready`,
  the class's `onReady` queues the inspection in the same transaction (dedupe `specs-attachment-inspect:<id>`, 8
  attempts). It reads the bytes outside any transaction and checks them against the declared type: an image's
  signature (PNG, JPEG, GIF, WebP) and its width and height from the header only (no pixel is decoded; wider or taller
  than 20,000 pixels, or more than 100,000,000 pixels, is `image_too_large`), `%PDF-` for a PDF, and for plain text,
  Markdown, CSV, JSON and `.log` files text in UTF-8 (all but JSON also in Windows-1252, as spreadsheets write it; the
  file keeps its bytes) without NUL bytes, not a UTF-16 file, not starting like a binary or
  an HTML, SVG or XML document, and JSON that parses (else `type_not_allowed`); text is searched with
  `findSecretsInContent` (`secret_in_attachment` naming the rule, never the value). Then, in one transaction, the
  attachment becomes `ready` (activity and audit `specs.attachment.added`; an execution's `test_execution_events` get
  its new count of evidence) or `refused`, and a refused file is deleted. A video (a document's, or an execution's
  evidence) is checked by its first 64 KB: `ftyp` at byte 4 and not QuickTime's brand for MP4, the EBML header with
  the doctype `webm` for WebM.
  An object PLT-17 rejected (another size, type or SHA-256) makes the attachment `refused` (`upload_rejected`).
- **Read.** 302 with `Cache-Control: private, no-store` to PLT-17's signed URL (5 minutes, `Content-Disposition:
  attachment`); 409 `conflict` (`details.reason: object_not_ready`) while `uploading`, 404 once refused, 410 `gone`
  when the file is missing. `…/info` answers a refusal as 422 `type_not_allowed`, `secret_in_attachment`
  (`details.rule`) or `image_too_large` (`details.maxSide`, `maxPixels`), and a `ready` attachment whose file is gone
  as 410 `gone` (the editor asks again when an image does not load, and shows "no longer available"). A deleted comment or work item takes its
  attachments with it at once (404). A deleted document image stays readable (and its `…/info` answers) while its file
  is there, so an old version or a restore still shows it; comment and item attachments are 404 once deleted.
- **Delete** sets `deleted_at` (activity and audit `specs.attachment.deleted`); an upload deleted before it was
  inspected has its file deleted at once.
- **Retention** (`specs.attachments.sweep`, daily, batches of 500, resumable; the `retention.sweep` system task finds
  due rows): deleted more than 30 days ago and used by no version and not by the document's current text: file and row
  deleted (`kept` otherwise); `uploading` after 24 hours and `refused` after a day: deleted; the attachments of a
  deleted comment, test case or run, or of a gone work item: deleted; `spec_attachment` objects without a row (a hard-deleted project's
  cascade), an hour after they were made: deleted.
- **Observability.** `specs_attachments_uploaded_total{type}`, `specs_attachments_refused_total{reason}` (the three
  checks and `limit_reached`), `specs_attachments_inspect_duration_seconds`; log events `specs.attachment.refused`
  (ids, reason, rule, type, size) and `specs.attachments.swept` (counts). Logs, metrics, activity and audit rows carry
  ids, type and size, never a file name or bytes. Alert `SpecsAttachmentJobsDead`
  ([runbook](../../docs/runbooks/specs-attachment-jobs.md)).
- **Privacy.** Attachments are in the organisation export (PLT-17's lasting objects) and in the uploader's personal
  export (part `attachments`: `attachments.json` and `attachments/<id>-<safe name>`); when the uploader deletes their
  account, the attachments stay with the organisation and `created_by` becomes null.
- **Prototypes and videos (EDT-3).** A document also takes an HTML prototype (`text/html`, one self-contained file, at
  most 5 MB) and a video (`video/mp4`, `video/webm`, at most 100 MB); a comment or a work item never does (415
  `unsupported_media_type`, with `details.accepted`), and a document refuses every other type the same way. Each type's
  limit is checked before anything is written (413 `payload_too_large`, `details.maxBytes`); they count toward the 200
  of a document (`images_per_document`). Uploading either needs `specs.document.edit` (an Editor, not to an approved
  document: 403), since an embed is added in Editing only. The inspection checks a prototype as text (UTF-8, no NUL, not
  UTF-16, not a binary) and searches it for secrets (`secret_in_attachment`); a video by its first 64 KB, read with a
  ranged read (an MP4's `ftyp` box, not QuickTime's `qt  ` brand; a WebM's EBML header with DocType `webm`): another
  container, or one that does not match its declared type, is `type_not_allowed`. `…/html` answers a ready prototype's
  text as JSON with `Cache-Control: private, no-store` (never as a page of the app's origin: the web app draws it in an
  isolated frame of the frames origin, WEB-13) and `reaches`, at most 10 hosts and network calls its markup names
  (`htmlNetworkReaches`: `src`/`href` of loading tags, CSS `url()` and `@import`, module imports, `fetch`, `XMLHttpRequest`,
  `WebSocket`, `EventSource`, `sendBeacon`), which the editor shows under it; 415 for an attachment that is not HTML, 409
  `conflict` (`object_not_ready`) while uploading (to its uploader), 410 `gone` when the file is missing, 404 for a refused
  file and for anyone who may not read the document (as `…/info`). A video plays
  from the read route's redirect (the web app's `media-src` allows object storage). In a document's Markdown either is
  `[label](url){embed}` on a line of its own (`packages/spec-editor`, "Embeds").
- **Wireframes (UX-1).** The chat agent's `propose_wireframe` (`src/mcp/tools/propose-wireframe.ts`, a chat-only write
  tool under the kill switch `specs.agent_wireframes`) stores its page as a prototype of the document
  (`addServerWireframe`: a `ready` `text/html` row with the object `putFromServer` stored, activity and audit
  `specs.attachment.added`), one attachment per version: migration 0142 adds `wireframe_id` (the first version's
  attachment id) and `wireframe_version` (1 to 20, both set or neither, unique per wireframe), and the embed is a whole-block
  suggestion of the turn (`createBlockSuggestion`). Before anything is stored the page is checked: at most 1 MB
  (`WIREFRAME_LIMITS`), UTF-8 and the secret scan as an upload's, and no `htmlNetworkReaches` at all (`invalid_input`
  with `details.reaches`); the token's `specs.document.suggest` and the person's role's `specs.document.edit`; the turn's
  limits and writing rules; 20 versions (`limit_reached`, `wireframe_versions`) and the document's 200 files. A change
  names any version (`wireframe`) and replaces the wireframe's embed; while a version's embed is still a pending
  suggestion the next is refused (`needs_person`), and an embed no longer in the document needs `quote`. A version
  whose suggestion could not be written is deleted with its file. `…/html` answers a version with `wireframe: { id,
  version, earlier }` (the earlier versions not deleted, newest first). The MCP route takes bodies up to 2 MiB
  (`MCP_MAX_BODY_BYTES`) so a 1 MB page fits in its JSON.
- **Repository sync.** An export commits a spec's images, prototypes and videos under `<slug>/assets/` (an embed's line
  points there, so the desktop opens the file; importing the commit restores it; at most 100 MB in all per export) and
  an import adds the new images it finds there (`addImportedImage`: a `ready` row of the document, with the object `putFromServer` stored and activity
  and audit `specs.attachment.added`); the class is `uploadedBy: 'both'` for it. See "Repository sync" above.

**Tests.** `src/specs/__tests__/attachments-type.test.ts` (every allowed and refused type, image headers, secrets),
`attachments-embed.test.ts` (EDT-3: the prototype and video types and limits, HTML and video inspection, `reaches`),
`attachment-names.test.ts` (`safeAssetName`, the export paths), `attachment-alerts.test.ts`, `attachments-export.test.ts`
(the `assets/` links both ways, folder names, the file checks), and
`attachments.integration.ts` (PostgreSQL, the in-memory store and SPC-02's co-editing: an image to `ready`, reads by
role and organisation, every refusal, comment and item attachments, delete, a restored version that still shows its
deleted image, 400s and `Idempotency-Key`, thirty parallel uploads to one item, the quota and `cloud.uploads`, the
sweep on a clock days ahead, activity, metrics and logs, the personal export, and the timings: a 10 MB upload to
`ready` and the redirect; an export with its images, the import of the same files back, a new spec from them byte for
byte, new images with each refusal, and a full quota; EDT-3: prototypes and videos by role, type, size and target,
their inspection, `…/html` for every state, and an export and import of embeds). UX-1's wireframes are tested in
`test/mcp-wireframes.integration.ts` (versions, rights, refusals, limits) and `src/mcp/__tests__/propose-wireframe.test.ts`. The route matrix of
`api.integration.ts` covers the six routes for every role. The browser suite is
`apps/web/e2e/specs/specs-attachments.e2e.ts` (paste in two browsers, another project's image never requested,
comment and work item attachments, a full quota, paused uploads and storage unreachable with Retry), and
`specs-embeds.e2e.ts` (EDT-3: a prototype's isolation from the app, Interact, resize, full screen, a 20 MB video
playing, a Viewer, Suggesting).

## Rehearsals of a data migration

`src/specs/rehearsals.ts` (RPL-2, #1038; migration `0158_spec_migration_rehearsals.sql`) is the rehearsals of a spec that
moves data ([docs/specs/data-migration.md](../../docs/specs/data-migration.md)). A spec moves data when its requirements
document has the table of checks that must hold: there is no column for it (`migrationChecks` of
`@nexgile/spec-model/data-migration`). `POST /specs` with `template: 'data_migration'` starts a feature spec from the
three `spec-migration-*` templates.

**Endpoints** (schemas and route ids in `packages/platform-client/src/schemas/specs-migration.ts`, under
`/api/v1/orgs/:orgId/specs/:specId`, signed-in session only):

| Method and path | Route id | Action |
|---|---|---|
| `GET /rehearsals?limit&offset` | `specs.rehearsals.list` (3 at a time unless asked, at most 10) | `specs.document.read` |
| `POST /rehearsals` `{ heldOn, records, durationSeconds, checks or csv, rejected? }` | `specs.rehearsals.create` (201, `Idempotency-Key`) | `specs.document.edit` |
| `DELETE /rehearsals/:rehearsalId` | `specs.rehearsals.delete` (204) | `specs.document.edit`: their own; owners and admins any |

- **Counts and sums only.** Each check must be one of the document's and each rule one of its criteria, a value is a
  decimal, and a CSV with any other column is refused (400 `validation_failed`, the reason and the line in `details`), so
  no text of the caller's own is stored.
- **Judged when read.** `judgeRehearsal` compares the values with the document as stored, as whole numbers of their last
  digit. A check without values does not hold; values of a check the document lost come back as `dropped`.
- **Refusals.** 409 `rehearsal_no_checks` when the document names no check, 422 `limit_reached` past 100 a spec
  (`rehearsals_per_spec`), 409 `phase_approved` for a delete once the spec's last phase is approved, 503
  `feature_disabled` for both while `specs.data_migration` is off.
- **Events**: `specs.rehearsal.added` (how many checks, how many did not hold) and `specs.rehearsal.deleted`, never a
  name or a value.

## Quality targets

`src/specs/quality.ts` (SCP-5, #1054): an organisation's own entries in the catalogue of questions about quality
([docs/specs/quality-targets.md](../../docs/specs/quality-targets.md)). The catalogue itself is
`@nexgile/spec-model/quality-catalogue`; a `quality_entries` row (migration `0190_quality_entries.sql`, forced row-level
security with the usual policies) holds only what an organisation added, changed or hid. The rules of an entry
(`qualityEntryProblems`: its sentence is a requirement without a vague word, its usual values have a source) are the same
in the app's form and here.

| Route | Right | Notes |
|---|---|---|
| `GET /api/v1/orgs/:orgId/quality-entries` | member | `enabled` is the kill switch `specs.quality_targets`; the list reads with it off |
| `POST …/quality-entries` | `org.update` | 400 `validation_failed` with a problem list, 422 `limit_reached` at 100 own entries |
| `PUT …/quality-entries/:entryId` | `org.update` | `revision`: 409 `stale_revision`; a save that changes nothing answers the entry as it is |
| `DELETE …/quality-entries/:entryId` | `org.update` | 404 when there is nothing to take back |

The targets of a document are only in its text (`@nexgile/spec-model/quality-targets` reads them), so there is no second
copy to keep in step. The MCP tools are `src/mcp/tools/{list-quality-questions,suggest-quality-targets}.ts`; both write
and read through `@nexgile/spec-editor/quality-section`, as the app does.

## Measurements

`src/specs/measurements/` (IMP-8, #1031; migration `0297_measurements.sql`): what a customer measured of the system that runs
today, and quality targets set from it ([docs/specs/measurements.md](../../docs/specs/measurements.md)). What a unit, a period, a
place of 100, a change and a sentence are is `@nexgile/spec-model/{measurement-values,measurements,measured-targets}`, without a
database, which the web app and the skill harness use too. Kill switch `specs.measurements`.

| Route | Right | Notes |
|---|---|---|
| `GET /api/v1/orgs/:orgId/spec-projects/:projectId/measurements` | `tests.read`, also with a token of the scope `specs:read` | The newest of each name with the one before, how it differs and the requirements set from it; also with the switch off |
| `POST …/measurements/imports?decimal=&check=` | `tests.write`, also with a token of the scope `specs:write` | `text/csv`, up to 50,000 rows and 6 MiB; 60 an hour a person. `check=true` only looks. 400 `validation_failed` with `reason`, `column` and `row`, never a value |
| `DELETE …/measurements/imports/:importId` | `tests.write` | Targets keep the values they were set with |
| `POST …/measurements/targets` | `specs.document.suggest` of the document | Up to 20 targets as one suggestion; 409 `conflict` with `targets_waiting` while one waits |

- `read-file.ts` (no database) streams the file and keeps one summary for each name; the rows are gone after it.
- `service.ts`, `importMeasurements`: one import, held by an advisory lock of the project. **Another reader** (the durations a
  scheduler knows, DBR-6) hands its rows to the same function. The digest is of the values, so that the same ones in another
  order or unit are one import.
- `targets.ts` writes the sentences and puts them into the document as one suggestion, through the same section as the quality
  targets (`@nexgile/spec-editor/quality-section`). Each target is a source of the kind `measurement`
  (`requirement_source_measurements`): the values of then, the limit, and what was measured since.
- An import compares each target of its names with the newest values: 5% or 15 minutes worse, or beyond the limit, makes it one of
  the sources to check, and the people who follow the document are told once (`specs/source-changes`).
- **Events**: `specs.measurement.imported` (rows and names, as numbers) and `.deleted`, both sent as `measurements.changed`.

## Shared requirements

`src/specs/shared-requirements/` (SGN-6, #1080; migration `0312_shared_requirements.sql`): one requirement that several projects use,
each with the text in its own document ([docs/specs/shared-requirements.md](../../docs/specs/shared-requirements.md)). What can be
shared, and which ID and level it gets where it is put in, is `@nexgile/spec-model/shared-requirements`; a change of one text made
in another one is `@nexgile/spec-editor/block-changes`. Kill switch `specs.shared_requirements`.

| Route | Right | Notes |
|---|---|---|
| `GET /api/v1/orgs/:orgId/spec-projects/:projectId/shared-requirements` | `specs.project.view` | With `counts` over every place, and `draft`: what the live document says now. Also with the switch off |
| `GET …/shared-requirements/:sharedId` | `specs.project.view` | The text, the 50 newest versions and the places; those in projects the reader cannot open are in `hidden`, as numbers |
| `POST …/shared-requirements` | `specs.project.manage` | Shares one, or publishes its next version. `digest` is the text the person read: 409 `conflict` with `changed_again` when it is another one by now, `no_change` when nothing is new; 422 `requirement_not_shareable` with `problem` |
| `POST …/shared-requirements/:sharedId/withdraw` | `specs.project.manage` | Publishing again takes it back |
| `GET /api/v1/orgs/:orgId/documents/:documentId/shared-requirements?query=` | `specs.document.suggest` | What other projects share that the person can open, 50 at once, those of a programme of theirs first |
| `POST …/documents/:documentId/shared-requirements` | `specs.document.suggest`, and to open the project that shares it | Puts it in as a suggestion that is accepted at once where the person may edit (not with `asSuggestion`) |
| `POST …/documents/:documentId/sources/:sourceId/shared-answer` | `suggest` and `remove`: `specs.document.suggest`; `different`: `specs.document.edit`, on an approved document too | `different` needs a `reason`. That the text is right as it is, or stays after a withdrawal, is said with `…/sources/:sourceId/confirm`, as for every source |

- **How a place stands is never stored**: `stateOf` works it out from the version the place has, the last version and the answers,
  and the SQL function `shared_requirement_places` says the same for all places at once, with ids and states only. A
  new version therefore writes one row, and is one of the sources to check everywhere at the same moment.
- `suggest.ts` writes the suggestion of a place: the blocks that differ between the two versions, found in the place's own text. A
  block that the project worded itself is suggested as a whole. Without anything to suggest, the place has the newest version.
- **Job** `specs.shared_requirement.follow` (`job.ts`), after a version, a withdrawal and an answer: tells the people of each document
  once, then suggests at 40 places a run.
- A suggestion of the platform has `source: 'automation'` and `sourceRef.sharedRequirement`, the name for people.
- **Events**: `specs.shared_requirement.published` and `.withdrawn`, and `specs.source.different` (ids, versions and numbers), all sent as
  `shared_requirements.changed`.

## Programs without source

`src/specs/lost-programs/` (DBR-10, #1021; migration `0314_lost_programs.sql`): the screens, messages and limits of a program whose
source is lost, as people and the agent saw them, and the feature document made of them
([docs/specs/lost-programs.md](../../docs/specs/lost-programs.md)). What a screen, a limit, an entry of the list and a sentence are is
`@nexgile/spec-model/program-screens`, without a database. Kill switch `specs.lost_programs`; a session needs `specs.tests_agent` too.
The routes are in that guide.

- `service.ts`: programs, screens, tried values and notes, and what the page shows. `productionOf` collects the addresses of the real
  system for the whole project and fails closed: when a repository's file cannot be read, no session starts.
- `session.ts`: one turn of the agent on the test agent's machine (`specs:testExecution`, `program` in the request), its watchdog, and
  its end: the pictures are stored, and every claim of the agent is compared with the words of the pages the browser opened
  (`missing`). `agent.ts` has what its four tools do (`src/mcp/tools/program.ts`, token in `src/mcp/program-turn.ts`).
- `document.ts`: the rules of the accepted screens (`seenRules`), each with a source of the kind `observation`. A rule that the
  document had, or that somebody turned down (`turned_down` of the screen), is not written again.
- **Events**: eight audit actions `specs.lost_program.*` with ids and counts, never a name, a text or a value; all are sent as
  `lost_program.changed`.
## Signatures

`src/specs/signatures/` (SGN-11, #1085; migration `0328_approval_signatures.sql`): an approval that its person signs with a printed name,
the time and a meaning, right after they signed in again ([docs/specs/signatures.md](../../docs/specs/signatures.md)). An approval policy
asks for it with `signature: { meanings }`. Kill switch `specs.signatures`.

| Route | Right | Notes |
|---|---|---|
| `POST /api/v1/orgs/:orgId/specs/:specId/phases/:phase/signing-requests` | as approving | Tries the approval first, so nobody signs in for one that is refused. 201 with `signInUrl`; ends the person's other open request for the phase |
| `POST /api/v1/orgs/:orgId/guest/documents/:documentId/signing-requests` | as approving as a guest | The same |
| `GET /api/v1/orgs/:orgId/signing-requests/:signingId` | whoever started it | `state`: `sign_in`, `old_sign_in`, `ready`, `signed`, `ended`. 404 for everybody else |
| `POST …/signing-requests/:signingId/sign` | whoever started it | The approval with every check again, and the signature with it, in one transaction. 409 `conflict` (`details.reason`: the state, `name_missing`, `no_signature_asked`, `meaning_gone`) |
| `DELETE …/signing-requests/:signingId` | whoever started it | |
| `GET /api/v1/orgs/:orgId/documents/:documentId/signatures` | `specs.document.view` | The newest 200, also with the switch off |
| `GET …/signatures/:signatureId/check` | `specs.document.view` | Works out the SHA-256 of the stored version again, and the seal |

- **`requests.ts` decides who can sign**, in `signingState` (pure): a session made after the request, that gave no signature yet
  (`approval_signatures.session_id` is unique), whose way of signing in says when it asked the person (`user_sessions.proved_at`), and not
  earlier than the request. `proved_at` is worked out from the age of the sign-in on the provider's clock (`provedAgoMs` of
  `VerifiedIdentity`), so the two clocks need not agree.
- `approvePhaseOf` (`approvals.ts`) refuses 409 `signature_required` to everybody who comes without a request: a page, an API token, an
  MCP client, an automation. An import approves no phase of such a spec.
- **The seal** (`record.ts`) is an HMAC-SHA256 over everything that is printed, the texts and the sign-in. Its order is fixed for ever;
  a new field needs another first word. The keys are those that seal confirmed rules (`PLATFORM_UNSUBSCRIBE_KEY` and `…_KEYS_PREVIOUS`, RUL-2): an old one
  has to stay for as long as there are signatures sealed with it.
- **Nobody changes or deletes a signature**: the application's role has no right to, and the trigger `approval_signatures_keep` refuses it to
  the others. `keep.ts` keeps what a signature needs from the purge, and a release with a signed approval from being deleted.
- `print.ts` writes them into every file. A file that a program reads, or whose bytes were signed, is never changed: `signatures.md`
  stands beside it.
- **Events**: the audit row `specs.phase.approved` has `signature_id`; its meaning and the name are never in it.

## Platform upgrades

`src/specs/platform-upgrades/` (IMP-9, #1032; migration `0324_vendor_upgrades.sql`): what a project has on SAP or Salesforce, and what
an upgrade of the vendor does to it ([docs/specs/platform-upgrades.md](../../docs/specs/platform-upgrades.md)). Which component a
file belongs to, how it was made, the names in a text and the comparison are `@nexgile/shared/platform-inventory`, without a
database, which the skill harness uses too. Kill switch `specs.platform_upgrades`.

| Route, below `/api/v1/orgs/:orgId/spec-projects/:projectId/platform` | Right | Notes |
|---|---|---|
| `GET` it, `…/objects`, `…/upgrades/:upgradeId` and `…/test-plan` | `specs.document.read`, session only | Also with the switch off |
| `POST …/read` | `specs.document.edit` | 20 an hour a person, together with the comparisons |
| `PUT …/risks` | `specs.document.edit` | The risk of a way, with a reason; null gives the usual one back |
| `POST …/upgrades`, `PATCH` and `DELETE …/upgrades/:upgradeId`, `POST …/compare` | `specs.document.edit` | Only the newest upgrade of a platform changes: 409 `upgrade_closed` |
| `PUT …/findings` | `specs.document.edit` | What a person says of a component, with a reason |

- `read.ts` is the job `specs.platform_upgrades.read`: it lists the default branches through `repo-sync/files-once.ts`, reads each
  text once (`vendor_files` keeps what it said under its digest, never the text), and writes the components. A thread
  (`worker.ts`) reads the files and the notes, since both come from outside and can be large.
- `compare.ts` runs at the end of that job for the upgrades that wait: by name, without a model, with the notes as the person who
  asked may read them. What somebody said stays; when the component or its names in the notes change it is `outdated`.
- A component without a finding is **not named**, never safe: no field, text or tool says otherwise. `nothing_to_do` comes only
  from a person, with a reason.
- `test-plan.ts` works out what to test when it is asked for: a component belongs to a feature through the lines of its rules
  (`feature_rules`) or a linked file.
- `src/mcp/tools/check-platform-upgrade.ts` is the agent's side: it only adds, each time with a passage that is really there.
- **The table of API versions** (`packages/shared/src/platform-inventory/api-versions.ts`) is changed by hand when Salesforce's page
  changes; `checkedOn` is the day of the last look.
- **Events**: `specs.platform_upgrade.*`, `specs.platform_inventory.asked` and `specs.platform_risk.changed` with ids and counts, sent
  as `platform_upgrades.changed`. The end of a job sends none: a page that sees a job at work asks every few seconds.

## Missing topics

`src/specs/topics/` (SCP-12, #1063; migration `0275_missing_topics.sql`): which topics a project's documents speak of
([docs/specs/missing-topics.md](../../docs/specs/missing-topics.md)). The product's topics are
`@nexgile/spec-model/topic-catalogue`; the tables hold what the agent found and people said of a project's
(`project_topics`, `project_topic_checks`) and the topics an organisation added (`organization_topics`).

| Route | Right | Notes |
|---|---|---|
| `GET /api/v1/orgs/:orgId/spec-projects/:projectId/topics` | `specs.document.read` | Where the words of a covered topic stand is worked out at each read |
| `PUT …/topics` | `specs.document.edit` | The kinds of system; the agent keeps to them |
| `PUT` and `DELETE …/topics/:topic/excluded` | `specs.document.edit` | Not relevant and why (409 `stale_revision` when somebody gave another reason first); back again |
| `PUT …/topics/:topic/point` | `specs.document.edit` | 400 `validation_failed` for a number that is no open point of the project |
| `GET /api/v1/orgs/:orgId/spec-topics` | member | `enabled` is the kill switch `specs.missing_topics` |
| `POST …/spec-topics`, `PUT` and `DELETE …/:topicId` | `org.update` | 422 `limit_reached` past 50; 409 `stale_revision` |

- **The agent finds, the server checks** (`judge.ts`, without a database, so the skill harness runs the same code):
  `list_topics` gives it each topic with the passages that have its words, and `record_topics` refuses a covered topic whose
  words are not in the document, one that a person took out, and one that is none of the project's kind.
- **Events**: `specs.topics.checked` (counts), `specs.topics.systems_set`, `specs.topic.{excluded,included,point_set}`, all sent
  as `topics.changed`; an organisation's own topics are in the audit log only (`specs.own_topic.*`).

## How complete a page is

`src/specs/requirement-cases/` (DPH-3, #2238) and `src/specs/depth/` (EAS-1 and DPH-6, #2241): the list of cases that each requirement goes
through, what an agent found and a person said of them, and the numbers that follow
([docs/specs/features.md](../../docs/specs/features.md#how-complete-a-page-is), [docs/specs/templates.md](../../docs/specs/templates.md#the-cases)).
Switch `specs.full_depth`.

| Route | Right | Notes |
|---|---|---|
| `GET /api/v1/orgs/:orgId/spec-projects/:projectId/features/numbers` | `specs.document.read` | One row for each feature that the caller may read, and the sums of these |
| `GET …/spec-projects/:projectId/contents/tree` and `…/home` | `specs.document.read` | Each page of the tree and the home of the project have `depth` while the switch is on |
| `GET …/spec-documents/:documentId/cases`, `PUT …/cases/:caseId` | read; `specs.document.edit` | How each requirement stands with each case; what a person says |

- **One place decides** what a case of a requirement is (`requirement-cases/states.ts`). The page, the lists and the agent count with it, and
  `packages/spec-model/src/page-depth.ts` adds up, on the server and in the browser.
- **The agent** records through `record_requirement_cases` (`requirement-cases/record.ts`): an answer needs a criterion of the text, or one of a
  suggestion that waits, which is kept with the case and answers it once it is accepted. It reads the numbers and the open cases with each
  page (`requirement-cases/note.ts`).
- **The numbers of 1,000 features** come from columns beside each page (`document-facts.ts` keeps them; `depth/fresh.ts` catches up what is
  behind before it counts), so no text is read for a list.
- **Tests**: `requirement-cases/__tests__/`, `depth/__tests__/`, `test/mcp-requirement-cases.integration.ts`, `apps/web/e2e/specs/specs-page-cases.e2e.ts`.

## Value and effort of requirements

`src/specs/scope/` (SCP-11, #1062; migration `0284_requirement_scope.sql`): what people say about each requirement
(importance, value, effort, who said so, what it needs), the days there are, and the cut that fits into them
([docs/specs/scope.md](../../docs/specs/scope.md)). The order and the line are `@nexgile/spec-model/scope`, without a
database, which the web app uses too. Kill switch `specs.scope`.

| Route | Right | Notes |
|---|---|---|
| `GET /api/v1/orgs/:orgId/spec-projects/:projectId/scope?specId=` or `?releaseId=` | `specs.document.read` | The board of a spec or of a planned release, with the cut and its `digest`; a frozen release answers 409 |
| `PATCH …/scope/requirements` | `specs.document.edit` | One requirement: `set` and `was`; 409 `stale_revision` when one of these fields is another one now, 422 `scope_need_invalid` for a circle |
| `PUT …/scope/plan` | `specs.document.edit` | The days there are, and a spec's date |
| `POST …/scope/cut` | `specs.document.edit` | `take` the cut with that `digest`, or `undo` |
| `PUT …/scope/settings` | `specs.project.manage` | Days for S, M and L; the share of "must" that is warned at |
| `GET /api/v1/orgs/:orgId/documents/:documentId/scope` | `specs.document.read` | What was decided about the requirements of the document's spec; a share of the document is not enough |

- **One requirement, one row** (`requirement_scope`): made when somebody says something first, found by its ID and followed when
  the text changes (`placeAnchors`, the same as the sources). A row whose requirement is gone keeps `anchor_gone_at` and
  comes back with it.
- `store.ts` changes one project's scope one after another (an advisory lock), and holds the documents' rows, so that no
  requirement moves meanwhile. A cut leaves `cut_from`, the importance from before the first cut; sorting by hand clears it.
- `not-now.ts` is asked by everything that plans work: the work items made of `tasks.md` (`planGeneration`), a new item
  (409 `requirement_not_now`), the checks (`runSpecChecks` with `notNow`) and `read_spec_document`. **New code that makes work of
  a requirement must ask it too.**
- `decisions.ts` writes what was decided into a frozen release (section `requirementScope`) and into the effect of a change
  request, and compares two of them.
- **Events**: `specs.scope.changed` (which fields, from which column to which), `.plan_set`, `.cut_taken`, `.cut_undone` (counts) and
  `.settings_changed`, all sent as `scope.changed`; never a title or who said so. Log line `specs.scope.cut`.

## Goals and the requirements that serve them

`src/specs/goals/` (SCP-14, #1065; migration `0337_goals.sql`): the goals that product and steering documents write with an ID
(`GOAL-3: …`), which requirements serve them, and what becomes of those when a goal changes or goes
([docs/specs/goals.md](../../docs/specs/goals.md)). How a goal is read from a text is `@nexgile/spec-model/goals`, without a
database. Kill switch `specs.goals`.

| Route | Right | Notes |
|---|---|---|
| `GET /api/v1/orgs/:orgId/spec-projects/:projectId/goals` | `specs.document.read` | The goals with their changes and counts; empty while no goal has an ID |
| `GET …/goals/requirements?view=` | `specs.document.read` | `serves`, `open`, `proposed`, `without`, `change`, `dropped`; also `goalId` and `specId` |
| `POST …/goals/requirements` | `specs.document.edit` | One decision for up to 500 requirements; those that are not as the person saw them are `skipped`; 409 `stale_revision` when the goal has other words or is gone |
| `PUT …/goals/changes/:changeId/reason` | `specs.document.edit` | Why a goal changed; `was` is the reason it replaces |
| `GET …/goals/work`, `POST …/goals/work` | `specs.document.read`, `specs.workItem.write` | Open work that is only for dropped requirements: `cancel` or `keep` |
| `GET /api/v1/orgs/:orgId/documents/:documentId/goals` | `specs.document.read` | The goals beside a document, also for people with a part of the project, who get none |

- **The text is the truth.** `follow.ts` reads the goals of a project again whenever a product or steering document is stored,
  made, copied or deleted, in the same transaction, and writes what changed into `goal_changes`. What one person writes within an
  hour is one change, until somebody decides or gives a reason. A goal that nothing ever served and that went within that hour
  leaves nothing. It runs while the switch is off too.
- **A link keeps the words it was made for** (`requirement_goals.goal_words`). Whether it still serves the goal, waits for a
  decision, is to be changed or was dropped is worked out when it is read (`stateOf` in `store.ts`), so nothing has to be marked
  when a goal changes. Links follow their requirement as sources do (`followRememberedAnchors`).
- **Dropping is the Scope board's "not now"** (`leaveOut` and `takeBackIn` in `scope/store.ts`): a requirement that somebody
  sorts in again there is not dropped any more. A dropped one's open work is only listed; `cancelWorkItem` runs for what a person
  names, with the version they saw.
- **The agent** proposes links with `propose_goal_links` (`agent.ts`), in a chat only.
- **Events**: `specs.goals.changed` (how many were added, changed and removed), `.explained`, `.decided`, `.proposed` and
  `.work_decided`, all sent as `goals.changed`, with ids and counts; never a goal's words, a title or a reason.

## Test sets of features that use AI

`src/testing/ai-sets/` (DSI-7, #1103; migration `0343_ai_test_sets.sql`): the cases a feature that uses AI is tested with, in
versions, and what each run came to ([docs/specs/ai-features.md](../../docs/specs/ai-features.md)). Nexgile runs no model: the
customer's own program does, and its results are imported. How the section **AI behaviour** and its targets are read from a text,
and how a run is judged and compared, is `@nexgile/spec-model/ai-behavior`, without a database. Kill switch `specs.ai_features`;
`specs.tests` turns test sets off too.

| Route | Right | Notes |
|---|---|---|
| `GET /api/v1/orgs/:orgId/spec-projects/:projectId/ai-test-sets` | `tests.read` | Every test set with its last run, the number of targets that name it and how many of them that run misses |
| `POST …/ai-test-sets/imports?set=&name=&sheet=&check=` | `tests.write` | The body is the file, CSV or `.xlsx`. With `check=true` nothing is stored: the answer is what the import would do. The same cases again store nothing |
| `GET …/ai-test-sets/:setId` | `tests.read` | Its versions, its newest 50 runs with their counts by group, and its targets with what the last run says. Which two runs are compared is the page's own choice |
| `PATCH …/ai-test-sets/:setId`, `DELETE …/ai-test-sets/:setId` | `tests.write`, `tests.manage` | Another name; delete it with its versions and runs |
| `GET …/ai-test-sets/:setId/cases`, `GET …/cases.csv` | `tests.read` | The cases of a version, also only those that a run got wrong |
| `POST …/ai-test-sets/:setId/results?version=&model=&ranOn=&check=` | `tests.write` | What came out of a run, by case or by group |
| `POST …/results/:resultId/count` | `tests.write` | Records the last run again, for targets that changed after it |
| `DELETE …/results/:resultId` | `tests.write` | Removes a result; the one before it counts again |

- **A version never changes** and results rest on it. `file.ts` leaves out a row of a test set that it cannot read and names it,
  but refuses a run with one: with holes it would count for more than it is.
- **A missed target fails its criterion** (`record.ts`). The last run is one completed test run, with a test case for each target
  that names the test set (`ai_target_cases`), so everything that shows the tests of a criterion shows it.
- **The document decides which targets there are.** They are read from the texts each time; a changed target is not counted
  until somebody presses **Count the last run again** or imports the next run.
- **Personal data** goes through the organisation's rules (DSI-6) before anything is stored, as in an import of test cases.
- **Events**: `specs.ai_test_set.imported`, `.renamed`, `.deleted` and `.exported`, `specs.ai_test_result.imported`, `.counted` and `.deleted`,
  with ids and counts; never a case, a name or the model.

## Questions for people

`src/specs/question-sets/` (SCP-6, #1055; migrations `0308_question_sets.sql` and `0309_question_sets_index.sql`): what people of
each role are asked, their answers side by side, and what becomes of them
([docs/specs/question-sets.md](../../docs/specs/question-sets.md)).

| Route | Right | Notes |
|---|---|---|
| `GET` and `POST /api/v1/orgs/:orgId/spec-projects/:projectId/question-sets` | `specs.document.edit` | The list; a new set, 422 `limit_reached` past 500 |
| `POST …/question-sets/send` | `specs.document.edit` | Up to 30 sets in one step or none of them: 409 `conflict` `not_ready` names what a set lacks |
| `GET`, `PUT` and `DELETE …/question-sets/:setId` | `specs.document.edit` | `PUT` with `updatedAt` (409 `version_conflict`); neither once it is sent |
| `POST …/:setId/close`, `PUT …/:setId/until` | `specs.document.edit` | Another last day opens a closed one again |
| `POST …/:setId/people`, `DELETE …/people/:personId`, `POST …/reminders` | `specs.document.edit` | An address outside the organisation needs `specs.members.manage`; one reminder a day |
| `GET …/question-answers`, `POST …/question-answers/outcomes` | `specs.document.edit` | 409 `stale_revision` when an answer came after the `answersKey` that is settled |
| `GET /api/v1/orgs/:orgId/question-sets/:setId/mine`, `PUT …/question-asks/:askId` | member | Their own only; anybody else's is 404 |
| `GET …/guest/question-sets`, `GET …/:setId`, `PUT …/guest/question-asks/:askId` | guest | The same for a guest; a member gets 404 |

- **What a person sees** is `answers.ts` alone: their questions, their answers, the introduction, who asked. The requirement an
  answer makes, the open point, the document and everybody else are in no answer of these routes. Somebody with a role on a
  part of the project, or a guest with a role on it, is shown no more by the database either (`area_limit`,
  `area_asked_sets()`), so an answer is stored for the platform (`asPlatform`): whether all have answered, and whether two
  differ, needs everybody's.
- **An access is a guest's grant** with `question_person_id` (`src/specs/guests/`), so the rules for guests hold: mail domains,
  counts, emails a day, the organisation's own sign-in. The end of the last day ends it. Such a grant names neither a spec nor
  a document, as one to a whole project does (SGN-10): whoever asks for those must ask for `question_person_id is null` too.
- **The same question, the same answer** (`same.ts`): a hash over what a person reads, without capitals, spaces and the mark at
  the end. Two texts that differ are never called a contradiction; a person says so.
- `settle.ts` makes the open points of answers that differ in a transaction of its own, after the answer is stored: an
  answer is never lost because a point could not be made. It runs again with the hourly job `specs.question_sets.daily`.
- A suggested requirement goes through `proposeBlockSuggestion` and has the people as its source.
- **Events**: `question_set.changed` for the project; activity and audit log hold ids and counts, never words or addresses.

## Variants of a text

`src/specs/variants/` (SCP-10, #1061; migration `0331_spec_variants.sql`): one text with differences for each country, customer or
edition ([docs/specs/variants.md](../../docs/specs/variants.md)). The table `spec_project_variants` holds only which variants a
project has. What is for which one is written in the documents, in two lines that `@nexgile/spec-model/variant-marks` reads.

| Route | Right | Notes |
|---|---|---|
| `GET /api/v1/orgs/:orgId/spec-projects/:projectId/variants` | `specs.document.read` | `enabled` is the kill switch `specs.variants`; an empty list for somebody with a part of the project |
| `PUT …/variants` | `specs.document.edit` | The whole list with its `version`; 409 `version_conflict` with the list as it is now |
| `GET …/variants/state` | `specs.document.read` | Worked out at each read; 60 a minute a person |

- **The text of one variant** is never kept. `chosenVariant` (`store.ts`) reads the list and gives a function that makes it from
  a document's Markdown; a document's download, the combined file, Word and PDF files and `read_spec_document` all use it.
- **Codes from outside** are written as the project writes them (`chooseVariant`, `markOf`), or refused: 400 `validation_failed`,
  and 422 `invalid_test_case` where a test case names one.
- **Tests**: `test_cases.variant_mark` and `test_runs.variant` (`src/testing/`). A run for a variant takes only cases that are for
  it (`isFor`); what it leaves out is in `skipped` as `other_variant`.
- **Copies** (`copies.ts`, the tool `suggest_from_copy`): `@nexgile/spec-model/variant-copies` compares, the agent judges, and
  what it chose becomes suggestions in the common document through the same way as `suggest_spec_change`.

## Terms

`src/specs/terms.ts` (DSI-4, #1098): one word for one thing, a list for each project and one for the organisation, which
is the base of every project's ([docs/specs/terms.md](../../docs/specs/terms.md)). What a term does with a text (finding
words in English, German and French endings, the exceptions, Terminology sections, the prompt's lines, `glossary.md`) is
`@nexgile/spec-model/terms`, pure and shared with the checks worker of the web app. A term is a `spec_terms` row
(migration `0162_spec_terms.sql`): `project_id` set for a project's, null for the organisation's, one word per language
in each list (`term_key`, `termKey`), forced row-level security with the usual `org_isolation`, `platform_roles` and
`backup_read` policies.

**Endpoints** (schemas and route ids in `packages/platform-client/src/schemas/specs-terms.ts`, all under
`/api/v1/orgs/:orgId`, signed-in session only):

| Method and path | Route id | Action |
|---|---|---|
| `GET /spec-projects/:projectId/terms` | `specs.terms.list` (`enabled`, the project's terms and the organisation's) | `specs.document.read` |
| `POST /spec-projects/:projectId/terms` | `specs.terms.create` (201, `Idempotency-Key`) | `specs.document.edit` |
| `PUT /spec-projects/:projectId/terms/:termId` | `specs.terms.update` (the whole term and the `revision` it was made from) | `specs.document.edit` |
| `DELETE /spec-projects/:projectId/terms/:termId` | `specs.terms.delete` (204) | `specs.document.edit` |
| `GET /spec-projects/:projectId/term-meanings` | `specs.terms.meanings` (the words the documents' Terminology sections define, 30 a minute) | `specs.document.read` |
| `GET`, `POST /spec-terms`, `PUT`, `DELETE /spec-terms/:termId` | `specs.orgTerms.list`, `create`, `update`, `delete` | `org.read`, `org.update` |

- **Refusals.** 409 `name_taken` (`details.termId`: the row that has the word), 409 `stale_revision` (nothing is
  written), 422 `limit_reached` (`terms_per_project`, `terms_per_org`: 500), 400 when the person to ask is not a member
  of the organisation, 403 `feature_disabled` for every change while `specs.terms` is off. Another organisation's or
  project's term is 404.
- **What uses them** (`usableTerms`: agreed terms only, the project's definition in the place of the organisation's,
  none while the switch is off): the checks (`checks/handlers.ts`), the prompts of agent jobs (`promptTerms`: the terms
  that occur in the job's texts and the spec's features), the chat's instructions (whether there are any),
  `list_terms`, and the export's `glossary.md` (`repo-sync/`). `propose_terms` adds rows with `state` `proposed` and
  `source` `agent`.
- **A term's name in the code** (LNG-4, `withCodeNames`) is added to what `search_code_all` and the code search of a design
  draft (`agent-jobs/code-query.ts`) look for, when their words have the term: "customer number" finds `KUNDNR`. The query stays
  within the runner's limit (300 and 500 characters; a design draft's headings leave 120 for the names).
- **Activity and audit.** `specs.term.created|updated|deleted` through `recordSpecsEvent` for a project's,
  `specs.org_term.*` in the audit log for the organisation's: the language, the state, the source and the names of the
  fields changed, never a word or a meaning. Logs hold ids only.

Tests: `packages/spec-model/src/__tests__/terms.test.ts` (finding, endings, meanings, the file, speed),
`src/specs/__tests__/terms.integration.ts` (routes, rights, the lists, the switch), `test/mcp-terms.integration.ts`,
"LNG-4" in `src/specs/__tests__/open-repository.integration.ts` and `src/specs/agent-jobs/__tests__/code-query.test.ts`,
"the project's terms" in `src/specs/agent-jobs/__tests__/jobs.integration.ts`, and `apps/web/e2e/specs/specs-terms.e2e.ts`.

## Document templates

`src/specs/templates.ts` (DOC-5, #702): the text each kind of document a Specs project makes starts from, which a
project's Admins may replace and reset, and which an organisation's Owners and Admins set for the projects created
afterwards ([docs/specs/templates.md](../../docs/specs/templates.md)). The 26 template types, their built-in text and
`renderTemplate` (`{{title}}`, `{{description}}`, GRN-9's `{{prefix}}`) are `@nexgile/spec-model/templates`, so the
web app and the desktop read the same list. A template is a `spec_templates` row (migration
`0090_spec_templates.sql`): `project_id` set for a project's, null for the organisation's, one of each type per project
and per organisation (partial unique indexes), forced row-level security with the usual `org_isolation`,
`platform_roles` and `backup_read` policies.

**Endpoints** (schemas and route ids in `packages/platform-client/src/schemas/specs-templates.ts`, all under
`/api/v1/orgs/:orgId`, signed-in session only):

| Method and path | Route id | Action |
|---|---|---|
| `GET /spec-projects/:projectId/templates` | `specs.templates.list` (each type: `group`, `customised`, `updatedAt`, `updatedBy`) | `specs.document.read` |
| `GET /spec-projects/:projectId/templates/:type` | `specs.templates.get` (adds `markdown`, the project's or the built-in, and `builtIn`) | `specs.document.read` |
| `PUT /spec-projects/:projectId/templates/:type` `{ markdown }` | `specs.templates.put` | `specs.project.manage` |
| `DELETE /spec-projects/:projectId/templates/:type` | `specs.templates.reset` (204, also when there was nothing to reset) | `specs.project.manage` |
| `GET /spec-projects/:projectId/writing-standard` | `specs.writingStandard.get` (`requirementIds`, `terminology`, `behaviourRules`) | `specs.document.read` |
| `PUT /spec-projects/:projectId/writing-standard` `{ requirementIds, terminology, behaviourRules }` | `specs.writingStandard.put` (the whole standard; answers it) | `specs.project.manage` |
| `GET /spec-templates` | `specs.orgTemplates.list` | `org.read` |
| `GET /spec-templates/:type` | `specs.orgTemplates.get` | `org.read` |
| `PUT /spec-templates/:type` `{ markdown }` | `specs.orgTemplates.put` | `org.update` |
| `DELETE /spec-templates/:type` | `specs.orgTemplates.reset` (204) | `org.update` |

- **Where they are used.** `createSpec` reads the project's templates of the spec's documents
  (`specTemplateType(kind, type, designLevel)`) and passes each to `buildStarterDocument`; `createProjectDoc` and the
  starter set read the starter's or the design scope's; `createWorkItem` fills an item's Purpose from the `work-item`
  template when the call gives none and the item is not a `tasks.md` line (a blank result, or one over the 16 KB of a
  section, is not used). Without a row the code's own text is written byte for byte, so existing projects see no
  change. A save changes only documents created afterwards.
- **The page of a feature** (DPH-2, #2237; type and group `feature`, behind `specs.full_depth`: while it is off the lists leave it
  out and its routes answer 403 `feature_disabled`). `featureTemplateOf` looks the text up when a page is made: the project's row, else the
  organisation's (never copied into a project), else `builtInFeatureTemplate` in the project's language. `createProjectDoc` fills in
  `{{title}}` and `{{prefix}}` (`freeRulePrefix`, `rule-prefixes.ts`: one that no other document of the project has). What an agent writes is put
  into its form by `fitToFeatureTemplate` in `propose_document` (`mcp/tools/propose.ts`), which a chat, a run and a program of a person's own share;
  what a person publishes from a private area keeps its lines and gets the missing sections (`withMissingSections`). A chat that may write
  (`agent-chat/turns.ts`) and an area of an old program (`recovery-turn.ts`) are given the template with its guidance (`featureTemplateLines`).
  `specs.templates.get` adds `fromOrganisation: true` where the organisation's text stands in for ours; then `builtIn` is that text.
- **Writing standard** (GRN-9, #692): how a project's requirements documents are written, kept in
  `spec_projects.settings.requirementsStandard` (no migration; a project without it reads the default, numbered IDs
  and no extra section, which writes every document byte for byte as before). `requirementIds: 'stable'` writes
  `REQ-<PREFIX>-001` headings and `AC-<PREFIX>-001.1` criteria (`@nexgile/spec-model/requirement-ids`; the prefix
  from the spec's name, `{{prefix}}` in a template); `terminology` and `behaviourRules` add a `## Terminology` and a
  `## Behaviour and rules` section. `createSpec` passes it to `buildStarterDocument`, the built-in requirements
  template shown by `specs.templates.get` follows it, and an agent job on requirements gets its prompt guide
  (`requirementsPromptGuide`, `agent-jobs/document-kinds.ts`). An archived project answers 404. A save that changes
  nothing writes nothing; otherwise `specs.writing_standard.updated` (activity and audit, the keys changed and the
  new values) and the log line `specs.writing_standard.updated`.
- **Language of documents** (LNG-3, #951): `language` of the same setting (`en`, `de`, `fr`; absent: `en`; a save
  without it keeps the one stored). `createSpec`, `createProjectDoc` (system design documents) and
  `createProposedDocument` pass it to the starting texts (`@nexgile/spec-model/starter-texts`), which begin a
  requirements document or a bug report with `language: de` as front matter. It is only the default for a document
  that shows no language of its own: `writingLanguageOf` (`@nexgile/spec-model/writing-language`) decides for the agent
  jobs (`agent-jobs/document-kinds.ts`, `kinds/analyze.ts`) and the chat (`agent-chat/turns.ts`,
  `agentChatLanguageLines`), `documentLanguage` for the checks (`checks/handlers.ts`, whose cache key holds it). While
  the project and the document are in English, no prompt says a word of it. `planSuggestions` keeps the document's front
  matter whatever an agent answers (`keepLanguageFrontMatter`).
- **Organisation templates** are copied by `createProject`, in its transaction, as the new project's own rows
  (`copyOrgTemplates`); later changes to the organisation's leave the copies as they are.
- **Limits.** 256 KB of Markdown a template, 16 KB for `work-item` (`WORK_ITEM_LIMITS.sectionBytes`), 32 KB for `feature`: 422
  `limit_reached` with `details.limit: 'template_bytes'` and `max`. An unknown type is 400.
- **Activity and audit.** `specs.template.updated` (type and size), `specs.template.reset` and `specs.template.copied`
  (count) through `recordSpecsEvent`; `specs.org_template.updated|reset` in the audit log. Never the text. Logs:
  `specs.template.*`, `specs.org_template.*`.

Tests: `packages/spec-model/src/__tests__/templates.test.ts` (each built-in text against the code's, the starters with
and without a template, placeholders), `src/specs/__tests__/templates.integration.ts` (every role of both
organisations, save and reset, sizes, a new spec, product and design document and work item from a template and the
existing ones unchanged, organisation templates copied into new projects only), the route matrix of
`src/specs/__tests__/api.integration.ts`, `src/specs/__tests__/feature-template.integration.ts` (DPH-2: which text counts, the switch,
rights, sizes, two saves at once, what `propose_document` makes of an agent's page), `src/specs/__tests__/writing-standard.integration.ts` (GRN-9: the
default, stable IDs and both sections in a new spec, a save that changes nothing, `{{prefix}}`, every role, an
archived project, the agent's guide; LNG-3: the language), `agent-jobs/__tests__/jobs.integration.ts` and
`checks.integration.ts` (Draft, Refine and the analysis in German), `repo-sync/__tests__/apply.integration.ts` (a German
spec out and in again), `test/skill-harness/german.test.ts`, and the web app's `src/specs/templates/__tests__/`,
`e2e/specs/specs-templates.e2e.ts`, `e2e/specs/specs-writing-standard.e2e.ts` and
`e2e/specs/specs-criteria-language.e2e.ts`.

## Knowledge files

`src/knowledge/` is the files and Markdown notes a team keeps for its agents (SAG-02), in a spec project or once for
the organisation. The bytes are PLT-17 objects of the class `knowledge` (`object-class.ts`: the types below, counted
toward the storage quota, kept until deleted); `knowledge_files`, `knowledge_versions`, `knowledge_chunks` and
`knowledge_links` (migration `0063_knowledge.sql`) hold each file's status, its versions, its converted text in chunks
with their heading path, and its links to work items and documents. People read about it in
[docs/specs/knowledge.md](../../docs/specs/knowledge.md).

**Endpoints** (route ids, schemas and the permission of each in
`packages/platform-client/src/schemas/specs-knowledge.ts`): the organisation's files under `/knowledge`, a project's
under `/spec-projects/:projectId/knowledge` (list, upload, notes and search), one file under `/knowledge/:fileId` (read
with its versions, rename or move, delete, retry, the download of a version: a 302 to PLT-17's 5-minute link, and its
preview), and
links under `/work-items/:key/knowledge-links`, `/documents/:documentId/knowledge-links` and `/knowledge-links/:linkId`.
Reading needs `knowledge.read` (anyone with a role on the project, every member for the organisation's files),
changing needs `knowledge.manage` (a project's Editors and above, the organisation's Owners and Admins; `authz.ts`);
anyone else gets 404, signed out 401.

- **Upload** (`files.ts`). One request names up to 20 files with their type, size and SHA-256 and answers a signed PUT
  for each; a name the scope already has adds a version (the oldest past `KNOWLEDGE_VERSIONS_KEPT` go, never version 1
  or the current one). The browser PUTs the bytes and calls `objects.complete`; when storage.verify makes the object
  `ready`, the class's `onReady` moves the file to `processing` and queues `knowledge.ingest` in the same transaction.
  Notes are stored by the server (PLT-17's server upload). Limits: 422 `limit_reached` (`details.limit`
  `knowledge_project_files` or `knowledge_org_bytes`), PLT-17's 413, 415 and 402.
- **Images** (KB-1). PNG, JPEG, GIF and WebP (`KNOWLEDGE_IMAGE_CONTENT_TYPES`; never SVG), at most 20 MiB
  (`KNOWLEDGE_IMAGE_MAX_BYTES`: 413 `payload_too_large` with `details.maxBytes` before PLT-17's own limit). A file may
  carry `description` (migration `0086_knowledge_images.sql`, 1 to 2,000 characters), an image only (400 otherwise),
  sent with the upload or with `PATCH /knowledge/:fileId` (`null` takes it away; audit `specs.knowledge.file_described`
  with `described`, never the text). Ingest runs no converter for an image: `image-info.ts` reads the type and pixels
  from its header (no image library), a mismatch with the declared type fails it `convert_error`, and its text is one
  line (name, type, pixels, size, "look at it with view_knowledge_image") plus the description, read in the job's last
  transaction and secret-checked like any text. Describing or renaming a ready or refused image converts it again.
- **Ingest** (`ingest.ts`, `knowledge.ingest`, 3 attempts, `KNOWLEDGE_INGEST_CONCURRENCY` per instance). The converter
  (`ingest-worker.ts`) runs as a child process with only `PATH` and `TMPDIR` (`KNOWLEDGE_EXTRACT_MODE=process`) or in
  the extract service (`extract-service.ts`, `service` mode, at `KNOWLEDGE_EXTRACT_URL` with
  `KNOWLEDGE_EXTRACT_TOKEN`), killed after `KNOWLEDGE_EXTRACT_TIMEOUT_MS` or above `KNOWLEDGE_EXTRACT_MAX_RSS_MB`, and
  read up to `KNOWLEDGE_EXTRACT_MAX_CHARS`. It answers one JSON object: the Markdown, its reading report and
  `KNOWLEDGE_CONVERTER_VERSION` (DRD-1, `reading-report.ts`), which the version keeps (`reading_report`,
  `converter_version`, migration `0150_knowledge_reading_report.sql`): notes with a code of `KNOWLEDGE_READING_NOTES`,
  a count and at most 20 places, never the file's text except the name of a sheet, a page or a Confluence macro, or the heading over a picture. `no_text` is a file without a letter or a
  digit, `little_text` a PDF with fewer than 40 of them a page on average; both files are `ready`. Each code counts once
  a file in `knowledge_reading_notes_total{code}` and is named in `knowledge.ingest_finished`. A change of the converter
  that gives a file another text or report raises the version by one. People read the report of a `ready` file's current
  version as `readingReport` in the list, the detail and the search's hits (there only when it has a note); agents read
  it in plain words as `readingNotes` (`readingNoteTexts`) in the Specs tools and inside a file's tag in the prompts of
  drafts and chats. Lines that look like a secret are hidden (below), then the Markdown is chunked by headings (`chunker.ts`: 1,500 characters, 150 of overlap; a table is cut
  between rows and each piece begins with its heading row, which `read_knowledge_file` shows once) and stored in
  one transaction that sets `ready`. While the kill switch `specs.knowledge` is off the job leaves the file
  `processing` and looks again in 10 minutes.
- **Very long files** (DRD-12, `long-files.ts`). A PDF, a `.docx` file, Markdown and plain text are read in parts
  (`file-parts.ts`): a page of a PDF, or about a million characters of a long text or of Word's XML, cut at top headings
  (`file-readers/docx-parts.ts`, `file-readers/text-parts.ts`). `KnowledgeExtractor.parts` answers them one by one, from a number on:
  the converter prints a line for each (`ingest-worker.ts … parts <number>`), and the extract service has
  `POST /v1/extract-parts`. The limits of time, text and memory hold for each part, so exactly the one that stops a converter is known;
  a new converter tries it once more unless it was the first, then it is left out (`parts-run.ts`) and named in the note
  `pages_left_out`. `knowledge.ingest` keeps the parts in `knowledge_parts` (migration `0203_knowledge_parts.sql`,
  `part-store.ts`) every 5 seconds and queues its next run after 60; a file says how far it is as `reading: { part, total }`. The checks for secrets
  and personal data, the chunks and the change to `ready` come once, for the whole text, so the version before is searched
  until then. A PDF and a `.docx` file may have `KNOWLEDGE_LARGE_FILE_MAX_BYTES` (the object class's `limitOf`), and one file
  above 50 MiB is read at a time per instance. The jobs that read a stored file again (`reconvert.ts`, `pictures/apply.ts`,
  `personal-data/jobs.ts`) read a long one at once, for at most 4 minutes (`readAgain`). Kill switch: `specs.knowledge_long_files`.
- **Near-copies** (`copies/`, REG-2, migrations `0209_knowledge_copies.sql` and `0210_knowledge_copies_indexes.sql`). The job
  `knowledge.compare` makes a fingerprint of each ready text (`fingerprint.ts`: MinHash over groups of five words, 128 numbers, so
  that the share of equal numbers is how far two texts agree), finds the others through a GIN index over 64 pairs of them, and keeps the
  pairs of 40 % and more. `groups.ts` makes the groups: from 60 %, or from 40 % with alike names (`names.ts`).
  `KnowledgeRetriever.search` puts the files that a person said others replace last (people), and `searchCounting` leaves them out and counts
  them (agents: `search_knowledge` and the passages of a prompt). A mark holds only while the file it names can be found. The comparison of
  two files is the one of document versions (`specs/versions/compare.ts`). Kill switch: `specs.knowledge_copies`.
- **Drafts and replaced files** (`states/`, REG-3, migrations `0217_knowledge_states.sql` and `0218_knowledge_states_indexes.sql`).
  `find.ts` reads what a text says of itself (its headers, first page, status property and name; English and German) and keeps the
  words as the evidence: a proposal. `store.ts` holds what a person says and what the words of a source mean (`words.ts`,
  `knowledge_connections.state_map`); `document_state` is the person's word, else the source's, else `unknown`, and a new version of the
  file changes neither. `stateMarksOf` gives the mark that the search, the agents' tools and prompts, a requirement's sources
  and the approval show, and `note.ts` writes under an agent's suggestion which of its files are drafts or replaced. SharePoint
  gives `_ModerationStatus` of the list item, Confluence Cloud `content/{id}/state`, and Data Center the page's labels
  (`stateWords` of the connectors). The job `knowledge.states` reads the files from before. Kill switch: `specs.knowledge_states`.
- **Withdrawn files** (`withdrawals/`, TRC-3, migrations `0249_withdrawn_files.sql` and `0250_withdrawn_files_indexes.sql`). `store.ts` is the
  one place that marks files as withdrawn and as back, for a sync, a script's full run and a person (`by-hand.ts`,
  `PUT …/knowledge/:fileId/withdrawal`, `knowledge.manage`; 409 `file_has_source`), and says which files stand aside. At the end of a
  sync `ask-source.ts` asks the connector why an original is gone (`whyGone`), at most 200 files and 20 seconds; the withdrawal does not wait
  for the answer. `KnowledgeRetriever.search` puts withdrawn files after those that count, `searchCounting` leaves them out and counts them unless
  they are asked for (`include`). `../specs/source-changes/withdrawn.ts`, part of the job `knowledge.source_changed`, tells of files that were
  withdrawn or came back, all files of an organisation in one notification; which sources wait for a person is derived in
  `rows.ts` and stored nowhere. `specs.sources.create` with `replaces` puts another source in the place of one. Kill switch:
  `specs.knowledge_withdrawals`.
- **Files that hold for a time** (`validity/`, TRC-4, migrations `0271_knowledge_validity.sql` and `0272_knowledge_validity_indexes.sql`).
  `store.ts` is the one place that says which days count (a person's word, `PUT …/knowledge/:fileId/validity`, `knowledge.manage`; else the
  source's columns, `source-days.ts`) and which day it is (`todaySql`: the clock of `createDeps` in the organisation's time zone,
  `orgs.timeZone.get|set`; else UTC). `find.ts` finds the days that a file's first page or a quoted passage names; they are a proposal
  and count for nothing until a person takes them; the job `knowledge.validity_read` reads the files from before. `KnowledgeRetriever.search`
  puts files that are over or do not hold yet after those that hold today. The period travels to agents in the file's origin
  line (`knowledgeOriginLine` of `@nexgile/spec-model`), with one rule in their prompt. A passage has its own days on `requirement_sources`
  (`specs.sources.validity.set`). What is asked near and after the end is derived in `../specs/source-changes/validity.ts` and `rows.ts`
  and stored nowhere, only the answer (`valid_seen_*`); the hourly job `knowledge.validity` (`ending.ts`) tells of each end once before
  and once after it (`valid_told_*`). A SharePoint connection names its columns with `PUT …/knowledge-connections/:connectionId/validity`. Kill
  switch: `specs.knowledge_validity`.
- **Who keeps a file** (`owners/`, TRC-5, migrations `0277_knowledge_owners.sql` and `0278_knowledge_owners_index.sql`). `store.ts` is the
  one place that says who counts (a person's word, `PUT …/knowledge/:fileId/owner`, `knowledge.manage`; else the source's). A connector says
  whom an original names (`owner`: an account there, or a name); at the end of a good run `look-up.ts` asks it whose accounts these are
  (`person`) and for the team that keeps the rest (`team`). An address is compared with the members' and dropped. A SharePoint connection
  names its column with `PUT …/knowledge-connections/:connectionId/owner`. `../specs/source-questions/`: `specs.sourceQuestions.ask` makes a
  comment thread on the requirement for the owner, or for who looks after the document with the reason (`whom.ts`);
  `specs.sourceQuestions.takeReply` makes a reply a `statement` (`said_by`, `said_at` of `requirement_sources`). Whether a question waits is
  read from its thread (`store.ts`) and stored nowhere; the hourly job `specs.source_questions.remind` reminds twice. Kill switch:
  `specs.knowledge_owners`.
- **How much a file counts** (`trust/`, SRC-16, migrations `0310_knowledge_trust.sql` and `0311_knowledge_trust_indexes.sql`).
  `read.ts` is the one place that says which level counts: a person's word while it holds, else the source's, else `working`. `approved`
  given to one file holds for one text: `trust_set_version` is the version somebody looked at, and `textChanged` empties it when the
  text of that version changes (a note, a corrected page, the words for a picture); a file that is read anew and says the
  same keeps it (`approvedText`). `store.ts` has the rules: `PUT …/knowledge/:fileId/trust` needs `knowledge.manage`, and what is
  `approved`, or above the source's level, needs `knowledge.connect`, as the field `trust` of a source does; both answer 403 with
  `details.reason` `level_needs_admin`. The level travels as an attribute of the data tag (`knowledgeTrustAttrs` of `@nexgile/spec-model`)
  or in front of a tool's text, never inside what the file says, with one rule in the prompt (`KNOWLEDGE_TRUST_RULES`). Kill switch:
  `specs.knowledge_trust`.
- **Confidentiality labels** (`labels/`, SRC-15, migrations `0333_knowledge_labels.sql` and `0334_knowledge_labels_index.sql`,
  [confidentiality-labels.md](../../docs/specs/confidentiality-labels.md) for people). A label takes a file away from a model, and never gives one.
  - *One place decides*: the policy `kept_from_model` in the database. **Whoever reads for a model reads inside
    `tx.readForModel(model, …)`** (`packages/db/src/reader.ts`): the id of an AI connection, `nexgile`, or `UNKNOWN_MODEL`. The tools of the MCP server do it
    in `mcp/tools/define.ts` with the model of the session's token (`oauth_tokens.agent_model`), so a new tool does it too. Code that
    builds a prompt has to do it itself (`specs/agent-chat/turns.ts`, `specs/agent-jobs/dispatcher.ts`, `agent-context.ts`). Without it a query
    reads as for a person.
  - *Which labels a file has*: `found.ts` turns what a source or a file says into rows of `knowledge_labels`; `inside.ts` reads Microsoft's
    labels out of a file's bytes; `names.ts` says which labels of a wiki speak of confidentiality. A connector hands them on as `labels`
    of an original.
  - *Do not copy* (`contents.ts`): the file stays as a refused row without text, bytes, versions or quotes, as after a deletion for legal
    reasons but without its list of hashes. The job `knowledge.label_contents` does it after a rule changed.
  - *What was kept* (`kept.ts`, `mcp/kept-files.ts`): the ids of the files an answer or a job did not get. The API answers their number alone.
  - *An answer's memory*: `turns.ts` asks the runner for a new session (`fresh`) when the last one read a file that is kept now, and
    leaves out what such an answer said.
  - *Routes* (`routes.ts`): `specs.knowledgeLabels.*`. A change that removes contents answers 409 `conflict` with `reason: takes_contents` and `files` until
    the request says that number (`takesContentsOf`).
  - Switch `specs.knowledge_labels` (default on): off, no label is read or given; the rules in place still hold. Tests:
    `labels/__tests__/labels.integration.ts`, and `__tests__/knowledge-access.integration.ts` asks **every tool** about a labelled file.
- **Text from restricted sources** (`specs/restricted/`, `mcp/restricted.ts`, TRC-9, migration `0342_restricted_sources.sql`,
  [restricted-sources.md](../../docs/specs/restricted-sources.md) for people). A text rests on every file whose words its conversation got, whatever the
  agent says about its sources.
  - *What is restricted*: the function `restricted_files` in the database decides for a set of files, a project and its people; `files.ts` is the only
    caller. A file that everybody may read, without a label that asks, is never in its answer.
  - *What was read*: `given_files` of an answer (`mcp/kept-files.ts`), of a job, and `program_given_files` for a connected program. **A new tool notes them
    by itself**, since `mcp/tools/define.ts` collects them for every tool.
  - *What waits*: `RESTRICTED_TOOL_RULES` names every tool that writes and says whether its text waits, makes a card, or says nothing.
    **A new tool that writes needs a line there** (`mcp/__tests__/restricted.test.ts` fails until it has one). `held.ts` keeps the call, and makes it later as the agent would
    have (`mcp/approved-call.ts`), inside `withRestricted` (`carry.ts`), which the writers of suggestions ask for the files to note.
  - *A job* (`specs/agent-jobs/held-reply.ts`) keeps the agent's answer, and places it when its person says so.
  - *The mark* (`marks.ts`) is worked out with each read from `document_restricted_sources` and `requirement_sources`. Nothing is stored that could get old.
  - *Ways out* (`ways-out.ts`): **a new route that sends a document out of its project calls `askBeforeSending`** in the transaction that sends it. It answers 409
    `confirmation_required` with `details.reason` `restricted_sources`, `details.way` and `details.sources`, whose `mark` the next request gives back as
    `acceptRestricted`. In the web app one place asks for all of them (`apps/web/src/shell/restricted-ask.ts`).
  - *Left out*: `spec_agent_chats.left_out_files` and `agent_jobs.left_out_files` go into `app.left_out` (`tx.withoutFiles`), and no query of that transaction
    sees the files.
  - Switch `specs.restricted_sources` (default on). Tests: `specs/restricted/__tests__/`, `mcp/__tests__/restricted.test.ts`.
- **Words that agents do not get** (`left-out/`, SRC-16). The converters put two marks around words that nobody who opens the file sees
  (`file-readers/unseen.ts` and `*-unseen.ts`: the colour of what is behind them, under two points, hidden in Word), and only where both colours are
  known. `leaveOutFor` (`leave-out.ts`), after the checks for secrets and personal data, takes these out, and each line or cell that
  speaks to an AI (`patterns.ts`), and leaves `[left out N: …]`. `knowledge_chunks.left_out` keeps the words for the page with the file's text
  (`specs.knowledge.text`), nothing else reads them; the note is `addresses_ai`. Attachments of a chat go through it too. The fixed set of
  attacks is `test/skill-harness/hidden-instructions.test.ts`. A new way to hide words needs a new `KNOWLEDGE_CONVERTER_VERSION`, a new
  pattern does too. Kill switch: `specs.knowledge_left_out`.
- **Lines that look like a secret** (`hide-secrets.ts`, DRD-9): `maskSecretLines` (`@nexgile/shared/artifacts/secret-check`) puts
  `[line hidden: looks like a secret]` in the place of each line one of the secret rules matches, and of a private key from its
  first line to its last, before anything is stored. Ingest, `knowledge.recognise` (each page), `knowledge.reconvert` and
  `knowledge.pictures` all do it, and a part of a long file is kept in `knowledge_parts` without its secrets (`keptPart`); the
  places of pages and pictures move with the text. A sheet or heading that looks like a secret is not named in a note. The note `hidden_lines` names the lines and the
  kind of secret, `knowledge_pages.hidden_lines` keeps them for each page (migration `0220_knowledge_hidden_lines.sql`), and
  `specs.knowledge.lines_hidden` is audited. The file is `refused` with the rule and the line (never the value) when more than
  20 places or 5 % of the lines would be hidden, when the check still finds one afterwards, when it is an image, or when the
  organisation wants that (`orgs.refuseSecretFiles`, `settings.specs.refuseSecretFiles`, off at first). `specs.knowledge.retry` takes
  a file that was refused for a secret as well as a failed one. `view_knowledge_image` does not show a refused image
  (`notShown: refused`).
- **What a changed file does to requirements** (TRC-2, `version-texts.ts` and `../specs/source-changes/`, migrations `0222_source_changes.sql` and
  `0223_source_changes_index.sql`). `replaceChunks` keeps the text it replaces (`keepText`) and marks the file (`sourcesDue`); naming a source and
  choosing the file that counts mark it too. The job `knowledge.source_changed` (`job.ts`) follows the passage of each source from the version it
  was named at to the text of today (`passages.ts`, pure: the blocks of both texts, their diff, and the words they share) and writes `same`,
  `changed` or `gone` into `requirement_source_files`; a source that is `same` moves on to the new version. It compares outside of a
  transaction and writes only while `sources_due_at` is what it was, so a version that comes meanwhile wins. `tellChanged` records
  `specs.knowledge.file_changed` once for each new version of a project's file, when its text was read: the automation trigger
  `knowledge_file_changed`. Kill switch: `specs.source_changes`.
- **The text of a file and its passages** (TRC-6, `passages/`, migration `0255_knowledge_passages.sql`). `GET /knowledge/:fileId/text`
  (`specs.knowledge.text`, `knowledge.read`) answers the text of a version as agents read it: 40 parts from the passage that is asked for,
  and the headings. `read.ts` looks a passage up by its words (`findQuote` over the parts that hold its rarest words, numbers first), under the
  headings it was named with. `cite.ts` turns what an answer of a chat cites (`[kb:<file>#<section> :: <words>]`) into a row of
  `knowledge_passages`, with the whole sentence as the file has it. `chunk-pages.ts` gives each passage of a PDF the page it starts on. Hiding
  values masks these rows and refusing or deleting the file removes them. Kill switch: `specs.knowledge_passages`.
- **The map of a long file** (TRC-8, `outline/`, migration `0258_knowledge_outline.sql`; people: [knowledge.md](../../docs/specs/knowledge.md#the-map-of-a-long-file)).
  `outline.ts` reads the headings, lengths and pages of a file from `knowledge_chunks`, and `@nexgile/spec-model`'s `outlineOf` makes the
  outline of them; nothing of it is stored. The id of a section (`sections.ts`) names the reading (the id of the file's first chunk) and the
  chunks it goes over, so an id from before the file was read anew is known as such. `read_knowledge_outline`
  (`mcp/tools/knowledge-outline.ts`) answers it, `more-hits.ts` counts what a search did not show (`knowledge_file_matches`), and
  `describe-kind.ts` is the job `describe_chapters`, whose sentences `knowledge_chapters` keeps for one reading (the prompt is
  `@nexgile/shared`'s `specs/describe-chapters.ts`; the job starts when a chat's or a job's own token looks at the outline). `reads.ts` notes the
  parts a chat turn or a job opened (`knowledge_reads`, by the message or job the token is bound to), from which `finishTurnIn` writes
  `knowledge_read` of the answer and `chaptersNote` the line on a draft's first suggestion; the rows go with that. Switches:
  `specs.knowledge_outline`, `specs.knowledge_chapters`.
- **Sources to check** (TRC-2, `../specs/source-changes/to-check.ts`, `rows.ts`, `tell.ts` and `note.ts`, migration `0232_sources_to_check.sql`).
  `rows.ts` is the one place that says which sources wait for a person: a passage that changed or is gone, and lines of code that a
  push changed. The list of a project (`specs.sources.toCheck`) reads it with the reader's rights on each file and each document, the
  approvals count it by document (`changedSourcesOf`, and 409 `changed_sources` while the policy asks for it), and `read_spec_document` tells the agent
  (`changedSources`). `specs.sources.confirm` takes the passage of now over (`takePassageOfNow`) under the row's lock and names who was first;
  an accepted suggestion that names the new words closes the entry (`closeTakenOver`). `tellOfChanges` tells the author and the approvers,
  once for a file and day (`specs.source.changed`).
- **Requirements without a source** (TRC-7, `../specs/source-coverage.ts`): counted when asked, nothing is stored. Which requirements a
  document has, and which of them have a source, is said by `@nexgile/spec-model/source-coverage`, which the browser asks too. The places of
  a document's text are kept by its revision (`forgetRequirementPlaces` empties the cache), so a project's home reads the sources
  only. The list (`specs.sources.without`), the home's number, the checks (`SPEC_NO_SOURCE`), an approval's `withoutSource` and the agent's all read
  `sourceCoverage`; all but the first two only while the project's writing standard has `sourceRequired`.
- **Scanned pages** (`recognise/`, DRD-5, [ADR 0022](../../docs/adr/0022-text-recognition.md)): `KnowledgeExtractor.recognise`
  answers the text and the confidence (0 to 100) of the pages it is asked for, one by one, in a child process of its own
  (`recognise/worker.ts`) or from the extract service (`POST /v1/recognise`, one JSON object a line). PDFium draws a page
  at 300 dots an inch and Tesseract reads it, both as WebAssembly. A page that takes longer than
  `KNOWLEDGE_OCR_PAGE_TIMEOUT_MS`, needs more than `KNOWLEDGE_EXTRACT_MAX_RSS_MB` or crashes the engine is answered as
  `failed`, and a new process reads the rest. `KNOWLEDGE_OCR_LANGUAGES` names the languages; a language without a file
  stops the start-up.
  `file-readers/pdf-scans.ts` finds the scanned pages: no letter and something drawn, or few letters and pictures over half of the
  page. For a file with such pages the converter also answers where each page starts (`filePages`), and ingest keeps every page
  in `knowledge_pages` (`page-store.ts`, migration `0186_knowledge_pages.sql`), marks the file `ready` with its warning and
  queues `knowledge.recognise` (`recognise-job.ts`). An image is one such page. The job reads for 60 seconds a run, stores each page
  in a transaction of its own and puts the file's text and report together from the pages (`file-pages.ts`), with a heading for
  each page. A worker does one run at a time, after every other job that is due (`JobPlaces`). A line with a secret on a page is hidden
  before the page is stored; personal data is judged once, after the last page. `knowledge.recognise_due` (every 10 minutes) queues files
  whose pages wait without a job. The kill switch is `specs.knowledge_scans`; at most `KNOWLEDGE_OCR_MAX_PAGES` pages of a file
  are read.
  **Corrections** (DRD-5.3, `page-routes.ts`, `page-corrections.ts`, migration `0198_knowledge_page_corrections.sql`), session
  only: `GET /knowledge/:fileId/pages` (`specs.knowledge.pages.list`: the scanned pages of the current version, without text),
  `GET .../pages/:page` (`specs.knowledge.pages.get`: the text in use and the text that was read) and `PUT .../pages/:page`
  (`specs.knowledge.pages.correct` `{ version, revision, text }`, `text: null` takes the correction back; the right to change the
  file, 60 a minute). 409 `conflict` with `details.reason` `page_corrected` (somebody else was first: `revision` differs) or
  `file_changed` (not the current version, or not `ready`); 422 `secret_in_page` and `personal_data_refused`; kinds an
  organisation masks are hidden before the text is stored. The job `knowledge.page_texts` puts the file's text together again
  (`page-text.ts`, shared with `knowledge.recognise`). `page-store.ts` keeps corrections when the version is converted again.
- **The readers of files** are a package of their own, `packages/file-readers` (FIL-3, #2024), because the agent Runtime reads the same
  files: Markdown and notes from bytes, without a network, a database or a setting. `file-readers/…` below is its `src`. Its made-up files are in
  `src/testing`, and the fixtures in `src/__tests__/fixtures`. What Knowledge does with the text stays here, and so do its tests of the pieces, the
  child process and the notes (`converted-files.test.ts`).
- **The readers of document systems** are a package too, `packages/document-systems` (KBS-8, #2001), for the same reason: SharePoint, Google Drive,
  Confluence and Notion over a signed-in session that the product gives. The files of the same names in `connectors/` hand them on, and hold what only
  Specs has around them: the connection and the source in the database (`connectors/connection-reader.ts`), the nodes of a source
  (`connectors/source-nodes.ts`) and what we published there ourselves. Their tests stay in `connectors/` and `__tests__/`.
- **Word files** (`file-readers/docx.ts`, DRD-2) are read by mammoth (at least 1.12.3, a file's own style map is not used) and
  `file-readers/html-markdown.ts`, after `docx.ts` wrote what mammoth leaves out into the document's XML: struck-through text
  as `~~text~~ (removed)`, counted in the note `struck_text`; open tracked changes with both texts
  (`file-readers/docx-changes.ts`, `open_changes`); comments after their paragraph, without names (`file-readers/docx-comments.ts`,
  `comments`); page headers, footers and watermarks once at the top (`file-readers/docx-pages.ts`). Marks are characters no file can hold (`file-readers/marks.ts`)
  until the text is Markdown. Tables become Markdown tables. Only the XML parts are unpacked, at most 256 MB of them
  (`file-readers/office-package.ts`). `testing/word-file.ts` writes the made-up files of the tests.
- **Excel files** (`file-readers/xlsx.ts`, DRD-3) are read with the functions the sheet artifact's import uses
  (`packages/sheet-cells/src/xlsx-parts.ts`), not with the `xlsx` package. `file-readers/xlsx-sheets.ts` unpacks
  each sheet piece by piece (`readInPieces`) and keeps the first 100,000 filled cells (`MAX_FILLED_CELLS`), so a sheet of
  a million rows takes about 150 MB; the shared strings are read after the sheets, and only those a cell needs are kept.
  The child process is told how many characters a text may have (`KNOWLEDGE_EXTRACT_MAX_CHARS`), and the text is cut to
  that at a whole row; `cells_left_out` names each sheet that is not whole. `file-readers/table-text.ts` writes the tables,
  `file-readers/xlsx-values.ts` a number as its format shows it. Hidden sheets are read last (`hidden_sheets`), hidden rows and
  columns are marked (`hidden_cells`), and notes and threaded comments follow the table of their cell (`comments`).
  Formulas (DRD-6) are collected by `file-readers/xlsx-formulas.ts`, where a formula and its copies have one key, so that a
  shared formula and the same one typed into each cell are one line. `file-readers/xlsx-rules.ts` writes them after the tables
  with the headings of their references, then the data validation rules, and the named ranges and tables of
  `file-readers/xlsx-workbook.ts` last. At most `MAX_FORMULA_LINES` (2,000) a workbook; `formulas_left_out` names the sheets.
  Only the file name of another workbook is written, never its folder.
  `__tests__/excel-file.ts` writes the made-up files of the tests.
- **PowerPoint files** (`file-readers/pptx.ts`, DRD-7) are read from their XML, slide by slide in the order of
  `ppt/presentation.xml`, with the number PowerPoint shows. `file-readers/pptx-text.ts` writes the text as HTML for
  `file-readers/html-markdown.ts`, so lists, links and tables have the rules of a Word file; a box takes its place and its
  bullets from the layout and the master where it has none. `file-readers/pptx-order.ts` puts the boxes in the order a person
  reads them. Speaker notes and comments (`file-readers/pptx-comments.ts`, both kinds of comment parts) follow their slide,
  SmartArt is a list (`file-readers/smart-art.ts`), hidden slides are marked (`hidden_slides`) and hidden boxes left out
  (`hidden_text`). `__tests__/powerpoint-file.ts` writes the made-up files of the tests.
- **Old Office files** (`file-readers/old-office.ts`, DRD-11, [ADR 0024](../../docs/adr/0024-old-office-files.md)) become a file of
  today's format with LibreOffice, which the readers above then read. Each conversion has a new profile that holds only
  `file-readers/office-profile.ts`: no macros, no links, nothing that opens an address. `file-readers/file-kind.ts` tells what the
  bytes are, whatever the name says. `KnowledgeExtractor.reads` says whether LibreOffice is there; without it the object
  class refuses the type (415, `details.reason` `cannot_read_here`). `__tests__/old-office-files.ts` makes the files that
  `fixtures/old-office` was saved from.
- **Saved emails** (`file-readers/message.ts`, DRD-11) are read by `postal-mime` (`.eml`) and `@kenjiuno/msgreader` (`.msg`), with
  each address cut to its domain (`file-readers/email-addresses.ts`). `KnowledgeExtractor.attachments` answers the files
  attached to one (`attached-files.ts` packs them for the extract service), and the job `knowledge.attachments`
  (`attachments.ts`) makes them files of their own, at most `KNOWLEDGE_ATTACHMENTS_MAX` (50) an email and
  `KNOWLEDGE_ATTACHMENTS_DEPTH` (3) emails deep. `knowledge_files.attached_to` names the email (migration
  `0187_knowledge_attachments.sql`), answered as `attachedTo` and `attachedFiles`, and the detail lists `attachments`.
  `__tests__/message-file.ts` writes both kinds of email.
- **Transcripts of meetings** (`file-readers/transcript.ts`, DRD-14), `.vtt` and `.srt`: each line with its time and speaker, written by
  `file-readers/transcript-text.ts` as blocks of at most two minutes or 900 characters under a heading with the time, so that a
  passage has a question with its answer. `KNOWLEDGE_TRANSCRIPT_CONTENT_TYPES` are the types.
- **Recorded meetings** (`recordings/`, DRD-14, [ADR 0029](../../docs/adr/0029-recorded-meetings.md)), behind the flag
  `specs.knowledge_recordings`. `uploads.ts` refuses one while the flag is off (415), without the speech models (415,
  `cannot_write_down_here`), without `recordingAgreed` (422 `recording_not_agreed`) and past 20 that wait (422 `limit_reached`,
  `knowledge_recordings_waiting`). It is an object of the class `knowledge_recording` (`object-class.ts`), so no other way of adding files
  takes one. The job `knowledge.transcribe` (`job.ts`) stores a part for every five minutes (`knowledge_recording_parts`,
  migration `0327_knowledge_recordings.sql`), then puts the transcript into the same version. `transcriber.ts` runs it in a
  child process (`worker.ts`) or asks the extract service (`POST /v1/transcribe`, `service.ts`; a stretch a line, `protocol.ts`).
  `audio.ts` decodes in JavaScript, `engine.ts` holds the three models of `model.ts`, `voices.ts` says which stretches are one
  person's, and `write-down.ts` puts them together. `specs.knowledge.speakers.*` lists the speakers and names them in a new
  version (`speakers.ts`), `specs.knowledge.recording.*` downloads and deletes a kept recording, `orgs.keepRecordings.*` is the
  organisation's setting (`settings.specs.keepRecordings`). `__tests__/speech-models.test.ts` hears a real recording where
  `bun run models:fetch-speech` was run; the other tests use made-up models (`__tests__/meeting.ts`).
- **Forwarded emails** (`mail/`, SRC-13, [ADR 0030](../../docs/adr/0030-incoming-mail.md)), behind the flag `specs.knowledge_mail` and
  the settings `PLATFORM_INBOUND_MAIL_DOMAIN` and `_SECRET`. `specs.knowledgeMail.get|make|remove` is the address of a project
  (`address.ts`, migration `0332_knowledge_mail.sql`): whoever may add files makes the first one, `knowledge.decide` changes it.
  `webhooks.mail` takes the raw email from our mail Worker (`infra/cloudflare/worker/mail.ts`) and answers `{ taken }`, never why not.
  `sender.ts` says who sent it, from the field that Cloudflare writes on top and nothing below it; `receive.ts` asks whether that
  person may add files there now, stores the email through the same service as an upload, in the folder that `folder_id` names, with
  the trust level `conversation` and the email's own date, and keeps a digest of its id for 7 days. `ingest.ts` then makes the attached
  files as for any `.eml`.
- **Threads from Slack and Microsoft Teams** (`threads/`, SRC-13), behind the flag `specs.knowledge_threads`, over a connection of the
  kind `slack` (the bot token of an app that the customer makes from the manifest in the form, and its signing secret) or `teams` (the app
  of a bot in the customer's tenant). Nothing is read until a person sends it in. What both have in common is in `receive.ts` (what a
  message may do), `save.ts`, `words.ts` (what the person reads), `reader.ts` (the sync) and `render.ts` (the file).
  - `webhooks.slack` (`slack/webhook.ts`): the message names the workspace, and the secret of one of its connections must have signed
    it (`slack/signature.ts`). It opens a dialog with the person's projects and saves the pick (`save.ts`). Who they are here is asked of
    Slack: the address of their account. No word of the message is taken from it.
  - `webhooks.teams` (`teams/webhook.ts`): the message names the tenant, and its token must be Microsoft's, for the app of one of its
    connections (`teams/token.ts`; the keys of `login.botframework.com` are kept for a day in each process). The answer is the dialog. Teams
    gives back what the dialog carried, which its user could change, so the person is looked up in the channel of the thread both times.
  - *What is kept*: a row of `knowledge_threads` (migration `0341_knowledge_threads.sql`) and a source of the kind of the chat in the project, one for each
    connection, with the level `conversation` and the readers of the origin. The row goes with the file (`forgetThread`), so a deleted thread stays away.
  - *The sync* (`reader.ts`, with `slack/connector.ts` and `teams/connector.ts`): neither is asked what changed, so each thread is read again and its version is the digest of its
    text. A run after a **Save** reads what is new only. A thread without a message, or in a channel without the app, is gone.
  - *One version*: `forgetEarlier` (`store.ts`, called by `ingest.ts`) deletes the versions before, with the passages that answers cite of them: what
    somebody took back in the chat stands nowhere here.
  - *Who reads it*: the members of the channel, and of a public one in Slack every full member of the workspace (`slack/readers.ts`,
    `teams/readers.ts`).
  - *The text*: `render.ts` for any chat; `slack/text.ts` turns Slack's own signs and blocks into Markdown, `teams/text.ts` Teams' HTML.
  - Tests: `threads/__tests__/`, `connections/connections-slack.test.ts` and `-teams.test.ts`, on the made-up Slack and Teams of
    `test/fakes/`, which are compared with the documentation of both. No test ran against a real workspace or tenant yet (#1104).
- **Quoted replies once** (`file-readers/quotes.ts`, SRC-13): a quote whose every sentence stands elsewhere in the conversation becomes
  `> …`; one with an answer right below it stays.
- **Drawings and pictures** (DRD-8). `file-readers/flow.ts` turns boxes and lines into steps (`A -> [yes] -> B`): a line leads to
  the box it is fastened to, or to the one its end lies at, and a small text box beside it is its label.
  `file-readers/drawing-shapes.ts` reads the shapes of PowerPoint, Word (`file-readers/docx-drawings.ts`, VML too) and Excel
  (`file-readers/xlsx-drawings.ts`), with groups inside groups, turns and flips; `file-readers/vsdx.ts` and `file-readers/drawio.ts` read whole
  files, written by `file-readers/drawing-text.ts`. `file-readers/pictures.ts` puts `[Picture 2: not read]` where a picture stands, counts
  them in the note `pictures`, and answers `pictures` beside the text: each with a key (the hash of its bytes), its place,
  and where its mark is. `file-readers/pdf.ts` finds those of a PDF by unpacking them with pdf.js, for at most 10 seconds a file.
  `__tests__/drawing-file.ts` writes one flow chart in every format.
- **Descriptions of pictures** (DRD-8, `pictures/`). `knowledge_versions.pictures` keeps the pictures of a version, and
  `knowledge_picture_descriptions` at most one description of each, by the picture's key: `proposed` by the agent or
  `confirmed` by a person. `specs.knowledge.pictures.*` (`pictures/routes.ts`) lists them, shows one, starts the agent
  job `describe_drawings` (`pictures/describe-kind.ts`, on SAG-01's pipeline; the prompt is `@nexgile/shared`'s
  `specs/describe-drawings.ts`), and confirms or takes away. A confirmed one becomes text in `storeConversion`
  (`ingest.ts`), which every conversion runs, and in the job `knowledge.pictures` (`pictures/apply.ts`), which converts the
  file again for it. The bytes of a picture come out of the stored file each time (`KnowledgeExtractor.picture`, in the
  converter process or by the extract service's `POST /v1/picture`; `file-readers/picture-bytes.ts`), and are kept nowhere.
  The agent may look only while the organisation allows it (`orgs.describePictures`, `settings.specs.describePictures`).
- **Web pages and Confluence pages** (`file-readers/html.ts`, DRD-4) are parsed by domino, turndown's HTML parser
  (`file-readers/html-dom.ts`), changed as a tree and written by `file-readers/html-markdown.ts` with the tables of a Word file.
  `convertHtml(html)` also reads Confluence's storage format, so a connected source gives it a page's body as it is
  (`file-readers/confluence.ts`). Struck-through text is marked and counted (`struck_text`); parts with `hidden`,
  `aria-hidden="true"` or an inline `display: none` are left out and counted (`hidden_text`); a macro without content in the
  page is named in its place and in the note (`macros`). `file-readers/markdown-writer.ts` writes the Markdown with turndown's
  rules in one pass, because turndown needs half a minute for a page of 5 MB; a test compares both. Nothing is fetched
  (`__tests__/converters/no-network.ts` runs the converter without a way out).
- **Text and CSV files** (DRD-10). `file-readers/encoding.ts` decodes the bytes of every text type: a byte order mark, valid
  UTF-8, a page's own `<meta charset>`, then `chardet` with rules of ours for Central European languages and for short
  lists of Chinese, Japanese and Korean names; what was guessed is named in the note `encoding_guessed`. Bytes that are no
  text fail with `convert_error`. `file-readers/csv.ts` finds the separator and writes the rows with `file-readers/table-text.ts`,
  which writes the tables of a workbook too, up to the same `MAX_FILLED_CELLS` (`cells_left_out`). The web app's preview
  decodes a page or a Markdown file by its report (`KnowledgePreview.tsx`).
- **Reading files again** (`reconvert.ts`, `knowledge.reconvert`, DRD-1). After `KNOWLEDGE_CONVERTER_VERSION` went up,
  `bun run admin knowledge reconvert --org <slug> | --all [--yes]` prints how many `ready` files an older converter read
  and queues the job in each organisation. A run takes 50 files, in the conversion places of `knowledge.ingest`, and
  queues the next while files are left. A file's chunks and report are replaced in one transaction, so it is `ready` and
  searchable all the time; one that changed meanwhile is left alone; one that now fails or is refused keeps its text and
  gets the note `reconvert_failed`. A converter that does not answer, or an extract service older than the API, changes
  nothing and makes the job wait ([runbook](../../docs/runbooks/specs-knowledge.md#reading-files-again-after-the-converter-improved)).
- **Languages** (LNG-2, `languages.ts`, `src/text-search/`). Ingest and the index of a note tell each chunk's language and
  store its words in it (`search_configs`, `search_words`, migration `0160_search_languages.sql`; see [Search](#search)).
  A file gives `languages` (found) and `language` (chosen, null for none); `PATCH /knowledge/:fileId` `{ language }`
  (`knowledge.write`, audit `specs.knowledge.file_language_set`) stores the choice and queues `knowledge.language`, which
  reads the chunks again and changes only those that differ. A later version keeps the choice.
- **Personal data** (`personal-data/`, DSI-6, migrations `0168_knowledge_personal_data.sql` and `0169`). The converter
  also answers what `scanFile` finds in the file's own bytes (`file.ts`; `markup.ts` for Word, PowerPoint and HTML,
  `workbook.ts` for Excel, both without a tree, so what is not hidden keeps its bytes; `zip.ts` piece by piece), and the
  ingest joins it with what the converted text holds. `judgePersonalData` (`policy.ts`) turns the findings, the
  organisation's rules (`organizations.settings`, `specs.personalData`) and a person's decision into one verdict for every
  way in: store, hide, hold or refuse. `held` files answer 409 (`reason: 'held'`) to downloads and previews, and are in no
  search. The three session-only routes `specs.knowledge.personalData.get|examples|decide` serve the dialog; the examples are
  covered in the converter's process and stored nowhere. Hiding runs in the converter too, the new file is scanned again,
  takes the object's place and the old object is purged after the commit. Texts that come whole (`texts.ts`) are judged
  before anything is stored: `checkText` for notes (422 `personal_data_found`, `personal_data_refused`), `enforceText`
  for comments and questions, `refusePersonalData` for the MCP tools. Jobs (`jobs.ts`): `knowledge.personal_data_sweep` and
  `knowledge.personal_data_review`. The kill switch `specs.personal_data` stops the looking. Audit:
  `specs.knowledge.personal_data_found|decided|expired`, `org.personal_data_policy_changed`; no value is logged, audited
  or counted in a metric. `__tests__/fixtures/make-personal-data.py` writes the made-up Office files of the tests. People
  read [docs/specs/personal-data.md](../../docs/specs/personal-data.md).
- **Search** (`retrieve.ts`). PostgreSQL full text (`websearch_to_tsquery`, `ts_rank_cd`) over the chunks the viewer
  may read, checked before the query; at most 2 hits per file; snippets show of a table the rows that were asked for (`snippet.ts`) and pass `redactSecretsInText`. The REST search,
  the MCP tools and the agent jobs use it (`knowledge_search_seconds{route}`). The query runs in the
  `knowledge_search_languages` function (migration `0160_search_languages.sql`, after `0072_knowledge_search.sql`),
  `security definer`, because under row-level security PostgreSQL cannot use the GIN indexes for `@@` (it is not
  leakproof) and reads every chunk of the organisation; the function applies org_isolation's condition (`org_id = app.org_id`) to every row itself.
  `scripts/knowledge-bench.ts` over 50,000 chunks: p50 9 ms, p95 87 ms on 4 cores (about 130 ms p50 without it).
- **Agents.** SAG-01's draft and refine jobs quote up to 5 passages (`agent-context.ts`, files linked to the document
  first, each with its file's id) and keep the versions in `agent_jobs.knowledge_used`, and read whole files through the
  same MCP tools since KB-1.2; the MCP tools `search_knowledge` and
  `read_knowledge_file` (`text.ts`) read as the token's person, and `view_knowledge_image`
  (`mcp/tools/view-knowledge-image.ts`, KB-1) answers an image's current version as MCP image content (the kill switch
  `specs.knowledge_images` off, a version not stored, or over 3.75 MB or 8,000 pixels: the facts only, `shown: false`
  and `notShown`); a work item's brief lists its linked files under "Reference files" (`links.ts`).
- **Preview** (KB-1.3, `GET /knowledge/:fileId/versions/:version/preview`, `specs.knowledge.preview`, session only,
  `knowledge.read`, the downloads' rate limit, no audit row). Object storage takes no reads from browsers (its CORS
  allows PUT only), so the web app's inline preview reads a version's bytes through this route: `previewObject` in
  `files.ts` finds the version's object and the type it was uploaded as, and the route streams the object as
  `application/octet-stream` (never the file's own type, so a browser never draws or runs it), with
  `X-Content-Type-Options: nosniff`, `Cache-Control: private, no-store` and the name as an attachment. Only PDF,
  images, Markdown and HTML have a preview (`knowledgePreviewKind`; anything else 415 `unsupported_media_type`), up
  to 20 MiB (`KNOWLEDGE_PREVIEW_MAX_BYTES`: 413 `payload_too_large` with `details.maxBytes`). A deleted file or a
  version it no longer has answers 404, an object not stored yet 409. The kill switch `specs.knowledge_previews`
  (default on) answers 403 `feature_disabled`; downloads are untouched. The web app draws PDF with pdf.js, an image
  from a `blob:` address, Markdown as elements and HTML in WEB-13's isolated frame on the frames origin
  ([docs/specs/knowledge.md](../../docs/specs/knowledge.md#previews)).
- **Notes in the editor** (KB-3, `documents.ts`, migrations `0105_knowledge_documents.sql` and
  `0106_knowledge_documents_indexes.sql`). A note's text is a spec document of kind `knowledge`
  (`knowledge_files.document_id`), edited, commented on, suggested in and versioned through SPC-02 to SPC-06's
  document routes and its live room, with the rights of its project: a project's note lives in the project; an
  organisation's note in the organisation's knowledge project (`spec_projects.kind` `org_knowledge`, one per
  organisation, made with its first note by `specs/org-knowledge-project.ts`), which gives only
  `ORG_KNOWLEDGE_ACTIONS` (`specs/authz.ts`: every member reads, Owners and Admins write) and that no project route,
  list, count, limit or search reaches (404; its `KB…` key is given up to a project that asks for it). **New note**
  makes the document in the same transaction (version `auto`, audit `specs.knowledge.note_document_created`), while
  the kill switch `specs.knowledge_documents` (default on) is on; a note's name that has a document answers 409
  `name_taken` with `details.fileId`. `POST /knowledge/:fileId/document` (`specs.knowledge.document`, `knowledge.read`,
  the changes' rate limit, `Idempotency-Key`) answers the note's `KnowledgeNoteDocument`, and makes the document of a
  note written before KB-3 first: the current version's bytes unchanged (NUL left out), one version `import`, audit
  `migrated: true`, the file row locked and read again so concurrent opens make one; 409 `conflict` with
  `details.reason` `not_a_note`, `not_stored`, `too_large` or `changed`; 403 `feature_disabled` while the switch is
  off. `GET /documents/:documentId/knowledge-note` (`specs.knowledge.note`, `specs.document.read`) answers the note of
  a knowledge document (404 for another document). Each revision the room stores, and each new document, queues
  `knowledge.document_index` `{ fileId }` (`queue.ts`: one per `INDEX_BUCKET_MS`, 5 s of the database's clock, run at
  the bucket's end; 3 attempts), which secret-checks the document's Markdown (`refused`, one `file_refused` audit row
  per new finding) or replaces the note's chunks with it (`ready`); it waits like ingest while `specs.knowledge` is
  off, and ingest leaves a note with a document alone. Knowledge documents stay out of SPC-14's index, DOC-4's mention
  targets, WI-3's Context and the chats' prompt documents (`search_knowledge` and `read_knowledge_file` find them), and
  hold no pasted images. Rename sets the document's title (200 characters), a move answers 409 `note_is_document`,
  delete deletes the document (soft; SPC-01's purge). Comment emails link to `/o/<slug>/specs/knowledge/<documentId>`.
- **Folders** (KB-2, `folders.ts`, migration `0136_knowledge_folders.sql`). `knowledge_folders` holds a place's
  folders (a project's, or the organisation's own with `project_id` null): `parent_id` (null at the top), `name` (1 to
  100 characters, unique among its siblings whatever the case), at most 5 levels (`KNOWLEDGE_FOLDER_MAX_DEPTH`) and
  500 a place (`KNOWLEDGE_FOLDERS_PER_PLACE`); `knowledge_files.folder_id` is the folder a file is in (set null when a
  folder is deleted). Routes: `GET`/`POST /knowledge-folders` (the organisation's own) and
  `/spec-projects/:projectId/knowledge-folders` (`specs.knowledge.{org,project}.folders.{list,create}`; a create is
  201 with `Idempotency-Key`), `PATCH /knowledge-folders/:folderId` `{ name?, parentId? }` (rename or move, with what
  it holds; `specs.knowledge.folders.update`) and `DELETE /knowledge-folders/:folderId` (204;
  `specs.knowledge.folders.delete`). Reading needs `knowledge.read`, changing `knowledge.manage`, as for files; the
  changes have the files' rate limit. A file is filed with `folderId` on the upload, the note or
  `PATCH /knowledge/:fileId` (null takes it out; a move to another place takes it out unless a folder there is given);
  `GET …/knowledge?folderId=<id>|none` lists one folder, `?kind=note` the pages alone (`file`: what is not one). Refusals: 404 with `details.field` (`parentId`, `folderId`)
  for a folder not of the place, 409 `name_taken` (`details.field` `name`), 409 `tree_invalid` (`details.reason`
  `cycle`, or `too_deep` with `max`), 409 `folder_not_empty` (`details.files`, `details.folders`) for a delete, 422
  `limit_reached` (`knowledge_folders`). Every change takes the organisation's knowledge lock, so two at once cannot
  make a cycle, a sixth level or a 501st folder. A project folder's change is a `spec_activity` row through
  `recordSpecsEvent` (object type `knowledge_folder`; a file's `specs.knowledge.file_filed`), so the project's open
  pages refresh; an organisation folder's is an audit row. Audit: `specs.knowledge.folder_created`,
  `folder_renamed`, `folder_moved`, `folder_deleted`, `file_filed` (ids only, never a name). The kill switch
  `specs.knowledge_folders` (default on) answers 403 `feature_disabled` on the four change routes and on filing into a
  folder; listing and taking a file out still work. Search hits and the MCP tools carry `folderPath` (`folderPaths`, a
  recursive CTE); `list_knowledge_folders` (`mcp/tools/list-knowledge-folders.ts`) lists a place's folders and files
  for agents, and the chat's `propose_move` takes `knowledgeFile` or `knowledgeFolder` (applied through `updateFile`
  and `updateFolder` once a person confirms).
- **Sources** (SRC-1, `sources.ts`, migrations `0152_knowledge_sources.sql` and `0153_knowledge_sources_index.sql`). A
  script pushes documents with an API token ([knowledge-sources.md](../../docs/specs/knowledge-sources.md)).
  `knowledge_sources` holds a place's sources (`kind` `api`: pushed by a script; another kind is a connection's, and
  every change of it here answers 409 `source_managed`), at most 50 a place, one name each in any case.
  `knowledge_files` keeps `source_id`, `external_id` (the original's id, unique in its source), `source_url` (`https`
  only) and `source_state` (`current`, `withdrawn`); `knowledge_versions` keeps `source_version` and
  `source_modified_at`. Deleting a file or its source clears the file's.
  - *Tokens*: every knowledge route but the preview, a note's document and the links takes a token with
    `knowledge:read` (reads, search, download) or `knowledge:write` (changes, and the lists a push needs). A service
    token has its own role and no person's project roles (`KnowledgeCaller` in `authz.ts`). Audit rows and activity
    events of a token's change name the token (`changeActor`, `changeAuditActor` in `files.ts`).
  - *Push* (`pushFiles`): the upload routes with `source: { sourceId, externalId, url?, version?, modifiedAt? }` on every
    file. The file is found by its id at the source: a new name renames it, `folderPath` files it (missing folders are
    made; the parts past the fifth level become one name), other bytes add a version. The bytes it has answer
    `unchanged: true` and no upload; an upload that never came gets a new address for the same version
    (`ObjectsService.renewUpload`). A name another file has is numbered (`policy (2).pdf`). What did not change is not
    written: a second run leaves no row. The answer's `files` follow the request; `uploads` only those to send, each
    completed with `POST /knowledge/:fileId/versions/:version/complete` (`specs.knowledge.completeUpload`).
  - *Full run*: `POST /knowledge-sources/:sourceId/seen` `{ externalIds }` (at most 10,000) marks the source's files that
    are not named `withdrawn` and the named ones `current`; nothing is deleted. `DELETE
    /knowledge-sources/:sourceId/files?externalId=` deletes one.
  - *By hand*: a rename, a move to another place and an upload under the name of a file with a source answer 409
    `conflict` (`details.reason` `file_has_source`); filing, an image's description, retry and delete work.
  - *Limits*: 600 files an hour a source, counted on its row in the push's transaction (429 with `Retry-After`); 240
    uploads an hour with a token (120 in a minute), 60 for a person in the app (`callers: 'session'` on a rate limit rule).
  - *Routes*: `specs.knowledge.{org,project}.sources.{list,create}`, `specs.knowledge.sources.{update,delete,seen,deleteFile}`.
    Kill switch `specs.knowledge_sources` (default on): making, renaming and checking a source, and pushes, answer 403
    `feature_disabled`. Audit: `specs.knowledge.source_created`, `source_renamed`, `source_checked` (counts, only when a
    file changed), `source_deleted`. Tests: `__tests__/knowledge-sources.integration.ts`.
  - *Agents and search* (`origins.ts`): a search hit, `search_knowledge` and `read_knowledge_file` carry `sourceName`,
    `sourceUrl` and `sourceState`; the prompts of jobs and chats say the same in one line inside the file's data tag
    (`knowledgeOriginLine` in `packages/spec-model/src/agent-jobs.ts`). An address the secret redaction changes is left
    out of all of them. The guide's two scripts are run as printed by `__tests__/knowledge-sources-guide.integration.ts`.
- **Connections to document systems** (SRC-2, and to Jira JSY-1, `connections/`, migrations `0181_knowledge_connections.sql` and
  `0182_knowledge_connections_index.sql`, [ADR 0023](../../docs/adr/0023-document-system-app-registrations.md)). With
  a registration of the customer's own, the organisation reads chosen sites of SharePoint Online, shared drives of Google,
  pages of Notion (both SRC-12) or spaces of Confluence, threads of Slack or Microsoft Teams (SRC-13), and tickets of its Jira ([Tickets from Jira](#tickets-from-jira)); what only its own
  network reaches comes through a relay (SRC-10, below).
  - *A connection* (`knowledge_connections`, `store.ts`): `kind` (`sharepoint`, `google_drive`, `notion`, `confluence_cloud`,
    `confluence_datacenter`, `relay`, `jira_cloud`, `jira_datacenter`, `azure_devops`, `figma`), a name (one in any case), `config` (tenant or address, app id,
    chosen places) and the credential, encrypted with the organisation's key under `{ label: 'knowledge-connection', id }`. No route answers it;
    only `credentialOf` reads the column. `state` is `ok`, `failing` (`last_error_code` says why) or `paused`; `expired`
    follows from the end date. A connection's tenant and address never change.
  - *Calls* (`session.ts`): `openSession(...).request(path)` signs in (client secret or certificate at Entra ID; a
    statement signed with a service account's key at Google; a token at Notion, at Atlassian's gateway or the customer's own address), names our version in `User-Agent` and nothing about
    the customer, and goes through `safeFetch` with the hosts of the kind (`mayCall` in `kinds.ts`); private addresses
    are refused. What fails is a `ConnectionProblem` with a word of `KNOWLEDGE_CONNECTION_PROBLEMS` and our own sentence.
  - *A connector* gets a session with `openConnection(deps, orgId, connectionId, signal)` and tells what a run came to
    with `noteConnection` (both in `service.ts`). `knowledge_sources.connection_id` says which connection a source uses,
    and `knowledge_sources.settings` what of it (each connector checks its own form). `openSourceConnection` in
    `connectors/connection-reader.ts` does both for a connector, and turns a `ConnectionProblem` into the
    `ConnectorError` the sync knows. A request with `stream: true` gives a file's bytes as they come.
  - *Rules* (`service.ts`): a connection and a new credential are tried before they are stored (`check.ts`: sign in, then
    one item of each place); a refusal answers 400 `validation_failed` with `details[0].path`, `message` and `reason`. A
    new credential must read what the old one read.
  - *What is missing and what is too much* (`check.ts`): `KNOWLEDGE_CONNECTION_RIGHTS` (`packages/platform-client`,
    `schemas/knowledge-connections.ts`) is the one list of what we ask an administrator for. Microsoft's token names the
    app's permissions (`session.granted()`); Atlassian's does not, so each scope gets one small call. A write that must
    fail finds a role or an account that could do more: an upload that is asked for and cancelled, a page without a title.
    An app or token that could write is stored only with `acceptExcessRights`; without it 409 `conflict` with
    `details: { reason: 'excess_rights', rights, places }`. The answer keeps saying it: `missingRights`, `excessRights` and
    `places[].writable`. Google says itself what an account may do in a drive (`capabilities`), so nothing is tried there. Notion says a token's capabilities to nobody: a page that is made, and one that is
    changed, under an address where none is, answer 403 without the capability and 404 with it. A Confluence token without a scope is refused with `details[0].rights`: its scopes never change.
  - *The page and the guides*: **Settings, Connections** in `apps/web` (`settings/pages/ConnectionsPage.tsx`, its rules in
    `connection-model.ts`). The form links the guide for the customer's administrator, `docs/specs/connect-sharepoint.md`,
    `connect-google-drive.md`, `connect-notion.md`, `connect-slack.md`, `connect-confluence.md` or `connect-jira.md`, which the app shows without an account at `/guides/<name>` (`src/guides`, read by
    `build/guides.ts`). **A call that needs another right adds it to the list, to the guide's table and to `RIGHT_KEYS`**;
    `apps/web/src/guides/__tests__/guides.test.ts` fails until all three have it.
  - *Pausing and removing*: pausing ends the open syncs of its sources (`connection_paused`).
    Removing deletes the row with its credential at once; `copies=keep` leaves the files and marks the source
    `disconnected`, `copies=delete` queues `knowledge.source_remove` (`removal.ts`), which deletes them 50 at a time.
  - *Choosing a place* (SRC-4.2, `choose.ts`; behind the rollout flag `specs.knowledge_connected_sources`, off). A kind
    whose documents a person can choose has a `SourcePicker` (`picker.ts`), registered in `connectors/registry.ts`:
    Confluence (`connectors/confluence-picker.ts`) and the systems whose places are opened from the top down (`connectors/folder-picker.ts`): SharePoint (SRC-3.2: the sites of
    the connection, their libraries and folders, and SRC-14 its lists and pages) and Google Drive (SRC-12: the shared drives of the
    account and their folders) and Notion (SRC-12: the shared pages, what is in them, and its search by title). What differs between them is each connector's `PlaceRules`. `find` answers one part of a list of spaces, of pages in one, or of what is
    in a site, library or folder, with the document system's own cursor (never a path or an address), and says of a place that
    cannot be chosen why (`KNOWLEDGE_PLACE_REASONS`). `choose` looks the choice up once more and answers what the source shall read; what
    it reads is never only what the client said. `KNOWLEDGE_CHOOSABLE_KINDS` tells the page which kinds have a picker.
    - Counting stores a source in the state `preview`, which `listSources` leaves out for everybody but Owners and Admins.
      Its first run lists and stops in the state `counted`. `previewOf` answers the numbers by type and by reason, and the
      limit they are over (`sync-preview.ts`); each original that was listed is in exactly one of them. `startCounted` (`sync.ts`) lets the same
      run copy what it listed. A count that nobody started is deleted after 24 hours.
    - *What is left out* (SRC-3.2, only of a library, a shared drive or a folder; `filterable` on the source): `filters` with types, a largest size, a day of the last change and folders.
      `recount` counts a source in use with other filters, beside the ones in force (`knowledge_sync_runs.filters`, `0229_knowledge_source_preview.sql`), which it keeps
      until `start`; `discard` drops the count. While one is open nothing of the source is synced. `start` names the numbers the
      person read (`countId`; 409 `count_changed` for others), so what was counted is what is copied.
    - *Limits* are looked at before the first copy, with what the source holds already: a count over one cannot be started (422
      `limit_reached`, `details.limit`: `knowledge_source_files` or `knowledge_source_bytes`; over the plan's storage it is refused
      as an upload is), and a later run ends as `source_max_files` or `source_max_bytes` before it copies.
    - *A site without access* is in the list with `no_access`. `findPlace` looks a site up by its address, names the right the app
      lacks (`missingRights`), and adds a site that can be read to the places of the connection.
    - One choice is one source in a place (409 `source_exists`); counting it again replaces a count nobody started.
    - Removing one source: `specs.knowledge.sources.delete` with `copies=keep|delete`, for Owners and Admins, session only.
    - Routes: `specs.knowledgeConnections.{places,findPlace,createSource,choice,preview,recount,discard,start}`. Limits: 1,200
      requests for places and 60 counts an hour for an organisation; looking up an address counts as a check. Audit:
      `specs.knowledge.source_counted`, `source_created`, `source_filters_changed`, `source_removed`. What a
      person looked for, and names and titles, are in no log and no audit row.
    - Tests: `__tests__/confluence-picker.test.ts`, `__tests__/knowledge-choose.integration.ts`,
      `__tests__/knowledge-places.integration.ts` (SharePoint), and in the browser
      `apps/web/e2e/specs/specs-knowledge-connections.e2e.ts` and `specs-knowledge-sharepoint.e2e.ts`. In `apps/web`, the dialog is
      `specs/knowledge/ChoosePlaceDialog.tsx` with its rules in `choose-model.ts` and `filters-model.ts`.
  - *Routes*: `/api/v1/orgs/:orgId/knowledge-connections` (`specs.knowledgeConnections.{list,create,get,update,delete,check,setCredential,lookAfter,pause,resume}`),
    action `knowledge.connect` (Owners and Admins), session only. A project's Editor sees `connectionName` at a source.
    Limits: 20 connections, 50 places each, 20 tries and 60 checks an hour for an organisation. Kill switch
    `specs.knowledge_connections` (default on): the routes that call answer 403 `feature_disabled`; the list,
    pausing and removing go on. Audit: `specs.knowledge.connection_*`, `source_disconnected`, `source_removed`, with
    kinds, words and counts only.
  - *When its access ends* (SRC-9, `care.ts` and `access.ts`, migration `0305_knowledge_connection_access.sql`): `knowledge.connections_due`
    (hourly) queues `knowledge.connection_check` for each connection once a day and tells who looks after it and the Owners 30, 14, 7 and 1 day before
    the end and on the day (`knowledge.connection_ending`; the dedupe key has the end and the number of days, so each comes once).
    `access_ended_at` is set by a check or a run that is refused, never by one that got no answer, and cleared by a good one. For 7 days after
    it the files of rule `source` keep their readers (`keepsReaders`, asked by `readers/fresh.ts` and `closeUnchecked`), and hits, files, sources and the
    agent's lines carry `notCheckedSince`. Who looks after a connection is SGN-9's list (`handover_things`, kind `connection`), else who made it;
    `lookAfter` writes it. `config.ownAccount`: the credential is of a person's own account (Figma always; Atlassian's Cloud by its address;
    Jira Data Center when a member has the address that `/myself` answers, which is not stored). Kill switch `specs.knowledge_connection_care`.
    Tests: `__tests__/connection-care.test.ts`, `__tests__/knowledge-connection-care.integration.ts`.
  - *On a developer's machine* `KNOWLEDGE_CONNECTIONS_FAKE_URL` (refused outside development and test) sends the made-up
    hosts to the made-up document systems (`development.ts`,
    [local-stack.md](../../docs/cloud/local-stack.md)). Tests: `connections/connections.test.ts`,
    `__tests__/knowledge-connections.integration.ts`, and `apps/web/e2e/knowledge-connections.e2e.ts` in the browser.
- **Who reads a copied file** (SRC-6, `readers/`, migrations `0269_knowledge_readers.sql` and `0270_knowledge_readers_index.sql`,
  [ADR 0026](../../docs/adr/0026-who-may-read-a-copied-file.md)). The database checks it
  ([Who reads a copied file](../../docs/cloud/database.md#who-reads-a-copied-file)); this module says who the readers are.
  - *The rule of a source* (`rules.ts`; `knowledge_sources.readers_rule`): `source` (the default), `people` (1 to 500 members,
    checked), `everyone` (needs `confirmed: true`). A script's source has none and is open. A change writes every file of the
    source in one transaction and one audit row, `specs.knowledge.source_readers_set`, with the rule and a number.
  - *A file* (`store.ts`; `knowledge_files.access_state`): `open`, `mirrored` with a list, or `unknown` with a reason
    (`not_read_yet`, `source_gone`, `check_failed`, `access_ended`, and `CLOSED_REASONS` in `connectors/readers.ts`), which nobody reads. `accessOfNew` gives a new copy its state, `closeMirrored` closes the
    files of rule `source` when their connection goes. `readerList` finds or makes the list with the same readers; a list is never
    changed, and `dropUnusedLists` deletes one no file has.
  - *Folders* (`folders.ts`): one that a source made is hidden from who can read nothing in or below it.
  - *Stored objects* (`objects.ts`): the export of an organisation leaves out the bytes and the names of files that the person who
    asked may not open, and says how many.
  - *Asked at the source* (SRC-6.3, migrations `0298_knowledge_readers_checked.sql` and `0299_knowledge_readers_checked_index.sql`):
    a connector's `readers(files)` answers the layers of each file or why it is closed (`connectors/readers.ts`;
    `sharepoint-readers.ts` with the places of a library, list or page, `google-drive-readers.ts`, `confluence-readers.ts`). `reading.ts` stores it, with as of when
    (`access_checked_at`; a group's people are read once for all files and again after 45 minutes). It is asked by the sync with each
    copy, in the same transaction; by `daily.ts` for every file after 18 hours (`knowledge.readers_due`, every minute, takes the sources
    whose `readers_next_at` has come; `knowledge.readers` runs with a lease; closed with `check_failed` after 24 hours); and before
    an answer when it is older than 60 minutes (`fresh.ts`, `now.ts`): at most 20 files and 2 seconds, then the transaction runs again.
    What could not be asked is left out: `notChecked` at a search, 503 `unavailable` with `readers_not_checked` for one file. A search, a tool
    and an agent's prompt name the sources. `connections/check.ts` says of each place whether it tells the readers (`readers`: `all`,
    `people`, `none`) and `missingReaderRights`. Kill switch `specs.knowledge_source_permissions`: off, nobody is asked and the files of rule
    `source` close within the hour. **A database that does not come from `deps.db` never asks**: such a file is then not there.
  - *What each kind of permission does* (SRC-7, `connectors/reader-rules.ts`, migrations `0315_knowledge_reader_rules.sql` and
    `0316_knowledge_principals_everyone.sql`): a table with one row for each kind, which `docs/specs/knowledge-sources.md` has in the same words;
    `connectors/reader-rules.test.ts` compares both and tries every row at the made-up systems. **A kind without a row closes the file** and is
    counted (`knowledge.permission_kind_unknown`). Groups are read level by level, once for all files of a source (`readGroups`): 10 levels
    and 50,000 people at most, and a ring closes. The members of the company are the group `COMPANY`, asked for only with the right for it
    and with the switch `specs.knowledge_company_readers` (`switch.ts`); what is open without an account is the principal `EVERYONE`.
  - *Files nobody can read* (`closed.ts`): files with a reason, and files with a list that lets nobody of the organisation in (`nobody_here`,
    `nobody_chosen`), by source and reason. A source has 50,000 files and a list 50,000 people: it compares the members of the organisation
    with the lists once, not list by list.
  - *Routes*: `specs.knowledgeConnections.readers.{get,set}`, `.closedFiles` and `.unreadFiles`, for Owners and Admins, session only;
    `readers` at a source and at a file.
  - Tests: `__tests__/knowledge-access.integration.ts` asks every knowledge route, every tool and every other place as people who
    may not read the file. **A new route or tool fails it until it has an entry.** `__tests__/knowledge-readers.integration.ts` has the
    rules, groups and folders, `knowledge-source-readers.integration.ts` when a source is asked, `knowledge-source-readers-http.integration.ts`
    the way from the made-up SharePoint, Google Drive and Confluence to a person, `connectors/readers.test.ts` every kind of permission, and
    `scripts/__tests__/knowledge-file-readers.test.ts` lists the code that sees every file.
- **One source for several projects** (SRC-8, `shared/`, migration `0320_knowledge_shared_sources.sql`,
  [share-a-source.md](../../docs/specs/share-a-source.md) for people). A source of the organisation with `shared` is for the projects of
  `knowledge_source_projects`; its files are there once, without a project.
  - *Two questions* (`rule.ts`). *May the person read it?* The database answers, with the policy `shared_with`: a role on one of the
    projects, beside the source's own readers. *Does it count in this project?* A query answers, with `ofProject(tx, projectId)` for "the
    project's files and the organisation's" (**never `project_id is null` alone**), with `countsIn` for what rests on a file already, and
    with `filesInProject` or `readableKnowledgeFiles(…, { inProject })` for ids. Somebody with a role on two projects finds the file in the
    one it is shared with. By its id a file opens for who may read it, also for an agent of another project, as a file of a project does.
  - *Links* (`links.ts`, `../specs/work-items/context.ts`): `linksNotShared` gives those to a file that is not shared any more, with
    their id and day and nothing of the file.
  - *Who shares* (`store.ts`, `routes.ts`): Owners and Admins of the organisation, `specs.knowledgeShared.projects.{get,change}`, session
    only, up to 200 projects. 409 `conflict` with a `reason` for a script's source, a source of a project and one that is not started. Audit:
    `specs.knowledge.source_shared`. A new source takes `projects` when it is started (`connections/choose.ts`).
  - *Who asks*: an Admin of a project, `specs.knowledgeShared.{ask,dropAsk}`, 500 characters, one a project; the notification
    `specs.knowledge_source.asked` goes to the Owners and Admins once a day for a project, without the words.
  - Switch `specs.knowledge_shared_sources` (default on). Tests: `__tests__/knowledge-shared.integration.ts`; and
    `__tests__/knowledge-access.integration.ts` asks every route and tool once more about a source that is shared with another project.
    How long a search takes among 200 shared sources: `scripts/knowledge-bench.ts --readers 2000 --shared 200`.
- **Only the text and a link** (SRC-11, `originals.ts`, `source-originals.ts`, `source-files.ts`, migration
  `0321_knowledge_originals.sql`). An Admin chooses for a connected source whether its files are copied or stay there
  (`knowledge_sources.originals`), with the numbers of the count and at any time later.
  - *Nothing but text is stored*: such a version has no object but `original_ref`, the id of its original, with the SHA-256 and size of
    the bytes that were read. `readOriginal` is the one way to the bytes of a version, stored or not: it asks the connector, compares what
    came with the version we hold, hides personal data as the stored bytes had it hidden, and answers `OriginalAway` with a code when that fails.
    What was read stays in memory for 5 minutes (64 MB in an instance), so the sync's bytes are the conversion's.
  - *Files attached to an email* have `original_ref` `attached`: they are taken out of the email again.
  - *Download and preview* answer 409 `conflict` with `reason: at_source` and the original's address, never a redirect: a program that follows
    one would end on a sign-in page.
  - *Read again*: after a sync (`readAfterSync`) the files that the source did not give for their first reading, and up to 5,000 a day that
    an older converter read.
  - *Change*: `knowledge.let_originals_go` deletes the copies; back to copies the next full sync stores each original
    (`storeOriginal`), and converts none whose bytes are the same.
- **Sync of a connected source** (SRC-5, `sync.ts`, migrations `0170_knowledge_sync.sql`,
  `0171_knowledge_sync_indexes.sql`, `0192_knowledge_sync_waits.sql`, `0193_knowledge_sync_waits_index.sql` and
  `0208_knowledge_source_folders.sql`). The engine that keeps the files of a source of a connector's kind up to date.
  - *A connector* (`connectors/connector.ts`) implements two calls and is registered in `connectors/registry.ts` under
    its `kind`: `changes(marker)` answers one page (originals, those that are gone, the next marker, and whether more
    follow; a last page without a marker makes the next run a full one), and
    `read(item)` answers an original's bytes. It throws `ConnectorError` with a code: `not_found`, `too_large`,
    `unsupported_type`, `empty_file`, `not_published`, `being_edited`, `too_many_rows` and `blocked` for one original; `unauthorized`, `unavailable`,
    `throttled` (429 or 503, with the answer's `Retry-After` as it came), `marker_expired` (410) and `place_gone` (the chosen
    library or folder is not there any more) for the source. Its signal ends when the job does. An original may say who
    changed it (`modifiedBy`), that it must not be copied (`leftOut` with a code), and which other one it is attached to
    (`attachedTo`); the end of the run links their files (`knowledge_files.attached_to`). `places` and `choose` let a person
    choose what to connect. `__tests__/memory-connector.ts` is the smallest one.
  - *A run* (`knowledge_sync_runs`) is `full` (no marker yet, or asked for) or `changes`. `knowledge.sync_list` lists one
    page a job and stores its originals (`knowledge_sync_items`), the next marker and the next job in one transaction.
    `knowledge.sync_copy` then copies for 10 s a job, 4 originals of a source at a time and 20 in an instance; each file's
    version, conversion job and mark are one transaction. The end marks what is gone as `withdrawn`, and stores the
    marker on the source: a run that failed leaves the old one, and the next run lists again from there.
  - *One worker*: a source has one open run (a unique index), a run one next step (the job's payload names it), and every
    transaction checks that the run is still held by this job and attempt. A stop loses at most one page or the
    originals being read; a job that runs twice does nothing the second time.
  - *Unchanged*: an original of the version we hold is not read; other bytes make a version, the same bytes make none
    and no conversion. A page's originals whose digest (`knowledge_files.source_listed`) is known are done without a
    request.
  - *Folders by id* (SRC-3, `sync-tree.ts`): a connector gives an original its folders by name (`folderPath`), or the id of
    its folder (`parentId`) with the folders as lines of their own. The sync then keeps the tree
    (`knowledge_source_folders`), and the last step of the listing (`to_place`) gives each original its folders, 2,000 in a
    transaction; one outside `knowledge_sources.top_folder` does not belong to the source. A renamed, moved or removed
    folder names no file in it, so the run ends as `stopped` with `folders_changed`, and a `full` one starts in the same
    transaction; it reads no file again. A source with folders is listed in full once a week in any case.
  - *Filters* (`knowledge_sources.filters`): types, a largest size, a date since when it changed, and folders to leave
    out. What they leave out is counted with `filter_type`, `filter_size`, `filter_date` or `filter_folder`, and a copy of
    it that is here counts as withdrawn.
  - *Personal data* (DSI-6): copies are stored with `personal_data_ask` false. Bytes the policy refused are not read again
    while it would refuse them (`refusedStill` in `sources.ts`), and a copy whose values were hidden is compared by what the
    source sent (`sent_sha256`).
  - *Schedule*: `knowledge.sync_due` every minute starts the due sources (at most 500), each at its own minute of its
    interval (`nextSyncAt`: a hash of the id), and ends a run whose next step is two hours late. `beginSyncing` starts a
    new source at once. An original that failed is tried 3 times in a run and again by the next one; a run that ends
    before its turn gives it back (`giveBack`), because no list of what changed names it.
  - *Waiting*: after `throttled` no request goes to the source before `knowledge_sources.wait_until`: the time it named
    (seconds or a date, at most 7 days), or 30 seconds doubled each time in a row up to an hour. The job ends well and its
    next one has `runAt`, so waiting costs no attempt. Files that were asked for before the answer came are finished. A run
    that only waited for 8 hours fails with `throttled`.
  - *Starting again*: after `marker_expired` the run ends as `stopped`, the marker is cleared, and a `full` run starts in the
    same transaction. It compares by the original's id, so unchanged files are not read again. A `full` run that gets it
    fails.
  - *Asking before a mass withdrawal* (`sync-withdrawal.ts`): when a run would mark more than 20 % of the source's files,
    and at least 50, it marks none, sets `knowledge_files.source_missing` to `asked`, and ends as `stopped` with
    `mass_withdrawal`, which counts as a good sync. The question has an id that changes with its files. An answer
    (`knowledge.decide`: Owners and Admins) marks them as withdrawn or sets `kept`, which is not asked about again; a file
    that the source names again leaves the question.
  - *Health* (`sync-health.ts`): `failed_runs` counts failed runs in a row. The third one sends
    `specs.knowledge_source.failing` to the organisation's Owners and Admins; a question sends
    `specs.knowledge_source.withdrawal` to everyone who may answer. `knowledge_sync_late_seconds` is how late the worst
    source is, every minute; `knowledge_sync_items_total`, `_bytes_total`, `_waits_total` and `_runs_total` have no label
    that names anything. Runbook: [knowledge-sync.md](../../docs/runbooks/knowledge-sync.md).
  - *Fairness*: listing and copying share half of a worker's places (`places` of a job kind, `jobs/worker.ts`); copying
    waits while 20 files of the source wait for their conversion; `knowledge.ingest_synced` converts them after every
    waiting upload.
  - *Routes*: `POST /knowledge-sources/:sourceId/sync` (`specs.knowledge.sources.sync`, **Sync now**: at most every 5
    minutes, 429 with `Retry-After`; while a run is open it answers that one) and `syncEveryMinutes` (15 to 1440) of
    `PATCH /knowledge-sources/:sourceId`; both `knowledge.manage`. 409 `conflict` with `details.reason`
    `source_not_synced` (a script's source) or `source_paused`. A source's `sync` in every answer says how often, when
    next, when last, and the open or last run with its counts; also until when the source asked us to wait, failed runs in a
    row, how many originals were not copied, and the open question. `GET …/not-copied` lists those originals with their
    reason (`knowledge.manage`); `POST …/retry` (**Try the failed ones again**) also takes what was left out, and shares
    the 5 minutes of Sync now; `POST …/withdrawal` answers the question, with a session only (409 `withdrawal_answered`,
    `withdrawal_changed`).
  - *Limits*: 50,000 files and 20 GiB a source (`KNOWLEDGE_SOURCE_MAX_FILES`, `KNOWLEDGE_SOURCE_MAX_BYTES`), apart from
    the limits of files that people add; looked at before a run copies. Kill switch `specs.knowledge_sync` (default on). Audit and activity: one
    `specs.knowledge.source_synced` for a run that changed something and `source_withdrawal_asked` for one that asks, by
    the system, with counts; `source_sync_asked`, `source_sync_set` and `source_withdrawal_answered` for a person. Log
    events `knowledge.sync_*` with ids, counts and codes. Tests:
    `__tests__/knowledge-sync.integration.ts`, `__tests__/knowledge-sync-waits.integration.ts`,
    `__tests__/knowledge-sync-folders.integration.ts`, `__tests__/knowledge-sync-graph.integration.ts` (the made-up
    Microsoft of `test/fakes/`), `__tests__/sync-rules.test.ts`, `__tests__/sync-tree.test.ts`.
  - *Load test*: `TEST_DATABASE_URL=… bun apps/platform-api/test/load/knowledge-sync.ts --files 200000`, a first sync whose
    worker is killed three times. 22 December 2026, 4 vCPU with everything on one machine: 200,000 small files in 20.5
    minutes (2 of them a wait the source asked for), the last tenth as quick as the others, 10 files read twice and none
    stored twice; the worker at most 252 MiB, the database 22 to 576 MiB. After a 410: 2 minutes, no file read.
- **SharePoint and OneDrive for work as a source** (SRC-3, `connectors/sharepoint.ts`). One document library, or one folder
  of it. `settings` is `{ siteId, driveId, rootId }`; the chosen folder is `top_folder`.
  - *What changed* is the library's `delta` in pages of 200. Microsoft documents it for a whole library only, so a source
    of one folder reads the library's list too, and what is outside stays there. The marker is the address that Graph gave,
    and only one of Graph is ever followed.
  - *Which version*: the last published one of a library with drafts (`2.0` while `2.3` is worked on), read from the file's
    list of versions. A file that was never published is `not_published`. A file's version is the hash of its content, so a
    new name reads nothing again.
  - *Not copied*: notebooks of OneNote, shortcuts to another library, and every type we do not read; each is named with its
    reason.
  - *A 403* makes the connection look at its sites again (`lookAgain`), so that its card names the closed one. When the site
    is still open, the one file is `blocked`, and the run goes on. A site that was taken from the connection is not read,
    whatever the app may still open.
  - *Bytes* come as a stream from the site's own host, whose address carries its right; our token is not sent there.
  - *Choosing*: `places` answers the connection's sites, a site's libraries and a library's folders. The ids went through a
    browser, so each is checked against the connection before anything is asked with it. Tests:
    `__tests__/knowledge-sharepoint.integration.ts`, `__tests__/sharepoint-lines.test.ts`.
- **SharePoint lists and site pages as a source** (SRC-14; the same connector: `open` picks the reader by the source's `settings`,
  `{ siteId, listId }` or `{ siteId, pages: true }`). `connectors/graph-calls.ts` has what the readers share.
  - *A list* (`sharepoint-lists.ts`, its text in `sharepoint-list-text.ts`) is one Markdown table, or one for each 2,000 row IDs. A run
    asks the list's own `delta` first; without an answer in it nothing else is read. With one, all rows are listed by ID and ETag,
    and a file has another version when one of its rows or a column has: many changed rows are one version. The marker holds Graph's
    address, a digest of the columns and the parts. Reading a file reads all rows once for the job. More than 20,000 rows:
    `too_many_rows`, and a copy that is here stays.
  - *Pages* (`sharepoint-pages.ts`) have no list of changes: each run lists them all, and reads the ones with another version. Graph gives a
    page as it is now, drafts included, so one that is being edited is `being_edited` and keeps its copy. The text web parts
    become one HTML file for the reader of DRD-4; any other web part is named in it.
  - *What Graph does not have* (looked up on 23 December 2026): a list's views, and OneNote for an app without a person
    (<https://learn.microsoft.com/en-us/graph/integrate-with-onenote>), so OneNote is not offered.
  - *A right that is missing* hides the lists or the pages of a site, and never the libraries. Tests:
    `__tests__/knowledge-sharepoint-lists.integration.ts`, `__tests__/sharepoint-list-text.test.ts`, `__tests__/sharepoint-pages.test.ts`.
- **Google Drive as a source** (SRC-12, `connectors/google-drive.ts`). One shared drive, or one folder of it. `settings` is
  `{ driveId }`; the chosen folder is `top_folder`. My Drive of single people is not read, and comments are read only as part of an
  exported Doc, Sheet or Slides.
  - *The connection* has a service account's key file. We keep its address, the number of the key and the private key, and nothing
    else of the file: the address for tokens is ours and never the file's. Its places are not typed in. `drives.list` tells them at
    each check (`connections/google-drives.ts`), the first 50 are kept for the card, and the choice asks Google anew.
  - *What changed* is `changes.list` of the drive, from the place that `changes.getStartPageToken` gave before the first `files.list`
    began. A folder that the source does not know and that is named now can bring files that no change names (it came from another
    drive, out of the bin, or was opened to us): everything is listed once more then. A list with `incompleteSearch` is not
    believed, so nothing counts as gone after it.
  - *Which version*: the digest of the bytes; for Docs, Sheets and Slides, which have none, the time of the last change.
  - *Docs, Sheets and Slides* come through `files.export` as Office files and take the way of DRD-2 and DRD-3. Google writes 10 MB
    at most: a larger one is `export_too_large`. Drive names no size that would tell it before, so the count says that the size
    is not known, and the reason stands at the file after the first sync.
  - *A drive that keeps its viewers from downloading* (`capabilities.canDownload`) has no file for us and counts as closed. A
    folder with limited access is seen and cannot be opened: what is in it is gone for the source.
  - *Waiting*: 429, and 403 with a word about the rate (`rateLimitExceeded`, `userRateLimitExceeded`).
  - *Who may read a file* (`connectors/google-drive-readers.ts`, [ADR 0026](../../docs/adr/0026-who-may-read-a-copied-file.md)): `permissions.list`
    of the file, which has what comes from the drive and the folders above, so one layer. Google tells it to a Contributor and stronger;
    a Viewer gets `no_right`. The members of a group and the users of a domain come from the Directory API (`signedFor: 'members'` and
    `'users'` of the session, each with a token of its own scope) for an account with the admin role for it. Refused there is `rights_missing` and no
    problem of the connection. Several domains are several companies: `companyNamed(domain)` beside `COMPANY`.
  - Tests: `connections/connections-google.test.ts`, `connectors/readers.test.ts`, `connectors/reader-rules.test.ts`,
    `__tests__/knowledge-google-drive.integration.ts` and `__tests__/knowledge-source-readers-http.integration.ts`, on the made-up Google of
    `test/fakes/fake-google-drive.ts`. No test ran against a real Google Workspace yet (#1104).
- **Notion as a source** (SRC-12, `connectors/notion.ts`). One page with everything below it, or one database. `settings` is
  `{ kind, id }`. Comments, uploaded files and pictures are not read.
  - *The connection* has the token of an internal connection. A person's own token is refused (`personal_token`): it opens what that
    person can open. Notion has no list of what is shared, so `connections/notion-pages.ts` works the places at the top out of its search:
    from each page it finds up to the last one that the connection sees.
  - *Who reads it*: Notion's API tells no readers of a page, so the rule `source` is refused with 409 `readers_not_told`
    (`readers/rules.ts`), and the web app does not offer it: a source of Notion always has a rule that a person chose.
  - *Listing*: Notion has no list of a page's sub-pages or of what changed. Each run goes from the chosen page down
    and keeps what it saw in `knowledge_source_nodes` (`asked_in`, `0287_knowledge_nodes_asked.sql`: which pages this listing asked for already).
    A page's sub-pages are in its text. The rows of a database come 100 at a time with the time of their last edit, and one that did not
    change is not asked for again.
  - *Which version*: a page's is the digest of its text without the signed addresses in it; a row's is the time of its last edit, which Notion cuts
    to the minute, with the digest of its values. An edit that is younger than two minutes gets a version that no later listing repeats.
  - *What it becomes*: `notion-markdown.ts` turns Notion's own Markdown into plain Markdown, `notion-values.ts` a database into a table, and the values of
    a row into the top of its file. More than 2,000 rows make several tables, and more than 20,000 are `too_many_rows`. What
    is not copied is named in the text.
  - *Waiting*: 429 and 529 with `retry-after`; four calls at a time.
  - Tests: `connections/connections-notion.test.ts`, `connectors/notion-markdown.test.ts`, `connectors/notion-values.test.ts` and
    `__tests__/knowledge-notion.integration.ts`, on the made-up Notion of `test/fakes/fake-notion.ts`. No test ran against a real workspace yet (#1104).
- **What a relay reads, as a source** (SRC-10, `connectors/relay.ts`, `src/relay/`, migration `0338_relays.sql`,
  [ADR 0031](../../docs/adr/0031-relay-inside-the-company-network.md)). A connection of the kind `relay` has no address and no credential: it has a row
  of `relays`. `settings` is `{ ref, system }`: the relay's own word for the source, and which system is behind it. The program is `apps/relay`.
  - *Pairing* (`service.ts`): `specs.knowledgeConnections.pairingCode` makes a code and keeps its SHA-256; `relay.pair` takes the code with an
    Ed25519 key, once. Another relay that uses a newer code takes the place of the first. Requests are signed over their method, path, time, a number
    used once and the digest of the body (`signatures.ts`, headers `x-relay-*`), and the digest is checked against what came before
    anything of it is used. 401 says why (`RELAY_SIGN_IN_PROBLEMS`); with `clock` our time, which the relay goes by from then on.
  - *An order* is a row of `relay_orders`, encrypted: `list`, `read` or `readers`, one for each call of a `SourceReader`. `ask()` writes it and waits; the
    relay's `relay.work` takes up to 8 at once and is held open for 25 seconds. `signals.ts` wakes both sides across processes (`NOTIFY`,
    with an id and nothing else), and both look every second anyway. An order belongs to a relay for 90 seconds after each word of it, and is then given again. While nothing is heard
    of the relay for 2 minutes the caller gets `throttled`, so the run waits and goes on later (SRC-5).
  - *An original* comes to `relay.file` as a stream, into an object of the class `relay_file` (deleted when it was read, after a day at the latest), with what
    the relay knows of it in the answer. It is counted and hashed on the way.
  - *What the relay says of itself* with each request: its version (`versions.ts`: the newest and the one before are served, older ones for 90 days), its sources
    with what its last check found, and what it works on. `storeRelayFound` writes it to the connection as a check does. `relay.watch` (every 5
    minutes) tells Owners and Admins of one that was silent for an hour (`knowledge.relay_away`, once each time).
  - *Reading Confluence* is shared: `connectors/confluence-reader.ts`, `source-tree.ts` and `calls.ts` know no database and no server, and the
    relay bundles them. `apps/relay/test/bundle.test.ts` names each file that may go in.
  - Rollout flag `specs.knowledge_relay` (off). Audit: `specs.knowledge.relay_{code_made,paired,refused}`. Metrics: `relay_orders_total`, `relay_requests_refused_total`,
    `relay_order_seconds`. Tests: `relay/__tests__/relay.integration.ts` with a made-up relay, and `relay-program.integration.ts` with the
    real program, a made-up company network and this service in three processes: the traffic of the relay is recorded, and it opens no port. Orders for Git servers are in [A Git server behind a relay](#a-git-server-behind-a-relay). The size of its share is
    `RELAY_TEST_FILES` (600), and `RELAY_TEST_MINUTES` adds a long run with cuts at random. No test ran against a real server yet (#1104).
- **Files that had to go** (SRC-19, `removal/`, migrations `0247_knowledge_removals.sql` and `0248_knowledge_removals_indexes.sql`;
  [removed-files.md](../../docs/specs/removed-files.md) for people). `remove.ts` is the one way a file goes with everything that was made of it.
  - *Two reasons*: the rule of a source (`knowledge_sources.delete_after_days`; `gone.ts`, the jobs `knowledge.remove_gone` and
    `knowledge.removals_due`), and a deletion for legal reasons by an Owner or Admin of the organisation (`knowledge.erase`, a session
    only). The latter takes every copy of the same original and enters its digest in `knowledge_never_copied`
    (`never-copied.ts`), which a sync (`sync.ts`) and a push (`files.ts`) ask before they copy anything.
  - *In the first transaction* the file's row, versions, passages and vectors go, and what requirements, open points and history
    entries quote from it. Search finds nothing from then on. The texts of its versions stay in `knowledge_version_texts`, which
    nothing reads for a file that is gone, until the job `knowledge.removal` has looked where else they stand (`places.ts`, `shared-text.ts`:
    runs of 40 characters and more, in one pass over each text). Then they go; `knowledge.purge` deletes the bytes.
  - *Every table is known*: `removal/__tests__/removal-tables.integration.ts` lists each table of the database by what becomes of a
    file's words in it: it goes, it is cleared, the report reads it, it lives for days only, or it holds none. A new table, or a new
    column for words in one that the report reads, fails that test until somebody has decided. Put a table that people or
    agents write into in `SCANS` of `places.ts`.
  - *A plain **Delete*** (`deleteFile`) is as it was: requirements keep the words they quote. Tests: `removal/__tests__/`.
- **Search over very many passages** (SRC-3, migration `0230_knowledge_search_many.sql`, which says how it chooses). `bun
  scripts/knowledge-bench.ts --chunks 1000000` fills a database of its own and measures it. 23 December 2026, 4 vCPU at 2.1 GHz with
  everything on one machine, PostgreSQL 16: 50,000 files with 1,000,000 passages, 200 questions: p50 62 ms, p95 194 ms, the
  slowest 277 ms (p95 was 3,589 ms before). Tests: `__tests__/knowledge-search-many.integration.ts`.
- **Confluence as a source** (SRC-4, `connectors/confluence.ts`, migration `0199_knowledge_source_nodes.sql`). One connector
  for `confluence_cloud` (API versions 2 and 1 at Atlassian's gateway) and `confluence_datacenter` (version 1, 7.18 or
  later). `settings` is `{ space: { id, key } }` with either a `page` (it and everything below) or a `label`, or neither.
  - *Each run lists everything*: Confluence does not say what was moved, labelled or deleted. A page's text is still read
    only when its version is new. The list goes into `knowledge_source_nodes` (`connectors/source-nodes.ts`) under the
    run's id, one answer a job; then `chooseNodes` builds the tree in memory, and says which pages belong to the source
    and in which folders. A page with pages below it is a folder that also holds the page itself. The rows go with the
    source, and when its connection is removed.
  - *Not listed*: drafts, archived and trashed pages, blog posts, comments, whiteboards and databases. A page below a
    whiteboard, a database or a folder that cannot be read stands at the top. A space that was closed to the account
    ends the run as `unauthorized` before anything counts as gone.
  - *A page* becomes an HTML file with its body in storage format (`connectors/confluence-pages.ts`), which the converter
    reads (DRD-4). An "include" macro, like every link to a page, gets the page's address and not its text. *Attached
    files* of the types we read are files of their own, named `<page> - <file>` and attached to the page's file; a draw.io
    drawing is one of them, and the picture draw.io keeps beside it is not.
  - *Waiting*: a 429 or 503 is `throttled` with the answer's `Retry-After`; the next job goes on at the same step. Tests:
    `__tests__/knowledge-confluence.integration.ts`, `connectors/source-nodes.test.ts`.
- **Knowledge skills** (KB-4, no migration). Four built-in skills write notes (`packages/spec-model/src/skills/builtin/`
  `meeting-notes`, `product-research`, `release-notes`, `decision-log`; [skills.md](../../docs/specs/skills.md#knowledge-skills)).
  For them: the MCP read tool `list_done_work_items` (`mcp/tools/list-done-work-items.ts`, `doneItemsOf` and
  `pullRequestsOf` in `mcp/reads.ts`): a project's items whose latest move to Done (`work_item_events`, `status` to
  `"done"` or created Done) is in `[from, to)` and that are Done now, with their linked pull requests
  (`work_item_links` of kind `pull_request`, not unlinked), keyset pages on `(doneAt, id)`; kill switch
  `specs.done_work_items` (default on; off: not listed, a call answers `feature_disabled`). `read_knowledge_file`
  answers the note's `documentId`; `suggest_spec_change` with `at: 'end'` appends whole blocks through
  `createBlockSuggestion`. A chat's note proposal links work items proposed before it as `[words](proposal:p1/2)`
  (`agentChatProposalLinkProblem` checks them at `propose_document`; `resolveAgentChatProposalLinks` turns them into
  links to the created items, or plain words, when the note is created), and a proposed note is made as a note of the
  editor while `specs.knowledge_documents` is on (`createProposedNote`). The chat's prompt says today's date (UTC).
  Tests: `test/mcp-agent-writes.integration.ts` ("KB-4"), `agent-chat/__tests__/chat.integration.ts`, the skill
  harness's scripted runs (`test/skill-harness/builtin-skills.test.ts`) and, on the local stack with runner
  containers, `apps/web/e2e/specs/specs-knowledge-skills.e2e.ts`.
- **Vectors** (LNG-1.2, `src/knowledge/embed/`, migrations `0175`, `0176`; [ADR 0021](../../docs/adr/0021-search-by-meaning.md)).
  `knowledge_chunk_vectors` holds 384 numbers a passage and model, computed on our own servers.
  - *The model* (`model.ts`): Granite 311M by revision and checksum. `bun run models:fetch` brings it to a developer's
    machine (347 MB, `infra/.data/models/`); the image holds it. Another model is another `EMBEDDING_MODEL.id`: the job
    computes every file again and drops the old vectors file by file.
  - *Where it runs* (`embedder.ts`, `worker.ts`): a process each for passages and for questions, because the runtime
    computes on the thread that asks: a question would wait for a passage. They get no credentials, answer on lines of
    JSON, are killed over their memory cap and started again. In `service` mode the extract service has them
    (`POST /v1/embed`, `service.ts`), beside its converter, with a queue of their own.
  - *The job* `knowledge.embed` (`fill.ts`, every 15 s, up to 50 s a run, `db.system('knowledge.embed')`): the file that
    changed last first, 16 passages at a time, held by `vectors_until`. `replaceChunks` keeps the vectors of passages
    whose text stayed (`keep.ts`), so an edited note is computed for what changed. An empty passage gets none.
  - It is off without the extension pgvector, without a model, or with the kill switch `specs.knowledge_meaning` off;
    Knowledge is then searched by words. Tests: `embed/__tests__/`; `worker.test.ts` runs the real model when it is there.
    `scripts/knowledge-embed-bench.ts [passages]` measures time and memory.
- **Search by meaning** (LNG-1.3, `src/knowledge/meaning.ts`, `retrieve.ts`). `knowledgeRetrieverOf(deps, route)`
  is the one search of the REST route, `search_knowledge` and the agent's passages. While PostgreSQL looks for the words, the
  model reads the question; `knowledge_search_meaning` then gives the 50 nearest passages with at least 0.81 similarity
  (`LEAST_SIMILARITY`), by the same scopes, and `mergeHits` makes one list: linked files, then passages with a code of the
  question, then by reciprocal rank in both lists, at most two a file.
  - Each hit has `match` (`words`, `meaning`, `both`). It is absent when only the words were asked: the kill switch
    `specs.knowledge_meaning` off, no model, no pgvector, a phrase in quotes, an excluded word, or a question of codes only.
    The answer is then exactly the one of before.
  - A question waits at most 300 ms for its vector (`QUESTION_MS`), then the words answer; the late vector is kept for the
    next time (the last 200 questions). `knowledge_search_meaning_total{route,result}` counts `used`, `slow`, `unavailable`.
  - Tests: `__tests__/meaning.test.ts`, `__tests__/knowledge-meaning.integration.ts` (rights, a small organisation beside a large
    one, slow and missing model), with a stand-in model that knows a few synonyms (`test/helpers/pretend-meaning.ts`).
    `bun scripts/knowledge-search-eval.ts --check` asks 60 test questions with the real model, each night in CI;
    `scripts/knowledge-bench.ts --meaning` measures the time over 200,000 passages.
- **Delete** queues `knowledge.purge` (`purge.ts`), which deletes the rows and purges each version's object at once.
- **Environment** (read once at start-up, `config.ts`; defaults in `infra/.env.example`):
  `KNOWLEDGE_FILE_MAX_BYTES` (50 MiB), `KNOWLEDGE_LARGE_FILE_MAX_BYTES` (200 MiB), `KNOWLEDGE_LARGE_FILE_MAX_CHARS` (10000000), `KNOWLEDGE_PROJECT_MAX_FILES` (1000), `KNOWLEDGE_ORG_MAX_BYTES` (5 GiB),
  `KNOWLEDGE_SOURCE_MAX_FILES` (50000), `KNOWLEDGE_SOURCE_MAX_BYTES` (20 GiB),
  `KNOWLEDGE_VERSIONS_KEPT` (20), `KNOWLEDGE_EXTRACT_TIMEOUT_MS` (60000), `KNOWLEDGE_EXTRACT_MAX_CHARS` (2000000),
  `KNOWLEDGE_EXTRACT_MAX_RSS_MB` (1024), `KNOWLEDGE_INGEST_CONCURRENCY` (2), `KNOWLEDGE_OCR_LANGUAGES` (`eng,deu`),
  `KNOWLEDGE_OCR_LANGUAGE_DIR` (none), `KNOWLEDGE_OCR_PAGE_TIMEOUT_MS` (30000), `KNOWLEDGE_OCR_MAX_PAGES` (300), `KNOWLEDGE_EMBED_MODEL_DIR`,
  `KNOWLEDGE_EMBED_THREADS` (2), `KNOWLEDGE_EMBED_MAX_RSS_MB` (1536), `KNOWLEDGE_EMBED_FILL_PERCENT` (50),
  `KNOWLEDGE_RECORDING_MAX_BYTES` (480 MiB), `KNOWLEDGE_RECORDING_MAX_MINUTES` (180), `KNOWLEDGE_SPEECH_MODEL_DIR`, `KNOWLEDGE_SPEECH_THREADS` (2),
  `KNOWLEDGE_SPEECH_MAX_RSS_MB` (2560), `KNOWLEDGE_SPEECH_STRETCH_TIMEOUT_MS` (20 minutes),
  `KNOWLEDGE_EXTRACT_MODE` (`process` in
  development and test; staging and production use `service` when `KNOWLEDGE_EXTRACT_URL` is set, and log
  `knowledge.extract_unisolated` once with `process`), `KNOWLEDGE_EXTRACT_URL`, `KNOWLEDGE_EXTRACT_TOKEN` (at least 32
  characters) and the extract service's `KNOWLEDGE_EXTRACT_PORT`.
- **Observability.** `knowledge_ingest_total{status}`, `knowledge_ingest_seconds{content_type}`,
  `knowledge_search_seconds{route}`, `knowledge_reconvert_total{result}`, `knowledge_recognised_pages_total{result}`,
  `knowledge_recognise_page_seconds`, `knowledge_embed_passages_total{result}`, `knowledge_embed_seconds` and the gauges
  `knowledge_chunks` and `knowledge_passages_waiting`; log events `knowledge.ingest_started`,
  `knowledge.ingest_finished`, `knowledge.ingest_refused`, `knowledge.extract_unisolated`,
  `knowledge.purge_finished`, `knowledge.recognised`, and KB-3's `knowledge.document_indexed`, `knowledge.document_index_waiting` and
  `knowledge.note_document_created`, with ids only (never a file name or text); alerts in
  `infra/observability/alerts/specs-knowledge.yaml` ([runbook](../../docs/runbooks/specs-knowledge.md)).
- **Scripts.** `scripts/knowledge-bench.ts` measures the search over a seeded throwaway organisation (p50, p95,
  with `--explain` the plan of one query). `scripts/knowledge-rollback.ts` counts the knowledge objects of every
  organisation, and with `--apply` deletes each with PLT-17's `delete` and purges it (`src/knowledge/rollback.ts`,
  `db.system('knowledge.rollback')`). Migrations are forward only (docs/cloud/database.md), so `0063_knowledge.sql`
  has no down file: withdrawing the feature is `specs.knowledge` off, this script, then a contract migration that drops
  the four tables and `agent_jobs.knowledge_used`.

**Tests.** `src/knowledge/__tests__/`: `chunker.test.ts`, `limits.test.ts`, `ingest-worker.test.ts` (each fixture
type, the timeout, the memory cap, the child's environment), `extract-service.test.ts`, `knowledge-class.test.ts`,
`alerts.test.ts`, and against PostgreSQL `knowledge.integration.ts` (ingest, versions, refusals, purge),
`recognise-job.integration.ts` (scanned pages and images, with the real text recognition),
`knowledge-routes.integration.ts` (routes, permissions, search, limits, the kill switch),
`knowledge-links.integration.ts`, `knowledge-rollback.integration.ts` and `knowledge-documents.integration.ts` (KB-3:
co-editing through the live room, rights of each role, the organisation's knowledge project, old notes opened, the
secret check, the kill switches); the MCP tools in `test/mcp.integration.ts`, the agent snippets in
`src/specs/agent-jobs/__tests__/jobs.integration.ts`, and the isolation fixtures in `test/isolation-fixtures.ts`.

## Tickets from Jira

JSY-1.1 (#1087): `src/trackers`, migration `0204_trackers.sql`. A project of the organisation's Jira is copied into a spec
project and kept up to date, and work items can follow its tickets (JSY-2.1). No ticket is ever changed. For people: [docs/specs/jira.md](../../docs/specs/jira.md).

- **One interface, two clients** (`client.ts`, `jira/client.ts`): `TrackerClient` answers projects, a project's shape (types,
  statuses with their category, fields, links), how many tickets there are, a page of tickets after an id, a page of ids, and
  tickets by id. Jira Cloud is asked with REST v3 (`/search/jql`, page tokens, descriptions as ADF), Jira Data Center with
  REST v2 (`/search`, the HTML that Jira renders). Both page by `id`, never by an offset, so a ticket that changes meanwhile
  moves nothing. `jira/adf.ts` and `jira/fields.ts` make Markdown and plain values of what they answer. A tracker of another
  kind is another client ([Azure DevOps Boards](#azure-devops-boards)); `products.ts` says what each kind brings.
- **The connection** is one of [Connections to document systems](#knowledge-files) (kinds `jira_cloud`, `jira_datacenter`):
  the same store, encryption, check, address rules and page. Its `places` are the only Jira projects that may be read; none
  means every project the account sees (`places.ts`).
- **A run** (`read.ts`, `store.ts`; job `trackers.read`) has three phases: `preparing` (names and the number of tickets),
  `reading` (pages of 100, halved when an answer is too long), `checking` (compares ids: reads what is missing, marks what is
  gone). Each page is one transaction with its bookmark (`after_id`, `page_token`), so a killed worker loses at most one page.
  One open run a project (a unique index), and `holder` names the job that may write for it. No transaction is open while
  Jira is asked.
- **What changed**: a run after a good one asks for tickets updated since the last run began, less an hour (Jira's times in
  JQL have minutes and the account's zone). Full looks: the first run, other own fields, once a day, after **Read now**, and
  when the number of tickets differs.
- **Waiting**: `too_many_requests` waits as long as Jira says; `unreachable` 2 seconds doubled up to 5 minutes, 100 times. The
  other runs of the connection wait too (`connection_waits`). What only a person can mend ends the run and marks the
  connection. A project that is not there marks no ticket as gone.
- **A ticket** (`items.ts`) is known by Jira's id, so a new key is a change and no second ticket. Its text goes through the
  secret check and the organisation's policy on personal data before it is stored: such a text is left out (`left_out`) and
  the ticket stays. A digest keeps an unchanged ticket from being written.
- **What the tickets become** (JSY-1.2, `mapping.ts`, `mappings.ts`, table `tracker_mappings`, migration
  `0213_tracker_mappings.sql`): `mapping.ts` proposes what each type, status, resolution and own field is, by the status's
  category and the type's level first and by words of a few languages second, and `outcomeOf` puts each ticket into exactly one
  of the numbers. A row of `tracker_mappings` is a project's own mapping (`tracker_id`), or a set of the organisation (`name`).
  Ids and names are both kept, so a set fits another Jira. What is not decided yet is answered as a proposal (`decided: false`).
- **Comments and files** (JSY-3, #1092, `comments.ts`, `files.ts`, `quotes.ts`, migration `0273_tracker_comments.sql`):
  - A page of tickets brings the comments with it (`jira/client.ts`): Cloud's search gives the newest 20 and how many there are, so
    the others are asked for at `/issue/{id}/comment`, 100 at a time, up to 500. In a service project of Data Center every ticket's
    own list is asked, because only `expand=properties` says which comment is an internal note.
  - `asideOf` decides what is kept (`config.readComments`: `none`, `open`, `all`; `config.bots`). One that is not kept is not
    stored: `tracker_items.comments_out` has its number and why. A comment keeps its row for as long as it is there, because a
    source names the row (`requirement_sources.ref_id`), and is found by its address after that.
  - `comments_read` says whether every ticket was read with its comments; while it is false the next run is a full look. That is
    how they come after an update, after the switch was off, and after somebody changed what is read.
  - `files.ts` fetches one attached file through the connection and gives it to Knowledge as an upload of the person who asked
    (`tracker_files` keeps which file it became, so it is there once). In the cloud the bytes come from another host of
    Atlassian: the request asks Jira not to redirect (`redirect=false`).
  - `quotes.ts` looks up the words of a source or a side (kind `ticket`) in the copy, and says at each read what became of them.
  - For agents: `read_tracker_item` and `read_ticket_file`. Kill switch `specs.tracker_comments`.
- **Groups** (`groups.ts`): the tickets by epic (sub-tasks go with their ticket's epic) or by component. The database counts
  tickets that are alike and `outcomeOf` sorts the counts, so 40,000 tickets are counted without being read here. A ticket is
  *imported* when a work item of the project, not Canceled, links its address, with its key of now or an earlier one.
- **For agents**: `list_tracker_items` (`src/mcp/tools/list-tracker-items.ts`, kill switch `specs.agent_tracker_items`) gives the
  groups, a group's tickets and the numbers. `propose_work_items` refuses a second item for a ticket, and Create checks it again
  under the project's lock (`linkedTickets`).
- **Routes** (`routes.ts`, `service.ts`): `specs.trackers.{choices,list,add,get,update,read,remove}` and
  `specs.trackers.{mapping,saveMapping,removeMappingSet}`. Keeping a mapping needs `specs.project.manage`; removing a set is for
  who made it and for Owners and Admins of the organisation. Reading them needs
  `specs.project.view` on the project; everything else `knowledge.connect` (Owners and Admins of the organisation) with a
  session. 409 `conflict` names the reason (`already_there`, `paused`, `connection_paused`, `disconnected`, or a word of the
  connection's problems), 422 `limit_reached` at 20 Jira projects, 429 when **Read now** comes within 5 minutes.
- **Removing** (`removal.ts`, `of-connection.ts`): `copy=keep` leaves the tickets as they are; `copy=delete` hides them at once
  and the job `trackers.remove` deletes them 2,000 at a time. Pausing or removing the connection does the same to all its
  projects.
- **Kill switch** `specs.trackers` (default on). Audit: `specs.tracker.{added,updated,read_asked,removed}` and those of a
  mapping and its sets, with ids, kinds and counts. Metrics: `tracker_tickets_total{result}`, `tracker_waits_total{reason}`, `tracker_runs_total{state}`. No key, name,
  address or word of a ticket is in a log line, an audit row or a label.
- **In the web app**: **Project settings, Tickets** (`apps/web/src/specs/trackers`; `words.ts` gives each sentence the tracker's name).
- **Work items that follow** (JSY-2.1, #1090, `sync/`, migration `0226_tracker_sync.sql`). Whatever tells of a change only
  brings the ticket into the copy; from there on there is one way:
  - *The question*: while the sync is on, `trackers.due` reads the project every 5 minutes (`everyMinutes`) and compares all
    ids every hour.
  - *The message*: `POST /api/v1/webhooks/jira/:hookId` (`webhook.ts`) finds the project by the address, checks the HMAC of the
    raw body (`X-Hub-Signature: sha256=…`) with the secret, and notes the ticket's id in `tracker_hints`. Nothing else of the
    message is used; a message about a comment counts as one about its ticket. `trackers.hear` (`hear.ts`, one at a time for a project) reads these tickets, with `reconcileIssues` in the
    cloud, because its search is behind. An older answer never replaces a newer ticket.
  - *A pair* (`tracker_links`) is a work item and the ticket that its link names. `trackers.apply` (`apply.ts`) takes the pairs
    whose ticket has another digest than the one applied last (`seen`) and sets the fields, one transaction a pair, with the
    item's row locked first. So a change is applied once, whoever told of it and however often.
  - *The rules* (`rules.ts`) are functions without a database: from the owners, the ticket and the item to the change, the
    problems and what is known on both sides. `src/specs/work-items/service.ts` `applyFromTicket` writes it: the only
    way to change a field that a ticket sets. Every other way (page, bulk, API, MCP, a proposal, a claim, `tasks.md`) goes
    through `refuseTicketOwned` and gets 409 `set_in_tracker` with the sentence and the key.
  - *Settings* (`settings.ts`, `routes.ts`): `specs.trackerSync.{get,update,makeWebhook,removeWebhook}`; `knowledge.connect`
    changes them. `tracker_people` says who an account is, for all projects of one Jira address; nothing is guessed from a name.
  - *The webhook* (`hooks.ts`, `jira/webhooks.ts`): by a person, with an address and a secret told once, or by Nexgile through
    `/rest/webhooks/1.0` in Jira Cloud, which needs an account that administers Jira. `trackers.webhooks` looks every day
    whether one that Nexgile made is there and makes it again. Webhooks that end after 30 days (`/rest/api/3/webhook`) are for
    apps only, and Nexgile has none ([ADR 0023](../../docs/adr/0023-document-system-app-registrations.md)).
  - Kill switch `specs.tracker_sync`: nothing is applied and nothing set, the fields stay read-only, turning off works. Audit:
    `specs.tracker.{sync_changed,webhook_made,webhook_removed,webhook_refused}` and `specs.work_item.ticket_changed`. Metrics:
    `tracker_changes_total{result}`, `tracker_webhooks_total{result}`, `tracker_webhook_checks_total{result}`. Runbook:
    [specs-trackers.md](../../docs/runbooks/specs-trackers.md).
  - Tests: `sync/__tests__/rules.test.ts` (generated orders of changes), `sync.integration.ts`, `webhooks.integration.ts`,
    `ways.integration.ts` (MCP, proposals, `tasks.md`), `alerts.test.ts`, and `apps/web/e2e/specs/specs-jira-sync.e2e.ts`.
- **Changes that go to tickets** (JSY-2.2, #1091, `send/`, migration `0242_tracker_sending.sql`), for the fields whose owner is
  `nexgile`:
  - *What is due* is found by comparing (`rules.ts` `planFor`, without a database): a pair whose item or whose ticket is another
    than when the two were compared last (`sent_version`, `sent_seen`). There is no list of events, so nothing is lost in a week
    without a connection, ten changes are one, and nothing goes twice. `trackers.send` runs after each change of such an item
    (`sendSoon`, in its transaction) and `trackers.send_due` every minute for the rest.
  - *One job a project* (`takeTurn`: `send_by`, `send_at`) goes from ticket to ticket, 50 at a time read from Jira first.
    `deliver.ts` sends the fields in one call, the status in another, and a comment when something was put right that somebody
    changed in Jira. Before each call `keepTurn` asks whether somebody pressed Stop or a switch is off.
  - *A value on its way* is noted before it is sent (`noteOnItsWay`), so a process that ends in between blames nobody in Jira.
  - *Refused* is an answer and no error (`jira/writer.ts`): Jira's words are kept on the pair (`send_problems`) and shown as text.
    It is tried again when one side or the settings change, once a day, or when a person asks. *Limited or away*: as the reading
    waits. *A fault of ours* with one ticket keeps no other back and counts as `failed`.
  - *The token that may write* (`tracker_writers`) is another one than the connection's. `specs.trackerSending.start` asks for it,
    asks Jira for the rights that the chosen fields need, and stores nothing when one is missing. It signs only the calls of
    `jira/writer.ts`; reading goes on with the first one. With `sync` in the body, what a person chose on the page is saved in the
    transaction that starts the sending, so one Start turns both directions on or leaves everything as it was. Turning the
    project off stops the sending, too.
  - *The test* (`compare.ts`, `specs.trackerSending.changes`): what would be sent, with `?sends=title,status` for a choice that
    nobody saved. While the project is off, each link of a work item to a ticket counts as the pair it would become
    (`pairsToBe`). Nothing is stored for it.
  - *A ticket of a work item* (`make.ts`, `making.ts`): only when a person asks. The item is noted before Jira is, so an answer that
    got lost makes no second ticket, and the item finds the one that was made. *Work items of new tickets* (`sync/arrivals.ts`):
    by a rule of types and labels, once a ticket.
  - *Texts* (`jira/texts.ts`): Markdown to Atlassian's document format for the cloud, to wiki notation for Data Center.
  - Routes (`routes.ts`): `specs.trackerSending.{start,stop,changes,retry}` and
    `specs.workItems.{ticketTargets,makeTicket,retryTicket}`. Kill switch `specs.tracker_sending`; stopping works while it is off.
    Audit: `specs.tracker.{sending_started,sending_stopped,sending_refused,sending_retried,ticket_made}`. Metric: `tracker_sends_total{result}`.
  - Tests: `send/__tests__/{rules,deliver}.test.ts`, `jira/__tests__/{text,writer}.test.ts`, `sending.integration.ts` (Stop between two
    calls, a refusal, a week away, 1,000 changes within Jira's limits), `making.integration.ts`, and
    `apps/web/e2e/specs/specs-jira-sending.e2e.ts`. The made-up Jira refuses, limits and writes as Atlassian describes it.
- **The levels of a spec** (`src/trackers/levels`, migration 0396; for people [jira.md](../../docs/specs/jira.md#make-a-whole-spec-in-jira)): the spec as an
  epic, its requirements as stories, its work items under them.
  - `rules.ts` decides without a database and without the tracker: the types of each level, what is made next and below what, what a ticket
    says. `products.ts` has what differs (`LevelWords`: the names of an epic, and whether a task can stand under a story as it is).
  - Routes (`routes.ts`): `specs.workItems.planTickets` shows what is there and what would be made; `specs.workItems.makePlanTickets` notes who
    asked (`plan_ticket_runs`) and queues `trackers.levels`. One job makes the tickets one after the other (`make.ts`), each noted before the
    tracker is asked (`plan_tickets` for the spec and its requirements, `making.ts` for a work item), so a lost answer makes no second one.
  - `trackers.levels_follow` (`follow.ts`) keeps the tickets of the spec and its requirements in step; `trackers.levels_due` finds each minute what
    waited or changed. Tickets of work items follow through `send/` as every other one.
  - Kill switch: `specs.tracker_sending`. Audit: `specs.tracker.{spec_tickets_asked,spec_tickets_made}`.
  - Tests: `levels/__tests__/{rules.test,levels.integration}.ts`, and in the browser `apps/web/e2e/specs/specs-plan-tickets.e2e.ts`.
- **Tests**: `trackers/**/*.test.ts` (Markdown, fields, both clients against `test/fakes/fake-jira.ts`, whose answers are
  checked against Atlassian's published shapes), `trackers/__tests__/trackers.integration.ts`,
  `trackers-many.integration.ts` (40,000 tickets in 12 projects with a stop and a limit answer; prints the space they take),
  `mapping.test.ts`, `__tests__/mapping.integration.ts` (routes, roles, sets) and `__tests__/import.integration.ts` (the tool,
  the groups, no second item), `test/skill-harness/import-jira-connected.test.ts` (the skill on 300 tickets), and in the browser
  `apps/web/e2e/specs/specs-jira-tickets.e2e.ts` and `specs-jira-mapping.e2e.ts`.

### Azure DevOps Boards

JSY-4 (#1093): `src/trackers/azure`. The work items of Azure DevOps Services are tickets like those of Jira: the same tables, jobs, routes,
kill switches, audit events and metrics, with no migration. For people: [docs/specs/azure-boards.md](../../docs/specs/azure-boards.md), and for a
customer's administrator [docs/specs/connect-azure-boards.md](../../docs/specs/connect-azure-boards.md).

- **What differs is behind three interfaces**: `client.ts` (reading), `writer.ts` (writing) and `webhooks.ts`, chosen in `products.ts`
  by the kind of the connection. Nothing else in `src/trackers` asks which tracker it is.
- **The connection** has the kind `azure_devops`: an application of the customer's Entra ID (certificate or secret) or a personal access
  token, asked at `dev.azure.com`. The sign-in and the names of organisations are those of the repositories (`src/modules/git/azure-devops`),
  the credential is another one, and both spend the pace of their own identity (`pace.ts`).
- **Reading** (`azure/client.ts`): a query (WIQL) gives ids only and refuses more than 20,000, so a project is asked for in slices of the ids;
  200 work items a call; the changes and comments of one only when it has some. 45,000 made-up ones are read in
  `azure-many.integration.ts`, with a stop and a limit answer.
- **Ready mappings** (`azure/processes.ts`): the processes Agile, Scrum, CMMI and Basic, found by the reference names of the types, with a
  version. `mapping.ts` begins with them; `TrackerMappingView.ready` and `readyMapping` of `list_tracker_items` name them. Raise `VERSION` when
  you change what is in them.
- **Texts** (`azure/texts.ts`): HTML or Markdown there, as `multilineFieldsFormat` says; a field keeps the form it has when it is written.
- **Writing** (`azure/writer.ts`): one call of field changes, the state in another, a comment as `System.History`. Whether an account may write
  is asked with `validateOnly`, which saves nothing. Refusals carry Azure DevOps' words.
- **Service hooks** (`azure/webhooks.ts`, `POST /api/v1/webhooks/azure-boards/:hookId`): five subscriptions with the header
  `X-Nexgile-Secret`. A message is not signed and the header can be read by who may see the subscriptions there, so all that is taken from a
  message is the number of the work item, which is then read with our own sign-in.
- **ServiceNow and Rally** (`exports.ts`): the columns of an exported list, known by their names, for the skill Import from Jira.
  `read_chat_attachment`, `read_knowledge_file` and the chat's prompt say them.
- **Tests**: `azure/__tests__` (texts, processes, client, writer, webhooks; `azure.integration.ts`: the four processes, both ways, a
  message with a wrong secret, both kinds of credential), `__tests__/exports.test.ts`, `test/skill-harness/import-exports.test.ts`. The made-up
  boards are `test/fakes/fake-azure-boards.ts`, in the local stack `infra/dev/fake-azure-devops.ts`.

### GitHub Issues and GitLab Issues

`src/trackers/github` and `src/trackers/gitlab`, behind the same three interfaces, with no migration. For people:
[docs/specs/github-gitlab-issues.md](../../docs/specs/github-gitlab-issues.md), and for a customer's administrator
[docs/specs/connect-github-issues.md](../../docs/specs/connect-github-issues.md) and
[docs/specs/connect-gitlab-issues.md](../../docs/specs/connect-gitlab-issues.md).

- **The connections** have the kinds `github_issues` and `gitlab_issues`, each with a token of the customer's. They are not the connections of the
  repositories (the GitHub App, `src/modules/git/gitlab`), which know nothing of issues.
- **Reading** is one GraphQL question for a page of issues with all that belongs to them (`graphql.ts`). A server that does not know a
  part of it says so by name; the question is then asked again without what is newer (`fallingBack`), and the session remembers how old the server is.
- **The list** (`listing.ts`) is in the order in which the issues were made, behind the tracker's cursor. A run that was stopped counts its way
  back to its place.
- **Ids**: an issue of GitHub by its number in the repository, a work item of GitLab by its number among all of GitLab, because the epics of a
  group are in no project's numbers. Keys are read in `keys.ts`.
- **Epics of GitLab** are read as the parents of the project's issues, and at the end of each reading for what changed in them alone (`outside`).
- **Statuses**: where there is only open and closed, `onlyOpenOf` and `onlyClosedOf` (`mapping.ts`) keep an open ticket from changing the status of an item
  that is worked on, both ways.
- **Writing**: GitHub through REST, GitLab through GraphQL. GitHub leaves out without a word what an account may not set, so the
  answer is compared with what was sent. A line that begins with a slash is marked as text for GitLab.
- **Webhooks** are made by a person there: `POST /api/v1/webhooks/github-issues/:hookId` (`X-Hub-Signature-256`, JSON or a form) and
  `…/gitlab-issues/:hookId` (`X-Gitlab-Token`). As with the others, only the number of the issue is taken from a message.
- **Tests**: `github/__tests__` and `gitlab/__tests__` (client, writer, and the whole way with a database), `sync/__tests__/senders.test.ts`,
  `src/knowledge/connections/connections-issues.test.ts`. The made-up ones are `test/fakes/fake-github-issues.ts` and `fake-gitlab-issues.ts`: they
  answer from a cut of the official schemas (`github-issues.graphql`, `gitlab-issues.graphql`), so a question with a field that is not in them fails.
  In the local stack: `infra/dev/fake-issues.ts`.

### Linear

DOR-8 (#2313): `src/trackers/linear`, behind the same interfaces, and the switch `cloud.ticket_agents` in front of a new connection. For people:
[docs/specs/linear.md](../../docs/specs/linear.md), and for an admin of the customer's workspace
[docs/specs/connect-linear.md](../../docs/specs/connect-linear.md).

- **The connection** has the kind `linear` and no address of the customer's: the app, or a person's key, belongs to one workspace, whose id and address are kept with
  the first check. Another workspace is refused (`other_workspace`). An app signs in with `client_credentials` for 30 days at a time (`src/knowledge/connections/session.ts`);
  the scopes are `read`, and those of the writer once the same app writes, because Linear ends an app's older sign-in when it is asked for other ones.
- **A project is a team**, and an issue is known by its number in it. One that goes to another team is gone here and another ticket there; `previousIdentifiers` keep its former keys, and
  `keys.ts` finds a work item's link by them. A team that gets another key is read once more completely.
- **Reading** (`client.ts`) is one GraphQL question for a page of issues by the time of their change. What Linear has more of is read on by itself. When it says that a
  question weighs too much, the same page is asked for with fewer issues (`TOO_LARGE` of `read.ts`), as for every tracker.
- **No types, five priorities** (`fields.ts`): what holds sub-issues is an epic, the label Bug makes a bug, and `noPriority` says that none is a priority that is sent.
- **Writing** (`writer.ts`) is in GraphQL too, with the ids of the team's statuses, labels and people. Triage and duplicate are never set from here.
- **Webhooks** (`webhooks.ts`): `POST /api/v1/webhooks/linear/:hookId`, signed by `Linear-Signature`, never older than a minute, and answered with 200, the only answer that
  Linear takes. Only an admin's own key may make one; else a person makes it there, and brings Linear's secret here (`secret_needed` until then).
- **Tests**: `linear/__tests__` (client, writer, the whole way with a database, a thousand random changes on both sides, 20,000 tickets), `sync/__tests__/senders.test.ts` and
  `src/knowledge/connections/connections-linear.test.ts`. The made-up Linear is `infra/dev/fake-apps/linear.ts`, the one that the agents' connections use too: it runs every
  question through Linear's published schema (`linear.graphql`), so a question with a field that is not in it fails.

## Clickable designs and slides

KNW-5 (#1944), `src/specs/drawings/`, migration `0497_drawings.sql`, [docs/specs/clickable-designs.md](../../docs/specs/clickable-designs.md): one
HTML page in versions, of a requirement, of a document or of the project. To the service it is text: nothing here runs or renders it, and
the web app draws it in the frame of the frames origin only.

- `service.ts` checks a page (`pageOf`: UTF-8 of at most 2 MB, something of HTML, no credential, at most 20 slides) and changes a
  drawing under its lock. `store.ts` reads: a version of the agent that nobody kept is there for `made_by` alone, in every list and number.
- `routes.ts` has the 13 routes `specs.drawings.*`; `mcp/tools/drawings.ts` has `propose_drawing` and `read_drawing` for the agent of a
  chat. What it proposes is a draft: a person keeps it, and only then activity, audit and the live event follow.
- `sweep.ts` deletes drafts after 7 days, each hour. The kill switch `specs.drawings` stops everything but reading and deleting.
- A guest reads the kept versions of a document they were given (policy `guest_read`), and no comments.
- Tests: `src/specs/drawings/__tests__/drawings.integration.ts`, `test/mcp-drawings.integration.ts`, and the skill's
  `test/skill-harness/clickable-design.test.ts`.

## Frames from Figma

DSI-5 (#1099): `src/specs/frames`, migration `0256_figma_frames.sql`. A frame of a design file can be the source of a
requirement. Nexgile only reads in Figma, but for the webhook that it makes there. For people:
[docs/specs/figma-frames.md](../../docs/specs/figma-frames.md).

- **The connection** is one of [Connections to document systems](#knowledge-files) (kind `figma`): the same store, encryption,
  check, address rules and page. It copies nothing by itself: a project chooses files (`figma_files`, at most 20).
- **What a frame shows** (`content.ts`, without a database or a call): the visible parts with their words, component, states,
  a digest of their look and their place in the part around them. `frameDifferences` says what a person would see
  differently between two versions. The frame's place on its page, hidden parts and the layers' order are not in it, so a
  change of them is none; up to 4 pixels count as the same place.
- **Versions** (`store.ts`: `figma_frames`, `figma_frame_versions`, `requirement_source_frames`): a new one only when the frame
  shows something else than its newest one. A source is compared with the version it rests on, so a change that was taken
  back is none. A frame that is `gone` keeps its last version and picture. Kept are the newest version and those that a source rests on.
- **Reading** (`read.ts`, job `specs.figma.read`, every 15 seconds for the files that are due): the file's version is asked first, on
  Figma's widest limit; only when it moved are its frames read, all of a file in as few calls as they fit in. `lease_until`
  holds a file for one instance. A file that several projects show is read once. Pictures follow the content and are
  objects of the class `figma_picture`.
- **Waiting**: a 429 stops every question through that connection until Figma's `Retry-After` is over (`wait_until`), which the
  project's page and each source show. Other failures are tried again after a growing time; a file that the account does not
  see, the next day.
- **The webhook** (`webhook.ts`, `POST /api/v1/webhooks/figma/:hookId`) is made for `FILE_UPDATE` where the account may edit the
  file and the public address is https. The message carries the passcode, compared in constant time; it only makes the file
  due. Without a webhook a file is asked for once a day, or on **Ask now**.
- **Rights**: a file is added by who may use the connection (`mayChooseFromConnections` in `authz.ts`), since from then on
  everyone with a role on the project sees its frames, whoever they are in Figma. The picture (`specs.figma.picture`)
  checks the role on the project for each request; a person with only a shared document gets the source without it.
- **Texts and personal data** follow the organisation's policy as with files (`allowedContent`): when it refuses personal data
  and a text of the frame holds some, neither the text nor a picture is kept.
- **For agents**: `read_frames` (`src/mcp/tools/read-frames.ts`) and the job **Analyze requirements** (`agent.ts`) give the texts, parts
  and states inside `<untrusted_…>` tags. A finding of the category `frames` names the place and the frame.
- **Routes** (`routes.ts`, `service.ts`): `specs.figma.{get,update,addFile,askFile,removeFile,picture}`; a source of the kind `frame`
  goes through `specs.sources.{add,confirm,remove}`. 409 `conflict` with `details.reason` `already_there`, `wait` (with `until`) or
  `no_frame`; 422 `source_refused` with `details.problem`; 422 `limit_reached` at 20 files.
- **Removing**: a file taken off keeps the frames that sources show. `of-connection.ts` lets the files go or deletes them with
  the connection. `specs.figma.sweep` (daily) deletes frames that no source names and pictures without a version.
- **Kill switch** `specs.figma_frames` (default on): nothing is read and nothing new can be named; what was read is shown. Audit:
  `specs.figma.{file_added,file_removed,settings_changed}`. Metrics: `figma_reads_total{result}`, `figma_frames_total{result}`,
  `figma_webhooks_total{result}`. No name, text or address of a file is in a log line, an audit row or a label.
- **Tests**: `frames/__tests__/content.test.ts` (the comparison), `frames.integration.ts` (routes, roles, the limit answer, the
  webhook), `frames-agent.integration.ts`, `test/skill-harness/frames.test.ts` (a missing state, a field nobody names), and in the
  browser `apps/web/e2e/specs/specs-figma-frames.e2e.ts`. `test/fakes/fake-figma.ts` answers in Figma's published shapes
  (`test/fake-documents-shapes.test.ts`).

## Other systems, over MCP

`src/knowledge/systems`, migration `0401_connected_systems.sql`: a system of the customer's that has an MCP server, which a project's agent asks
when it needs to. Nothing is copied. For people: [docs/specs/other-systems.md](../../docs/specs/other-systems.md); for their IT:
[docs/specs/connect-mcp.md](../../docs/specs/connect-mcp.md).

- **The connection** is a row of `knowledge_connections` of the kind `mcp` (`knowledge/connections/`), with the whole address of the server, the token of
  one account that is encrypted with the organisation's key (or nothing, for a server that asks for none), and no places. A check signs in and stores the
  server's tools (`knowledge_connection_tools`, `store.ts`): the ones that only read are on at first, one that says nothing about itself or comes later is
  off until an Admin turns it on, and one that writes can never be on, neither in the service nor in the table.
- **The project** (`project_connected_systems`; `specs.systems.*` in `routes.ts`) says which systems its agent may ask. Switching one on needs
  `knowledge.connect`, as everybody who asks the agent there gets what the connection's account sees.
- **The agent** has the MCP tool `read_connected_system` (`mcp/tools/connected-systems.ts`): without a tool's name it lists the systems and their tools, with one it
  asks. `client.ts` speaks MCP over HTTP through the guarded fetch of the connections, with the limits of `SYSTEM_LIMITS`. A question that holds a secret
  is not sent, and one in an answer is hidden. Guests, people with a role on a part of a project, and the runs of automations have no such tool.
- **Kill switch** `specs.connected_systems` (default on). Audit: `specs.systems.changed`, the `specs.knowledge.connection_*` of the connection, and `mcp.tool_called`.
- **Tests**: `knowledge/__tests__/connected-systems.integration.ts` and `knowledge/systems/client.test.ts` against `test/fakes/fake-mcp.ts`, and in the browser
  `apps/web/e2e/specs/specs-other-systems.e2e.ts`.

## Publishing approved specs

SRC-17 (#920): `src/specs/publishing`, migration `0285_publishing.sql`. The approved version of a spec as pages in one space of Confluence, or as
PDFs in one folder of SharePoint. It is the only code here that writes documents at a customer's. For people:
[docs/specs/publishing.md](../../docs/specs/publishing.md).

- **A place to publish to** (`publish_targets`, in the API a target; `target-store.ts`, `targets.ts`) is no connection. Its credential is encrypted with the
  organisation's key as a connection's is, under a label of its own, and is used through the same session, address rules and made-up hosts
  (`knowledge/connections/`). `specs.publishTargets.*` need `knowledge.connect`.
- **It may write there and nowhere else** (`check.ts`): Confluence Cloud answers what an account may do in each space; a Data Center is asked for
  a page without a title in each space, which it never makes; an app of SharePoint is refused with a permission for every site, and tried on
  the sites that the organisation's connections know, since nobody can ask which sites an app was let into. A credential that sees more than
  500 spaces is refused, because nothing could be said about the rest. The check runs before anything is stored, on **Check now**, and before the
  first publication of a day.
- **What is due** (`job.ts`, `spec_publications`): `onSpecsActivity` marks a spec after an approval or a reopened phase; `specs.publish.run` (every
  15 seconds) takes what is due under a lease. What may pass is tried 6 times; a 429 makes the whole target wait.
- **What is written** (`content.ts`): for each phase the revision of its newest approval, never the text of now, with the pictures of the project's own
  attachments, through the file maker (`src/doc-files`, operation `pages`: `storage.ts` for Confluence's storage format, or a PDF). A page contains no
  comment, suggestion or name of a person. Nothing a document says becomes an element or a macro there: each text is escaped.
- **Pages** (`publish.ts`, `published_pages`): a page is made with its first lines, its id is stored, then the texts are written with their links.
  Only what changed is written (`content_hash`, `external_version`), and only by an id that was stored. A page that is gone fails with
  `page_deleted`, until somebody asks for a new one. A title that is taken there gets the project's key, then a number.
- **What somebody changed there** (SRC-18, `edits.ts`, `edit-store.ts`; Confluence only) is looked for before each publication and once a day
  (`spec_publications.look_at`). `doc-files/page-edits.ts` compares the text of our version with that of the newest one, word by word, in the file maker's
  process; `specs/doc-files/placed-changes.ts` and `returned-places.ts` (SGN-3.3) say where a change is in the document of now and make the suggestion.
  An approved document gets a comment, which becomes a suggestion once the phase is open. `published_page_edits` keeps a hash of each change of a
  version of ours, so none is told twice. While one is open the spec is `edited` and nothing of it is written, until `due_at` (14 days) at the latest. A
  page of which everything was accepted stays as it is until the next approval. The record's person only stands in
  (`standsFor`); `sourceRef.publishedPage` makes the web app say "Someone in Confluence".
- **Limited sources** (`limitedSources` in `store.ts`): a spec with a source that only some people can read asks an Admin first. The yes is stored as a
  digest of exactly these sources.
- **Not copied back**: `knowledge/connectors/source-nodes.ts` leaves out what `published_pages` names, on the same system (`systemOf`).
- **Kill switches** `specs.publishing` (default on; nothing is published before a place is added) and `specs.published_edits` (SRC-18; off: written over, as before). Audit: `specs.publishing.*`. Metric: `spec_publications_total{result}`.
  No title, name, address or text is in a log line, an audit row or a label.
- **Tests**: `publishing/__tests__/places.test.ts` (the checks), `publishing.integration.ts` (routes, roles, the job, on the made-up systems of
  `test/fakes/`), `edits.integration.ts`, `edits.test.ts` and `doc-files/__tests__/page-edits.test.ts` (SRC-18), `doc-files/__tests__/storage.test.ts` (the storage format), and in the browser `apps/web/e2e/specs/specs-publishing.e2e.ts`.

## Configuration tables

DBR-2 (#1009): `src/specs/config-tables`, migration `0289_config_tables.sql`. A cell of a small table that a person exported from
a database can be the source of a requirement. Nexgile never opens a database. For people:
[docs/specs/config-tables.md](../../docs/specs/config-tables.md).

- **The file** (`file.ts`, pure): CSV or one sheet of a workbook, within `CONFIG_TABLE_LIMITS`. It is sent as base64 to `check`, which
  stores nothing, and again to `create` and `import`. It is never kept, and what may not be stored is refused whatever the
  person chose. That is why these tables are not knowledge files: a file of knowledge is stored first and looked through
  afterwards, and its text would name a rule as soon as a row moved.
- **Personal data and secrets** (`privacy.ts`): the finder of [knowledge files](#knowledge-files) by heading and values, and names that
  sound like a password. A column goes, or stays with a reason where the organisation's rule is `ask`; a single value elsewhere
  is hidden.
- **The key** (`compare.ts`, pure): up to five columns that tell the rows apart; `guessKey` proposes the fewest. Key values are compared
  as text (`007` is not `7`), other values are equal when they are the same plain number.
- **Versions** (`store.ts`): only the rows of the newest import are kept. `followSources` compares each source with the value it rests on,
  so a value that is back is no change; the source finds its row by the key values it was named with. Locks: the table, then the source.
- **Import again** carries the `version` that was seen (409 `conflict`, `changed_meanwhile`). A day before the last export's is refused.
- **Candidates** (`ask.ts`, `candidates.ts`): the runner's `codeGraph:settingTables` through the project's agent machine; the answer is checked like
  that of `code-uses`. The `select` leaves out columns whose names sound private or secret. Nexgile never runs it.
- **For agents** (`agent.ts`, `src/mcp/tools/read-config-tables.ts`): tables, rows by 30,000 characters, candidates and the changed values of a
  document, inside `<untrusted_config_table>` tags. A suggestion's source with `cell` must have the value of the table.
- **Routes** (`routes.ts`, `service.ts`): `specs.configTables.{list,check,create,candidates,get,import,remove}`; a source of the kind `config_row` goes
  through `specs.sources.{add,confirm,remove}`. 422 `config_table_refused` with `details.reason`. Reading is for everyone with a role on
  the project, importing and removing for who edits its documents.
- **Removing** deletes the rows and keeps what sources rest on. A table of the same name and system that is imported later is
  the same one again.
- **Kill switch** `specs.config_tables` (default on): nothing is imported and nothing new can be named; sources stay as they are. Audit:
  `specs.config_table.{imported,removed}` with counts only. No name of a column, value or statement is in a log line, an audit row or a label.
- **Lists of feature flags** (DBR-5, #1016, [docs/specs/feature-flags.md](../../docs/specs/feature-flags.md), migration
  `0325_feature_flag_states.sql`) are tables with `kind = 'flags'`. `flags-file.ts` (pure) reads CSV, workbooks, JSON and the exports of two tools
  into the five columns flag, environment, state, since and detail, before anything else sees the file; the key is flag and
  environment. `flags.ts` puts the rows together by flag, with the rules of feature documents that name one
  (`@nexgile/spec-model/feature-flags`, which also has the words for each path, so that the page, the agent and the rubric say
  the same). `flag-reads.ts` asks the runner's `codeGraph:flagReads`; `flags-agent.ts` is what `read_config_tables` answers. Routes:
  `specs.configTables.{flags,flagReads}`, 409 `not_flags` for another table.
- **Plans of batch jobs** (DBR-6, #1017, [docs/specs/batch-jobs.md](../../docs/specs/batch-jobs.md), migrations `0345_job_plans.sql` and
  `0346_job_plans_document_index.sql`) are tables with `kind = 'jobs'` and the columns of `@nexgile/spec-model/job-plan`. `jobs-file.ts` (pure) reads
  tables and JSON, `jobs-scheduler.ts` Control-M and Windows, `jobs-cron.ts` a crontab; of a command only its program's name is kept. The order,
  the chains, the circles and the estimates come from `planOf` of `@nexgile/spec-model/job-plan`, and are never stored (`jobs.ts`).
  `jobs-code.ts` asks the runner's `codeGraph:jobs` and compares (`@nexgile/spec-model/job-plan-code`). `jobs-document.ts` writes the map
  (`@nexgile/spec-model/job-map`) as a system design document once, and after that as suggestions; `jobs-measured.ts` gives the times to the
  measurements. `jobs-agent.ts` is what `read_config_tables` answers. Routes: `specs.configTables.{jobs,jobsCode,jobsDocument,jobsMeasurements}`,
  409 `not_jobs` for another table. Kill switch `specs.job_plans`; audit `specs.config_table.map_written`.
- **Tests**: `__tests__/config-tables.test.ts` (files, keys, comparison, privacy), `flags-file.test.ts`, `jobs-file.test.ts`, `batch-jobs.integration.ts`, `config-tables.integration.ts` (routes, roles, sources),
  `candidates.integration.ts`, `config-tables-agent.integration.ts`, `config-flags.integration.ts`, `flag-reads.integration.ts`, `test/skill-harness` (a rule from
  code and row; a shop with five flags; one chain of a night of 60 jobs), and in the browser `apps/web/e2e/specs/specs-config-tables.e2e.ts`,
  `specs-feature-flags.e2e.ts` and `specs-batch-jobs.e2e.ts`.

## Code that is probably never used

DBR-8 (#1019): `src/specs/unused-code`, migration `0344_unused_code.sql`. What nothing in the code of a repository uses, put together with
what production called, so that a run of reverse engineering leaves dead code out by name. Nothing in a repository is changed. For
people: [docs/specs/unused-code.md](../../docs/specs/unused-code.md).

- **The look** (`ask.ts`): the runner's `codeGraph:unused` through the project's agent machine, checked like the other answers of the code
  graph. It is kept, one row for each connection, so pages, plans and agents need no machine.
- **The lists** (`list-file.ts`, pure): a table (CSV or `.xlsx`) with a name and a number of calls or the day of the last one, LCOV, or the XML of
  Cobertura or JaCoCo. A cell that is no number is refused with its row and never taken for none. Names with personal data or a secret are
  dropped and counted. The file is not kept.
- **What a list says** (`said.ts`, `names.ts`, pure): the calls of each piece of code, 0, or nothing. It errs to "used": any call of a name that can be
  meant counts, and a missing name is "not seen" only for the same kind of thing and only when a name of the list is in this repository. It is
  computed when a list is imported and when the code is looked at (`unused_code_looks.said`), never when a page is read.
- **The classes** (`classify.ts`, pure): `used`, `not_seen`, `candidate` and `probably_unused`; periods that follow each other are joined, and
  one of less than 13 months is `short`. `filesLeftOut`: files in which everything is probably unused and nothing was put back.
- **In a run**: `recovery/plan.ts` counts and names the files (`unused` of `RECOVERY_LEFT_OUT_REASONS`), unless the run was planned `withUnused`; the turn of
  an area is told by what is known at that moment. In a chat `get_code_coverage` with `unused` (`agent.ts`) says it to the agent, and looks anew when the
  last look is more than a day old.
- **Routes** (`routes.ts`, `service.ts`): `specs.unusedCode.{get,look,keep,checkList,importList,removeList}`. Reading is for everyone with a role on the project
  who may read the repository; the rest for who edits its documents. 422 `usage_list_refused` with `details.reason`.
- **Kill switch** `specs.unused_code` (default on). Audit: `specs.usage_list.{imported,removed}` and `specs.unused_code.marked`, with counts only. No name of a
  program, a file or a list is in a log line, an audit row or a label.
- **Tests**: `__tests__/{list-file,classify,agent}.test.ts`, `unused-code.integration.ts`, `../recovery/__tests__/{plan,prompt}.test.ts`, `test/skill-harness` (an old
  system with dead code), and in the browser `apps/web/e2e/specs/specs-unused-code.e2e.ts`.

## Search

`src/specs/search/` is the search in Specs (SPC-14): one search over a project's or an organisation's spec documents,
product, steering and system design documents, comments and work items, answering only what the person may read.
People read about it, with the query syntax and filters, in [docs/specs/search.md](../../docs/specs/search.md).

**Endpoint** (`packages/platform-client/src/schemas/specs-search.ts`):
`GET /api/v1/orgs/:orgId/specs-search?q=&projectId=&type=&cursor=&limit=` (`specs.search.query`, `routes.ts`), for
every member (`specs.search`) and tokens holding `specs:read`; `q` 1 to 200 characters, `limit` 1 to 50, 10 pages at
most (400 `validation_failed` otherwise); 30 searches a minute per person and 120 per token (429); a `projectId` the
person cannot view, or another organisation, is 404. The MCP tool `search_specs` (`src/mcp/tools/search-specs.ts`)
runs the same search as the token's person.

- **Index** (`chunking.ts`, `indexer.ts`, `index.ts`, `jobs.ts`; migration `0075_specs_search.sql`). Documents are cut
  under their headings into chunks of at most 2,000 characters after each materialization (SPC-02's
  `onDocumentMaterialized('search.index')`); comments and work items are written by the PLT-02 job
  `specs.activity.search.index` (SPC-01's activity subscriber); only chunks whose sha256 changed are written. Deletions
  remove chunks in the deleting transaction (trigger `spec_search_forget`). `specs.search.verify` (every 10 minutes)
  repairs the last hour; `bun run specs:search:reindex [--project <id>]` (`scripts/specs-search-reindex.ts`,
  `reindex.ts`) rebuilds everything, resumable, and records `specs.search.reindexed`.
- **Query** (`query.ts`, `marks.ts`; migration `0076_specs_search_query.sql`). The projects the person can view are read
  first (`viewableProjectCondition`), then the `spec_search_languages` function (migration `0160_search_languages.sql`),
  `security definer` so the GIN indexes serve `@@`
  under row-level security, reads only those projects' chunks of the transaction's organisation, applies the filters
  of the box (`parseSpecsSearchQuery` in platform-client), ranks (item key or spec slug typed alone first, then heading
  or title matches, then `ts_rank_cd`) and makes snippets with `ts_headline` between U+E000 and U+E001, which
  `snippetMarks` turns into plain text and `[start, end)` ranges. `statement_timeout` is 3 s: a slower search answers
  503 `unavailable`, `Retry-After: 5`, `details.reason` `search_timeout`.
- **Languages** (LNG-2, `src/text-search/`, both searches). `language.ts` tells one of eleven languages from its script and
  its small words, with no library and no request; `passage.ts` turns that into PostgreSQL configurations for a chunk
  (200 characters or more: its own language; shorter or unclear: its document's too; nothing told: English and the
  organisation's others); `words.ts` cuts Chinese, Japanese, Korean and Thai into overlapping pairs of characters, reads
  full-width letters as plain ones, and takes a question apart (`readQuestion`), which `search_query` (SQL) builds in
  each configuration; `highlight.ts` marks matches in text without spaces, which `ts_headline` cannot. A chunk that is
  English alone keeps `search_words` null and is served by the old `tsv`, so an English organisation keeps its plan,
  its results and their order. `store.ts` keeps the configurations an organisation uses (`organizations.search_configs`).
  The job `search.languages` (`rebuild.ts`, every 60 s, 45 s a run, `db.system('search.languages')`) reads the chunks from
  before again; log events `search.languages_read` and `search.languages_failed`, ids and counts only. Kill switch
  `specs.search_languages`: off, both searches ask every chunk's `tsv` as before. `scripts/search-languages-bench.ts` measures
  searches while 200,000 chunks are read again. Another language: its code in `KNOWLEDGE_LANGUAGES`
  (`packages/platform-client`), its small words in `language.ts`, its configuration in `passage.ts`, and a migration that
  widens the three checks of 0160.
- **Observability.** `specs_search_index_lag_seconds`, `specs_search_chunks`, `specs_search_results_empty_total{route}`,
  `specs_search_timeouts_total{route}`; log events `specs.search.indexed`, `specs.search.index_failed`,
  `specs.search.verified` and `specs.search.timeout`, never with document text or search words; alerts
  `SpecsSearchIndexBehind` and `SpecsSearchSlow` in `infra/observability/alerts/specs.yaml`
  ([index runbook](../../docs/runbooks/specs-search-index.md), [slow runbook](../../docs/runbooks/specs-search-slow.md)).

**Tests.** `src/specs/search/__tests__/`: `chunking.test.ts`, `filters.test.ts` (the box's filters, the request rules,
the cursor), `snippet-marks.test.ts`, `search-verbs.test.ts`, `alerts.test.ts`, and against PostgreSQL
`search-index.integration.ts` (the indexer, deletes and restores, the verify job, the reindex script, index lag) and
`search.integration.ts` (ranking, stemming and phrases, filters, permissions, pending suggestions, the route's rules and
limits, hostile queries, the timeout, the MCP tool, and the time of 100 searches over 200,000 chunks with the plan);
`scripts/__tests__/specs-search-reindex.test.ts`; the isolation fixture in `test/isolation-fixtures.ts`. The languages of
both searches: `src/text-search/__tests__/`, with `search-languages.integration.ts` against PostgreSQL (both searches in
seven languages, English unchanged over 300 questions, a file's language corrected, the job, the kill switch).

## Test cases

`src/testing/` is the Tests module (TST-1, [docs/specs/tests.md](../../docs/specs/tests.md)): a project's test cases
(`TC-<n>`), their labels, linked work items and acceptance criteria, history and discussion. The tables are
`test_cases`, `test_counters`, `test_case_labels`, `test_case_work_items`, `test_case_criteria`, `test_case_events`
and `test_comments` (migration `0096_specs_tests.sql`); the shapes and limits (`TEST_LIMITS`) are in
`packages/platform-client/src/schemas/specs-tests.ts`.

- `authz.ts`: the resource-only actions `tests.read` (every project role), `tests.comment` (Commenter and up),
  `tests.write` (Editor and up) and `tests.manage` (Admin and Owner), from SPC-01's effective role; the resolvers
  `tests_project`, `test_case` (a deleted case is not found), `test_run` and `test_execution` (TST-3; a deleted run and
  its executions are not found), and `test_bug` (TST-5; a deleted bug is not found). Token and OAuth scopes only narrow
  them.
- `store.ts` the queries (the list's filters and grouping, offset cursors, the criteria counts), `service.ts` the
  checks and changes (each writes `test_case_events` and its activity and audit row with `recordSpecsEvent` in the
  same transaction), `routes.ts` the handlers. Search indexes a case's key and title (`specs/search/indexer.ts`,
  `indexTestCase`); the MCP read tools are `mcp/tools/list-test-cases.ts` and `get-test-case.ts`.

**Endpoints** (all under `/api/v1/orgs/:orgId`; session, personal API token or OAuth with `specs:read` for reads and
`specs:write` for writes, except delete):

| Method and path | Route id | Who |
|---|---|---|
| `GET /spec-projects/:projectId/test-cases?q&status&assignee&label&workItem&criterion&groupBy&limit&cursor` | `specs.testCases.list` | `tests.read` |
| `POST /spec-projects/:projectId/test-cases` | `specs.testCases.create` (201, `Idempotency-Key`) | `tests.write` |
| `POST /spec-projects/:projectId/test-cases/bulk` | `specs.testCases.bulk` | `tests.write`; with `delete`, `tests.manage` (session only) |
| `GET /spec-projects/:projectId/test-criteria?specId` | `specs.testCases.criteria` | `tests.read` |
| `GET /test-cases/:caseId` | `specs.testCases.get` | `tests.read` |
| `PATCH /test-cases/:caseId` `{ version, … }` | `specs.testCases.update` | `tests.write` |
| `DELETE /test-cases/:caseId` | `specs.testCases.delete` (session only) | `tests.manage` |
| `GET /test-cases/:caseId/history` | `specs.testCases.history` | `tests.read` |
| `GET /test-cases/:caseId/comments` | `specs.testCases.comments` | `tests.read` |
| `POST /test-cases/:caseId/comments` | `specs.testCases.comment` (201, `Idempotency-Key`) | `tests.comment` |
| `GET /test-cases/:caseId/attachments` | `specs.testCases.attachments` | `tests.read` |
| `GET /spec-projects/:projectId/line-tests?item=` (up to 50 items) | `specs.lineTests.list` (WRK-3) | `tests.read` |
| `POST /spec-projects/:projectId/line-tests` `{ item, line, add?, remove? }` | `specs.lineTests.change` | `tests.write` |

Anyone without a role on the project, and anyone of another organisation, gets 404; signed out, 401. Limits: 5,000
live cases a project, 50 steps a case (4,000 characters each text), 20 labels, 50 work items, 100 criteria; reads 600
and writes 120 a minute per person, comments 30 a minute. 422 `invalid_test_case` names the field and the rule; 409
`version_conflict` carries the case as it is now (`details.current`); bulk changes are all or nothing (404 with
`details.missing`). Notifications (PLT-12): `specs.test_case.assigned` to a new default assignee other than the one
acting, `specs.test_case.mentioned` to each person mentioned. A member removed from the project, or whose new role may
not write test cases, is cleared as default assignee (`specs/members.ts`). OPS-16's `specs.tests` off is 403
`feature_disabled` on every route, `feature_disabled` from the two MCP tools, and no test case in search.

**The lines of a work item** (WRK-3, `line-tests.ts`, `line-tests-routes.ts`, `specs/work-items/lines.ts` and `ticks.ts`; tables
`test_case_item_lines` and `work_item_ticks`, migration `0459_line_tests.sql`). A line of an item's Done when is a criterion of its spec,
linked to a case in `test_case_criteria`, or one of the item's own, which has no id: it is known by the hash of its words
(`wordingKey`), and `carryLineTests` takes its cases along when an edit words it anew. `specs.lineTests.list` answers the state of each line, the
worst first, from the last result of each case on the product itself. A tick is a person's: `specs.workItems.tick` takes the words that were
ticked and answers 409 `conflict` (`reason: reworded`) when the line says something else by now, and no result, run or program sets one.

A case's files are SPC-17 attachments with target `test_case` (Attachments above): 20 a case, uploaded with
`specs.attachments.create` by someone with `tests.write`, listed with `specs.testCases.attachments`; a deleted case's
files answer 404 and the attachments sweep removes them. `specs.testCases.criteria` answers each criterion's id and
text (`criteria`, document order, at most 2,000) besides the counts, for the case page's picker; the web app's Tests
tab is `apps/web/src/specs/tests/` ([docs/specs/tests.md](../../docs/specs/tests.md#in-the-web-app)).

**Cases from another tool** (DBR-7, [docs/specs/tests.md](../../docs/specs/tests.md#cases-from-another-tool)): `imports/`, migration
`0318_test_case_imports.sql`. The file is the body of `specs.testCases.import`, and what its columns mean is in the query.

- `table.ts` (bytes to cells), `columns.ts` (the presets of qTest, ALM and Zephyr; which columns to propose), `cell-text.ts` (HTML of
  the tools to Markdown, the steps of one cell) and `cases.ts` (rows to cases; the rows that cannot be read) are pure. The file is read before a
  transaction opens.
- `service.ts` compares each case with what the last import wrote, by a digest of each part (`test_case_origins.imported`), and writes
  many at a time with `store.ts`. `check=true` answers the same without writing. One row in the activity and the audit log for a file.
- **Kill switch** `specs.test_case_import`. **Tests**: `imports/__tests__/imports.test.ts`, `__tests__/test-imports.integration.ts` (1,000 cases
  twice, limits, both sides changed, roles), and in the browser `apps/web/e2e/specs/specs-test-imports.e2e.ts`.

**Rules of cases** (DBR-7, [docs/specs/tests.md](../../docs/specs/tests.md#cases-and-rules)): `rules.ts` and `rule-routes.ts`
(`specs.testCaseRules.{list,decide,find,ofCase,link,unlink}`), migration `0319_test_case_rules.sql`.

- A link names a row of `feature_rules`, so it follows the rule when its words change. `proposed` waits, `accepted` counts, `declined` is
  kept and never proposed again. The agent proposes with `propose_test_links` (`src/mcp/tools/propose-test-links.ts`).
- `rule-rows.ts` says in SQL when a link counts. Read by `specs/impact/nexgile.ts`, `specs/feature-connected.ts` and `specs/controls/chain.ts`.
- `area_limit` checks both ends, the case and the rule. The routes are not for somebody with a part of the project.
- **Kill switch** `specs.test_case_rules`; accepted links count on. **Tests**: `__tests__/test-rules.integration.ts`,
  `test/mcp-test-links.integration.ts`.

**Test runs** (TST-3, [docs/specs/tests.md](../../docs/specs/tests.md#test-runs)): `runs.ts` the rules and changes
(each writes `test_execution_events` and its activity and audit row in the same transaction), `run-store.ts` the
queries and answers, `run-csv.ts` the export. The resolvers `test_run` and `test_execution` give the project's
actions (a deleted run, and its executions, are not found); what needs the run's owner or `tests.manage` besides
(`RunRights`) is checked in `runs.ts`.

| Method and path | Route id | Who |
|---|---|---|
| `GET /spec-projects/:projectId/test-runs?q&status&owner&createdAfter&createdBefore&limit&cursor` | `specs.testRuns.list` | `tests.read` |
| `POST /spec-projects/:projectId/test-runs` | `specs.testRuns.create` (201, `Idempotency-Key`) | `tests.write` |
| `GET /test-runs/:runId` | `specs.testRuns.get` | `tests.read` |
| `PATCH /test-runs/:runId` `{ version, name?, environment?, ownerId? }` | `specs.testRuns.update` | `tests.write`; a new owner: the owner or `tests.manage` |
| `DELETE /test-runs/:runId` | `specs.testRuns.delete` (session only) | `tests.manage` |
| `POST /test-runs/:runId/cases` | `specs.testRuns.addCases` | `tests.write`; a `testerId`: the owner or `tests.manage` |
| `POST /test-runs/:runId/start` | `specs.testRuns.start` | `tests.write` |
| `POST /test-runs/:runId/end` | `specs.testRuns.end` | `tests.write`, and the owner or `tests.manage` |
| `GET /test-runs/:runId/executions?q&result&tester&groupBy&limit&cursor` | `specs.testRuns.executions` | `tests.read` |
| `POST /test-runs/:runId/executions/assign` | `specs.testRuns.assign` | `tests.write`, and the owner or `tests.manage` |
| `GET /test-runs/:runId/export.csv` | `specs.testRuns.export` (10 a minute) | `tests.read` |
| `GET /test-executions/:executionId` | `specs.testExecutions.get` | `tests.read` |
| `PATCH /test-executions/:executionId` `{ version, result?, comment?, testerId?, startedAt? }` | `specs.testExecutions.update` | `tests.write` on an execution of the caller or of nobody; another tester's, or a new tester: the owner or `tests.manage` |
| `GET /test-executions/:executionId/attachments` | `specs.testExecutions.attachments` | `tests.read`: the evidence (Attachments above) |
| `GET /test-cases/:caseId/executions` | `specs.testCases.executions` | `tests.read` |

Evidence (TST-3.2): SPC-17 attachments with target `test_execution`, 10 an execution, a work item's types and MP4 or
WebM videos up to `ATTACHMENT_LIMITS.maxVideoBytes` (100 MB, the documents' limit), never a prototype; uploaded and
deleted by whoever may record on the execution (`evidenceTarget` in `runs.ts`), locked with a Completed run.

Limits: 500 executions a run (422 `limit_reached`, `executions_per_run`), names and environments of 200 characters,
comments of 10,000. Only Active cases (422 `cases_not_active` with `details.cases`, or `skipInactive`); a result other
than Pass needs a comment (422 `comment_required`); Untested clears the comment and deletes the execution's
`test_execution` attachments in the same transaction; the first result starts a Draft run; a Completed run answers 409
`run_completed` to every change, and ending a run not in progress 409 `run_not_in_progress`. Notification (PLT-12):
`specs.test_run.assigned` to each tester given executions by someone else, once per batch. A member removed from the
project, or whose new role may not write tests, stops being the tester of their Untested executions in runs not
completed. Each CSV download writes `specs.test_run.exported` (the number of rows). The `specs.tests` kill switch
covers every route.

**Run with agent** (TST-4.2, [docs/specs/tests.md](../../docs/specs/tests.md#running-cases-with-the-agent)):
`agent-run.ts` runs a test run's executions one turn each, in order, in the project's agent workspace's browser
(TST-4.1's runner channel `specs:runTestExecution`), as the person who started it. The table is `test_agent_runs`
(migration `0132_specs_test_agent_runs.sql`; one queued or running per project, a unique index), and a turn's token is
HND-06's internal agent token bound to the agent run and the execution (`oauth_tokens.test_agent_run_id` and
`test_execution_id`, `mcp/test-turn.ts`): it lists `get_test_case`, `record_test_result` and `file_bug` only, and
records only its own execution, with source `agent`.

| Method and path | Route id | Who |
|---|---|---|
| `GET /test-runs/:runId/agent-run` | `specs.testRuns.agentRunGet` (the latest agent run, `mayStart`, `mayStop`) | `tests.read` |
| `POST /test-runs/:runId/agent-run` `{ environmentUrl, browserEnvironment?, notes?, executionIds? }` | `specs.testRuns.agentRun` (201, `Idempotency-Key`; kill switch `specs.tests_agent`) | `tests.write`; executions given to another tester: the owner or `tests.manage` |
| `POST /test-runs/:runId/agent-run/stop` | `specs.testRuns.agentRunStop` | `tests.write`, and the starter, the owner or `tests.manage` |

Refusals: 409 `run_not_in_progress`, 422 `invalid_agent_run` (`details.field` and `rule`: the address must be http or
https on port 80 or 443 with no user name or password, or in development a `host:port` of the stack's own list,
`host.docker.internal:4120`, where the fake model front serves a test's fixture web app; the executions Untested ones
of the run the person may record), 422 `host_not_allowed` (`details.host`, `details.settingsPath`), 409 `agent_not_ready`, 409 `agent_run_active`.
The worker's job `tests.agent_run.execution` runs one turn and waits for its result in the process
(`specs:testExecutionFinished`; the agent run read every 2 s for Stop, the kill switch every 10 s), stores the turn's
evidence as `test_execution` attachments, records Blocked a turn that ended without a result (time limit, cost limit,
or none recorded), and enqueues the next; `tests.agent_run.watchdog` ends a turn nobody waits for (`lost`). Limits:
`SPECS_TEST_AGENT_*` ([docs/cloud/limits.md](../../docs/cloud/limits.md)). Audit: `specs.test_agent_run.started`,
`.stopped` and `.finished`, with ids, counts and the cost, never the notes or the address.

**Test accounts of the test agent** (#793, [ADR 0016](../../docs/adr/0016-test-accounts-for-the-test-agent.md),
[docs/specs/tests.md](../../docs/specs/tests.md#test-accounts-of-the-test-agent-793)): `test-accounts.ts` keeps a
project admin's approval of the agent workspace's `.nexgile/browser.json` (`spec_test_account_approvals`, its digest)
and the `secret:<key>` values (`spec_test_account_secrets`, encrypted with the organisation's key, label
`spec-test-account`; migration `0146_spec_test_accounts.sql`). `testAccountsForTurn` decrypts them for each
`specs:runTestExecution` turn (`testAccounts`), only for a project that has either. The file is read from the agent
workspace through the runner channel `specs:testAccountsFile` (30 s); without repositories or an agent workspace the
answer says so without calling a runner.

| Method and path | Route id | Who |
|---|---|---|
| `GET /spec-projects/:projectId/test-accounts` | `specs.testAccounts.get` (the approval, the keys with a value, `mayManage`) | `tests.read` (an API token with `specs:read` too) |
| `GET /spec-projects/:projectId/test-accounts/file` | `specs.testAccounts.file` (the file and its state; 20 a minute; 503 `unavailable` `runner_…`) | `tests.manage`, session |
| `PUT /spec-projects/:projectId/test-accounts/approval` `{ digest }` | `specs.testAccounts.approve` (409 `test_accounts_file_changed`, `test_accounts_nothing_to_approve`) | `tests.manage`, session |
| `DELETE /spec-projects/:projectId/test-accounts/approval` | `specs.testAccounts.revoke` | `tests.manage`, session |
| `PUT /spec-projects/:projectId/test-accounts/secrets/:key` `{ value }` | `specs.testAccounts.setSecret` (422 `invalid_test_account`; `Cache-Control: no-store`) | `tests.manage`, session |
| `DELETE /spec-projects/:projectId/test-accounts/secrets/:key` | `specs.testAccounts.deleteSecret` (404 when there is none) | `tests.manage`, session |

Audit: `specs.test_accounts.approved`, `.revoked`, `.secret_set` and `.secret_deleted` (the key as `testAccount`, the
digests, the file's repository path; never a value). The `specs.tests` kill switch covers every route.

**Bugs** (TST-5, [docs/specs/tests.md](../../docs/specs/tests.md#bugs)): `bugs.ts` the rules and changes (each writes
`test_bug_events` and its activity and audit row in the same transaction), `bug-store.ts` the queries and answers.
The tables are `test_bugs`, `test_bug_work_items` and `test_bug_events` (migration `0122_specs_test_bugs.sql`;
comments in `test_comments` with target `test_bug`, files as SPC-17 attachments with target `test_bug`). The resolver
`test_bug` gives the project's actions (a deleted bug is not found).

| Method and path | Route id | Who |
|---|---|---|
| `GET /spec-projects/:projectId/test-bugs?q&status&assignee&reporter&run&execution&case&limit&cursor` | `specs.testBugs.list` | `tests.read` |
| `POST /spec-projects/:projectId/test-bugs` `{ description, title?, assigneeId?, runId?, executionId? }` | `specs.testBugs.create` (201, `Idempotency-Key`) | `tests.write` |
| `GET /test-bugs/:bugId` | `specs.testBugs.get` (with `allowed` and `mayCreateWorkItem`) | `tests.read` |
| `PATCH /test-bugs/:bugId` `{ version, title?, description?, status?, declinedReason?, assigneeId? }` | `specs.testBugs.update` | `tests.write` |
| `DELETE /test-bugs/:bugId` | `specs.testBugs.delete` (session only) | `tests.manage` |
| `POST /test-bugs/:bugId/work-items` `{ workItem }` or `{ create: true }` | `specs.testBugs.linkWorkItem` (201) | `tests.write`; `create` also `specs.workItem.write` (`mayWriteWorkItems`) |
| `DELETE /test-bugs/:bugId/work-items/:workItemId` | `specs.testBugs.unlinkWorkItem` | `tests.write` |
| `GET /test-bugs/:bugId/history` | `specs.testBugs.history` | `tests.read` |
| `GET /test-bugs/:bugId/comments` | `specs.testBugs.comments` | `tests.read` |
| `POST /test-bugs/:bugId/comments` | `specs.testBugs.comment` (201, `Idempotency-Key`) | `tests.comment` |
| `GET /test-bugs/:bugId/attachments` | `specs.testBugs.attachments` | `tests.read` |
| `POST /test-bugs/:bugId/regression-case` | `specs.testBugs.regressionCase` (201, `Idempotency-Key`; answers the case) | `tests.write` |

**Report & file bug** is `fileBug` on `specs.testExecutions.update` (`recordResult`): the result and the bug in one
transaction, the answer's `filedBug` naming the bug. Limits (`TEST_BUG_LIMITS`): 20,000 live bugs a project
(`bugs_per_project`), descriptions of 1 to 20,000 characters, titles of 300 on one line, decline reasons of 2,000, 20
work items a bug (`work_items_per_bug`), 20 files, the execution's 10 evidence files linked; 422 `invalid_test_bug`
names the field and the rule. Notifications (PLT-12): `specs.test_bug.assigned` to a new assignee other than the one
acting, `specs.test_bug.mentioned` to each person a comment of the discussion mentions (not its author; once in five minutes). Audit and activity verbs: `specs.test_bug.created`, `.updated`, `.resolved`, `.deleted`, `.commented`.

Resolution: `startTestBugs` (main.ts) subscribes `tests.bug-resolution` to the project activity (`onSpecsActivity`, job
`specs.activity.tests.bug_resolution`, run by the worker). On a work item's status change, deletion or a link removed,
`settleBugsOfItem` resolves each Unresolved or Planned bug whose live linked items (not canceled, not deleted) are all
Done, with source `automation` and a comment that a retest is needed; a Declined bug is never changed. It skips an
organisation while `specs.tests` is off for it.

Regression tests (TST-7, [docs/specs/tests.md](../../docs/specs/tests.md#regression-tests-from-bugs)):
`testing/regression.ts` makes **Create regression test**'s Draft case (`createRegressionCase`: TST-1's `createTestCase`
with `blankSteps` for a bug without an execution, the execution's copy of the case's steps, the expected behaviour
`expectedOfBug` reads from the description) and links a bug to a case (`linkBugCase`, table `test_bug_cases`,
migration `0138_test_bug_cases.sql`, 50 cases a bug: `cases_per_bug`). A bug's answer has `regressionCases`, a case's
`bugs`. `updateTestCase` refuses to make a case Active while a step lacks its action or expected result (rule
`step_incomplete`). Ask the agent's `propose_test_cases` takes `update` (a change of one case, applied with
`updateTestCase` at the version proposed) and `bug` (each case made or changed is linked when the proposal is applied,
`agent-chat/proposals.ts`); the chat context `testBug` gives the agent the bug first (`agent-chat/context.ts`, while
`specs.tests` is on and the person has `tests.read`).

The agent files bugs with the MCP tool `file_bug` (`mcp/tools/file-bug.ts`): agent-only (the Ask the agent turn's
token with `specs:write`), `checkTurnWrite` (the chat's project, the answer streaming, `specs.agent_writes`), the
person's `tests.write`, source `agent` with reference `agent-chat:<chat>:<answer>`, 10 an answer
(`TEST_BUG_LIMITS.agentBugsPerTurn`). The `specs.tests` kill switch covers every bug route, `file_bug` and the
resolution.

## Automations

`src/automations/` is a spec project's cloud automations (SAG-04): a trigger (a schedule, a time, a push, a project
event), one action (an agent job, a cloud task, a signed webhook or, AUTO-1, the project agent with a prompt), the member it runs as and the restrictions they
agreed to. The tables are `automations`, `automation_runs` and `automation_debounce`, and two columns of
`organizations` (migration `0074_automations.sql`), and `automation_case_debounce` (TST-6, migration
`0129_automation_tests_triggers.sql`); the shapes are in `packages/platform-client/src/automations.ts`. The triggers of
approvals and releases (migration `0418_automation_approval_triggers.sql`) read `specs.phase.review_requested`,
`.approved`, `.reopened` and `specs.release.frozen` from the project's activity, as those of a project event do.

- `rules.ts` is what needs no database: `effectivePermissions` (the run-as person's project role now, narrowed by the
  restrictions they agreed to: an agent job needs `specs.document.suggest`, a cloud task and a webhook Editor and above,
  and changing work item status and opening pull requests also need their restriction), `riskyChanges` (the risky
  settings an edit sets or changes), `nextRunAs` (who runs it after an edit, and who must press Take over),
  `automationState`, `scheduleProblem` and `nextRunTime` (croner, 5-field cron, an IANA timezone), and
  `loopGuardTrips`.
- `store.ts` is the queries, `service.ts` the checks and changes (each with its own audit row in the same
  transaction), `routes.ts` the handlers, `authz.ts` the resolvers, `privacy.ts` the deletion step and export part,
  `triggers/` what starts runs (below).

**Endpoints** (schemas and route ids in `packages/platform-client/src/schemas/specs-automations.ts`, all under
`/api/v1/orgs/:orgId`, session only):

| Method and path | Route id | Who |
|---|---|---|
| `GET /spec-projects/:projectId/automations` | `specs.automations.list` | `automations.read` (every project role) |
| `POST /spec-projects/:projectId/automations` | `specs.automations.create` (201, `Idempotency-Key`) | `automations.manage` (Editor and above); risky settings: project Admin or Owner |
| `GET /automations/:automationId` | `specs.automations.get` | `automations.read` |
| `PATCH /automations/:automationId` `{ expectedUpdatedAt, … }` | `specs.automations.update` | `automations.manage`; changed risky settings: project Admin or Owner |
| `DELETE /automations/:automationId` | `specs.automations.delete` | `automations.manage` |
| `POST /automations/:automationId/enable`, `/disable` | `specs.automations.enable`, `.disable` | `automations.manage` |
| `POST /automations/:automationId/run-now` | `specs.automations.runNow` (202, `Idempotency-Key`) | `automations.manage` |
| `GET /automations/:automationId/test-records?triggerIndex&q` | `specs.automations.testRecords` | `automations.manage` |
| `POST /automations/:automationId/test` `{ triggerIndex, recordId }` | `specs.automations.test` (202, `Idempotency-Key`) | `automations.manage` |
| `POST /automations/:automationId/run-as/accept` | `specs.automations.acceptRunAs` | the member asked to press Take over |
| `GET /automations/:automationId/runs?cursor&status` | `specs.automations.runs` | `automations.read` |
| `GET /automations/:automationId/notes` | `specs.automations.notes` (LRN-3) | `automations.read` |
| `PATCH /automations/:automationId/notes` `{ changes, keeps? }` | `specs.automations.changeNotes` (`Idempotency-Key`) | `automations.manage` |
| `GET /automations/:automationId/notes/versions?cursor` | `specs.automations.noteVersions` | `automations.read` |
| `POST /automations/:automationId/notes/restore` `{ version, seen }` | `specs.automations.restoreNotes` | `automations.manage` |
| `GET /automations/:automationId/reads?cursor` | `specs.automations.reads` (LRN-4: what each run of **Improve our skills** read) | `automations.read` |
| `GET /automation-runs/:runId` | `specs.automations.run` (with `pendingCalls` and `canDecide`) | `automations.read` |
| `POST /automation-runs/:runId/pending-calls/:callId/approve` | `specs.automations.approveCall` | `automations.read`, then the run-as person or a project Admin or Owner (else 403) |
| `POST /automation-runs/:runId/pending-calls/:callId/reject` `{ note? }` | `specs.automations.rejectCall` | the same |
| `GET /spec-projects/:projectId/recommended-automations` | `specs.automations.recommended` (with `canManage`) | `automations.read` |
| `POST /spec-projects/:projectId/recommended-automations/:entryId/add` `{ repositoryId?, firstRun? }` | `specs.automations.addRecommended` (201, `Idempotency-Key`; with `firstRun`, the run it started) | `automations.manage` |
| `POST /automations/:automationId/recommended-update` `{ version }` | `specs.automations.updateRecommended` | `automations.manage` |
| `GET /spec-projects/:projectId/automations/overview` | `specs.automations.overview` (LRN-1: the figures of this month and the one before, the six lines, the facts of each automation) | `automations.read` |
| `GET /spec-projects/:projectId/automation-runs?month&of&automationId&cursor` | `specs.automations.projectRuns` (LRN-1: the runs behind a figure, with their number and cost) | `automations.read` |
| `POST /spec-projects/:projectId/automation-lines/:lineId` `{ on, maxCostUsdPerMonth? }` | `specs.automations.switchLine` (LRN-1, `Idempotency-Key`; what it changed) | `automations.manage`; `build` on: project Admin or Owner |
| `GET /spec-projects/:projectId/code-drift-offer` | `specs.automations.codeDriftOffer` (RPO-13: the offer with its costs, or whom to ask, or neither) | `automations.read` |
| `POST /spec-projects/:projectId/code-drift-offer/turn-on` | `specs.automations.turnOnCodeDrift` (`Idempotency-Key`; what is on now, with each first check; an empty list when nothing was left to turn on) | `automations.manage` |
| `GET /spec-projects/:projectId/automation-offers` | `specs.automations.offers` (SWI-1: what the caller is offered now, with its cause and cost, and what came of their last presses; nothing for who may not switch automations) | `automations.read` |
| `POST /spec-projects/:projectId/automation-offers/:offer` | `specs.automations.answerOffer` (`yes`, `not_now` or `never`, for the whole project; 409 `offer_answered` when somebody was first) | `automations.manage` |
| `POST /spec-projects/:projectId/automation-offers/:offer/try` | `specs.automations.tryOffer` (its first work as Tests; switches nothing on) | `automations.manage` |
| `POST /spec-projects/:projectId/automation-offers/:offer/close` | `specs.automations.closeOffer` (the caller has read what came of it) | `automations.manage` |
| `POST /spec-projects/:projectId/code-drift-offer/not-now` | `specs.automations.hideCodeDriftOffer` (answers the offer as it is then) | `automations.manage` |
| `GET /automations-pause` | `specs.automations.pauseState` | every member (`org.read`) |
| `POST /automations/pause`, `/resume` | `specs.automations.pauseAll`, `.resumeAll` | `automations.pause` (organisation Owners and Admins) |

Anyone without a role on the project, and anyone of another organisation, gets 404; signed out, 401. Rate limits per
person: create, edit, delete, on and off, Take over, approve and reject 60 an hour; Run now and Test 30 an hour; Pause all and
Resume 10 a minute; reads (the Test records too) 120 a minute; Add, the update, Turn on and Not now of the offer count as edits. OPS-16's `specs.automations` off is 403
`feature_disabled` on create, Add, turn on, Run now and Test.

**Recommended automations** (AUTO-2.1, `recommended.ts`, `recommended-catalogue.ts`, migration `0114`): the catalogue
of ready `agent_prompt` automations ships in code (`packages/spec-model/src/automations/recommended.ts`; each entry an
id, a version, a name, a description, a skill, a trigger, the instructions, the tools' settings and restrictions) and
is `AppDeps.recommendedAutomations` (tests pass fixture entries). An entry whose skill does not ship is not listed: the
skills that ship are SSK-3's built-in skills (`BUILTIN_SKILLS`, the writing rules among them; `builtinSkillShips`). Add creates the automation as the caller, turned off, through `createAutomation` (its checks, the
project's lock, its audit row with `recommended_id` and `recommended_version`) and records the entry and its version
in `automations.recommended_id` and `recommended_version`; an entry that runs on code pushes names no repository and
takes the project's (`{ repositoryId }`, else 400 `body.repositoryId`). An entry already added (for a code push: on
that repository) is 409 `conflict` `already_added` with the automation's id; an entry not listed, 404. Every
automation answer has `recommended` (`entryId`, `version`, `latestVersion`, `updateAvailable`). The update takes the
version the person confirmed and replaces the action with the entry's through `updateAutomation` (its checks: an Allow
the run-as person may not use is 422), keeping the name, trigger, restrictions, run-as person and whether it is on;
409 `conflict` with `details.reason` `not_recommended`, `not_offered`, `up_to_date` or `version_changed` (with
`latestVersion`). Audit: `automations.recommended_updated` (the entry and both versions). In development only
(`NEXGILE_ENV=development`; AUTO-2.2, `dev-recommended.ts`), the catalogue also holds the entries of the JSON files in
`infra/.data/dev-recommended-automations/` (one entry a file, at most 20, read again when they change), for the browser
test and for trying an entry before its story ships it; a file that does not parse or that the catalogue's checks
refuse is left out with the warning `automations.dev_recommended_skipped` (the file and why). Staging and production
never read the folder.

**The numbers and the six lines** (LRN-1, `overview.ts`, `lines.ts`, `overview-routes.ts`, migration
`0431_automation_switched.sql`; the shapes in `packages/platform-client/src/schemas/specs-automation-overview.ts`). A month is a calendar month in UTC. `figureFilter` is the
one place that says which runs a figure counts (never a skipped one), for the figures and for the list behind them;
everything is counted in the database. Which automation does which line is told by `doesTheSame`
(`packages/spec-model/src/automations/lines.ts`): from what starts it and what it is to do, never from its name. The
switch works under the project's lock and changes nothing when it is asked for what is so already; while something a line
needs is missing it answers 409 `conflict` `needs_repository`, `needs_pushes`, `needs_workspace` or `needs_ai`, and
`org_paused` while the organisation's automations are paused. `automations.switched_by` and `switched_at` hold who
switched an automation on or off last. `maxCostUsdPerMonth` (in the restrictions) is the limit of a month: `startRun`
gives a run no more than what is left (`monthRoom`) and skips it `month_limit` when that is less than a tenth of a run's.

**Detect code drift** (SYNC-1.2, the first entry the app ships: `packages/spec-model/src/automations/recommended/
detect-code-drift.ts`, its skill `builtin/detect-code-drift.md`): a code push with `linkedFilesOnly`,
`report_difference` and `comment_on_document` Allow and `suggest_spec_change` Deny (version 2, DFT-2: version 1 had no `report_difference`,
which takes the setting of `comment_on_document` in the automations that were added from it). An entry may have a `firstRun` (its scope
`design_documents_with_code_links` and its cost per document) and a `flag`, its own kill switch (`specs.code_drift`).
The list answers each entry's `firstRun` for the project (`firstRunOf`: the live design and system design documents
with code links, by the repository their links resolve against, `documentsWithCodeLinksByRepository` in
`src/specs/design-docs/linking.ts`; the estimate is at most 30 of them times the cost per document; `maxCostUsd` is
the entry's run limit). Add with `firstRun: true` (400 `body.firstRun` for an entry without one) starts it in Add's
transaction through `startRun`, as Run now does (the switches, the pauses, the run-as person's access, the limits),
with the trigger summary `{ type: 'first_run', repositoryId, documents }` and the audit row
`automations.run_requested` with `first_run: true`; none when the repository has nothing to read. Add's answer has
`firstRun` (the run, or null). The run's first message says it is the first run (`agent-prompt.ts`), and the agent
finds the documents with `list_linked_documents` without `paths` (`allCodeLinks`). Add also gives the project the
entry's built-in skill when it has no live skill of that name (`addSkillCopy`, as **Add built-in skill**: a project
made before the skill shipped); refused for room or a name, the automation is added all the same. With the entry's
flag off for the organisation (`offeredOf`), it is not listed, Add is 404, the update `not_offered`, and `startRun`
skips the runs of automations added from it `feature_disabled` (`AutomationsEnv.flagEnabled`).

**Offered at the right moment** (SWI-1, `offers/`, switch `specs.full_depth`; the rules in words:
[automations.md](../../docs/specs/automations.md#offered-at-the-right-moment)): `moments.ts` decides what is due and what a person sees of it
(pure), from what `facts.ts` reads (texts' times, messages, and the chances that `chances.ts` writes for a push while nothing compares it:
subscriber `automations.chances`, job `automations.chance`). `service.ts` answers and presses, `price.ts` says what a month costs, `months.ts`
puts it beside the lines of the overview. To offer another line: its id in `AUTOMATION_OFFERS`, its cause in `causeOf`, its first work in
`firstWorkOf`, its tokens in `RUN_TOKENS`, and its texts in the web app.

**The offer to turn it on** (RPO-13, `code-drift-offer.ts`): what is offered, per repository of the project: on GitHub or
GitLab (RPO-2.2; not while `specs.gitlab_pushes` is off) and connected, linked from a design document (`firstRunOf`'s counts), and read by no check (`checksCodeDrift`: on, not
paused, on pushes to it, added from the entry or following its skill). The answer has `offer` for who may add automations,
`ask` (names) for the others, and `runAnswer`: the answer that ended the project's Reverse engineering run
(`spec_workflow_runs.ended_message_id`, written by `saveWorkflowRun` with the step `done` and emptied by any other), when
it is in a live chat of the caller's. No offer while `specs.code_drift`, `specs.code_drift_offer`, `specs.automations` or
`specs.agent_chat` is off, while the organisation's automations are paused, or for 60 days after **Not now**
(`spec_projects.code_drift_offer_hidden_at`, recorded as `specs.code_drift_offer.hidden`). Turn on locks the project's row,
then for each repository adds the entry with its first run and turns it on (`addRecommended`, `setEnabled`), or turns on
the one that is there (`startFirstRun` when it never made its first check), all in one transaction: 403
`feature_disabled`, 409 `org_paused` and 422 `limit_reached` leave nothing behind. `codeDriftState` gives a run's report the
same facts (`codeDrift` of the workflow tools).

**Requirements and design in step** (SYNC-2.2: `recommended/requirements-and-design-in-step.ts`, skill
`requirements-and-design-in-step` of SYNC-2.1): `document_edited` on `requirements`, `bugfix`, `design` and `feature`
(SYNC-2.2 adds `feature` to `AUTOMATION_DOCUMENT_KINDS`) with 10 quiet minutes, version 2 (DFT-2: a contradiction is reported),
`report_difference` and `comment_on_document` Allow and `suggest_spec_change` and `add_comment` Deny, the default restrictions, no first run, and the flag
`specs.design_in_step`. `comment_on_document` holds back a disagreement of its skill that an open thread on the
passage already raises (`sameFinding` of `@nexgile/spec-model/skills/review`: a body starting `Contradicts`,
`Not designed` or `Goes beyond` with the same requirement or criterion number), as it does a review finding.

**Check design references** (SYNC-3: `recommended/check-design-references.ts`, skill `check-design-references`):
`document_edited` on `design` and `system_design` with 10 quiet minutes, version 1, `comment_on_document` Allow and
`suggest_spec_change` and `add_comment` Deny, the default restrictions, no first run, and the flag
`specs.design_references`. Its instructions read the edits with `get_document_changes` (`specs/versions/changes.ts`:
the text now against the newest version whose text differs, by revision then time, compared by SPC-06's
`compareMarkdown`; at most 200 hunks and 200 KB of diff) and the dependants with `list_backlinks`
(`specs/design-docs/dependants.ts`: `backlinksOf`, `#` mentions of the document's registry names in
`spec_document_mentions`, and other components' `depends_on` in `spec_design_components`, in the project, at most 200
documents and 20 ties each, each listed only when the caller may read it). Both need `specs:read` and
`specs.document.read` on the document, as `read_spec_document`. Tests: `recommended.test.ts` (SYNC-3),
`test/mcp-design-references.integration.ts`, `specs/versions/__tests__/changes.test.ts` and the skill harness.

**Weekly decision log** and **Release notes each Friday** (KB-5: `recommended/weekly-decision-log.ts` and
`recommended/release-notes-each-friday.ts`, skills `decision-log` and `release-notes` of KB-4): schedules, Fridays at
15:00 and 16:00 UTC, each version 1, `suggest_spec_change` Allow and `comment_on_document` and `add_comment` Deny, at
most $1 a run and 2 runs a day, no first run, and the flag `specs.knowledge_automations`. Their instructions read the
seven whole days before the run and suggest at the end (`at: end`) of the project's note `Decision log` or
`Release notes`; an automation cannot propose a note, so without one the run suggests nothing and says so. A
schedule's, a set time's or Run now's first message says no record started the run, with its due time
(`agent-prompt.ts`). `suggest_spec_change` with `at: end` refuses `too_large` an addition that would take the document
past its kind's size (`checkRoomAtEnd`): accepted, it could not be stored. Tests: `recommended.test.ts` (KB-5),
`room-at-end.test.ts`, the Add and Test runs in `agent-prompt.integration.ts`, and
`apps/web/e2e/specs/specs-knowledge-automations.e2e.ts`.

**Several triggers and Test** (AUTO-3, `test-runs.ts`, migration `0133`): `automations.triggers` (jsonb, one to five
triggers, no two the same: `AutomationTriggers`) holds every trigger and `trigger` the first, written together; a row
whose `triggers` is null or whose first entry is not `trigger` (written before AUTO-3, or by an older server during a
deploy) reads `[trigger]` (`AUTOMATION_TRIGGERS_SQL`). Create takes `trigger` or `triggers` (exactly one), an edit
either (not both); each trigger is checked at its own path (`body.triggers.<i>.repositoryId`, a duplicate at
`body.triggers.<i>`). The audit row of a create lists every trigger's type when there are several. Matching tries
each trigger of the event's type; one event starts one run (the job keys are unchanged), whose summary names the first
trigger that matched (`triggerIndex`, only with several). An edit waits the shortest quiet period among the edit
triggers it matches; a quiet period ends without a run when the automation's `document_created` run of that document
(or of its spec), or its `test_case_created` run of that case, began after the last edit. A push matches each push trigger of its repository (its job carries
`triggerIndex` and `repositoryId`); `linkedFilesOnly` skips it only when every matched trigger has it. Times:
`next_run_at` is the soonest trigger's next time, and its job runs the first trigger due then (once).
Test: `testRecords` lists the project's records the trigger at `triggerIndex` fires for, newest first, at most 50, `q`
an ILIKE of the label with its wildcards escaped (documents of its kinds in live specs; work items of its spec and
labels; feedback of its theme; knowledge files not deleted; pushes of its repository from the summaries of earlier
non-test `code_push` runs of the organisation, each commit once; TST-6's live test cases, completed test runs with
their result counts, and live bugs). `test` checks the record against the trigger's
filters (another project's, a deleted one, a malformed id or none: 404; one the filters leave out or a test run not
ended, a record for a schedule or once,
or none for the others: 400 `body.recordId`; no such trigger: 400 `body.triggerIndex`), then `startRun` as Run now
with the record in the summary as the trigger would put it plus `test: true` and `requestedBy`; `automation_runs.test`
marks it. A test run neither counts towards nor is stopped by `maxRunsPerDay` (`countAutomationRunsSince` leaves tests
out); every other skip applies. What it writes is marked: `sourceRef.testRun` on suggestions and comments (MCP
`changeActorOf`, an agent job through `automationNameOf`), `X-Nexgile-Test-Run: true` on a webhook (a reserved
header), a line in the agent's first message. Audit: `automations.run_requested` with `test`, `trigger` and
`trigger_index`. The project home's **Needs attention** lists pending calls (`needsAttention.automationCalls`,
`automationCallsFor` in `src/specs/project-home.ts`) of the project's automations: every one for project Admins and
Owners, the runs they run as for anyone else.

- **Run-as.** The creator runs a new automation. Naming another member asks them (`automations.run_as_requested`
  notice); runs keep using the previous person until they press Take over. An edit that widens a risky restriction
  keeps what the run-as person agreed to (`accepted_restrictions`, narrowed where the edit narrows) and asks them to
  press Take over again, unless they made the edit themselves.
- **Runs.** Every run, also a skipped one, is a row of `automation_runs` with what fired it (ids and short codes), the
  effective permissions and its status. A run is skipped, in this order, when the kill switch is off, the organisation
  is paused, the automation is off (triggers only), paused, in a loop (an automation's own event, or depth 3), has no
  run-as person, the run-as person has no role on the project (the automation is paused `run_as_no_access`), the
  action is not permitted, the automation ran `maxRunsPerDay` times this UTC day, or the organisation ran
  `AUTOMATION_ORG_RUNS_PER_HOUR` in the last hour. Five refusals or failed runs in a row pause the automation
  `failing` (`automations.paused` notice to its creator, its run-as person and the project's admins); a run that
  succeeds starts the count again.
- **Triggers** (`triggers/`, started by `main.ts`). Every run a trigger starts is one PLT-02 job, enqueued in the
  transaction that decides it and keyed so that a handler run twice starts one run. The handlers read PLT-02's clock.
  - Schedule and once: `automations.schedule` `{ automationId, dueAt }` at `next_run_at`, enqueued on create, edit,
    turn on, Take over and by each run. A job whose time is no longer `next_run_at` (edited, off or paused since) does
    nothing. A time missed while no worker ran runs once when its job is taken; the next time counts from then.
  - Project events: SPC-01's activity subscriber `automations` (job `specs.activity.automations`, in every role that
    records specs activity) enqueues `automations.event` for each automation that is on and whose filters match:
    document created (a new spec's starter documents, a project or design document; `kinds`), work item created
    (`specId`, `labels` without case), status changed (`from` and `to`), a knowledge file's first version, a feedback
    item (`themeId`). TST-6, a project's Tests, with no filters: a test case created, a test run completed, a bug
    reported (`specs.test_bug.created`, also one filed with a result). The run's summary names the case (`caseId`,
    `case`, `caseNumber`), the run (`testRunId` and its result counts) or the bug (`bugId`, `bug`, `bugNumber`, and
    `testRunId`, `executionId`, `caseId` where it was found), never a title.
  - Document edited: each saved revision notes the edit in `automation_debounce` and enqueues `automations.debounce` at
    the end of the quiet period rounded up to the minute. It runs when the last edit is `quietMinutes` old and the last
    run for that document an hour ago or more; inside that hour one job waits for the hour's end. TST-6's test case
    edited works the same way per case, in `automation_case_debounce` (job payload `{ automationId, caseId }`); a case
    deleted meanwhile starts nothing.
  - Code push: the Git event bus subscriber `automations.code_push` (worker, where `github.webhook` runs) enqueues
    `automations.push` for each automation of the repository whose project still has it connected and whose branch
    globs match (`*` within a segment, `**` across, `?` one character; none: the default branch). It reads
    `pushOf(event)` ([Pushes](#pushes-of-every-host)), so GitHub's and GitLab's pushes alike. A tag, a deleted
    branch or a redelivery of the same delivery id starts nothing. A run keeps the delivery id, the repository
    (`repositoryId`), the commit and the commit before it (`before`, absent for a new branch), never the branch name,
    a path or commit messages. SYNC-1.1, `linkedFilesOnly`: the subscriber takes the changed paths from the push
    (`GitPush.files`; for GitLab, whose message never lists them all, from GitLab's comparison of the two commits,
    `specs/repo-sync/push-files.ts`) and asks `specs/design-docs/linking.ts` whether a live document of the project links one
    (or a folder above it) through this repository; a `false` in the job's `linked` records the run skipped
    `no_linked_documents` (no action, no cost, no limit counted). A payload that may not list every path (a new branch,
    a forced push, 20 commits or more, a commit of 3,000 files, more than 5,000 paths), or a comparison GitLab cut
    short, leaves `linked` null: the run goes on.
  - Loop guard: work a run does carries `sourceRef` `automation:<id>` and the run's depth plus one. An automation never
    runs for its own event, and no run starts at depth 3 (`loop_guard`, shown as a skipped run). An edit keeps its
    depth through the quiet period. SAG-01 records an agent job's work as `automation:<id>` without a depth, so it
    counts as one deeper than that automation's deepest run of the last 24 hours; HND-02 records a cloud run's work
    as `cloud-run:<id>`, which is the automation of the run that started it, one deeper.
- **Actions** (`actions/`, the worker). A queued run's `automations.run` job (5 attempts) claims it in one transaction:
  it checks the kill switch, Pause all, the automation and the run-as person's role again, and does the action as the
  run's effective permissions allow. A refusal by SAG-01 or HND-02 ends the run with their code (a cost or quota
  refusal is skipped `quota_exceeded` with the limit key as `error_code`); a run job that fails on its last attempt
  fails the run `run_error`.
  - `agent_job`: SAG-01's `createAgentJob` with the run-as person as requester, `source: 'automation'`, the automation
    and `maxCostUsdPerRun`. Without a spec or document in the action, the trigger's document (its spec and kind), a new
    spec's document of the trigger's one kind, or a work item's spec. The job's `specs.agent_job.finished` activity
    (subscriber `automations.runs`) ends the run with its status, code and cost.
  - `cloud_task`: HND-02's `startCloudTask` with the trigger's work item when `useTriggerWorkItem` (else the prompt),
    the permission mode (`safe` is HND-02's chat mode), `openPullRequest` only with `mayOpenPullRequests` (never for a
    Viewer), the budget `maxCostUsdPerRun`, the run-as person and exactly the allowed sources. The cloud run keeps the
    run's id (`automation_run_id`), so a retried job never starts a second one.
  - `webhook`: through `safeFetch` (`https:`, the run's allowed hosts, no private, loopback or link-local address for
    the host or any of at most 3 redirects, 10 seconds; secret headers dropped on a redirect to another origin). The
    body template's `{{event.<name>}}` are the run's ids and trigger summary, and what `event-words.ts` says of the event
    when it is sent (`text`, a sentence of kinds, keys and numbers; `link`, its page; `project`, the key); `{ secretRef }`
    headers and an address in a secret (`url: { secretRef }`, for a channel's address, which is its own password) read PLT-09
    organisation secrets when the run sends (`webhook_secret_missing` when one is gone); `X-Nexgile-Automation` and
    `X-Nexgile-Run` let a receiver tell a retry from a new run. Only the status code is kept. After a 5xx, a timeout or
    no connection: 2 retries after 1 and 2 seconds, then `automations.webhook_retry` 5, 30 and 60 minutes after each
    failed send; then `webhook_unreachable`. A 4xx is `webhook_rejected`, a refusal by the guard `webhook_refused`.
  - `agent_prompt` (AUTO-1.1, `agent-prompt.ts`): SAG-09's chat of the run-as person (`storeAutomationTurn`, in the
    claim's transaction; `spec_agent_chats.automation_id`, `automation_run_id`, `automation_message_id`, migration
    `0095`), titled with the automation's name, on the trigger's document when the person reads it, with the first
    message of `agentPromptMessage` (the instructions, what fired the run as ids and codes, the tools it may not call)
    and the answer's cost limit `maxCostUsdPerRun`; the turn goes to the runner once that committed (`startStoredTurn`).
    The kill switch `specs.agent_chat`, ACC-2's readiness and SAG-01's day's cost apply as to a person's question; the
    person's turns per day do not count it. The run's `thread_ref` is `{ agentChatId, agentChatMessageId }` and its
    `effective_permissions` carry `mayRunAgentPrompt` (any project role) and `agentTools`: each tool of the project
    agent with its setting (reads `allow` and writes `confirm` by default), a write the role does not allow `deny`.
    The web app's editor lists the tools from platform-client's `AGENT_PROMPT_READ_TOOL_NAMES` and
    `AGENT_PROMPT_WRITE_TOOL_NAMES` (AUTO-1.3), which `agent-prompt.test.ts` keeps equal to `AGENT_PROMPT_READ_TOOLS`
    and `AGENT_PROMPT_WRITE_TOOLS`: a tool added to the agent needs its name there too.
    Saving a write as `allow` for a run-as person (or a member asked to take over) whose role does not allow it is 422
    `invalid_action` (`reason: run_as_not_allowed`, the tool and the person); an unknown tool is 400. The Specs MCP
    server reads the run with the turn's token (`mcp/store.ts`): the turn acts with source `automation`
    (`automation:<id>`, depth plus one; comments and suggestions keep the automation, its name, the run and the chat),
    does not list a tool set to `deny` and refuses it with the reason, and refuses every tool once the run ended or is
    gone. The answer ending enqueues the run's watchdog at once (`automation-watchdog:<runId>:answer:<answer id>`):
    done succeeds with the cost, failed fails with the answer's code, canceled cancels. AUTO-2: an action's `skill`
    (a project skill's name) puts the skill's text in the first message as it is when the run starts (the project's
    live `skill` document of that name, front matter left out, at most 8,000 characters, between `<skill>` tags its
    text cannot write: a `<` opening a skill tag becomes `‹`); a skill the project no longer has is named as missing.
  - Pending calls (AUTO-1.2, `pending-calls.ts`, migration `0107`): a `confirm` tool's call, checked against the tool's
    input, is kept in `automation_pending_calls` (the same call once per answer, at most 20 per run) and answered
    `needs_person`; an answer that ends done with calls of its own leaves the run `waiting` with its cost so far. The
    run-as person or a project Admin or Owner approves (the call runs outside any transaction through the Specs MCP
    server as the run-as person, `mcp/approved-call.ts`: a 2-minute token of their `nexgile-specs-agent` grant bound to
    the turn that asked, the pending call's id as `requestId`; `approving`, then `approved`, or `failed` with the tool's
    code) or rejects (`{ note }`, 1,000 characters); a second decision is 409 `conflict` (`details.reason`: `decided`,
    `expired`, `run_ended`). Audit: `automations.call_approved` (with the tool's code) and `automations.call_rejected`.
    The last decision enqueues the watchdog at once (`automation-watchdog:<runId>:decided:<call id>`), which starts the
    chat's next turn (`storeAutomationContinuation`: the outcomes as the message, what is left of the cost limit; it
    waits while the person's own answer streams) and sets the run `running` on it; the run ends with its last answer
    and the sum of their costs. A waiting run is looked at hourly and when its first call expires (7 days): the open
    calls expire and the run ends `canceled` / `approval_expired`; a deleted chat ends it `canceled` / `chat_deleted`.
    An `approving` call never expires: one still `approving` 10 minutes after its approval began (the server stopped
    while it ran) is set `failed` / `internal` by that look (`failStaleApprovals`), and the run goes on.
    Pause all, the kill switch and Delete cancel a waiting run and its open calls.
  - The watchdog (`automations.run_watchdog`, every 30 seconds while a run is going) ends a run with its agent job,
    cloud run or chat answer, cancels it within a minute when the kill switch is off or the organisation is paused, and
    ends it `lost` when its work cannot be found after 5 minutes (a webhook run after its last retry and 5 minutes).
  - `automations.stop` cancels a canceled run's agent job (SAG-01's cancel), stops its cloud run (HND-02's Stop,
    `thread_stopped`) and cancels its chat's answer (SAG-09, the runner told).
- **Pause all** stops every automation of the organisation and cancels its queued and running runs (`org_paused`),
  and stops their agent jobs and cloud runs within a minute; Resume undoes it. Deleting an automation does the same
  for its runs.
- **Settings.** `AUTOMATIONS_DISABLED` (default `false`: `true` refuses create, turn on, Run now and Test with 403
  `feature_disabled` and skips every run), `AUTOMATION_ORG_RUNS_PER_HOUR` (default 120), `AUTOMATION_PROJECT_MAX`
  (default 100 automations per project; the next is 422 `limit_reached`).
- **Retention.** Runs are kept 90 days: the daily `automations.retention` job deletes older ones, never one still
  queued or running.
- **Observability.** Logs (ids and codes only): `automations.run_queued`, `automations.run_started`,
  `automations.run_finished` (`status`, `skipped_reason`, `error_code`, `duration_ms`), `automations.run_stopped`,
  `automations.webhook_refused` (`reason`, the host only), `automations.scheduler_lag` (seconds, at most once a minute
  when above 60). Metrics: `automation_runs_total{trigger,action,status}`, `automation_skips_total{reason}`,
  `automation_scheduler_lag_seconds`, `automation_webhook_requests_total{result}` (`2xx`, `4xx`, `5xx`, `timeout`,
  `refused`, `error`). Alerts `SpecsAutomationsSchedulerLag` and `SpecsAutomationRunsFailing`
  (`infra/observability/alerts/specs-automations.yaml`); runbook
  [docs/runbooks/specs-automations.md](../../docs/runbooks/specs-automations.md).
- **Load.** `scripts/automations-load.ts --automations 10000` seeds that many webhook schedule automations due in the
  same minute (24 crons in eight timezones) and runs the worker until every run has finished, printing the p50 and
  p99 of `started_at` minus the due time. Each scheduled run is two jobs (`automations.schedule`, then
  `automations.run`), so the lag depends on how many jobs the workers run at once. On 4 cores with PostgreSQL 16:
  p99 178 s with PLT-02's default `PLATFORM_JOBS_CONCURRENCY=8`, 69 s with 32, 46 s with 64 in one worker or two
  workers of 32 (the target is 60 s). `nextRunTime` remembers each cron's next time per timezone and minute, because
  croner's timezone conversion was over a third of the worker's time.
- **Privacy.** The organisation export holds `specs/<project key>/automations.json` (secret headers stay references).
  When a person's account is deleted, the deletion step `automations.run_as` pauses the automations they run
  (`run_as_left`) and withdraws the requests asking them to press Take over.
