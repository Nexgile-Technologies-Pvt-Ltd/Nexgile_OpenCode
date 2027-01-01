/**
 * What people write in the channels and chats of Teams: https://learn.microsoft.com/en-us/graph/api/resources/chatmessage. A person reads what they
 * may read in Teams themselves, and an administrator of the company has to allow it for channels.
 *
 * Graph gives the messages of a channel only from the newest talk backwards, 50 talks with their answers at once, and takes one request a second for a
 * channel. So a function reads from the end, gives the newest ones that there is room for, and says from where it goes on.
 */
import { mediaTypeOf } from '@nexgile/agent-spec/schema'
import { BadInput } from '../../calls/fill.ts'
import type { Json, JsonObject } from '../../json.ts'
import { instant, jsonIn, sent, timeIn } from '../asking.ts'
import { filled, isText } from '../common.ts'
import type { AppFunction, AskHow, FunctionParts } from '../index.ts'
import { readTeams, type TeamsAttachment, type TeamsBody, type TeamsMention } from '../texts/teams-read.ts'
import { listed, timeOf } from './common.ts'
import { beginningIn, type Channel, channelIn, chatIn, linkInChat, type MessagePlace, messageIn, numberOf, oneASecond } from './talk-places.ts'

interface Identity { id?: string | null; displayName?: string | null }
export interface Message {
  id: string
  replyToId?: string | null
  messageType?: string
  createdDateTime: string
  lastModifiedDateTime?: string | null
  lastEditedDateTime?: string | null
  deletedDateTime?: string | null
  subject?: string | null
  from?: { user?: Identity | null; application?: Identity | null; device?: Identity | null } | null
  body?: TeamsBody | null
  attachments?: TeamsAttachment[] | null
  mentions?: TeamsMention[] | null
  reactions?: Array<{ reactionType?: string | null }> | null
  webUrl?: string | null
  replies?: Message[]
  'replies@odata.nextLink'?: string
}

/** Texts are long, and one page has up to 50 talks with 200 answers each. */
const MOST_PAGE = 50 * 1024 * 1024
export const TALKS = 50
/** What `$expand=replies` gives of one talk. */
export const ANSWERS = 200
/** So many pages take half a minute. */
const MOST_PAGES = 20
const IN_CHANNEL = '/teams/{team}/channels/{channel}/messages'
const ANSWERS_OF = `${IN_CHANNEL}/{first}/replies`

const at = (text: string | null | undefined): number => (isText(text) ? Date.parse(text) : Number.NaN)
export const writtenAt = ({ createdDateTime }: Message): number => at(createdDateTime)
const changedAt = (one: Message): number => Math.max(writtenAt(one), at(one.lastModifiedDateTime) || 0)
/** What Teams itself notes in a channel, such as that somebody has come, is no message of anybody. */
export const isMessage = ({ messageType, id }: Message): boolean => isText(id) && messageType === 'message'

/** The old names of six reactions, from before every sign was one: https://learn.microsoft.com/en-us/graph/api/resources/chatmessagereaction */
const SIGNS: Readonly<Record<string, string>> = { like: '👍', heart: '❤️', laugh: '😆', surprised: '😮', sad: '🙁', angry: '😡' }
function reactionsOf({ reactions }: Message): JsonObject[] {
  const counted = new Map<string, number>()
  for (const { reactionType } of reactions ?? []) if (isText(reactionType)) counted.set(SIGNS[reactionType] ?? reactionType, (counted.get(SIGNS[reactionType] ?? reactionType) ?? 0) + 1)
  return [...counted].map(([sign, times]) => ({ sign, times }))
}
export function shownMessage(one: Message, place: { chat: string } | null): JsonObject {
  const { from, id, subject, webUrl } = one
  const isDeleted = isText(one.deletedDateTime)
  const { text, files, mentions, pictures } = readTeams(one.body, one.attachments ?? [], one.mentions ?? [])
  const who = from?.user ?? from?.application ?? from?.device ?? null
  return {
    message: id, answerTo: one.replyToId ?? null, writtenBy: who?.displayName ?? null, writer: from?.user?.id ?? null, isBot: !from?.user && who !== null,
    writtenAt: timeOf(one.createdDateTime), changedAt: isText(one.lastEditedDateTime) ? timeOf(one.lastEditedDateTime) : null, isDeleted, subject: subject || null, text,
    files: files.map(({ name, address }) => ({ name, address })), pictures, mentions: mentions.map(({ name, kind }) => ({ name, kind })), reactions: isDeleted ? [] : reactionsOf(one),
    link: webUrl || (place === null ? null : linkInChat(place.chat, id)),
  }
}

