/**
 * JSY-2.1 (#1090): the messages of a tracker's webhook, `POST /api/v1/webhooks/jira/:hookId`, for Azure DevOps (JSY-4)
 * `…/azure-boards/:hookId`, for GitHub `…/github-issues/:hookId`, for GitLab `…/gitlab-issues/:hookId` and for Linear `…/linear/:hookId`, in this order: the route's limit of 5 MiB (413) → the webhook with this id
 * (401 for none, and for one of the other tracker, like for a wrong signature) → the proof: `X-Hub-Signature`, the HMAC of
 * the raw body with the webhook's secret, from Jira (GitHub's is `X-Hub-Signature-256`, Linear's `Linear-Signature`, which holds the time too: one of more than a minute ago is refused), and the secret itself from Azure DevOps
 * (`X-Nexgile-Secret`) and GitLab (`X-Gitlab-Token`), of which the first signs nothing and the second did not always (401; an audit entry at most once a minute, and the page says so) → at most 50 a second for one webhook
 * (more are dropped and still answered 202) → the ticket's id out of the body → 202 (200 for Linear, which takes nothing else).
 *
 * **What a message says is not used, only which ticket it is about.** The ticket is then read from the tracker, once for all
 * messages that came meanwhile (hear.ts), so a message that comes twice, late or in another order changes nothing, and one
 * that is lost is found by the next question what changed. The id is kept until then, the message is not. One thing no ticket
 * says: who put a label on it, which is kept at its pair (labeled.ts), and what an agent may have to hear of
 * (automations/ticket-starts/news.ts), ids only.
 */
import type { Db } from '@nexgile/db'
import { TRACKER_SYNC_LIMITS } from '@nexgile/platform-client'
import type { AuditSink } from '../../audit/sink.ts'
import { checkSignature } from '../../modules/git/github/signature.ts'
import { unpackEncrypted, type DecryptForOrg } from '../../notifications/email-data.ts'
import type { Logger } from '../../observability/logger.ts'
import type { Counter } from '../../observability/metrics.ts'
import { ofClosedProject } from '../../specs/authz.ts'
import { holdsSecret, SECRET_HEADER, workItemOf } from '../azure/webhooks.ts'
import { noteNews } from '../../automations/ticket-starts/news.ts'
import { isObject, numberIdOf } from '../jira/fields.ts'
import { isOld, LINEAR_SIGNATURE, linearIssueOf } from '../linear/webhooks.ts'
import { enqueueHear } from './queue.ts'
import { keepLabeled, labelsPutOn } from './labeled.ts'
import { hear, lockHearing } from './store.ts'

/** What encrypts the secret of a webhook; its id is the other half. */
export const HOOK_SECRET_LABEL = 'tracker-webhook-secret'

/** The last three are for a comment (JSY-3): Jira does not count each of them as a change of the ticket. */
const EVENTS = /^(?:jira:issue|comment)_(?:created|updated|deleted)$/
const utf8 = new TextDecoder('utf-8', { fatal: true })

/** The project whose webhook it is: one of a whole organisation or group tells of other projects too. */
export interface HookProject {
  externalId: string
  key: string
}

/** An issue, a comment on one, or one that was put under another. A pull request has a number of the same list. */
export function githubIssueOf(body: unknown, project: HookProject): string | null {
  if (!isObject(body) || !isObject(body.repository) || typeof body.repository.name !== 'string' || body.repository.name.toLowerCase() !== project.key.toLowerCase()) return null
  const issue = isObject(body.sub_issue) ? body.sub_issue : body.issue
  return isObject(issue) && !isObject(issue.pull_request) ? numberIdOf(issue.number) : null
}
/** GitHub sends a form unless somebody chose JSON; what is signed is the form then. */
const githubText = (text: string): string => (text.startsWith('payload=') ? (new URLSearchParams(text).get('payload') ?? '') : text)

const GITLAB_ITEMS = new Set(['issue', 'work_item', 'incident'])
/** An issue or another work item, or a comment on one. Its `id` is the number among all of GitLab. */
export function gitlabItemOf(body: unknown, project: HookProject): string | null {
  if (!isObject(body) || !isObject(body.project) || numberIdOf(body.project.id) !== project.externalId) return null
  const item = body.object_kind === 'note' ? body.issue : typeof body.object_kind === 'string' && GITLAB_ITEMS.has(body.object_kind) ? body.object_attributes : null
  return isObject(item) ? numberIdOf(item.id) : null
}

const signed = (body: Uint8Array, proof: string | null, secret: string) => checkSignature(body, proof, [secret])
/** The signature alone, without the name of what made it. */
const signedBare = (body: Uint8Array, proof: string | null, secret: string) => checkSignature(body, proof && `sha256=${proof.trim()}`, [secret])
const told = (_body: Uint8Array, proof: string | null, secret: string) => holdsSecret(proof, secret)
const asItIs = (text: string): string => text

/** Who sends a message: how it proves it, in which header, how it is written, which ticket it is about, and whether it was written too long ago. */
export const WEBHOOK_SENDERS = {
  jira: {
    header: 'X-Hub-Signature',
    check: signed,
    json: asItIs,
    ticketOf: (body: unknown) => (isObject(body) && typeof body.webhookEvent === 'string' && EVENTS.test(body.webhookEvent) && isObject(body.issue) ? numberIdOf(body.issue.id) : null),
  },
  azure_devops: { header: SECRET_HEADER, check: told, json: asItIs, ticketOf: workItemOf },
  github_issues: { header: 'X-Hub-Signature-256', check: signed, json: githubText, ticketOf: githubIssueOf },
  gitlab_issues: { header: 'X-Gitlab-Token', check: told, json: asItIs, ticketOf: gitlabItemOf },
  linear: { header: LINEAR_SIGNATURE, check: signedBare, json: asItIs, ticketOf: linearIssueOf, isOld },
} as const
export type WebhookSender = keyof typeof WEBHOOK_SENDERS
const senderOf = (kind: string): WebhookSender => (Object.hasOwn(WEBHOOK_SENDERS, kind) ? (kind as WebhookSender) : 'jira')

