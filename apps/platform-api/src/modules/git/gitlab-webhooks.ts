/**
 * GitLab webhooks (PLT-06 step 9).
 *
 * Receiving (`POST /api/v1/webhooks/gitlab/:installationId`), in this order: the route's 1 MiB body limit (413 before
 * anything is stored) → the connection (an unknown or removed one answers 401 like a wrong signature) → the proof the
 * connection's webhook was set up with (`gitlab-webhook-signature.ts`: the signing token's `webhook-signature`, or
 * `X-Gitlab-Token`; 401, logged `gitlab_webhook_rejected` and audited `git.webhook.rejected` at most once per
 * connection a minute) → OPS-13's limit per connection, counted once the proof is good (past 20 a second the delivery
 * is dropped with `gitlab_webhook_dropped` and still answers 202, because GitLab disables a webhook that keeps failing)
 * → `webhook-id` (or `Idempotency-Key`, or
 * `X-Gitlab-Event-UUID`) and `X-Gitlab-Event` (400) → the body as a JSON object (400) → the delivery row (PLT-05's
 * `webhook_deliveries`, provider `gitlab`, delivery id `<installation id>:<webhook id>`) and its `gitlab.webhook` job
 * in one transaction → 202. The same delivery again answers 200 and changes nothing.
 *
 * The job (`gitlab.webhook`, payload `{ provider: 'gitlab', deliveryId }`) publishes `Push Hook`, `Tag Push Hook` and
 * `Merge Request Hook` events of the connection's repositories on the Git event bus with `provider: 'gitlab'`, and so are comments,
 * pipelines, releases, deployments and issues (`Note Hook`, PRQ-3, AUT-3), of which the subscribers read what `gitlab-note.ts` and
 * `cowork/repository-news/signals.ts` say; other events, and events of projects that are not the connection's, end `ignored`. The body is
 * dropped when the job ends.
 *
 * RPO-2.2: a push is kept as reported (`repositories.push_reported_at`), so the 15-minute look (push-look.ts) leaves
 * the repository out for a day. One to the default branch is published only when nothing reported the same commit before
 * (repository-heads.ts): the look, or a second webhook on the project's group. While the kill switch `specs.gitlab_pushes`
 * is off for the organisation, pushes end `ignored`; merge requests go on.
 */
import { errorText } from '@nexgile/db'
import type { JobContext, JobRegistry } from '../../jobs/registry.ts'
import type { Logger } from '../../observability/logger.ts'
import type { GitTokenDeps } from './connections.ts'
import type { GitEventBus } from './event-bus.ts'
import { finishDelivery, installationForWebhook, recordDelivery, startDelivery } from './github/store.ts'
import type { GitServices } from './index.ts'
import { GITLAB_NOTE_EVENT } from './gitlab-note.ts'
import { checkSecretToken, checkSignature } from './gitlab-webhook-signature.ts'
import { defaultBranchCommit, pushOf } from './push.ts'
import { keepPushReported, reportHead } from './repository-heads.ts'
import { enqueueTokenSync } from './token-jobs.ts'
import { webhookSecretOf } from './token-store.ts'

export const GITLAB_WEBHOOK_JOB = 'gitlab.webhook'
/** Deliveries of one connection a second (OPS-13); more are answered 202 and dropped. */
export const GITLAB_WEBHOOKS_PER_CONNECTION_SECOND = 20
/** The events published on the bus. */
export const PUBLISHED_EVENTS = [
  'Push Hook', 'Tag Push Hook', 'Merge Request Hook',
  // AUT-3: a sign that a repository is worth a look (cowork/repository-news/signals.ts)
  GITLAB_NOTE_EVENT, 'Pipeline Hook', 'Release Hook', 'Deployment Hook', 'Issue Hook', 'Work Item Hook',
] as const

const WEBHOOK_ID = /^[0-9A-Za-z_.:-]{1,60}$/
const EVENT_NAME = /^[A-Za-z][A-Za-z ]{0,63}$/
const utf8 = new TextDecoder('utf-8', { fatal: true })

export type GitLabReceiveResult =
  | { kind: 'stored'; outcome: 'accepted' | 'duplicate' | 'requeued' }
  | { kind: 'dropped' }
  | { kind: 'refused'; status: 400 | 401; message: string }

export interface GitLabReceiveInput {
  deps: Pick<GitTokenDeps, 'db' | 'decryptForOrg' | 'auditSink' | 'now' | 'onWebhook'>
  queue: GitServices['queue']
  installationId: string
  rawBody: Uint8Array
  headers: Headers
  log: Logger
  /** Whether one more delivery of this connection is over its limit (counts it when not). */
  overLimit(installationId: string): Promise<boolean>
  /** Whether a `git.webhook.rejected` row may be written for this connection now (once a minute). */
  mayAuditRejection(installationId: string): Promise<boolean>
}