/** From when to when. Null: it does not say. */
export interface Times { since: number | null; until: number | null }
function timesIn({ since, until }: JsonObject): Times {
  const times = { since: isText(since) ? timeIn(since, 'since') : null, until: isText(until) ? timeIn(until, 'until') : null }
  if (times.since !== null && times.until !== null && times.since >= times.until) throw new BadInput('"since" has to be before "until".')
  return times
}
const goOn = (parts: FunctionParts, what: string, until: number): void => parts.note(`${what} Read on with "until": "${new Date(until).toISOString()}".`)

/** The answers of a talk that are older than those which came with it, back to `since`, until there are `enough`. */
async function olderAnswers(parts: Pick<FunctionParts, 'ask'>, link: string, since: number, enough: number, spaced: AskHow['spaced']): Promise<Message[]> {
  const all: Message[] = []
  for (let next: string | undefined = link; next !== undefined && all.length < enough;) {
    const page = jsonIn(await parts.ask({ method: 'GET', path: '/' }, {}, { link: next, asFile: MOST_PAGE, spaced })) as unknown as { value: Message[]; '@odata.nextLink'?: string }
    all.push(...page.value)
    next = page.value.some((one) => changedAt(one) >= since) ? page['@odata.nextLink'] : undefined
  }
  return all
}

export interface Look { most: number; withAnswers: boolean; pages?: number }
/**
 * The talks that moved in this time, from the one that moved last backwards. In each one its first message, and then its answers as they were written.
 * The answers are asked for also when nobody wants them: a new one brings an old talk to the front.
 */
export async function talksIn(parts: Pick<FunctionParts, 'ask' | 'wait' | 'now'>, channel: Channel, { since, until }: Times, { most, withAnswers, pages: mostPages = MOST_PAGES }: Look): Promise<{ talks: Message[][]; goesOnAt: number | null; isCut: boolean }> {
  const spaced = oneASecond(IN_CHANNEL, channel.channel)
  const [from, to] = [since ?? -Infinity, until ?? Infinity]
  const isNew = (one: Message) => writtenAt(one) >= from || at(one.lastEditedDateTime) >= from
  const talks: Message[][] = []
  let [room, goesOnAt, isCut, isOver, oldest] = [most, null as number | null, false, false, to]
  const { more } = await listed<Message>(parts, IN_CHANNEL, Infinity, { values: { ...channel }, query: { $expand: 'replies' }, page: TALKS, isSome: true, asFile: MOST_PAGE, spaced, stop: (pages) => isOver || pages >= mostPages }, async (page) => {
    for (const first of page) {
      const given = (first.replies ?? []).filter(isMessage)
      const moved = Math.max(changedAt(first), ...given.map(changedAt))
      if (moved < from) isOver = true
      if (isOver) break
      oldest = Math.min(oldest, moved)
      if (moved >= to || !isMessage(first)) continue
      const link = first['replies@odata.nextLink']
      const isLonger = withAnswers && isText(link) && given.every((one) => changedAt(one) >= from)
      const older = isLonger ? await olderAnswers(parts, link, from, room + 1 - given.length, oneASecond(ANSWERS_OF, channel.channel)) : []
      const answers = withAnswers ? [...given, ...older.filter(isMessage)].filter(isNew).sort((a, b) => writtenAt(a) - writtenAt(b)) : []
      // a reaction moves a talk too, and says nothing new
      if (answers.length === 0 && since !== null && !isNew(first)) continue
      const size = 1 + answers.length
      if (size > room) {
        isOver = true
        // one that is longer than everything there is room for comes with its newest answers
        if (talks.length > 0) goesOnAt = movedAt(talks.at(-1)!)
        else {
          isCut = true
          talks.push([first, ...(room > 1 ? answers.slice(1 - room) : [])])
        }
        break
      }
      room -= size
      talks.push([first, ...answers])
    }
    return []
  })
  if (!isOver && more) goesOnAt = oldest
  return { talks, goesOnAt, isCut }
}
/** When a talk moved last. */
const movedAt = (talk: readonly Message[]): number => Math.max(...talk.map(changedAt))

const readChannel: AppFunction = async (parts) => {
  const { input, limit } = parts
  const channel = channelIn(input.channel)
  const { talks, goesOnAt, isCut } = await talksIn(parts, channel, timesIn(input), { most: limit, withAnswers: input.answers !== false })
  if (goesOnAt !== null) goOn(parts, 'There are older ones.', goesOnAt)
  if (isCut) parts.note(`This talk has more answers than there was room for, and these are the newest ones. "read-answers" gives the others.`)
  return { messages: talks.toReversed().flat().map((one) => shownMessage(one, null)), more: goesOnAt !== null || isCut }
}

