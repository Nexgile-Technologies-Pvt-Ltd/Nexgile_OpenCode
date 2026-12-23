/**
 * SRC-13 (#916): what we ask Microsoft for: a thread in a channel of a team, the channel's name and its members, all at Microsoft
 * Graph, and once for each message from Teams which team in Graph it is about, at Microsoft's Bot Connector.
 *
 * The app has its rights in each team that somebody added it to, and in a private or shared channel only when it was added to that one
 * too (https://learn.microsoft.com/en-us/microsoftteams/platform/graph-api/rsc/resource-specific-consent). So a 403 is about the channel, and
 * not about the connection: `TeamsNo`, for the caller to read.
 *
 * `/teams/{team}/channels/{channel}`, its `/allMembers`, `/messages/{id}` and `/messages/{id}/replies`
 * (https://learn.microsoft.com/en-us/graph/api/resources/chatmessage).
 */
import type { SafeResponse } from '../../../http/safe-fetch.ts'
import { BOT_CONNECTOR_HOST } from '../../connections/kinds.ts'
import type { SessionRequest } from '../../connections/session.ts'
import { listOf, momentOf, recordOf, textOf, type Json } from '../../connectors/connection-reader.ts'
import { GRAPH } from '../../connectors/graph-calls.ts'

export const TEAMS = 'teams'

/** Microsoft did not answer for a reason that is about the channel or the message, and not about the connection. */
export class TeamsNo extends Error {
  override readonly name = 'TeamsNo'
  constructor(readonly status: number) {
    super('Microsoft answered no')
  }
}
/** The message, its channel or the team is there no more. */
export const isGone = (err: unknown): boolean => err instanceof TeamsNo && err.status === 404
/** The app was not added there, or was taken away. */
export const isClosed = (err: unknown): boolean => err instanceof TeamsNo && err.status === 403

type Request = (path: string, init: SessionRequest & { signal: AbortSignal }) => Promise<SafeResponse>
export type TeamsAsk = (address: string, more?: Pick<SessionRequest, 'signedFor'>) => Promise<Json>

export const teamsAsk =
  (request: Request, signal: AbortSignal, more: Pick<SessionRequest, 'timeoutMs' | 'maxBytes'> = {}): TeamsAsk =>
  async (address, how = {}) => {
    const res = await request(address, { signal, ...more, ...how })
    if (res.status !== 200) throw new TeamsNo(res.status)
    try {
      return recordOf(res.json())
    } catch {
      throw new TeamsNo(0)
    }
  }

const seg = (value: string) => encodeURIComponent(value)

// ── ids ──────────────────────────────────────────────────────────────────────

/** A channel of a team, and the first message of a thread in it. `team`: its id in Graph. */
export interface TeamsThreadId {
  team: string
  channel: string
  message: string
}
const GUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i
/** A channel, and as well a chat: what the message came from tells the two apart. */
const CONVERSATION = /^19:[\w.=-]{1,200}@thread\.[a-z0-9]{1,20}$/i
const MESSAGE = /^\d{10,20}$/
export const threadKey = ({ team, channel, message }: TeamsThreadId): string => `${team}/${channel}/${message}`
export function threadIdOf(team: unknown, channel: unknown, message: unknown): TeamsThreadId | null {
  return typeof team === 'string' && GUID.test(team) && typeof channel === 'string' && CONVERSATION.test(channel) && typeof message === 'string' && MESSAGE.test(message) ? { team: team.toLowerCase(), channel, message } : null
}
export function readThreadKey(key: string): TeamsThreadId | null {
  const [team, channel, message, more] = key.split('/')
  return more === undefined ? threadIdOf(team, channel, message) : null
}
type Channel = Pick<TeamsThreadId, 'team' | 'channel'>
const channelPath = ({ team, channel }: Channel) => `/teams/${seg(team)}/channels/${seg(channel)}`

/**
 * The team's id in Graph. A message names the team by its own id in Teams, and does not always say the other one
 * (`aadGroupId`); then the Bot Connector is asked at the address that the message was sent from, which its token vouches for.
 */
export async function groupOf(ask: TeamsAsk, team: Json, serviceUrl: string): Promise<string | null> {
  const said = textOf(team.aadGroupId)
  if (said && GUID.test(said)) return said.toLowerCase()
  const [id, base] = [textOf(team.id), URL.parse(serviceUrl)]
  if (!id || !CONVERSATION.test(id) || base?.protocol !== 'https:' || base.host !== BOT_CONNECTOR_HOST) return null
  const found = textOf((await ask(`${base.origin}${base.pathname.replace(/\/+$/, '')}/v3/teams/${seg(id)}`, { signedFor: 'bot' })).aadGroupId)
  return found && GUID.test(found) ? found.toLowerCase() : null
}

