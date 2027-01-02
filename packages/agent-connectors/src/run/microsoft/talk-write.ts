/**
 * Writing in Teams in the name of a person: a message with people, a channel, a card and files in it, an answer in its talk, and what somebody can do with
 * an own message afterwards. https://learn.microsoft.com/en-us/graph/api/chatmessage-post
 *
 * Teams takes no key against repeats. So after a lost answer the function looks among the newest messages of the account whether its own is there. Without
 * the right to read there, nobody can say it, and a person decides.
 */
import { BadInput, ChangedThere, NotAllowed, NotYet } from '../../calls/fill.ts'
import type { Json, JsonObject } from '../../json.ts'
import { instant, isAddress, jsonIn, refusalIn, sent, textsIn } from '../asking.ts'
import { isText } from '../common.ts'
import type { AppFunction, FunctionParts } from '../index.ts'
import type { Show, ShownBefore, ShowParts } from '../shown.ts'
import { readTeams, type TeamsAttachment } from '../texts/teams-read.ts'
import { writeTeams } from '../texts/teams.ts'
import { type Block, meantTree } from '../texts/there.ts'
import { timeOf } from './common.ts'
import { type DriveItem, nameIn, placed } from './files.ts'
import { calledAs, peopleBy, peopleWith, type User } from './people.ts'
import { beginningIn, type Channel, channelIn, chatIn, GUID, isChat, linkInChat, type MessagePlace, messageIn, numberOf, oneASecond } from './talk-places.ts'
import { type Message, messageAt, shownMessage, writtenAt } from './talk-read.ts'

/** "Approximately 100 KB per post": https://learn.microsoft.com/en-us/microsoftteams/limits-specifications-teams */
const MOST_BYTES = 100 * 1024
const CARD = 'application/vnd.microsoft.card.adaptive'

/** Where a message goes. `answerTo`: the message that begins the talk. */
interface Goes { channel: Channel | null; chat: string | null; answerTo: string | null }
const pathOf = ({ channel, answerTo }: Goes): string => (channel === null ? '/chats/{chat}/messages' : `/teams/{team}/channels/{channel}/messages${answerTo === null ? '' : '/{first}/replies'}`)
const valuesOf = ({ channel, chat, answerTo }: Goes): JsonObject => ({ ...channel, ...(chat !== null && { chat }), ...(answerTo !== null && { first: answerTo }) })
const placeOf = ({ channel, chat, answerTo }: Goes): JsonObject => ({ ...(channel !== null && { channel: numberOf(channel), answerTo }), ...(chat !== null && { chat }) })

// ── What it says ───────────────────────────────────────────────────────────────────────

