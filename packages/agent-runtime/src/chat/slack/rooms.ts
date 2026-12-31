/**
 * What Slack tells of its channels to a bot that works with people in their threads (Cowork, DOR-5): what names the bot, what is written below without
 * its name, and what becomes of the channels. An agent of the Runtime hears only what names it.
 *
 * Slack tells of a message that names the bot twice, as `app_mention` and as `message`. Both have the same key, so it is worked on once.
 *
 * Read on 31 December 2026: https://docs.slack.dev/reference/events, https://docs.slack.dev/reference/events/app_mention,
 * https://docs.slack.dev/reference/events/message/message_changed and https://docs.slack.dev/reference/events/app_uninstalled
 */
import { type Json, listIn, objectIn, wordIn } from '../calls.ts'
import type { ChannelEvent, Place, Read, ReceivedFile, Room } from '../channel.ts'

/** A message as `slack.ts` gives it on: `rest` is asked for later. */
export type Told = Pick<ChannelEvent, 'kind' | 'key' | 'place'> & Partial<Omit<ChannelEvent, 'rest'>> & { user: string }

export const placeOf = (channel: string, thread: string): string => (thread === '' ? channel : `${channel}/${thread}`)
export const timeOf = (ts: string): string => new Date(Number(ts) * 1000).toISOString()
export const filesIn = (said: Json): ReceivedFile[] => listIn(said.files).map(({ id, name, mimetype, size }, i) => ({ name: wordIn(name) || `file-${i + 1}`, type: wordIn(mimetype) || 'application/octet-stream', size: typeof size === 'number' ? size : null, ref: wordIn(id) }))

/** Whether a text calls the bot by its name. What stands in code is an example, and calls nobody. */
export function callsBot(text: string, bot: string): boolean {
  const outside = text.replace(/```[\s\S]*?(?:```|$)/g, ' ').replace(/`[^`\n]*`/g, ' ')
  return outside.includes(`<@${bot}>`) || outside.includes(`<@${bot}|`)
}

const isBot = (one: Json): boolean => one.bot_id !== undefined || one.bot_profile !== undefined || one.user === 'USLACKBOT'
/** Slack changes a message itself, to show what a link leads to. Nobody wrote anything new then. */
export const isSame = (now: Json, before: Json): boolean => now.text === before.text && JSON.stringify(listIn(now.files).map(({ id }) => id)) === JSON.stringify(listIn(before.files).map(({ id }) => id))

const roomPlace = (room: Room, thread = ''): Place => ({ id: placeOf(room.id, thread), isPrivate: false, isChannel: true, room })

/** Null: it is about no channel, and `slack.ts` reads it. */
export function toldOfRooms(envelope: Json, bot: string): { event: Told } | Extract<Read, { kind: 'ended' | 'nothing' }> | null {
  const said = objectIn(envelope.event)
  const type = wordIn(said.type)
  const NOTHING = { kind: 'nothing' as const }
  if (type === 'app_uninstalled') return { kind: 'ended', word: type }
  if (type === 'tokens_revoked') return Array.isArray(objectIn(said.tokens).bot) && (objectIn(said.tokens).bot as unknown[]).length > 0 ? { kind: 'ended', word: 'token_revoked' } : NOTHING
  const at = wordIn(said.event_ts) || String(envelope.event_time ?? '')
  const changed = (kind: 'added' | 'removed' | 'room', room: Room) => ({ event: { kind, key: `${type}:${room.id}:${at}`, user: '', place: roomPlace(room) } satisfies Told })
  const channel = typeof said.channel === 'object' ? wordIn(objectIn(said.channel).id) : wordIn(said.channel)
  if (/^(?:channel|group)_(?!type)/.test(type) && channel === '') return NOTHING
  switch (type) {
    case 'member_joined_channel': return said.user === bot ? changed('added', { id: channel, ...(said.channel_type === 'G' && { isClosed: true }) }) : NOTHING
    case 'channel_left': case 'group_left': case 'channel_deleted': case 'group_deleted': return changed('removed', { id: channel })
    case 'channel_rename': case 'group_rename': return changed('room', { id: channel, name: wordIn(objectIn(said.channel).name) })
    case 'channel_archive': case 'group_archive': return changed('room', { id: channel, isArchived: true })
    case 'channel_unarchive': case 'group_unarchive': return changed('room', { id: channel, isArchived: false })
    case 'channel_shared': return changed('room', { id: channel, isShared: true })
    case 'channel_unshared': return changed('room', { id: channel, isShared: said.is_ext_shared === true })
    case 'app_mention': break
    default: if (type !== 'message' || (said.channel_type !== 'channel' && said.channel_type !== 'group')) return null
  }
  if (channel.startsWith('D')) return NOTHING
  const isShared = envelope.is_ext_shared_channel === true
  const room: Room = { id: channel, ...(said.channel_type === 'group' && { isClosed: true }), isShared }
  const written = (message: Json, more: Partial<Told> = {}): { event: Told } | typeof NOTHING => {
    const [text, ts] = [wordIn(message.text), wordIn(message.ts)]
    const user = wordIn(message.user) || wordIn(message.bot_id)
    const names = callsBot(text, bot)
    // what the bot itself says comes back too. Another one is told once in an hour that it cannot start work, and only when it calls the bot
    if (user === '' || ts === '' || message.user === bot || (isBot(message) && !names)) return NOTHING
    const thread = wordIn(message.thread_ts) || ts
    return { event: { kind: 'message', key: `${channel}/${ts}`, user, place: roomPlace(room, thread), text, files: filesIn(message), writtenAt: timeOf(ts), ...(isBot(message) && { stranger: 'bot' }), ...(!names && { isAside: true }), ...more } }
  }
  // one that is in code alone comes as a message too, without a name then
  if (type === 'app_mention') return callsBot(wordIn(said.text), bot) ? written(said) : NOTHING
  switch (said.subtype) {
    case undefined: case 'file_share': case 'thread_broadcast': case 'me_message': case 'bot_message': return written(said)
    case 'message_changed': {
      const [now, before] = [objectIn(said.message), objectIn(said.previous_message)]
      if (isSame(now, before) || isBot(now) || now.user === bot) return NOTHING
      const changedAt = wordIn(said.ts) || at
      // nobody has heard of it before: it is a task from now on
      if (callsBot(wordIn(now.text), bot) && !callsBot(wordIn(before.text), bot)) return written(now, { writtenAt: timeOf(changedAt) })
      const about = `${channel}/${wordIn(now.ts)}`
      return written(now, { kind: 'changed', key: `${about}:${changedAt}`, about, writtenAt: timeOf(changedAt) })
    }
    case 'message_deleted': {
      const [before, ts] = [objectIn(said.previous_message), wordIn(said.deleted_ts)]
      const about = `${channel}/${ts}`
      return isBot(before) || before.user === bot ? NOTHING : written({ ...before, ts, text: '', files: [] }, { kind: 'deleted', key: `${about}:deleted`, about, writtenAt: timeOf(wordIn(said.ts) || at) })
    }
    default: return NOTHING
  }
}
