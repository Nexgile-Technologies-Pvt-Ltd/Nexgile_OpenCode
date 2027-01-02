/**
 * The `privacy.export` job (OPS-07 step 5): builds the archive of one export (exports.ts) and stores it as PLT-17's
 * `export` object (an organisation's, downloaded only by the person who asked) or `personal_export` object (the
 * person's own), kept 7 days.
 *
 * An organisation's archive, `nexgile-export-<org-slug>-<yyyy-mm-dd>.zip`:
 *
 *   manifest.json                                   { formatVersion: 1, kind, exportId, createdAt, org, counts, notes }
 *   org.json  members.json  invitations.json
 *   workspaces/<workspaceId>/workspace.json         the workspace, its repositories and who has access
 *   workspaces/<workspaceId>/sessions/<sessionId>.json   session bundles from the runner's `sessions:export`
 *   tables/<table>.jsonl                            the organisation's other rows, one per line (export-tables.ts)
 *   audit-log.jsonl                                 PLT-10's export of the organisation's sealed audit rows
 *   objects/<class>/<objectId>-<file name>          objects of lasting classes that the person who asked may read (SRC-6), but for files of people's own chats
 *
 * What people keep for themselves in their private areas (KNW-3) is in none of these, that of the person who asks neither: it is
 * theirs, and in their own archive.
 *
 * A person's archive, `nexgile-export-personal-<yyyy-mm-dd>.zip`: manifest.json, profile.json, identities.json,
 * sign-in-sessions.json (never a token or its hash), memberships.json (every organisation they belong to),
 * notification-preferences.json and notifications.json (theirs, from every organisation), push-devices.json (EVR-1), oauth-grants.json (HND-06's
 * part, the apps they allowed to act for them), and private-area.json with private-area/ (KNW-3: what they keep for themselves).
 *
 * Which table columns each kind carries is `EXPORTED_COLUMNS` (export-tables.ts), held equal to the data inventory's
 * "Exported" column by a test.
 *
 * Session bundles: for each workspace the job calls the runner through PLT-15's `callRunner` as the platform service
 * `privacy-export`, acting for the person who asked: `sessions:get` lists the workspace's sessions and `sessions:export`
 * returns each one's bundle, which the desktop app imports with `sessions:import`. A stopped workspace is started for
 * it (`wake`) and asked to stop again afterwards, unless someone started it meanwhile. A workspace whose runner cannot
 * be reached (its owner left, it failed, no runner provider) is named in the manifest's `notes` and the export goes on.
 *
 * Every JSON part but the manifest (the job's own ids, counts and file names) is redacted (export-archive.ts). The
 * audit log is PLT-10's file as it is (its lines are sealed in the hash chain and were redacted when they were
 * written), so its chain still verifies.
 *
 * Parts of later issues register with `registerExportPart(kind, name, fn)` (SPC-13's specs, SPC-05 comments, SPC-11
 * views, SPC-17 attachments, SAG-05 feedback, SAG-09 agent chats, HND-06 OAuth grants); until one is registered the
 * manifest's `notes` says `not available yet` for it.
 *
 * Attempts: 3. A failure on the last one marks the export `failed` with a short reason (never a secret) and counts
 * `privacy_exports_total{result="failed"}` (alert `PrivacyExportsFailing`); the job itself is then done.
 */
import type { Db, OrgTx, Tx } from '@nexgile/db'
import { errorText, withoutPrivateArea } from '@nexgile/db'
import type { PlatformConfig } from '../config.ts'
import { startAuditExport, AUDIT_EXPORT_MAX_ROWS } from '../audit/export-stream.ts'
import type { AuditMetrics, AuditSink } from '../audit/sink.ts'
import { ApiError } from '../http/errors.ts'
import type { JobContext, JobRegistry } from '../jobs/registry.ts'
import { objectIsReadable, withoutPrivateObjects } from '../knowledge/readers/objects.ts'
import { textArray } from '../modules/oauth/clients.ts'
import type { RunnerCallDeps } from '../modules/runners/call-runner.ts'
import { RunnerCallError } from '../modules/runners/call-runner.ts'
import type { RunnerServices } from '../modules/runners/index.ts'
import { getWorkspace } from '../modules/runners/store.ts'
import type { ObjectsService } from '../modules/storage/objects-service.ts'
import { ObjectStoreUnavailableError } from '../modules/storage/object-store.ts'
import type { Logger } from '../observability/logger.ts'
import { ExportArchive, redactExportValue, redactSessionBundle, safeSegment } from './export-archive.ts'
import { asWhoAsked, TABLE_COUNT, tablesPart } from './export-tables.ts'
import { EXPORT_JOB, EXPORT_JOB_ATTEMPTS, exportById, markFailed, markReady, markRunning, type ExportKind, type ExportRow } from './exports.ts'
import type { PrivacyMetrics } from './metrics.ts'
import { DAY_MS } from './requests.ts'

/** The platform service of the job's runner calls (PLATFORM_SERVICES). */
export const EXPORT_SERVICE = 'privacy-export'
/** How long the runner may take to list a workspace's sessions, and to export one. */
export const SESSIONS_LIST_TIMEOUT_MS = 60_000
export const SESSION_EXPORT_TIMEOUT_MS = 300_000
export const ARCHIVE_FORMAT_VERSION = 1
const OBJECT_RETENTION_DAYS = 7

export interface ExportDeps {
  db: Db
  config: Pick<PlatformConfig, 'version' | 'audit'>
  logger: Logger
  auditSink: AuditSink
  auditMetrics: AuditMetrics
  now: () => number
  objects: Pick<ObjectsService, 'putFromServer' | 'read' | 'classes'>
  runnerCalls: Pick<RunnerCallDeps, 'callRunner'>
  runners: Pick<RunnerServices, 'requestStop' | 'kick'>
  metrics: PrivacyMetrics
  /** Where the archive is written before it is stored (default the system's temporary folder). */
  tmpDir?: string
}

/** What a part of the archive gets. */
export interface ExportPartContext {
  exportId: string
  kind: ExportKind
  /** The organisation (kind `org`); null for a personal export. */
  orgId: string | null
  /** Whose data: the person (kind `personal`), or the person who asked (kind `org`). */
  userId: string
  db: Db
  archive: Pick<ExportArchive, 'addBytes' | 'addJson' | 'addRedactedJson' | 'addText' | 'addStream'>
  /** Adds `n` to the manifest's count `name`. */
  count(name: string, n: number): void
  /** A line in the manifest's `notes` (what is missing, and why). */
  note(name: string, text: string): void
  log: Logger
  signal: AbortSignal
  now: Date
  deps: ExportDeps
}

export type ExportPartFn = (ctx: ExportPartContext) => Promise<void>

interface PartDef {
  kind: ExportKind
  name: string
  fn: ExportPartFn
}

const registered: PartDef[] = []

