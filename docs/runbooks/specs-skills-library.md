---
owner: SAG-03
last_reviewed: 2026-12-10
alerts: [SpecsSkillsLibraryRunnerBundlesFailing]
---
# Skills Library: a bad skill, finding a version, forcing a sync

Status: Proposed with SAG-03 (#439). Alert `SpecsSkillsLibraryRunnerBundlesFailing` (ticket: the runner bundle route
answers 5xx for more than 5% of requests over 30 minutes, with at least 20), and started by people: a skill in an
organisation's library does harm (bad instructions, a leaked file) or a version needs to be found. Kill switch:
`specs.skills_library` ([kill-switches.md](kill-switches.md#specsskills_library)).

## What it means

The Skills Library holds the skills an organisation's members publish from the desktop app or a cloud workspace
(`apps/platform-api/src/skills-library/`). Each publish is a new version of the skill of that folder name. A version
passes the bundle rules (at most 200 files and 10 MB, no links, no `..` paths, a `SKILL.md` naming the folder, no
secret in a text file) and the security scan, then waits for an Admin's approval unless the organisation turned review
off. Desktop apps and cloud runners load the newest approved version of each active skill that is For everyone or
installed for them, as organisation skills (`source: 'org'`). They sync at start, every 6 hours, and on Sync now; a
running cloud workspace is also told at once (the job `skills.library_changed` calls its runner's
`skills:syncLibrary`) after an approval, a deprecation, a For everyone change or an install in that workspace.

## Dashboard

Until OPS-04 M2's specs dashboard exists, use Explore in Grafana (locally `http://127.0.0.1:3300`):

- Publishes by result: `sum by (result) (increase(skills_library_publish_total{job="nexgile-platform-api"}[1d]))`
  (`approved`, `pending`, `bundle_invalid`, `scan_blocked`).
- Bundle sizes: `histogram_quantile(0.95, sum by (le) (rate(skills_library_bundle_bytes_bucket[1d])))`.
- What runners ask for (the alert's metric):
  `sum by (route, status) (increase(skills_library_internal_requests_total{job="nexgile-platform-api"}[30m]))`
  (`route` `list` or `bundle`; `status` 200, 404 for a version that is no longer the runner's to read, 429 past the
  30 lists or 200 bundles an hour per runner, 5xx).
- Logs (platform-api): Loki `{service_name="nexgile-platform-api"} | event =~ "skills.*"`. Lines carry ids, versions,
  counts and rule names, never a file, its text or a description: `skills.version_published` (`result`, `file_count`,
  `size_bytes`), `skills.scan_blocked` (the rules found), `skills.version_reviewed`, `skills.sync_pushed`
  (`workspaces`, `failed`), `skills.sync_push_failed` (`reason`), `skills.export_failed`, `skills.retention`.
- Dead jobs: `increase(jobs_dead_total{kind=~"skills\\..+"}[6h])` (OPS-04's dead jobs alert covers
  `skills.library_changed` and `skills.retention`).
- Runner routes: `{service_name="nexgile-platform-api"} | json | event =~ "skills.runner_(listed|bundle)"` (org,
  workspace and runner instance ids, the revision's first 12 characters, counts and sizes).
- Runners: `{service_name="nexgile-runner"} | json | event = "skills.library_sync"`, one line per sync whatever
  started it (`result`, `changed`, `revision`: its first 12 characters or `disabled`, `skills`: how many load, `code`
  of a failure such as `library` or `checksum`, `step: list` for a start whose list failed), never a skill's name;
  with `runner.platform_call` lines for the routes (`route`, `status`, `attempt`).

## First 5 minutes

1. For `SpecsSkillsLibraryRunnerBundlesFailing`: which status? Group the metric above by `status`. 500 is an error in
   platform-api (its `request_failed` lines with `route = "runner.librarySkills.bundle"`), 502, 503 or 504 the store
   behind PLT-17 (`objects.read`) or the load balancer. Did a deploy of platform-api or a change to object storage
   happen in the last hour?
2. One organisation or many? Group the `skills.runner_bundle` lines (and the `request` lines of the route with
   `status >= 500`) by `org_id`. One organisation points at its objects (a deleted or unreadable object for an approved version); many at
   the store or platform-api.
3. For a person's report (a skill that does not load, or should not): find the version below by name or SHA-256, and
   the workspace's runner lines for `skills.library_sync` (a `code` says why its last sync failed; the copy it had
   keeps loading).

## Find a version by its SHA-256

A desktop app or runner names a library skill by name, version and SHA-256 (its checkout and `state.json`). As the
organisation:

```sql
begin;
set local app.org_id = '<org>';
select s.id, s.name, s.state, s.for_everyone, v.version, v.review, v.published_by, v.published_from, v.published_at
from library_skill_versions v join library_skills s on s.id = v.skill_id
where v.org_id = '<org>' and v.sha256 = '<sha256>';
rollback;
```

The audit log has every step of it: `skills.version_published`, `skills.version_approved` (with `selfReview`),
`skills.version_rejected`, `skills.deprecated`, `skills.for_everyone_changed`, `skills.installed` and
`skills.uninstalled`, each with the skill's id as the target.

## Mitigations

### One bad skill

An Admin or Owner of the organisation deprecates it: the skill's page in the web app (**Deprecate**), or
`POST /api/v1/orgs/<org>/skills/<skillId>/deprecate` with their session. It leaves what desktop apps and runners load
at once: running cloud workspaces are told within seconds (`skills.sync_pushed`), stopped ones drop it when they start,
and desktop apps at their next sync (6 hours at most, or Sync now). Its versions stay for the audit trail. Approving a
version later makes it active again.

### Every library skill, now

Turn the kill switch off, for one organisation (`--deny-org <slug>`) or everyone:

```sh
bun run admin flags kill specs.skills_library --reason "<ticket>" --operator <your email>
```

Publishing and installing then answer 403 `feature_disabled`, and what desktop apps and runners load is an empty list
with revision `disabled`, so each removes its library skills at its next sync (a runner also at once when it
restarts). Browsing, review
and deprecation keep working. Back on with
`bun run admin flags set specs.skills_library --enabled true --reason "<ticket>" --operator <your email>`.

### Force a sync

- One cloud workspace: stop and start it (the runner lists and syncs at start).
- Every running workspace of an organisation: an Admin turns For everyone off and on again for any active skill
  (each change pushes `skills:syncLibrary` to every running workspace), or deprecates the bad skill as above.
- A desktop app: Settings, Skills, Organisation skills, **Sync now**.

### A runner does not pick up a change

Look for `skills.sync_push_failed` with the workspace's id: `workspace_unavailable` means it was not running (it syncs
when it starts); `timeout`, `disconnected` or `runner_error` are tried twice more, 30 seconds apart; `refused` means
the runner does not offer `skills:syncLibrary` (a runner image older than SAG-03 M3). The runner also syncs every 6
hours on its own. Its `skills.library_sync` lines say whether the sync ran and why it failed: `library` (the list or a
download failed, with `runner.platform_call` lines naming the route and status), `checksum` (a bundle that does not
match the list's SHA-256: the stored object is not the version's, a bug in SAG-03, escalate).

### Runners cannot download bundles

`SpecsSkillsLibraryRunnerBundlesFailing`. A runner whose download fails keeps the copy it had (nothing it loads
changes) and tries again at its next sync, so no one loses a skill; new versions and new installs wait.

- The store (502, 503, 504, or `objects.read` errors): follow [object-storage.md](object-storage.md); runners pick the
  versions up at their next sync. To have running workspaces try again at once afterwards, force a sync as above.
- One version's object missing or unreadable (one organisation, one skill): deprecate the skill (it leaves every
  runner's list, so no runner asks for it) and ask the publisher to publish it again.
- platform-api's own errors (500): roll back a deploy of the last hour, or ticket the owner of SAG-03 with the
  `request_failed` lines.

### A new organisation has no nexgile-work-item

CAG-2: creating an organisation (or a personal space) enqueues `skills.seed_builtin` for it in the same transaction; a
worker publishes `nexgile-work-item` version 1 from Nexgile, approved and For everyone, and logs `skills.builtin_seed`
with `result: done` and the names it `seeded` or `kept` (already in the library: a publish of that name, or an earlier
run). `result: disabled` means `specs.skills_library` was off for the organisation: nothing is published, and the job
is not run again. A failure (the store, the database) fails the job, which the queue retries up to 8 times and then
leaves `dead` (PLT-02's dead-job alert). Nothing to do for a deprecated seed: an Admin removed it, and it stays
removed. To give an organisation the skill by hand, an Admin downloads it from Connect a coding agent and publishes it
from the desktop app.

## When to escalate

- The store down for more than an hour, or failing for other PLT-17 classes too: raise it with the owner of PLT-17's
  storage.
- A `checksum` failure on a runner or a desktop app, a skill loading in a workspace or organisation it was not
  installed in, a pending or rejected version loading anywhere, a signed address or a token in a runner's answer or
  log line, or a secret found in a published bundle: that is a bug in SAG-03 and possibly a security incident. Turn
  `specs.skills_library` off, call the owner of SAG-03 and follow [security-incident.md](security-incident.md).

## Retention

Rejected versions are deleted 30 days after the rejection by the daily `skills.retention` job (the tar through PLT-17,
then the row). Deprecated skills keep their versions. Everything goes with the organisation.
