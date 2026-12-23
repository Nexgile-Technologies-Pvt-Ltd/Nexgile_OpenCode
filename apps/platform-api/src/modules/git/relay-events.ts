/**
 * RPO-9 (#983): what a Git server's webhook said, passed on by the relay in its network (`relay/git-events.ts`). The server calls the
 * relay there, the relay checks the webhook's secret and that its file lists the repository, and signs its own request to here.
 *
 * From here on it goes the way of a webhook that came from outside: the same row, the same job (`gitlab.webhook`, `bitbucket.webhook`),
 * the same common shape of a push. An event that the relay sends again, or that both servers of a pair send, counts once.
 */
import type { JobQueue } from '@nexgile/db'
import type { RelayEventBody } from '@nexgile/platform-client'
import type { Logger } from '../../observability/logger.ts'
import { contentFromRelay } from '../../relay/git-events.ts'
import { BITBUCKET_WEBHOOK_JOB, BITBUCKET_WEBHOOKS_PER_CONNECTION_SECOND } from './bitbucket/webhooks.ts'
import type { GitTokenDeps } from './connections.ts'
import { recordDelivery } from './github/store.ts'
import { GITLAB_WEBHOOK_JOB, GITLAB_WEBHOOKS_PER_CONNECTION_SECOND } from './gitlab-webhooks.ts'
import { objectOf } from './ref-updates.ts'

export interface RelayEventInput {
  deps: Pick<GitTokenDeps, 'db' | 'now' | 'onWebhook'>
  queue: JobQueue
  orgId: string
  /** The knowledge connection of the relay that signed the request. */
  connectionId: string
  body: RelayEventBody
  log: Logger
  /** Whether one more event of this connection is over its limit (counts it when not). */
  overLimit(provider: 'gitlab' | 'bitbucket', installationId: string, perSecond: number): Promise<boolean>
}

const HOSTS = {
  gitlab: { job: GITLAB_WEBHOOK_JOB, perSecond: GITLAB_WEBHOOKS_PER_CONNECTION_SECOND },
  bitbucket: { job: BITBUCKET_WEBHOOK_JOB, perSecond: BITBUCKET_WEBHOOKS_PER_CONNECTION_SECOND },
} as const

/** What became of it. `not_connected`: nobody connected this server; `not_read`: nothing here reads such an event. */
export type RelayEventResult = 'accepted' | 'duplicate' | 'requeued' | 'dropped' | 'not_connected' | 'not_read'

export async function receiveRelayEvent(input: RelayEventInput): Promise<RelayEventResult> {
  const { deps, orgId, body, log } = input
  const [inst] = await deps.db.withOrg(
    orgId,
    (tx) => tx.named('git.relay_event.connection')<{ id: string; provider: string }>`
      select i.id, i.provider from git_token_credentials c join git_installations i on i.id = c.installation_id
      where c.org_id = ${tx.orgId} and c.relay_connection_id = ${input.connectionId} and c.relay_source = ${body.source} and i.removed_at is null`,
    { name: 'git.relay_event.connection' },
  )
  const provider = inst?.provider === 'gitlab' || inst?.provider === 'bitbucket' ? inst.provider : null
  if (!inst || !provider) return 'not_connected'
  const { job, perSecond } = HOSTS[provider]
  const end = (result: RelayEventResult): RelayEventResult => {
    deps.onWebhook?.(result === 'not_read' ? 'ignored' : result, provider)
    log.info('An event of a Git server came through its relay', { event: 'git_relay_event', installation_id: inst.id, org_id: orgId, host_event: body.event, result })
    return result
  }
  const content = contentFromRelay(provider, body.event, body.content)
  if (!content) return end('not_read')
  if (await input.overLimit(provider, inst.id, perSecond)) return end('dropped')
  const about = provider === 'gitlab' ? objectOf(content.object_attributes)?.action : objectOf(content.pullRequest)?.state
  const deliveryId = `${inst.id}:${body.id}`
  const stored = await recordDelivery(
    deps.db,
    { provider, deliveryId, event: body.event, action: typeof about === 'string' && about.length <= 100 ? about : null, installationExternalId: inst.id, payload: content, receivedAt: new Date(deps.now()) },
    (tx, attempts) => input.queue.enqueue({ kind: job, orgId, payload: { provider, deliveryId }, dedupeKey: `${provider}:${deliveryId}:${attempts}` }, tx).then(() => undefined),
  )
  return end(stored.outcome === 'new' ? 'accepted' : stored.outcome)
}
