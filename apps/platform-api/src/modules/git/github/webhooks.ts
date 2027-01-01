/**
 * GitHub webhooks (PLT-05 step 7).
 *
 * Receiving (`POST /api/v1/webhooks/github`), in this order: the body limit of the route (25 MB, 413 before the
 * body is read past it) → `X-Hub-Signature-256` over the raw bytes with the webhook secret, or the previous one
 * during a rotation (401, the body is not parsed) → `X-GitHub-Delivery` and `X-GitHub-Event` (400) → the body as
 * JSON (400) → OPS-13's limit per installation (`WEBHOOK_DELIVERIES_PER_INSTALLATION_MINUTE`: past it the delivery is
 * dropped with the log line `github_webhook_dropped` and still answers 202, so GitHub does not count it as a failure
 * and disable the hook) → the delivery row and its `github.webhook` job in one transaction → 202. A delivery id already
 * queued, running, done or ignored answers 200 and changes nothing; one that failed or is dead is queued again (a
 * redelivery keeps its `X-GitHub-Delivery`). GitHub is never called while the request waits.
 *
 * The job (`github.webhook`, payload `{ provider, deliveryId }`, dedupe key `github:<deliveryId>:<attempts>`)
 * applies installation and repository changes, then publishes the delivery on the Git event bus. Every step is safe
 * to run again (the queue retries a failed job): removals keep their first time, audit rows are written only for a
 * change, and the bus's subscribers are idempotent by delivery id.
 */
import { errorText, type OrgTx } from '@nexgile/db'
import type { JobContext } from '../../../jobs/registry.ts'
import type { Logger } from '../../../observability/logger.ts'
import type { GitServices } from '../index.ts'
import { checkSignature } from './signature.ts'
import { APP_EVENTS, OPTIONAL_EVENTS } from './permission-sets.ts'
import {
  finishDelivery,
  installationForWebhook,
  keepPushedAt,
  recordDelivery,
  removeInstallation,
  removeRepositories,
  repositoryByExternalId,
  setInstallationSuspended,
  startDelivery,
  updateInstallationDetails,
  updateRepository,
  upsertRepositories,
  type DeliveryRow,
  type GitHubRepoInput,
  type InstallationRow,
} from './store.ts'
import { defaultBranchCommit, githubPush } from '../push.ts'
import { reportHead } from '../repository-heads.ts'
import { enqueueRepositoriesRemoved, enqueueSync, pushedAtOf, repoInputOf } from './sync.ts'

export const WEBHOOK_JOB = 'github.webhook'

/**
 * OPS-13: deliveries of one installation a minute; more are answered 202 and dropped (logged and counted). 50 a second,
 * the rate the receiver is load-tested at, so one installation cannot take more than that from the others.
 */
export const WEBHOOK_DELIVERIES_PER_INSTALLATION_MINUTE = 3000

/** Whether one more delivery of this installation (GitHub's id) is over its limit; counts it when not. */
export type WebhookLimit = (installationExternalId: string) => Promise<boolean>
const DELIVERY_ID = /^[0-9A-Za-z_.:-]{1,100}$/
const EVENT_NAME = /^[a-z][a-z0-9_]{0,63}$/
const KNOWN_EVENTS = new Set<string>([...APP_EVENTS, ...OPTIONAL_EVENTS, 'installation', 'installation_repositories', 'installation_target', 'ping', 'meta', 'github_app_authorization'])

/** The `event` label of `github_webhooks_total`: a known event name, else `other` (the header is not trusted). */
export function eventLabel(event: string | null | undefined): string {
  return event && KNOWN_EVENTS.has(event) ? event : 'other'
}

export type ReceiveOutcome = 'accepted' | 'duplicate' | 'requeued' | 'dropped' | 'signature_invalid' | 'bad_request'

export type ReceiveResult =
  | { kind: 'stored'; outcome: 'accepted' | 'duplicate' | 'requeued' }
  | { kind: 'dropped'; outcome: 'dropped' }
  | { kind: 'refused'; outcome: 'signature_invalid' | 'bad_request'; message: string }

