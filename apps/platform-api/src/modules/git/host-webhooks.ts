/**
 * The webhooks of the hosts whose events keep only what the platform reads (`ref-updates.ts`): Azure DevOps' service hooks
 * (RPO-3.3, #972; `azure-devops/webhooks.ts`) and Bitbucket's (RPO-4, #973; `bitbucket/webhooks.ts`). What differs between
 * them is a `WebhookHost`: how a sender proves that it knows the connection's secret, and how a request is read.
 *
 * Receiving (`POST /api/v1/webhooks/<host>/:installationId`), in this order: the connection (an unknown or removed one answers
 * 401 like a wrong secret) → the secret (401, logged `<provider>_webhook_rejected` and audited `git.webhook.rejected` at most
 * once per connection a minute) → the limit per connection (past it the event is dropped with `<provider>_webhook_dropped` and
 * still answers 202) → the body, up to the route's limit (413), which is read before the secret only by a host that signs it →
 * the event's id and name (400) → the delivery row (`webhook_deliveries`, delivery id `<installation id>:<event id>`) and its
 * job in one transaction → 202. The same event again answers 200 and changes nothing. An event the platform does not read
 * answers 202 and is not stored: every other answer than 2xx makes a host send it again, or turn the webhook off.
 *
 * The job (payload `{ provider, deliveryId }`) publishes the events of the connection's repositories on the Git event bus: one
 * for each branch and tag of a push, with its `push`, and one for a pull request. Others end `ignored`: those of repositories
 * that are not the connection's, and all of them while the host's kill switch is off for the organisation. A push is kept as
 * reported and published once, as GitLab's are (`gitlab-webhooks.ts`).
 */
import { errorText, type OrgTx } from '@nexgile/db'
import type { JobContext, JobRegistry } from '../../jobs/registry.ts'
import type { Logger } from '../../observability/logger.ts'
import type { GitTokenDeps } from './connections.ts'
import type { GitEvent, GitEventBus } from './event-bus.ts'
import { finishDelivery, installationForWebhook, recordDelivery, startDelivery } from './github/store.ts'
import type { GitServices } from './index.ts'
import { defaultBranchCommit } from './push.ts'
import { objectOf, refPushes, type HostEvent, type Obj } from './ref-updates.ts'
import { keepPushReported, reportHead } from './repository-heads.ts'
import { tellRenamed, type EarlierName } from './renamed.ts'
import { enqueueTokenSync } from './token-jobs.ts'
import { webhookSecretOf } from './token-store.ts'

/** A connection's webhook secret as it is stored: a hash, or the key itself for a host that signs with it. */
export type StoredWebhookSecret = NonNullable<Awaited<ReturnType<typeof webhookSecretOf>>>
export type WebhookCheck = 'valid' | 'missing' | 'mismatch' | 'not_set_up'

export interface WebhookHost {
  provider: 'azure_devops' | 'bitbucket'
  name: string
  job: string
  /** Events of one connection a second (OPS-13); more are answered 202 and dropped. */
  perConnectionSecond: number
  /** What somebody without the secret is told. */
  refusal: string
  /** A delivery id of a job's sample payload. */
  sampleId: string
  /** `body` reads the request's body, once. */
  check(headers: Headers, secret: StoredWebhookSecret, body: () => Promise<Uint8Array>): Promise<WebhookCheck>
  /** What a request says; `content` is null for an event that the platform does not read, or one without its details. */
  read(headers: Headers, body: Obj): { problem: string } | { id: string; event: string; content: HostEvent | null }
  /** Where a repository of this name is, on a host whose addresses go by the name (`HostEvent.fullName`). */
  addressOf?(fullName: string, at: { host: string; baseUrl: string }): { webUrl: string; cloneUrl: string }
}

export type HostReceiveResult =
  | { kind: 'stored'; outcome: 'accepted' | 'duplicate' | 'requeued' }
  | { kind: 'dropped' | 'not_read' }
  | { kind: 'refused'; status: 400 | 401; message: string }

