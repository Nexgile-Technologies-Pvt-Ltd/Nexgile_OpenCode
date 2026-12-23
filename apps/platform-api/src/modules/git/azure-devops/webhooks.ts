/**
 * Azure DevOps' service hooks (RPO-3.3, #972).
 *
 * Receiving (`POST /api/v1/webhooks/azure-devops/:installationId`), in this order: the connection (an unknown or removed one
 * answers 401 like a wrong secret) → the secret, which Azure DevOps sends as the password of Basic authentication (401,
 * logged `azure_devops_webhook_rejected` and audited `git.webhook.rejected` at most once per connection a minute) → the limit
 * per connection (past 20 a second the event is dropped with `azure_devops_webhook_dropped` and still answers 202) → only now
 * the body, up to the route's 5 MiB (413) → its `id` and `eventType` (400) → the delivery row (`webhook_deliveries`, provider
 * `azure_devops`, delivery id `<installation id>:<event id>`) and its `azure_devops.webhook` job in one transaction → 202. The
 * same event again answers 200 and changes nothing. An event the platform does not read answers 202 and is not stored.
 *
 * Why the password and not a header of our own: "custom HTTP headers are viewable by anyone who has access to the service
 * hook subscription" (Microsoft, "Webhooks with Azure DevOps", read on 2026-12-22), the password is not. Only its SHA-256 is
 * stored, and the two hashes are compared in constant time.
 *
 * Every other answer than 2xx has a price: 408, 502, 503 and 504 are sent again for about 3 minutes, any other error puts the
 * subscription on probation, where new events are lost, and turns it off after 7 tries. So what cannot be helped by sending
 * it again is answered 202.
 *
 * The job (`azure_devops.webhook`, payload `{ provider: 'azure_devops', deliveryId }`) publishes the events of the
 * connection's repositories on the Git event bus: one for each branch and tag of a push, with its `push`, and one for a pull
 * request. Others end `ignored`: those of repositories that are not the connection's, which is also what the web page's
 * "Test" sends, and all of them while the kill switch `cloud.azure_devops` is off for the organisation. A push is kept as
 * reported and published once, as GitLab's are (`gitlab-webhooks.ts`).
 */
import { errorText } from '@nexgile/db'
import type { JobContext, JobRegistry } from '../../../jobs/registry.ts'
import type { Logger } from '../../../observability/logger.ts'
import type { GitTokenDeps } from '../connections.ts'
import type { GitEvent, GitEventBus } from '../event-bus.ts'
import { finishDelivery, installationForWebhook, recordDelivery, startDelivery } from '../github/store.ts'
import { checkSecretToken } from '../gitlab-webhook-signature.ts'
import type { GitServices } from '../index.ts'
import { defaultBranchCommit } from '../push.ts'
import { keepPushReported, reportHead } from '../repository-heads.ts'
import { webhookSecretOf } from '../token-store.ts'
import { azureEventOf, azurePushes, type AzureEvent } from './events.ts'

export const AZURE_WEBHOOK_JOB = 'azure_devops.webhook'
/** Events of one connection a second (OPS-13); more are answered 202 and dropped. */
export const AZURE_WEBHOOKS_PER_CONNECTION_SECOND = 20
/** What the settings page tells people to enter; any name is taken. */
export const AZURE_WEBHOOK_USER = 'nexgile'

const EVENT_ID = /^[0-9A-Za-z_-]{8,60}$/
const EVENT_TYPE = /^[A-Za-z][A-Za-z0-9._-]{0,63}$/
const utf8 = new TextDecoder('utf-8', { fatal: true })

/** Whether the password of an `Authorization: Basic` header is the secret whose SHA-256 is `hash`. */
export function checkBasicPassword(header: string | null, hash: Uint8Array): 'valid' | 'missing' | 'mismatch' {
  const encoded = /^Basic +([A-Za-z0-9+/]+={0,2}) *$/i.exec(header ?? '')?.[1]
  if (!encoded || encoded.length > 1024) return header ? 'mismatch' : 'missing'
  const text = Buffer.from(encoded, 'base64').toString('utf8')
  const colon = text.indexOf(':')
  return colon < 0 ? 'mismatch' : checkSecretToken(text.slice(colon + 1), hash)
}

export type AzureReceiveResult =
  | { kind: 'stored'; outcome: 'accepted' | 'duplicate' | 'requeued' }
  | { kind: 'dropped' | 'not_read' }
  | { kind: 'refused'; status: 400 | 401; message: string }