/**
 * Adds a part to every export of `kind` (`org` or `personal`), after the built-in ones, in registration order. `name`
 * is the part's manifest name (`specs`, `comments`, `agent_chats`, …); registering it removes its "not available yet"
 * note. Returns a function that removes it (tests).
 */
export function registerExportPart(kind: ExportKind, name: string, fn: ExportPartFn): () => void {
  if (safeSegment(name) !== name) throw new TypeError(`export part name must be a safe name: ${name}`)
  if (registered.some((p) => p.kind === kind && p.name === name)) throw new Error(`export part registered twice: ${kind}/${name}`)
  const def = { kind, name, fn }
  registered.push(def)
  return () => {
    const i = registered.indexOf(def)
    if (i >= 0) registered.splice(i, 1)
  }
}

/** The parts other issues add, and which issue: "not available yet" in the manifest until each registers. */
export const PENDING_PARTS: Record<ExportKind, Record<string, string>> = {
  org: {
    specs: 'not available yet (SPC-13: spec projects in the .nexgile/specs format, with their comments, suggestions, versions and work items)',
  },
  personal: {
    comments: 'not available yet (SPC-05)',
    saved_views: 'not available yet (SPC-11)',
    attachments: 'not available yet (SPC-17)',
    feedback: 'not available yet (SAG-05)',
    agent_chats: 'not available yet (SAG-09)',
    oauth_grants: 'not available yet (HND-06)',
  },
}

/** A reason an export cannot be made, shown to the person as it is (never a secret): not retried. */
export class ExportRefused extends Error {
  override readonly name = 'ExportRefused'
}

const iso = (v: Date | string | null | undefined): string | null => (v ? new Date(v).toISOString() : null)
const day = (d: Date) => d.toISOString().slice(0, 10)

/** The archive's file name: `nexgile-export-<org-slug>-<yyyy-mm-dd>.zip`, or `nexgile-export-personal-<yyyy-mm-dd>.zip`. */
export function exportFileName(kind: ExportKind, orgSlug: string | null, at: Date): string {
  return kind === 'org' ? `nexgile-export-${safeSegment(orgSlug ?? 'org')}-${day(at)}.zip` : `nexgile-export-personal-${day(at)}.zip`
}

// ---------------------------------------------------------------------------------------------------------------------
// An organisation's parts

interface OrgFacts {
  id: string
  name: string
  slug: string
  createdAt: string | null
}

async function orgFacts(db: Db, orgId: string): Promise<OrgFacts & { deleted: boolean }> {
  const rows = await db.withOrg(
    orgId,
    (tx) => tx.named('privacy.export_org')<{ id: string; name: string; slug: string; created_at: Date; deleted_at: Date | null }>`
      select id, name, slug, created_at, deleted_at from organizations where id = ${tx.orgId}`,
    { name: 'privacy.export_org' },
  )
  const r = rows[0]
  if (!r) throw new ExportRefused('The organisation no longer exists.')
  return { id: r.id, name: r.name, slug: r.slug, createdAt: iso(r.created_at), deleted: r.deleted_at !== null }
}

async function orgPart(ctx: ExportPartContext): Promise<void> {
  const org = await ctx.db.withOrg(
    ctx.orgId!,
    async (tx) => {
      const rows = await tx.named('privacy.export_org_row')<{ id: string; name: string; slug: string; created_at: Date; created_by: string | null; settings: unknown }>`
        select id, name, slug, created_at, created_by, settings from organizations where id = ${tx.orgId}`
      return rows[0]!
    },
    { name: 'privacy.export_org_row' },
  )
  ctx.archive.addJson('org.json', { id: org.id, name: org.name, slug: org.slug, createdAt: iso(org.created_at), createdBy: org.created_by, settings: org.settings ?? {} })
}

/** On which days a member was in the organisation last (SEE-5); empty where it does not show what single people do. */
interface LastDays { signed_in_on: string | null; signed_in_by: string | null; used_on: string | null; token_used_on: string | null }
const lastDays = (tx: Tx) => tx.fragment`m.signed_in_on::text as signed_in_on, m.signed_in_by, m.used_on::text as used_on, m.token_used_on::text as token_used_on`
const daysOf = (r: LastDays) => ({ lastSignInOn: r.signed_in_on, lastSignInBy: r.signed_in_by, lastActiveOn: r.used_on, tokenLastUsedOn: r.token_used_on })

async function membersPart(ctx: ExportPartContext): Promise<void> {
  const rows = await ctx.db.withOrg(
    ctx.orgId!,
    (tx) => tx.named('privacy.export_members')<{ user_id: string; email: string | null; display_name: string | null; role: string; created_at: Date; invited_by: string | null; ends_at: Date | null; ends_set_by: string | null; role_group: string | null; studio_approver: boolean; auditor: boolean } & LastDays>`
      select m.user_id, u.primary_email as email, u.display_name, m.role, m.created_at, m.invited_by, m.ends_at, m.ends_set_by, m.role_group, m.studio_approver, m.auditor, ${lastDays(tx)}
      from memberships m join users u on u.id = m.user_id
      where m.org_id = ${tx.orgId}
      order by m.created_at, m.user_id`,
    { name: 'privacy.export_members' },
  )
  ctx.archive.addJson(
    'members.json',
    rows.map((r) => ({ userId: r.user_id, email: r.email, displayName: r.display_name, role: r.role, roleGroup: r.role_group, joinedAt: iso(r.created_at), invitedBy: r.invited_by, endsAt: r.ends_at ? iso(r.ends_at) : null, endsSetBy: r.ends_set_by, studioApprover: r.studio_approver, auditor: r.auditor, ...daysOf(r) })),
  )
  ctx.count('members', rows.length)
}

async function invitationsPart(ctx: ExportPartContext): Promise<void> {
  const rows = await ctx.db.withOrg(
    ctx.orgId!,
    (tx) => tx.named('privacy.export_invitations')<{
      id: string
      email: string
      role: string
      invited_by: string | null
      created_at: Date
      expires_at: Date
      accepted_at: Date | null
      accepted_by: string | null
      revoked_at: Date | null
      start_kind: string | null
      start_id: string | null
    }>`
      select id, email, role, invited_by, created_at, expires_at, accepted_at, accepted_by, revoked_at, start_kind, start_id
      from invitations where org_id = ${tx.orgId}
      order by created_at, id`,
    { name: 'privacy.export_invitations' },
  )
  ctx.archive.addJson(
    'invitations.json',
    rows.map((r) => ({
      id: r.id,
      email: r.email,
      role: r.role,
      invitedBy: r.invited_by,
      createdAt: iso(r.created_at),
      expiresAt: iso(r.expires_at),
      acceptedAt: iso(r.accepted_at),
      acceptedBy: r.accepted_by,
      revokedAt: iso(r.revoked_at),
      start: r.start_kind && { kind: r.start_kind, id: r.start_id },
    })),
  )
  ctx.count('invitations', rows.length)
}