// ── a channel ────────────────────────────────────────────────────────────────

export const channelNamePath = (at: Channel): string => `${channelPath(at)}?$select=displayName`

export interface TeamsMember {
  id: string
  name: string
  /** Of the tenant of the connection, and not of another company that the channel is shared with. */
  isOurs: boolean
  isGuest: boolean
  address: string | null
}

function memberOf(value: Json, tenantId: string): TeamsMember | null {
  const id = textOf(value.userId)
  if (!id || !GUID.test(id)) return null
  const roles = Array.isArray(value.roles) ? value.roles.map((r) => String(r).toLowerCase()) : []
  // whoever does not say of which company they are is of none
  return { id: id.toLowerCase(), name: textOf(value.displayName) ?? '', isOurs: textOf(value.tenantId)?.toLowerCase() === tenantId, isGuest: roles.includes('guest'), address: textOf(value.email) }
}

/** Everybody in the channel, also of a team that it is shared with; null: more than `max`. */
export async function channelMembers(ask: TeamsAsk, at: Channel, tenantId: string, max: number): Promise<TeamsMember[] | null> {
  const out = new Map<string, TeamsMember>()
  for await (const entries of pagesOf(ask, `${channelPath(at)}/allMembers`)) {
    for (const entry of entries) {
      const member = memberOf(entry, tenantId)
      if (member) out.set(member.id, member)
    }
    if (out.size > max) return null
  }
  return [...out.values()]
}

/** The person with this id in Entra ID, as a member of the channel; null when they are none. */
export async function channelMember(ask: TeamsAsk, at: Channel, tenantId: string, id: string): Promise<TeamsMember | null> {
  if (!GUID.test(id)) return null
  const filter = `(microsoft.graph.aadUserConversationMember/userId eq '${id}')`
  const { value } = await ask(`${channelPath(at)}/allMembers?$filter=${seg(filter)}`)
  return listOf(value).map((m) => memberOf(m, tenantId)).find((m) => m?.id === id.toLowerCase()) ?? null
}

/** Each page of a list. Only an address of Graph is followed, and none twice. */
async function* pagesOf(ask: TeamsAsk, first: string): AsyncGenerator<Json[]> {
  const seen = new Set<string>()
  for (let at: string | null = first; at !== null; ) {
    if (seen.has(at)) throw new TeamsNo(0)
    seen.add(at)
    const page: Json = await ask(at)
    yield listOf(page.value)
    at = textOf(page['@odata.nextLink'])
    if (at !== null && !at.startsWith(`${GRAPH}/`)) throw new TeamsNo(0)
  }
}

// ── a thread ─────────────────────────────────────────────────────────────────

/** Graph's most. */
const REPLIES_PER_PAGE = 50
/** Graph gives the newest answers first, so all are read to know the first ones. A thread with more is one that we do not read. */
const REPLIES_MAX = 10_000

const messagePath = (id: TeamsThreadId) => `${channelPath(id)}/messages/${seg(id.message)}`

/** A rule of the company against leaks hides it from everybody. */
const isBlocked = (message: Json): boolean => (textOf(recordOf(message.policyViolation).dlpAction) ?? '').toLowerCase().split(/[,\s]+/).includes('blockaccess')
/** Somebody wrote it, and it is there: neither taken back, nor a notice of Teams itself ("Mia was added to the team"). */
const isSaid = (message: Json): boolean => message.messageType === 'message' && message.deletedDateTime == null && !isBlocked(message) && textOf(message.id) !== null && momentOf(message.createdDateTime) !== null

export const firstMessage = (ask: TeamsAsk, id: TeamsThreadId): Promise<Json> => ask(messagePath(id))

/** The messages of a thread from its first on, at most `max`. The first one may be deleted while its answers stay. */
export async function threadMessages(ask: TeamsAsk, id: TeamsThreadId, max: number): Promise<{ messages: Json[]; cut: boolean; subject: string | null }> {
  const first = await firstMessage(ask, id)
  const byId = new Map<string, Json>()
  let read = 0
  for await (const entries of pagesOf(ask, `${messagePath(id)}/replies?$top=${REPLIES_PER_PAGE}`)) {
    for (const m of entries) if (isSaid(m)) byId.set(textOf(m.id)!, m)
    if ((read += entries.length) > REPLIES_MAX) throw new TeamsNo(0)
  }
  if (isSaid(first)) byId.set(textOf(first.id)!, first)
  const at = (m: Json) => momentOf(m.createdDateTime)!.getTime()
  const messages = [...byId.values()].sort((a, b) => at(a) - at(b))
  return { messages: messages.slice(0, max), cut: messages.length > max, subject: isSaid(first) ? textOf(first.subject) : null }
}
