/**
 * SRC-13 (#916): what we ask Slack for: a thread, who its people are, and a channel with its members.
 *
 * Slack answers 200 and says in the answer whether it worked. What is wrong with the token or the workspace is a problem of the
 * connection (`slackRefusal` in ../../connections/session.ts); what is about a channel, a thread or a dialog is a `SlackNo` with
 * Slack's own word, for the caller to read.
 *
 * Methods: conversations.replies, conversations.info, conversations.members, users.info, users.list, chat.getPermalink,
 * views.open (https://docs.slack.dev/reference/methods).
 */
import type { SafeResponse } from '../../../http/safe-fetch.ts'
import type { SessionRequest } from '../../connections/session.ts'
import { listOf, recordOf, textOf, type Json } from '../../connectors/connection-reader.ts'
import type { Thread, ThreadMessage, ThreadPerson } from '../render.ts'
import { mentionedIn, slackParts } from './text.ts'

export const SLACK = 'slack'

/** Slack did not do what was asked, for a reason that is about the thing and not about the connection. */
export class SlackNo extends Error {
  override readonly name = 'SlackNo'
  readonly word: string
  constructor(word: string) {
    super('Slack answered no')
    this.word = word.replace(/[^\w.-]/g, '_').slice(0, 60)
  }
}

/** The thread is there no more. */
const GONE = new Set(['thread_not_found', 'message_not_found'])
/** The app is not in the channel (any more), or there is no such channel: Slack does not tell the two apart. */
const CLOSED = new Set(['channel_not_found', 'not_in_channel', 'no_permission', 'not_authorized', 'method_not_supported_for_channel_type'])
export const isGone = (err: unknown): boolean => err instanceof SlackNo && GONE.has(err.word)
export const isClosed = (err: unknown): boolean => err instanceof SlackNo && CLOSED.has(err.word)

type Request = (path: string, init: SessionRequest & { signal: AbortSignal }) => Promise<SafeResponse>
export type SlackAsk = (method: string, params?: Readonly<Record<string, string | number | boolean>>, body?: object) => Promise<Json>

/** Calls through a connection: with `body` as JSON, otherwise with the parameters in the address. */
export const slackAsk =
  (request: Request, signal: AbortSignal, more: Pick<SessionRequest, 'timeoutMs' | 'maxBytes'> = {}): SlackAsk =>
  async (method, params = {}, body) => {
    const query = new URLSearchParams(Object.entries(params).map(([k, v]): [string, string] => [k, String(v)])).toString()
    const res = await request(`/${method}${query ? `?${query}` : ''}`, { signal, ...more, ...(body ? { method: 'POST' as const, headers: { 'content-type': 'application/json; charset=utf-8' }, body: JSON.stringify(body) } : {}) })
    let answer: Json
    try {
      answer = recordOf(res.json())
    } catch {
      answer = {}
    }
    if (answer.ok !== true) throw new SlackNo(textOf(answer.error) ?? `status_${res.status}`)
    return answer
  }

const cursorOf = (answer: Json): string | null => textOf(recordOf(answer.response_metadata).next_cursor)

// ── ids ──────────────────────────────────────────────────────────────────────

/** A channel, public or private, and the time of the first message of a thread in it, which is its id there. */
export interface SlackThreadId {
  channel: string
  ts: string
}
const CHANNEL = /^[CG][A-Z0-9]{2,30}$/
const MESSAGE = /^\d{10}\.\d{6}$/
export const isChannel = (id: string): boolean => CHANNEL.test(id)
export const threadKey = ({ channel, ts }: SlackThreadId): string => `${channel}/${ts}`
export function threadIdOf(channel: unknown, ts: unknown): SlackThreadId | null {
  return typeof channel === 'string' && CHANNEL.test(channel) && typeof ts === 'string' && MESSAGE.test(ts) ? { channel, ts } : null
}
export function readThreadKey(key: string): SlackThreadId | null {
  const [channel, ts, more] = key.split('/')
  return more === undefined ? threadIdOf(channel, ts) : null
}

// ── people ───────────────────────────────────────────────────────────────────

export interface SlackUser {
  id: string
  name: string
  /** An app, or Slack's own. */
  isProgram: boolean
  /** Of the workspace of the connection, and not of another one that shares a channel with it. */
  isOurs: boolean
  /** Neither a guest nor turned off. */
  isFull: boolean
  isActive: boolean
  /** The address that they confirmed there; null when Slack does not say one. */
  address: string | null
}

