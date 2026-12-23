/**
 * Microsoft Teams for tests and the local stack (SRC-13, #916), in the made-up Microsoft tenant of `fake-graph.ts`: the parts of Graph
 * that are about teams, Microsoft's Bot Connector, and what Teams sends to an app, as learn.microsoft.com documents them, read on
 * 23 December 2026. Give it to `serveSources` **before** the Graph that it belongs to: both answer for one host.
 *
 * | Address | |
 * |---|---|
 * | `graph.microsoft.com/v1.0/teams/{team}/channels/{channel}` | its name; `/allMembers`, `/messages/{id}`, `/messages/{id}/replies` |
 * | `smba.trafficmanager.net/…/v3/teams/{id}` | a team, with its id in Graph |
 * | `login.botframework.com/v1/.well-known/…` | the keys that sign what Teams sends |
 *
 * - **Rights** are given in each team that the app is added to, and in a private or shared channel only when it was added to that one
 *   too. No token names them.
 * - **Messages** are as people write them: changed, deleted (they stay, without their words), with files and mentions. The newest
 *   answers come first, 50 at most in a page.
 * - **What Teams sends** is signed with a token of the Bot Connector (`action`, `submit`). Nothing here calls anything: the test sends it.
 * - **What the product answers** is looked at as Teams would show it (`shown`): a card that Teams refuses is an error.
 *
 * What Microsoft's pages leave open is marked `Not documented` where it is decided here.
 */
import { createHash, generateKeyPairSync, sign, type KeyObject } from 'node:crypto'
import { BOT_CONNECTOR_AUDIENCE, graphError, guidOf, type FakeGraph, type FakePerson } from './fake-graph.ts'
import { countOf, pageOf, type SourceAnswer, type SourceFake, type SourceRequest } from './source-server.ts'

export const TEAMS_CONNECTOR_HOST = 'smba.trafficmanager.net'
export const TEAMS_LOGIN_HOST = 'login.botframework.com'
/** The rights that the app asks for in each team (docs/specs/connect-teams.md). */
export const TEAMS_RIGHTS = ['ChannelMessage.Read.Group', 'ChannelMember.Read.Group', 'ChannelSettings.Read.Group'] as const

const GRAPH_HOST = 'graph.microsoft.com'
const GRAPH = `https://${GRAPH_HOST}/v1.0`
const SERVICE_URL = `https://${TEAMS_CONNECTOR_HOST}/emea/`
const REPLIES_MOST = 50
/** Not documented: how many answers a page has when nobody says. */
const REPLIES_USUAL = 20
/** "Total size of a card": https://learn.microsoft.com/en-us/microsoftteams/limits-specifications-teams */
const CARD_MAX_BYTES = 28 * 1024

type Json = Record<string, any>

/** Another program that writes, such as one for tickets. */
export interface FakeTeamsProgram {
  program: string
}
type Writer = FakePerson | FakeTeamsProgram

export interface WriteOptions {
  /** The first message of the thread that it answers. */
  thread?: string
  subject?: string
  /** Names of files that are attached. */
  files?: readonly string[]
  /** Who `<at id="0">` and the next are. */
  mentions?: ReadonlyArray<FakePerson | { team: string }>
  /** As text and not as HTML. */
  plain?: boolean
  more?: Json
}
export interface FakeTeamsChannel {
  readonly id: string
  readonly team: FakeTeam
  name: string
  /** Writes a message; answers its id. */
  post(by: Writer, words: string, options?: WriteOptions): string
  edit(id: string, words: string): void
  delete(id: string): void
  /** Of a private or shared channel, which has members of its own. */
  join(...people: FakePerson[]): void
  leave(...people: FakePerson[]): void
  /** The same for an app. */
  addApp(clientId: string): void
  removeApp(clientId: string): void
  remove(): void
}
export interface FakeTeam {
  /** Its id in Graph. */
  readonly id: string
  /** Its id in Teams, which is the one of its first channel. */
  readonly threadId: string
  readonly name: string
  join(...people: FakePerson[]): void
  leave(...people: FakePerson[]): void
  /** `rights`: those that its owner agreed to. */
  addApp(clientId: string, rights?: readonly string[]): void
  removeApp(clientId: string): void
  channel(name: string, options?: { kind?: 'standard' | 'private' | 'shared'; members?: readonly FakePerson[]; apps?: readonly string[] }): FakeTeamsChannel
  remove(): void
}

