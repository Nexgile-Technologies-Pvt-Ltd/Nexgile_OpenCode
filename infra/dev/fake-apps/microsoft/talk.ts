/**
 * What people write into the teams, channels and chats of the made-up Teams over Microsoft Graph (BAS-3, #1982; ACT-2, #2136), mostly in the
 * name of a person. A bot writes through its own service, `teams.ts`, which has the same places: what one writes, the other sees.
 *
 * - https://learn.microsoft.com/en-us/graph/api/resources/chatmessage and resources/chatmessageattachment
 * - https://learn.microsoft.com/en-us/graph/api/channel-list-messages, chatmessage-list-replies, chatmessage-get, chat-list-messages
 * - https://learn.microsoft.com/en-us/graph/api/channel-post-messages, chat-post-messages, chatmessage-post-replies, chat-post
 * - https://learn.microsoft.com/en-us/graph/api/chatmessage-update, chatmessage-softdelete, chatmessage-undosoftdelete, chatmessage-setreaction
 * - https://learn.microsoft.com/en-us/graph/search-concept-chat-messages
 * - https://learn.microsoft.com/en-us/graph/throttling-limits#microsoft-teams-service-limits
 */
import { BadCommand, isRecord, onlyFields, personOf, textIn, type Answer, type Input, type Person, type Refusal } from '../core.ts'
import { cardProblem, type Message, type Place } from '../teams.ts'
import { DEV_ENTRA, entraId, GRAPH } from './entra.ts'
import { DOCS, ownerOf, type Area, type GraphBase, type GraphCall, type Route } from './graph.ts'
import { countIn } from './odata.ts'
import { createPlaces, failure, FIRST_DAY, timeText as time } from './places.ts'

/** "Approximately 100 KB per post": https://learn.microsoft.com/en-us/microsoftteams/limits-specifications-teams */
const LARGEST = 100 * 1024
const CARD = 'application/vnd.microsoft.card.adaptive'
/** What `$expand=replies` gives with each message. */
const MOST_REPLIES = 200
const GUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i