interface WorkspaceFacts {
  id: string
  name: string
  kind: string
  owner_user_id: string
  spec_project_id: string | null
  resource_class: string
  idle_stop_minutes: number
  time_zone: string
  desired_state: string
  created_at: Date
  last_active_at: Date | null
  own_machine_id: string | null
  own_machine_pool_id: string | null
  system: string | null
}

/** The workspace's sessions, each as a redacted bundle; returns how many. Throws RunnerCallError when the runner cannot be reached. */
async function exportSessions(ctx: ExportPartContext, workspaceId: string): Promise<number> {
  const target = { orgId: ctx.orgId!, workspaceId }
  const opts = { service: EXPORT_SERVICE, actingFor: { userId: ctx.userId } }
  const list = await ctx.deps.runnerCalls.callRunner<unknown>(target, 'sessions:get', [], { ...opts, wake: true, timeoutMs: SESSIONS_LIST_TIMEOUT_MS })
  const ids = (Array.isArray(list) ? list : [])
    .map((s) => (s && typeof s === 'object' && typeof (s as { id?: unknown }).id === 'string' ? (s as { id: string }).id : null))
    .filter((id): id is string => id !== null)
  const seen = new Set<string>()
  let n = 0
  for (const id of ids) {
    if (ctx.signal.aborted) throw new Error('the job was taken over')
    const bundle = await ctx.deps.runnerCalls.callRunner<unknown>(target, 'sessions:export', [id], { ...opts, wake: true, timeoutMs: SESSION_EXPORT_TIMEOUT_MS })
    let name = safeSegment(id)
    for (let k = 2; seen.has(name); k++) name = `${safeSegment(id).slice(0, 110)}-${k}`
    seen.add(name)
    ctx.archive.addRedactedJson(`workspaces/${workspaceId}/sessions/${name}.json`, redactSessionBundle(bundle))
    n++
  }
  return n
}

/**
 * Asks a workspace the export started to stop again: only when it was not meant to run before and nobody asked it to
 * run since (its last request is still the platform call's).
 */
async function stopAgain(ctx: ExportPartContext, workspaceId: string): Promise<boolean> {
  const stopped = await ctx.db.withOrg(
    ctx.orgId!,
    async (tx) => {
      const ws = await getWorkspace(tx, workspaceId, { forUpdate: true })
      if (!ws || ws.desiredState !== 'running' || ws.desiredReason !== 'platform_call') return false
      return ctx.deps.runners.requestStop(tx, ws, 'idle')
    },
    { name: 'privacy.export_stop_again' },
  )
  if (stopped) await ctx.deps.runners.kick(ctx.orgId!, workspaceId)
  return stopped
}

function runnerProblem(err: unknown): string | null {
  if (err instanceof RunnerCallError) return err.detail ? `${err.reason} (${err.detail.slice(0, 100)})` : err.reason
  return null
}

async function workspacesPart(ctx: ExportPartContext): Promise<void> {
  const { workspaces, repos, access, closed, allowed } = await ctx.db.withOrg(
    ctx.orgId!,
    async (tx) => ({
      workspaces: await tx.named('privacy.export_workspaces')<WorkspaceFacts>`
        select id, name, kind, owner_user_id, spec_project_id, resource_class, idle_stop_minutes, time_zone, desired_state, created_at, last_active_at, own_machine_id, own_machine_pool_id, system
        from workspaces where org_id = ${tx.orgId} and deleted_at is null and kind not in ('environment_build', 'thread', 'search_agent', 'code_index')
        order by created_at, id`,
      repos: await tx.named('privacy.export_workspace_repos')<{ workspace_id: string; repository_id: string; position: number; folder_name: string | null; full_name: string; provider: string; html_url: string | null }>`
        select wr.workspace_id, wr.repository_id, wr.position, wr.folder_name, r.full_name, r.provider, r.html_url
        from workspace_repositories wr join repositories r on r.id = wr.repository_id
        where wr.org_id = ${tx.orgId} and not wr.reading
        order by wr.workspace_id, wr.position`,
      access: await tx.named('privacy.export_workspace_access')<{ workspace_id: string; user_id: string; role: string; added_by: string | null; created_at: Date }>`
        select workspace_id, user_id, role, added_by, created_at from workspace_access where org_id = ${tx.orgId}
        order by workspace_id, created_at, user_id`,
      // CTL-5: whose place is closed while they may not read one of its repositories, and whom an owner let in by name
      closed: await tx.named('privacy.export_workspace_access_held')<{ workspace_id: string; user_id: string; role: string; added_by: string | null; created_at: Date; held_at: Date; why: string; provider: string; base_url: string }>`
        select workspace_id, user_id, role, added_by, created_at, held_at, why, provider, base_url from workspace_access_held where org_id = ${tx.orgId}
        order by workspace_id, created_at, user_id`,
      allowed: await tx.named('privacy.export_workspace_allowances')<{ workspace_id: string; user_id: string; repository_id: string; allowed_by: string | null; allowed_at: Date }>`
        select workspace_id, user_id, repository_id, allowed_by, allowed_at from workspace_repository_allowances where org_id = ${tx.orgId}
        order by workspace_id, allowed_at, user_id, repository_id`,
    }),
    { name: 'privacy.export_workspaces' },
  )
  let sessions = 0
  for (const ws of workspaces) {
    ctx.archive.addJson(`workspaces/${ws.id}/workspace.json`, {
      id: ws.id,
      name: ws.name,
      kind: ws.kind,
      ownerUserId: ws.owner_user_id,
      specProjectId: ws.spec_project_id,
      resourceClass: ws.resource_class,
      idleStopMinutes: ws.idle_stop_minutes,
      timeZone: ws.time_zone,
      ownMachineId: ws.own_machine_id,
      ownMachinePoolId: ws.own_machine_pool_id,
      system: ws.system ?? 'linux',
      createdAt: iso(ws.created_at),
      lastActiveAt: iso(ws.last_active_at),
      repositories: repos.filter((r) => r.workspace_id === ws.id).map((r) => ({ id: r.repository_id, provider: r.provider, fullName: r.full_name, url: r.html_url, position: r.position, ...(r.folder_name ? { folder: r.folder_name } : {}) })),
      access: access.filter((a) => a.workspace_id === ws.id).map((a) => ({ userId: a.user_id, role: a.role, addedBy: a.added_by, since: iso(a.created_at) })),
      closedFor: closed
        .filter((a) => a.workspace_id === ws.id)
        .map((a) => ({ userId: a.user_id, role: a.role, addedBy: a.added_by, since: iso(a.created_at), closedSince: iso(a.held_at), why: a.why, provider: a.provider, server: a.base_url })),
      allowed: allowed.filter((a) => a.workspace_id === ws.id).map((a) => ({ userId: a.user_id, repositoryId: a.repository_id, allowedBy: a.allowed_by, at: iso(a.allowed_at) })),
    })
    const wasRunning = ws.desired_state === 'running'
    try {
      sessions += await exportSessions(ctx, ws.id)
    } catch (err) {
      const problem = runnerProblem(err)
      if (problem === null) throw err
      ctx.note(`workspaces/${ws.id}`, `sessions not exported: the runner could not be reached (${problem})`)
      ctx.count('workspacesWithoutSessions', 1)
      ctx.log.warn('Export: a workspace runner could not be reached; its sessions are not in the archive', {
        event: 'privacy.export.sessions_unavailable',
        export_id: ctx.exportId,
        workspace_id: ws.id,
        reason: problem,
      })
    } finally {
      if (!wasRunning) {
        await stopAgain(ctx, ws.id).catch((e) =>
          ctx.log.warn('Export: the workspace started for the export was not stopped again (its idle stop will)', { event: 'privacy.export.stop_failed', export_id: ctx.exportId, workspace_id: ws.id, error: errorText(e) }),
        )
      }
    }
  }
  ctx.count('workspaces', workspaces.length)
  ctx.count('sessions', sessions)
}