/** The newest ones of a list, as they were written. The list goes backwards by `isBy`, so nothing on its next pages was written after the last one of it. `older`: there are more before them. */
async function newestOf(parts: FunctionParts, path: string, values: JsonObject, query: Record<string, string>, { since, until }: Times, isBy: (one: Message) => number): Promise<{ messages: Message[]; older: boolean }> {
  const found: Message[] = []
  let isOver = false
  const { more } = await listed<Message>(parts, path, Infinity, { values, query, page: TALKS, isSome: true, asFile: MOST_PAGE, spaced: oneASecond(path, String(values.chat ?? values.channel)), stop: (pages) => isOver || pages >= MOST_PAGES }, (page) => {
    found.push(...page.filter((one) => isMessage(one) && writtenAt(one) >= (since ?? -Infinity) && writtenAt(one) < (until ?? Infinity)))
    found.sort((a, b) => writtenAt(b) - writtenAt(a))
    const reached = Math.min(...page.map(isBy))
    const next = found[parts.limit]
    isOver = (since !== null && reached < since) || (next !== undefined && writtenAt(next) >= reached)
    return []
  })
  return { messages: found.slice(0, parts.limit).reverse(), older: found.length > parts.limit || (more && !isOver) }
}
const readAnswers: AppFunction = async (parts) => {
  const { input } = parts
  const channel = channelIn(input.channel)
  const first = beginningIn(input.message, channel.channel, 'message')
  if (first === null) throw new BadInput('"message" is needed: the one that begins the talk.')
  // the answers come by their last change, so one that was changed later stands before newer ones
  const { messages, older } = await newestOf(parts, ANSWERS_OF, { ...channel, first }, {}, timesIn(input), changedAt)
  if (older) goOn(parts, 'There are older ones.', messages.length > 0 ? writtenAt(messages[0]!) : timesIn(input).until ?? parts.now().getTime())
  return { messages: messages.map((one) => shownMessage(one, null)), more: older }
}
const readChat: AppFunction = async (parts) => {
  const { input } = parts
  const [chat, times] = [chatIn(String(input.chat)), timesIn(input)]
  const query = { $orderby: 'createdDateTime desc', ...(times.until !== null && { $filter: `createdDateTime lt ${new Date(times.until).toISOString()}` }) }
  const { messages, older } = await newestOf(parts, '/chats/{chat}/messages', { chat }, query, times, writtenAt)
  if (older) goOn(parts, 'There are older ones.', messages.length > 0 ? writtenAt(messages[0]!) : times.until ?? parts.now().getTime())
  return { messages: messages.map((one) => shownMessage(one, { chat })), more: older }
}

/** The message as it stands there now. */
export async function messageAt(parts: Pick<FunctionParts, 'ask'>, place: MessagePlace): Promise<Message> {
  const { value } = await parts.ask({ method: 'GET', path: place.path }, place.values, { spaced: oneASecond(place.path, place.chat ?? place.channel!.channel) })
  const one = value as unknown as Message
  if (!isText(one?.id)) throw new TypeError('This is no message.')
  return one
}
const placeOf = ({ channel, chat }: MessagePlace): JsonObject => ({ channel: channel === null ? null : numberOf(channel), chat })
const readMessage: AppFunction = async (parts) => {
  const place = messageIn(parts.input)
  const one = await messageAt(parts, place)
  if (!isMessage(one)) throw new BadInput('This is a note of Teams itself, such as that somebody has come, and no message.')
  return { ...shownMessage(one, place.chat === null ? null : { chat: place.chat }), ...placeOf(place) }
}
/** Teams does not say of what kind a picture is, so its first bytes do. */
const PICTURES = { png: /^\x89PNG/, jpg: /^\xff\xd8\xff/, gif: /^GIF8/, webp: /^RIFF.{4}WEBP/s, bmp: /^BM.{12}/s } as const
function pictureIn(bytes: Uint8Array): keyof typeof PICTURES | null {
  const begin = String.fromCharCode(...bytes.subarray(0, 16))
  return (Object.keys(PICTURES) as (keyof typeof PICTURES)[]).find((kind) => PICTURES[kind].test(begin)) ?? null
}
/** A picture that lies at Teams itself. Files lie in SharePoint and OneDrive, and "read-file" reads them. */
const readPicture: AppFunction = async (parts) => {
  const place = messageIn(parts.input)
  const { file } = await parts.ask({ method: 'GET', path: `${place.path}/hostedContents/{picture}/$value` }, { ...place.values, picture: parts.input.picture! }, { asFile: 25 * 1024 * 1024, spaced: oneASecond(`${place.path}/hostedContents`, place.chat ?? place.channel!.channel) })
  const kind = pictureIn(file!.bytes)
  // the same address also gives the lines of code that somebody has put into a message
  if (kind === null) throw new BadInput('What lies there is no picture.')
  return { picture: parts.keep({ name: `picture-${place.message}.${kind}`, type: kind === 'jpg' ? 'image/jpeg' : `image/${kind}`, bytes: file!.bytes }) }
}

