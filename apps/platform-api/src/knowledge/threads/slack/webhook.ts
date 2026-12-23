/**
 * SRC-13 (#916): what Slack sends us, `POST /api/v1/webhooks/slack`: somebody chose **Save to Specs** on a message, or a project in
 * the dialog that we then opened (https://docs.slack.dev/interactivity/handling-user-interaction).
 *
 * In this order: the headers and their time → the workspace that the message names → the connections to it, whose own signing secret
 * must have signed the message (401 without one; an audit entry at most once a minute) → 120 a minute for each → what it is.
 *
 * **What a message says is only who, which thread and which project.** Who that person is here is asked of Slack: the address of
 * their account there. What was written is not read from the message; the sync reads the thread (connector.ts).
 *
 * Slack waits three seconds for an answer, and a dialog can be opened for as long. So everything that the dialog needs is asked at
 * once, and the answer to a pick asks Slack for one thing only.
 */
import type { Db } from '@nexgile/db'
import { SLACK_SHORTCUT, type SlackAnswer } from '@nexgile/platform-client'
import type { AuditSink } from '../../../audit/sink.ts'
import type { Logger } from '../../../observability/logger.ts'
import type { Counter } from '../../../observability/metrics.ts'
import { BusyProblem, ConnectionProblem } from '../../connections/kinds.ts'
import { noteConnection, openConnection, type ConnectionDeps } from '../../connections/service.ts'
import type { ConnectionSession } from '../../connections/session.ts'
import { credentialOf } from '../../connections/store.ts'
import { recordOf, textOf, type Json } from '../../connectors/connection-reader.ts'
import type { KnowledgeContext } from '../../files.ts'
import { offerTo, saveThread, type Offer } from '../save.ts'
import { isChannel, isClosed, isGone, SLACK, slackAsk, slackChannel, slackUser, threadIdOf, threadKey, type SlackAsk, type SlackUser } from './calls.ts'
import { pickedIn, problemDialog, projectDialog, savedDialog, type DialogProblem } from './dialog.ts'
import { headerProblem, isSignedWith, type SignatureProblem } from './signature.ts'

/** Of the three seconds that Slack waits. */
const CALL_MS = 2_000
const ALL_MS = 2_800
/** Connections to one workspace whose secret is tried: a workspace can be connected by several organisations, each with an app of its own. */
const CONNECTIONS_TRIED = 20

export interface SlackWebhookDeps {
  db: Db
  auditSink: AuditSink
  connections: ConnectionDeps
  /** For one organisation: the switch of threads, and those of knowledge and of connections. */
  enabled(orgId: string): boolean
  knowledge: KnowledgeContext
  now(): number
  /** The web app's address, for the link to the project. */
  appUrl: string
  /** `knowledge_thread_messages_total{result}` */
  messages?: Counter
}

export interface SlackMessage {
  body: Uint8Array
  time: string | null
  signature: string | null
  log: Logger
  /** Counts one more message of the connection; true when it is over the limit of a minute. */
  overLimit(connectionId: string): Promise<boolean>
  /** Whether a wrong signature may be written down for the connection now (once a minute). */
  mayNote(connectionId: string): Promise<boolean>
}

interface Connected {
  id: string
  orgId: string
  orgSlug: string
  paused: boolean
}
/** `asked`: the dialog is open; `ignored`: nothing of ours; `dropped`: too many at once; `refused`: not signed by an app that is connected. */
export type SlackResult = 'asked' | 'saved' | 'again' | 'ignored' | 'dropped' | 'refused' | DialogProblem

