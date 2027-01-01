/**
 * A made-up Discord for one bot (CNX-6, #2014, and ACT-11, #2145): one server with its channels, threads, roles and members, messages with their numbers
 * against repeats, files, reactions, and what was written before.
 *
 * Sources: `guide` at the end of this file. Where a document leaves something open, the code says `Not documented` and takes the stricter way.
 */
import { BadCommand, formOf, isRecord, jsonOf, mediaType, numberOf, onlyFields, partsOf, PEOPLE, personOf, textIn, type Answer, type AppCall, type AppService, type Around, type Input, type Person, type ShownMessage } from './core.ts'

export const DEV_DISCORD_BOT = { token: 'made-up-discord-token-of-the-bot', id: '1100000000000000900', name: 'nexgile-agents' } as const
export const DISCORD_SERVER = '1100000000000000000'
const SERVER = DISCORD_SERVER
/** The channels that there are. The bot does not see `board`, and may read in `rules` without writing there. */
export const DISCORD_CHANNELS = { general: '1100000000000000001', gates: '1100000000000000002', rules: '1100000000000000003', board: '1100000000000000004' } as const
/** A category: channels stand under it, and nobody can write in it. */
export const DISCORD_CATEGORY = '1100000000000000005'
type ChannelName = keyof typeof DISCORD_CHANNELS
/** https://docs.discord.com/developers/topics/permissions#permissions-bitwise-permission-flags */
const BITS = { kick: 1n << 1n, ban: 1n << 2n, administrator: 1n << 3n, channels: 1n << 4n, server: 1n << 5n, see: 1n << 10n, write: 1n << 11n, files: 1n << 15n, history: 1n << 16n, messages: 1n << 13n, roles: 1n << 28n, threads: 1n << 34n } as const
/** From the lowest to the highest. A bot gives only roles that stand below its own highest one, and `board` stands above it. */
export const DISCORD_ROLES = { guest: '1100000000000000102', tester: '1100000000000000101', moderator: '1100000000000000103', keeper: '1100000000000000107', bot: '1100000000000000105', board: '1100000000000000106', admin: '1100000000000000104' } as const
type RoleName = keyof typeof DISCORD_ROLES
const ROLE_MAY: Record<RoleName, bigint> = { guest: 0n, tester: BITS.files, moderator: BITS.messages | BITS.kick | BITS.roles, keeper: BITS.server, bot: BITS.roles | BITS.channels | BITS.threads, board: 0n, admin: BITS.administrator }
export const discordUser = (person: Person): string => `11000000${numberOf(`discord/${person.email}`)}00`.slice(0, 19)

const DOCS = 'https://docs.discord.com/developers'
/** "the first second of 2015" */
const EPOCH = 1_420_070_400_000
/** "it will be checked for uniqueness in the past few minutes". Not documented: how many. */
const NONCE_MS = 3 * 60_000

interface Role { id: string; name: string; permissions: string; managed: boolean; position: number }
/** One that was made here: a channel (0), a thread that everybody sees (11) or a closed one (12). */
interface Made { id: string; type: number; name: string; topic: string | null; parent: string | null; owner: string; overwrites: unknown[]; minutes: number }
interface Message { files: Array<{ name: string; type: string; size: number }>; reactions: Map<string, Set<string>>; edited: number | null; id: string; channel: string; author: string; text: string; at: number; nonce: string | null; answers: string | null; calls: string[]; everyone: boolean; flags: number }

/** An error in the shape of the API: `{ "message": "Missing Access", "code": 50001 }`. */
class No extends Error {
  constructor(readonly status: number, readonly code: number, message: string, readonly more: Record<string, unknown> = {}, readonly headers: Record<string, string> = {}) {
    super(message)
  }
}
const badForm = (field: string, code: string, message: string) => new No(400, 50035, 'Invalid Form Body', { errors: { [field]: { _errors: [{ code, message }] } } })

