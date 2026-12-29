/**
 * Messages into the channels and chats of Teams, in the name of a person: https://learn.microsoft.com/en-us/graph/api/resources/chatmessage. Graph lets
 * no program write one, so there has to be somebody who signed in.
 *
 * A message goes once and is never tried again: nothing takes a key against repeats, and to look whether it is there would need the right to read
 * what people write to each other.
 */
import { BadInput } from '../../calls/fill.ts'
import type { Json, JsonObject } from '../../json.ts'
import { isAddress, sent } from '../asking.ts'
import { isText } from '../common.ts'
import type { AppFunction, FunctionParts } from '../index.ts'
import { decoded } from '../mentions.ts'
import { type Written, writeTeams } from '../texts/teams.ts'
import { treeOf } from '../texts/there.ts'
import { listed, timeOf } from './common.ts'
import { calledAs, peopleWith, type User } from './people.ts'

interface Team { id: string; displayName: string }
interface Channel { id: string; displayName: string; description?: string | null; membershipType?: string; webUrl?: string }
interface Chat { id: string; topic?: string | null; chatType: string; lastUpdatedDateTime?: string | null; webUrl?: string | null; members?: Array<{ displayName?: string | null; email?: string | null }> }
interface Message { id: string; createdDateTime?: string; webUrl?: string | null }

const TEAM = String.raw`[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}`
/** Of a channel and of a chat, such as "19:…@thread.tacv2" and "19:…@unq.gbl.spaces". */
const TALK = String.raw`19:[\w.-]+@[\w.]+`
const MESSAGE = String.raw`\d{5,20}`
const whole = (pattern: string) => new RegExp(`^${pattern}$`, 'i')
const [IS_CHANNEL, IS_CHAT, IS_MESSAGE] = [whole(`(${TEAM})/(${TALK})`), whole(TALK), whole(MESSAGE)]

