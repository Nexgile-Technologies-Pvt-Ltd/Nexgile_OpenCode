---
owner: SAG-03
last_reviewed: 2026-12-10
alerts: []
---
# Skills Library: a bad skill, finding a version, forcing a sync

Status: Proposed with SAG-03 (#439). Started by people: a skill in an organisation's library does harm (bad
instructions, a leaked file) or a version needs to be found. Kill switch: `specs.skills_library`
([kill-switches.md](kill-switches.md#specsskills_library)).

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
- Logs (platform-api): Loki `{service_name="nexgile-platform-api"} | event =~ "skills.*"`. Lines carry ids, versions,
  counts and rule names, never a file, its text or a description: `skills.version_published` (`result`, `file_count`,
  `size_bytes`), `skills.scan_blocked` (the rules found), `skills.version_reviewed`, `skills.sync_pushed`
  (`workspaces`, `failed`), `skills.sync_push_failed` (`reason`), `skills.export_failed`, `skills.retention`.
- Dead jobs: `increase(jobs_dead_total{kind=~"skills\\..+"}[6h])` (OPS-04's dead jobs alert covers
  `skills.library_changed` and `skills.retention`).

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

Publishing and installing then answer 403 `feature_disabled`, and what desktop apps (and, from SAG-03 M3, runners)
load is an empty list with revision `disabled`, so each removes its library skills at its next sync. Browsing, review
and deprecation keep working. Back on with
`bun run admin flags set specs.skills_library --enabled true --reason "<ticket>" --operator <your email>`.

### Force a sync

- One cloud workspace: stop and start it (the runner syncs at start).
- Every running workspace of an organisation: an Admin turns For everyone off and on again for any active skill
  (each change pushes `skills:syncLibrary` to every running workspace), or deprecates the bad skill as above.
- A desktop app: Settings, Skills, Organisation skills, **Sync now**.

### A runner does not pick up a change

Look for `skills.sync_push_failed` with the workspace's id: `workspace_unavailable` means it was not running (it syncs
when it starts); `timeout`, `disconnected` or `runner_error` are tried twice more, 30 seconds apart; `refused` means
the runner does not offer `skills:syncLibrary` (a runner image older than SAG-03 M3). The runner also syncs every 6
hours on its own.

## Retention

Rejected versions are deleted 30 days after the rejection by the daily `skills.retention` job (the tar through PLT-17,
then the row). Deprecated skills keep their versions. Everything goes with the organisation.