export interface WebhookDeps {
  db: Db
  decryptForOrg: DecryptForOrg
  auditSink: AuditSink
  now(): number
  enabled(orgId: string): boolean
  /** Whether a ticket may give an agent work (DOR-7). */
  agents?(orgId: string): boolean
  /** `tracker_webhooks_total{result}` */
  webhooks?: Counter
}

export interface WebhookMessage {
  from: WebhookSender
  hookId: string
  body: Uint8Array
  /** What the header of the sender says; null without it. */
  proof: string | null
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
    log[refused ? 'warn' : 'debug']('Message of a tracker webhook', { event: 'trackers.webhook', from: message.from, result, ...fields })
    return result
  }
  const [hook] = await deps.db.system(
    'webhook.route',
    (tx) => tx.named('trackers.hook.find')<{ orgId: string; trackerId: string; kind: string; externalId: string; address: string; key: string; secret: Uint8Array; on: boolean }>`
      select s.org_id as "orgId", s.tracker_id as "trackerId", p.kind, p.external_id as "externalId", p.address, p.key, s.hook_secret as secret, s.state = 'on' and p.state = 'active' and not ${ofClosedProject(tx, tx.fragment`p.org_id`, tx.fragment`p.project_id`)} as on
      from tracker_sync s join tracker_projects p on p.org_id = s.org_id and p.id = s.tracker_id join organizations o on o.id = s.org_id
      where s.hook_id = ${message.hookId} and o.deleted_at is null and o.suspended_at is null and o.key_locked_at is null`,
    { name: 'trackers.webhook' },
  )
  const sender = WEBHOOK_SENDERS[message.from]
  if (!hook || senderOf(hook.kind) !== message.from) return answer('refused', { reason: 'unknown' })
  const { orgId, trackerId } = hook
  const secret = new TextDecoder().decode(await deps.db.withOrg(orgId, (tx) => deps.decryptForOrg(tx, { label: HOOK_SECRET_LABEL, id: message.hookId }, unpackEncrypted(new Uint8Array(hook.secret))), { name: 'trackers.webhook_secret' }))
  const check = sender.check(message.body, message.proof, secret)
  const refuse = async (reason: Exclude<typeof check, 'valid'> | 'old'): Promise<WebhookResult> => {
    if (await message.mayNote(message.hookId)) {
      await deps.db.withOrg(
        orgId,
        async (tx) => {
          // one whose secret nobody brought yet waits for that
          if (reason !== 'old') await tx.named('trackers.hook.wrong')`update tracker_sync set hook_problem = 'signature_wrong' where org_id = ${orgId} and tracker_id = ${trackerId} and hook_id = ${message.hookId} and hook_problem is distinct from 'secret_needed'`
          await deps.auditSink.record(
            { action: 'specs.tracker.webhook_refused', orgId, actor: { type: 'webhook', id: `${message.from}:${message.hookId}` }, target: { type: 'tracker_project', id: trackerId }, outcome: 'failure', details: { reason } },
            tx,
          )
        },
        { name: 'trackers.webhook_wrong' },
      )
    }
    return answer('refused', { reason, org_id: orgId, tracker_id: trackerId })
  }
  if (check !== 'valid') return refuse(check)
  // counted once the signature is good, so nobody without the secret uses the webhook's budget up
  if (await message.overLimit(message.hookId)) return answer('dropped', { org_id: orgId, tracker_id: trackerId, limit_per_second: TRACKER_SYNC_LIMITS.webhooksPerSecond })
  let body: unknown
  try {
    body = JSON.parse(sender.json(utf8.decode(message.body)))
  } catch {
    return answer('not_json', { org_id: orgId, tracker_id: trackerId })
  }
  if ('isOld' in sender && sender.isOld(body, deps.now())) return refuse('old')
  const ticket = hook.on && deps.enabled(orgId) ? sender.ticketOf(body, hook) : null
  await deps.db.withOrg(
    orgId,
    async (tx) => {
      // before the pair of the ticket, as everybody takes the two (`lockTracker`)
      await lockHearing(tx, trackerId)
      const put = ticket === null ? null : labelsPutOn[message.from](body)
      // before the ticket is read, so that who it was is known when the label is taken over
      if (ticket !== null && put) await keepLabeled(tx, trackerId, ticket, put, new Date(deps.now()))
      // DOR-7: the ticket was given to an agent, or somebody wrote to it. Heard also after the switch went off, for the agents that work
      if (ticket !== null) await noteNews(tx, deps.agents?.(orgId) ?? false, { id: trackerId, address: hook.address, externalId: hook.externalId, kind: hook.kind }, ticket, body, new Date(deps.now()))
      if (await hear(tx, trackerId, ticket, new Date(deps.now()))) await enqueueHear(tx, trackerId)
    },
    { name: 'trackers.webhook_heard' },
  )
  return answer(ticket === null ? 'ignored' : 'heard', { org_id: orgId, tracker_id: trackerId })
}