/** An address that Teams gives for "Copy link": `https://teams.microsoft.com/l/<what>/<number>/…`. */
function linkIn(text: string, what: 'channel' | 'chat' | 'message'): { number: string; rest: string[]; query: URLSearchParams } | null {
  if (!/^https:\/\//i.test(text) || !URL.canParse(text)) return null
  const { hostname, pathname, searchParams: query } = new URL(text)
  const [, l, kind, number, ...rest] = pathname.split('/')
  return /^teams\.(?:cloud\.microsoft|microsoft\.com)$/i.test(hostname) && l === 'l' && kind === what && number !== undefined ? { number: decoded(number), rest, query } : null
}
function channelIn(value: Json | undefined): { team: string; channel: string } {
  const text = isText(value) ? value.trim() : ''
  const link = linkIn(text, 'channel')
  const [, team, channel] = IS_CHANNEL.exec(link === null ? text : `${link.query.get('groupId') ?? ''}/${link.number}`) ?? []
  if (team === undefined || channel === undefined) throw new BadInput('"channel" is the number of a channel, or its address from "Copy link" in Teams. "find-channels" gives the numbers.')
  return { team, channel }
}
function chatIn(value: string): string {
  const text = value.trim()
  const chat = linkIn(text, 'chat')?.number ?? text
  if (!IS_CHAT.test(chat)) throw new BadInput('"chat" is the number of a chat, or its address from Teams. "find-chats" gives the numbers.')
  return chat
}
/** The message that begins the talk: an answer to an answer goes there too. */
function messageIn(value: Json | undefined, channel: string): string | null {
  if (!isText(value)) return null
  const text = value.trim()
  const link = linkIn(text, 'message')
  if (link !== null && link.number !== channel) throw new BadInput('The message in "answerTo" is in another channel.')
  const message = link === null ? text : (link.query.get('parentMessageId') ?? link.rest[0] ?? '')
  if (!IS_MESSAGE.test(message)) throw new BadInput('"answerTo" is the number of a message, or its address from "Copy link" in Teams.')
  return message
}

const findChannels: AppFunction = async (parts) => {
  const words = isText(parts.input.words) ? parts.input.words.trim().toLowerCase().split(/\s+/) : []
  const { all: teams } = await listed<Team>(parts, '/me/joinedTeams', Infinity, { page: null })
  const channels: JsonObject[] = []
  for (const { id: team, displayName } of teams) {
    if (channels.length > parts.limit) break
    const { all } = await listed<Channel>(parts, '/teams/{team}/channels', Infinity, { values: { team }, page: null })
    for (const { id, displayName: name, description, membershipType: kind, webUrl } of all) {
      if (!isText(id) || !isText(name)) throw new TypeError('This is no channel.')
      if (words.every((word) => `${displayName}\n${name}`.toLowerCase().includes(word))) channels.push({ channel: `${team}/${id}`, name, team, teamName: displayName, about: description || null, isForAll: (kind ?? 'standard') === 'standard', link: webUrl ?? null })
    }
  }
  return { channels }
}

const CHATS: Readonly<Record<string, string>> = { oneOnOne: 'two', group: 'group', meeting: 'meeting' }
const findChats: AppFunction = async (parts) => {
  const words = isText(parts.input.words) ? parts.input.words.trim().toLowerCase().split(/\s+/) : []
  const { all } = await listed<Chat>(parts, '/me/chats', parts.limit + 1, { query: { $expand: 'members' }, page: 50, isSome: true }, (page) =>
    page.filter(({ topic, members = [] }) => words.every((word) => [topic, ...members.flatMap(({ displayName, email }) => [displayName, email])].some((one) => one?.toLowerCase().includes(word)))))
  return {
    chats: all.map(({ id, topic, chatType, members = [], lastUpdatedDateTime: at, webUrl }) => ({
      chat: id, name: topic || null, kind: CHATS[chatType] ?? 'group', people: members.map(({ displayName, email }) => email || displayName || '').filter((one) => one !== ''), changedAt: isText(at ?? undefined) ? timeOf(at!) : null, link: webUrl ?? null,
    })),
  }
}

/** "Approximately 100 KB per post": https://learn.microsoft.com/en-us/microsoftteams/limits-specifications-teams */
const MOST_BYTES = 100 * 1024
/** The text with those whom it names, who are looked up first. */
async function bodyOf(parts: FunctionParts): Promise<JsonObject> {
  const blocks = treeOf(String(parts.input.text))
  const named = new Set<string>()
  writeTeams(blocks, (id) => (named.add(id), { id, name: id }))
  const mails = [...named]
  const wrong = mails.find((mail) => !isAddress(mail))
  if (wrong !== undefined) throw new BadInput(`"${wrong}" is no mail address. Somebody is named like this: [@Name](mention:name@example.com).`)
  const people = new Map((await peopleWith(parts, mails)).map((user, at): [string, User] => [mails[at]!, user]))
  const { html, mentions }: Written = writeTeams(blocks, (mail) => ({ id: people.get(mail)!.id, name: people.get(mail)!.displayName || calledAs(people.get(mail)!) }))
  if (html === '') throw new BadInput('The text is empty.')
  const body: JsonObject = {
    body: { contentType: 'html', content: html },
    ...(mentions.length > 0 && { mentions: mentions.map(({ id, person }) => ({ id, mentionText: person.name, mentioned: { user: { displayName: person.name, id: person.id, userIdentityType: 'aadUser' } } })) }),
  }
  if (new TextEncoder().encode(JSON.stringify(body)).byteLength > MOST_BYTES) throw new BadInput('The text is too long: Teams takes at most 100 KB in one message, with all its marks.')
  return body
}
function saidIn(value: Json | undefined): { message: string; writtenAt: string; link: string | null } {
  const { id, createdDateTime: at, webUrl } = (value ?? {}) as unknown as Message
  if (!isText(id)) throw new TypeError('Teams did not say which message this is.')
  return { message: id, writtenAt: timeOf(at), link: webUrl || null }
}

const postInChannel: AppFunction = async (parts) => {
  const { input } = parts
  const { team, channel } = channelIn(input.channel)
  const message = messageIn(input.answerTo, channel)
  if (message !== null && isText(input.subject)) throw new BadInput('An answer has no subject of its own.')
  const body = { ...(await bodyOf(parts)), ...(isText(input.subject) && { subject: input.subject.trim() }) }
  const path = `/teams/{team}/channels/{channel}/messages${message === null ? '' : '/{message}/replies'}`
  const { value } = await sent(parts, 'POST', path, { values: { team, channel, message }, body })
  return { ...saidIn(value), channel: `${team}/${channel}`, answerTo: message }
}

/** Users of the company have to be named by a whole address. */
const memberOf = (id: string): JsonObject => ({ '@odata.type': '#microsoft.graph.aadUserConversationMember', roles: ['owner'], 'user@odata.bind': `https://graph.microsoft.com/v1.0/users('${id}')` })
const writeInChat: AppFunction = async (parts) => {
  const { input } = parts
  if (isText(input.chat) === isText(input.person)) throw new BadInput('Say either in "chat" which chat, or in "person" to whom.')
  let chat = isText(input.chat) ? chatIn(input.chat) : ''
  const body = await bodyOf(parts)
  if (isText(input.person)) {
    const [[person], me] = [await peopleWith(parts, [input.person.trim()]), await parts.me()]
    if (person!.id === me) throw new BadInput('This is the account itself. Nobody else would read it.')
    // "If a one-on-one chat already exists, this operation returns the existing chat", and nobody sees one in which nothing has been written
    const { value } = await sent(parts, 'POST', '/chats', { body: { chatType: 'oneOnOne', members: [memberOf(String(me)), memberOf(person!.id)] }, how: { prepares: true, mayRepeat: true } })
    chat = String((value as { id?: string } | undefined)?.id ?? '')
    if (!IS_CHAT.test(chat)) throw new TypeError('Teams did not say which chat this is.')
  }
  const { value } = await sent(parts, 'POST', '/chats/{chat}/messages', { values: { chat }, body })
  return { ...saidIn(value), chat }
}

export const RUN: Readonly<Record<string, AppFunction>> = { 'find-channels': findChannels, 'find-chats': findChats, 'post-in-channel': postInChannel, 'write-in-chat': writeInChat }
