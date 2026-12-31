/**
 * SRC-13 (#916): what Microsoft Teams sends us, `POST /api/v1/webhooks/teams`: somebody chose **Save to Specs** on a message, or a
 * project in the dialog that we answered with
 * (https://learn.microsoft.com/en-us/microsoftteams/platform/messaging-extensions/how-to/action-commands/create-task-module).
 *
 * In this order: the token, which has to be Microsoft's (token.ts; 401 without one, and an audit entry at most once a minute) → the
 * connection of the app that the token is for, in the tenant that the message names → 120 a minute for each → what it is.
 *
 * What a message may say, and what is done with it once it is asked for a project, is the same for every chat (../receive.ts). Teams
 * gives back what the dialog carried, and whoever uses it could change that. So the person is looked up **in the channel of the
 * thread** each time: nobody saves a thread that they do not see.
 *
 * Teams waits five seconds for an answer, and asks twice again when none comes.
 */
import { TEAMS_COMMAND, type TeamsAnswer } from '@nexgile/platform-client'
import { openConnection } from '../../connections/service.ts'
import type { ConnectionSession } from '../../connections/session.ts'
import { recordOf, textOf, type Json } from '../../connectors/connection-reader.ts'
import { connectionsTo, filesUrlOf, firstOffer, noteFailure, noteRefused, noteResult, saveAt, type ChatMessage, type Connected, type ThreadResult, type ThreadWebhookDeps } from '../receive.ts'
import type { DialogProblem } from '../words.ts'
import { channelMember, firstMessage, groupOf, isClosed, isGone, TEAMS, teamsAsk, threadIdOf, threadKey, type TeamsAsk, type TeamsMember, type TeamsThreadId } from './calls.ts'
import { pickedIn, problemDialog, projectDialog, savedDialog } from './dialog.ts'
import { appOfToken, KeysUnread, TEAMS_CHANNEL, type BotKeys } from './token.ts'

/** Of the five seconds that Teams waits. */
const CALL_MS = 3_000
const ALL_MS = 4_500
const GUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i

export interface TeamsWebhookDeps extends ThreadWebhookDeps {
  keys: BotKeys
}
export interface TeamsMessage extends ChatMessage {
  authorization: string | null
}

export async function receiveTeams(deps: TeamsWebhookDeps, message: TeamsMessage): Promise<{ refused: boolean; answer: TeamsAnswer }> {
  const done = async (result: ThreadResult, more: { at?: Connected | undefined; reason?: string; answer?: TeamsAnswer } = {}) => {
    await noteResult(deps, message.log, TEAMS, result, more)
    return { refused: result === 'refused', answer: more.answer ?? {} }
  }
  const activity = activityOf(message.body)
  const tenantId = textOf(recordOf(recordOf(activity?.channelData).tenant).id)?.toLowerCase()
  if (!activity || activity.channelId !== TEAMS_CHANNEL || !tenantId || !GUID.test(tenantId)) return done('refused', { reason: 'not_ours' })
  const serviceUrl = textOf(activity.serviceUrl)
  const app = await appOfToken(message.authorization, serviceUrl, deps.keys, deps.now()).catch((err: unknown) => {
    if (err instanceof KeysUnread) return { problem: 'keys_unread' as const }
    throw err
  })
  if ('problem' in app) {
    if (app.problem === 'invalid') await noteRefused(deps, message, TEAMS, await connectionsTo(deps.db, TEAMS, tenantId))
    return done('refused', { reason: app.problem })
  }
  const connected = (await connectionsTo(deps.db, TEAMS, tenantId)).filter((c) => c.clientId === app.clientId)
  const [first] = connected
  if (!first) return done('refused', { reason: 'unknown' })
  if (await message.overLimit(first.id)) return done('dropped', { at: first })

  const value = recordOf(activity.value)
  const isOurs = activity.type === 'invoke' && value.commandId === TEAMS_COMMAND
  if (!isOurs || (activity.name !== 'composeExtension/fetchTask' && activity.name !== 'composeExtension/submitAction')) return done('ignored', { at: first })
  const signal = AbortSignal.timeout(ALL_MS)
  try {
    const { result, at, answer } = activity.name === 'composeExtension/fetchTask' ? await askForProject(deps, connected, activity, tenantId, signal) : await save(deps, connected, activity, tenantId, signal)
    return done(result, { at, answer })
  } catch (err) {
    await noteFailure(deps, message.log, first, err)
    return done('failed', { at: first, answer: problemDialog('failed') })
  }
}

function activityOf(body: Uint8Array): Json | null {
  try {
    return recordOf(JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(body)))
  } catch {
    return null
  }
}

interface Answered {
  result: ThreadResult
  at: Connected
  answer: TeamsAnswer
}