async function auditPart(ctx: ExportPartContext): Promise<void> {
  const d = ctx.deps
  let out
  try {
    out = await startAuditExport({
      db: ctx.db,
      sink: d.auditSink,
      metrics: d.auditMetrics,
      log: ctx.log,
      orgId: ctx.orgId!,
      format: 'jsonl',
      filters: { from: '1970-01-01T00:00:00.000Z', to: new Date(ctx.now.getTime() + 1000).toISOString(), actorType: null, actorId: null, targetType: null, targetId: null, outcome: null, actions: [], kind: null },
      actor: { type: 'user', id: ctx.userId },
      // JSON Lines name nobody
      reader: {},
      request: { ip: null, userAgent: null, requestId: null },
      version: d.config.version,
      now: d.now,
      signal: ctx.signal,
      ...(d.config.audit.exportMaxRows !== undefined ? { maxRows: d.config.audit.exportMaxRows } : {}),
      ...(d.config.audit.exportPageRows !== undefined ? { pageRows: d.config.audit.exportPageRows } : {}),
    })
  } catch (err) {
    if (err instanceof ApiError && err.details && (err.details as { reason?: string }).reason === 'export_too_large') {
      ctx.note('audit-log', `not included: the organisation has more than ${(d.config.audit.exportMaxRows ?? AUDIT_EXPORT_MAX_ROWS).toLocaleString('en-US')} audit rows; export them by range from the audit log page`)
      ctx.count('auditEvents', 0)
      return
    }
    // `export_running`: someone is exporting the audit log now; the job tries again.
    throw err
  }
  await ctx.archive.addStream('audit-log.jsonl', out.body, ctx.signal)
  ctx.count('auditEvents', out.rows)
}

/** SQL: whether the object `o` holds rows of real data that somebody brought in for tests (OLD-8). An archive would outlive their last day. */
const isRealTestData = (tx: OrgTx) => tx.fragment`exists (
            select 1 from test_data_tables d join test_data_sets s on s.org_id = d.org_id and s.id = d.set_id
            where d.org_id = o.org_id and d.object_id = o.id and s.way = 'real')`

/**
 * Objects of lasting classes (no `retentionDays`): SPC-17's attachments, SAG-02's knowledge files and later classes.
 * SRC-6, SCP-2: without the knowledge files that the person who asked may not read, without what people gave to their own chats with the agent,
 * and without real test data; the notes say how many.
 */
export async function objectsPart(ctx: ExportPartContext): Promise<void> {
  const lasting = Object.entries(ctx.deps.objects.classes)
    .filter(([, spec]) => spec.retentionDays === null && !spec.developmentOnly)
    .map(([name]) => name)
  let n = 0
  let closed = 0
  let ofChats = 0
  if (lasting.length > 0) {
    const rows = await ctx.db.withOrg(
      ctx.orgId!,
      (tx) => withoutPrivateObjects(tx, (isOfOthers) => tx.named('privacy.export_objects')<{ id: string; class: string; file_name: string; closed: boolean }>`
        select o.id, o.class, o.file_name, not ${objectIsReadable(tx)} as closed from objects o where o.org_id = ${tx.orgId} and o.state = 'ready' and o.class = any(${textArray(lasting)}::text[]) and ${isOfOthers}
          and not ${isRealTestData(tx)}
        order by o.class, o.created_at, o.id`),
      { name: 'privacy.export_objects', ...asWhoAsked(ctx) },
    )
    for (const r of rows) {
      if (r.closed) {
        if (r.class === 'agent_chat_attachment') ofChats++
        else closed++
        continue
      }
      const body = await ctx.deps.objects.read(ctx.orgId!, r.id)
      await ctx.archive.addStream(`objects/${safeSegment(r.class)}/${r.id}-${safeSegment(r.file_name)}`, body, ctx.signal)
      n++
    }
  }
  // SRC-11: only their text is here
  const elsewhere = await ctx.db.withOrg(
    ctx.orgId!,
    (tx) => tx.named('privacy.export_at_source')<{ n: number }>`select count(*)::int as n from knowledge_versions where org_id = ${tx.orgId} and original_ref is not null`,
    { name: 'privacy.export_at_source', ...asWhoAsked(ctx) },
  )
  const [real] = await ctx.db.withOrg(
    ctx.orgId!,
    (tx) => tx.named('privacy.export_real_test_data')<{ n: number }>`select count(*)::int as n from objects o where o.org_id = ${tx.orgId} and o.state = 'ready' and ${isRealTestData(tx)}`,
    { name: 'privacy.export_real_test_data' },
  )
  if (closed > 0) ctx.note('objects', `knowledge files not included: ${closed} (every version counts), which the person who asked may not open: they are for named people here, closed to them in the document system they come from, deleted, or wait for a decision about personal data in them`)
  if (elsewhere[0]!.n > 0) ctx.note('objects_elsewhere', `knowledge files not included: ${elsewhere[0]!.n} (every version counts), whose originals stay in their document system`)
  if (real!.n > 0) ctx.note('objects_test_data', `tables of real test data not included: ${real!.n}, which are promised to be deleted on the last day of their set`)
  if (ofChats > 0) ctx.note('objects_chats', `files that people gave to their own chats with the agent not included: ${ofChats}. Each person finds theirs in their personal export`)
  ctx.count('objects', n)
}

// ---------------------------------------------------------------------------------------------------------------------
// A person's parts

