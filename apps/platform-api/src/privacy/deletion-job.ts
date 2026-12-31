/**
 * The deletion job (OPS-07 step 4): `privacy.deletion`, a sweep every 15 minutes that carries out every deletion
 * request whose `hard_delete_after` has passed (`runDueDeletions`). Requests are read and written through
 * `Db.system('privacy.deletion')`: an organisation request outlives the organisation, and a job row of the organisation
 * would go with it.
 *
 * Each request runs its steps in order (`stepsFor`); each step is idempotent and its result is recorded in `steps` once
 * it is done, so a request that stopped half-way (a crash, a failing step) resumes at its first step that is not done.
 * A step that throws keeps the request open: it is tried again by the next sweep, and once it has failed for 24 hours
 * the sweep logs `privacy.deletion.step_failing` and counts it in `privacy_deletion_failing_requests` (a ticket,
 * docs/runbooks/privacy-requests.md). A worker holds a request for `LEASE_MS` while it works on it; a crashed worker's
 * request is taken again after that.
 *
 * Steps:
 *
 *   organisation        workspace          person
 *   1 runners           1 runners          1 objects
 *   2 objects           2 objects          2 credentials
 *   3 credentials       3 credentials        (registered steps)
 *     (registered)        (registered)     3 workspaces
 *   4 github            4 secrets          4 memberships
 *   5 secrets           5 rows             5 authors
 *   6 rows              6 tombstone        6 rows
 *   7 tombstone                            7 tombstone
 *
 * Other issues add their steps with `registerDeletionStep(name, fn)` (HND-06 `oauth.person`, SAG-09
 * `agent_chat.person`, SAG-04 `automations.run_as`, #1697 `studio.org`, QAL-1 `notifications.person`, `rule_checks.person`,
 * `question_sets.person`, `page_alerts.person` and `comments.mentions`); they run after `credentials`, before the rows of
 * the subject go. The step `rows` of an organisation empties what has a lot in parts first (in-parts.ts), because a
 * statement has 15 seconds.
 */
import type { Db, OrgTx, Tx } from '@nexgile/db'
import { redactSecretsInText } from '@nexgile/shared/utils/redaction'
import type { PlatformConfig } from '../config.ts'
import type { AuditSink } from '../audit/sink.ts'
import { eraseOrgAudit, NOT_IN_PARTS } from '../audit/erase.ts'
import { isOwnerRow } from '../authz/own-roles.ts'
import type { JobRegistry } from '../jobs/registry.ts'
import type { Logger } from '../observability/logger.ts'
import type { GitServices } from '../modules/git/index.ts'
import { GitHubNotFoundError } from '../modules/git/github/client.ts'
import { disableUser } from '../modules/identity/disable.ts'
import type { KeyServices } from '../modules/keys/index.ts'
import { OrgStore } from '../modules/orgs/store.ts'
import type { RunnerServices } from '../modules/runners/index.ts'
import type { InOrg, LeftThere } from '../modules/runners/machines.ts'
import { getWorkspace, lockWorkspace, setDesiredState } from '../modules/runners/store.ts'
import type { VolumeSnapshots } from '../modules/runners/volume-snapshots.ts'
import type { DeletionHooks } from '../modules/storage/deletion.ts'
import { ownsProjectRow } from '../specs/authz.ts'
import { privacyClock } from './clock.ts'
import { deleteInParts } from './in-parts.ts'
import type { PrivacyMetrics } from './metrics.ts'
import { createWorkspaceDeletionRequest, DAY_MS, DELETION_STATUSES, DELETION_SUBJECTS, requestOf, type DeletionRequest, type DeletionSubject, type RawRequest, type StepRecord } from './requests.ts'

export const DELETION_JOB = 'privacy.deletion'
export const DELETION_SWEEP_SECONDS = 900
/** A worker holds a request this long; a crashed worker's request is taken again after it. */
export const LEASE_MS = 10 * 60_000
/** A step failing this long is logged as `privacy.deletion.step_failing` and counted for the ticket. */
export const STEP_TICKET_MS = DAY_MS
/** A request not done this many days after it was made raises a ticket, so the 30-day promise holds. */
export const OVERDUE_DAYS = 25
/** So long the end of an organisation waits for a machine of its own that is away (MCH-9). Then it ends without: what is on that machine is its owner's to remove. */
export const MACHINES_WAIT_DAYS = 7
/** Requests one sweep works on, at most. */
export const SWEEP_MAX_REQUESTS = 50

/** The actor of the rows the job writes. */
export const DELETION_ACTOR = { type: 'system' as const, id: DELETION_JOB }

export interface DeletionDeps {
  db: Db
  config: PlatformConfig
  logger: Logger
  auditSink: AuditSink
  /** The real clock (epoch ms); the job adds PLATFORM_PRIVACY_CLOCK_OFFSET_DAYS itself. */
  now: () => number
  runners: Pick<RunnerServices, 'provider' | 'machines' | 'kick' | 'transferAgentWorkspace' | 'config'>
  /** The volume snapshots of the runner provider (OPS-11), or null when it has none. */
  snapshots: VolumeSnapshots | null
  storageDeletion: DeletionHooks
  keys: Pick<KeyServices, 'deleteOrgSecrets' | 'deleteWorkspaceSecrets'>
  git: Pick<GitServices, 'client' | 'signer'>
  metrics: PrivacyMetrics
}

/** What a step gets. `now` is the privacy clock of this run. */
export interface DeletionStepContext {
  request: DeletionRequest
  deps: DeletionDeps
  log: Logger
  now: Date
}

/** A step's counts (and short codes): recorded in `steps` once it is done. Never a name, an email or a secret. */
export type StepResult = Record<string, number | string | boolean>

export type DeletionStepFn = (ctx: DeletionStepContext) => Promise<StepResult | void>

/** Thrown by a step that must wait for other work (another request) before it can finish: not a failure. */
export class StepWaiting extends Error {
  constructor(readonly waitingFor: string) {
    super(`waiting for ${waitingFor}`)
    this.name = 'StepWaiting'
  }
}

export interface StepDef {
  name: string
  run: DeletionStepFn
}

// ---------------------------------------------------------------------------------------------------------------------
// Registered steps (other issues)

const STEP_NAME = /^[a-z_]+(\.[a-z_]+)+$/
const BUILT_IN = new Set(['runners', 'objects', 'credentials', 'github', 'secrets', 'rows', 'tombstone', 'workspaces', 'memberships', 'authors'])
const REGISTERED = new Map<string, { run: DeletionStepFn; subjects: readonly DeletionSubject[] }>()