/** What Teams sends to an app. */
export interface TeamsPost {
  body: string
  headers: Record<string, string>
}
/** What is different in a token. */
export interface TokenOptions {
  aud?: string
  iss?: string
  serviceurl?: string | null
  /** Milliseconds. */
  at?: number
  key?: 'teams' | 'other_channel' | 'nobody'
  /** The name of the key, when it is not the one that signed. */
  kid?: string | null
}
/** What a person sees after the product answered. */
export interface TeamsShown {
  words: string
  projects: Array<{ title: string; value: string }>
  /** The project that is chosen before the person chose one. */
  chosen: string | null
  buttons: string[]
  /** Where a button leads to. */
  link: string | null
}

export interface FakeTeams extends SourceFake {
  readonly tenantId: string
  readonly serviceUrl: string
  team(name: string, members: readonly FakePerson[], options?: { owner?: FakePerson }): FakeTeam
  /** Somebody of another company, whose team shares a channel. */
  stranger(name: string, email: string): FakePerson
  /** Somebody chooses the app's action on a message. */
  action(clientId: string, by: FakePerson, channel: FakeTeamsChannel, id: string, more?: Json): TeamsPost
  /** The same in a chat, which is no channel. */
  actionInChat(clientId: string, by: FakePerson): TeamsPost
  /** Somebody picks a project in the dialog that the product answered `post` with, and presses its button; `data`: what they changed in what it carries. */
  submit(post: TeamsPost, answer: unknown, project: string, data?: Json): TeamsPost
  /** What Teams would send with this activity, for the app; `token`: what is different in its token. */
  signed(activity: Json, clientId: string, token?: TokenOptions): TeamsPost
  /** What Teams shows of an answer; throws where it would show an error. */
  shown(answer: unknown): TeamsShown
  /** Whether a message names the team by its id in Graph too. The documented examples do not. */
  tellsGroup: boolean
  /** Whether Graph says what the people are called who wrote, or are mentioned. */
  tellsNames: boolean
  /** New keys take the place of those that were there. */
  changeKeys(): void
  /** Addresses of members that Graph leaves out, by their id. */
  readonly withoutAddress: Set<string>
}

interface Message {
  id: string
  thread: string
  by: Writer
  words: string
  subject: string | null
  files: readonly string[]
  mentions: ReadonlyArray<FakePerson | { team: string }>
  plain: boolean
  at: number
  editedAt: number | null
  deletedAt: number | null
  more: Json
}
interface Channel {
  id: string
  name: string
  kind: 'standard' | 'private' | 'shared'
  /** Null: everybody in the team. */
  members: Map<string, FakePerson> | null
  apps: Set<string>
  messages: Map<string, Message>
  team: Team
  face: FakeTeamsChannel
}
interface Team {
  id: string
  threadId: string
  name: string
  owner: string | null
  members: Map<string, FakePerson>
  apps: Map<string, readonly string[]>
  channels: Map<string, Channel>
  face: FakeTeam
}
interface Key {
  kid: string
  privateKey: KeyObject
  jwk: Json
  endorsements: string[]
}

const b64 = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url')
const isoMs = (at: number) => new Date(at).toISOString()
const hex = (text: string) => createHash('sha256').update(text).digest('hex').slice(0, 32)