const utf8 = new TextDecoder('utf-8', { fatal: true })

/** Checks, stores and enqueues one delivery. Never throws for a bad request (the result says why). */
export async function receiveWebhook(git: GitServices, rawBody: Uint8Array, headers: Headers, log: Logger, overLimit?: WebhookLimit): Promise<ReceiveResult> {
  const { app } = git.requireApp()
  const deliveryHeader = headers.get('x-github-delivery')
  const deliveryId = deliveryHeader && DELIVERY_ID.test(deliveryHeader) ? deliveryHeader : null
  const eventHeader = headers.get('x-github-event')
  const event = eventHeader && EVENT_NAME.test(eventHeader) ? eventHeader : null
  const secrets = app.webhookSecretPrevious ? [app.webhookSecret, app.webhookSecretPrevious] : [app.webhookSecret]
  const signature = checkSignature(rawBody, headers.get('x-hub-signature-256'), secrets)
  if (signature !== 'valid') {
    git.metrics.githubWebhooks.inc({ event: eventLabel(event), outcome: 'signature_invalid' })
    // No body and no header but the delivery id (when it looks like one).
    log.warn('GitHub webhook signature check failed', { event: 'github_webhook_signature_invalid', delivery_id: deliveryId ?? undefined, reason: signature })
    return { kind: 'refused', outcome: 'signature_invalid', message: 'The webhook signature is missing or wrong.' }
  }
  const refuse = (message: string): ReceiveResult => {
    git.metrics.githubWebhooks.inc({ event: eventLabel(event), outcome: 'bad_request' })
    log.warn('GitHub webhook refused', { event: 'github_webhook_received', delivery_id: deliveryId ?? undefined, outcome: 'bad_request', reason: message })
    return { kind: 'refused', outcome: 'bad_request', message }
  }
  if (!deliveryId) return refuse(deliveryHeader ? 'X-GitHub-Delivery is not a delivery id (at most 100 characters).' : 'X-GitHub-Delivery is missing.')
  if (!event) return refuse('X-GitHub-Event is missing or not an event name.')
  let body: unknown
  try {
    body = JSON.parse(utf8.decode(rawBody))
  } catch {
    return refuse('The body is not JSON.')
  }
  if (!body || typeof body !== 'object' || Array.isArray(body)) return refuse('The body is not a JSON object.')
  const o = body as { action?: unknown; installation?: { id?: unknown } }
  const action = typeof o.action === 'string' && o.action.length <= 100 ? o.action : null
  const installationExternalId = externalIdOf(o.installation?.id)
  if (installationExternalId && overLimit && (await overLimit(installationExternalId))) {
    git.metrics.githubWebhooks.inc({ event: eventLabel(event), outcome: 'dropped' })
    log.warn('GitHub webhook dropped: its installation sent more than its limit', {
      event: 'github_webhook_dropped',
      github_event: event,
      delivery_id: deliveryId,
      installation_external_id: installationExternalId,
      limit_per_minute: WEBHOOK_DELIVERIES_PER_INSTALLATION_MINUTE,
    })
    return { kind: 'dropped', outcome: 'dropped' }
  }
  const stored = await recordDelivery(
    git.db,
    { provider: 'github', deliveryId, event, action, installationExternalId, payload: body, receivedAt: new Date(git.now()) },
    (tx, attempts) =>
      git.queue.enqueue({ kind: WEBHOOK_JOB, payload: { provider: 'github', deliveryId }, dedupeKey: `github:${deliveryId}:${attempts}` }, tx).then(() => undefined),
  )
  const outcome = stored.outcome === 'new' ? 'accepted' : stored.outcome
  git.metrics.githubWebhooks.inc({ event: eventLabel(event), outcome })
  log.info('GitHub webhook received', { event: 'github_webhook_received', github_event: event, action: action ?? undefined, delivery_id: deliveryId, outcome, attempts: stored.attempts })
  return { kind: 'stored', outcome }
}

