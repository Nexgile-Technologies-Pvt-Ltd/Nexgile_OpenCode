/**
 * JSY-2.1 (#1090): making the webhook of a copied project, taking it away, and looking after the ones that Nexgile made.
 *
 * - **By hand** (`person`): Nexgile gives the address and a secret, once; an administrator of the tracker makes the webhook
 *   with them. Linear thinks of the secret itself: Nexgile gives the address, and a person brings the secret (`secret_needed` until then).
 * - **By Nexgile** (Jira Cloud, Azure DevOps, GitHub, GitLab, Linear): the connected account makes it, when it may. The tracker is asked first and
 *   nothing is stored when it refuses.
 * - **A new one replaces the one before**, whose address then answers 401; one that Nexgile made is taken away there.
 * - **`trackers.webhooks`** looks at each webhook that Nexgile made once a day. One that is gone is made again with a new
 *   secret. When that fails the project says so, and it is tried again every hour. One that a person turned off there
 *   stays off. Without a webhook nothing is lost: the question every five minutes finds each change.
 */
import type { Db, OrgTx } from '@nexgile/db'
import type { TrackerConnectionKind, TrackerWebhookProblem } from '@nexgile/platform-client'
import { randomBytes, randomUUID } from 'node:crypto'
import type { AuditSink } from '../../audit/sink.ts'
import { ApiError } from '../../http/errors.ts'
import type { JobContext } from '../../jobs/registry.ts'
import { ConnectionProblem } from '../../knowledge/connections/kinds.ts'
import { openConnection, type ConnectionCaller, type ConnectionDeps } from '../../knowledge/connections/service.ts'
import { problemOf } from '../../knowledge/connections/session.ts'
import { packEncrypted } from '../../notifications/email-data.ts'
import type { Counter } from '../../observability/metrics.ts'
import { TrackerError } from '../errors.ts'
import { productOf } from '../products.ts'
import type { TrackerRow } from '../store.ts'
import { NotAllowed } from '../webhooks.ts'
import { hookUrl, recordSync, requireTracker } from './settings.ts'
import { noteHook, storeHook, syncOf, type SyncRow } from './store.ts'
import { HOOK_SECRET_LABEL } from './webhook.ts'

/** A person waits for these calls. */
const CALL_TIMEOUT_MS = 25_000
const LOOK_EVERY_MS = 24 * 3_600_000
const TRY_AGAIN_MS = 3_600_000
const HOOKS_AT_ONCE = 200

export interface HookDeps {
  db: Db
  auditSink: AuditSink
  connections: ConnectionDeps
  publicUrl: string
  now(): number
}

interface NewHook {
  id: string
  secret: string
}
/** The id is in the address, so nobody guesses it. */
const newHook = (): NewHook => ({ id: randomUUID(), secret: randomBytes(32).toString('base64url') })

const store = async (tx: OrgTx, deps: Pick<HookDeps, 'connections'>, trackerId: string, hook: NewHook, externalId: string | null, now: Date, problem: TrackerWebhookProblem | null = null): Promise<void> => {
  const secret = packEncrypted(await deps.connections.encryptForOrg(tx, { label: HOOK_SECRET_LABEL, id: hook.id }, hook.secret))
  await storeHook(tx, trackerId, { id: hook.id, secret, externalId, checkAt: externalId === null ? null : new Date(now.getTime() + LOOK_EVERY_MS), problem }, now)
}

/** 409 with the reason when the tracker does not do it. */
function refusal(err: unknown): ApiError {
  if (err instanceof ApiError) return err
  if (err instanceof NotAllowed) return new ApiError('conflict', 'The connected account may not make webhooks there.', { details: { reason: 'not_allowed' } })
  const problem = err instanceof TrackerError ? err : problemOf(err)
  return new ApiError('conflict', problem instanceof ConnectionProblem ? problem.message : 'The webhook was not made.', { details: { reason: problem.code } })
}

/** Takes a webhook away that is not needed any more; what the tracker still sends for one that stays is refused. */
async function takeAway(deps: HookDeps, orgId: string, { kind, connectionId }: Pick<TrackerRow, 'kind' | 'connectionId'>, externalId: string | null): Promise<boolean> {
  const { webhooks } = productOf(kind)
  if (!webhooks || !connectionId || !externalId) return false
  try {
    await webhooks.remove(await openConnection(deps.connections, orgId, connectionId, AbortSignal.timeout(CALL_TIMEOUT_MS)), externalId)
    return true
  } catch {
    return false
  }
}

