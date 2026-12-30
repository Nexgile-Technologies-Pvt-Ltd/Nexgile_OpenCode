/**
 * A made-up Discord for one bot (CNX-6, #2014): channels of one server, messages with their numbers against repeats, and what was written before.
 *
 * Sources: `guide` at the end of this file. Where a document leaves something open, the code says `Not documented` and takes the stricter way.
 */
import { BadCommand, isRecord, jsonOf, mediaType, numberOf, onlyFields, partsOf, PEOPLE, personOf, textIn, type Answer, type AppCall, type AppService, type Around, type Input, type Person, type ShownMessage } from './core.ts'

export const DEV_DISCORD_BOT = { token: 'made-up-discord-token-of-the-bot', id: '1100000000000000900', name: 'nexgile-agents' } as const
const SERVER = '1100000000000000000'
/** The channels that there are. The bot does not see `board`, and may read in `rules` without writing there. */
export const DISCORD_CHANNELS = { general: '1100000000000000001', gates: '1100000000000000002', rules: '1100000000000000003', board: '1100000000000000004' } as const
type ChannelName = keyof typeof DISCORD_CHANNELS
export const discordUser = (person: Person): string => `11000000${numberOf(`discord/${person.email}`)}00`.slice(0, 19)

const DOCS = 'https://docs.discord.com/developers'
/** "the first second of 2015" */
const EPOCH = 1_420_070_400_000
/** "it will be checked for uniqueness in the past few minutes". Not documented: how many. */
const NONCE_MS = 3 * 60_000