/**
 * Adds a step to the deletion job, run after `credentials` (in registration order) for requests about `subjects`
 * (every subject by default). Names look like `area.subject` (`oauth.person`); a name registered twice throws.
 * The step must be idempotent: it runs again when the request resumes before its result was recorded. Returns a
 * function that removes it (tests).
 */
export function registerDeletionStep(name: string, run: DeletionStepFn, options: { subjects?: readonly DeletionSubject[] } = {}): () => void {
  if (!STEP_NAME.test(name) || BUILT_IN.has(name)) throw new Error(`a deletion step name must look like "area.subject": ${JSON.stringify(name)}`)
  if (REGISTERED.has(name)) throw new Error(`a deletion step named "${name}" is already registered`)
  const entry = { run, subjects: options.subjects ?? (['user', 'org', 'workspace'] as const) }
  REGISTERED.set(name, entry)
  return () => {
    if (REGISTERED.get(name) === entry) REGISTERED.delete(name)
  }
}

function registeredFor(subject: DeletionSubject): StepDef[] {
  return [...REGISTERED.entries()].filter(([, s]) => s.subjects.includes(subject)).map(([name, s]) => ({ name, run: s.run }))
}

/** The steps of a request, in order (the table at the top of this file). */
export function stepsFor(subject: DeletionSubject): StepDef[] {
  const registered = registeredFor(subject)
  switch (subject) {
    case 'org':
      return [step('runners', runnersStep), step('objects', objectsStep), step('credentials', credentialsStep), ...registered, step('github', githubStep), step('secrets', secretsStep), step('rows', orgRowsStep), step('tombstone', tombstoneStep)]
    case 'workspace':
      return [step('runners', runnersStep), step('objects', objectsStep), step('credentials', credentialsStep), ...registered, step('secrets', secretsStep), step('rows', workspaceRowsStep), step('tombstone', tombstoneStep)]
    case 'user':
      return [step('objects', objectsStep), step('credentials', credentialsStep), ...registered, step('workspaces', userWorkspacesStep), step('memberships', membershipsStep), step('authors', authorsStep), step('rows', userRowsStep), step('tombstone', tombstoneStep)]
  }
}

const step = (name: string, run: DeletionStepFn): StepDef => ({ name, run })

// ---------------------------------------------------------------------------------------------------------------------
// The steps

const system = <T>(deps: DeletionDeps, fn: (tx: Tx) => Promise<T>, name: string) => deps.db.system('privacy.deletion', fn, { name })

/** The workspaces a request covers, a workspace with the machines of its threads (MCH-1): those recorded when it was made, and those the organisation has now. */
async function workspacesOf(ctx: DeletionStepContext): Promise<Array<{ orgId: string; workspaceId: string; ownMachineId: string | null; volumeRefs: string[]; providerRefs: string[] }>> {
  const { request, deps } = ctx
  const orgId = request.subjectOrgId as string
  const only = request.subjectType === 'workspace' ? request.subjectId : null
  const current = await deps.db.withOrg(
    orgId,
    async (tx) => {
      const ws = await tx.named('privacy.workspaces_now')<{ id: string; volume_ref: string | null; provider_ref: string | null; own_machine_id: string | null }>`
        select id, volume_ref, provider_ref, own_machine_id from workspaces
        where org_id = ${orgId} and (${only}::uuid is null or ${only}::uuid in (id, thread_of))`
      const instances = await tx.named('privacy.instances_now')<{ workspace_id: string; provider_ref: string }>`
        select workspace_id, provider_ref from runner_instances
        where org_id = ${orgId} and provider_ref is not null and stopped_at is null
          and (${only}::uuid is null or workspace_id in (select id from workspaces where ${only}::uuid in (id, thread_of)))`
      return { ws, instances }
    },
    { name: 'privacy.workspaces_now' },
  )
  const byId = new Map<string, { volumeRefs: Set<string>; providerRefs: Set<string> }>()
  const entry = (id: string) => {
    let e = byId.get(id)
    if (!e) byId.set(id, (e = { volumeRefs: new Set(), providerRefs: new Set() }))
    return e
  }
  for (const t of request.targets.workspaces ?? []) if (t.orgId === orgId) {
    const e = entry(t.workspaceId)
    if (t.volumeRef) e.volumeRefs.add(t.volumeRef)
  }
  for (const w of current.ws) {
    const e = entry(w.id)
    if (w.volume_ref) e.volumeRefs.add(w.volume_ref)
    if (w.provider_ref) e.providerRefs.add(w.provider_ref)
  }
  for (const i of current.instances) entry(i.workspace_id).providerRefs.add(i.provider_ref)
  const machineOf = new Map(current.ws.map((w) => [w.id, w.own_machine_id]))
  const provider = deps.runners.provider
  for (const [id, e] of byId) if (provider?.volumeRefOf && !machineOf.get(id)) e.volumeRefs.add(provider.volumeRefOf(id))
  return [...byId.entries()].sort(([a], [b]) => (a < b ? -1 : 1)).map(([workspaceId, e]) => ({ orgId, workspaceId, ownMachineId: machineOf.get(workspaceId) ?? null, volumeRefs: [...e.volumeRefs].sort(), providerRefs: [...e.providerRefs].sort() }))
}

/** The copies at the provider that the disks of threads are made from (MCH-1). */
async function copiesOf(ctx: DeletionStepContext): Promise<string[]> {
  const { request, deps } = ctx
  const only = request.subjectType === 'workspace' ? request.subjectId : null
  const rows = await deps.db.withOrg(
    request.subjectOrgId as string,
    (tx) => tx.named('privacy.workspace_copies')<{ ref: string }>`select copy_ref as ref from workspace_copies where org_id = ${tx.orgId} and copy_ref is not null and (${only}::uuid is null or workspace_id = ${only}::uuid) order by id`,
    { name: 'privacy.workspace_copies' },
  )
  return rows.map((r) => r.ref)
}

/**
 * 1. Runners, their resources, every snapshot (with its copies in other regions) and the volumes, then the copies
 * that volumes were made from. MCH-9: those on a machine of the organisation go now, or as
 * soon as it is back: only the end of the organisation waits for that, and not for ever. One that was removed is not asked.
 */
