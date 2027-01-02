/**
 * The channels and chats of Teams, and the first way to write into them, which versions 1 of `post-in-channel` and `write-in-chat` still take: a message
 * goes once and is never tried again. `talk-write.ts` looks whether it is there. https://learn.microsoft.com/en-us/graph/api/resources/chatmessage
 */
import { BadInput } from '../../calls/fill.ts'
import type { Json, JsonObject } from '../../json.ts'
import { isAddress, sent } from '../asking.ts'
import { inAnswer, isText } from '../common.ts'
import type { AppFunction, FunctionParts } from '../index.ts'
import { type Written, writeTeams } from '../texts/teams.ts'
import { meantTree } from '../texts/there.ts'
import { listed, timeOf } from './common.ts'
import { calledAs, peopleWith, type User } from './people.ts'
import { beginningIn, channelIn, chatIn, oneASecond } from './talk-places.ts'
import { chatWith } from './talk-write.ts'

interface Team { id: string; displayName: string }
interface ChannelThere { id: string; displayName: string; description?: string | null; membershipType?: string; webUrl?: string }
interface Chat { id: string; topic?: string | null; chatType: string; lastUpdatedDateTime?: string | null; webUrl?: string | null; members?: Array<{ displayName?: string | null; email?: string | null }> }
interface Message { id: string; createdDateTime?: string; webUrl?: string | null }

const findChannels: AppFunction = async (parts) => {
  const words = isText(parts.input.words) ? parts.input.words.trim().toLowerCase().split(/\s+/) : []
  const { all: teams } = await listed<Team>(parts, '/me/joinedTeams', Infinity, { page: null })
  const channels: JsonObject[] = []
  for (const { id: team, displayName } of teams) {
    if (channels.length > parts.limit) break
    const { all } = await listed<ChannelThere>(parts, '/teams/{team}/channels', Infinity, { values: { team: inAnswer(team, 'the number of a team') }, page: null })
    for (const { id, displayName: name, description, membershipType: kind, webUrl } of all) {
      if (!isText(id) || !isText(name)) throw new TypeError('This is no channel.')
      if (words.every((word) => `${displayName ?? ''}\n${name}`.toLowerCase().includes(word))) channels.push({ channel: `${team}/${id}`, name, team, teamName: displayName, about: description || null, isForAll: (kind ?? 'standard') === 'standard', link: webUrl ?? null })
    }
  }
  return { channels }
}

const CHATS: Readonly<Record<string, string>> = { oneOnOne: 'two', group: 'group', meeting: 'meeting' }
const findChats: AppFunction = async (parts) => {
  const words = isText(parts.input.words) ? parts.input.words.trim().toLowerCase().split(/\s+/) : []
  const { all } = await listed<Chat>(parts, '/me/chats', parts.limit + 1, { query: { $expand: 'members' }, page: 50, isSome: true, spaced: oneASecond('/me/chats', 'me') }, (page) =>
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
  const blocks = meantTree(String(parts.input.text))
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
  const message = beginningIn(input.answerTo, channel)
  if (message !== null && isText(input.subject)) throw new BadInput('An answer has no subject of its own.')
  const body = { ...(await bodyOf(parts)), ...(isText(input.subject) && { subject: input.subject.trim() }) }
  const path = `/teams/{team}/channels/{channel}/messages${message === null ? '' : '/{message}/replies'}`
  const { value } = await sent(parts, 'POST', path, { values: { team, channel, message }, body })
  return { ...saidIn(value), channel: `${team}/${channel}`, answerTo: message }
}

const writeInChat: AppFunction = async (parts) => {
  const { input } = parts
  if (isText(input.chat) === isText(input.person)) throw new BadInput('Say either in "chat" which chat, or in "person" to whom.')
  let chat = isText(input.chat) ? chatIn(input.chat) : ''
  const body = await bodyOf(parts)
  if (isText(input.person)) chat = await chatWith(parts, input.person)
  const { value } = await sent(parts, 'POST', '/chats/{chat}/messages', { values: { chat }, body })
  return { ...saidIn(value), chat }
}

export const RUN: Readonly<Record<string, AppFunction>> = { 'find-channels': findChannels, 'find-chats': findChats, 'post-in-channel': postInChannel, 'write-in-chat': writeInChat }
