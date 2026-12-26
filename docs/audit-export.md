# Audit export

Settings → Enterprise → Audit export saves a record of what the app's agents
did, for compliance review: sessions, messages, tool calls, automation runs and
privileged-action approvals. It reads what the app already keeps on disk
(session files, `automations-history.jsonl`, `logs/privileged-actions.jsonl`).

## Options

- **Workspaces:** all, or the current one.
- **Period:** all time, or the last 7, 30 or 90 days. A session is included
  when its activity overlaps the period; only its messages and tool calls
  inside the period are listed.
- **Format:** JSON Lines (every field, verifiable) or CSV (for spreadsheets).
- **Include message and tool content:** off by default. Off, the record says
  who did what, when and with what outcome (tool names, input parameter names,
  sizes, durations, errors, token use) but holds no message text or tool input
  or output. On, credentials in that content are always replaced with
  `[REDACTED]`: values under secret-looking keys (token, password, api_key,
  authorization, …), and in any text the password of an address
  (`mongodb://user:password@host`), `Authorization` headers, `password=…`,
  connection strings and keys known by their form. `contentLength` and
  `resultLength` stay the lengths of the original text.
- **Include archived sessions:** on by default.

## Records

Every record has `type` and an ISO 8601 `timestamp`.

| type | Contents |
|---|---|
| `audit_export` | First record: app version, host name, OS user, the filters used, and the signed-in account when there is one |
| `session` | Workspace, session id and name, created and last-message times, model and connection, permission mode, status, labels, archived/flagged, parent session, automation that started it, token use and cost, message and tool-call counts |
| `message` | Session, message id, role (user, assistant, error, info, plan, …), turn, content length, attachment names, content (optional) |
| `tool_call` | Session, tool name and call id, parent call (subagents), status, error flag, duration, input parameter names, input and output, with credentials redacted (optional) |
| `automation_run` | Automation id, outcome, session it started, webhook method, URL, status code and duration, error |
| `privileged_action` | Approval events of the privileged-execution broker |
| `audit_export_end` | Last record: counts of everything exported |

## Integrity

In JSON Lines files each line also carries `seq`, `prevHash` and `hash`, where
`hash = sha256(prevHash + the line's JSON without "hash")` and the first
`prevHash` is 64 zeros. Editing, removing, reordering or cutting off records
breaks the chain. Each export also writes `<file>.sha256`, which
`sha256sum -c` can check.

"Verify a file…" in Settings checks the chain and the `.sha256` file and names
the first line that does not match.

CSV cells that start with `=`, `+`, `-`, `@` or a tab are prefixed with `'` so
spreadsheets do not run them as formulas.

## Cloud audit exports

An organisation's audit log exported from the cloud (platform-api,
`docs/cloud/audit-log.md`) uses the same JSON Lines chain, so "Verify a file…"
checks it too. Its records:

| type | Contents |
|---|---|
| `audit_export` | First record: `app` (`nexgile-platform-api` and its version), `scope` (`kind: "organization"`, `orgId`, `orgSlug`), `requestedBy` (actor type and id), the range and `filters`, and `sealedThrough` (`seq` and time of the newest sealed event when the export started, or null). No `host`. |
| `platform_event` | One audit event: `id`, `orgId`, `actor` (`type`, `id`), `action`, `target` (`type`, `id`, or null), `outcome` (`success`, `denied`, `failure`), `requestId`, `ip`, `userAgent`, `details` (keys sorted), and `chainSeq` and `chainHash`, its place in the organisation's chain in the database |
| `audit_export_end` | Last record: `counts.platformEvents` |

Events hold ids, never names or email addresses. A cloud export is a download,
so there is no `.sha256` file next to it; the chain inside the file is the
check. The CSV form has one line per event (`seq`, `timestamp`, actor, action,
target, outcome, `ip`, `user_agent`, `request_id`, `details` as JSON,
`chain_seq`, `chain_hash`, and `actor_name`, the person's current display
name) and cannot be verified.