async function runnersStep(ctx: DeletionStepContext): Promise<StepResult> {
  const { deps } = ctx
  const workspaces = await workspacesOf(ctx)
  const provider = deps.runners.provider
  const elsewhere = workspaces.filter((w) => w.ownMachineId !== null)
  const there = await onMachines(ctx, elsewhere)
  if (there.waits.machines_later && ctx.request.subjectType === 'org' && ctx.now.getTime() < ctx.request.hardDeleteAfter.getTime() + MACHINES_WAIT_DAYS * DAY_MS) throw new StepWaiting('machines of the organisation that are away')
  const recordedVolumes = new Set((ctx.request.targets.workspaces ?? []).filter((t) => t.volumeRef && !elsewhere.some((w) => w.workspaceId === t.workspaceId)).map((t) => t.workspaceId))
  const needsProvider = workspaces.some((w) => !w.ownMachineId && (w.providerRefs.length > 0 || recordedVolumes.has(w.workspaceId)))
  if (!provider) {
    if (needsProvider) throw new Error('no runner provider is configured, so the runners and volumes cannot be deleted')
    return { workspaces: workspaces.length, runners: there.runners, snapshots: 0, volumes: there.volumes, ...there.waits }
  }
  let { runners, volumes } = there
  let snapshots = 0
  for (const w of workspaces) {
    if (w.ownMachineId) continue
    for (const ref of w.providerRefs) {
      await provider.delete(ref)
      runners++
    }
    await provider.deleteWorkspaceResources?.(w.workspaceId)
    for (const volumeRef of w.volumeRefs) {
      if (deps.snapshots) {
        for (const snap of await deps.snapshots.listSnapshots(volumeRef)) {
          await deps.snapshots.deleteSnapshot(snap.id)
          snapshots++
        }
      }
      await provider.deleteVolume(volumeRef)
      volumes++
    }
  }
  if (provider.copies) for (const ref of await copiesOf(ctx)) await provider.copies.deleteCopy(ref)
  ctx.log.info('Runners, snapshots and volumes deleted', { event: 'privacy_deletion_runners', workspaces: workspaces.length, runners, snapshots, volumes, ...there.waits })
  return { workspaces: workspaces.length, runners, snapshots, volumes, ...there.waits }
}

/** What lies on machines of the organisation. `machines_later`: what is written down for one that is away. */
async function onMachines(ctx: DeletionStepContext, workspaces: Awaited<ReturnType<typeof workspacesOf>>): Promise<{ runners: number; volumes: number; waits: { machines_later?: number } }> {
  const { deps } = ctx
  const done = { runners: 0, volumes: 0 }
  let later = 0
  for (const w of workspaces) {
    const inOrg: InOrg = (fn) => deps.db.withOrg(w.orgId, fn, { name: 'privacy.own_machine' })
    const remove = async (what: LeftThere, ref: string) => {
      const answer = await deps.runners.machines?.removeThere(inOrg, { orgId: w.orgId, machineId: w.ownMachineId! }, what, ref)
      if (answer === 'later') later++
      return answer === 'removed' ? 1 : 0
    }
    for (const ref of w.providerRefs) done.runners += await remove('runner', ref)
    await remove('resources', w.workspaceId)
    for (const ref of w.volumeRefs) {
      await remove('snapshot', ref)
      done.volumes += await remove('volume', ref)
    }
  }
  return { ...done, waits: later > 0 ? { machines_later: later } : {} }
}

/** 2. Objects through PLT-17's hooks, every version in both buckets and in OPS-06's replica. */
async function objectsStep(ctx: DeletionStepContext): Promise<StepResult> {
  const { request: r, deps } = ctx
  const before = await objectsBefore(ctx)
  const counts = { objects: 0, versions: 0, replicaVersions: 0, rows: 0 }
  // What a thread's machine (MCH-1) sent has the machine's id
  const parts = r.subjectType !== 'workspace' ? [r.subjectId] : [...new Set([r.subjectId, ...(await workspacesOf(ctx)).map((w) => w.workspaceId)])]
  for (const id of parts) {
    const part = await (r.subjectType === 'org' ? deps.storageDeletion.deleteForOrg(id) : r.subjectType === 'workspace' ? deps.storageDeletion.deleteForWorkspace(r.subjectOrgId as string, id) : deps.storageDeletion.deleteForUser(id))
    for (const key of Object.keys(counts) as Array<keyof typeof counts>) counts[key] += part[key]
  }
  return { objects_before: before, objects: counts.objects, versions: counts.versions, replica_versions: counts.replicaVersions, rows: counts.rows }
}

/** The subject's object rows when the step first started (kept across attempts, so a crashed attempt still adds up). */
async function objectsBefore(ctx: DeletionStepContext): Promise<number> {
  const recorded = ctx.request.steps.objects?.result?.objects_before
  if (typeof recorded === 'number') return recorded
  const { request: r, deps } = ctx
  const rows = await system(
    deps,
    (tx) => tx.named('privacy.objects_before')<{ n: number }>`
      select count(*)::int as n from objects
      where case ${r.subjectType}::text
        when 'org' then org_id = ${r.subjectId}::uuid
        when 'workspace' then org_id = ${r.subjectOrgId}::uuid and workspace_id in (select id from workspaces where ${r.subjectId}::uuid in (id, thread_of))
        else (org_id is null and owner_user_id = ${r.subjectId}::uuid) or (class = 'export' and created_by = ${r.subjectId}::uuid) end`,
    'privacy.objects_before',
  )
  const n = rows[0]?.n ?? 0
  // Recorded before anything is deleted, so an attempt that dies half-way still leaves the count it started from.
  const record: StepRecord = { status: 'running', at: ctx.now.toISOString(), attempts: ctx.request.steps.objects?.attempts ?? 0, result: { objects_before: n } }
  await recordStep(deps, ctx.request, 'objects', record)
  ctx.request.steps.objects = record
  return n
}

