/**
 * Messages into the teams, channels and chats of the made-up Teams over Microsoft Graph (BAS-3, #1982), in the name of a person. A bot
 * writes through its own service, `teams.ts`, which has the same places: what one writes, the other sees.
 *
 * - https://learn.microsoft.com/en-us/graph/api/channel-post-messages, chat-post-messages, chatmessage-post-replies, chat-post
 * - https://learn.microsoft.com/en-us/graph/api/resources/chatmessage
 * - https://learn.microsoft.com/en-us/graph/throttling-limits#microsoft-teams-service-limits
 */
import { isRecord, type Answer, type Person, type Refusal } from '../core.ts'
import type { Message, Place, Team, TeamsService } from '../teams.ts'
import { DEV_ENTRA, entraId, GRAPH } from './entra.ts'
import { DOCS, GraphError, ownerOf, tooMany, type Area, type GraphBase, type GraphCall } from './graph.ts'

const failure = (status: number, code: string, message: string) => new GraphError(status, code, message)
/** "Approximately 100 KB per post": https://learn.microsoft.com/en-us/microsoftteams/limits-specifications-teams */
const LARGEST = 100 * 1024

export function createTalk(base: GraphBase): Area {
  const { around } = base
  const rooms = () => around.service<TeamsService>('teams').rooms
  const isIn = (place: Place, person: Person | null) => person === null || place.members.some(m => m.person?.key === person.key)

  function teamOf(c: GraphCall): Team {
    const team = rooms().teams().find(t => t.groupId === c.at.team)
    if (!team) throw failure(404, 'NotFound', `No team found with Group Id ${c.at.team!.slice(0, 40)}`)
    if (!isIn(team.channels[0]!, c.person)) throw failure(403, 'Forbidden', "Failed to execute Teams backend request: the user isn't a member of the team.")
    return team
  }
  function channelOf(c: GraphCall): Place {
    const found = teamOf(c).channels.find(p => p.id === c.at.channel)
    if (!found) throw failure(404, 'NotFound', 'NotFound: the channel is not in this team.')
    return found
  }
  function chatOf(c: GraphCall): Place {
    const found = rooms().chats().find(p => p.id === c.at.chat)
    if (!found) throw failure(404, 'NotFound', 'NotFound: the chat does not exist.')
    if (!isIn(found, c.person)) throw failure(403, 'Forbidden', 'InsufficientPrivileges: the user is not in this chat.')
    return found
  }
  /** One a second for the place and one for the person. */
  function slow(place: Place, person: Person | null): void {
    const wait = around.limits.take(`graph/teams/${place.id}`, 1, 1) ?? (person ? around.limits.take(`graph/teams/${person.key}`, 1, 1) : null)
    if (wait !== null) throw tooMany(wait)
  }

  const time = (at: number) => new Date(at).toISOString()
  function shown(place: Place, m: Message): Record<string, unknown> {
    const link = encodeURIComponent(place.id)
    return {
      id: m.id, replyToId: m.replyTo, etag: m.id, messageType: 'message', createdDateTime: time(m.at), lastModifiedDateTime: time(m.at), lastEditedDateTime: m.edited ? time(m.at) : null, deletedDateTime: m.deleted ? time(m.at) : null, subject: m.subject ?? null, summary: null, chatId: place.team ? null : place.id, importance: 'normal', locale: 'en-us',
      webUrl: place.team ? `https://teams.microsoft.com/l/message/${link}/${m.id}?groupId=${place.team.groupId}&tenantId=${DEV_ENTRA.tenantId}&createdTime=${m.id}&parentMessageId=${m.root}` : null,
      channelIdentity: place.team ? { teamId: place.team.groupId, channelId: place.id } : null, policyViolation: null, eventDetail: null,
      from: m.by ? { application: null, device: null, user: { '@odata.type': '#microsoft.graph.teamworkUserIdentity', id: entraId(m.by), displayName: m.by.name, userIdentityType: 'aadUser' } } : { user: null, device: null, application: { id: DEV_ENTRA.bot.clientId, displayName: 'Nexgile', applicationIdentityType: 'bot' } },
      body: { contentType: m.html === undefined ? 'text' : 'html', content: m.html ?? m.text }, attachments: m.attachments.filter(a => a.contentType !== 'text/html'), mentions: m.mentions ?? [], reactions: [],
    }
  }
  /** A message as the page of `chatMessage` describes it: only `body` has to be there. */
  function write(c: GraphCall, place: Place, parent: Message | null): Answer {
    if (c.call.body.byteLength > LARGEST) throw failure(413, 'RequestEntityTooLarge', 'The request size exceeds the maximum limit.')
    const { body, mentions = [], attachments = [], subject } = c.body
    if (!isRecord(body) || typeof body.content !== 'string' || body.content.trim() === '') throw failure(400, 'BadRequest', 'Missing body content')
    const type = body.contentType ?? 'text'
    if (type !== 'text' && type !== 'html') throw failure(400, 'BadRequest', "Requested value for contentType is 'text' or 'html'.")
    if (subject !== undefined && subject !== null && typeof subject !== 'string') throw failure(400, 'BadRequest', 'subject is a text.')
    if (!Array.isArray(mentions) || !Array.isArray(attachments)) throw failure(400, 'BadRequest', 'mentions and attachments are lists.')
    const { content } = body
    // `<at id="0">Mia</at>` in the text and an entry with the same id in `mentions` belong together
    const named = type === 'html' ? [...content.matchAll(/<at id="(\d+)">/g)].map(m => m[1]!) : []
    const people = (mentions as unknown[]).map((mention) => {
      const id = isRecord(mention) ? String(mention.id) : ''
      const user = isRecord(mention) && isRecord(mention.mentioned) && isRecord(mention.mentioned.user) ? mention.mentioned.user.id : undefined
      const bot = isRecord(mention) && isRecord(mention.mentioned) && isRecord(mention.mentioned.application) ? mention.mentioned.application.id : undefined
      if (!named.includes(id) || (user === undefined && bot === undefined)) throw failure(400, 'BadRequest', `Neither Body nor adaptive card content contains marker for mention with Id '${id.slice(0, 20)}'.`)
      return bot === undefined ? null : bot
    })
    for (const id of named) if (!(mentions as { id?: unknown }[]).some(m => String(m.id) === id)) throw failure(400, 'BadRequest', `Invalid mentions: there is no mention with the id ${id}.`)
    for (const attachment of attachments as unknown[]) if (!isRecord(attachment) || typeof attachment.contentType !== 'string' || !(type === 'html' && content.includes(`<attachment id="${String(attachment.id)}">`))) throw failure(400, 'BadRequest', 'An attachment has a contentType, and the text names it with <attachment id="…"></attachment>.')
    slow(place, c.person)
    const message = rooms().write(place, c.person!, { content, html: type === 'html', mentions: mentions as Record<string, unknown>[], attachments: attachments as Record<string, unknown>[], ...(subject ? { subject } : {}), parent, toBot: people.includes(DEV_ENTRA.bot.clientId) })
    return { status: 201, body: { '@odata.context': `${GRAPH}/v1.0/$metadata#${place.team ? `teams('${place.team.groupId}')/channels('${encodeURIComponent(place.id)}')` : `chats('${encodeURIComponent(place.id)}')`}/messages/$entity`, ...shown(place, message) } }
  }
  const seen = (place: Place, person: Person | null) => place.messages.filter(m => m.only === null || m.only.key === person?.key).reverse()
  const chatShown = (p: Place, c: GraphCall) => ({
    id: p.id, topic: p.oneOnOne ? null : p.name, createdDateTime: '2026-01-01T00:00:00Z', lastUpdatedDateTime: time(p.messages.at(-1)?.at ?? Date.parse('2026-01-01T00:00:00Z')), chatType: p.oneOnOne ? 'oneOnOne' : 'group', webUrl: `https://teams.microsoft.com/l/chat/${encodeURIComponent(p.id)}/0?tenantId=${DEV_ENTRA.tenantId}`, tenantId: DEV_ENTRA.tenantId,
    ...(/members/i.test(c.query.get('$expand') ?? '') ? { members: p.members.map(m => ({ '@odata.type': '#microsoft.graph.aadUserConversationMember', id: Buffer.from(`${p.id}/${m.oid}`).toString('base64'), roles: m.guest ? ['guest'] : ['owner'], displayName: m.name, userId: m.oid, email: m.email, tenantId: DEV_ENTRA.tenantId })) } : {}),
  })
  function create(c: GraphCall): Answer {
    const { chatType, topic, members } = c.body
    const wrong = (message: string) => failure(400, 'BadRequest', message)
    if (chatType !== 'group' && chatType !== 'oneOnOne') throw wrong('chatType is group or oneOnOne.')
    if (!Array.isArray(members)) throw wrong('members is a list of the people of the chat.')
    const people = (members as unknown[]).map((member) => {
      const bind = isRecord(member) ? /\/users(?:\('([^']+)'\)|\/([^/]+))$/.exec(String(member['user@odata.bind'])) : null
      const found = bind && ownerOf(bind[1] ?? bind[2])?.person
      if (!isRecord(member) || member['@odata.type'] !== '#microsoft.graph.aadUserConversationMember' || !found) throw wrong('A member has "@odata.type": "#microsoft.graph.aadUserConversationMember" and "user@odata.bind" with the address of a user of the company.')
      if (!Array.isArray(member.roles) || !member.roles.some(role => role === 'owner' || role === 'guest')) throw wrong("Each member must be assigned a role of owner or guest.")
      return found
    })
    // "Every user who will participate in the chat, including the user who initiates the create request, must be specified in this list"
    if (c.person && !people.some(p => p.key === c.person!.key)) throw failure(403, 'Forbidden', 'The caller has to be one of the members.')
    if (new Set(people.map(p => p.key)).size !== people.length) throw wrong('Duplicate chat members is specified in the request body.')
    if (chatType === 'oneOnOne' ? people.length !== 2 : people.length < 2) throw wrong(chatType === 'oneOnOne' ? 'A chat of two has two members.' : 'A group chat has two members or more.')
    if (chatType === 'oneOnOne' && topic !== undefined && topic !== null) throw wrong('Chat title can be provided only if the chat is of group type.')
    const place = rooms().chat(people, chatType === 'oneOnOne' ? null : typeof topic === 'string' ? topic : '')
    return { status: 201, body: { '@odata.context': `${GRAPH}/v1.0/$metadata#chats/$entity`, ...chatShown(place, c) } }
  }

  const CHANNEL = ['Channel.ReadBasic.All', 'ChannelSettings.Read.All', 'ChannelSettings.ReadWrite.All', 'Group.Read.All', 'Group.ReadWrite.All']
  const TEAM = ['Team.ReadBasic.All', 'TeamSettings.Read.All', 'TeamSettings.ReadWrite.All']
  const CHATS = ['Chat.ReadBasic', 'Chat.Read', 'Chat.ReadWrite']
  const ofApp = (needs: string[]) => needs.map(name => `${name}.All`)
  const SEND = { channel: ['ChannelMessage.Send', 'Group.ReadWrite.All'], chat: ['ChatMessage.Send', 'Chat.ReadWrite', 'Group.ReadWrite.All'] }
  const threads = (place: Place, c: GraphCall) => seen(place, c.person).filter(m => m.replyTo === null)
  const parentOf = (c: GraphCall, place: Place): Message => {
    const found = place.messages.find(m => m.id === c.at.message && m.replyTo === null && !m.deleted)
    if (!found) throw failure(404, 'NotFound', 'NotFound: the message does not exist.')
    return found
  }
  const list = (c: GraphCall, place: Place, messages: Message[]) => {
    slow(place, null)
    return base.list(c, messages.map(m => shown(place, m)), { usual: 20, most: 50, context: 'messages' })
  }

  return {
    speaks: 'teams',
    routes: [
      { on: 'GET ~/joinedTeams', person: TEAM, app: TEAM, run: c => base.list(c, rooms().teams().filter(t => isIn(t.channels[0]!, c.owner.person)).map(t => ({ id: t.groupId, displayName: t.name, description: t.name, isArchived: false, tenantId: DEV_ENTRA.tenantId, webUrl: null })), { context: 'teams' }) },
      { on: 'GET /teams/{team}/channels', person: CHANNEL, app: CHANNEL, run: c => base.list(c, teamOf(c).channels.map(p => ({ id: p.id, createdDateTime: '2026-01-01T00:00:00Z', displayName: p.name, description: null, email: '', membershipType: 'standard', isArchived: false, tenantId: DEV_ENTRA.tenantId, webUrl: `https://teams.microsoft.com/l/channel/${encodeURIComponent(p.id)}/${encodeURIComponent(p.name)}?groupId=${p.team!.groupId}&tenantId=${DEV_ENTRA.tenantId}` })), { context: 'channels' }) },
      { on: 'GET /teams/{team}/channels/{channel}/messages', person: ['ChannelMessage.Read.All', 'Group.Read.All', 'Group.ReadWrite.All'], app: ['ChannelMessage.Read.All', 'Group.Read.All', 'Group.ReadWrite.All'], run(c) {
        const place = channelOf(c)
        return list(c, place, threads(place, c))
      } },
      { on: 'POST /teams/{team}/channels/{channel}/messages', person: SEND.channel, app: null, run: c => write(c, channelOf(c), null) },
      { on: 'GET /teams/{team}/channels/{channel}/messages/{message}/replies', person: ['ChannelMessage.Read.All', 'Group.Read.All', 'Group.ReadWrite.All'], app: ['ChannelMessage.Read.All', 'Group.Read.All', 'Group.ReadWrite.All'], run(c) {
        const place = channelOf(c)
        const parent = parentOf(c, place)
        return list(c, place, seen(place, c.person).filter(m => m.replyTo === parent.id))
      } },
      { on: 'POST /teams/{team}/channels/{channel}/messages/{message}/replies', person: SEND.channel, app: null, run(c) {
        const place = channelOf(c)
        return write(c, place, parentOf(c, place))
      } },
      ...['GET ~/chats', 'GET /chats'].map(on => ({ on, person: CHATS, app: on === 'GET /chats' ? null : ofApp(CHATS), run(c: GraphCall) {
        const person = c.owner?.person ?? c.person
        return base.list(c, rooms().chats().filter(p => isIn(p, person)).map(p => chatShown(p, c)), { usual: 20, most: 50, context: 'chats' })
      } })),
      { on: 'POST /chats', person: ['Chat.Create', 'Chat.ReadWrite'], app: ['Chat.Create'], run: create },
      { on: 'GET /chats/{chat}', person: CHATS, app: ofApp(CHATS), run: c => base.one(c, chatShown(chatOf(c), c)) },
      ...['GET /chats/{chat}/messages', 'GET ~/chats/{chat}/messages'].map(on => ({ on, person: ['Chat.Read', 'Chat.ReadWrite'], app: ['Chat.Read.All', 'Chat.ReadWrite.All'], run(c: GraphCall) {
        const place = chatOf(c)
        return list(c, place, seen(place, c.person))
      } })),
      { on: 'POST /chats/{chat}/messages', person: SEND.chat, app: null, run: c => write(c, chatOf(c), null) },
    ],
    commands: {},
    // The messages stand under `teams`: they are the same places
    state: () => ({}),
    reset: () => {},
  }
}
export const TALK_FOLLOWS: readonly string[] = ['channel-post-messages', 'chat-post-messages', 'chatmessage-post-replies', 'chat-post', 'channel-list-messages', 'resources/chatmessage'].map(page => `${DOCS}/api/${page}`)
export const TALK_REFUSALS: readonly Refusal[] = [
  { what: 'A message into a channel or a chat by the app in its own name: only a person may, or a bot through its own service', answer: '403 Forbidden', document: `${DOCS}/api/channel-post-messages` },
  { what: 'A team or a chat in which the person is not', answer: '403 Forbidden', document: `${DOCS}/api/chat-post-messages` },
  { what: 'A message without a text, a mention without its mark in the text or the other way round, an attachment that the text does not name', answer: '400 BadRequest', document: `${DOCS}/api/chatmessage-post` },
  { what: 'More than one message a second into one channel or chat, or by one person', answer: '429 TooManyRequests with retry-after', document: `${DOCS}/throttling-limits#microsoft-teams-service-limits` },
  { what: 'A message of more than about 100 KB', answer: '413', document: 'https://learn.microsoft.com/en-us/microsoftteams/limits-specifications-teams' },
  { what: 'A chat without the one who makes it, or with a title for two', answer: '403, 400', document: `${DOCS}/api/chat-post` },
]
