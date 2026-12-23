---
owner: SRC-5
last_reviewed: 2026-12-22
alerts: [SpecsKnowledgeSyncLate]
---
# A connected document source is late, keeps failing, or asks about files that are gone

Status: Proposed with SRC-5 (#903). Alert: `SpecsKnowledgeSyncLate` (ticket), in
`infra/observability/alerts/specs-knowledge.yaml`. Kill switch: `specs.knowledge_sync`
([kill-switches.md](kill-switches.md#specsknowledge_sync)). Files that people upload, and converting them, have a runbook
of their own: [specs-knowledge.md](specs-knowledge.md).

## What it means

A connected source copies documents of another system (such as a SharePoint library) into the knowledge of a project or
an organisation, every hour or as often as it is set (15 minutes to 24 hours). One pass is a *run*
(`knowledge_sync_runs`): it lists what is there or what changed, copies the originals that are new or other than ours, and
marks those that are gone. What it knows is in the database after every page and every file, so a stop of the worker, a
deploy or a restart loses at most one page or the files being read; the next job goes on from there.

- **`SpecsKnowledgeSyncLate`**: for more than 24 hours after its next sync was due, at least one source had no sync that
  ended well. People read documents that may be older than their originals. `knowledge_sync_late_seconds` is the worst
  source of all; a first sync that still copies files is not late, however long it takes. Paused sources, sources of a
  suspended or deleted organisation, and those whose sync is switched off count as 0.
- After three runs in a row that failed, the organisation's Owners and Admins got one notice
  (`specs.knowledge_source.failing`), and the Knowledge page says why. They can often help themselves: most causes are at
  the source.

A run ends in one of these states (`state`, `error_code`):

| State | Code | Meaning |
| --- | --- | --- |
| `done` | | It went well, even when some originals could not be copied. |
| `stopped` | `mass_withdrawal` | More than 20 % of the files, and at least 50, are gone at once. Nothing was marked: an Owner or Admin is asked first ([below](#many-files-are-gone-at-once)). It counts as a good sync. |
| `stopped` | `marker_expired` | The source no longer knew where we were (410). A run that lists everything started at once. |
| `stopped` | `folders_changed` | A folder was renamed, moved or removed, and the source does not say which files are in it. A run that lists everything started at once; it reads no file again. |
| `stopped` | `source_paused` | The source was paused during the run. |
| `failed` | `unauthorized` | The source refused us: the sign-in ended, or a right was taken away. Only people can help. |
| `failed` | `place_gone` | The chosen library or folder is not there any more. Nothing was marked. Someone restores it at the source, or deletes the source here and connects another. |
| `failed` | `unavailable` | The source did not answer in 8 tries, over about 40 minutes. |
| `failed` | `throttled` | It asked us to wait again and again, for 8 hours in which nothing went on. |
| `failed` | `marker_expired` | A run that lists everything was told that its place in the list is no longer known. |
| `failed` | `storage_full` | The organisation's storage has no room. |
| `failed` | `connector_missing` | This release has no code for the source's kind: a rollback, or a wrong `kind`. |
| `failed` | `lost` | The next step was two hours late: its job died. |
| `failed` | `listing_stuck`, `internal` | A fault of ours, or of the source's answers. |

## Dashboard

In Explore of Grafana (locally `http://127.0.0.1:3300`):

- How late the worst source is: `max(knowledge_sync_late_seconds{job="nexgile-platform-api"}) / 3600` (hours).
- How runs end: `sum by (state) (increase(knowledge_sync_runs_total{job="nexgile-platform-api"}[1d]))`.
- What becomes of the originals: `sum by (result) (increase(knowledge_sync_items_total{job="nexgile-platform-api"}[1h]))`
  (`added`, `changed`, `updated`: only its name, folder or address; `unchanged`, `withdrawn`, `left_out`, `failed`).
- How much is copied: `sum(rate(knowledge_sync_bytes_total{job="nexgile-platform-api"}[10m]))` (bytes a second).
- How often sources ask us to wait: `sum by (time) (increase(knowledge_sync_waits_total{job="nexgile-platform-api"}[1h]))`
  (`asked`: they said until when; `growing`: they did not, so we wait 30 seconds, then twice as long each time, at most
  an hour).
- Waiting jobs: `sum by (kind) (jobs_queue_depth{kind=~"knowledge\\.(sync_list|sync_copy|sync_due|ingest_synced)"})`.
- Logs: Loki `{service_name="nexgile-platform-api"} | event =~ "knowledge\\.sync_.*"`: `knowledge.sync_started`,
  `sync_listed` (one page), `sync_placed` (originals got their folders), `sync_copied` (one turn), `sync_throttled` (with the seconds to wait), `sync_marker_expired`,
  `sync_item_failed`, `sync_step_failed` (the code, the error's kind and the SQL state), `sync_lost`, `sync_waiting` (the
  kill switch is off), `sync_ended`. They hold ids, counts and codes, never a file name, an address, an original's id or a
  marker.

## First 5 minutes

1. Which source? As a role that sees every organisation (`nexgile_system`): `select s.org_id, s.id, s.kind, s.synced_at,
   s.next_sync_at, s.wait_until, s.failed_runs, r.state, r.error_code, r.started_at, r.progressed_at from
   knowledge_sources s left join lateral (select * from knowledge_sync_runs r where r.org_id = s.org_id and r.source_id =
   s.id order by r.started_at desc limit 1) r on true where s.state = 'active' and s.next_sync_at is not null order by
   coalesce(s.synced_at, s.created_at) limit 20`. Do not copy the source's name into a ticket.
2. One source or many? One is nearly always its own system or its rights. Many of one `kind` point at that system or at
   our connector for it; many of every kind at the worker, the database or a deploy.
3. What do its last runs say? As the organisation: `begin; set local app.org_id = '<org>'; select kind, state, error_code,
   listed, added, changed, withdrawn, left_out, failed, started_at, progressed_at, finished_at, next_step_at from
   knowledge_sync_runs where source_id = '<source>' order by started_at desc limit 10; rollback;`. The table above says
   what each code means.
4. Is it waiting? `wait_until` in the future is the time its system asked for: nothing is wrong here, and asking sooner
   makes it longer.
5. Does the worker run at all? `knowledge.sync_due` runs every minute: look for `knowledge.sync_started` lines of other
   sources, and at the queue ([jobs-dead.md](jobs-dead.md)).

## Mitigations

- **`unauthorized`**: tell the organisation's Owner to sign the connection in again, or to give back its right to read the
  folder. The next sync goes on by itself; **Sync now** starts it at once.
- **`throttled`, or many waits**: the customer's system limits us. Let it be synced less often (the choice beside the
  source's name on the Knowledge page). Never raise the number of files read at a time for one source.
- **`unavailable`**: check the system's own status page. Nothing to do here once it answers again.
- **`storage_full`**: the organisation frees space or changes its plan.
- **Single originals are not copied**: the Knowledge page lists them with the reason, for people who may change the files,
  and **Try the failed ones again** reads them once more. By number, as the organisation: `select state, error_code,
  count(*) from knowledge_sync_items where source_id = '<source>' and state in ('failed', 'left_out') group by 1, 2`.
  Never copy `item` or `external_id`: they hold names and addresses. A limit that is too low is raised with
  `KNOWLEDGE_FILE_MAX_BYTES`, `KNOWLEDGE_SOURCE_MAX_FILES` or `KNOWLEDGE_SOURCE_MAX_BYTES`
  ([limits.md](../cloud/limits.md)).
- **`lost`, or a run that stands still** (`progressed_at` is hours old, `next_step_at` is past): its job died. It is ended
  as `lost` after two hours and the source is synced with its next turn; nothing has to be repaired. To see why, read the
  `job_dead` line of the kind `knowledge.sync_list` or `knowledge.sync_copy`.
- **It loads the database, the converter or a customer's system**: turn the switch off for that organisation, `bun run
  admin flags set specs.knowledge_sync --deny-org <slug> …`, or for all with `kill`. Runs stop within one page or one file
  and go on where they were.
- **A source has to be listed from the start** (its copies and its originals do not agree, and later syncs do not mend
  it): as the organisation, `update knowledge_sources set change_marker = null where id = '<source>'`. The next sync lists
  everything and compares by the original's id, so files that did not change are not copied again.

### Many files are gone at once

A run that would mark more than 20 % of a source's files as withdrawn, and at least 50, stops first and asks. That is what
a deleted folder looks like, and also a right that was taken from us. The people who may answer (Owners and Admins of the
project, or of the organisation for its own files) got `specs.knowledge_source.withdrawal`, and the question stands on the
Knowledge page:

- **No, keep them as they are**: the files stay current and are not asked about again, until the source names them again.
- **Yes, they are gone**: they are marked as withdrawn ([specs-knowledge.md](specs-knowledge.md#withdrawn-files)). The copies stay and can still be read.

Later syncs go on meanwhile; the question then counts the files that are gone by then. An operator does not answer it. If
the right was lost by accident, the owner of the system gives it back: the next full list finds the files again, and the
question goes away without an answer.

It is over when `knowledge_sync_late_seconds` is back at 0 and the source's last run is `done`.

## When to escalate

- Sources of many organisations fail with `internal` or `listing_stuck`, or files are copied again and again without a
  change (`changed` high with every run): raise it with the owner of SRC-5.
- Files of one organisation or project show in another, a file name, an address or a marker is in a log line, an audit row
  or a metric label, or files were marked as gone without the question although more than 20 % were: turn
  `specs.knowledge_sync` off, call the owner of SRC-5, and follow [security-incident.md](security-incident.md) (and
  [data-breach.md](data-breach.md) for personal data).