export function createDiscord({ now, limits }: Around): AppService {
  let messages: Message[] = []
  let ended = false
  let readsText = true
  let keepsNonce = true
  let last = 0n
  let listsMembers = true
  let level = 0
  let roles: Role[] = []
  let rolesOf = new Map<string, Set<string>>()
  let made: Made[] = []
  /** The bot was thrown out of the server. */
  let isOut = false
  const starts = (): void => {
    roles = [
      { id: SERVER, name: '@everyone', permissions: String(BITS.see | BITS.write | BITS.history), managed: false, position: 0 },
      ...(Object.keys(DISCORD_ROLES) as RoleName[]).map((name, index) => ({ id: DISCORD_ROLES[name], name: name === 'bot' ? DEV_DISCORD_BOT.name : `${name[0]!.toUpperCase()}${name.slice(1)}`, permissions: String(ROLE_MAY[name]), managed: name === 'bot', position: index + 1 })),
    ]
    rolesOf = new Map<string, Set<string>>([[discordUser(PEOPLE.find(p => p.key === 'olivia')!), new Set([DISCORD_ROLES.admin])], [discordUser(PEOPLE.find(p => p.key === 'adam')!), new Set([DISCORD_ROLES.moderator])], [DEV_DISCORD_BOT.id, new Set([DISCORD_ROLES.bot])]])
    ;[made, listsMembers, level, isOut] = [[], true, 0, false]
  }
  starts()
  const newId = (): string => {
    last = [last + 1n, BigInt(now().getTime() - EPOCH) << 22n].reduce((a, b) => (a > b ? a : b))
    return String(last)
  }

  function add(of: Partial<Message> & Pick<Message, 'channel' | 'author' | 'text'>): Message {
    const at = now().getTime()
    const message = { id: newId(), files: [], reactions: new Map(), edited: null, at, nonce: null, answers: null, calls: [], everyone: false, flags: 0, ...of }
    messages.push(message)
    return message
  }
  const authorOf = (id: string) => {
    const person = PEOPLE.find(p => discordUser(p) === id)
    return person ? { id, username: person.key, discriminator: '0', global_name: person.name, avatar: null } : { id, username: DEV_DISCORD_BOT.name, discriminator: '0000', global_name: null, avatar: null, bot: true }
  }
  /** Not documented: whether an older message shows its nonce again. `POST /_dev/discord/bot { "keeps_nonce": false }` plays a Discord that does not. */
  const shown = (m: Message, isNew = false) => ({
    id: m.id, type: m.answers === null ? 0 : 19, channel_id: m.channel, author: authorOf(m.author),
    // "content, embeds, attachments, components and poll": empty without the intent, unless the bot has written it itself
    content: readsText || m.author === DEV_DISCORD_BOT.id ? m.text : '', attachments: m.files.map((f, index) => ({ id: `${m.id}${index}`, filename: f.name, content_type: f.type, size: f.size })), embeds: [], mentions: m.calls.map(authorOf), mention_roles: [], mention_everyone: m.everyone,
    timestamp: new Date(m.at).toISOString().replace('Z', '000+00:00'), edited_timestamp: m.edited === null ? null : new Date(m.edited).toISOString().replace('Z', '000+00:00'), tts: false, pinned: false, flags: m.flags, components: [],
    ...(m.nonce !== null && (isNew || keepsNonce) ? { nonce: m.nonce } : {}), ...(m.reactions.size === 0 ? {} : { reactions: [...m.reactions].map(([emoji, who]) => ({ count: who.size, me: who.has(DEV_DISCORD_BOT.id), emoji: emoji.includes(':') ? { name: emoji.split(':')[0], id: emoji.split(':')[1] } : { name: emoji, id: null } })) }), ...(m.answers === null ? {} : { message_reference: { type: 0, message_id: m.answers, channel_id: m.channel, guild_id: SERVER } }),
  })

  function channelOf(id: string, writes: boolean): string {
    const name = (Object.keys(DISCORD_CHANNELS) as ChannelName[]).find(key => DISCORD_CHANNELS[key] === id)
    if (isOut) throw new No(403, 50001, 'Missing Access')
    if (!name && made.some(one => one.id === id)) return id
    if (id === DISCORD_CATEGORY && !writes) return id
    if (id === DISCORD_CATEGORY) throw new No(400, 50024, 'Cannot execute action on this channel type')
    if (!name) throw new No(404, 10003, 'Unknown Channel')
    if (name === 'board') throw new No(403, 50001, 'Missing Access')
    if (writes && name === 'rules') throw new No(403, 50013, 'Missing Permissions')
    return id
  }
  /** How a channel and a thread look: https://docs.discord.com/developers/resources/channel#channel-object */
  const channelShown = (one: Made) => ({
    id: one.id, type: one.type, guild_id: SERVER, name: one.name, parent_id: one.parent, flags: 0, last_message_id: null,
    ...(one.type === 0 ? { topic: one.topic, position: 10, permission_overwrites: one.overwrites, nsfw: false, rate_limit_per_user: 0 } : { owner_id: one.owner, message_count: 0, member_count: 1, thread_metadata: { archived: false, auto_archive_duration: one.minutes, locked: false } }),
  })
  const still = (name: ChannelName, position: number) => ({ id: DISCORD_CHANNELS[name], type: 0, guild_id: SERVER, name, parent_id: null, flags: 0, last_message_id: null, topic: name === 'gates' ? 'Which gate is open' : null, position, permission_overwrites: name === 'rules' ? [{ id: SERVER, type: 0, allow: '0', deny: String(BITS.write) }] : [], nsfw: false, rate_limit_per_user: 0 })
  const category = { id: DISCORD_CATEGORY, type: 4, guild_id: SERVER, name: 'Cases', parent_id: null, flags: 0, position: 5, permission_overwrites: [], nsfw: false }
  const oneChannel = (id: string) => {
    channelOf(id, false)
    if (id === DISCORD_CATEGORY) return category
    const at = (Object.keys(DISCORD_CHANNELS) as ChannelName[]).findIndex(key => DISCORD_CHANNELS[key] === id)
    return at === -1 ? channelShown(made.find(one => one.id === id)!) : still((Object.keys(DISCORD_CHANNELS) as ChannelName[])[at]!, at)
  }
  const nameIn = (value: unknown): string => {
    const name = typeof value === 'string' ? value.trim() : ''
    if (name === '' || name.length > 100) throw badForm('name', 'BASE_TYPE_BAD_LENGTH', 'Must be between 1 and 100 in length.')
    return name
  }
  function makeChannel(body: unknown): Made {
    if (!isRecord(body)) throw new No(400, 50109, 'The request body contains invalid JSON.')
    const [name, topic, parent] = [nameIn(body.name), body.topic ?? null, body.parent_id ?? null]
    if (topic !== null && (typeof topic !== 'string' || topic.length > 1024)) throw badForm('topic', 'BASE_TYPE_MAX_LENGTH', 'Must be 1024 or fewer in length.')
    if (parent !== null && parent !== DISCORD_CATEGORY) throw badForm('parent_id', 'CHANNEL_PARENT_INVALID', 'Category does not exist')
    const overwrites = Array.isArray(body.permission_overwrites) ? body.permission_overwrites : []
    for (const one of overwrites) if (!isRecord(one) || (one.type === 0 ? !roles.some(({ id }) => id === one.id) : !memberIds().includes(String(one.id)))) throw badForm('permission_overwrites', 'INVALID_OVERWRITE', 'Unknown role or member')
    // Not documented, and everybody sees it: a text channel has small letters and "-" in place of a space
    const channel: Made = { id: newId(), type: 0, name: name.toLowerCase().replace(/\s+/g, '-'), topic: topic as string | null, parent, owner: DEV_DISCORD_BOT.id, overwrites: overwrites.map(one => ({ allow: '0', deny: '0', ...(one as object) })), minutes: 0 }
    made.push(channel)
    return channel
  }
  function makeThread(channel: string, message: string | null, body: unknown): Made {
    if (!isRecord(body)) throw new No(400, 50109, 'The request body contains invalid JSON.')
    const [name, minutes] = [nameIn(body.name), Number(body.auto_archive_duration ?? 1440)]
    if (![60, 1440, 4320, 10080].includes(minutes)) throw badForm('auto_archive_duration', 'BASE_TYPE_CHOICES', 'Value must be one of {60, 1440, 4320, 10080}.')
    if (made.some(one => one.id === channel && one.type !== 0)) throw new No(400, 50024, 'Cannot execute action on this channel type')
    if (message !== null) {
      messageAt(channel, message)
      if (made.some(one => one.id === message)) throw new No(400, 160004, 'A thread has already been created for this message')
    }
    // "The id of the created thread will be the same as the id of the source message"
    const thread: Made = { id: message ?? newId(), type: message === null && body.type === 12 ? 12 : 11, name, topic: null, parent: channel, owner: DEV_DISCORD_BOT.id, overwrites: [], minutes }
    made.push(thread)
    return thread
  }
  function messageAt(channel: string, id: string): Message {
    const found = messages.find(m => m.id === id && m.channel === channel)
    if (!found) throw new No(404, 10008, 'Unknown Message')
    return found
  }
  const memberIds = (): string[] => [...PEOPLE.map(discordUser), DEV_DISCORD_BOT.id]
  const memberShown = (id: string) => ({ user: authorOf(id), nick: null, avatar: null, roles: [...(rolesOf.get(id) ?? [])], joined_at: '2026-04-01T08:00:00.000000+00:00', premium_since: null, deaf: false, mute: false, flags: 0, pending: false })
  function memberOf(id: string): string {
    if (memberIds().includes(id)) return id
    throw /^\d{17,20}$/.test(id) ? new No(404, 10007, 'Unknown Member') : new No(404, 10013, 'Unknown User')
  }
  /** "Requires the MANAGE_ROLES permission", and only for roles below the highest one of the bot: https://docs.discord.com/developers/topics/permissions#permission-hierarchy */
  function changeRole(person: string, id: string, gives: boolean): Answer {
    const role = roles.find(one => one.id === id)
    memberOf(person)
    if (!role) throw new No(404, 10011, 'Unknown Role')
    const highest = Math.max(...roles.filter(one => rolesOf.get(DEV_DISCORD_BOT.id)!.has(one.id)).map(({ position }) => position))
    if (role.managed || role.position >= highest || role.id === SERVER) throw new No(403, 50013, 'Missing Permissions')
    const has = rolesOf.get(person) ?? new Set<string>()
    if (gives) has.add(id)
    else has.delete(id)
    rolesOf.set(person, has)
    return { status: 204 }
  }
  function ofServer(call: AppCall): Answer | null {
    const at = partsOf(call.path, '/api/v10/guilds/{server}') ?? partsOf(call.path, '/api/v10/guilds/{server}/{part}') ?? partsOf(call.path, '/api/v10/guilds/{server}/{part}/{one}') ?? partsOf(call.path, '/api/v10/guilds/{server}/{part}/{one}/roles/{role}')
    if (!at) return null
    if (at.server !== SERVER || isOut) throw isOut ? new No(403, 50001, 'Missing Access') : new No(404, 10004, 'Unknown Guild')
    const [what, isRead] = [`${at.part ?? ''}${at.role === undefined ? (at.one === undefined ? '' : `/${at.part === 'members' && at.one !== 'search' ? '*' : at.one}`) : '/*/role'}`, call.method === 'GET']
    if (what === '' && isRead) return { status: 200, body: { id: SERVER, name: 'Acme Community', icon: null, description: 'Everybody who builds with us', owner_id: discordUser(PEOPLE[0]!), roles, emojis: [], features: ['COMMUNITY'], premium_tier: level, premium_subscription_count: level * 7, preferred_locale: 'en-US', nsfw_level: 0, ...(call.query.get('with_counts') === 'true' ? { approximate_member_count: memberIds().length, approximate_presence_count: 3 } : {}) } }
    if (what === 'roles' && isRead) return { status: 200, body: roles }
    // "Does not include threads", and "omits any channel your bot doesn't have permission to view"
    if (what === 'channels' && isRead) return { status: 200, body: [...(Object.keys(DISCORD_CHANNELS) as ChannelName[]).filter(name => name !== 'board').map(still), category, ...made.filter(({ type }) => type === 0).map(channelShown)] }
    if (what === 'channels' && call.method === 'POST') return { status: 201, body: channelShown(makeChannel(jsonOf(call.body))) }
    if (what === 'threads/active' && isRead) return { status: 200, body: { threads: made.filter(({ type }) => type !== 0).map(channelShown).reverse(), members: [] } }
    if (what === 'members' && isRead) {
      if (!listsMembers) throw new No(403, 50001, 'Missing Access')
      const [limit, after] = [Number(call.query.get('limit') ?? 1), BigInt(call.query.get('after') ?? 0)]
      if (!Number.isInteger(limit) || limit < 1 || limit > 1000) throw badForm('limit', 'NUMBER_TYPE_MAX', 'int value should be between 1 and 1000.')
      return { status: 200, body: memberIds().filter(id => BigInt(id) > after).sort((a, b) => (BigInt(a) < BigInt(b) ? -1 : 1)).slice(0, Math.min(limit, call.pageSize ?? Infinity)).map(memberShown) }
    }
    if (what === 'members/search' && isRead) {
      const [words, limit] = [(call.query.get('query') ?? '').toLowerCase(), Number(call.query.get('limit') ?? 1)]
      if (words === '') throw badForm('query', 'BASE_TYPE_REQUIRED', 'This field is required')
      return { status: 200, body: memberIds().filter(id => authorOf(id).username.toLowerCase().startsWith(words) || (authorOf(id).global_name ?? '').toLowerCase().startsWith(words)).slice(0, limit).map(memberShown) }
    }
    if (what === 'members/*' && isRead) return { status: 200, body: memberShown(memberOf(at.one!)) }
    if (what === 'members/*/role' && (call.method === 'PUT' || call.method === 'DELETE')) return changeRole(at.one!, at.role!, call.method === 'PUT')
    return null
  }
  /** "Files must be attached using a multipart/form-data body", with the other fields in "payload_json". */
  async function withFiles(call: AppCall): Promise<{ body: unknown; files: Message['files'] }> {
    const form = await formOf(call)
    if (!form) throw new No(400, 50035, 'Invalid Form Body')
    const files: Message['files'] = []
    let body: unknown = {}
    for (const [name, value] of form as unknown as Iterable<[string, unknown]>) {
      if (name === 'payload_json') body = jsonOf(Buffer.from(String(value)))
      else if (/^files\[\d+\]$/.test(name) && isRecord(value) && 'bytes' in value) files.push({ name: String(value.name), type: String(value.type), size: (value.bytes as Uint8Array).byteLength })
    }
    // "The default limit is 20 MiB … higher … by the server's Boost Tier". "The maximum request size when sending a message is 25 MiB"
    if (call.body.byteLength > 25 * 1024 * 1024 || files.some(({ size }) => size > (level < 2 ? 20 : 25) * 1024 * 1024)) throw new No(413, 40005, 'Request entity too large')
    return { body, files }
  }
  function write(channel: string, body: unknown, files: Message['files'] = []): Message {
    if (!isRecord(body)) throw new No(400, 50109, 'The request body contains invalid JSON.')
    const { content = '', nonce, enforce_nonce: enforced, message_reference: answers, allowed_mentions: allowed, flags = 0 } = body
    if (typeof content !== 'string' || (content.trim() === '' && files.length === 0)) throw new No(400, 50006, 'Cannot send an empty message')
    if (content.length > 2000) throw badForm('content', 'BASE_TYPE_MAX_LENGTH', 'Must be 2000 or fewer in length.')
    if (nonce !== undefined && String(nonce).length > 25) throw badForm('nonce', 'NONCE_TYPE_TOO_LONG', 'Nonce must be 25 or fewer in length.')
    const at = now().getTime()
    const before = nonce === undefined || enforced !== true ? undefined : messages.find(m => m.nonce === String(nonce) && m.author === DEV_DISCORD_BOT.id && at - m.at < NONCE_MS)
    if (before) return before
    const to = isRecord(answers) ? String(answers.message_id) : null
    if (to !== null && !messages.some(m => m.id === to && m.channel === channel)) throw badForm('message_reference', 'REPLIES_UNKNOWN_MESSAGE', 'Unknown message')
    // whom the text names is called, unless "allowed_mentions" says otherwise
    const parse = isRecord(allowed) && Array.isArray(allowed.parse) ? allowed.parse : ['users', 'roles', 'everyone']
    // "replied_user: For replies, whether to mention the author of the message being replied to (default false)". Without "allowed_mentions", an answer calls them.
    const asked = to !== null && (isRecord(allowed) ? allowed.replied_user === true : true) ? [messages.find(m => m.id === to)!.author] : []
    return add({
      channel, files, author: DEV_DISCORD_BOT.id, text: content.trim(), nonce: nonce === undefined ? null : String(nonce), answers: to, flags: Number(flags),
      calls: [...new Set([...asked, ...(parse.includes('users') ? [...content.matchAll(/<@!?(\d+)>/g)].map(([, id]) => id!) : [])])], everyone: parse.includes('everyone') && /@(everyone|here)\b/.test(content),
    })
  }
  /** https://docs.discord.com/developers/resources/message#delete-message: one of somebody else needs the right "Manage Messages" */
  function remove(channel: string, id: string): Answer {
    const at = messages.findIndex(m => m.id === id && m.channel === channel)
    if (at === -1) throw new No(404, 10008, 'Unknown Message')
    if (messages[at]!.author !== DEV_DISCORD_BOT.id) throw new No(403, 50013, 'Missing Permissions')
    messages.splice(at, 1)
    return { status: 204 }
  }
  function written(channel: string, { query, pageSize }: AppCall): Message[] {
    const limit = Number(query.get('limit') ?? 50)
    if (!Number.isInteger(limit) || limit < 1 || limit > 100) throw badForm('limit', 'NUMBER_TYPE_MAX', 'int value should be between 1 and 100.')
    const [before, after] = [query.get('before'), query.get('after')]
    const all = messages.filter(m => m.channel === channel && (before === null || BigInt(m.id) < BigInt(before)) && (after === null || BigInt(m.id) > BigInt(after)))
    // from newest to oldest; behind "after" come the ones right after it
    const size = Math.min(limit, pageSize ?? Infinity)
    return (after === null ? all.slice(-size) : all.slice(0, size)).reverse()
  }

  async function answer(call: AppCall): Promise<Answer> {
    // "Client requests that do not have a valid User Agent specified may be blocked and return a Cloudflare error"
    if (!/^DiscordBot \(https?:\/\/\S+, [\w.]+\)/.test(call.headers['user-agent'] ?? '')) throw new No(403, 40333, 'internal network error')
    if (call.headers.authorization !== `Bot ${DEV_DISCORD_BOT.token}` || ended) throw new No(401, 0, '401: Unauthorized')
    if (call.method === 'GET' && call.path === '/api/v10/users/@me') return { status: 200, body: authorOf(DEV_DISCORD_BOT.id) }
    const inServer = ofServer(call)
    if (inServer) return inServer
    const whole = partsOf(call.path, '/api/v10/channels/{channel}')?.channel
    if (whole !== undefined && call.method === 'GET') return { status: 200, body: oneChannel(whole) }
    if (whole !== undefined && call.method === 'DELETE') {
      const gone = oneChannel(whole)
      // "For Community guilds, the Rules or Guidelines channel … cannot be deleted."
      if (whole === DISCORD_CHANNELS.rules) throw new No(400, 50074, 'Cannot delete a channel required for community guilds')
      if (!made.some(({ id }) => id === whole)) throw new No(403, 50013, 'Missing Permissions')
      made = made.filter(({ id, parent }) => id !== whole && parent !== whole)
      messages = messages.filter(({ channel: at }) => at !== whole)
      return { status: 200, body: gone }
    }
    const thread = partsOf(call.path, '/api/v10/channels/{channel}/threads') ?? partsOf(call.path, '/api/v10/channels/{channel}/messages/{message}/threads')
    if (thread && call.method === 'POST') return { status: 201, body: channelShown(makeThread(channelOf(thread.channel!, true), thread.message ?? null, jsonOf(call.body))) }
    const reaction = partsOf(call.path, '/api/v10/channels/{channel}/messages/{message}/reactions/{emoji}/@me')
    if (reaction && (call.method === 'PUT' || call.method === 'DELETE')) {
      const { reactions } = messageAt(channelOf(reaction.channel!, false), reaction.message!)
      const emoji = decodeURIComponent(reaction.emoji!)
      if (/^[\w ]+$/.test(emoji)) throw new No(400, 10014, 'Unknown Emoji')
      const who = reactions.get(emoji) ?? new Set<string>()
      if (call.method === 'PUT') {
        if (!reactions.has(emoji) && reactions.size >= 20) throw new No(400, 30010, 'Maximum number of reactions reached (20)')
        reactions.set(emoji, who.add(DEV_DISCORD_BOT.id))
      } else if (who.delete(DEV_DISCORD_BOT.id) && who.size === 0) reactions.delete(emoji)
      return { status: 204 }
    }
    const one = partsOf(call.path, '/api/v10/channels/{channel}/messages/{message}')
    if (one && call.method === 'GET') return { status: 200, body: shown(messageAt(channelOf(one.channel!, false), one.message!)) }
    if (one && call.method === 'DELETE') return remove(channelOf(one.channel!, false), one.message!)
    if (one && call.method === 'PATCH') {
      const [there, body] = [messageAt(channelOf(one.channel!, false), one.message!), jsonOf(call.body)]
      if (there.author !== DEV_DISCORD_BOT.id) throw new No(403, 50005, 'Cannot edit a message authored by another user')
      if (!isRecord(body) || typeof body.content !== 'string' || (body.content.trim() === '' && there.files.length === 0)) throw new No(400, 50006, 'Cannot send an empty message')
      if (body.content.length > 2000) throw badForm('content', 'BASE_TYPE_MAX_LENGTH', 'Must be 2000 or fewer in length.')
      Object.assign(there, { text: body.content.trim(), edited: now().getTime() })
      return { status: 200, body: shown(there) }
    }
    const { channel } = partsOf(call.path, '/api/v10/channels/{channel}/messages') ?? {}
    if (channel === undefined) throw new No(404, 0, '404: Not Found')
    if (call.method === 'GET') return { status: 200, body: written(channelOf(channel, false), call).map(m => shown(m)) }
    if (call.method !== 'POST') throw new No(405, 0, '405: Method Not Allowed')
    const isForm = mediaType(call.headers) === 'multipart/form-data'
    if (!isForm && mediaType(call.headers) !== 'application/json') throw new No(400, 50035, 'Invalid Form Body')
    channelOf(channel, true)
    const { body, files } = isForm ? await withFiles(call) : { body: jsonOf(call.body), files: [] }
    // Not documented: the numbers of a channel. "rate limits should not be hard coded"
    const wait = limits.take(`discord/${channel}`, 5, 1)
    if (wait !== null) throw limited(wait)
    return { status: 200, body: shown(write(channel, body, files), true) }
  }
  const limited = (wait: number) => new No(429, 0, 'You are being rate limited.', { retry_after: wait, global: false }, { 'retry-after': String(wait), 'x-ratelimit-limit': '5', 'x-ratelimit-remaining': '0', 'x-ratelimit-reset-after': String(wait) })
  const refused = ({ status, code, message, more, headers }: No): Answer => ({ status, headers, body: { message, code, ...more } })

  return {
    name: 'discord',
    label: 'Discord: one bot and the channels of a server',
    hosts: ['discord.com'],
    async handle(call) {
      try {
        return await answer(call)
      } catch (error) {
        if (error instanceof No) return refused(error)
        throw error
      }
    },
    failure(kind, _call, retryAfter) {
      if (kind === 'limit_429') return refused(limited(retryAfter))
      if (kind === 'error_500') return { status: 500, body: { message: '500: Internal Server Error', code: 0 } }
      // The token of a bot has no end; it stops working when its owner makes a new one
      ended = true
      return refused(new No(401, 0, '401: Unauthorized'))
    },
    state: () => ({ reads_text: readsText, level, roles: roles.map(({ id, name }) => ({ id, name })), members: Object.fromEntries(memberIds().map(id => [authorOf(id).username, [...(rolesOf.get(id) ?? [])].map(role => roles.find(one => one.id === role)!.name)])), made: made.map(one => ({ ...one, messages: messages.filter(m => m.channel === one.id).map(m => ({ id: m.id, by: authorOf(m.author).username, text: m.text, files: m.files })) })), reactions: messages.flatMap(m => [...m.reactions.keys()].map(emoji => ({ message: m.id, emoji }))), files: messages.flatMap(m => m.files.map(f => ({ message: m.id, ...f }))), channels: Object.fromEntries(Object.entries(DISCORD_CHANNELS).map(([name, id]) => [name, messages.filter(m => m.channel === id).map(m => ({ id: m.id, by: authorOf(m.author).username, text: m.text, calls: m.calls, everyone: m.everyone, answers: m.answers, flags: m.flags }))])) }),
    signIns: () => ({ bot: DEV_DISCORD_BOT, server: SERVER, channels: DISCORD_CHANNELS, roles: DISCORD_ROLES, people: Object.fromEntries(PEOPLE.map(p => [p.key, discordUser(p)])) }),
    guide: {
      follows: [`${DOCS}/reference`, `${DOCS}/resources/message`, `${DOCS}/resources/channel`, `${DOCS}/resources/guild`, `${DOCS}/topics/permissions`, `${DOCS}/topics/rate-limits`, `${DOCS}/topics/opcodes-and-status-codes`, `${DOCS}/events/gateway#message-content-intent`],
      read: '2026-12-31',
      notPlayed: ['the gateway and everything that Discord sends', 'the four channels that stand there cannot be changed or deleted', 'categories, voice channels and forums', 'embeds and components', 'the consent of a person (OAuth)'],
      refusals: [
        { what: 'A wrong token of the bot', answer: '401 with the code 0', document: `${DOCS}/reference#authentication` },
        { what: 'A request without a User-Agent of the form "DiscordBot ($url, $versionNumber)"', answer: '403 with the code 40333', document: `${DOCS}/reference#user-agent` },
        { what: 'A channel that the bot does not see, and one in which it may not write', answer: '403 with the codes 50001 and 50013', document: `${DOCS}/topics/opcodes-and-status-codes` },
        { what: 'An empty text, and one with more than 2,000 characters', answer: '400 with the codes 50006 and 50035', document: `${DOCS}/resources/message#create-message` },
        { what: 'The same nonce once more within minutes, with enforce_nonce', answer: 'the first message once more, and no second one', document: `${DOCS}/resources/message#create-message` },
        { what: 'The text of others without the intent', answer: 'an empty text', document: `${DOCS}/events/gateway#message-content-intent` },
        { what: 'To change or to delete a message that somebody else has written', answer: '403 with the codes 50005 and 50013', document: `${DOCS}/resources/message#edit-message` },
        { what: 'A second thread for one message', answer: '400 with the code 160004', document: `${DOCS}/resources/channel#start-thread-from-message` },
        { what: 'A role that stands above the one of the bot, or that belongs to a program', answer: '403 with the code 50013', document: `${DOCS}/topics/permissions#permission-hierarchy` },
        { what: 'The list of the members without the intent "Server Members"', answer: '403 with the code 50001', document: `${DOCS}/resources/guild#list-guild-members` },
        { what: 'A file above 20 MiB, or above 25 MiB in a server with the boost level 2', answer: '413 with the code 40005', document: `${DOCS}/reference#uploading-files` },
        { what: 'Too many messages in a channel', answer: '429 with retry_after and Retry-After', document: `${DOCS}/topics/rate-limits` },
      ],
    },
    commands: {
      say: {
        takes: '{ person, text, channel?, answers? } a person writes in a channel or in a thread: general when none is named',
        run(input: Input) {
          onlyFields(input, 'person', 'text', 'channel', 'answers')
          const name = textIn(input, 'channel', 'general')
          const own = made.find(channel => channel.id === name || channel.name === name)
          if (own) return { id: add({ channel: own.id, author: discordUser(personOf(input.person)), text: textIn(input, 'text'), answers: input.answers === undefined ? null : textIn(input, 'answers') }).id }
          if (!Object.hasOwn(DISCORD_CHANNELS, name)) throw new BadCommand(`there is no channel ${JSON.stringify(name.slice(0, 60))}: there is ${Object.keys(DISCORD_CHANNELS).join(', ')}`)
          return { id: add({ channel: DISCORD_CHANNELS[name as ChannelName], author: discordUser(personOf(input.person)), text: textIn(input, 'text'), answers: input.answers === undefined ? null : textIn(input, 'answers') }).id }
        },
      },
      server: {
        takes: '{ level?, more_roles?, is_out? } the boost level of the server, so many more roles that Mia has all of them, and whether the bot was thrown out',
        run(input: Input) {
          onlyFields(input, 'level', 'more_roles', 'is_out')
          level = Number(input.level ?? level)
          isOut = input.is_out === undefined ? isOut : input.is_out === true
          const mia = discordUser(PEOPLE.find(p => p.key === 'mia')!)
          const more = Array.from({ length: Number(input.more_roles ?? 0) }, (_, index): Role => ({ id: String(1_100_000_000_000_001_000n + BigInt(index)), name: `Team ${index + 1}`, permissions: '0', managed: false, position: 1 }))
          roles.push(...more)
          if (more.length > 0) rolesOf.set(mia, new Set([...(rolesOf.get(mia) ?? []), ...more.map(({ id }) => id)]))
          return { level, roles: roles.length, is_out: isOut }
        },
      },
      bot: {
        takes: '{ reads_text?, keeps_nonce?, lists_members? } whether the bot has the intents for the text of others and for the members, and whether an older message shows its nonce',
        run(input: Input) {
          onlyFields(input, 'reads_text', 'keeps_nonce', 'lists_members')
          listsMembers = input.lists_members === undefined ? listsMembers : input.lists_members === true
          readsText = input.reads_text === undefined ? readsText : input.reads_text === true
          keepsNonce = input.keeps_nonce === undefined ? keepsNonce : input.keeps_nonce === true
          return { reads_text: readsText, keeps_nonce: keepsNonce }
        },
      },
    },
    messages: (): ShownMessage[] => messages.map(m => ({ at: new Date(m.at).toISOString(), from: authorOf(m.author).username, place: `#${Object.entries(DISCORD_CHANNELS).find(([, id]) => id === m.channel)?.[0] ?? made.find(({ id }) => id === m.channel)?.name}`, text: m.text || m.files.map(f => f.name).join(', ') })),
    reset() {
      [messages, ended, readsText, keepsNonce, last] = [[], false, true, true, 0n]
      starts()
    },
  }
}
