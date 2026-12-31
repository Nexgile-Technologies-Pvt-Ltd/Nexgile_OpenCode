/**
 * SRC-13 (#916): what Slack sends us, `POST /api/v1/webhooks/slack`: somebody chose **Save to Specs** on a message, or a project in
 * the dialog that we then opened (https://docs.slack.dev/interactivity/handling-user-interaction).
 *
 * In this order: the headers and their time → the workspace that the message names → the connections to it, whose own signing secret
 * must have signed the message (401 without one; an audit entry at most once a minute) → 120 a minute for each → what it is.
 *
 * What a message may say, and what is done with it once it is asked for a project, is the same for every chat (../receive.ts).
 *
 * Slack waits three seconds for an answer, and a dialog can be opened for as long. So everything that the dialog needs is asked at
 * once, and the answer to a pick asks Slack for one thing only.
 */
import { SLACK_SHORTCUT, type SlackAnswer } from '@nexgile/platform-client'
import { ConnectionProblem } from '../../connections/kinds.ts'
import { openConnection } from '../../connections/service.ts'
import type { ConnectionSession } from '../../connections/session.ts'
import { credentialOf } from '../../connections/store.ts'
import { recordOf, textOf, type Json } from '../../connectors/connection-reader.ts'
import { connectionsTo, filesUrlOf, firstOffer, noteFailure, noteRefused, noteResult, saveAt, type ChatMessage, type Connected, type ThreadResult, type ThreadWebhookDeps } from '../receive.ts'
import type { DialogProblem } from '../words.ts'
import { isChannel, isClosed, isGone, SLACK, slackAsk, slackChannel, slackUser, threadIdOf, threadKey, type SlackAsk, type SlackUser } from './calls.ts'
import { pickedIn, problemDialog, projectDialog, savedDialog } from './dialog.ts'
import { headerProblem, isSignedWith } from './signature.ts'

/** Of the three seconds that Slack waits. */
const CALL_MS = 2_000
const ALL_MS = 2_800

export interface SlackMessage extends ChatMessage {
  time: string | null
  signature: string | null
}

export async function receiveSlack(deps: ThreadWebhookDeps, message: SlackMessage): Promise<{ refused: boolean; answer: SlackAnswer }> {
  const done = async (result: ThreadResult, more: { at?: Connected | undefined; reason?: string; answer?: SlackAnswer } = {}) => {
    await noteResult(deps, message.log, SLACK, result, more)
    return { refused: result === 'refused', answer: more.answer ?? {} }
  }
  const wrong = headerProblem(message.time, message.signature, deps.now())
  if (wrong) return done('refused', { reason: wrong })
  const payload = payloadOf(message.body)
  const workspaceId = textOf(recordOf(payload?.team).id)
  if (!payload || !workspaceId) return done('refused', { reason: 'not_ours' })
  const connected = await connectionsTo(deps.db, SLACK, workspaceId)
  const signed: Connected[] = []
  for (const at of connected) if (await isFrom(deps, at, message)) signed.push(at)
  const [first] = signed
  if (!first) {
    await noteRefused(deps, message, SLACK, connected)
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
    await noteFailure(deps, message.log, first, err)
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

async function isFrom(deps: ThreadWebhookDeps, at: Connected, message: SlackMessage): Promise<boolean> {
  const stored = await deps.db.withOrg(at.orgId, (tx) => credentialOf(tx, deps.connections.decryptForOrg, at.id), { name: 'knowledge.threads.secret' })
  const secret = stored && 'token' in stored.credential ? stored.credential.signingSecret : undefined
  return secret !== undefined && isSignedWith(secret, message.time!, message.signature!, message.body)
}

const askThrough = (session: ConnectionSession, signal: AbortSignal): SlackAsk => slackAsk((path, init) => session.request(path, init), signal, { timeoutMs: CALL_MS })

/** Why this person is nobody who can save a thread; null when they may be one. */
const strangerIs = (user: SlackUser | null): Extract<DialogProblem, 'other_workspace' | 'no_address'> | null => (!user?.isOurs || user.isProgram ? 'other_workspace' : user.address ? null : 'no_address')

async function askForProject(deps: ThreadWebhookDeps, signed: readonly Connected[], payload: Json, workspaceId: string, signal: AbortSignal): Promise<{ result: ThreadResult; at: Connected }> {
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
  const on = running.filter((c) => deps.enabled(c.orgId, SLACK))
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
  const found = await firstOffer(deps, on, SLACK, user!.address!)
  if (typeof found === 'string') return no(found)
  await show(projectDialog(found.offer, { connectionId: found.at.id, channel: id.channel, ts: id.ts, url: link }))
  return { result: 'asked', at: found.at }
}

/** An address in Slack, and no other. */
function linkOf(value: unknown): string | null {
  const url = typeof value === 'string' && value.length <= 2048 ? URL.parse(value) : null
  return url?.protocol === 'https:' && /(?:^|\.)slack\.com$/.test(url.hostname) ? url.href : null
}

async function save(deps: ThreadWebhookDeps, signed: readonly Connected[], payload: Json, view: Json, workspaceId: string, signal: AbortSignal): Promise<{ result: ThreadResult; at: Connected; dialog: Json }> {
  const picked = pickedIn(view)
  const at = signed.find((c) => c.id === picked?.carried.connectionId)
  const no = (result: DialogProblem) => ({ result, at: at ?? signed[0]!, dialog: problemDialog(result) })
  if (!at || !picked) return no('connection_gone')
  if (at.paused) return no('connection_paused')
  if (!deps.enabled(at.orgId, SLACK)) return no('switched_off')
  const id = threadIdOf(picked.carried.channel, picked.carried.ts)
  if (!id) return no('thread_gone')
  const user = await slackUser(askThrough(await openConnection(deps.connections, at.orgId, at.id, signal), signal), workspaceId, textOf(recordOf(payload.user).id) ?? '')
  const stranger = strangerIs(user)
  if (stranger) return no(stranger)
  const saved = await saveAt(deps, at, { kind: SLACK, projectId: picked.projectId, address: user!.address!, externalId: threadKey(id), url: linkOf(picked.carried.url) })
  if ('refused' in saved) return no(saved.refused)
  return { result: saved.again ? 'again' : 'saved', at, dialog: savedDialog(saved, filesUrlOf(deps, at, saved.project)) }
}