async function profilePart(ctx: ExportPartContext): Promise<void> {
  const { user, identities, gitIdentities, gitAccounts, signingKeys, outsideAccounts, gitCommits, sessions } = await ctx.db.withUser(
    ctx.userId,
    async (tx: Tx) => ({
      user: (
        await tx.named('privacy.export_profile')<{ id: string; primary_email: string | null; email_verified: boolean; display_name: string | null; work_area: string | null; accepts_at_once: boolean; quiet_use_sign: boolean; language: string | null; browser_language: string | null; created_at: Date; last_sign_in_at: Date | null }>`
          select id, primary_email, email_verified, display_name, work_area, accepts_at_once, quiet_use_sign, language, browser_language, created_at, last_sign_in_at from users where id = ${ctx.userId}`
      )[0],
      identities: await tx.named('privacy.export_identities')<{ id: string; provider: string; subject: string; email: string | null; created_at: Date }>`
        select id, provider, subject, email, issued_by, created_at from user_identities where user_id = ${ctx.userId} order by created_at, id`,
      // BRN-4: the Git host accounts the person linked (GitHub's user id and login; no token is ever kept)
      gitIdentities: await tx.named('privacy.export_git_identities')<{ user_id: string; provider: string; host_user_id: string; login: string; display_name: string | null; commit_email: string | null; linked_at: Date; updated_at: Date }>`
        select user_id, provider, host_user_id::text as host_user_id, login, display_name, commit_email, linked_at, updated_at from user_git_identities where user_id = ${ctx.userId} order by provider`,
      // PRQ-6: their accounts for commits in their name, without the access that is kept of some
      gitAccounts: await tx.named('privacy.export_git_accounts')<{ org_id: string; provider: string; base_url: string; host_user_id: string; login: string; display_name: string; commit_email: string; state: string; linked_at: Date; updated_at: Date }>`
        select org_id, provider, base_url, host_user_id, login, display_name, commit_email, state, linked_at, updated_at from person_git_accounts where user_id = ${ctx.userId} order by org_id, base_url`,
      // PRQ-7: their own keys for signing what is in their name, without the private half
      signingKeys: await tx.named('privacy.export_signing_keys')<{ id: string; org_id: string; public_key: string; fingerprint: string; origin: string; signs_from: Date; ends_at: Date | null; checks: Record<string, unknown>; created_at: Date; updated_at: Date }>`
        select id, org_id, public_key, fingerprint, origin, signs_from, ends_at, checks, created_at, updated_at from commit_signing_keys where user_id = ${ctx.userId} order by org_id, created_at, id`,
      // NXT-1: their own accounts in the systems that their organisations connected, without the token
      outsideAccounts: await tx.named('privacy.export_outside_accounts')<{ org_id: string; connection_id: string; account_id: string; account_name: string; expires_at: Date | null; ended_at: Date | null; added_at: Date }>`
        select org_id, connection_id, account_id, account_name, expires_at, ended_at, added_at from outside_action_accounts where user_id = ${ctx.userId} order by org_id, connection_id`,
      // PRQ-6: the last commits that agents made with their name on it
      gitCommits: await tx.named('privacy.export_git_commits')<{ id: string; org_id: string; workspace_id: string; repository_id: string; sha: string; session_id: string; title: string | null; named_as: string; user_id: string; why: string | null; signature: string | null; signature_doubt: string | null; committed_at: Date; created_at: Date }>`
        select id, org_id, workspace_id, repository_id, sha, session_id, title, named_as, user_id, why, signature, signature_doubt, committed_at, created_at from agent_commits where user_id = ${ctx.userId} order by committed_at, id`,
      sessions: await tx.named('privacy.export_sign_in_sessions')<{
        id: string
        created_at: Date
        last_seen_at: Date
        idle_expires_at: Date
        absolute_expires_at: Date
        revoked_at: Date | null
        revoked_reason: string | null
        created_ip: string | null
        user_agent: string | null
        current_org_id: string | null
        identity_provider_id: string | null
        authenticated_at: Date
        proved_at: Date | null
        sign_in_method: string | null
      }>`
        select id, created_at, last_seen_at, idle_expires_at, absolute_expires_at, revoked_at, revoked_reason, host(created_ip) as created_ip,
          user_agent, current_org_id, identity_provider_id, authenticated_at, proved_at, sign_in_method
        from user_sessions where user_id = ${ctx.userId} order by created_at, id`,
    }),
    { name: 'privacy.export_profile' },
  )
  if (!user) throw new ExportRefused('The account no longer exists.')
  ctx.archive.addJson('profile.json', {
    id: user.id,
    email: user.primary_email,
    emailVerified: user.email_verified,
    displayName: user.display_name,
    workArea: user.work_area,
    acceptsAtOnce: user.accepts_at_once,
    quietUseSign: user.quiet_use_sign,
    language: user.language,
    browserLanguage: user.browser_language,
    createdAt: iso(user.created_at),
    lastSignInAt: iso(user.last_sign_in_at),
  })
  ctx.archive.addJson('identities.json', identities.map((i) => ({ id: i.id, provider: i.provider, subject: i.subject, email: i.email, createdAt: iso(i.created_at) })))
  ctx.archive.addJson(
    'sign-in-sessions.json',
    sessions.map((s) => ({
      id: s.id,
      createdAt: iso(s.created_at),
      lastSeenAt: iso(s.last_seen_at),
      idleExpiresAt: iso(s.idle_expires_at),
      absoluteExpiresAt: iso(s.absolute_expires_at),
      revokedAt: iso(s.revoked_at),
      revokedReason: s.revoked_reason,
      ip: s.created_ip,
      userAgent: s.user_agent,
      currentOrgId: s.current_org_id,
      identityProviderId: s.identity_provider_id,
      authenticatedAt: iso(s.authenticated_at),
      provedAt: iso(s.proved_at),
      signInMethod: s.sign_in_method,
    })),
  )
  if (gitIdentities.length > 0) {
    ctx.archive.addJson(
      'git-identities.json',
      gitIdentities.map((g) => ({ userId: g.user_id, provider: g.provider, hostUserId: g.host_user_id, login: g.login, ...(g.display_name === null ? {} : { name: g.display_name, commitEmail: g.commit_email }), linkedAt: iso(g.linked_at), updatedAt: iso(g.updated_at) })),
    )
    ctx.count('gitIdentities', gitIdentities.length)
  }
  if (gitAccounts.length > 0) {
    ctx.archive.addJson(
      'git-accounts.json',
      gitAccounts.map((a) => ({
        orgId: a.org_id, provider: a.provider, server: a.base_url, hostUserId: a.host_user_id, login: a.login, name: a.display_name, commitEmail: a.commit_email, state: a.state,
        linkedAt: iso(a.linked_at), updatedAt: iso(a.updated_at),
      })),
    )
    ctx.count('gitAccounts', gitAccounts.length)
  }
  if (signingKeys.length > 0) {
    ctx.archive.addJson(
      'git-signing-keys.json',
      signingKeys.map((k) => ({
        id: k.id, orgId: k.org_id, publicKey: k.public_key, fingerprint: k.fingerprint, origin: k.origin, signsFrom: iso(k.signs_from), ...(k.ends_at === null ? {} : { endsAt: iso(k.ends_at) }), checks: k.checks,
        createdAt: iso(k.created_at), updatedAt: iso(k.updated_at),
      })),
    )
    ctx.count('signingKeys', signingKeys.length)
  }
  if (outsideAccounts.length > 0) {
    ctx.archive.addJson(
      'outside-accounts.json',
      outsideAccounts.map((a) => ({
        orgId: a.org_id, connectionId: a.connection_id, accountId: a.account_id, name: a.account_name,
        ...(a.expires_at === null ? {} : { expiresAt: iso(a.expires_at) }), ...(a.ended_at === null ? {} : { endedAt: iso(a.ended_at) }), addedAt: iso(a.added_at),
      })),
    )
    ctx.count('outsideAccounts', outsideAccounts.length)
  }
  if (gitCommits.length > 0) {
    ctx.archive.addJson(
      'git-commits.json',
      gitCommits.map((c) => ({
        id: c.id, orgId: c.org_id, workspaceId: c.workspace_id, repositoryId: c.repository_id, commit: c.sha, sessionId: c.session_id, title: c.title, namedAs: c.named_as, why: c.why, ...(c.signature === null ? {} : { signature: c.signature, signatureDoubt: c.signature_doubt }), committedAt: iso(c.committed_at), createdAt: iso(c.created_at),
      })),
    )
    ctx.count('gitCommits', gitCommits.length)
  }
  ctx.count('identities', identities.length)
  ctx.count('signInSessions', sessions.length)
}

