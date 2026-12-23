/**
 * JSY-2.1 (#1090): the messages of Jira's webhook, `POST /api/v1/webhooks/jira/:hookId`, in this order: the route's limit
 * of 5 MiB (413) → the webhook with this id (401 for none, like for a wrong signature) → `X-Hub-Signature`, the HMAC of the
 * raw body with the webhook's secret (401; an audit entry at most once a minute, and the page says so) → at most 50 a
 * second for one webhook (more are dropped and still answered 202) → the ticket's id out of the body → 202.
 *
 * **What a message says is not used, only which ticket it is about.** The ticket is then read from Jira, once for all
 * messages that came meanwhile (hear.ts), so a message that comes twice, late or in another order changes nothing, and one
 * that is lost is found by the next question what changed. The id is kept until then, the message is not.
 */
import type { Db } from '@nexgile/db'
import { TRACKER_SYNC_LIMITS } from '@nexgile/platform-client'
import type { AuditSink } from '../../audit/sink.ts'
import { checkSignature } from '../../modules/git/github/signature.ts'
import { unpackEncrypted, type DecryptForOrg } from '../../notifications/email-data.ts'
import type { Logger } from '../../observability/logger.ts'
import type { Counter } from '../../observability/metrics.ts'
import { isObject, numberIdOf } from '../jira/fields.ts'
import { enqueueHear } from './queue.ts'
import { hear } from './store.ts'

/** What encrypts the secret of a webhook; its id is the other half. */
export const HOOK_SECRET_LABEL = 'tracker-webhook-secret'

/** The last three are for a comment (JSY-3): Jira does not count each of them as a change of the ticket. */
const EVENTS = /^(?:jira:issue|comment)_(?:created|updated|deleted)$/
const utf8 = new TextDecoder('utf-8', { fatal: true })

export interface WebhookDeps {
  db: Db
  decryptForOrg: DecryptForOrg
  auditSink: AuditSink
  now(): number
  enabled(orgId: string): boolean
  /** `tracker_webhooks_total{result}` */
  webhooks?: Counter
}

export interface WebhookMessage {
  hookId: string
  body: Uint8Array
  signature: string | null
  log: Logger
  /** Counts one more message of the webhook; true when it is over the limit. */
  overLimit(hookId: string): Promise<boolean>
  /** Whether a wrong signature of the webhook may be written down now (once a minute). */
  mayNote(hookId: string): Promise<boolean>
}

/** `heard`: a job reads the ticket; `ignored`: there is nothing to read. */
export type WebhookResult = 'heard' | 'ignored' | 'dropped' | 'refused' | 'not_json'

export async function receiveWebhook(deps: WebhookDeps, message: WebhookMessage): Promise<WebhookResult> {
  const { log } = message
  const answer = (result: WebhookResult, fields: Record<string, unknown> = {}): WebhookResult => {
    deps.webhooks?.inc({ result })
    const refused = result === 'refused' || result === 'not_json' || result === 'dropped'
    log[refused ? 'warn' : 'debug']('Message of a Jira webhook', { event: 'trackers.webhook', result, ...fields })
    return result
  }
  const [hook] = await deps.db.system(
    'webhook.route',
    (tx) => tx.named('trackers.hook.find')<{ orgId: string; trackerId: string; secret: Uint8Array; on: boolean }>`
      select s.org_id as "orgId", s.tracker_id as "trackerId", s.hook_secret as secret, s.state = 'on' and p.state = 'active' as on
      from tracker_sync s join tracker_projects p on p.org_id = s.org_id and p.id = s.tracker_id join organizations o on o.id = s.org_id
      where s.hook_id = ${message.hookId} and o.deleted_at is null and o.suspended_at is null`,
    { name: 'trackers.webhook' },
  )
  if (!hook) return answer('refused', { reason: 'unknown' })
  const { orgId, trackerId } = hook
  const secret = new TextDecoder().decode(await deps.db.withOrg(orgId, (tx) => deps.decryptForOrg(tx, { label: HOOK_SECRET_LABEL, id: message.hookId }, unpackEncrypted(new Uint8Array(hook.secret))), { name: 'trackers.webhook_secret' }))
  const check = checkSignature(message.body, message.signature, [secret])
  if (check !== 'valid') {
    if (await message.mayNote(message.hookId)) {
      await deps.db.withOrg(
        orgId,
        async (tx) => {
          await tx.named('trackers.hook.wrong')`update tracker_sync set hook_problem = 'signature_wrong' where org_id = ${orgId} and tracker_id = ${trackerId} and hook_id = ${message.hookId}`
          await deps.auditSink.record(
            { action: 'specs.tracker.webhook_refused', orgId, actor: { type: 'webhook', id: `jira:${message.hookId}` }, target: { type: 'tracker_project', id: trackerId }, outcome: 'failure', details: { reason: check } },
            tx,
          )
        },
        { name: 'trackers.webhook_wrong' },
      )
    }
    return answer('refused', { reason: check, org_id: orgId, tracker_id: trackerId })
  }
  // counted once the signature is good, so nobody without the secret uses the webhook's budget up
  if (await message.overLimit(message.hookId)) return answer('dropped', { org_id: orgId, tracker_id: trackerId, limit_per_second: TRACKER_SYNC_LIMITS.webhooksPerSecond })
  let body: unknown
  try {
    body = JSON.parse(utf8.decode(message.body))
  } catch {
    return answer('not_json', { org_id: orgId, tracker_id: trackerId })
  }
  const issue = isObject(body) && typeof body.webhookEvent === 'string' && EVENTS.test(body.webhookEvent) && isObject(body.issue) ? numberIdOf(body.issue.id) : null
  const ticket = hook.on && deps.enabled(orgId) ? issue : null
  await deps.db.withOrg(
    orgId,
    async (tx) => {
      if (await hear(tx, trackerId, ticket, new Date(deps.now()))) await enqueueHear(tx, trackerId)
    },
    { name: 'trackers.webhook_heard' },
  )
  return answer(ticket === null ? 'ignored' : 'heard', { org_id: orgId, tracker_id: trackerId })
}