// ── Searching ────────────────────────────────────────────────────────────────────────

interface Hit { summary?: string; resource?: Message & { chatId?: string; channelIdentity?: { teamId?: string; channelId?: string }; webLink?: string; from?: { emailAddress?: { name?: string; address?: string } } } }
/** A page of messages has at most 25: https://learn.microsoft.com/en-us/graph/api/resources/search-api-overview#page-search-results */
const HITS = 25
/** A word that people type is looked for as it is: a sign or a word such as "from:" would be an order to the search. */
const wordsFor = (text: string): string[] => text.split(/\s+/).map((word) => word.replaceAll('"', '')).filter((word) => /[\p{L}\p{N}]/u.test(word)).map((word) => `"${word}"`)
const findMessages: AppFunction = async (parts) => {
  const { input, limit } = parts
  const { since, until } = timesIn(input)
  const day = (time: number) => instant(time).slice(0, 10)
  const terms = [
    ...wordsFor(isText(input.words) ? input.words : ''),
    ...(isText(input.from) ? [`from:"${input.from.replaceAll('"', '').trim()}"`] : []),
    ...(input.namesMe === true ? ['IsMentioned:true'] : []),
    ...(input.hasFiles === true ? ['hasAttachment:true'] : []),
    // the search knows days and no hours, so the times are looked at once more below
    ...(since === null ? [] : [`sent>=${day(since)}`]), ...(until === null ? [] : [`sent<=${day(until)}`]),
  ]
  if (terms.length === 0) throw new BadInput('Say what to look for: words, who wrote it, or a time.')
  const messages: JsonObject[] = []
  let isMore = true
  for (let from = 0; isMore && messages.length <= limit && from < MOST_PAGES * HITS; from += HITS) {
    const body = { requests: [{ entityTypes: ['chatMessage'], query: { queryString: terms.join(' AND ') }, from, size: HITS }] }
    const { value } = await sent(parts, 'POST', '/search/query', { body, how: { mayRepeat: true } })
    const box = (value as unknown as { value?: Array<{ hitsContainers?: Array<{ hits?: Hit[]; moreResultsAvailable?: boolean }> }> }).value?.[0]?.hitsContainers?.[0]
    if (box === undefined) throw new TypeError('This is no answer of a search.')
    for (const { resource, summary } of box.hits ?? []) {
      if (resource === undefined || !isText(resource.id)) continue
      const time = writtenAt(resource)
      if (time < (since ?? -Infinity) || time >= (until ?? Infinity)) continue
      const { teamId, channelId } = resource.channelIdentity ?? {}
      const channel = isText(teamId) && isText(channelId) ? `${teamId}/${channelId}` : null
      const chat = channel === null && isText(resource.chatId) ? resource.chatId : null
      const who = resource.from?.emailAddress
      messages.push({
        message: resource.id, answerTo: isText(resource.replyToId) ? resource.replyToId : null, channel, chat, writtenBy: who?.name ?? who?.address ?? null, writtenAt: timeOf(resource.createdDateTime), subject: resource.subject || null,
        text: plain(summary ?? ''), link: chat !== null ? linkInChat(chat, resource.id) : channel === null ? null : linkInChannel({ team: teamId!, channel: channelId! }, resource),
      })
    }
    isMore = box.moreResultsAvailable === true
  }
  return { messages, more: isMore }
}
/** The search marks what it has found: "<c0>invoice</c0> 4711<ddd/>". */
const plain = (summary: string): string => summary.replaceAll(/<\/?c\d+>/g, '').replaceAll(/<ddd\/>/g, '…').replaceAll(/\s+/g, ' ').trim()
/** `https://learn.microsoft.com/en-us/microsoftteams/platform/concepts/build-and-test/deep-link-teams`: the search gives an address of Outlook in place of this one. */
const linkInChannel = ({ team, channel }: Channel, { id, replyToId }: Message): string | null => filled`https://teams.microsoft.com/l/message/${encodeURIComponent(channel)}/${id}?groupId=${team}&parentMessageId=${isText(replyToId) ? replyToId : id}`

export const RUN: Readonly<Record<string, AppFunction>> = { 'read-channel-messages': readChannel, 'read-answers': readAnswers, 'read-chat-messages': readChat, 'read-message': readMessage, 'read-message-picture': readPicture, 'find-messages': findMessages }