export interface AzureReceiveInput {
  deps: Pick<GitTokenDeps, 'db' | 'decryptForOrg' | 'auditSink' | 'now' | 'onWebhook'>
  queue: GitServices['queue']
  installationId: string
  headers: Headers
  /** The body, read when the secret is good. */
  body(): Promise<Uint8Array>
  log: Logger
  /** Whether one more event of this connection is over its limit (counts it when not). */
  overLimit(installationId: string): Promise<boolean>
  /** Whether a `git.webhook.rejected` row may be written for this connection now (once a minute). */
  mayAuditRejection(installationId: string): Promise<boolean>
}

type Obj = Record<string, unknown>
const objectOf = (v: unknown): Obj | null => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Obj) : null)
const WRONG_SECRET = 'The password of the service hook is missing or wrong.'

/** Checks, stores and enqueues one event. Never throws for a bad request (the result says why). */
export async function receiveAzureWebhook(input: AzureReceiveInput): Promise<AzureReceiveResult> {
  const { deps, log } = input
  const count = (result: string) => deps.onWebhook?.(result, 'azure_devops')
  const refused = (status: 400 | 401, result: string, message: string, fields: Record<string, unknown> = {}): AzureReceiveResult => {
    count(result)
    log.warn('An event of Azure DevOps was refused', { event: 'azure_devops_webhook_rejected', installation_id: input.installationId, result, ...fields })
    return { kind: 'refused', status, message }
  }
  const inst = await installationForWebhook(deps.db, 'azure_devops', input.installationId)
  if (!inst) return refused(401, 'rejected', WRONG_SECRET, { reason: 'unknown_connection' })

  const secret = await deps.db.withOrg(inst.orgId, (tx) => webhookSecretOf(tx, deps.decryptForOrg, inst.id), { name: 'git_tokens.webhook_secret' })
  const check = secret && 'secretHash' in secret ? checkBasicPassword(input.headers.get('authorization'), secret.secretHash) : 'not_set_up'
  if (check !== 'valid') {
    if (await input.mayAuditRejection(inst.id)) {
      await deps.auditSink.record({
        action: 'git.webhook.rejected',
        orgId: inst.orgId,
        actor: { type: 'webhook', id: `azure_devops:${inst.id}` },
        target: { type: 'git_installation', id: inst.id },
        outcome: 'failure',
        details: { provider: 'azure_devops', reason: check },
      })
    }
    return refused(401, 'rejected', WRONG_SECRET, { reason: check, org_id: inst.orgId })
  }
  // counted once the secret is good, so nobody without it uses up a connection's budget
  if (await input.overLimit(inst.id)) {
    count('dropped')
    log.warn('An event of Azure DevOps was dropped: its connection sent more than its limit', {
      event: 'azure_devops_webhook_dropped',
      installation_id: inst.id,
      org_id: inst.orgId,
      limit_per_second: AZURE_WEBHOOKS_PER_CONNECTION_SECOND,
    })
    return { kind: 'dropped' }
  }

  let body: Obj | null
  const raw = await input.body()
  try {
    body = objectOf(JSON.parse(utf8.decode(raw)))
  } catch {
    return refused(400, 'bad_request', 'The body is not JSON.')
  }
  if (!body) return refused(400, 'bad_request', 'The body is not a JSON object.')
  const { id, eventType } = body
  if (typeof id !== 'string' || !EVENT_ID.test(id)) return refused(400, 'bad_request', '`id` is missing or not the id of an event.')
  if (typeof eventType !== 'string' || !EVENT_TYPE.test(eventType)) return refused(400, 'bad_request', '`eventType` is missing or not the name of an event.')
  const event = azureEventOf(eventType, body)
  if (!event) {
    count('ignored')
    log.info('An event of Azure DevOps is not one the platform reads, or came without its details', { event: 'azure_devops_webhook_not_read', azure_event: eventType, installation_id: inst.id, org_id: inst.orgId })
    return { kind: 'not_read' }
  }
  // one connection's ids never meet another's
  const deliveryId = `${inst.id}:${id}`
  const stored = await recordDelivery(
    deps.db,
    { provider: 'azure_devops', deliveryId, event: eventType, action: event.pullRequest?.state ?? null, installationExternalId: inst.id, payload: event as unknown as Obj, receivedAt: new Date(deps.now()) },
    (tx, attempts) => input.queue.enqueue({ kind: AZURE_WEBHOOK_JOB, orgId: inst.orgId, payload: { provider: 'azure_devops', deliveryId }, dedupeKey: `azure_devops:${deliveryId}:${attempts}` }, tx).then(() => undefined),
  )
  const outcome = stored.outcome === 'new' ? 'accepted' : stored.outcome
  count(outcome)
  log.info('An event of Azure DevOps was received', { event: 'azure_devops_webhook_received', azure_event: eventType, delivery_id: deliveryId, outcome, installation_id: inst.id })
  return { kind: 'stored', outcome }
}