interface Message { id: string; channel: string; author: string; text: string; at: number; nonce: string | null; answers: string | null; calls: string[]; everyone: boolean; flags: number }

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

  function add(of: Partial<Message> & Pick<Message, 'channel' | 'author' | 'text'>): Message {
    const at = now().getTime()
    last = [last + 1n, BigInt(at - EPOCH) << 22n].reduce((a, b) => (a > b ? a : b))
    const message = { id: String(last), at, nonce: null, answers: null, calls: [], everyone: false, flags: 0, ...of }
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
    content: readsText || m.author === DEV_DISCORD_BOT.id ? m.text : '', attachments: [], embeds: [], mentions: m.calls.map(authorOf), mention_roles: [], mention_everyone: m.everyone,
    timestamp: new Date(m.at).toISOString().replace('Z', '000+00:00'), edited_timestamp: null, tts: false, pinned: false, flags: m.flags, components: [],
    ...(m.nonce !== null && (isNew || keepsNonce) ? { nonce: m.nonce } : {}), ...(m.answers === null ? {} : { message_reference: { type: 0, message_id: m.answers, channel_id: m.channel, guild_id: SERVER } }),
  })

  function channelOf(id: string, writes: boolean): string {
    const name = (Object.keys(DISCORD_CHANNELS) as ChannelName[]).find(key => DISCORD_CHANNELS[key] === id)
    if (!name) throw new No(404, 10003, 'Unknown Channel')
    if (name === 'board') throw new No(403, 50001, 'Missing Access')
    if (writes && name === 'rules') throw new No(403, 50013, 'Missing Permissions')
    return id
  }
  function write(channel: string, body: unknown): Message {
    if (!isRecord(body)) throw new No(400, 50109, 'The request body contains invalid JSON.')
    const { content, nonce, enforce_nonce: enforced, message_reference: answers, allowed_mentions: allowed, flags = 0 } = body
    if (typeof content !== 'string' || content.trim() === '') throw new No(400, 50006, 'Cannot send an empty message')
    if (content.length > 2000) throw badForm('content', 'BASE_TYPE_MAX_LENGTH', 'Must be 2000 or fewer in length.')
    if (nonce !== undefined && String(nonce).length > 25) throw badForm('nonce', 'NONCE_TYPE_TOO_LONG', 'Nonce must be 25 or fewer in length.')
    const at = now().getTime()
    const before = nonce === undefined || enforced !== true ? undefined : messages.find(m => m.nonce === String(nonce) && m.author === DEV_DISCORD_BOT.id && at - m.at < NONCE_MS)
    if (before) return before
    const to = isRecord(answers) ? String(answers.message_id) : null
    if (to !== null && !messages.some(m => m.id === to && m.channel === channel)) throw badForm('message_reference', 'REPLIES_UNKNOWN_MESSAGE', 'Unknown message')
    // whom the text names is called, unless "allowed_mentions" says otherwise
    const parse = isRecord(allowed) && Array.isArray(allowed.parse) ? allowed.parse : ['users', 'roles', 'everyone']
    return add({
      channel, author: DEV_DISCORD_BOT.id, text: content.trim(), nonce: nonce === undefined ? null : String(nonce), answers: to, flags: Number(flags),
      calls: parse.includes('users') ? [...content.matchAll(/<@!?(\d+)>/g)].map(([, id]) => id!) : [], everyone: parse.includes('everyone') && /@(everyone|here)\b/.test(content),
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

  function answer(call: AppCall): Answer {
    // "Client requests that do not have a valid User Agent specified may be blocked and return a Cloudflare error"
    if (!/^DiscordBot \(https?:\/\/\S+, [\w.]+\)/.test(call.headers['user-agent'] ?? '')) throw new No(403, 40333, 'internal network error')
    if (call.headers.authorization !== `Bot ${DEV_DISCORD_BOT.token}` || ended) throw new No(401, 0, '401: Unauthorized')
    if (call.method === 'GET' && call.path === '/api/v10/users/@me') return { status: 200, body: authorOf(DEV_DISCORD_BOT.id) }
    const one = partsOf(call.path, '/api/v10/channels/{channel}/messages/{message}')
    if (one && call.method === 'DELETE') return remove(channelOf(one.channel!, false), one.message!)
    const { channel } = partsOf(call.path, '/api/v10/channels/{channel}/messages') ?? {}
    if (channel === undefined) throw new No(404, 0, '404: Not Found')
    if (call.method === 'GET') return { status: 200, body: written(channelOf(channel, false), call).map(m => shown(m)) }
    if (call.method !== 'POST') throw new No(405, 0, '405: Method Not Allowed')
    if (mediaType(call.headers) !== 'application/json') throw new No(400, 50035, 'Invalid Form Body')
    channelOf(channel, true)
    // Not documented: the numbers of a channel. "rate limits should not be hard coded"
    const wait = limits.take(`discord/${channel}`, 5, 1)
    if (wait !== null) throw limited(wait)
    return { status: 200, body: shown(write(channel, jsonOf(call.body)), true) }
  }
  const limited = (wait: number) => new No(429, 0, 'You are being rate limited.', { retry_after: wait, global: false }, { 'retry-after': String(wait), 'x-ratelimit-limit': '5', 'x-ratelimit-remaining': '0', 'x-ratelimit-reset-after': String(wait) })
  const refused = ({ status, code, message, more, headers }: No): Answer => ({ status, headers, body: { message, code, ...more } })

  return {
    name: 'discord',
    label: 'Discord: one bot and the channels of a server',
    hosts: ['discord.com'],
    handle(call) {
      try {
        return answer(call)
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
    state: () => ({ reads_text: readsText, channels: Object.fromEntries(Object.entries(DISCORD_CHANNELS).map(([name, id]) => [name, messages.filter(m => m.channel === id).map(m => ({ id: m.id, by: authorOf(m.author).username, text: m.text, calls: m.calls, everyone: m.everyone, answers: m.answers, flags: m.flags }))])) }),
    signIns: () => ({ bot: DEV_DISCORD_BOT, channels: DISCORD_CHANNELS, people: Object.fromEntries(PEOPLE.map(p => [p.key, discordUser(p)])) }),
    guide: {
      follows: [`${DOCS}/reference`, `${DOCS}/resources/message`, `${DOCS}/topics/rate-limits`, `${DOCS}/topics/opcodes-and-status-codes`, `${DOCS}/events/gateway#message-content-intent`],
      read: '2026-12-29',
      notPlayed: ['the gateway and everything that Discord sends', 'servers, roles and threads: four channels stand still', 'files, embeds and components', 'the consent of a person (OAuth)'],
      refusals: [
        { what: 'A wrong token of the bot', answer: '401 with the code 0', document: `${DOCS}/reference#authentication` },
        { what: 'A request without a User-Agent of the form "DiscordBot ($url, $versionNumber)"', answer: '403 with the code 40333', document: `${DOCS}/reference#user-agent` },
        { what: 'A channel that the bot does not see, and one in which it may not write', answer: '403 with the codes 50001 and 50013', document: `${DOCS}/topics/opcodes-and-status-codes` },
        { what: 'An empty text, and one with more than 2,000 characters', answer: '400 with the codes 50006 and 50035', document: `${DOCS}/resources/message#create-message` },
        { what: 'The same nonce once more within minutes, with enforce_nonce', answer: 'the first message once more, and no second one', document: `${DOCS}/resources/message#create-message` },
        { what: 'The text of others without the intent', answer: 'an empty text', document: `${DOCS}/events/gateway#message-content-intent` },
        { what: 'Too many messages in a channel', answer: '429 with retry_after and Retry-After', document: `${DOCS}/topics/rate-limits` },
      ],
    },
    commands: {
      say: {
        takes: '{ person, text, channel?, answers? } a person writes in a channel: general when none is named',
        run(input: Input) {
          onlyFields(input, 'person', 'text', 'channel', 'answers')
          const name = textIn(input, 'channel', 'general')
          if (!Object.hasOwn(DISCORD_CHANNELS, name)) throw new BadCommand(`there is no channel ${JSON.stringify(name.slice(0, 60))}: there is ${Object.keys(DISCORD_CHANNELS).join(', ')}`)
          return { id: add({ channel: DISCORD_CHANNELS[name as ChannelName], author: discordUser(personOf(input.person)), text: textIn(input, 'text'), answers: input.answers === undefined ? null : textIn(input, 'answers') }).id }
        },
      },
      bot: {
        takes: '{ reads_text?, keeps_nonce? } whether the bot has the intent for the text of others, and whether an older message shows its nonce',
        run(input: Input) {
          onlyFields(input, 'reads_text', 'keeps_nonce')
          readsText = input.reads_text === undefined ? readsText : input.reads_text === true
          keepsNonce = input.keeps_nonce === undefined ? keepsNonce : input.keeps_nonce === true
          return { reads_text: readsText, keeps_nonce: keepsNonce }
        },
      },
    },
    messages: (): ShownMessage[] => messages.map(m => ({ at: new Date(m.at).toISOString(), from: authorOf(m.author).username, place: `#${Object.entries(DISCORD_CHANNELS).find(([, id]) => id === m.channel)![0]}`, text: m.text })),
    reset() {
      [messages, ended, readsText, keepsNonce, last] = [[], false, true, true, 0n]
    },
  }
}