function newKey(name: string, endorsements: string[]): Key {
  const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 })
  const jwk = publicKey.export({ format: 'jwk' }) as Json
  const kid = createHash('sha1').update(`${name}${jwk.n}`).digest('base64url')
  return { kid, privateKey, jwk: { kty: 'RSA', use: 'sig', kid, x5t: kid, n: jwk.n, e: jwk.e, x5c: ['made-up'], endorsements }, endorsements }
}

export function createFakeTeams(graph: FakeGraph, options: { now?: () => number } = {}): FakeTeams {
  const now = options.now ?? Date.now
  const { tenantId } = graph
  const strangers = new Map<string, FakePerson>()
  const teams = new Map<string, Team>()
  const channels = new Map<string, Channel>()
  const withoutAddress = new Set<string>()
  let made = 0
  let lastId = 0
  let keys = { teams: newKey('teams', ['msteams', 'skype']), other_channel: newKey('other', ['webchat', 'directline']), nobody: newKey('nobody', ['msteams']) }

  const tenantOf = (p: FakePerson) => (strangers.has(p.id) ? guidOf('tenant:another') : tenantId)

  // ── what people do in it ───────────────────────────────────────────────────

  function makeChannel(team: Team, name: string, kind: Channel['kind'], members: readonly FakePerson[], apps: readonly string[]): Channel {
    const id = `19:${hex(`channel:${team.id}:${++made}`)}@thread.tacv2`
    const own = kind === 'standard' ? null : new Map(members.map((p) => [p.id, p]))
    const channel = { id, name, kind, members: own, apps: new Set(apps.map((a) => a.toLowerCase())), messages: new Map(), team } as unknown as Channel
    channel.face = {
      id,
      team: team.face,
      get name() {
        return channel.name
      },
      set name(to) {
        channel.name = to
      },
      post(by, words, { thread, subject, files = [], mentions = [], plain = false, more = {} } = {}) {
        // the time of a message is its id, and no two have the same
        const at = Math.max(now(), lastId + 1)
        lastId = at
        channel.messages.set(String(at), { id: String(at), thread: thread ?? String(at), by, words, subject: subject ?? null, files, mentions, plain, at, editedAt: null, deletedAt: null, more })
        return String(at)
      },
      edit(id, words) {
        Object.assign(channel.messages.get(id)!, { words, editedAt: now() })
      },
      delete(id) {
        channel.messages.get(id)!.deletedAt = now()
      },
      join: (...people) => people.forEach((p) => (channel.members ?? team.members).set(p.id, p)),
      leave: (...people) => people.forEach((p) => (channel.members ?? team.members).delete(p.id)),
      addApp: (clientId) => void channel.apps.add(clientId.toLowerCase()),
      removeApp: (clientId) => void channel.apps.delete(clientId.toLowerCase()),
      remove() {
        team.channels.delete(id)
        channels.delete(id)
      },
    }
    team.channels.set(id, channel)
    channels.set(id, channel)
    return channel
  }

  function makeTeam(name: string, members: readonly FakePerson[], owner: FakePerson | undefined): FakeTeam {
    const team = { id: guidOf(`team:${name}:${++made}`), threadId: '', name, owner: owner?.id ?? null, members: new Map([...(owner ? [owner] : []), ...members].map((p) => [p.id, p])), apps: new Map(), channels: new Map() } as unknown as Team
    team.face = {
      id: team.id,
      get threadId() {
        return team.threadId
      },
      name,
      join: (...people) => people.forEach((p) => team.members.set(p.id, p)),
      leave: (...people) => people.forEach((p) => team.members.delete(p.id)),
      addApp: (clientId, rights = TEAMS_RIGHTS) => void team.apps.set(clientId.toLowerCase(), rights),
      removeApp: (clientId) => void team.apps.delete(clientId.toLowerCase()),
      channel: (channelName, { kind = 'standard', members: own = [], apps = [] } = {}) => makeChannel(team, channelName, kind, own, apps).face,
      remove() {
        for (const id of team.channels.keys()) channels.delete(id)
        teams.delete(team.id)
      },
    }
    teams.set(team.id, team)
    team.threadId = makeChannel(team, 'General', 'standard', [], []).id
    return team.face
  }

  // ── Graph ──────────────────────────────────────────────────────────────────

  const missing = () => graphError(404, 'NotFound', 'Not found.', now())
  const forbidden = (needed: string) => graphError(403, 'Forbidden', `Missing role permissions on the request. API requires one of '${needed}'.`, now())
  const at = (channel: Channel) => `${GRAPH}/$metadata#teams('${channel.team.id}')/channels('${encodeURIComponent(channel.id)}')`

  const identityOf = (p: FakePerson) => ({ '@odata.type': '#microsoft.graph.teamworkUserIdentity', id: p.id, displayName: fake.tellsNames ? p.name : null, userIdentityType: 'aadUser', tenantId: tenantOf(p) })
  const programOf = (name: string) => ({ '@odata.type': '#microsoft.graph.teamworkApplicationIdentity', id: guidOf(`program:${name}`), displayName: name, applicationIdentityType: 'bot' })

  /** The link of a message as Teams gives it. */
  const linkOf = (channel: Channel, m: Message) => `https://teams.microsoft.com/l/message/${encodeURIComponent(channel.id)}/${m.id}?groupId=${channel.team.id}&tenantId=${tenantId}&createdTime=${m.id}&parentMessageId=${m.thread}`

  function messageJson(channel: Channel, m: Message): Json {
    const gone = m.deletedAt !== null
    return {
      id: m.id, replyToId: m.thread === m.id ? null : m.thread, etag: String(m.deletedAt ?? m.editedAt ?? m.at), messageType: 'message', createdDateTime: isoMs(m.at), lastModifiedDateTime: isoMs(m.deletedAt ?? m.editedAt ?? m.at),
      lastEditedDateTime: m.editedAt === null ? null : isoMs(m.editedAt), deletedDateTime: gone ? isoMs(m.deletedAt!) : null, subject: gone ? null : m.subject, summary: null, chatId: null, importance: 'normal', locale: 'en-us', webUrl: linkOf(channel, m),
      policyViolation: null, eventDetail: null,
      from: 'program' in m.by ? { application: programOf(m.by.program), device: null, user: null } : { application: null, device: null, user: identityOf(m.by) },
      // Not documented: what is left of a deleted message; Microsoft's staff say that its words are not
      body: { contentType: m.plain ? 'text' : 'html', content: gone ? '' : m.words },
      channelIdentity: { teamId: channel.team.id, channelId: channel.id },
      attachments: gone ? [] : m.files.map((name) => ({ id: guidOf(`file:${m.id}:${name}`), contentType: 'reference', contentUrl: `https://${graph.host}/sites/${hex(channel.team.id).slice(0, 8)}/Shared%20Documents/${encodeURIComponent(name)}`, content: null, name, thumbnailUrl: null, teamsAppId: null })),
      mentions: gone
        ? []
        : m.mentions.map((who, id) => ({
            id, mentionText: 'team' in who ? who.team : who.name,
            mentioned: { application: null, device: null, user: 'team' in who ? null : identityOf(who), tag: null, conversation: 'team' in who ? { id: channel.team.id, displayName: who.team, conversationIdentityType: 'team' } : null },
          })),
      reactions: [], messageHistory: [],
      ...m.more,
    }
  }

  function memberJson(channel: Channel, p: FakePerson): Json {
    const owner = channel.team.owner === p.id
    return {
      '@odata.type': '#microsoft.graph.aadUserConversationMember', '@microsoft.graph.originalSourceMembershipUrl': `${GRAPH}/tenants/${tenantOf(p)}/teams/${channel.team.id}/members/${b64(p.id)}`,
      id: b64(`${channel.id}##${p.id}`), roles: owner ? ['Owner'] : p.guest ? ['Guest'] : [], displayName: p.name, userId: p.id, email: withoutAddress.has(p.id) ? null : p.email, tenantId: tenantOf(p),
    }
  }

  /** A page of a list: Graph's own marker for the next one is in its address. */
  function listOf(request: SourceRequest, context: string, all: readonly Json[], usual: number, most: number): SourceAnswer {
    const url = request.url
    const marker = /^next-(\d+)$/.exec(url.searchParams.get('$skiptoken') ?? '')
    const top = countOf(url.searchParams.get('$top'), usual, most)
    if (Number(url.searchParams.get('$top')) > most) return graphError(400, 'BadRequest', `Invalid page size specified: '${url.searchParams.get('$top')}'. Must be between 1 and ${most} inclusive.`, now())
    const { page, next } = pageOf(all, marker ? Number(marker[1]) : 0, top)
    const more = new URL(url)
    more.searchParams.set('$skiptoken', `next-${next}`)
    return { status: 200, body: { '@odata.context': context, '@odata.count': page.length, ...(next === null ? {} : { '@odata.nextLink': `${GRAPH}${more.pathname.slice('/v1.0'.length)}${more.search}` }), value: page } }
  }

  function teamRoutes(request: SourceRequest): SourceAnswer {
    const app = graph.signedIn(request)
    if ('status' in app) return app
    const [, teamId, channelId, rest = ''] = /^\/v1\.0\/teams\/([^/]+)\/channels\/([^/]+)(\/.*)?$/.exec(request.url.pathname) ?? []
    if (!teamId) return graphError(400, 'BadRequest', 'Resource not found for the segment.', now())
    if (request.method !== 'GET') return graphError(405, 'Request_BadRequest', 'Specified HTTP method is not allowed for the request target.', now())
    const needed = rest === '' ? 'ChannelSettings.Read.Group' : rest === '/allMembers' ? 'ChannelMember.Read.Group' : 'ChannelMessage.Read.Group'
    const tenantWide = app.permissions.includes(needed.replace('.Group', '.All'))
    const team = teams.get(teamId.toLowerCase())
    // Not documented: an app that is not in the team is not told whether there is one
    const rights = tenantWide ? [needed] : team?.apps.get(app.clientId.toLowerCase())
    if (!team || !rights?.includes(needed)) return forbidden(`${needed.replace('.Group', '.All')}, ${needed}`)
    const channel = team.channels.get(decodeURIComponent(channelId!))
    if (!channel) return missing()
    if (channel.kind !== 'standard' && !tenantWide && !channel.apps.has(app.clientId.toLowerCase())) return forbidden(needed)
    const { searchParams } = request.url
    if (rest === '') {
      const all: Json = { id: channel.id, createdDateTime: isoMs(1_600_000_000_000), displayName: channel.name, description: null, membershipType: channel.kind, layoutType: 'post', isArchived: false }
      const asked = searchParams.get('$select')?.split(',')
      return { status: 200, body: { '@odata.context': `${GRAPH}/$metadata#teams('${team.id}')/channels${asked ? `(${asked.join(',')})` : ''}/$entity`, ...(asked ? Object.fromEntries(asked.map((k) => [k, all[k]])) : all) } }
    }
    if (rest === '/allMembers') {
      const filter = searchParams.get('$filter')
      const id = /^\(microsoft\.graph\.aadUserConversationMember\/userId eq '([^']*)'\)$/.exec(filter ?? '')?.[1]
      if (filter && id === undefined) return graphError(400, 'BadRequest', 'Invalid filter clause.', now())
      const members = [...(channel.members ?? team.members).values()].filter((p) => id === undefined || p.id === id)
      return listOf(request, `${at(channel)}/allMembers`, members.map((p) => memberJson(channel, p)), 100, 999)
    }
    const [, messageId, replies] = /^\/messages\/(\d+)(\/replies)?$/.exec(rest) ?? []
    const message = channel.messages.get(messageId ?? '')
    if (!message || message.thread !== message.id) return missing()
    if (!replies) return { status: 200, body: { '@odata.context': `${at(channel)}/messages/$entity`, ...messageJson(channel, message) } }
    const answers = [...channel.messages.values()].filter((m) => m.thread === message.id && m !== message).sort((a, b) => b.at - a.at)
    return listOf(request, `${at(channel)}/messages('${message.id}')/replies`, answers.map((m) => messageJson(channel, m)), REPLIES_USUAL, REPLIES_MOST)
  }

  // ── the Bot Connector ──────────────────────────────────────────────────────

  const connectorError = (status: number, code: string, message: string): SourceAnswer => ({ status, body: { error: { code, message } } })
  function connector(request: SourceRequest): SourceAnswer {
    const app = graph.signedIn(request, BOT_CONNECTOR_AUDIENCE)
    if ('status' in app) return connectorError(401, 'Unauthorized', 'Authorization has been denied for this request.')
    const id = /\/v3\/teams\/([^/]+)$/.exec(request.url.pathname)?.[1]
    if (request.method !== 'GET' || !id) return connectorError(404, 'ServiceError', 'Unknown.')
    const team = [...teams.values()].find((t) => t.threadId === decodeURIComponent(id))
    if (!team) return connectorError(404, 'ConversationNotFound', 'Conversation not found.')
    if (!team.apps.has(app.clientId.toLowerCase())) return connectorError(403, 'BotNotInConversationRoster', 'The bot is not part of the conversation roster.')
    return { status: 200, body: { id: team.threadId, name: team.name, aadGroupId: team.id, type: 'standard' } }
  }

  function login(request: SourceRequest): SourceAnswer {
    const base = `https://${TEAMS_LOGIN_HOST}/v1/.well-known`
    if (request.url.pathname === '/v1/.well-known/openidconfiguration')
      return { status: 200, body: { issuer: 'https://api.botframework.com', authorization_endpoint: 'https://invalid.botframework.com', jwks_uri: `${base}/keys`, id_token_signing_alg_values_supported: ['RS256'], token_endpoint_auth_methods_supported: ['private_key_jwt'] } }
    if (request.url.pathname === '/v1/.well-known/keys') return { status: 200, body: { keys: [keys.other_channel.jwk, keys.teams.jwk] } }
    return { status: 404, headers: { 'content-type': 'text/html' }, body: '<!DOCTYPE html><title>404</title>' }
  }

  // ── what Teams sends ───────────────────────────────────────────────────────

  const signed: FakeTeams['signed'] = (activity, clientId, { aud = clientId, iss = 'https://api.botframework.com', serviceurl, at: when = now(), key = 'teams', kid } = {}) => {
    const by = keys[key]
    const seconds = Math.floor(when / 1000)
    const name = kid === undefined ? by.kid : kid
    const vouched = serviceurl === undefined ? activity.serviceUrl : serviceurl
    const text = `${b64({ alg: 'RS256', ...(name === null ? {} : { kid: name, x5t: name }), typ: 'JWT' })}.${b64({ ...(vouched === null ? {} : { serviceurl: vouched }), nbf: seconds, exp: seconds + 3600, iss, aud })}`
    return { body: JSON.stringify(activity), headers: { 'content-type': 'application/json; charset=utf-8', authorization: `Bearer ${text}.${sign('sha256', Buffer.from(text), by.privateKey).toString('base64url')}` } }
  }

  /** What every message of Teams has. */
  const about = (clientId: string, by: FakePerson): Json => ({
    type: 'invoke', id: `f:${guidOf(`activity:${++made}`)}`, timestamp: isoMs(now()), channelId: 'msteams', serviceUrl: SERVICE_URL, locale: 'en-US',
    from: { id: `29:1${hex(by.id)}`, name: by.name, aadObjectId: by.id }, recipient: { id: `28:${clientId}`, name: 'Specs' },
  })
  const identityInAction = (p: FakePerson) => ({ userIdentityType: 'aadUser', id: p.id, displayName: p.name })

  const fake: FakeTeams = {
    tenantId,
    serviceUrl: SERVICE_URL,
    withoutAddress,
    tellsGroup: false,
    tellsNames: true,
    team: (name, members, { owner } = {}) => makeTeam(name, members, owner),
    stranger(name, email) {
      const person: FakePerson = { id: guidOf(`stranger:${email}`), name, email, signInName: email, guest: false, enabled: true }
      strangers.set(person.id, person)
      return person
    },
    changeKeys() {
      keys = { ...keys, teams: newKey('teams', ['msteams', 'skype']) }
    },
    action(clientId, by, { id: channelId }, id, more = {}) {
      const channel = channels.get(channelId)
      const m = channel?.messages.get(id)
      const team = channel?.team
      const from = m && ('program' in m.by ? { device: null, conversation: null, user: null, application: { applicationIdentityType: 'bot', id: guidOf(`program:${m.by.program}`), displayName: m.by.program } } : { device: null, conversation: null, user: identityInAction(m.by), application: null })
      return signed(
        {
          ...about(clientId, by),
          name: 'composeExtension/fetchTask',
          conversation: { isGroup: true, conversationType: 'channel', id: `${channelId};messageid=${m?.thread ?? id}`, name: channel?.name, tenantId },
          channelData: { channel: { id: channelId }, team: { id: team?.threadId, ...(fake.tellsGroup ? { aadGroupId: team?.id } : {}) }, tenant: { id: tenantId }, source: { name: 'message' } },
          value: {
            commandId: 'saveToSpecs', commandContext: 'message', requestId: hex(`request:${made}`), context: { theme: 'default' },
            messagePayload: {
              linkToMessage: channel && m ? `https://teams.microsoft.com/l/message/${channelId}/${id}` : null, id, replyToId: m && m.thread !== id ? m.thread : null, createdDateTime: isoMs(m?.at ?? now()), lastModifiedDateTime: null, deleted: false, subject: m?.subject ?? null, summary: null, importance: 'normal',
              locale: 'en-us', body: { contentType: m?.plain ? 'text' : 'html', content: m?.words ?? '' }, from: from ?? null, reactions: [], mentions: [], attachments: [],
            },
          },
          ...more,
        },
        clientId,
      )
    },
    actionInChat(clientId, by) {
      const id = String(now())
      return signed(
        {
          ...about(clientId, by), name: 'composeExtension/fetchTask', conversation: { isGroup: true, conversationType: 'groupChat', id: `19:${hex('chat')}@thread.v2`, tenantId }, channelData: { tenant: { id: tenantId }, source: { name: 'message' } },
          value: { commandId: 'saveToSpecs', commandContext: 'message', requestId: hex('chat'), context: { theme: 'default' }, messagePayload: { linkToMessage: `https://teams.microsoft.com/l/message/19:${hex('chat')}@thread.v2/${id}`, id, replyToId: null, createdDateTime: isoMs(now()), body: { contentType: 'html', content: '<p>Between us.</p>' } } },
        },
        clientId,
      )
    },
    submit(post, answer, project, data = {}) {
      const asked = JSON.parse(post.body) as Json
      const card = cardOf(answer)
      const { projects } = this.shown(answer)
      const field = (card.body as Json[]).find((b) => b.type === 'Input.ChoiceSet')
      const button = (card.actions as Json[]).find((a) => a.type === 'Action.Submit')
      const picked = projects.find((p) => p.title.includes(project) || p.value === project)?.value ?? project
      return signed({ ...asked, id: `f:${guidOf(`activity:${++made}`)}`, timestamp: isoMs(now()), name: 'composeExtension/submitAction', value: { ...asked.value, data: { ...button?.data, ...(field ? { [field.id]: picked } : {}), ...data } } }, String(asked.recipient.id).slice(3))
    },
    signed,
    shown(answer) {
      const problem = answerProblem(answer)
      if (problem) throw new Error(`Teams shows an error: ${problem}`)
      const { task } = answer as { task: Json }
      if (task.type === 'message') return { words: task.value, projects: [], chosen: null, buttons: [], link: null }
      const card = cardOf(answer)
      const field = (card.body as Json[]).find((b) => b.type === 'Input.ChoiceSet')
      const words = (card.body as Json[]).map((b) => (b.type === 'TextBlock' ? b.text : b.type === 'RichTextBlock' ? (b.inlines as Json[]).map((r) => r.text).join('') : b.label)).join('\n')
      const actions = (card.actions ?? []) as Json[]
      return { words, projects: field?.choices ?? [], chosen: field?.value ?? null, buttons: actions.map((a) => a.title), link: actions.find((a) => a.type === 'Action.OpenUrl')?.url ?? null }
    },

    answersFor: (host, path = '') => host === TEAMS_CONNECTOR_HOST || host === TEAMS_LOGIN_HOST || (host === GRAPH_HOST && path.startsWith('/v1.0/teams/')),
    handle: (request) => (request.host === TEAMS_LOGIN_HOST ? login(request) : request.host === TEAMS_CONNECTOR_HOST ? connector(request) : teamRoutes(request)),
    failure(status, request) {
      if (request.host === GRAPH_HOST) return graph.failure(status, request)
      return request.host === TEAMS_CONNECTOR_HOST ? connectorError(status, 'ServiceError', 'Unknown.') : { status, headers: { 'content-type': 'text/html' }, body: '<!DOCTYPE html><title>Error</title>' }
    },
  }
  return fake
}