interface MyOrg extends LastDays {
  org_id: string
  name: string
  slug: string
  role: string
  created_at: Date
  invited_by: string | null
  ends_at: Date | null
  studio_approver: boolean
  auditor: boolean
}

async function myOrgs(ctx: ExportPartContext): Promise<MyOrg[]> {
  return ctx.db.withUser(
    ctx.userId,
    (tx) => tx.named('privacy.export_my_orgs')<MyOrg>`
      select m.org_id, o.name, o.slug, m.role, m.created_at, m.invited_by, m.ends_at, m.studio_approver, m.auditor, ${lastDays(tx)}
      from memberships m join organizations o on o.id = m.org_id
      where m.user_id = ${ctx.userId} and o.deleted_at is null
      order by m.created_at, m.org_id`,
    { name: 'privacy.export_my_orgs' },
  )
}

async function membershipsPart(ctx: ExportPartContext): Promise<void> {
  const orgs = await myOrgs(ctx)
  ctx.archive.addJson(
    'memberships.json',
    orgs.map((m) => ({ org: { id: m.org_id, name: m.name, slug: m.slug }, role: m.role, joinedAt: iso(m.created_at), invitedBy: m.invited_by, endsAt: m.ends_at ? iso(m.ends_at) : null, studioApprover: m.studio_approver, auditor: m.auditor, ...daysOf(m) })),
  )
  ctx.count('memberships', orgs.length)
}

/** legal-acceptances.json (OPS-14): each version of the terms, acceptable use policy and privacy notice the person accepted. */
async function legalAcceptancesPart(ctx: ExportPartContext): Promise<void> {
  type Acceptance = { user_id: string; document: string; version: string; accepted_at: Date }
  const rows: Acceptance[] = await ctx.db.withUser(
    ctx.userId,
    (tx) => tx.named('privacy.export_legal_acceptances')<Acceptance>`
      select user_id, document, version, accepted_at from legal_acceptances where user_id = ${ctx.userId} order by accepted_at, document, version`,
    { name: 'privacy.export_legal_acceptances' },
  )
  ctx.archive.addJson(
    'legal-acceptances.json',
    rows.map((r) => ({ userId: r.user_id, document: r.document, version: r.version, acceptedAt: iso(r.accepted_at) })),
  )
  ctx.count('legalAcceptances', rows.length)
}

/** tours.json (LIB-5): which short tours of Studio the person was offered, and where they left one. */
async function toursPart(ctx: ExportPartContext): Promise<void> {
  type Tour = { tour: string; step: string | null; address: string | null; quiet: boolean; changed_at: Date }
  const rows: Tour[] = await ctx.db.withUser(
    ctx.userId,
    (tx) => tx.named('privacy.export_tours')<Tour>`select tour, step, address, quiet, changed_at from user_tours where user_id = ${ctx.userId} order by tour`,
    { name: 'privacy.export_tours' },
  )
  ctx.archive.addJson('tours.json', rows.map(({ changed_at, ...tour }) => ({ ...tour, changedAt: iso(changed_at) })))
  ctx.count('tours', rows.length)
}

async function notificationsPart(ctx: ExportPartContext): Promise<void> {
  const orgs = await myOrgs(ctx)
  type Pref = { org_id: string | null; type: string; channel: string; enabled: boolean; updated_at: Date }
  type Note = {
    id: string
    org_id: string
    type: string
    payload: unknown
    resource_type: string | null
    resource_id: string | null
    dedupe_key: string | null
    actor_id: string | null
    actor_name: string | null
    created_at: Date
    read_at: Date | null
    archived_at: Date | null
  }
  const prefs: Pref[] = await ctx.db.withUser(
    ctx.userId,
    (tx) => tx.named('privacy.export_my_prefs')<Pref>`
      select org_id, type, channel, enabled, updated_at from notification_preferences where org_id is null and user_id = ${ctx.userId} order by type, channel`,
    { name: 'privacy.export_my_prefs' },
  )
  const notes: Note[] = []
  // how they want to hear of the findings of agents (EVA-8)
  const digests: Array<{ org_id: string; every: string; at_hour: number; time_zone: string; of_all: boolean; sent_at: Date | null }> = []
  for (const o of orgs) {
    await ctx.db.withOrg(
      o.org_id,
      async (tx) => {
        digests.push(
          ...(await tx.named('privacy.export_my_finding_choice')<(typeof digests)[number]>`
            select org_id, every, at_hour, time_zone, of_all, sent_at from studio_finding_choices where org_id = ${tx.orgId} and user_id = ${ctx.userId}`),
        )
        prefs.push(
          ...(await tx.named('privacy.export_my_org_prefs')<Pref>`
            select org_id, type, channel, enabled, updated_at from notification_preferences where org_id = ${tx.orgId} and user_id = ${ctx.userId} order by type, channel`),
        )
        notes.push(
          ...(await tx.named('privacy.export_my_notifications')<Note>`
            select id, org_id, type, payload, resource_type, resource_id, dedupe_key, actor_id, actor_name, created_at, read_at, archived_at
            from notifications where org_id = ${tx.orgId} and user_id = ${ctx.userId} order by created_at, id`),
        )
      },
      { name: 'privacy.export_my_notifications', userId: ctx.userId },
    )
  }
  ctx.archive.addJson('notification-preferences.json', prefs.map((p) => ({ orgId: p.org_id, type: p.type, channel: p.channel, enabled: p.enabled, updatedAt: iso(p.updated_at) })))
  if (digests.length > 0) {
    ctx.archive.addJson('findings-summary.json', digests.map((d) => ({ orgId: d.org_id, every: d.every, atHour: d.at_hour, timeZone: d.time_zone, ofAllAgents: d.of_all, lastSentAt: iso(d.sent_at) })))
  }
  ctx.archive.addJson(
    'notifications.json',
    notes.map((n) => ({
      id: n.id,
      orgId: n.org_id,
      type: n.type,
      payload: n.payload,
      resourceType: n.resource_type,
      resourceId: n.resource_id,
      dedupeKey: n.dedupe_key,
      actorId: n.actor_id,
      actorName: n.actor_name,
      createdAt: iso(n.created_at),
      readAt: iso(n.read_at),
      archivedAt: iso(n.archived_at),
    })),
  )
  ctx.count('notificationPreferences', prefs.length)
  ctx.count('notifications', notes.length)
}