/** 3. Runner credentials (PLT-15); for a person, their sessions and personal tokens (`disableUser`) and their service tokens. */
async function credentialsStep(ctx: DeletionStepContext): Promise<StepResult> {
  const { request: r, deps, now } = ctx
  if (r.subjectType === 'user') {
    const sessions = await disableUser(deps, r.subjectId, 'account_deleted')
    // A service token acts as the person who made it; once they are gone it cannot, so it stops (`user_disabled`).
    const orgs = await system(
      deps,
      (tx) => tx.named('privacy.service_token_orgs')<{ org_id: string }>`
        select distinct org_id from api_tokens where kind = 'service' and created_by = ${r.subjectId} and revoked_at is null order by org_id`,
      'privacy.service_token_orgs',
    )
    let serviceTokens = 0
    for (const { org_id: orgId } of orgs) {
      serviceTokens += await deps.db.withOrg(
        orgId,
        async (tx) => {
          const revoked = await tx.named('privacy.service_tokens_revoke')<{ id: string }>`
            update api_tokens set revoked_at = ${now}, revoked_reason = 'user_disabled', revoked_by = null
            where org_id = ${orgId} and kind = 'service' and created_by = ${r.subjectId} and revoked_at is null returning id`
          for (const t of revoked) {
            await deps.auditSink.record({ action: 'api_token.revoked', orgId, actor: DELETION_ACTOR, target: { type: 'api_token', id: t.id }, outcome: 'success', details: { kind: 'service', reason: 'user_disabled' } }, tx)
          }
          return revoked.length
        },
        { name: 'privacy.service_tokens_revoke' },
      )
    }
    return { sessions_ended: sessions, service_tokens_revoked: serviceTokens }
  }
  const orgId = r.subjectOrgId as string
  const workspaceId = r.subjectType === 'workspace' ? r.subjectId : null
  const revoked = await deps.db.withOrg(
    orgId,
    (tx) => tx.named('privacy.runner_credentials_revoke')<{ id: string }>`
      update runner_credentials set revoked_at = ${now}
      where org_id = ${orgId} and revoked_at is null and (${workspaceId}::uuid is null or workspace_id = ${workspaceId}::uuid) returning id`,
    { name: 'privacy.runner_credentials_revoke' },
  )
  return { runner_credentials_revoked: revoked.length }
}

/** 4 (organisation). Uninstall the GitHub App from installations no other organisation still uses (App JWT, PLT-05). */
async function githubStep(ctx: DeletionStepContext): Promise<StepResult> {
  const { request: r, deps } = ctx
  const rows = await system(
    deps,
    (tx) => tx.named('privacy.github_installations')<{ external_id: string; shared: boolean }>`
      select g.external_id,
        exists (select 1 from git_installations o where o.provider = 'github' and o.external_id = g.external_id and o.org_id <> ${r.subjectId} and o.removed_at is null) as shared
      from git_installations g where g.org_id = ${r.subjectId} and g.provider = 'github'
      group by g.external_id order by g.external_id`,
    'privacy.github_installations',
  )
  const mine = rows.filter((row) => !row.shared)
  if (mine.length === 0) return { installations: rows.length, uninstalled: 0, kept_shared: rows.length }
  const signer = deps.git.signer
  if (!signer) throw new Error('the GitHub App is not configured, so its installations cannot be uninstalled')
  let uninstalled = 0
  let gone = 0
  for (const row of mine) {
    try {
      await deps.git.client.request({ endpoint: 'app.installation_delete', method: 'DELETE', path: `/app/installations/${encodeURIComponent(row.external_id)}`, auth: { kind: 'jwt', jwt: await signer.jwt() }, rateLimitKey: 'app' })
      uninstalled++
    } catch (err) {
      // Uninstalled already (on GitHub, or by an earlier attempt of this step).
      if (err instanceof GitHubNotFoundError) gone++
      else throw err
    }
  }
  ctx.log.info("A deleted organisation's GitHub installations were uninstalled", { event: 'privacy_deletion_github', uninstalled, already_gone: gone, kept_shared: rows.length - mine.length })
  return { installations: rows.length, uninstalled, already_gone: gone, kept_shared: rows.length - mine.length }
}

/** 5. Secrets: an organisation's data keys first (crypto-shredding), then the rows; a workspace's own secrets and keys. */
async function secretsStep(ctx: DeletionStepContext): Promise<StepResult> {
  const { request: r, deps } = ctx
  if (r.subjectType === 'org') {
    const c = await deps.keys.deleteOrgSecrets(r.subjectId)
    return { data_keys: c.dataKeys, values: c.secrets, protector_keys: c.workspaceKeys, git_tokens: c.gitTokens }
  }
  const c = await deps.keys.deleteWorkspaceSecrets(r.subjectOrgId as string, r.subjectId)
  return { values: c.secrets, protector_keys: c.keys }
}

/**
 * 6 (organisation). The `organizations` row; every table with an `org_id` follows through `ON DELETE CASCADE`
 * (privacy-schema.integration.ts walks the schema), after what has a lot went in parts (in-parts.ts). The audit log
 * guard lets the last transaction delete the organisation's own rows (`eraseOrgAudit`, migration 0036), and its chain
 * heads and anchors go too.
 */
async function orgRowsStep(ctx: DeletionStepContext): Promise<StepResult> {
  const { request: r, deps } = ctx
  return deleteInParts(
    (fn) =>
      system(
        deps,
        async (tx) => {
          const live = await tx.named('privacy.org_still_deleted')<{ deleted: boolean }>`select deleted_at is not null as deleted from organizations where id = ${r.subjectId} for no key update`
          if (live[0] && !live[0].deleted) throw new Error('the organisation is not deleted (restored without cancelling its request)')
          return fn(tx)
        },
        'privacy.org_rows',
      ),
    { orgId: r.subjectId, notInParts: NOT_IN_PARTS },
    async (tx) => {
      const audit = await eraseOrgAudit(tx, r.subjectId)
      const orgs = await tx.named('privacy.org_delete')`delete from organizations where id = ${r.subjectId} returning id`
      return { organizations: orgs.length, audit_rows: audit.auditEvents, chain_heads: audit.chainHeads, anchors: audit.anchors }
    },
  )
}

/** 5 (workspace). Its rows: the workspace (its children cascade, the machines of its threads too) and the rows that name one of these without a foreign key. */
async function workspaceRowsStep(ctx: DeletionStepContext): Promise<StepResult> {
  const { request: r, deps } = ctx
  const orgId = r.subjectOrgId as string
  return deps.db.withOrg(
    orgId,
    async (tx) => {
      const all = tx.fragment`select id from workspaces where org_id = ${orgId} and ${r.subjectId}::uuid in (id, thread_of)`
      const events = await tx.named('privacy.ws_events')`delete from workspace_events where org_id = ${orgId} and workspace_id in (${all}) returning id`
      const watches = await tx.named('privacy.ws_watches')`delete from runner_watches where org_id = ${orgId} and workspace_id in (${all}) returning workspace_id`
      const connections = await tx.named('privacy.ws_connections')`delete from gateway_connections where org_id = ${orgId} and workspace_id in (${all}) returning id`
      const ws = await tx.named('privacy.ws_delete')`delete from workspaces where org_id = ${orgId} and id = ${r.subjectId} returning id`
      return { workspaces: ws.length, events: events.length, watches: watches.length, connections: connections.length }
    },
    { name: 'privacy.workspace_rows' },
  )
}

/** The first owner of an organisation other than `userId`, or null. */
async function otherOwner(tx: OrgTx, userId: string): Promise<string | null> {
  const rows = await tx.named('privacy.other_owner')<{ user_id: string }>`
    select m.user_id from memberships m where m.org_id = ${tx.orgId} and ${isOwnerRow(tx)} and m.user_id <> ${userId} order by m.created_at, m.user_id limit 1`
  return rows[0]?.user_id ?? null
}