/** Everybody whom the text names, by the mail address or the number that stands there. */
async function peopleIn(parts: Pick<FunctionParts, 'ask'>, blocks: readonly Block[]): Promise<Map<string, User>> {
  const named = new Set<string>()
  writeTeams(blocks, (id) => (named.add(id), { id, name: id }))
  const isNumber = (one: string) => new RegExp(`^${GUID}$`, 'i').test(one)
  const [numbers, mails] = [[...named].filter(isNumber), [...named].filter((one) => !isNumber(one))]
  const wrong = mails.find((mail) => !isAddress(mail))
  if (wrong !== undefined) throw new BadInput(`"${wrong}" is no mail address. Somebody is named like this: [@Name](mention:name@example.com).`)
  const [byMail, byNumber] = [await peopleWith(parts, mails), await peopleBy(parts, numbers)]
  return new Map([...mails.map((mail, at): [string, User] => [mail, byMail[at]!]), ...numbers.map((number, at): [string, User] => [number, byNumber[at]!])])
}
/** Who hears of it beside the people whom it names. */
async function calledIn(parts: Pick<FunctionParts, 'ask'>, call: Json | undefined, { channel, chat }: Goes): Promise<{ id: string; name: string; kind: string } | null> {
  if (!isText(call)) return null
  if (chat !== null) {
    if (call !== 'chat') throw new BadInput('In a chat, "call" can only be "chat".')
    return { id: chat, name: 'Everyone', kind: 'chat' }
  }
  if (call === 'chat') throw new BadInput('In a channel, "call" is "channel" or "team".')
  const path = call === 'team' ? '/teams/{team}' : '/teams/{team}/channels/{channel}'
  const { value } = await parts.ask({ method: 'GET', path, query: { $select: 'id,displayName' } }, { ...channel! }, call === 'team' ? {} : { spaced: oneASecond(path, channel!.channel) })
  const { displayName } = value as { displayName?: string }
  if (!isText(displayName)) throw new TypeError('Teams did not say what this is called.')
  return { id: call === 'team' ? channel!.team : channel!.channel, name: displayName, kind: call }
}
/** In a card, a sign of Markdown would make a link or a list out of what a system or a person wrote. */
const asIs = (text: string): string => text.replaceAll(/[\\`*_[\]()#+\-!~>]/g, (sign) => `\\${sign}`)
/** https://adaptivecards.io/explorer/AdaptiveCard.html, in the version that Teams shows everywhere. */
function cardOf(card: JsonObject): TeamsAttachment & { id: string } {
  const { title, facts = [], link, linkTitle } = card as { title?: string; facts?: Array<{ name: string; value: string }>; link?: string; linkTitle?: string }
  if (!isText(title) && facts.length === 0 && !isText(link)) throw new BadInput('The card says nothing. Give it a title, facts or a link.')
  if (isText(link) && (!URL.canParse(link) || !/^https:$/.test(new URL(link).protocol))) throw new BadInput('The link of the card has to begin with "https://".')
  if (isText(linkTitle) && !isText(link)) throw new BadInput('The card has words for a link and no link.')
  const content = {
    type: 'AdaptiveCard', $schema: 'http://adaptivecards.io/schemas/adaptive-card.json', version: '1.4',
    body: [
      ...(isText(title) ? [{ type: 'TextBlock', text: asIs(title), weight: 'Bolder', size: 'Medium', wrap: true }] : []),
      ...(facts.length > 0 ? [{ type: 'FactSet', facts: facts.map(({ name, value }) => ({ title: asIs(name), value: asIs(value) })) }] : []),
    ],
    ...(isText(link) && { actions: [{ type: 'Action.OpenUrl', title: isText(linkTitle) ? linkTitle : new URL(link).hostname, url: link }] }),
  }
  return { id: 'card', contentType: CARD, contentUrl: null, content: JSON.stringify(content), name: null }
}
interface Said { html: string; mentions: JsonObject[]; attachments: TeamsAttachment[] }
/** `files`: those that lie in SharePoint or OneDrive already. */
async function saidIn(parts: Pick<FunctionParts, 'ask' | 'input'>, goes: Goes, files: readonly TeamsAttachment[]): Promise<Said> {
  const { input } = parts
  const blocks = meantTree(isText(input.text) ? input.text : '')
  const people = await peopleIn(parts, blocks)
  const { html, mentions } = writeTeams(blocks, (id) => ({ id: people.get(id)!.id, name: people.get(id)!.displayName || calledAs(people.get(id)!) }))
  const called = await calledIn(parts, input.call, goes)
  const attachments = [...(typeof input.card === 'object' && input.card !== null ? [cardOf(input.card as JsonObject)] : []), ...files]
  if (html === '' && attachments.length === 0) throw new BadInput('The text is empty.')
  return {
    html: `${called === null ? '' : `<p><at id="${mentions.length}">${escaped(called.name)}</at></p>`}${html}${attachments.map(({ id }) => `<attachment id="${id}"></attachment>`).join('')}`,
    mentions: [
      ...mentions.map(({ id, person }) => ({ id, mentionText: person.name, mentioned: { user: { displayName: person.name, id: person.id, userIdentityType: 'aadUser' } } })),
      ...(called === null ? [] : [{ id: mentions.length, mentionText: called.name, mentioned: { conversation: { id: called.id, displayName: called.name, conversationIdentityType: called.kind } } }]),
    ],
    attachments,
  }
}
const escaped = (text: string): string => text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
function bodyFor({ html, mentions, attachments }: Said, subject: string | null): JsonObject {
  const body: JsonObject = {
    body: { contentType: 'html', content: html }, ...(mentions.length > 0 && { mentions }), ...(attachments.length > 0 && { attachments: attachments as unknown as Json[] }), ...(subject !== null && { subject }),
  }
  if (new TextEncoder().encode(JSON.stringify(body)).byteLength > MOST_BYTES) throw new BadInput('The text is too long: Teams takes at most 100 KB in one message, with all its marks.')
  return body
}

// ── Files with it ──────────────────────────────────────────────────────────────────────

/** Where Teams itself puts what somebody sends in a chat. */
const FOLDER_OF_CHATS = 'Microsoft Teams Chat Files'
interface Folder { library: string; folder: string }
async function folderFor(parts: FunctionParts, { channel }: Goes): Promise<Folder> {
  if (channel !== null) {
    const { value } = await parts.ask({ method: 'GET', path: '/teams/{team}/channels/{channel}/filesFolder' }, { ...channel })
    const { id, parentReference } = value as unknown as DriveItem
    if (!isText(id) || !isText(parentReference?.driveId)) throw new TypeError('Teams did not say where the files of this channel lie.')
    return { library: parentReference.driveId, folder: id }
  }
  // "fail" when it is there already: then it is the one that Teams has made
  const { status, value } = await sent(parts, 'POST', '/me/drive/root/children', { body: { name: FOLDER_OF_CHATS, folder: {}, '@microsoft.graph.conflictBehavior': 'fail' }, how: { prepares: true, mayRepeat: true, takes: [409] } })
  const folder = status === 409 ? (await parts.ask({ method: 'GET', path: '/me/drive/root:/{name}' }, { name: FOLDER_OF_CHATS })).value : value
  const { id, parentReference } = folder as unknown as DriveItem
  if (!isText(id) || !isText(parentReference?.driveId)) throw new TypeError('Graph did not say where the files of chats lie.')
  return { library: parentReference.driveId, folder: id }
}
/** Whoever is in the chat may read it: it lies in the OneDrive of the account, which nobody else sees. */
async function letThemRead(parts: FunctionParts, chat: string, { library }: Folder, file: string): Promise<void> {
  const { value } = await parts.ask({ method: 'GET', path: '/chats/{chat}/members' }, { chat })
  const me = await parts.me()
  const mails = (value as unknown as { value: Array<{ userId?: string | null; email?: string | null }> }).value.filter(({ userId, email }) => userId !== me && isText(email)).map(({ email }) => email!)
  if (mails.length === 0) return
  const body = { recipients: mails.map((email) => ({ email })), roles: ['read'], requireSignIn: true, sendInvitation: false }
  await sent(parts, 'POST', '/drives/{library}/items/{file}/invite', { values: { library, file }, body, how: { prepares: true, mayRepeat: true } })
}

/** What the next try has to know. */
interface State { files: JsonObject[]; begunAt?: string }
const stateIn = (known: JsonObject | null): State => ({ files: (known?.files as JsonObject[] | undefined) ?? [], ...(isText(known?.begunAt) && { begunAt: known.begunAt }) })

/** Puts the files of the case there, each once, and says how the message names them. */
async function filesFor(parts: FunctionParts, goes: Goes, state: State): Promise<TeamsAttachment[]> {
  const files = textsIn(parts.input.files).map((id) => parts.file(id))
  if (files.length === 0) return []
  const folder = await folderFor(parts, goes)
  const attachments: TeamsAttachment[] = []
  for (const [at, file] of files.entries()) {
    const { file: id } = await placed({
      ...parts, input: { library: folder.library, folder: folder.folder, sameName: 'keep_both' }, known: state.files[at] ?? null,
      // nobody has heard of a file before the message is there
      ask: (request, values, how) => parts.ask(request, values, { ...how, prepares: true }),
      writeDown: async (value) => {
        state.files[at] = value
        await parts.writeDown(state as unknown as JsonObject)
      },
    }, nameIn(file.name), () => file)
    if (goes.chat !== null) await letThemRead(parts, goes.chat, folder, String(id))
    const { value } = await parts.ask({ method: 'GET', path: '/drives/{library}/items/{file}', query: { $select: 'id,name,eTag,webDavUrl' } }, { library: folder.library, file: id! })
    const { name, eTag, webDavUrl } = value as unknown as DriveItem & { webDavUrl?: string }
    // "The eTag of the driveItem has a GUID that is your attachment ID. The webDavUrl of the driveItem is your attachment contentURL"
    const number = new RegExp(GUID, 'i').exec(eTag ?? '')?.[0]
    if (number === undefined || !isText(webDavUrl)) throw new TypeError('Graph did not say how a message names this file.')
    attachments.push({ id: number.toLowerCase(), contentType: 'reference', contentUrl: webDavUrl, name })
  }
  return attachments
}

// ── Sending it once ────────────────────────────────────────────────────────────────────

/** What a request that got no answer has sent is there after so long, or never comes. */
const ARRIVES = 15_000
/** Our clock and the one of Teams are not the same. */
const SKEW = 120_000
const oneLine = (text: string): string => text.replaceAll(/\s+/g, ' ').trim()
const wordsOf = ({ body, attachments, mentions }: Pick<Message, 'body' | 'attachments' | 'mentions'>): string => oneLine(readTeams(body, attachments ?? [], mentions ?? []).text)
/** The message that the try before this one has sent. Null: it is not there. */
async function ownSince(parts: FunctionParts, goes: Goes, body: JsonObject, begunAt: number): Promise<Message | null> {
  const [me, words, subject] = [await parts.me(), wordsOf(body as unknown as Message), body.subject ?? null]
  const files = ((body.attachments ?? []) as unknown as TeamsAttachment[]).filter(({ contentType }) => contentType === 'reference').map(({ id }) => id)
  const spaced = oneASecond(pathOf(goes), goes.chat ?? goes.channel!.channel)
  for (let link: string | undefined, page = 0; page < 5; page++) {
    const answer = await parts.ask({ method: 'GET', path: link === undefined ? pathOf(goes) : '/', ...(link === undefined && { query: { $top: 50 } }) }, valuesOf(goes), { ...(link !== undefined && { link }), spaced, asFile: 50 * 1024 * 1024 }).catch((error: unknown) => {
      const isClosed = ['not_allowed', 'not_found'].includes(refusalIn(error) ?? '')
      throw isClosed ? new NotYet('Whether this message has arrived cannot be seen, because the account may not read there. Look into Teams before it is sent again.') : error
    })
    const { value: all, '@odata.nextLink': next } = jsonIn(answer) as unknown as { value: Message[]; '@odata.nextLink'?: string }
    const own = all.find((one) => one.from?.user?.id === me && writtenAt(one) >= begunAt - SKEW && !isText(one.deletedDateTime) && (one.subject || null) === subject && wordsOf(one) === words
      && files.every((id) => one.attachments?.some((other) => other.id?.toLowerCase() === id)))
    if (own !== undefined) return own
    if (next === undefined || all.some((one) => Date.parse(one.lastModifiedDateTime ?? one.createdDateTime) < begunAt - SKEW)) return null
    link = next
  }
  return null
}
async function sentOnce(parts: FunctionParts, goes: Goes, subject: string | null): Promise<Message> {
  const state = stateIn(parts.known)
  const files = await filesFor(parts, goes, state)
  const body = bodyFor(await saidIn(parts, goes, files), subject)
  if (state.begunAt !== undefined) {
    const begunAt = Date.parse(state.begunAt)
    const there = await ownSince(parts, goes, body, begunAt)
    if (there !== null) return there
    const left = begunAt + ARRIVES - parts.now().getTime()
    if (left > 0) throw new NotYet('The message is not there yet, and it may still be on its way.', left)
  }
  await parts.writeDown({ ...state, begunAt: instant(parts.now().getTime()) } as unknown as JsonObject)
  const { value } = await sent(parts, 'POST', pathOf(goes), { values: valuesOf(goes), body })
  const one = value as unknown as Message
  if (!isText(one?.id)) throw new TypeError('Teams did not say which message this is.')
  return one
}
function shownSent(one: Message, goes: Goes): JsonObject {
  const { message, writtenBy, writtenAt: at, text, files, link } = shownMessage(one, goes.chat === null ? null : { chat: goes.chat })
  return { message: message!, ...placeOf(goes), writtenBy: writtenBy!, writtenAt: at!, text: text!, files: (files as JsonObject[]).map(({ name }) => name!), link: link! }
}
const subjectIn = ({ subject }: JsonObject): string | null => (isText(subject) ? subject.trim() : null)

/** `answerTo` was there before `answer-in-thread`, and packages use it. */
function channelGoes({ channel: inChannel, answerTo, subject }: JsonObject): Goes {
  const channel = channelIn(inChannel)
  const first = beginningIn(answerTo, channel.channel)
  if (first !== null && isText(subject)) throw new BadInput('An answer has no subject of its own.')
  return { channel, chat: null, answerTo: first }
}
const writeInChannel: AppFunction = async (parts) => {
  const goes = channelGoes(parts.input)
  return shownSent(await sentOnce(parts, goes, subjectIn(parts.input)), goes)
}
function answerGoes({ channel: inChannel, message }: JsonObject): Goes {
  const channel = channelIn(inChannel)
  const answerTo = beginningIn(message, channel.channel, 'message')
  if (answerTo === null) throw new BadInput('"message" is needed: the one that is answered.')
  return { channel, chat: null, answerTo }
}
const answerInThread: AppFunction = async (parts) => {
  const goes = answerGoes(parts.input)
  return shownSent(await sentOnce(parts, goes, null), goes)
}
/** Users of the company have to be named by a whole address. */
export const memberOf = (id: string, roles: readonly string[] = ['owner']): JsonObject => ({ '@odata.type': '#microsoft.graph.aadUserConversationMember', roles: [...roles], 'user@odata.bind': `https://graph.microsoft.com/v1.0/users('${id}')` })
/** The chat with one person. "If a one-on-one chat already exists, this operation returns the existing chat", and nobody sees one in which nothing has been written. */
export async function chatWith(parts: FunctionParts, person: string): Promise<string> {
  const [[found], me] = [await peopleWith(parts, [person.trim()]), await parts.me()]
  if (found!.id === me) throw new BadInput('This is the account itself. Nobody else would read it.')
  const { value } = await sent(parts, 'POST', '/chats', { body: { chatType: 'oneOnOne', members: [memberOf(String(me)), memberOf(found!.id)] }, how: { prepares: true, mayRepeat: true } })
  const chat = String((value as { id?: string } | undefined)?.id ?? '')
  if (!isChat(chat)) throw new TypeError('Teams did not say which chat this is.')
  return chat
}
const writeInChat: AppFunction = async (parts) => {
  const { input } = parts
  if (isText(input.chat) === isText(input.person)) throw new BadInput('Say either in "chat" which chat, or in "person" to whom.')
  const goes: Goes = { channel: null, chat: isText(input.chat) ? chatIn(input.chat) : await chatWith(parts, String(input.person)), answerTo: null }
  return shownSent(await sentOnce(parts, goes, null), goes)
}

/** What stands in Teams afterwards, for whoever says yes to it. */
const shownMessageBefore = (goesIn: (input: JsonObject) => Goes): Show => async (parts: ShowParts): Promise<ShownBefore> => {
  const { input } = parts
  if (isText(parts.known?.begunAt)) return { parts: [] }
  const goes = goesIn(input)
  const files = textsIn(input.files)
  const { html, mentions, attachments } = await saidIn(parts, goes, [])
  const { text } = readTeams({ contentType: 'html', content: html }, attachments, mentions as never)
  return { parts: [{ ...(subjectIn(input) !== null && { title: subjectIn(input)! }), text, ...(files.length > 0 && { files }) }] }
}

// ── What becomes of an own message ───────────────────────────────────────────────────────────

/** The own message at this place, as it stands there. */
async function ownAt(parts: FunctionParts, place: MessagePlace): Promise<Message> {
  const one = await messageAt(parts, place)
  if (one.from?.user?.id !== (await parts.me())) throw new NotAllowed('Somebody else has written this message. Only what the account itself has written can be changed.')
  return one
}
const goesOf = ({ channel, chat, answerTo }: MessagePlace): Goes => ({ channel, chat, answerTo })
const markedIn = ({ body, attachments, mentions }: Message): string => readTeams(body, (attachments ?? []).filter(({ contentType }) => contentType !== CARD), mentions ?? [], true).text
/** Writes another text into a message. Its files, its card and what it quotes stay. `isStill`: whether what stands there is what whoever asks has seen. */
async function rewritten(parts: FunctionParts, text: string, isStill: (one: Message) => boolean): Promise<JsonObject> {
  const place = messageIn(parts.input)
  const one = await ownAt(parts, place)
  if (isText(one.deletedDateTime)) throw new BadInput('This message was taken back. Bring it back first.')
  const stays = one.attachments ?? []
  const said = await saidIn({ ask: parts.ask, input: { text } }, goesOf(place), stays)
  const now = wordsOf({ body: { contentType: 'html', content: said.html }, attachments: stays, mentions: said.mentions as never })
  const before = isText(parts.known?.before) ? parts.known.before : markedIn(one)
  const isDone = parts.known !== null && wordsOf(one) === now
  if (!isDone) {
    if (!isStill(one)) throw new ChangedThere('Somebody has changed this message in the meantime, so nothing was written.')
    if (parts.known === null) await parts.writeDown({ before }, 'before')
    await sent(parts, 'PATCH', place.path, { values: place.values, body: bodyFor(said, null), how: { mayRepeat: true } })
  }
  return { message: place.message, ...placeOf(goesOf(place)), before, now: text, link: one.webUrl || (place.chat === null ? null : linkInChat(place.chat, place.message)) }
}
const changeMessage: AppFunction = (parts) => {
  const { text, was } = parts.input
  return rewritten(parts, String(text), (one) => !isText(was) || [oneLine(markedIn(one)), wordsOf(one)].includes(oneLine(was)))
}
/** The text of `change-message` from before, when nobody has changed the message since. */
const putMessageBack: AppFunction = async (parts) => {
  const { before, now } = parts.input
  const { message, channel, chat, answerTo } = (await rewritten(parts, String(before), (one) => oneLine(textOfMarks(markedIn(one))) === oneLine(textOfMarks(String(now))))) as JsonObject
  return { message: message!, ...(channel !== undefined && { channel, answerTo: answerTo! }), ...(chat !== undefined && { chat }) }
}
/** Without who is meant by a name: somebody can be named by a mail address or by a number. */
const textOfMarks = (text: string): string => text.replaceAll(/\]\(mention:[^)\s]+\)/g, '](mention)')