export function createTalk(base: GraphBase): Area {
  const places = createPlaces(base)
  const { rooms, isIn, placeOf, chatOf, channelOf, open, slow, onceASecond, changedAt } = places

  const contextOf = (place: Place) => `${GRAPH}/v1.0/$metadata#${place.team ? `teams('${place.team.groupId}')/channels('${encodeURIComponent(place.id)}')` : `chats('${encodeURIComponent(place.id)}')`}/messages`
  const identity = (person: Person) => ({ '@odata.type': '#microsoft.graph.teamworkUserIdentity', id: entraId(person), displayName: person.name, userIdentityType: 'aadUser' })
  function shown(place: Place, m: Message, c: GraphCall): Record<string, unknown> {
    // "systemEventMessage" is a member of an enumeration that came later: only whoever asks for such ones reads its name
    const knows = /include-unknown-enum-members/i.test(c.call.headers.prefer ?? '')
    return {
      id: m.id, replyToId: m.replyTo, etag: String(changedAt(m)), messageType: m.event ? (knows ? 'systemEventMessage' : 'unknownFutureValue') : 'message', createdDateTime: time(m.at), lastModifiedDateTime: time(changedAt(m)),
      lastEditedDateTime: m.edited ? time(changedAt(m)) : null, deletedDateTime: m.deleted ? time(changedAt(m)) : null,
      subject: m.subject ?? null, summary: null, chatId: place.team ? null : place.id, importance: 'normal', locale: 'en-us',
      webUrl: place.team ? `https://teams.microsoft.com/l/message/${encodeURIComponent(place.id)}/${m.id}?groupId=${place.team.groupId}&tenantId=${DEV_ENTRA.tenantId}&createdTime=${m.id}&parentMessageId=${m.root}` : null,
      channelIdentity: place.team ? { teamId: place.team.groupId, channelId: place.id } : null, policyViolation: null, eventDetail: m.event ?? null,
      from: m.event ? null : m.by ? { application: null, device: null, user: identity(m.by) } : { user: null, device: null, application: { '@odata.type': '#microsoft.graph.teamworkApplicationIdentity', id: DEV_ENTRA.bot.clientId, displayName: 'Nexgile', applicationIdentityType: 'bot' } },
      body: m.deleted ? { contentType: 'html', content: '' } : m.event ? { contentType: 'html', content: '<systemEventMessage/>' } : { contentType: m.html === undefined ? 'text' : 'html', content: m.html === undefined ? m.text : m.html.replace(/src="picture:(\d+)"/g, (_, at) => `src="${GRAPH}/v1.0${place.team ? `/teams/${place.team.groupId}/channels/${place.id}` : `/chats/${place.id}`}/messages/${m.replyTo === null || !place.team ? '' : `${m.replyTo}/replies/`}${m.id}/hostedContents/${m.pictures?.[Number(at)]?.id ?? ''}/$value"`) },
      // the content of a card is a text with JSON in it: https://learn.microsoft.com/en-us/graph/api/resources/chatmessageattachment
      attachments: m.deleted ? [] : m.attachments.filter(a => a.contentType !== 'text/html').map(a => (isRecord(a.content) ? { ...a, content: JSON.stringify(a.content) } : a)), mentions: m.deleted ? [] : (m.mentions ?? []),
      reactions: (m.reactions ?? []).map(({ type, by, at }) => ({ reactionType: type, displayName: null, reactionContentUrl: null, createdDateTime: time(at), user: { application: null, device: null, user: { ...identity(by), displayName: null } } })),
    }
  }

  /** The body, the mentions and the attachments of a message, as the page of `chatMessage` describes them: only `body` has to be there. */
  function writtenIn(c: GraphCall) {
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
    let toBot = false
    for (const mention of mentions as unknown[]) {
      const id = isRecord(mention) ? String(mention.id) : ''
      const of = isRecord(mention) && isRecord(mention.mentioned) ? mention.mentioned : {}
      const idOf = (kind: string) => (isRecord(of[kind]) ? of[kind].id : undefined)
      const [user, bot, conversation] = [idOf('user'), idOf('application'), idOf('conversation')]
      if (!named.includes(id) || (user === undefined && bot === undefined && conversation === undefined)) throw failure(400, 'BadRequest', `Neither Body nor adaptive card content contains marker for mention with Id '${id.slice(0, 20)}'.`)
      if (conversation !== undefined && !['team', 'channel', 'chat'].includes(String((of.conversation as Record<string, unknown>).conversationIdentityType))) throw failure(400, 'BadRequest', 'conversationIdentityType is team, channel or chat.')
      toBot ||= bot === DEV_ENTRA.bot.clientId
    }
    for (const id of named) if (!(mentions as { id?: unknown }[]).some(m => String(m.id) === id)) throw failure(400, 'BadRequest', `Invalid mentions: there is no mention with the id ${id}.`)
    for (const attachment of attachments as unknown[]) {
      if (!isRecord(attachment) || typeof attachment.contentType !== 'string' || !(type === 'html' && content.includes(`<attachment id="${String(attachment.id)}">`))) throw failure(400, 'BadRequest', 'Each attachment has a contentType and is named in the text: <attachment id="…"></attachment>.')
      if (attachment.contentType === 'reference' && (!GUID.test(String(attachment.id)) || typeof attachment.contentUrl !== 'string' || !/^https?:\/\//.test(attachment.contentUrl))) throw failure(400, 'BadRequest', 'A file has the number out of its eTag as id, and its address in contentUrl.')
      if (attachment.contentType !== CARD) continue
      if (typeof attachment.content !== 'string') throw failure(400, 'BadRequest', "A value without a type name was found and no expected type is available: the content of a card is a text of JSON.")
      let card: unknown
      try {
        card = JSON.parse(attachment.content)
      } catch {
        throw failure(400, 'BadRequest', 'The content of the card is no JSON.')
      }
      const problem = cardProblem(card)
      if (problem !== null) throw failure(400, 'BadRequest', problem)
    }
    return { content, html: type === 'html', mentions: mentions as Record<string, unknown>[], attachments: attachments as Record<string, unknown>[], ...(subject ? { subject } : {}), toBot }
  }
  function write(c: GraphCall, place: Place, parent: Message | null): Answer {
    const written = writtenIn(c)
    open(place.team)
    onceASecond(c, place, c.person)
    const message = rooms().write(place, c.person!, { ...written, parent })
    return { status: 201, body: { '@odata.context': `${contextOf(place)}/$entity`, ...shown(place, message, c) } }
  }

  const seen = (place: Place, person: Person | null) => place.messages.filter(m => m.only === null || m.only.key === person?.key)
  /** A message of the place, or an answer to one of it: a channel names both, a chat one. */
  function messageOf(c: GraphCall, place: Place): Message {
    const { message: first, reply } = c.at
    const found = seen(place, c.person).find(m => m.id === (reply ?? first) && (place.team === null || m.replyTo === (reply === undefined ? null : first)))
    if (!found) throw failure(404, 'NotFound', 'NotFound: the message does not exist.')
    return found
  }
  function parentOf(c: GraphCall, place: Place): Message {
    const found = messageOf(c, place)
    if (found.deleted) throw failure(404, 'NotFound', 'NotFound: the message does not exist.')
    return found
  }

  /** Pages of 20 unless somebody asks for up to 50, and no other query than the ones that the page names. */
  function pages(c: GraphCall, place: Place, items: readonly Message[], known: readonly string[], show: (m: Message) => Record<string, unknown> = m => shown(place, m, c), usual = 20, most = 50): Answer {
    for (const name of c.query.keys()) if (!['$top', '$skiptoken', ...known].includes(name)) throw failure(400, 'BadRequest', `Query option '${name.slice(0, 40)}' is not allowed. To allow it, set the 'AllowedQueryOptions' property on EnableQueryAttribute or QueryValidationSettings.`)
    const size = Math.min(countIn(c.query, '$top', usual, 1, most), c.call.pageSize ?? Infinity)
    const token = c.query.get('$skiptoken')
    // the next page begins behind the last message of this one, wherever that one stands by then
    const [behind, last] = token === null ? [] : Buffer.from(token, 'base64url').toString().split('|')
    const from = token === null ? 0 : items.findIndex(m => `${orderOf(place, m)}` < behind! || (`${orderOf(place, m)}` === behind && m.id < last!))
    const page = from < 0 ? [] : items.slice(from, from + size)
    const isMore = from >= 0 && from + size < items.length
    const next = new URLSearchParams(c.query)
    const end = page.at(-1)
    if (end) next.set('$skiptoken', Buffer.from(`${orderOf(place, end)}|${end.id}`).toString('base64url'))
    return { status: 200, body: { '@odata.context': contextOf(place), '@odata.count': page.length, ...(isMore ? { '@odata.nextLink': `${base.address(c.path)}?${next}` } : {}), value: page.map(show) } }
  }
  /** What a list is sorted by: the last change of the whole chain in a channel, and of the message alone in a chat and among answers. */
  function orderOf(place: Place, m: Message): number {
    return place.team && m.replyTo === null ? Math.max(changedAt(m), ...place.messages.filter(one => one.root === m.id).map(changedAt)) : changedAt(m)
  }
  const newest = (place: Place, messages: Message[]) => messages.map(m => [orderOf(place, m), m] as const).sort(([a, one], [b, other]) => b - a || Number(other.id) - Number(one.id)).map(([, m]) => m)

  function ofChannel(c: GraphCall): Answer {
    const place = channelOf(c)
    const all = seen(place, c.person)
    slow(c, place.id, 1, 1)
    const expand = c.query.get('$expand')
    if (expand !== null && expand !== 'replies') throw failure(400, 'BadRequest', `Parsing OData Select and Expand failed: only 'replies' can be expanded.`)
    return pages(c, place, newest(place, all.filter(m => m.replyTo === null)), ['$expand'], (m) => {
      if (expand === null) return shown(place, m, c)
      const answers = newest(place, all.filter(one => one.replyTo === m.id))
      const last = answers[MOST_REPLIES - 1]
      const more = new URLSearchParams({ $skiptoken: last ? Buffer.from(`${orderOf(place, last)}|${last.id}`).toString('base64url') : '' })
      return { ...shown(place, m, c), 'replies@odata.context': `${contextOf(place)}('${m.id}')/replies`, 'replies@odata.count': Math.min(answers.length, MOST_REPLIES), ...(answers.length > MOST_REPLIES ? { 'replies@odata.nextLink': `${base.address(c.path)}/${m.id}/replies?${more}` } : {}), replies: answers.slice(0, MOST_REPLIES).map(one => shown(place, one, c)) }
    })
  }
  function answersOf(c: GraphCall): Answer {
    const place = channelOf(c)
    const parent = messageOf(c, place)
    slow(c, place.id, 1, 1)
    return pages(c, place, newest(place, seen(place, c.person).filter(m => m.replyTo === parent.id)), [])
  }
  /** "$filter sets the date range filter for the lastModifiedDateTime and createdDateTime properties", with the order of the same property, and only downwards. */
  function ofChat(c: GraphCall): Answer {
    const place = chatOf(c)
    slow(c, place.id, 1, 1)
    const order = c.query.get('$orderby') ?? 'lastModifiedDateTime desc'
    const [, by] = /^(lastModifiedDateTime|createdDateTime) desc$/.exec(order) ?? []
    if (by === undefined) throw failure(400, 'BadRequest', `QueryOptions to order by '${order.slice(0, 60)}' is not supported.`)
    const filter = c.query.get('$filter')
    const of = (m: Message) => (by === 'createdDateTime' ? m.at : changedAt(m))
    let left = seen(place, c.person).sort((a, b) => of(b) - of(a) || Number(b.id) - Number(a.id))
    if (filter !== null) for (const part of filter.split(/ and /i)) {
      const [, field, sign, when] = /^\s*(\w+) (gt|lt) (\d{4}-\d\d-\d\dT[\d:.]+Z)\s*$/.exec(part) ?? []
      if (field === undefined || (field !== 'lastModifiedDateTime' && !(field === 'createdDateTime' && sign === 'lt'))) throw failure(400, 'BadRequest', `The filter '${filter.slice(0, 80)}' is not supported.`)
      if (field !== by) throw failure(400, 'BadRequest', 'The property of $filter and the one of $orderby have to be the same.')
      left = left.filter(m => (sign === 'gt' ? of(m) > Date.parse(when!) : of(m) < Date.parse(when!)))
    }
    return pages(c, place, left, ['$orderby', '$filter'])
  }

  /** Whoever wrote it changes it, deletes it and brings it back. */
  function own(c: GraphCall, place: Place): Message {
    open(place.team)
    const message = messageOf(c, place)
    if (message.event || message.by?.key !== c.person!.key) throw failure(403, 'Forbidden', 'InsufficientPrivileges: the message was written by somebody else.')
    return message
  }
  function changes(what: 'editMessage' | 'deleteMessage', run: (message: Message, c: GraphCall, at: number) => void) {
    return (c: GraphCall): Answer => {
      const place = placeOf(c)
      const message = own(c, place)
      const allowed = place.team?.settings?.messagingSettings
      if (allowed?.[what === 'editMessage' ? 'allowUserEditMessages' : 'allowUserDeleteMessages'] === false) throw failure(403, 'Forbidden', 'The settings of this team do not allow it.')
      onceASecond(c, place, null)
      const at = base.around.now().getTime()
      run(message, c, at)
      message.changedAt = at
      return { status: 204 }
    }
  }
  const edit = changes('editMessage', (message, c) => {
    if (message.deleted) throw failure(404, 'NotFound', 'NotFound: the message was deleted.')
    const extra = Object.keys(c.body).filter(name => !['body', 'mentions', 'attachments', 'subject', 'importance'].includes(name))
    if (extra.length > 0) throw failure(400, 'BadRequest', `Invalid property to update: ${extra[0]!.slice(0, 40)}.`)
    const written = writtenIn(c)
    message.html = written.html ? written.content : undefined as unknown as string
    if (!written.html) delete message.html
    message.text = written.content.replace(/<[^>]*>/g, '')
    message.mentions = written.mentions
    message.attachments = written.attachments
    if (written.subject !== undefined) message.subject = written.subject
    message.edited = true
  })
  const remove = changes('deleteMessage', (message) => {
    message.deleted = true
  })
  const bringBack = changes('deleteMessage', (message) => {
    if (!message.deleted) throw failure(400, 'BadRequest', 'The message is not deleted.')
    message.deleted = false
  })
  function reacts(isSet: boolean) {
    return (c: GraphCall): Answer => {
      const place = placeOf(c)
      open(place.team)
      const message = messageOf(c, place)
      const type = c.body.reactionType
      if (typeof type !== 'string' || !/^\p{Extended_Pictographic}(?:\p{M}|\p{Emoji_Modifier}|\u200d|\p{Extended_Pictographic})*$/u.test(type)) throw failure(400, 'BadRequest', "Invalid reactionType: a reaction is one emoji.")
      if (message.deleted || message.event) throw failure(400, 'BadRequest', 'Nobody can react to this message.')
      onceASecond(c, place, c.person)
      const at = base.around.now().getTime()
      const others = (message.reactions ?? []).filter(one => !(one.by.key === c.person!.key && one.type === type))
      if (!isSet && others.length === (message.reactions ?? []).length) throw failure(400, 'BadRequest', 'This person has not set this reaction.')
      message.reactions = isSet ? [...others, { type, by: c.person!, at }] : others
      message.changedAt = at
      return { status: 204 }
    }
  }

  const chatShown = (p: Place, c: GraphCall) => ({
    id: p.id, topic: p.oneOnOne ? null : p.name, createdDateTime: time(p.madeAt ?? FIRST_DAY), lastUpdatedDateTime: time(p.messages.at(-1)?.at ?? p.madeAt ?? FIRST_DAY), chatType: p.oneOnOne ? 'oneOnOne' : 'group', webUrl: `https://teams.microsoft.com/l/chat/${encodeURIComponent(p.id)}/0?tenantId=${DEV_ENTRA.tenantId}`, tenantId: DEV_ENTRA.tenantId, onlineMeetingInfo: null, viewpoint: null, isHiddenForAllMembers: false,
    ...(/members/i.test(c.query.get('$expand') ?? '') ? { members: p.members.map(m => ({ '@odata.type': '#microsoft.graph.aadUserConversationMember', id: Buffer.from(`${p.id}/${m.oid}`).toString('base64'), roles: m.guest ? ['guest'] : ['owner'], displayName: m.name, userId: m.oid, email: m.email, tenantId: DEV_ENTRA.tenantId, visibleHistoryStartDateTime: '0001-01-01T00:00:00Z' })) } : {}),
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
    const before = rooms().chats()
    const place = rooms().chat(people, chatType === 'oneOnOne' ? null : typeof topic === 'string' ? topic : '')
    if (!before.includes(place)) place.madeAt = base.around.now().getTime()
    return { status: 201, body: { '@odata.context': `${GRAPH}/v1.0/$metadata#chats/$entity`, ...chatShown(place, c) } }
  }

  /** `https://learn.microsoft.com/en-us/graph/search-concept-chat-messages`: whole words, and what stands behind `from:`, `to:`, `mentions:`, `sent` and `hasAttachment:`. */
  function search(c: GraphCall): Answer {
    const [request, ...more] = Array.isArray(c.body.requests) ? (c.body.requests as unknown[]) : []
    if (!isRecord(request) || more.length > 0) throw failure(400, 'BadRequest', 'requests is a list with one request.')
    const { entityTypes, query, from = 0, size = 25 } = request
    if (!Array.isArray(entityTypes) || entityTypes.length !== 1 || entityTypes[0] !== 'chatMessage') throw failure(400, 'BadRequest', 'This made-up search finds messages: entityTypes is ["chatMessage"].')
    if (!isRecord(query) || typeof query.queryString !== 'string' || query.queryString.trim() === '') throw failure(400, 'BadRequest', 'query.queryString is missing.')
    if (!Number.isInteger(from) || !Number.isInteger(size) || Number(from) < 0 || Number(size) < 1 || Number(size) > 25) throw failure(400, 'BadRequest', "The size of a page of messages is at most 25.")
    const terms = [...query.queryString.matchAll(/(?:(from|to|mentions|hasAttachment|IsMentioned)\s*:\s*("[^"]*"|\S+))|(?:(sent)\s*(>=|<=|>|<|:)\s*(\d{4}-\d\d-\d\d))|("[^"]*"|\S+)/gi)]
    const words = (text: string) => text.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(word => word !== '')
    const bare = (text: string) => text.replaceAll('"', '').toLowerCase()
    const isNamed = (person: { name: string; email: string }, text: string) => words(person.name).includes(text) || person.name.toLowerCase() === text || person.email.toLowerCase() === text
    const fits = (place: Place, m: Message) => terms.every(([, scope, value, sent, sign, day, plain]) => {
      if (plain !== undefined) {
        if (/^AND$/.test(plain)) return true
        const held = words(`${m.by?.name ?? ''} ${m.subject ?? ''} ${(m.html ?? m.text).replace(/<[^>]*>/g, ' ')} ${m.attachments.map(a => String(a.name ?? '')).join(' ')}`)
        const asked = words(plain)
        return plain.startsWith('"') ? ` ${held.join(' ')} `.includes(` ${asked.join(' ')} `) : asked.every(word => (/\*$/.test(plain) ? held.some(one => one.startsWith(word)) : held.includes(word)))
      }
      if (sent !== undefined) {
        const [at, start] = [m.at, Date.parse(`${day}T00:00:00Z`)]
        const end = start + 86_400_000
        return sign === '>' ? at >= end : sign === '>=' ? at >= start : sign === '<' ? at < start : sign === '<=' ? at < end : at >= start && at < end
      }
      const text = bare(value!)
      const kind = scope!.toLowerCase()
      if (kind === 'from') return m.by !== null && isNamed(m.by, text)
      if (kind === 'to') return place.members.some(one => one.person?.key !== m.by?.key && isNamed(one, text))
      if (kind === 'hasattachment') return (m.attachments.length > 0) === (text === 'true')
      const mentioned = (m.mentions ?? []).map(one => (isRecord(one.mentioned) && isRecord(one.mentioned.user) ? String(one.mentioned.user.id) : ''))
      if (kind === 'ismentioned') return mentioned.includes(entraId(c.person!)) === (text === 'true')
      return mentioned.some(id => id.replaceAll('-', '') === text)
    })
    const all = [...rooms().teams().flatMap(team => team.channels), ...rooms().chats()].filter(place => isIn(place, c.person))
      .flatMap(place => seen(place, c.person).filter(m => !m.deleted && !m.event && fits(place, m)).map(m => ({ place, m }))).sort((a, b) => b.m.at - a.m.at)
    const page = all.slice(Number(from), Number(from) + Number(size))
    const hits = page.map(({ place, m }, at) => ({
      hitId: Buffer.from(`${place.id}/${m.id}`).toString('base64'), rank: Number(from) + at + 1, summary: (m.html ?? m.text).replace(/<[^>]*>/g, ' ').trim().slice(0, 200),
      resource: {
        '@odata.type': '#microsoft.graph.chatMessage', id: m.id, etag: String(changedAt(m)), createdDateTime: time(m.at), lastModifiedDateTime: time(changedAt(m)), subject: m.subject ?? '', importance: 'normal', webLink: `https://outlook.office365.com/owa/?ItemID=${m.id}`,
        ...(m.replyTo === null ? {} : { replyToId: m.replyTo }), from: { emailAddress: m.by ? { name: m.by.name, address: m.by.email } : { name: 'Nexgile' } },
        channelIdentity: place.team ? { teamId: place.team.groupId, channelId: place.id } : {}, ...(place.team ? {} : { chatId: place.id }),
      },
    }))
    // "the total property contains the number of results on the page, not the total number of matching results"
    return { status: 200, body: { value: [{ searchTerms: terms.flatMap(term => (term[6] === undefined ? [] : words(term[6]))), hitsContainers: [{ hits, total: hits.length, moreResultsAvailable: Number(from) + hits.length < all.length }] }] } }
  }

  const ofApp = (needs: string[]) => needs.map(name => `${name}.All`)
  const CHATS = ['Chat.ReadBasic', 'Chat.Read', 'Chat.ReadWrite']
  const READS = { channel: ['ChannelMessage.Read.All', 'ChannelMessage.ReadWrite', 'Group.Read.All', 'Group.ReadWrite.All'], chat: ['Chat.Read', 'Chat.ReadWrite'] }
  const SEND = { channel: ['ChannelMessage.Send', 'Group.ReadWrite.All'], chat: ['ChatMessage.Send', 'Chat.ReadWrite', 'Group.ReadWrite.All'] }
  const IN_CHANNEL = '/teams/{team}/channels/{channel}/messages'
  const one = (c: GraphCall): Answer => {
    const place = placeOf(c)
    const message = messageOf(c, place)
    onceASecond(c, place, c.person)
    if ([...c.query.keys()].length > 0) throw failure(400, 'BadRequest', 'Query options are not allowed here.')
    return { status: 200, body: { '@odata.context': `${contextOf(place)}/$entity`, ...shown(place, message, c) } }
  }
  /** What the owner of a team agreed to when the app came in: https://learn.microsoft.com/en-us/graph/api/channel-list-messages#permissions */
  const agreed: Route['agreed'] = {
    needs: ['ChannelMessage.Read.Group'],
    there(at) {
      const place = rooms().teams().find(t => t.groupId === at.team)?.channels.find(p => p.id === at.channel)
      return place ? rooms().consents(place) : []
    },
  }
  /** The same address for a message of a channel, for an answer to it, and for a message of a chat. */
  const eachMessage = (method: string, more: string, person: { channel: string[]; chat: string[] }, run: Route['run'], { app = null as { channel: string[]; chat: string[] } | null, chats = ['/chats/{chat}/messages'], isRead = false } = {}): Route[] => [
    ...['/{message}', '/{message}/replies/{reply}'].map(at => ({ on: `${method} ${IN_CHANNEL}${at}${more}`, person: person.channel, app: app?.channel ?? null, ...(isRead && { agreed }), run })),
    ...chats.map(at => ({ on: `${method} ${at}/{message}${more}`, person: person.chat, app: app?.chat ?? null, run })),
  ]
  const MINE = '~/chats/{chat}/messages'
  const REACTS = { channel: ['ChannelMessage.Send', 'Group.ReadWrite.All'], chat: ['Chat.ReadWrite', 'ChatMessage.Send'] }

  return {
    speaks: 'teams',
    routes: [
      { on: `GET ${IN_CHANNEL}`, person: READS.channel, app: READS.channel.filter(name => name !== 'ChannelMessage.ReadWrite'), agreed, run: ofChannel },
      { on: `POST ${IN_CHANNEL}`, person: SEND.channel, app: null, run: c => write(c, channelOf(c), null) },
      { on: `GET ${IN_CHANNEL}/{message}/replies`, person: READS.channel, app: READS.channel.filter(name => name !== 'ChannelMessage.ReadWrite'), agreed, run: answersOf },
      { on: `POST ${IN_CHANNEL}/{message}/replies`, person: SEND.channel, app: null, run(c) {
        const place = channelOf(c)
        return write(c, place, parentOf(c, place))
      } },
      ...eachMessage('GET', '', READS, one, { app: { channel: ['ChannelMessage.Read.All', 'Group.Read.All', 'Group.ReadWrite.All'], chat: ofApp(['Chat.Read', 'Chat.ReadWrite']) }, chats: ['/chats/{chat}/messages', MINE], isRead: true }),
      // the picture itself: https://learn.microsoft.com/en-us/graph/api/chatmessagehostedcontent-get
      ...eachMessage('GET', '/hostedContents/{picture}/$value', { channel: ['ChannelMessage.Read.All', 'Group.Read.All', 'Group.ReadWrite.All'], chat: READS.chat }, (c) => {
        const place = placeOf(c)
        const message = messageOf(c, place)
        onceASecond(c, place, c.person)
        const picture = message.deleted ? undefined : message.pictures?.find(one => one.id === c.at.picture)
        if (!picture) throw failure(404, 'NotFound', 'The hosted content is not there.')
        return { status: 200, headers: { 'content-type': picture.type }, body: picture.bytes }
      }, { app: { channel: ['ChannelMessage.Read.All', 'Group.Read.All', 'Group.ReadWrite.All'], chat: ofApp(['Chat.Read', 'Chat.ReadWrite']) }, isRead: true }),
      ...eachMessage('PATCH', '', { channel: ['ChannelMessage.ReadWrite', 'Group.ReadWrite.All'], chat: ['Chat.ReadWrite'] }, edit),
      // a message of a chat goes at the address of whoever wrote it
      ...eachMessage('POST', '/softDelete', { channel: ['ChannelMessage.ReadWrite'], chat: ['Chat.ReadWrite'] }, remove, { chats: [MINE] }),
      ...eachMessage('POST', '/undoSoftDelete', { channel: ['ChannelMessage.ReadWrite'], chat: ['Chat.ReadWrite'] }, bringBack, { chats: [MINE] }),
      ...eachMessage('POST', '/setReaction', REACTS, reacts(true)),
      ...eachMessage('POST', '/unsetReaction', REACTS, reacts(false)),
      ...['GET ~/chats', 'GET /chats'].map(on => ({ on, person: CHATS, app: on === 'GET /chats' ? null : ofApp(CHATS), run(c: GraphCall) {
        const person = c.owner?.person ?? c.person
        if (c.person) slow(c, `${c.person.key}/chats`, 1, 1)
        return base.list(c, rooms().chats().filter(p => isIn(p, person)).map(p => chatShown(p, c)), { usual: 20, most: 50, context: 'chats' })
      } })),
      { on: 'POST /chats', person: ['Chat.Create', 'Chat.ReadWrite'], app: ['Chat.Create'], run: create },
      { on: 'GET /chats/{chat}', person: CHATS, app: ofApp(CHATS), run(c) {
        const place = chatOf(c)
        slow(c, place.id, 1, 1)
        return base.one(c, chatShown(place, c))
      } },
      ...['/chats/{chat}/messages', MINE].map(at => ({ on: `GET ${at}`, person: READS.chat, app: ofApp(READS.chat), run: ofChat })),
      { on: 'POST /chats/{chat}/messages', person: SEND.chat, app: null, run: c => write(c, chatOf(c), null) },
      { on: 'POST /search/query', when: body => body.includes('"chatMessage"'), person: ['Chat.Read', 'Chat.ReadWrite'], app: null, run(c) {
        // the search asks for both rights of the two kinds of messages
        if (!c.permissions.includes('ChannelMessage.Read.All')) throw failure(403, 'Forbidden', "Access to ChatMessage in Graph API requires the following permissions: Chat.Read or Chat.ReadWrite, ChannelMessage.Read.All.")
        return search(c)
      } },
    ],
    commands: {
      talks: {
        takes: '{ in, messages: [{ person, text or html, at, answers, attachments, mentions, subject, event, pictures: [{ data, type }] }] } messages that were written at certain times, into Finance/General or Refunds. A picture is base64, and stands in the html as <img src="picture:0">',
        run(input: Input) {
          onlyFields(input, 'in', 'messages')
          const asked = textIn(input, 'in').toLowerCase()
          const place = [...rooms().teams().flatMap(team => team.channels), ...rooms().chats()].find(p => (p.team ? `${p.team.name}/${p.name}` : p.name).toLowerCase() === asked)
          if (!place || !Array.isArray(input.messages)) throw new BadCommand('in is a channel such as Finance/General or a chat, and messages is a list')
          const put = (one: unknown, parent: Message | null): Message => {
            if (!isRecord(one)) throw new BadCommand('a message is an object')
            onlyFields(one, 'person', 'text', 'html', 'at', 'answers', 'attachments', 'mentions', 'subject', 'event', 'pictures')
            const at = typeof one.at === 'string' ? Date.parse(one.at) : base.around.now().getTime()
            const html = typeof one.html === 'string' ? one.html : undefined
            const message = rooms().add(place, { by: one.person === undefined ? null : personOf(one.person), text: html?.replace(/<[^>]*>/g, '') ?? String(one.text ?? ''), at, ...(html !== undefined && { html }), ...(Array.isArray(one.attachments) && { attachments: one.attachments as Record<string, unknown>[] }), ...(Array.isArray(one.mentions) && { mentions: one.mentions as Record<string, unknown>[] }), ...(typeof one.subject === 'string' && { subject: one.subject }), ...(isRecord(one.event) && { event: one.event }), ...(Array.isArray(one.pictures) && { pictures: (one.pictures as { data?: unknown; type?: unknown }[]).map(({ data, type }, n) => ({ id: Buffer.from(`id=x_0-weu-d1-${at}-${n},type=1,url=https://eu-api.asm.skype.com/v1/objects/0/views/imgo`).toString('base64'), type: String(type ?? 'image/png'), bytes: new Uint8Array(Buffer.from(String(data), 'base64')) })) }), ...(parent && { root: parent.id, replyTo: parent.id }) })
            for (const answer of Array.isArray(one.answers) ? one.answers : []) put(answer, message)
            return message
          }
          return { ids: input.messages.map(one => put(one, null).id) }
        },
      },
    },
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