function externalIdOf(v: unknown): string | null {
  if (typeof v === 'number' && Number.isSafeInteger(v) && v > 0) return String(v)
  if (typeof v === 'string' && /^\d{1,20}$/.test(v)) return v
  return null
}

type Obj = Record<string, unknown>
const objectOf = (v: unknown): Obj | null => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Obj) : null)

/** The permissions of an installation object as `{ name: level }` (only text values). */
function permissionsOf(v: unknown): Record<string, string> | null {
  const o = objectOf(v)
  if (!o) return null
  const out: Record<string, string> = {}
  for (const [k, level] of Object.entries(o)) if (typeof level === 'string' && k.length <= 64 && level.length <= 16) out[k] = level
  return out
}

/** A short repository of `installation_repositories` (id, full_name, private): links built from GITHUB_WEB_URL. */
function shortRepoInput(git: GitServices, r: unknown): GitHubRepoInput | null {
  const o = objectOf(r)
  const id = externalIdOf(o?.id)
  const fullName = typeof o?.full_name === 'string' && o.full_name.includes('/') && o.full_name.length >= 3 && o.full_name.length <= 512 ? o.full_name : null
  if (!o || !id || !fullName) return null
  return {
    externalId: id,
    fullName,
    defaultBranch: null,
    private: o.private === true,
    archived: false,
    htmlUrl: `${git.github.webUrl}/${fullName}`,
    cloneUrl: `${git.github.webUrl}/${fullName}.git`,
    pushedAt: null,
  }
}

const webhookActor = (deliveryId: string) => ({ type: 'webhook' as const, id: `github:${deliveryId}` })

export type DeliveryOutcome = 'done' | 'ignored'

interface Applied {
  outcome: DeliveryOutcome
  /** Publish on the bus (routed to an organisation). */
  publish?: { orgId: string; repositoryId: string | null }
  /** Tokens of this installation to drop after the commit. */
  forget?: string
}

/** Applies one delivery's changes and publishes it. Returns `ignored` for events of unknown installations or repositories. */
export async function processDelivery(git: GitServices, row: DeliveryRow): Promise<DeliveryOutcome> {
  const body = objectOf(row.payload)
  if (!body) return 'ignored'
  const externalId = row.installationExternalId ?? externalIdOf(objectOf(body.installation)?.id)
  if (!externalId) return 'ignored'
  // when it came, not when it is worked on: that is what tells the order of two events, and of an event and a list
  const applied = await applyDelivery(git, row, body, externalId, row.receivedAt)
  if (applied.forget) git.tokens?.forgetInstallation(applied.forget)
  if (applied.publish) {
    await git.bus.publish({ provider: 'github', orgId: applied.publish.orgId, repositoryId: applied.publish.repositoryId, event: row.event, action: row.action, deliveryId: row.deliveryId, payload: row.payload })
  }
  return applied.outcome
}