/** Answers the secret for who makes the webhook by hand; `given`: the one that the tracker made for the webhook at the address of before, which stays. */
export async function makeWebhook(deps: HookDeps, caller: ConnectionCaller, trackerId: string, { by, secret: given }: { by: 'person' | 'nexgile'; secret?: string | undefined }, sees: (tx: OrgTx, tracker: TrackerRow) => Promise<unknown>): Promise<string | null> {
  const { orgId } = caller
  const { tracker, old } = await deps.db.withOrg(
    orgId,
    async (tx) => {
      const tracker = await requireTracker(tx, trackerId)
      await sees(tx, tracker)
      if (tracker.state === 'disconnected') throw new ApiError('conflict', 'This project is not connected any more.', { details: { reason: 'disconnected' } })
      if (by === 'nexgile' && !productOf(tracker.kind).webhooks) throw new ApiError('conflict', 'Somebody who may do so there makes the webhook of this tracker by hand.', { details: { reason: 'by_hand_only' } })
      const old = (await syncOf(tx, trackerId)).hook
      if (given !== undefined) requireOwnSecret(tracker, old)
      return { tracker, old }
    },
    { name: 'trackers.webhook_of' },
  )
  const hook = given === undefined ? newHook() : { id: old!.id, secret: given }
  let externalId: string | null = null
  const { webhooks } = productOf(tracker.kind)
  /** It is the tracker that thinks of it, and nobody brought it yet: what is stored nobody knows, so that no message is taken. */
  const waits = by === 'person' && given === undefined && webhooks?.makesSecret === true
  if (by === 'nexgile' && webhooks) {
    try {
      const session = await openConnection(deps.connections, orgId, tracker.connectionId!, AbortSignal.timeout(CALL_TIMEOUT_MS))
      externalId = await webhooks.make(session, { url: hookUrl(deps.publicUrl, tracker.kind, hook.id), secret: hook.secret, project: tracker.externalId })
    } catch (err) {
      throw refusal(err)
    }
  }
  await deps.db.withOrg(
    orgId,
    async (tx) => {
      await requireTracker(tx, trackerId, { lock: true })
      // the secret is of the address that the person had: another one was made meanwhile
      if (given !== undefined && (await syncOf(tx, trackerId, { lock: true })).hook?.id !== hook.id) throw noAddress()
      await store(tx, deps, trackerId, hook, externalId, new Date(deps.now()), waits ? 'secret_needed' : null)
      await recordSync(tx, deps, caller, 'specs.tracker.webhook_made', trackerId, { project_id: tracker.projectId, by, again: old !== null })
    },
    { name: 'trackers.webhook_store' },
  )
  await takeAway(deps, orgId, tracker, old?.externalId ?? null)
  return by === 'person' && given === undefined && !waits ? hook.secret : null
}

const noAddress = () => new ApiError('conflict', 'Make the address of the webhook first.', { details: { reason: 'no_address' } })

/** A secret is brought only for a webhook that a person makes, in a tracker that thinks of it. */
function requireOwnSecret({ kind }: TrackerRow, hook: SyncRow['hook']): void {
  if (productOf(kind).webhooks?.makesSecret !== true) throw new ApiError('validation_failed', undefined, { details: [{ path: 'secret', message: 'is made by Nexgile for this tracker' }] })
  if (!hook || hook.externalId !== null) throw noAddress()
}

export async function removeWebhook(deps: HookDeps, caller: ConnectionCaller, trackerId: string, sees: (tx: OrgTx, tracker: TrackerRow) => Promise<unknown>): Promise<void> {
  const { orgId } = caller
  const gone = await deps.db.withOrg(
    orgId,
    async (tx) => {
      await sees(tx, await requireTracker(tx, trackerId))
      const tracker = await requireTracker(tx, trackerId, { lock: true })
      const { hook } = await syncOf(tx, trackerId, { lock: true })
      if (!hook) return null
      await storeHook(tx, trackerId, null, new Date(deps.now()))
      await recordSync(tx, deps, caller, 'specs.tracker.webhook_removed', trackerId, { project_id: tracker.projectId, by: hook.externalId === null ? 'person' : 'nexgile' })
      return { tracker, externalId: hook.externalId }
    },
    { name: 'trackers.webhook_remove' },
  )
  if (gone) await takeAway(deps, orgId, gone.tracker, gone.externalId)
}