const askThrough = (session: ConnectionSession, signal: AbortSignal): TeamsAsk => teamsAsk((path, init) => session.request(path, init), signal, { timeoutMs: CALL_MS })

/** The person as a member of the thread's channel, or why they are nobody who can save it. */
async function senderIn(ask: TeamsAsk, activity: Json, id: TeamsThreadId, tenantId: string): Promise<TeamsMember & { address: string } | Extract<DialogProblem, 'other_workspace' | 'no_address' | 'not_in_channel'>> {
  try {
    const member = await channelMember(ask, id, tenantId, textOf(recordOf(activity.from).aadObjectId) ?? '')
    if (!member?.isOurs) return 'other_workspace'
    return member.address ? { ...member, address: member.address } : 'no_address'
  } catch (err) {
    if (isClosed(err) || isGone(err)) return 'not_in_channel'
    throw err
  }
}

async function askForProject(deps: TeamsWebhookDeps, connected: readonly Connected[], activity: Json, tenantId: string, signal: AbortSignal): Promise<Answered> {
  const running = connected.filter((c) => !c.paused)
  const first = running[0] ?? connected[0]!
  const no = (result: DialogProblem): Answered => ({ result, at: first, answer: problemDialog(result) })
  if (running.length === 0) return no('connection_paused')
  const on = running.filter((c) => deps.enabled(c.orgId, TEAMS))
  if (on.length === 0) return no('switched_off')
  const [{ team, channel }, conversation] = [recordOf(activity.channelData), recordOf(activity.conversation)]
  const channelId = textOf(recordOf(channel).id)
  if (!channelId || !textOf(recordOf(team).id) || (conversation.conversationType !== undefined && conversation.conversationType !== 'channel')) return no('direct_message')
  const about = recordOf(recordOf(activity.value).messagePayload)
  // the first message of the thread: the one that this one answers, or itself
  const messageId = textOf(about.replyToId) ?? textOf(about.id)
  const ask = askThrough(await openConnection(deps.connections, on[0]!.orgId, on[0]!.id, signal), signal)
  const group = await groupOf(ask, recordOf(team), textOf(activity.serviceUrl) ?? '').catch((err: unknown) => {
    if (isClosed(err) || isGone(err)) return null
    throw err
  })
  if (!group) return no('not_in_channel')
  const id = threadIdOf(group, channelId, messageId)
  if (!id) return no('thread_gone')
  const [sender, opened] = await Promise.all([
    senderIn(ask, activity, id, tenantId),
    firstMessage(ask, id).then(
      (message) => ({ url: linkOf(message.webUrl) }),
      (err: unknown) => {
        if (isGone(err)) return 'thread_gone' as const
        if (isClosed(err)) return 'not_in_channel' as const
        throw err
      },
    ),
  ])
  if (typeof sender === 'string') return no(sender)
  if (typeof opened === 'string') return no(opened)
  const found = await firstOffer(deps, on, TEAMS, sender.address)
  if (typeof found === 'string') return no(found)
  return { result: 'asked', at: found.at, answer: projectDialog(found.offer, { connectionId: found.at.id, id, url: opened.url ?? linkOf(about.linkToMessage) }) }
}

/** An address in Teams, and no other. */
function linkOf(value: unknown): string | null {
  const url = typeof value === 'string' && value.length <= 2048 ? URL.parse(value) : null
  return url?.protocol === 'https:' && (url.host === 'teams.microsoft.com' || url.host === 'teams.cloud.microsoft') ? url.href : null
}

async function save(deps: TeamsWebhookDeps, connected: readonly Connected[], activity: Json, tenantId: string, signal: AbortSignal): Promise<Answered> {
  const picked = pickedIn(recordOf(recordOf(activity.value).data))
  const at = connected.find((c) => c.id === picked?.carried.connectionId)
  const no = (result: DialogProblem): Answered => ({ result, at: at ?? connected[0]!, answer: problemDialog(result) })
  if (!at || !picked) return no('connection_gone')
  if (at.paused) return no('connection_paused')
  if (!deps.enabled(at.orgId, TEAMS)) return no('switched_off')
  const { id, url } = picked.carried
  const sender = await senderIn(askThrough(await openConnection(deps.connections, at.orgId, at.id, signal), signal), activity, id, tenantId)
  if (typeof sender === 'string') return no(sender)
  const saved = await saveAt(deps, at, { kind: TEAMS, projectId: picked.projectId, address: sender.address, externalId: threadKey(id), url: linkOf(url) })
  if ('refused' in saved) return no(saved.refused)
  return { result: saved.again ? 'again' : 'saved', at, answer: savedDialog(saved, filesUrlOf(deps, at, saved.project)) }
}