/** EVR-1: the devices that get messages, without their address, and what the person chose for them. */
async function pushPart(ctx: ExportPartContext): Promise<void> {
  type Device = {
    id: string
    session_id: string | null
    service: string
    kind: string
    system: string
    browser: string
    created_at: Date
    seen_at: Date
    last_sent_at: Date | null
    last_arrived_at: Date | null
    unanswered: number
    paused_until: Date | null
    ended_at: Date | null
    ended_why: string | null
  }
  type Settings = { quiet: boolean; quiet_from: number; quiet_to: number; quiet_weekend: boolean; time_zone: string; shows: string; updated_at: Date }
  const { devices, settings } = await ctx.db.withUser(
    ctx.userId,
    async (tx) => ({
      devices: await tx.named('privacy.export_my_push_devices')<Device>`
        select id, session_id, service, kind, system, browser, created_at, seen_at, last_sent_at, last_arrived_at, unanswered, paused_until, ended_at, ended_why from push_devices where user_id = ${ctx.userId} order by created_at, id`,
      settings: (await tx.named('privacy.export_my_push_settings')<Settings>`select quiet, quiet_from, quiet_to, quiet_weekend, time_zone, shows, updated_at from push_settings where user_id = ${ctx.userId}`)[0],
    }),
    { name: 'privacy.export_my_push' },
  )
  ctx.archive.addJson('push-devices.json', {
    settings: settings
      ? { quiet: settings.quiet, quietFrom: settings.quiet_from, quietTo: settings.quiet_to, quietWeekend: settings.quiet_weekend, timeZone: settings.time_zone, shows: settings.shows, updatedAt: iso(settings.updated_at) }
      : null,
    devices: devices.map((d) => ({
      id: d.id,
      sessionId: d.session_id,
      service: d.service,
      kind: d.kind,
      system: d.system,
      browser: d.browser,
      allowedAt: iso(d.created_at),
      seenAt: iso(d.seen_at),
      lastSentAt: iso(d.last_sent_at),
      lastArrivedAt: iso(d.last_arrived_at),
      unanswered: d.unanswered,
      pausedUntil: iso(d.paused_until),
      endedAt: iso(d.ended_at),
      endedWhy: d.ended_why,
    })),
  })
  ctx.count('pushDevices', devices.length)
}

const BUILT_IN: Record<ExportKind, Array<[string, ExportPartFn]>> = {
  org: [
    ['org', orgPart],
    ['members', membersPart],
    ['invitations', invitationsPart],
    ['workspaces', workspacesPart],
    ['tables', tablesPart],
    ['audit-log', auditPart],
    ['objects', objectsPart],
  ],
  personal: [
    ['profile', profilePart],
    ['memberships', membershipsPart],
    ['notifications', notificationsPart],
    ['push-devices', pushPart],
    ['legal-acceptances', legalAcceptancesPart],
    ['tours', toursPart],
  ],
}

// ---------------------------------------------------------------------------------------------------------------------
// The job

export interface ExportPayload {
  export_id: string
  /** The person of a personal export (its rows are visible only in their `withUser`). */
  user_id?: string
}

function payloadOf(raw: Record<string, unknown>): ExportPayload {
  if (typeof raw.export_id !== 'string') throw new TypeError('privacy.export: payload has no export_id')
  return { export_id: raw.export_id, ...(typeof raw.user_id === 'string' ? { user_id: raw.user_id } : {}) }
}

/** Runs `fn` in the transaction that sees the export's row: its organisation's, or the person's own. */
function inScope<T>(db: Db, scope: { orgId: string | null; userId: string | null }, name: string, fn: (tx: Tx) => Promise<T>): Promise<T> {
  if (scope.orgId) return db.withOrg(scope.orgId, fn, { name })
  if (scope.userId) return db.withUser(scope.userId, fn, { name })
  throw new TypeError('privacy.export: a job without an organisation needs the person (user_id)')
}

/** A short reason for the person (never a secret). */
function reasonOf(err: unknown): string {
  if (err instanceof ExportRefused) return err.message
  if (err instanceof ObjectStoreUnavailableError) return 'The file store was unavailable.'
  if (err instanceof ApiError && err.code === 'payload_too_large') return 'The archive is larger than 5 GB, the most an export can hold.'
  if (err instanceof ApiError && (err.details as { reason?: string } | undefined)?.reason === 'export_running') return 'An export of the audit log was running.'
  return 'The export could not be built.'
}

export interface ExportRunResult {
  status: 'ready' | 'failed' | 'skipped'
  row?: ExportRow
}

/**
 * The projects that the export reads. Each table is read on its own, so a project that is deleted for good meanwhile, or closed to the person who
 * asked, has its tests in the archive and not their results.
 */
async function projectsOf(ctx: ExportPartContext): Promise<Set<string>> {
  const read = (tx: OrgTx) => tx.named('privacy.export_projects')<{ id: string }>`select id from spec_projects where org_id = ${tx.orgId}`
  return new Set((await withoutPrivateArea(() => ctx.db.withOrg(ctx.orgId!, read, { name: 'privacy.export_projects', ...asWhoAsked(ctx) }))).map((p) => p.id))
}

/**
 * The numbers that are kept in the row of the export and logged: those of the parts, and of the table files how many there are and their
 * rows together. A number for each of some 400 tables would not fit in the row (`data_exports_counts_check`, 16 KB); `manifest.json` has them.
 */
export function countsOfRow(counts: Readonly<Record<string, number>>): Record<string, number> {
  const all = Object.entries(counts)
  const tables = all.filter(([name]) => name.startsWith(TABLE_COUNT))
  return {
    ...Object.fromEntries(all.filter(([name]) => !name.startsWith(TABLE_COUNT))),
    ...(tables.length > 0 ? { tables: tables.length, tableRows: tables.reduce((sum, [, n]) => sum + n, 0) } : {}),
  }
}