/**
 * 3 (person). The person's workspaces: each one they own gets a workspace deletion request, due at once (their volume
 * holds their provider keys and saved sign-ins, which must not pass to anyone else); a project agent workspace
 * (SAG-01) passes to an owner of the organisation instead, as when a project's owner changes. Workspaces of an
 * organisation that is being deleted go with it.
 */
async function userWorkspacesStep(ctx: DeletionStepContext): Promise<StepResult> {
  const { request: r, deps, now } = ctx
  const owned = await system(
    deps,
    (tx) => tx.named('privacy.user_workspaces')<{ id: string; org_id: string; kind: string; org_deleting: boolean }>`
      select w.id, w.org_id, w.kind,
        exists (select 1 from deletion_requests d where d.subject_type = 'org' and d.subject_id = w.org_id and d.status in ('scheduled', 'running')) as org_deleting
      from workspaces w join organizations o on o.id = w.org_id
      where w.owner_user_id = ${r.subjectId} order by w.org_id, w.id`,
    'privacy.user_workspaces',
  )
  let requested = 0
  let transferred = 0
  for (const ws of owned) {
    // The machines of threads (MCH-1) go with their workspace
    if (ws.org_deleting || ws.kind === 'thread') continue
    if (ws.kind !== 'interactive') {
      const live = await deps.db.withOrg(ws.org_id, async (tx) => {
        const w = await getWorkspace(tx, ws.id)
        return w && w.desiredState !== 'deleted' && w.state !== 'deleted' ? await otherOwner(tx, r.subjectId) : null
      }, { name: 'privacy.agent_workspace_owner' })
      if (live) {
        await deps.runners.transferAgentWorkspace(ws.org_id, ws.id, live)
        transferred++
        continue
      }
    }
    const kick = await deps.db.withOrg(
      ws.org_id,
      async (tx) => {
        await lockWorkspace(tx, ws.id)
        const w = await getWorkspace(tx, ws.id, { forUpdate: true })
        if (!w) return false
        let changed = false
        if (w.desiredState !== 'deleted' && w.state !== 'deleted') {
          await setDesiredState(tx, w.id, 'deleted', 'owner_deleted')
          await deps.auditSink.record(
            { action: 'workspace.deleted', orgId: ws.org_id, actor: DELETION_ACTOR, target: { type: 'workspace', id: w.id }, outcome: 'success', details: { from_state: w.state, volume_retention_days: 0 } },
            tx,
          )
          changed = true
        }
        const made = await createWorkspaceDeletionRequest(tx, w.id, { requestedBy: null, source: 'account', at: now, hardDeleteAfter: now, audit: deps.auditSink, who: { actor: DELETION_ACTOR } })
        if (made.created) requested++
        return changed
      },
      { name: 'privacy.user_workspace_delete' },
    )
    if (kick) await deps.runners.kick(ws.org_id, ws.id)
  }
  return { owned: owned.length, deletion_requested: requested, transferred }
}

/** 4 (person). Leave every organisation that is not being deleted (PLT-04's hooks revoke their access and tokens there). */
async function membershipsStep(ctx: DeletionStepContext): Promise<StepResult> {
  const { request: r, deps } = ctx
  const orgs = await system(
    deps,
    (tx) => tx.named('privacy.user_memberships')<{ org_id: string; role: string; deleted: boolean }>`
      select m.org_id, m.role, o.deleted_at is not null as deleted from memberships m join organizations o on o.id = m.org_id
      where m.user_id = ${r.subjectId} order by m.org_id`,
    'privacy.user_memberships',
  )
  const clock = () => ctx.now.getTime()
  const store = new OrgStore(deps.db, clock, deps.config.orgs, deps.auditSink)
  let left = 0
  for (const m of orgs) {
    if (m.deleted) continue
    await deps.db.withOrg(
      m.org_id,
      (tx) => store.removeMember(tx, { userId: r.subjectId, requestId: null, ip: null, userAgent: null, auditActor: DELETION_ACTOR }, m.role as 'owner', r.subjectId),
      { name: 'privacy.user_leave', userId: r.subjectId },
    )
    left++
  }
  return { left, in_deleted_orgs: orgs.length - left }
}

/**
 * 5 (person). A spec project the person alone owns, in an organisation that stays, passes to an owner of that
 * organisation (a project keeps at least one owner). Ids of the person in rows of others that have no foreign key to
 * `users` are set to null (and their name in notifications); the Specs columns that do have one are set to null here
 * too, so what they wrote stays with the organisation as "Deleted user". Audit and activity rows keep the id (no name
 * or email) for their retention.
 */