const cardOf = (answer: unknown): Json => (answer as { task: { value: { card: { content: Json } } } }).task.value.card.content

/** What Teams refuses in the answer to a message action (https://learn.microsoft.com/en-us/microsoftteams/platform/messaging-extensions/how-to/action-commands/create-task-module, https://adaptivecards.io/explorer); null: it is fine. */
function answerProblem(answer: unknown): string | null {
  const task = (answer as { task?: Json } | null)?.task
  if (task?.type === 'message') return typeof task.value === 'string' && task.value ? null : 'a message without words'
  if (task?.type !== 'continue') return 'no task'
  const { title, width, height, card } = task.value as Json
  const isSize = (value: unknown) => typeof value === 'number' || ['small', 'medium', 'large'].includes(value as string)
  if (!title || !isSize(width) || !isSize(height)) return 'no title or size'
  if (card?.contentType !== 'application/vnd.microsoft.card.adaptive' || card.content?.type !== 'AdaptiveCard' || !/^1\.[0-5]$/.test(card.content.version)) return 'no card'
  if (Buffer.byteLength(JSON.stringify(card)) > CARD_MAX_BYTES) return 'the card is too large'
  for (const b of card.content.body as Json[]) {
    if (b.type === 'TextBlock' && !b.text) return 'a text without words'
    if (b.type === 'RichTextBlock' && !(b.inlines as Json[]).every((r) => r.type === 'TextRun' && r.text)) return 'a text without words'
    if (b.type === 'Input.ChoiceSet' && (!b.id || !(b.choices?.length > 0) || !(b.choices as Json[]).every((c) => c.title && c.value) || (b.value !== undefined && !(b.choices as Json[]).some((c) => c.value === b.value)))) return 'a choice without choices'
    if (b.isRequired && !b.errorMessage) return 'a field that is needed and does not say so'
    if (!['TextBlock', 'RichTextBlock', 'Input.ChoiceSet'].includes(b.type)) return `an unknown element ${b.type}`
  }
  for (const a of (card.content.actions ?? []) as Json[]) if (!a.title || (a.type === 'Action.OpenUrl' ? !URL.canParse(a.url) : a.type !== 'Action.Submit')) return 'an action without a name'
  return null
}