/** Own messages alone, and the address of one in a chat begins with whoever wrote it. */
async function takenOrBrought(parts: FunctionParts, what: 'softDelete' | 'undoSoftDelete'): Promise<JsonObject> {
  const place = messageIn(parts.input)
  const one = await ownAt(parts, place)
  const isGone = isText(one.deletedDateTime)
  if (isGone === (what === 'softDelete')) {
    if (parts.known === null) parts.note(isGone ? 'It was taken back before, so nothing was changed.' : 'It is there, so nothing was changed.')
  } else {
    if (parts.known === null) await parts.writeDown({ begun: true })
    const [path, values] = place.chat === null ? [place.path, place.values] : [`/users/{me}${place.path}`, { ...place.values, me: await parts.me() }]
    await parts.ask({ method: 'POST', path: `${path}/${what}` }, values, { mayRepeat: true })
    if (what === 'softDelete' && (one.attachments ?? []).some(({ contentType }) => contentType === 'reference')) parts.note('Its files stay where they lie, in SharePoint or in OneDrive.')
  }
  return { message: place.message, ...placeOf(goesOf(place)) }
}

/** One sign, as people choose it: https://learn.microsoft.com/en-us/graph/api/chatmessage-setreaction */
const IS_SIGN = new RegExp('^\\p{RGI_Emoji}$', 'v')
async function reacted(parts: FunctionParts, what: 'setReaction' | 'unsetReaction'): Promise<JsonObject> {
  const place = messageIn(parts.input)
  const sign = String(parts.input.sign).trim()
  if (!IS_SIGN.test(sign)) throw new BadInput('"sign" is one emoji, such as 👍.')
  if (parts.known === null) await parts.writeDown({ begun: true })
  // whoever takes one back that is not there any more gets a no, and the try before this one has taken it back
  const isGone = what === 'unsetReaction' && parts.known !== null
  await sent(parts, 'POST', `${place.path}/${what}`, { values: place.values, body: { reactionType: sign }, how: { mayRepeat: true, ...(isGone && { takes: [400] }) } })
  return { message: place.message, ...placeOf(goesOf(place)), sign }
}

export const RUN: Readonly<Record<string, AppFunction>> = {
  'write-in-channel': writeInChannel, 'answer-in-thread': answerInThread, 'write-to-chat': writeInChat, 'change-message': changeMessage, 'put-message-back': putMessageBack,
  'take-message-back': (parts) => takenOrBrought(parts, 'softDelete'), 'bring-message-back': (parts) => takenOrBrought(parts, 'undoSoftDelete'),
  'react-to-message': (parts) => reacted(parts, 'setReaction'), 'take-reaction-back': (parts) => reacted(parts, 'unsetReaction'),
}
export const SHOWS: Readonly<Record<string, Show>> = {
  'channel-message': shownMessageBefore(channelGoes), 'thread-answer': shownMessageBefore(answerGoes),
}