const SLACKBOT = 'USLACKBOT'
/** More people than this that nobody knows yet are read from the list of all. */
const ASKED_ONE_BY_ONE = 30
const USERS_PER_PAGE = 900
/** A larger workspace is not read to its end. */
const USER_PAGES = 100
const ASKED_AT_ONCE = 5

function userOf(value: Json, workspaceId: string): SlackUser | null {
  const id = textOf(value.id)
  if (!id) return null
  const profile = recordOf(value.profile)
  const enterprise = recordOf(value.enterprise_user)
  const teams = Array.isArray(enterprise.teams) ? enterprise.teams : []
  return {
    id,
    name: textOf(profile.real_name) ?? textOf(value.real_name) ?? textOf(profile.display_name) ?? textOf(value.name) ?? '',
    isProgram: value.is_bot === true || id === SLACKBOT,
    isOurs: value.is_stranger !== true && (textOf(value.team_id) === workspaceId || teams.includes(workspaceId)),
    isFull: value.is_restricted !== true && value.is_ultra_restricted !== true,
    isActive: value.deleted !== true,
    address: value.is_email_confirmed === false ? null : textOf(profile.email),
  }
}

/** Runs all, some at a time. */
async function eachOf<T>(items: readonly T[], run: (item: T) => Promise<void>): Promise<void> {
  let next = 0
  await Promise.all(
    Array.from({ length: Math.min(ASKED_AT_ONCE, items.length) }, async () => {
      while (next < items.length) await run(items[next++]!)
    }),
  )
}

/** Null: nobody there has this id. */
export async function slackUser(ask: SlackAsk, workspaceId: string, id: string): Promise<SlackUser | null> {
  try {
    return userOf(recordOf((await ask('users.info', { user: id })).user), workspaceId)
  } catch (err) {
    if (err instanceof SlackNo && (err.word === 'user_not_found' || err.word === 'user_not_visible')) return null
    throw err
  }
}

export async function slackUsers(ask: SlackAsk, workspaceId: string): Promise<SlackUser[]> {
  const out: SlackUser[] = []
  let cursor: string | null = null
  for (let page = 0; page === 0 || (cursor && page < USER_PAGES); page++) {
    const answer: Json = await ask('users.list', { limit: USERS_PER_PAGE, ...(cursor ? { cursor } : {}) })
    for (const member of listOf(answer.members)) {
      const user = userOf(member, workspaceId)
      if (user) out.push(user)
    }
    cursor = cursorOf(answer)
  }
  return out
}

/** These people; of many the whole list is read, and only who is not in it is asked for by name (people of another company). */
export async function slackPeople(ask: SlackAsk, workspaceId: string, ids: readonly string[]): Promise<Map<string, SlackUser>> {
  const wanted = new Set(ids)
  const found = new Map<string, SlackUser>()
  if (wanted.size > ASKED_ONE_BY_ONE) for (const user of await slackUsers(ask, workspaceId)) if (wanted.has(user.id)) found.set(user.id, user)
  await eachOf([...wanted].filter((id) => !found.has(id)), async (id) => {
    const user = await slackUser(ask, workspaceId, id)
    if (user) found.set(id, user)
  })
  return found
}

/** What people are called, for an hour: a thread is read many times, and each has the same few people. Never an address. */
const NAMES_KEPT_MS = 60 * 60_000
const NAMES_OF_CONNECTIONS = 200
const names = new Map<string, { until: number; people: Map<string, ThreadPerson> }>()

export async function namesOf(ask: SlackAsk, of: { connectionId: string; workspaceId: string; now: number }, ids: readonly string[]): Promise<ReadonlyMap<string, ThreadPerson>> {
  let known = names.get(of.connectionId)
  if (!known || known.until <= of.now) {
    names.delete(of.connectionId)
    if (names.size >= NAMES_OF_CONNECTIONS) names.delete(names.keys().next().value!)
    known = { until: of.now + NAMES_KEPT_MS, people: new Map() }
    names.set(of.connectionId, known)
  }
  const { people } = known
  const missing = ids.filter((id) => !people.has(id))
  if (missing.length > 0) for (const [id, user] of await slackPeople(ask, of.workspaceId, missing)) people.set(id, { key: id, name: user.name, isProgram: user.isProgram })
  return people
}
/** For tests: names are asked for again. */
export const forgetNames = (): void => names.clear()