async function authorsStep(ctx: DeletionStepContext): Promise<StepResult> {
  const { request: r, deps, now } = ctx
  const id = r.subjectId
  return system(
    deps,
    async (tx) => {
      const n = async (name: string, q: Promise<unknown[]>) => [name, (await q).length] as const
      const counts = [
        await n(
          'spec_projects_handed_over',
          tx.named('privacy.authors_spec_owner')`
            with sole as (
              select p.org_id, p.id as project_id from spec_projects p join organizations o on o.id = p.org_id
              where o.deleted_at is null
                and exists (select 1 from spec_project_members m where m.project_id = p.id and m.user_id = ${id} and ${ownsProjectRow(tx, tx.fragment`m`)})
                and not exists (select 1 from spec_project_members m where m.project_id = p.id and m.user_id <> ${id} and ${ownsProjectRow(tx, tx.fragment`m`)})
            ), heir as (
              select s.org_id, s.project_id,
                (select ms.user_id from memberships ms where ms.org_id = s.org_id and ${isOwnerRow(tx, tx.fragment`ms`)} and ms.user_id <> ${id} order by ms.created_at, ms.user_id limit 1) as user_id
              from sole s
            )
            insert into spec_project_members (org_id, project_id, user_id, role, added_by, created_at, updated_at)
            select org_id, project_id, user_id, 'owner', null, ${now}, ${now} from heir where user_id is not null
            on conflict (project_id, user_id) do update set role = 'owner', updated_at = excluded.updated_at
            returning project_id`,
        ),
        await n('notifications', tx.named('privacy.authors_notifications')`update notifications set actor_id = null, actor_name = null where actor_id = ${id} returning id`),
        // SGN-9: what they left stays, as left by an account that is gone
        await n('handover_things', tx.named('privacy.authors_handover')`update handover_things set from_user_id = null, from_name = null where from_user_id = ${id} returning id`),
        await n('workspace_access', tx.named('privacy.authors_access')`update workspace_access set added_by = null where added_by = ${id} returning workspace_id`),
        // CTL-5: who may use a workspace stays as it was, by whoever it was
        await n('workspace_access_held', tx.named('privacy.authors_access_held')`update workspace_access_held set added_by = null where added_by = ${id} returning workspace_id`),
        await n('workspace_repository_allowances', tx.named('privacy.authors_allowances')`update workspace_repository_allowances set allowed_by = null where allowed_by = ${id} returning workspace_id`),
        await n('api_tokens', tx.named('privacy.authors_tokens')`update api_tokens set revoked_by = null where revoked_by = ${id} returning id`),
        await n('runner_events', tx.named('privacy.authors_runner_events')`update runner_events set user_id = null where user_id = ${id} returning id`),
        await n('usage_events', tx.named('privacy.authors_usage')`update usage_events set user_id = null where user_id = ${id} returning id`),
        // CTL-1: what was spent stays in the sums of the organisation, without a person; their own sums and budgets go
        await n('spend_entries', tx.named('privacy.authors_spend')`update spend_entries set user_id = null where user_id = ${id} returning key`),
        await n('spend_purses', tx.named('privacy.authors_purses')`update spend_purses set user_id = null where user_id = ${id} returning id`),
        await n('spend_budgets', tx.named('privacy.spend_budgets')`delete from spend_budgets where user_id = ${id} returning id`),
        await n('spend_budgets_by', tx.named('privacy.authors_spend_budgets')`
          update spend_budgets set created_by = nullif(created_by, ${id}), updated_by = nullif(updated_by, ${id}) where created_by = ${id} or updated_by = ${id} returning id`),
        await n('spend_buckets', tx.named('privacy.spend_buckets')`delete from spend_buckets where org_id in (select id from organizations) and subject = ${`user:${id}`} returning org_id`),
        await n('spend_places', tx.named('privacy.spend_places')`delete from spend_places where user_id = ${id} returning session_id`),
        await n('spend_notices', tx.named('privacy.spend_notices')`delete from spend_notices where subject = ${`user:${id}`} returning budget_id`),
        // CTL-2: what they asked for goes with its reasons; what they decided about others stays, without them
        await n('spend_requests', tx.named('privacy.spend_requests')`delete from spend_requests where user_id = ${id} returning id`),
        await n('spend_requests_by', tx.named('privacy.authors_spend_requests')`
          update spend_requests set first_user_id = nullif(first_user_id, ${id}), decided_by = nullif(decided_by, ${id}) where first_user_id = ${id} or decided_by = ${id} returning id`),
        await n('spend_group_budgets', tx.named('privacy.authors_spend_group_budgets')`
          update spend_group_budgets set owner_user_id = nullif(owner_user_id, ${id}), created_by = nullif(created_by, ${id}), updated_by = nullif(updated_by, ${id})
          where owner_user_id = ${id} or created_by = ${id} or updated_by = ${id} returning id`),
        await n('spend_group_choices', tx.named('privacy.spend_group_choices')`delete from spend_group_choices where user_id = ${id} returning org_id`),
        await n('spend_group_choices_by', tx.named('privacy.authors_spend_group_choices')`update spend_group_choices set chosen_by = null where chosen_by = ${id} returning org_id`),
        await n('spend_group_notices', tx.named('privacy.spend_group_notices')`delete from spend_group_notices where subject = ${`user:${id}`} returning budget_id`),
        // DOR-4: who may start threads from a channel, when they are named one by one
        await n('cowork_chat_rooms', tx.named('privacy.authors_chat_rooms')`update cowork_chat_rooms set people = array_remove(people, ${id}::uuid) where people @> array[${id}::uuid] returning id`),
        await n('gateway_connections', tx.named('privacy.authors_gateway')`delete from gateway_connections where user_id = ${id} returning id`),
        await n('spec_projects', tx.named('privacy.authors_spec_projects')`update spec_projects set created_by = null where created_by = ${id} returning id`),
        await n('spec_project_members', tx.named('privacy.authors_spec_members')`update spec_project_members set added_by = null where added_by = ${id} returning user_id`),
        await n('spec_project_repositories', tx.named('privacy.authors_spec_repos')`update spec_project_repositories set created_by = null where created_by = ${id} returning id`),
        await n('specs', tx.named('privacy.authors_specs')`update specs set created_by = null where created_by = ${id} returning id`),
        await n('spec_document_versions', tx.named('privacy.authors_spec_versions')`update spec_document_versions set created_by = null where created_by = ${id} returning id`),
        // SPC-06: version authors and who named a version (arrays cannot hold a foreign key; `named_by` has one)
        await n('spec_document_version_authors', tx.named('privacy.authors_spec_version_authors')`
          update spec_document_versions set authors = array_remove(authors, ${id}::uuid) where authors @> array[${id}::uuid] returning id`),
        await n('spec_document_authors', tx.named('privacy.authors_spec_document_authors')`
          update spec_documents set authors_since_version = array_remove(authors_since_version, ${id}::uuid) where authors_since_version @> array[${id}::uuid] returning id`),
        await n('spec_document_updates', tx.named('privacy.authors_spec_updates')`update spec_document_updates set actor_user_id = null where actor_user_id = ${id} returning id`),
        await n('spec_activity', tx.named('privacy.authors_spec_activity')`update spec_activity set actor_user_id = null where actor_user_id = ${id} returning id`),
      ]
      return Object.fromEntries(counts)
    },
    'privacy.authors',
  )
}

/** 6 (person). The `users` row, once no workspace is theirs any more; their own rows go with it (foreign keys). */
async function userRowsStep(ctx: DeletionStepContext): Promise<StepResult> {
  const { request: r, deps } = ctx
  return system(
    deps,
    async (tx) => {
      const owned = await tx.named('privacy.user_owned_left')<{ n: number }>`select count(*)::int as n from workspaces where owner_user_id = ${r.subjectId}`
      if ((owned[0]?.n ?? 0) > 0) throw new StepWaiting('workspace deletion requests')
      // A spec project they alone own is left only in an organisation being deleted (step 5 hands over the others):
      // it goes with that organisation, and deleting the person first would leave it without an owner.
      const sole = await tx.named('privacy.user_sole_spec_owner')<{ n: number }>`
        select count(*)::int as n from spec_project_members m
        where m.user_id = ${r.subjectId} and ${ownsProjectRow(tx, tx.fragment`m`)}
          and not exists (select 1 from spec_project_members o where o.project_id = m.project_id and o.user_id <> m.user_id and ${ownsProjectRow(tx, tx.fragment`o`)})`
      if ((sole[0]?.n ?? 0) > 0) throw new StepWaiting('organisation deletion requests')
      const users = await tx.named('privacy.user_delete')`delete from users where id = ${r.subjectId} returning id`
      return { users: users.length }
    },
    'privacy.user_rows',
  )
}