type Obj = Record<string, unknown>
const objectOf = (v: unknown): Obj | null => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Obj) : null)

/** Checks, stores and enqueues one delivery. Never throws for a bad request (the result says why). */
export async function receiveGitLabWebhook(input: GitLabReceiveInput): Promise<GitLabReceiveResult> {
  const { deps, headers, log } = input
  const refused = (status: 400 | 401, result: string, message: string, fields: Record<string, unknown> = {}): GitLabReceiveResult => {
    deps.onWebhook?.(result)
    log.warn('GitLab webhook refused', { event: 'gitlab_webhook_rejected', installation_id: input.installationId, result, ...fields })
    return { kind: 'refused', status, message }
  }
  const inst = await installationForWebhook(deps.db, 'gitlab', input.installationId)
  if (!inst) return refused(401, 'rejected', 'The webhook signature is missing or wrong.', { reason: 'unknown_connection' })

  const secret = await deps.db.withOrg(inst.orgId, (tx) => webhookSecretOf(tx, deps.decryptForOrg, inst.id), { name: 'git_tokens.webhook_secret' })
  const check = !secret
    ? 'not_set_up'
    : 'signingKey' in secret
      ? checkSignature({ key: secret.signingKey, webhookId: headers.get('webhook-id'), timestamp: headers.get('webhook-timestamp'), signature: headers.get('webhook-signature'), body: input.rawBody, nowMs: deps.now() })
      : checkSecretToken(headers.get('x-gitlab-token'), secret.secretHash)
  if (secret && 'signingKey' in secret) secret.signingKey.fill(0)
  if (check !== 'valid') {
    if (await input.mayAuditRejection(inst.id)) {
      await deps.auditSink.record({
        action: 'git.webhook.rejected',
        orgId: inst.orgId,
        actor: { type: 'webhook', id: `gitlab:${inst.id}` },
        target: { type: 'git_installation', id: inst.id },
        outcome: 'failure',
        details: { provider: 'gitlab', reason: check },
      })
    }
    return refused(401, 'rejected', 'The webhook signature is missing or wrong.', { reason: check, org_id: inst.orgId })
  }
  // OPS-13: counted once the proof is good, so nobody without the secret uses up a connection's budget
  if (await input.overLimit(inst.id)) {
    deps.onWebhook?.('dropped')
    log.warn('GitLab webhook dropped: its connection sent more than its limit', {
      event: 'gitlab_webhook_dropped',
      installation_id: inst.id,
      org_id: inst.orgId,
      limit_per_second: GITLAB_WEBHOOKS_PER_CONNECTION_SECOND,
    })
    return { kind: 'dropped' }
  }

  const rawId = headers.get('webhook-id') ?? headers.get('idempotency-key') ?? headers.get('x-gitlab-event-uuid')
  if (!rawId || !WEBHOOK_ID.test(rawId)) return refused(400, 'bad_request', 'webhook-id (or Idempotency-Key) is missing or not an id (at most 60 characters).')
  const eventHeader = headers.get('x-gitlab-event')
  if (!eventHeader || !EVENT_NAME.test(eventHeader)) return refused(400, 'bad_request', 'X-Gitlab-Event is missing or not an event name.')
  let body: unknown
  try {
    body = JSON.parse(utf8.decode(input.rawBody))
  } catch {
    return refused(400, 'bad_request', 'The body is not JSON.')
  }
  const o = objectOf(body)
  if (!o) return refused(400, 'bad_request', 'The body is not a JSON object.')
  const attributes = objectOf(o.object_attributes)
  const action = typeof attributes?.action === 'string' && attributes.action.length <= 100 ? attributes.action : null
  // one connection's ids never meet another's
  const deliveryId = `${inst.id}:${rawId}`
  const stored = await recordDelivery(
    deps.db,
    { provider: 'gitlab', deliveryId, event: eventHeader, action, installationExternalId: inst.id, payload: o, receivedAt: new Date(deps.now()) },
    (tx, attempts) => input.queue.enqueue({ kind: GITLAB_WEBHOOK_JOB, orgId: inst.orgId, payload: { provider: 'gitlab', deliveryId }, dedupeKey: `gitlab:${deliveryId}:${attempts}` }, tx).then(() => undefined),
  )
  const outcome = stored.outcome === 'new' ? 'accepted' : stored.outcome
  deps.onWebhook?.(outcome)
  log.info('GitLab webhook received', { event: 'gitlab_webhook_received', gitlab_event: eventHeader, action: action ?? undefined, delivery_id: deliveryId, outcome, installation_id: inst.id })
  return { kind: 'stored', outcome }
}