export async function receiveSlack(deps: SlackWebhookDeps, message: SlackMessage): Promise<{ refused: boolean; answer: SlackAnswer }> {
  const done = (result: SlackResult, more: { at?: Connected | undefined; reason?: string; answer?: SlackAnswer } = {}) => {
    deps.messages?.inc({ result })
    const isWrong = result === 'refused' || result === 'dropped' || result === 'failed'
    message.log[isWrong ? 'warn' : 'info']('Message from Slack', { event: 'knowledge.thread_message', from: SLACK, result, ...(more.reason ? { reason: more.reason } : {}), ...(more.at ? { org_id: more.at.orgId, connection_id: more.at.id } : {}) })
    return { refused: result === 'refused', answer: more.answer ?? {} }
  }
  const wrong = headerProblem(message.time, message.signature, deps.now())
  if (wrong) return done('refused', { reason: wrong })
  const payload = payloadOf(message.body)
  const workspaceId = textOf(recordOf(payload?.team).id)
  if (!payload || !workspaceId) return done('refused', { reason: 'not_ours' })
  const connected = await connectionsTo(deps.db, workspaceId)
  const signed: Connected[] = []
  for (const at of connected) if (await isFrom(deps, at, message)) signed.push(at)
  const [first] = signed
  if (!first) {
    for (const at of connected) if (await message.mayNote(at.id)) await noteRefused(deps, at)
    return done('refused', { reason: connected.length > 0 ? 'invalid' : 'unknown' })
  }
  if (await message.overLimit(first.id)) return done('dropped', { at: first })

  const signal = AbortSignal.timeout(ALL_MS)
  const isAction = payload.type === 'message_action' && payload.callback_id === SLACK_SHORTCUT
  const view = recordOf(payload.view)
  const isPick = payload.type === 'view_submission' && view.callback_id === SLACK_SHORTCUT
  if (!isAction && !isPick) return done('ignored', { at: first })
  try {
    if (isAction) {
      const { result, at } = await askForProject(deps, signed, payload, workspaceId, signal)
      return done(result, { at })
    }
    const { result, at, dialog } = await save(deps, signed, payload, view, workspaceId, signal)
    return done(result, { at, answer: { response_action: 'update', view: dialog } })
  } catch (err) {
    if (err instanceof ConnectionProblem && !(err instanceof BusyProblem) && err.code !== 'unreachable') await noteConnection(deps.connections, first.orgId, first.id, err.code)
    message.log.warn('Message from Slack could not be answered', { event: 'knowledge.thread_message_failed', connection_id: first.id, org_id: first.orgId, error: err instanceof ConnectionProblem ? err.code : err instanceof Error ? err.name : 'error' })
    return done('failed', { at: first, ...(isPick ? { answer: { response_action: 'update' as const, view: problemDialog('failed') } } : {}) })
  }
}

/** `payload=<JSON>`, as a form. */
function payloadOf(body: Uint8Array): Json | null {
  try {
    return recordOf(JSON.parse(new URLSearchParams(new TextDecoder('utf-8', { fatal: true }).decode(body)).get('payload') ?? ''))
  } catch {
    return null
  }
}

/** The connections to the workspace, of organisations that are not suspended or deleted. */
const connectionsTo = (db: Db, workspaceId: string): Promise<Connected[]> =>
  db.system(
    'webhook.route',
    (tx) => tx.named('knowledge.threads.route')<Connected>`
      select c.id, c.org_id as "orgId", o.slug as "orgSlug", c.state = 'paused' as paused from knowledge_connections c join organizations o on o.id = c.org_id
      where c.config ? 'workspaceId' and c.config ->> 'workspaceId' = ${workspaceId} and c.kind = ${SLACK} and o.deleted_at is null and o.suspended_at is null
      order by c.created_at, c.id limit ${CONNECTIONS_TRIED}`,
    { name: 'knowledge.threads' },
  )

async function isFrom(deps: SlackWebhookDeps, at: Connected, message: SlackMessage): Promise<boolean> {
  const stored = await deps.db.withOrg(at.orgId, (tx) => credentialOf(tx, deps.connections.decryptForOrg, at.id), { name: 'knowledge.threads.secret' })
  const secret = stored && 'token' in stored.credential ? stored.credential.signingSecret : undefined
  return secret !== undefined && isSignedWith(secret, message.time!, message.signature!, message.body)
}

const noteRefused = (deps: SlackWebhookDeps, at: Connected): Promise<void> =>
  deps.auditSink.record({ action: 'specs.knowledge.thread_refused', orgId: at.orgId, actor: { type: 'webhook', id: `${SLACK}:${at.id}` }, target: { type: 'knowledge_connection', id: at.id }, outcome: 'failure', details: { kind: SLACK, reason: 'invalid' satisfies SignatureProblem } })

const askThrough = (session: ConnectionSession, signal: AbortSignal): SlackAsk => slackAsk((path, init) => session.request(path, init), signal, { timeoutMs: CALL_MS })

/** Why this person is nobody who can save a thread; null when they may be one. */
const strangerIs = (user: SlackUser | null): Extract<DialogProblem, 'other_workspace' | 'no_address'> | null => (!user?.isOurs || user.isProgram ? 'other_workspace' : user.address ? null : 'no_address')

