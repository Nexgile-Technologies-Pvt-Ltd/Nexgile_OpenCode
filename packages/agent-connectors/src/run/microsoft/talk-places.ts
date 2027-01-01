/**
 * What all functions for Teams share: the numbers of teams, channels, chats and messages, the addresses that "Copy link" gives for them, and how fast
 * Graph lets somebody ask.
 */
import type { AskHow } from '../index.ts'
import { BadInput } from '../../calls/fill.ts'
import type { Json, JsonObject } from '../../json.ts'
import { filled, isText } from '../common.ts'
import { decoded } from '../mentions.ts'

export const GUID = String.raw`[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}`
/** Of a channel and of a chat, such as "19:…@thread.tacv2" and "19:…@unq.gbl.spaces". */
const TALK = String.raw`19:[\w.-]+@[\w.]+`
const MESSAGE = String.raw`\d{5,20}`
const whole = (pattern: string) => new RegExp(`^${pattern}$`, 'i')
const [IS_TEAM, IS_CHANNEL, IS_CHAT, IS_MESSAGE] = [whole(GUID), whole(`(${GUID})/(${TALK})`), whole(TALK), whole(MESSAGE)]

export interface Channel { team: string; channel: string }

/** An address that Teams gives for "Copy link": `https://teams.microsoft.com/l/<what>/<number>/…`. */
function linkIn(text: string, what: 'team' | 'channel' | 'chat' | 'message'): { number: string; rest: string[]; query: URLSearchParams } | null {
  if (!/^https:\/\//i.test(text) || !URL.canParse(text)) return null
  const { hostname, pathname, searchParams: query } = new URL(text)
  const [, l, kind, number, ...rest] = pathname.split('/')
  return /^teams\.(?:cloud\.microsoft|microsoft\.com)$/i.test(hostname) && l === 'l' && kind === what && number !== undefined ? { number: decoded(number), rest, query } : null
}
export function teamIn(value: Json | undefined): string {
  const text = isText(value) ? value.trim() : ''
  const link = linkIn(text, 'team')
  const team = link === null ? text : (link.query.get('groupId') ?? '')
  if (!IS_TEAM.test(team)) throw new BadInput('"team" is the number of a team, or its address from "Get link to team". "list-teams" gives the numbers.')
  return team.toLowerCase()
}
export function channelIn(value: Json | undefined): Channel {
  const text = isText(value) ? value.trim() : ''
  const link = linkIn(text, 'channel')
  const [, team, channel] = IS_CHANNEL.exec(link === null ? text : `${link.query.get('groupId') ?? ''}/${link.number}`) ?? []
  if (team === undefined || channel === undefined) throw new BadInput('"channel" is the number of a channel, or its address from "Copy link" in Teams. "find-channels" gives the numbers.')
  return { team, channel }
}
export const numberOf = ({ team, channel }: Channel): string => `${team}/${channel}`
export function chatIn(value: string): string {
  const text = value.trim()
  const chat = linkIn(text, 'chat')?.number ?? text
  if (!IS_CHAT.test(chat)) throw new BadInput('"chat" is the number of a chat, or its address from Teams. "find-chats" gives the numbers.')
  return chat
}
export const isChat = (text: string): boolean => IS_CHAT.test(text)

/** A message by its number or its address. `talk`: the message that begins the talk, when the address says it. `place`: the channel or the chat in it. */
function messageAt(value: Json | undefined, field: string): { message: string; talk: string | null; place: string | null } | null {
  if (!isText(value)) return null
  const text = value.trim()
  const link = linkIn(text, 'message')
  const [message, talk] = link === null ? [text, null] : [link.rest[0] ?? '', link.query.get('parentMessageId')]
  if (!IS_MESSAGE.test(message) || (talk !== null && !IS_MESSAGE.test(talk))) throw new BadInput(`"${field}" is the number of a message, or its address from "Copy link" in Teams.`)
  return { message, talk, place: link?.number ?? null }
}
/** The message that begins the talk: an answer to an answer goes there too. */
export function beginningIn(value: Json | undefined, channel: string, field = 'answerTo'): string | null {
  const found = messageAt(value, field)
  if (found === null) return null
  if (found.place !== null && found.place !== channel) throw new BadInput(`The message in "${field}" is in another channel.`)
  return found.talk ?? found.message
}

/** One message that is there: in a channel or in a chat, and there an answer or not. `path` leads to it, with its values. */
export interface MessagePlace { path: string; values: JsonObject; channel: Channel | null; chat: string | null; message: string; answerTo: string | null }
export function messageIn({ channel: inChannel, chat: inChat, message, answerTo }: JsonObject): MessagePlace {
  const { talk, place, ...found } = messageAt(message, 'message') ?? { talk: null, place: null, message: '' }
  if (found.message === '') throw new BadInput('"message" is needed.')
  if (isText(inChannel) === isText(inChat)) throw new BadInput('Say either in "channel" or in "chat" where the message is.')
  const [channel, chat] = [isText(inChannel) ? channelIn(inChannel) : null, isText(inChat) ? chatIn(inChat) : null]
  if (place !== null && place !== (channel?.channel ?? chat)) throw new BadInput(`The message in "message" is in another ${channel === null ? 'chat' : 'channel'}.`)
  if (channel === null) return { path: '/chats/{chat}/messages/{message}', values: { chat, message: found.message }, channel, chat, message: found.message, answerTo: null }
  // the address of the first message of a talk names itself as the beginning
  const begins = talk ?? beginningIn(answerTo, channel.channel)
  const first = begins === found.message ? null : begins
  return {
    path: `/teams/{team}/channels/{channel}/messages/${first === null ? '{message}' : '{first}/replies/{message}'}`,
    values: { ...channel, message: found.message, ...(first !== null && { first }) }, channel, chat, message: found.message, answerTo: first,
  }
}
/** `https://learn.microsoft.com/en-us/microsoftteams/platform/concepts/build-and-test/deep-link-teams`: Graph gives none for a message of a chat. */
export const linkInChat = (chat: string, message: string): string | null => filled`https://teams.microsoft.com/l/message/${chat}/${message}?context=${encodeURIComponent('{"contextType":"chat"}')}`

/**
 * Graph takes one request a second for one channel or chat, and each kind of request counts for itself: https://learn.microsoft.com/en-us/graph/throttling-limits#microsoft-teams-service-limits
 * `path`: the kind, with the names of its parts: one message and all of them are the same kind. `of`: the number of the channel or the chat.
 */
export const oneASecond = (path: string, of: string): NonNullable<AskHow['spaced']> => ({ of: `${path.replaceAll(/\/\{\w+\}/g, '')} ${of}`, ms: 1_100 })