/** 7. The request becomes its tombstone: ids, times and step results only. */
async function tombstoneStep(ctx: DeletionStepContext): Promise<StepResult> {
  return { tombstone: true }
}

// ---------------------------------------------------------------------------------------------------------------------
// Running requests

/** Writes one step's record (a system transaction: the subject's organisation may be gone). */
async function recordStep(deps: DeletionDeps, request: DeletionRequest, name: string, record: StepRecord): Promise<void> {
  await system(
    deps,
    (tx) => tx.named('privacy.step_record')`
      update deletion_requests set steps = jsonb_set(steps, array[${name}]::text[], ${record as unknown as Record<string, unknown>}::jsonb, true) where id = ${request.id}`,
    'privacy.step_record',
  )
}

function errorText(err: unknown): string {
  return redactSecretsInText(err instanceof Error ? err.message : String(err)).slice(0, 500)
}

export type RunOutcome = 'done' | 'failed' | 'waiting' | 'cancelled'

/**
 * Carries out one claimed request from its first step that is not done. Returns how it ended; a failed or waiting
 * request is released for the next sweep. `steps` is `stepsFor(subject)` (tests pass their own).
 */
export async function runRequest(deps: DeletionDeps, claimed: DeletionRequest, now: Date, log: Logger, steps: StepDef[] = stepsFor(claimed.subjectType)): Promise<RunOutcome> {
  const request = { ...claimed, steps: { ...claimed.steps } }
  const rlog = log.child({ deletion_request_id: request.id, subject_type: request.subjectType })
  for (const s of steps) {
    if (request.steps[s.name]?.status === 'done') continue
    // A restore (or an operator) may have cancelled it meanwhile: stop before anything else changes.
    const status = await system(deps, (tx) => tx.named('privacy.request_status')<{ status: string }>`select status from deletion_requests where id = ${request.id}`, 'privacy.request_status')
    if (status[0]?.status !== 'running') {
      rlog.info('A deletion request stopped: it was cancelled', { event: 'privacy.deletion.cancelled', step: s.name })
      return 'cancelled'
    }
    if (request.subjectType === 'workspace' && s.name === 'runners' && !(await workspaceStillDeleted(deps, request))) {
      await finish(deps, request, 'cancelled', now)
      rlog.info('A workspace deletion request was cancelled: the workspace is no longer deleted', { event: 'privacy.deletion.cancelled', step: s.name })
      return 'cancelled'
    }
    const previous = request.steps[s.name]
    const attempts = (previous?.status === 'failed' || previous?.status === 'running' ? previous.attempts : 0) + 1
    try {
      const result = (await s.run({ request, deps, log: rlog.child({ step: s.name }), now })) ?? {}
      const merged = { ...(request.steps[s.name]?.result ?? {}), ...result }
      const record: StepRecord = { status: 'done', at: now.toISOString(), attempts, result: merged }
      await recordStep(deps, request, s.name, record)
      request.steps[s.name] = record
      deps.metrics.steps.inc({ step: metricStep(s.name), result: 'done' })
    } catch (err) {
      if (err instanceof StepWaiting) {
        const record: StepRecord = { ...(request.steps[s.name] ?? { attempts: 0 }), status: 'running', at: now.toISOString(), result: { ...(request.steps[s.name]?.result ?? {}), waiting_for: err.waitingFor } }
        await recordStep(deps, request, s.name, record)
        await release(deps, request)
        deps.metrics.steps.inc({ step: metricStep(s.name), result: 'waiting' })
        rlog.info('A deletion step waits for other work', { event: 'privacy.deletion.waiting', step: s.name, waiting_for: err.waitingFor })
        return 'waiting'
      }
      const failingSince = previous?.status === 'failed' && previous.failingSince ? previous.failingSince : now.toISOString()
      const record: StepRecord = { status: 'failed', at: now.toISOString(), attempts, error: errorText(err), failingSince, ...(request.steps[s.name]?.result ? { result: request.steps[s.name]!.result } : {}) }
      await recordStep(deps, request, s.name, record)
      await release(deps, request)
      deps.metrics.steps.inc({ step: metricStep(s.name), result: 'failed' })
      const failingMs = now.getTime() - new Date(failingSince).getTime()
      const fields = { step: s.name, attempts, failing_since: failingSince, error_message: record.error }
      if (failingMs >= STEP_TICKET_MS) rlog.error('A deletion step has failed for 24 hours: complete it by hand (docs/runbooks/privacy-requests.md)', { event: 'privacy.deletion.step_failing', ticket: true, ...fields })
      else rlog.warn('A deletion step failed; the next sweep tries again', { event: 'privacy.deletion.step_failed', ...fields })
      return 'failed'
    }
  }
  await finish(deps, request, 'done', now)
  const counts = Object.fromEntries(Object.entries(request.steps).map(([name, rec]) => [name, rec.result ?? {}]))
  rlog.info('A deletion request is done', { event: 'privacy.deletion.done', subject_id: request.subjectId, requested_at: request.requestedAt.toISOString(), steps: counts })
  return 'done'
}

/** Step names as metric labels: the built-in ones, and `registered` for the others (a bounded set). */
function metricStep(name: string): string {
  return BUILT_IN.has(name) ? name : 'registered'
}

async function workspaceStillDeleted(deps: DeletionDeps, request: DeletionRequest): Promise<boolean> {
  const rows = await deps.db.withOrg(
    request.subjectOrgId as string,
    (tx) => tx.named('privacy.ws_deleted')<{ deleted: boolean }>`select (desired_state = 'deleted' or state = 'deleted') as deleted from workspaces where id = ${request.subjectId}`,
    { name: 'privacy.ws_deleted' },
  )
  // A workspace whose row is gone already was deleted.
  return rows[0]?.deleted ?? true
}

async function release(deps: DeletionDeps, request: DeletionRequest): Promise<void> {
  await system(deps, (tx) => tx.named('privacy.request_release')`update deletion_requests set lease_until = null where id = ${request.id} and status = 'running'`, 'privacy.request_release')
}