export interface HostReceiveInput {
  deps: Pick<GitTokenDeps, 'db' | 'decryptForOrg' | 'auditSink' | 'now' | 'onWebhook'>
  queue: GitServices['queue']
  installationId: string
  headers: Headers
  body(): Promise<Uint8Array>
  log: Logger
  /** Whether one more event of this connection is over its limit (counts it when not). */
  overLimit(installationId: string): Promise<boolean>
  /** Whether a `git.webhook.rejected` row may be written for this connection now (once a minute). */
  mayAuditRejection(installationId: string): Promise<boolean>
}

const utf8 = new TextDecoder('utf-8', { fatal: true })

/** Checks, stores and enqueues one event. Never throws for a bad request (the result says why). */
export async function receiveHostWebhook(host: WebhookHost, input: HostReceiveInput): Promise<HostReceiveResult> {
  const { deps, log } = input
  const { provider, name } = host
  const count = (result: string) => deps.onWebhook?.(result, provider)
  const refused = (status: 400 | 401, result: string, message: string, fields: Record<string, unknown> = {}): HostReceiveResult => {
    count(result)
    log.warn(`An event of ${name} was refused`, { event: `${provider}_webhook_rejected`, installation_id: input.installationId, result, ...fields })
    return { kind: 'refused', status, message }
  }
  const inst = await installationForWebhook(deps.db, provider, input.installationId)
  if (!inst) return refused(401, 'rejected', host.refusal, { reason: 'unknown_connection' })

  let reading: Promise<Uint8Array> | null = null
  const body = () => (reading ??= input.body())
  const secret = await deps.db.withOrg(inst.orgId, (tx) => webhookSecretOf(tx, deps.decryptForOrg, inst.id), { name: 'git_tokens.webhook_secret' })
  const check = secret ? await host.check(input.headers, secret, body) : 'not_set_up'
  if (secret && 'signingKey' in secret) secret.signingKey.fill(0)
  if (check !== 'valid') {
    if (await input.mayAuditRejection(inst.id)) {
      await deps.auditSink.record({
        action: 'git.webhook.rejected',
        orgId: inst.orgId,
        actor: { type: 'webhook', id: `${provider}:${inst.id}` },
        target: { type: 'git_installation', id: inst.id },
        outcome: 'failure',
        details: { provider, reason: check },
      })
    }
    return refused(401, 'rejected', host.refusal, { reason: check, org_id: inst.orgId })
  }
  // counted once the secret is good, so nobody without it uses up a connection's budget
  if (await input.overLimit(inst.id)) {
    count('dropped')
    log.warn(`An event of ${name} was dropped: its connection sent more than its limit`, { event: `${provider}_webhook_dropped`, installation_id: inst.id, org_id: inst.orgId, limit_per_second: host.perConnectionSecond })
    return { kind: 'dropped' }
  }

  let sent: Obj | null
  const raw = await body()
  try {
    sent = objectOf(JSON.parse(utf8.decode(raw)))
  } catch {
    return refused(400, 'bad_request', 'The body is not JSON.')
  }
  if (!sent) return refused(400, 'bad_request', 'The body is not a JSON object.')
  const said = host.read(input.headers, sent)
  if ('problem' in said) return refused(400, 'bad_request', said.problem)
  const { id, event, content } = said
  if (!content) {
    count('ignored')
    log.info(`An event of ${name} is not one the platform reads, or came without its details`, { event: `${provider}_webhook_not_read`, host_event: event, installation_id: inst.id, org_id: inst.orgId })
    return { kind: 'not_read' }
  }
  // one connection's ids never meet another's
  const deliveryId = `${inst.id}:${id}`
  const stored = await recordDelivery(
    deps.db,
    { provider, deliveryId, event, action: content.pullRequest?.state ?? null, installationExternalId: inst.id, payload: content as unknown as Obj, receivedAt: new Date(deps.now()) },
    (tx, attempts) => input.queue.enqueue({ kind: host.job, orgId: inst.orgId, payload: { provider, deliveryId }, dedupeKey: `${provider}:${deliveryId}:${attempts}` }, tx).then(() => undefined),
  )
  const outcome = stored.outcome === 'new' ? 'accepted' : stored.outcome
  count(outcome)
  log.info(`An event of ${name} was received`, { event: `${provider}_webhook_received`, host_event: event, delivery_id: deliveryId, outcome, installation_id: inst.id })
  return { kind: 'stored', outcome }
}