export interface AzureWebhookJobDeps extends Pick<GitTokenDeps, 'db' | 'onWebhook'> {
  /** The kill switch `cloud.azure_devops` for the organisation. */
  enabled(orgId: string): boolean
}

/** What is published of a delivery: nothing for a repository that is not the connection's and for a push that was noticed before. */
async function eventsOf(deps: AzureWebhookJobDeps, inst: { id: string; orgId: string }, row: { event: string; action: string | null; deliveryId: string; receivedAt: Date }, event: AzureEvent, ctx: JobContext): Promise<GitEvent[]> {
  return deps.db.withOrg(
    inst.orgId,
    async (tx) => {
      const [repo] = await tx.named('azure_devops.webhook.repository')<{ id: string; defaultBranch: string | null }>`
        select id, default_branch as "defaultBranch" from repositories
        where installation_id = ${inst.id} and provider = 'azure_devops' and external_id = ${`${event.repositoryId}@${inst.id}`} and removed_at is null`
      if (!repo) return []
      const about = { provider: 'azure_devops' as const, orgId: inst.orgId, repositoryId: repo.id, event: row.event, action: row.action, payload: event }
      if (event.pullRequest) return [{ ...about, deliveryId: row.deliveryId }]
      await keepPushReported(tx, repo.id, row.receivedAt)
      const out: GitEvent[] = []
      for (const [i, push] of azurePushes(event).entries()) {
        const commit = defaultBranchCommit(push, repo.defaultBranch)
        if (commit !== null && push.branch !== null && !(await reportHead(tx, repo.id, { branch: push.branch, commit, source: row.deliveryId, at: row.receivedAt }))) {
          ctx.log.info('This push to a repository of Azure DevOps was noticed before', { event: 'azure_devops_push_known', delivery_id: row.deliveryId, repository_id: repo.id })
          continue
        }
        // the same number on every try: what a subscriber did for one branch is not done again for it
        out.push({ ...about, deliveryId: i === 0 ? row.deliveryId : `${row.deliveryId}:${i}`, push })
      }
      return out
    },
    { name: 'azure_devops.webhook.repository' },
  )
}

/** The `azure_devops.webhook` job: publishes the delivery when it is about a repository of its connection. */
export async function runAzureWebhookJob(deps: AzureWebhookJobDeps, bus: GitEventBus, payload: Record<string, unknown>, ctx: JobContext): Promise<void> {
  const deliveryId = typeof payload.deliveryId === 'string' ? payload.deliveryId : null
  if (!deliveryId || payload.provider !== 'azure_devops') throw new Error('azure_devops.webhook needs payload { provider: "azure_devops", deliveryId }')
  const row = await startDelivery(deps.db, 'azure_devops', deliveryId)
  if (!row) {
    ctx.log.info('This event of Azure DevOps is finished already or gone', { event: 'azure_devops_webhook_skipped', delivery_id: deliveryId })
    return
  }
  try {
    const inst = row.installationExternalId ? await installationForWebhook(deps.db, 'azure_devops', row.installationExternalId) : null
    // nothing is kept as reported while it is off: the look goes on from the head known before, once it is on again
    const events = inst && row.payload && deps.enabled(inst.orgId) ? await eventsOf(deps, inst, row, row.payload as AzureEvent, ctx) : []
    for (const e of events) await bus.publish(e)
    const outcome = events.length > 0 ? 'done' : 'ignored'
    await finishDelivery(deps.db, 'azure_devops', deliveryId, outcome, null)
    deps.onWebhook?.(outcome, 'azure_devops')
    ctx.log.info('An event of Azure DevOps was processed', { event: 'azure_devops_webhook_processed', azure_event: row.event, delivery_id: deliveryId, outcome, published: events.length })
  } catch (err) {
    const status = ctx.attempt >= ctx.maxAttempts ? 'dead' : 'failed'
    await finishDelivery(deps.db, 'azure_devops', deliveryId, status, errorText(err))
    deps.onWebhook?.(status, 'azure_devops')
    throw err
  }
}

export function registerAzureWebhookJob(registry: JobRegistry, deps: () => AzureWebhookJobDeps, bus: () => GitEventBus): void {
  if (registry.has(AZURE_WEBHOOK_JOB)) return
  registry.register(AZURE_WEBHOOK_JOB, {
    samplePayload: { provider: 'azure_devops', deliveryId: '01934f5e-7a1b-7c3d-8e9f-00000000000a:27646e0e-b520-4d2b-9411-bba7524947cd' },
    maxAttempts: 8,
    handler: (payload, ctx) => runAzureWebhookJob({ ...deps(), db: ctx.db }, bus(), payload, ctx),
  })
}