async function finish(deps: DeletionDeps, request: DeletionRequest, status: 'done' | 'cancelled', now: Date): Promise<void> {
  await system(
    deps,
    (tx) => tx.named('privacy.request_finish')`
      update deletion_requests set status = ${status}, lease_until = null,
        completed_at = case when ${status} = 'done' then ${now}::timestamptz else completed_at end,
        cancelled_at = case when ${status} = 'cancelled' then ${now}::timestamptz else cancelled_at end
      where id = ${request.id} and status = 'running'`,
    'privacy.request_finish',
  )
}

/**
 * Takes the next due request that no worker holds: workspaces first, then organisations, then people (a person's
 * request waits for their workspaces and organisations), oldest due first.
 */
export async function claimNext(deps: DeletionDeps, now: Date, options: { exclude?: readonly string[]; only?: string } = {}): Promise<DeletionRequest | null> {
  const exclude = [...(options.exclude ?? [])]
  const rows = await system(
    deps,
    (tx) => tx.named('privacy.request_claim')<RawRequest>`
      update deletion_requests set status = 'running', started_at = coalesce(started_at, ${now}), lease_until = ${new Date(now.getTime() + LEASE_MS)}
      where id = (
        select id from deletion_requests
        where status in ('scheduled', 'running') and hard_delete_after <= ${now} and (lease_until is null or lease_until <= ${now})
          and not (id = any(${`{${exclude.join(',')}}`}::uuid[]))
          and (${options.only ?? null}::uuid is null or id = ${options.only ?? null}::uuid)
        order by case subject_type when 'workspace' then 0 when 'org' then 1 else 2 end, hard_delete_after, id
        limit 1 for update skip locked)
      returning *`,
    'privacy.request_claim',
  )
  return rows[0] ? requestOf(rows[0]) : null
}

export interface SweepSummary {
  done: number
  failed: number
  waiting: number
  cancelled: number
}

/**
 * One sweep: every due request (at most `SWEEP_MAX_REQUESTS`), then the overdue and failing counts for the tickets.
 * `now` is the privacy clock. A request that waits gets one more turn after the others ran, so a person's request
 * finishes in the same sweep as the workspace requests its `workspaces` step made.
 */
export async function runDueDeletions(deps: DeletionDeps, now: Date, log: Logger, options: { only?: string } = {}): Promise<SweepSummary> {
  const summary: SweepSummary = { done: 0, failed: 0, waiting: 0, cancelled: 0 }
  const count = (outcome: RunOutcome) => summary[outcome === 'done' ? 'done' : outcome === 'failed' ? 'failed' : outcome === 'cancelled' ? 'cancelled' : 'waiting']++
  const seen: string[] = []
  const waiting: string[] = []
  for (let i = 0; i < SWEEP_MAX_REQUESTS; i++) {
    const claimed = await claimNext(deps, now, { exclude: [...seen, ...waiting], ...(options.only ? { only: options.only } : {}) })
    if (!claimed) break
    const outcome = await runRequest(deps, claimed, now, log)
    if (outcome === 'waiting') waiting.push(claimed.id)
    else {
      seen.push(claimed.id)
      count(outcome)
    }
  }
  for (const id of waiting) {
    const again = await claimNext(deps, now, { only: id })
    count(again ? await runRequest(deps, again, now, log) : 'waiting')
  }
  await updateGauges(deps, now, log)
  return summary
}

/**
 * The gauges of the tickets: requests by state, those still open 25 days after they were made (each logged once as
 * `privacy.deletion.overdue` and marked `overdue_at`), and those whose step has failed for 24 hours.
 */
export async function updateGauges(deps: Pick<DeletionDeps, 'db' | 'metrics'>, now: Date, log: Logger): Promise<{ overdue: number; failing: number }> {
  const overdueBefore = new Date(now.getTime() - OVERDUE_DAYS * DAY_MS)
  const { counts, newlyOverdue, overdue, failing } = await deps.db.system(
    'privacy.deletion',
    async (tx) => {
      const counts = await tx.named('privacy.request_counts')<{ status: string; subject_type: string; n: number }>`
        select status, subject_type, count(*)::int as n from deletion_requests group by status, subject_type`
      const newlyOverdue = await tx.named('privacy.request_overdue_mark')<{ id: string; subject_type: string; requested_at: Date }>`
        update deletion_requests set overdue_at = ${now}
        where status in ('scheduled', 'running') and requested_at <= ${overdueBefore} and overdue_at is null
        returning id, subject_type, requested_at`
      const overdue = await tx.named('privacy.request_overdue_count')<{ n: number }>`
        select count(*)::int as n from deletion_requests where status in ('scheduled', 'running') and requested_at <= ${overdueBefore}`
      const failing = await tx.named('privacy.request_failing_count')<{ n: number }>`
        select count(*)::int as n from deletion_requests d
        where d.status in ('scheduled', 'running') and exists (
          select 1 from jsonb_each(d.steps) s
          where s.value->>'status' = 'failed' and (s.value->>'failingSince')::timestamptz <= ${new Date(now.getTime() - STEP_TICKET_MS)})`
      return { counts, newlyOverdue, overdue: overdue[0]?.n ?? 0, failing: failing[0]?.n ?? 0 }
    },
    { name: 'privacy.request_gauges' },
  )
  for (const status of DELETION_STATUSES) {
    for (const subject of DELETION_SUBJECTS) {
      const n = counts.find((c) => c.status === status && c.subject_type === subject)?.n ?? 0
      deps.metrics.requests.set(n, { status, subject_type: subject })
    }
  }
  deps.metrics.overdue.set(overdue)
  deps.metrics.failing.set(failing)
  for (const r of newlyOverdue) {
    log.error('A deletion request is not done 25 days after it was made: finish it by hand (docs/runbooks/privacy-requests.md)', {
      event: 'privacy.deletion.overdue',
      ticket: true,
      deletion_request_id: r.id,
      subject_type: r.subject_type,
      requested_at: new Date(r.requested_at).toISOString(),
    })
  }
  return { overdue, failing }
}

// ---------------------------------------------------------------------------------------------------------------------
// The job kind

export function registerDeletionJob(registry: JobRegistry, deps: () => DeletionDeps): void {
  if (registry.has(DELETION_JOB)) return
  registry.register(DELETION_JOB, {
    samplePayload: {},
    schedule: { everySeconds: DELETION_SWEEP_SECONDS },
    maxAttempts: 3,
    async handler(_payload, ctx) {
      const d = deps()
      const now = privacyClock(d.config, () => ctx.now().getTime())()
      const summary = await runDueDeletions(d, new Date(now), ctx.log)
      if (summary.done + summary.failed + summary.waiting + summary.cancelled > 0) ctx.log.info('Deletion sweep done', { event: 'privacy_deletion_sweep', ...summary })
    },
  })
}