// ── a channel ────────────────────────────────────────────────────────────────

export interface SlackChannel {
  id: string
  name: string | null
  isPrivate: boolean
}

/** Null for what is no channel: a message between people. */
export async function slackChannel(ask: SlackAsk, id: string): Promise<SlackChannel | null> {
  const channel = recordOf((await ask('conversations.info', { channel: id })).channel)
  if (channel.is_im === true || channel.is_mpim === true) return null
  // whatever does not say that it is public is not
  return { id, name: textOf(channel.name), isPrivate: channel.is_private !== false }
}

const MEMBERS_PER_PAGE = 900

/** The ids of all who are in the channel; null: more than `max`. */
export async function channelMembers(ask: SlackAsk, id: string, max: number): Promise<string[] | null> {
  const out: string[] = []
  let cursor: string | null = null
  do {
    const answer: Json = await ask('conversations.members', { channel: id, limit: MEMBERS_PER_PAGE, ...(cursor ? { cursor } : {}) })
    if (Array.isArray(answer.members)) out.push(...answer.members.filter((m): m is string => typeof m === 'string'))
    if (out.length > max) return null
    cursor = cursorOf(answer)
  } while (cursor)
  return out
}

// ── a thread ─────────────────────────────────────────────────────────────────

const MESSAGES_PER_PAGE = 200

/** The messages of a thread from its first on, at most `max`. A message that was deleted and has answers stands there as such: it is left out. */
export async function threadMessages(ask: SlackAsk, { channel, ts }: SlackThreadId, max: number): Promise<{ messages: Json[]; cut: boolean }> {
  const byTs = new Map<string, Json>()
  let cursor: string | null = null
  do {
    const answer: Json = await ask('conversations.replies', { channel, ts, limit: MESSAGES_PER_PAGE, ...(cursor ? { cursor } : {}) })
    // Slack gives the first message with every page
    for (const m of listOf(answer.messages)) if (m.subtype !== 'tombstone' && m.hidden !== true && typeof m.ts === 'string' && MESSAGE.test(m.ts)) byTs.set(m.ts, m)
    cursor = cursorOf(answer)
  } while (cursor && byTs.size <= max)
  const messages = [...byTs.values()].sort((a, b) => Number(a.ts) - Number(b.ts))
  return { messages: messages.slice(0, max), cut: messages.length > max }
}

/** What a message says: of a program without a text of its own, what it attached. */
function wordsOf(message: Json): string {
  const text = textOf(message.text)
  if (text) return text
  return listOf(message.attachments).map((a) => textOf(a.text) ?? textOf(a.fallback) ?? '').filter(Boolean).join('\n\n')
}

const byOf = (message: Json, people: ReadonlyMap<string, ThreadPerson>): ThreadPerson => {
  const user = textOf(message.user)
  const known = user ? people.get(user) : undefined
  if (known) return known
  const program = textOf(message.username) ?? textOf(recordOf(message.bot_profile).name)
  const bot = textOf(message.bot_id)
  return program || bot ? { key: bot ?? `program:${program}`, name: program ?? '', isProgram: true } : { key: user ?? 'nobody', name: '' }
}

/** Everybody whose name the text of these messages needs. */
export const peopleIn = (messages: readonly Json[]): string[] => [...new Set(messages.flatMap((m) => [...(textOf(m.user) ? [textOf(m.user)!] : []), ...mentionedIn(wordsOf(m))]))]

export function asThread(of: { url: string | null; channel: string | null }, read: { messages: readonly Json[]; cut: boolean }, people: ReadonlyMap<string, ThreadPerson>): Thread {
  const personOf = (id: string): ThreadPerson => people.get(id) ?? { key: id, name: '' }
  return {
    app: 'Slack',
    channel: of.channel,
    url: of.url,
    cut: read.cut,
    messages: read.messages.map((m): ThreadMessage => {
      const files = listOf(m.files).filter((f) => f.mode !== 'tombstone').map((f) => textOf(f.title) ?? textOf(f.name) ?? 'a file')
      return { at: new Date(Number(m.ts) * 1000), by: byOf(m, people), parts: slackParts(wordsOf(m), personOf), ...(files.length > 0 ? { files } : {}) }
    }),
  }
}