export interface HostWebhookJobDeps extends Pick<GitTokenDeps, 'db' | 'onWebhook'> {
  /** The host's kill switch for the organisation. */
  enabled(orgId: string): boolean
  /** Asks the host for what an event of a pull request leaves out, before it is published. */
  complete?(orgId: string, repo: { id: string; installationId: string }, event: string, content: HostEvent): Promise<HostEvent>
}

interface Delivery {
  event: string
  action: string | null
  deliveryId: string
  receivedAt: Date
}

/** The repository of the connection that a delivery is about; null for one that is not the connection's. */
const repositoryOf = (deps: HostWebhookJobDeps, host: WebhookHost, inst: { id: string; orgId: string }, content: HostEvent): Promise<{ id: string; defaultBranch: string | null; fullName: string } | null> =>
  deps.db.withOrg(
    inst.orgId,
    async (tx) => {
      const [repo] = await tx.named('git.host_webhook.repository')<{ id: string; defaultBranch: string | null; fullName: string }>`
        select id, default_branch as "defaultBranch", full_name as "fullName" from repositories
        where installation_id = ${inst.id} and provider = ${host.provider} and external_id = ${`${content.repositoryId}@${inst.id}`} and removed_at is null`
      return repo ?? null
    },
    { name: 'git.host_webhook.repository' },
  )

/**
 * A repository that was renamed or moved is read under the name that the event has, from here on: what the event starts would
 * not find it under the old one. The list is refreshed as well, since an event that comes late can have an old name.
 */
async function keepName(tx: OrgTx, host: WebhookHost, inst: { id: string }, repo: { id: string }, fullName: string, receivedAt: Date): Promise<void> {
  const [at] = await tx.named('git.host_webhook.base')<{ host: string; baseUrl: string }>`select host, base_url as "baseUrl" from git_token_credentials where org_id = ${tx.orgId} and installation_id = ${inst.id} and relay_connection_id is null`
  if (!at || !host.addressOf) return
  const { webUrl, cloneUrl } = host.addressOf(fullName, at)
  const [before] = await tx.named('git.host_webhook.renamed')<EarlierName>`
    update repositories r set full_name = ${fullName}, html_url = ${webUrl}, clone_url = ${cloneUrl}
    from (select id, full_name, html_url from repositories where org_id = ${tx.orgId} and id = ${repo.id} for update) before
    where r.org_id = ${tx.orgId} and r.id = before.id
    returning r.id, before.full_name as "fullName", before.html_url as "htmlUrl"`
  if (before && (before.fullName !== fullName || before.htmlUrl !== webUrl)) await tellRenamed(tx, [before], receivedAt)
}