/** Builds and stores one export. Throws to be retried (the attempts are not all used yet); else marks it failed. */
export async function runExport(deps: ExportDeps, rawPayload: Record<string, unknown>, job: Pick<JobContext, 'orgId' | 'attempt' | 'maxAttempts' | 'log' | 'signal'>): Promise<ExportRunResult> {
  const payload = payloadOf(rawPayload)
  const scope = { orgId: job.orgId, userId: payload.user_id ?? null }
  const started = deps.now()
  const at = new Date(started)
  const row = await inScope(deps.db, scope, 'privacy.export_start', (tx) => markRunning(tx, payload.export_id, at))
  if (!row) {
    // Finished already (a job delivered twice), or not this scope's.
    const seen = await inScope(deps.db, scope, 'privacy.export_get', (tx) => exportById(tx, payload.export_id))
    job.log.info('Export already finished', { event: 'privacy.export.skipped', export_id: payload.export_id, status: seen?.status ?? 'missing' })
    return { status: 'skipped' }
  }
  const log = job.log.child({ export_id: row.id, kind: row.kind })
  const archive = new ExportArchive({ ...(deps.tmpDir ? { tmpDir: deps.tmpDir } : {}), mtime: row.createdAt })
  try {
    const userId = row.kind === 'org' ? row.requestedBy : row.ownerUserId
    if (!userId) throw new ExportRefused('The person who asked for the export no longer exists.')
    let org: OrgFacts | null = null
    if (row.kind === 'org') {
      const facts = await orgFacts(deps.db, row.orgId!)
      if (facts.deleted) throw new ExportRefused('The organisation was deleted.')
      org = facts
    }
    const counts: Record<string, number> = {}
    const notes: Record<string, string> = {}
    const parts: Array<[string, ExportPartFn]> = [...BUILT_IN[row.kind], ...registered.filter((p) => p.kind === row.kind).map((p) => [p.name, p.fn] as [string, ExportPartFn])]
    for (const [name, text] of Object.entries(PENDING_PARTS[row.kind])) if (!parts.some(([n]) => n === name)) notes[name] = text
    const ctx: ExportPartContext = {
      exportId: row.id,
      kind: row.kind,
      orgId: row.orgId,
      userId,
      db: deps.db,
      archive,
      count: (name, n) => {
        counts[name] = (counts[name] ?? 0) + n
      },
      note: (name, text) => {
        notes[name] = text.slice(0, 500)
      },
      log,
      signal: job.signal,
      now: at,
      deps,
    }
    const projects = row.kind === 'org' ? await projectsOf(ctx) : new Set<string>()
    for (const [name, fn] of parts) {
      if (job.signal.aborted) throw new Error('the job was taken over by another worker')
      const t0 = deps.now()
      await (row.kind === 'org' ? withoutPrivateArea(() => fn(ctx)) : fn(ctx))
      log.info('Export part done', { event: 'privacy.export.part', part: name, duration_ms: deps.now() - t0 })
    }
    if (projects.size > 0) {
      const there = await projectsOf(ctx)
      const gone = [...projects].filter((id) => !there.has(id)).length
      if (gone > 0) ctx.note('projects', `projects that went away while this export was made: ${gone}. What is here of them is not whole`)
    }
    const manifest = {
      formatVersion: ARCHIVE_FORMAT_VERSION,
      kind: row.kind,
      exportId: row.id,
      createdAt: row.createdAt.toISOString(),
      org: org ? { id: org.id, name: org.name, slug: org.slug } : null,
      ...(row.kind === 'personal' ? { person: { id: userId } } : {}),
      counts,
      // A note may quote a runner's error.
      notes: redactExportValue(notes),
      files: archive.entries,
    }
    // The manifest is the job's own (ids, counts, file names) and is written as it is: the key rule of
    // `redactExportValue` would take the count `tables.secrets` for a credential.
    archive.addRedactedJson('manifest.json', manifest)
    const done = await archive.finish()
    const fileName = exportFileName(row.kind, org?.slug ?? null, row.createdAt)
    const object = await deps.objects.putFromServer({
      orgId: row.orgId,
      ...(row.kind === 'personal' ? { ownerUserId: userId } : {}),
      class: row.kind === 'org' ? 'export' : 'personal_export',
      fileName,
      contentType: 'application/zip',
      body: Bun.file(done.path).stream(),
      createdBy: userId,
      ownerRef: `data_export:${row.id}`,
    })
    const finishedAt = new Date(deps.now())
    const kept = countsOfRow(counts)
    const expiresAt = object.expiresAt ?? new Date(object.createdAt.getTime() + OBJECT_RETENTION_DAYS * DAY_MS)
    const marked = await inScope(deps.db, scope, 'privacy.export_ready', (tx) =>
      markReady(tx, row.id, { objectId: object.id, fileName, sizeBytes: object.sizeBytes, counts: kept, at: finishedAt, expiresAt }),
    )
    const seconds = (deps.now() - started) / 1000
    deps.metrics.exportSeconds.observe({ kind: row.kind }, seconds)
    deps.metrics.exports.inc({ kind: row.kind, result: 'ready' })
    log.info('Export ready', { event: 'privacy.export.ready', size_bytes: object.sizeBytes, entries: done.entries, duration_seconds: Math.round(seconds), counts: kept, object_id: object.id, marked })
    return { status: 'ready', row: { ...row, status: 'ready', objectId: object.id, fileName, sizeBytes: object.sizeBytes, counts: kept, finishedAt, expiresAt } }
  } catch (err) {
    const last = err instanceof ExportRefused || job.attempt >= job.maxAttempts
    log.warn(last ? 'Export failed' : 'Export attempt failed; the job tries again', {
      event: last ? 'privacy.export.failed' : 'privacy.export.retry',
      attempt: job.attempt,
      error: errorText(err),
    })
    if (!last) throw err
    const reason = reasonOf(err)
    await inScope(deps.db, scope, 'privacy.export_failed', (tx) => markFailed(tx, row.id, reason, new Date(deps.now())))
    deps.metrics.exports.inc({ kind: row.kind, result: 'failed' })
    deps.metrics.exportSeconds.observe({ kind: row.kind }, (deps.now() - started) / 1000)
    return { status: 'failed' }
  } finally {
    archive.dispose()
  }
}

export function registerExportJob(registry: JobRegistry, deps: () => ExportDeps): void {
  if (registry.has(EXPORT_JOB)) return
  registry.register(EXPORT_JOB, {
    samplePayload: { export_id: '01a2273d-97a2-7000-9e62-918f72541ca2' },
    maxAttempts: EXPORT_JOB_ATTEMPTS,
    async handler(payload, ctx) {
      await runExport(deps(), payload, ctx)
    },
  })
}