/** `there` and `made_again` are good; the others are said on the project's page and tried again. */
export type LookResult = 'there' | 'made_again' | 'turned_off' | 'not_allowed' | 'failed'

export interface LookDeps extends HookDeps {
  enabled(orgId: string): boolean
  /** `tracker_webhook_checks_total{result}` */
  checks?: Counter
}

interface DueHook {
  orgId: string
  trackerId: string
  hookId: string
  externalId: string
  connectionId: string
  kind: TrackerConnectionKind
  /** Its id there. */
  project: string
}

/** `trackers.webhooks`: looks at the webhooks that are due, those of paused projects too. */
export async function lookAfterWebhooks(deps: LookDeps, ctx: Pick<JobContext, 'db' | 'now' | 'log' | 'signal'>): Promise<Record<LookResult, number>> {
  const results: Record<LookResult, number> = { there: 0, made_again: 0, turned_off: 0, not_allowed: 0, failed: 0 }
  const due = await ctx.db.system(
    'trackers.due',
    (tx) => tx.named('trackers.hook.due')<DueHook>`
      select s.org_id as "orgId", s.tracker_id as "trackerId", s.hook_id as "hookId", s.hook_external_id as "externalId", p.connection_id as "connectionId", p.kind, p.external_id as project
      from tracker_sync s join tracker_projects p on p.org_id = s.org_id and p.id = s.tracker_id join organizations o on o.id = s.org_id
      where s.hook_check_at <= ${ctx.now()} and s.hook_external_id is not null and p.state in ('active', 'paused') and p.connection_id is not null and o.deleted_at is null and o.suspended_at is null and o.key_locked_at is null
      order by s.hook_check_at limit ${HOOKS_AT_ONCE}`,
    { name: 'trackers.webhooks' },
  )
  for (const hook of due) {
    if (ctx.signal.aborted) break
    if (!deps.enabled(hook.orgId)) continue
    const found = await look(deps, hook, ctx)
    results[found.result]++
    deps.checks?.inc({ result: found.result })
    const failed = found.result !== 'there' && found.result !== 'made_again'
    if (found.result !== 'made_again') {
      const problem: TrackerWebhookProblem | null = found.result === 'failed' ? 'not_renewed' : found.result === 'there' ? null : found.result
      const checkAt = new Date(ctx.now().getTime() + (found.result === 'failed' ? TRY_AGAIN_MS : LOOK_EVERY_MS))
      await ctx.db.withOrg(hook.orgId, (tx) => noteHook(tx, hook.trackerId, hook.externalId, { problem, failed, checkAt }), { name: 'trackers.webhook_note' })
    }
    ctx.log[failed ? 'warn' : 'info']('Webhook of a tracker looked at', { event: 'trackers.webhook_looked_at', org_id: hook.orgId, tracker_id: hook.trackerId, result: found.result, code: found.code })
  }
  return results
}

async function look(deps: LookDeps, hook: DueHook, ctx: Pick<JobContext, 'now'>): Promise<{ result: LookResult; code?: string }> {
  const { webhooks } = productOf(hook.kind)
  if (!webhooks) return { result: 'not_allowed' }
  try {
    const session = await openConnection(deps.connections, hook.orgId, hook.connectionId, AbortSignal.timeout(CALL_TIMEOUT_MS))
    const found = await webhooks.look(session, hook.externalId, hookUrl(deps.publicUrl, hook.kind, hook.hookId))
    if (found === 'there') return { result: 'there' }
    if (found === 'off') return { result: 'turned_off' }
    const next = newHook()
    const externalId = await webhooks.make(session, { url: hookUrl(deps.publicUrl, hook.kind, next.id), secret: next.secret, project: hook.project })
    const stored = await deps.db.withOrg(
      hook.orgId,
      async (tx) => {
        // a person may have made another one, or taken it away, meanwhile
        if ((await syncOf(tx, hook.trackerId, { lock: true })).hook?.externalId !== hook.externalId) return false
        await store(tx, deps, hook.trackerId, next, externalId, ctx.now())
        return true
      },
      { name: 'trackers.webhook_store' },
    )
    if (!stored) await webhooks.remove(session, externalId)
    return { result: 'made_again' }
  } catch (err) {
    if (err instanceof NotAllowed) return { result: 'not_allowed' }
    try {
      return { result: 'failed', code: err instanceof TrackerError ? err.code : problemOf(err).code }
    } catch {
      return { result: 'failed', code: 'internal' }
    }
  }
}