async function askForProject(deps: SlackWebhookDeps, signed: readonly Connected[], payload: Json, workspaceId: string, signal: AbortSignal): Promise<{ result: SlackResult; at: Connected }> {
  const running = signed.filter((c) => !c.paused)
  const first = running[0] ?? signed[0]!
  // of a paused connection nothing is read: all that Slack is asked for is the dialog that says so
  const ask = askThrough(await openConnection(deps.connections, first.orgId, first.id, signal, true), signal)
  const show = async (view: Json) => void (await ask('views.open', {}, { trigger_id: textOf(payload.trigger_id) ?? '', view }))
  const no = async (result: DialogProblem) => {
    await show(problemDialog(result))
    return { result, at: first }
  }
  if (running.length === 0) return no('connection_paused')
  const on = running.filter((c) => deps.enabled(c.orgId))
  if (on.length === 0) return no('switched_off')
  const [channel, message] = [recordOf(payload.channel), recordOf(payload.message)]
  const id = threadIdOf(channel.id, textOf(message.thread_ts) ?? message.ts)
  // a group's messages have the id of a channel, and a name that says what they are
  if (!isChannel(textOf(channel.id) ?? '') || /^(?:directmessage$|mpdm-)/.test(textOf(channel.name) ?? '')) return no('direct_message')
  if (!id) return no('thread_gone')
  /** What the app may not ask is left to the sync, whose files then have no readers. */
  const orNothing = async <T>(call: Promise<T>): Promise<T | undefined> =>
    call.catch((err: unknown) => {
      if (isClosed(err) || (err instanceof ConnectionProblem && err.code === 'rights_missing')) return undefined
      throw err
    })
  const [user, there, link, room] = await Promise.all([
    slackUser(ask, workspaceId, textOf(recordOf(payload.user).id) ?? ''),
    ask('conversations.replies', { channel: id.channel, ts: id.ts, limit: 1 }).then(
      () => null,
      (err: unknown) => {
        if (isGone(err)) return 'thread_gone' as const
        if (isClosed(err)) return 'not_in_channel' as const
        throw err
      },
    ),
    ask('chat.getPermalink', { channel: id.channel, message_ts: id.ts }).then((a) => linkOf(a.permalink), () => null),
    orNothing(slackChannel(ask, id.channel)),
  ])
  if (room === null) return no('direct_message')
  const stranger = strangerIs(user)
  if (stranger) return no(stranger)
  if (there) return no(there)
  let known = false
  for (const at of on) {
    const offer: Offer | null = await deps.db.withOrg(at.orgId, (tx) => offerTo(tx, SLACK, user!.address!), { name: 'knowledge.threads.offer' })
    known ||= offer !== null
    if (!offer || offer.projects.length === 0) continue
    await show(projectDialog(offer, { connectionId: at.id, channel: id.channel, ts: id.ts, url: link }))
    return { result: 'asked', at }
  }
  return no(known ? 'no_project' : 'not_a_member')
}

/** An address in Slack, and no other. */
function linkOf(value: unknown): string | null {
  const url = typeof value === 'string' && value.length <= 2048 ? URL.parse(value) : null
  return url?.protocol === 'https:' && /(?:^|\.)slack\.com$/.test(url.hostname) ? url.href : null
}

async function save(deps: SlackWebhookDeps, signed: readonly Connected[], payload: Json, view: Json, workspaceId: string, signal: AbortSignal): Promise<{ result: SlackResult; at: Connected; dialog: Json }> {
  const picked = pickedIn(view)
  const at = signed.find((c) => c.id === picked?.carried.connectionId)
  const no = (result: DialogProblem) => ({ result, at: at ?? signed[0]!, dialog: problemDialog(result) })
  if (!at || !picked) return no('connection_gone')
  if (at.paused) return no('connection_paused')
  if (!deps.enabled(at.orgId)) return no('switched_off')
  const id = threadIdOf(picked.carried.channel, picked.carried.ts)
  if (!id) return no('thread_gone')
  const user = await slackUser(askThrough(await openConnection(deps.connections, at.orgId, at.id, signal), signal), workspaceId, textOf(recordOf(payload.user).id) ?? '')
  const stranger = strangerIs(user)
  if (stranger) return no(stranger)
  const saved = await deps.db.withOrg(
    at.orgId,
    (tx) => saveThread(tx, deps.knowledge, { kind: SLACK, connectionId: at.id, projectId: picked.projectId, address: user!.address!, externalId: threadKey(id), url: linkOf(picked.carried.url) }, new Date(deps.now())),
    { name: 'knowledge.threads.save', files: 'platform' },
  )
  if ('refused' in saved) return no(saved.refused)
  return { result: saved.again ? 'again' : 'saved', at, dialog: savedDialog(saved, `${deps.appUrl}/o/${encodeURIComponent(at.orgSlug)}/specs/${encodeURIComponent(saved.project.key)}/knowledge`) }
}