async function applyDelivery(git: GitServices, row: DeliveryRow, body: Obj, externalId: string, at: Date): Promise<Applied> {
  const { event, action, deliveryId } = row
  if (event === 'installation' && action === 'deleted') {
    const inst = await installationForWebhook(git.db, 'github', externalId, { includeRemoved: true })
    if (!inst) return { outcome: 'ignored' }
    await git.db.withOrg(
      inst.orgId,
      async (tx) => {
        const removed = await removeInstallation(tx, inst.id, at)
        if (!removed) return
        if (removed.repositoryIds.length > 0) await enqueueRepositoriesRemoved(git, tx, inst.id, removed.removedAt, 'uninstalled')
        if (removed.first) {
          await git.auditSink.record(
            {
              action: 'git.installation.removed_on_github',
              orgId: inst.orgId,
              actor: webhookActor(deliveryId),
              target: { type: 'git_installation', id: inst.id },
              outcome: 'success',
              details: { provider: 'github', external_id: inst.externalId, repositories_removed: removed.repositoryIds.length, delivery_id: deliveryId },
            },
            tx,
          )
        }
      },
      { name: 'git.webhook.installation_deleted' },
    )
    return { outcome: 'done', publish: { orgId: inst.orgId, repositoryId: null }, forget: inst.id }
  }

  const inst = await installationForWebhook(git.db, 'github', externalId)
  // An installation no organisation attached (attachment happens only through the install flow).
  if (!inst) return { outcome: 'ignored' }

  if (event === 'installation') {
    const installation = objectOf(body.installation)
    if (action === 'suspend' || action === 'unsuspend') {
      const suspendedAt = action === 'suspend' ? new Date(pushedAtOf(installation?.suspended_at) ?? at.toISOString()) : null
      await git.db.withOrg(
        inst.orgId,
        async (tx) => {
          if (!(await setInstallationSuspended(tx, inst.id, suspendedAt, at))) return
          // what was pushed, renamed or taken away meanwhile: the App was told of none of it
          if (action === 'unsuspend') await enqueueSync(git, inst.orgId, inst.id, 'webhook', deliveryId, tx)
          await git.auditSink.record(
            {
              action: 'git.installation.suspended',
              orgId: inst.orgId,
              actor: webhookActor(deliveryId),
              target: { type: 'git_installation', id: inst.id },
              outcome: 'success',
              details: { provider: 'github', external_id: inst.externalId, state: action === 'suspend' ? 'suspended' : 'unsuspended', delivery_id: deliveryId },
            },
            tx,
          )
        },
        { name: 'git.webhook.installation_suspend' },
      )
      return { outcome: 'done', publish: { orgId: inst.orgId, repositoryId: null }, forget: inst.id }
    }
    if (action === 'new_permissions_accepted' || action === 'created') {
      const permissions = permissionsOf(installation?.permissions)
      const selection = installation?.repository_selection === 'all' || installation?.repository_selection === 'selected' ? installation.repository_selection : undefined
      await git.db.withOrg(inst.orgId, (tx) => updateInstallationDetails(tx, inst.id, { ...(permissions ? { permissions } : {}), ...(selection ? { repositorySelection: selection } : {}) }, at), {
        name: 'git.webhook.installation_update',
      })
      return { outcome: 'done', publish: { orgId: inst.orgId, repositoryId: null }, forget: inst.id }
    }
    return { outcome: 'done', publish: { orgId: inst.orgId, repositoryId: null } }
  }

  if (event === 'installation_repositories') {
    const added = (Array.isArray(body.repositories_added) ? body.repositories_added : []).map((r) => shortRepoInput(git, r)).filter((r): r is GitHubRepoInput => r !== null)
    const removedIds = (Array.isArray(body.repositories_removed) ? body.repositories_removed : []).map((r) => externalIdOf(objectOf(r)?.id)).filter((id): id is string => id !== null)
    const selection = body.repository_selection === 'all' || body.repository_selection === 'selected' ? body.repository_selection : undefined
    await git.db.withOrg(
      inst.orgId,
      async (tx) => {
        const up = await upsertRepositories(tx, inst.id, 'github', added, at)
        const gone = await removeRepositories(tx, inst.id, removedIds, at)
        if (gone.length > 0) await enqueueRepositoriesRemoved(git, tx, inst.id, at, 'removed_from_installation')
        if (selection && selection !== inst.repositorySelection) await updateInstallationDetails(tx, inst.id, { repositorySelection: selection }, at)
        // The short repositories have no default branch or push time: a sync fills them in.
        if (added.length > 0) await enqueueSync(git, inst.orgId, inst.id, 'webhook', deliveryId, tx)
        if (up.added + up.updated + gone.length > 0) await auditWebhookSync(git, tx, inst, deliveryId, { total: added.length, added: up.added, updated: up.updated, removed: gone.length })
      },
      { name: 'git.webhook.installation_repositories' },
    )
    return { outcome: 'done', publish: { orgId: inst.orgId, repositoryId: null } }
  }

  // Every other event names a repository (or nothing); route it to its row.
  const repo = objectOf(body.repository)
  const repoExternalId = externalIdOf(repo?.id)
  if (!repoExternalId) return event === 'repository' ? { outcome: 'ignored' } : { outcome: 'done', publish: { orgId: inst.orgId, repositoryId: null } }
  /** A push that was found meanwhile (read-again.ts): what follows it was started then. */
  let isTold = false
  const repositoryId = await git.db.withOrg(
    inst.orgId,
    async (tx): Promise<string | null> => {
      isTold = false
      let row = await repositoryByExternalId(tx, 'github', repoExternalId)
      if (event === 'repository') {
        const input = repoInputOf(repo)
        if (action === 'created' && !row && input && inst.repositorySelection === 'all') {
          const up = await upsertRepositories(tx, inst.id, 'github', [input], at)
          await auditWebhookSync(git, tx, inst, deliveryId, { total: 1, added: up.added, updated: up.updated, removed: 0 })
          row = await repositoryByExternalId(tx, 'github', repoExternalId)
        } else if (row && row.installationId === inst.id && action === 'deleted') {
          const gone = await removeRepositories(tx, inst.id, [repoExternalId], at)
          if (gone.length > 0) await enqueueRepositoriesRemoved(git, tx, inst.id, at, 'deleted_on_github')
        } else if (row && row.installationId === inst.id && input) {
          await updateRepository(tx, 'github', repoExternalId, input, at)
        }
      } else if (event === 'push' && row && row.installationId === inst.id && !row.removedAt) {
        const pushedAt = pushedAtOf(repo?.pushed_at)
        if (pushedAt) await keepPushedAt(tx, row.id, pushedAt)
        // one that comes late, after a newer push, leaves the newer head
        const isLate = pushedAt !== null && row.pushedAt !== null && Date.parse(pushedAt) < row.pushedAt.getTime()
        const push = githubPush(body)
        const commit = push && !isLate ? defaultBranchCommit(push, row.defaultBranch) : null
        if (push?.branch && commit) isTold = !(await reportHead(tx, row.id, { branch: push.branch, commit, source: deliveryId, at }, { isSentOnce: true }))
      }
      return row && row.installationId === inst.id ? row.id : null
    },
    { name: 'git.webhook.repository' },
  )
  if (!repositoryId) return { outcome: 'ignored' }
  if (isTold) return { outcome: 'done' }
  return { outcome: 'done', publish: { orgId: inst.orgId, repositoryId } }
}