export interface GitLabWebhookJobDeps extends Pick<GitTokenDeps, 'db' | 'onWebhook'> {
  /** `specs.gitlab_pushes` for the organisation. */
  pushesEnabled(orgId: string): boolean
}

/** The `gitlab.webhook` job: publishes the delivery when it is a push or merge request of the connection's repositories. */
export async function runGitLabWebhookJob(deps: GitLabWebhookJobDeps, bus: GitEventBus, payload: Record<string, unknown>, ctx: JobContext): Promise<void> {
  const deliveryId = typeof payload.deliveryId === 'string' ? payload.deliveryId : null
  if (!deliveryId || payload.provider !== 'gitlab') throw new Error('gitlab.webhook needs payload { provider: "gitlab", deliveryId }')
  const row = await startDelivery(deps.db, 'gitlab', deliveryId)
  if (!row) {
    ctx.log.info('Webhook delivery already finished or gone', { event: 'gitlab_webhook_skipped', delivery_id: deliveryId })
    return
  }
  try {
    let outcome: 'done' | 'ignored' = 'ignored'
    const inst = row.installationExternalId ? await installationForWebhook(deps.db, 'gitlab', row.installationExternalId) : null
    const body = objectOf(row.payload)
    const project = objectOf(body?.project)
    const projectId = project?.id
    const fullName = project?.path_with_namespace
    if (inst && body && (PUBLISHED_EVENTS as readonly string[]).includes(row.event) && typeof projectId === 'number' && Number.isSafeInteger(projectId)) {
      const push = pushOf({ provider: 'gitlab', event: row.event, payload: body })
      const repositoryId = await deps.db.withOrg(
        inst.orgId,
        async (tx) => {
          const [r] = await tx.named('gitlab.webhook.repository')<{ id: string; defaultBranch: string | null; fullName: string }>`
            select id, default_branch as "defaultBranch", full_name as "fullName" from repositories where installation_id = ${inst.id} and provider = 'gitlab' and external_id = ${`${projectId}@${inst.id}`} and removed_at is null`
          // a project that was renamed or moved answers under its old name as well; the list says the new one
          if (r && typeof fullName === 'string' && fullName !== r.fullName) await enqueueTokenSync(ctx.queue, tx, inst.id, `renamed:${deliveryId}`)
          if (!r || !push) return r?.id ?? null
          // not kept as reported while off: the look goes on from the head known before, once it is on again
          if (!deps.pushesEnabled(inst.orgId)) return null
          if (await keepPushReported(tx, r.id, row.receivedAt, push.defaultBranch)) await enqueueTokenSync(ctx.queue, tx, inst.id, `default-branch:${deliveryId}`)
          const commit = defaultBranchCommit(push, r.defaultBranch)
          if (commit !== null && push.branch !== null && !(await reportHead(tx, r.id, { branch: push.branch, commit, source: deliveryId, at: row.receivedAt }))) {
            ctx.log.info('This push of a GitLab repository was noticed before', { event: 'gitlab_push_known', delivery_id: deliveryId, repository_id: r.id })
            return null
          }
          return r.id
        },
        { name: 'gitlab.webhook.repository' },
      )
      if (repositoryId) {
        await bus.publish({ provider: 'gitlab', orgId: inst.orgId, repositoryId, event: row.event, action: row.action, deliveryId, payload: row.payload })
        outcome = 'done'
      }
    }
    await finishDelivery(deps.db, 'gitlab', deliveryId, outcome, null)
    deps.onWebhook?.(outcome)
    ctx.log.info('GitLab webhook processed', { event: 'gitlab_webhook_processed', gitlab_event: row.event, delivery_id: deliveryId, outcome })
  } catch (err) {
    const status = ctx.attempt >= ctx.maxAttempts ? 'dead' : 'failed'
    await finishDelivery(deps.db, 'gitlab', deliveryId, status, errorText(err))
    deps.onWebhook?.(status)
    throw err
  }
}

export function registerGitLabWebhookJob(registry: JobRegistry, deps: () => GitLabWebhookJobDeps, bus: () => GitEventBus): void {
  if (registry.has(GITLAB_WEBHOOK_JOB)) return
  registry.register(GITLAB_WEBHOOK_JOB, {
    samplePayload: { provider: 'gitlab', deliveryId: '01934f5e-7a1b-7c3d-8e9f-00000000000a:msg_2KWPBgLlAfxdpx2AI54pPJ85f4W' },
    maxAttempts: 8,
    handler: (payload, ctx) => runGitLabWebhookJob({ ...deps(), db: ctx.db }, bus(), payload, ctx),
  })
}