/** What is published of a delivery: nothing for a repository that is not the connection's and for a push that was noticed before. */
async function eventsOf(deps: HostWebhookJobDeps, host: WebhookHost, inst: { id: string; orgId: string }, row: Delivery, content: HostEvent, ctx: JobContext): Promise<GitEvent[]> {
  const repo = await repositoryOf(deps, host, inst, content)
  if (!repo) return []
  const about = { provider: host.provider, orgId: inst.orgId, repositoryId: repo.id, event: row.event, action: row.action }
  const { fullName } = content
  if (host.addressOf && fullName !== undefined && fullName !== repo.fullName) {
    await deps.db.withOrg(
      inst.orgId,
      async (tx) => {
        await keepName(tx, host, inst, repo, fullName, row.receivedAt)
        await enqueueTokenSync(ctx.queue, tx, inst.id, `renamed:${row.deliveryId}`)
      },
      { name: 'git.host_webhook.renamed' },
    )
  }
  if (content.pullRequest) return [{ ...about, deliveryId: row.deliveryId, payload: (await deps.complete?.(inst.orgId, { id: repo.id, installationId: inst.id }, row.event, content)) ?? content }]
  return deps.db.withOrg(
    inst.orgId,
    async (tx) => {
      if (await keepPushReported(tx, repo.id, row.receivedAt, content.defaultBranch)) await enqueueTokenSync(ctx.queue, tx, inst.id, `default-branch:${row.deliveryId}`)
      const out: GitEvent[] = []
      for (const [i, push] of refPushes(content, repo.defaultBranch).entries()) {
        const commit = defaultBranchCommit(push, repo.defaultBranch)
        if (commit !== null && push.branch !== null && !(await reportHead(tx, repo.id, { branch: push.branch, commit, source: row.deliveryId, at: row.receivedAt }))) {
          ctx.log.info(`This push to a repository of ${host.name} was noticed before`, { event: `${host.provider}_push_known`, delivery_id: row.deliveryId, repository_id: repo.id })
          continue
        }
        // the same number on every try: what a subscriber did for one branch is not done again for it
        out.push({ ...about, payload: content, deliveryId: i === 0 ? row.deliveryId : `${row.deliveryId}:${i}`, push })
      }
      return out
    },
    { name: 'git.host_webhook.push' },
  )
}

/** The job: publishes the delivery when it is about a repository of its connection. */
export async function runHostWebhookJob(host: WebhookHost, deps: HostWebhookJobDeps, bus: GitEventBus, payload: Record<string, unknown>, ctx: JobContext): Promise<void> {
  const { provider, name } = host
  const deliveryId = typeof payload.deliveryId === 'string' ? payload.deliveryId : null
  if (!deliveryId || payload.provider !== provider) throw new Error(`${host.job} needs payload { provider: "${provider}", deliveryId }`)
  const row = await startDelivery(deps.db, provider, deliveryId)
  if (!row) {
    ctx.log.info(`This event of ${name} is finished already or gone`, { event: `${provider}_webhook_skipped`, delivery_id: deliveryId })
    return
  }
  try {
    const inst = row.installationExternalId ? await installationForWebhook(deps.db, provider, row.installationExternalId) : null
    // nothing is kept as reported while it is off: the look goes on from the head known before, once it is on again
    const events = inst && row.payload && deps.enabled(inst.orgId) ? await eventsOf(deps, host, inst, row, row.payload as unknown as HostEvent, ctx) : []
    for (const e of events) await bus.publish(e)
    const outcome = events.length > 0 ? 'done' : 'ignored'
    await finishDelivery(deps.db, provider, deliveryId, outcome, null)
    deps.onWebhook?.(outcome, provider)
    ctx.log.info(`An event of ${name} was processed`, { event: `${provider}_webhook_processed`, host_event: row.event, delivery_id: deliveryId, outcome, published: events.length })
  } catch (err) {
    const status = ctx.attempt >= ctx.maxAttempts ? 'dead' : 'failed'
    await finishDelivery(deps.db, provider, deliveryId, status, errorText(err))
    deps.onWebhook?.(status, provider)
    throw err
  }
}

export function registerHostWebhookJob(registry: JobRegistry, host: WebhookHost, deps: () => HostWebhookJobDeps, bus: () => GitEventBus): void {
  if (registry.has(host.job)) return
  registry.register(host.job, {
    samplePayload: { provider: host.provider, deliveryId: `01934f5e-7a1b-7c3d-8e9f-00000000000a:${host.sampleId}` },
    maxAttempts: 8,
    handler: (payload, ctx) => runHostWebhookJob(host, { ...deps(), db: ctx.db }, bus(), payload, ctx),
  })
}