async function auditWebhookSync(git: GitServices, tx: OrgTx, inst: InstallationRow, deliveryId: string, counts: { total: number; added: number; updated: number; removed: number }): Promise<void> {
  await git.auditSink.record(
    {
      action: 'git.repositories.synced',
      orgId: inst.orgId,
      actor: webhookActor(deliveryId),
      target: { type: 'git_installation', id: inst.id },
      outcome: 'success',
      details: { provider: 'github', external_id: inst.externalId, trigger: 'webhook', ...counts },
    },
    tx,
  )
}

/** The `github.webhook` job: marks the delivery running, processes it, and records how it ended. */
export async function runWebhookJob(git: GitServices, payload: Record<string, unknown>, ctx: JobContext): Promise<void> {
  const deliveryId = typeof payload.deliveryId === 'string' ? payload.deliveryId : null
  if (!deliveryId || payload.provider !== 'github') throw new Error('github.webhook needs payload { provider: "github", deliveryId }')
  const row = await startDelivery(git.db, 'github', deliveryId)
  if (!row) {
    ctx.log.info('Webhook delivery already finished or gone', { event: 'github_webhook_skipped', delivery_id: deliveryId })
    return
  }
  try {
    const outcome = await processDelivery(git, row)
    await finishDelivery(git.db, 'github', deliveryId, outcome, null)
    git.metrics.githubWebhooks.inc({ event: eventLabel(row.event), outcome })
    ctx.log.info('GitHub webhook processed', { event: 'github_webhook_processed', github_event: row.event, action: row.action ?? undefined, delivery_id: deliveryId, outcome })
  } catch (err) {
    const status = ctx.attempt >= ctx.maxAttempts ? 'dead' : 'failed'
    await finishDelivery(git.db, 'github', deliveryId, status, errorText(err))
    git.metrics.githubWebhooks.inc({ event: eventLabel(row.event), outcome: status })
    throw err
  }
}
