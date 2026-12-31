/**
 * Discord: a bot that writes into the channels of a server and looks after them. https://docs.discord.com/developers/reference, read on 31 December 2026
 *
 * Discord remembers the number of a message ("nonce") for some minutes only. After that we look ourselves: among what our bot has written there
 * since the attempt began.
 */
import { BadInput, KeptClosed, NotAllowed } from '../calls/fill.ts'
import type { Json, JsonObject } from '../json.ts'
import { numberIn } from '../messages/index.ts'
import { attemptAt, beforeIn, CLOCKS_MS, inAnswer, isNotThere, isText, squeezed } from './common.ts'
import type { AppFunction, AppFunctions, AppPrepares, FunctionParts, PlaceReader, PrepareParts } from './index.ts'
import type { Show } from './shown.ts'
import { piecesOf } from './texts/cut.ts'

type Ask = FunctionParts['ask']
type Run = FunctionParts['run']

const ID = /^\d{17,20}$/
const channelIn = ({ channel }: JsonObject): string => numberIn(channel, ID, 'The channel is not named by its number, such as 1100000000000000001. In Discord it is under "Copy Channel ID" when the developer mode is on. A name can change, so it is not taken.')
const messageIn = (value: Json | undefined): string => numberIn(value, ID, 'The message is not named by its number, such as 1100000000000000001.')
const serverIn = ({ server }: JsonObject): string => numberIn(server, ID, 'The server is not named by its number, such as 1100000000000000000. In Discord it is under "Copy Server ID" when the developer mode is on.')
const personIn = (value: Json | undefined): string => numberIn(value, ID, 'The person is not named by a number. "list-members" gives it.')
const roleIn = (value: Json | undefined): string => numberIn(value, ID, 'The role is not named by its number. "read-server" gives it. A name can be given to another role, so it is not taken.')

// ── Texts ───────────────────────────────────────────────────────────────────────

/** "Must be 2000 or fewer in length", https://docs.discord.com/developers/resources/message#create-message */
const LONGEST = 2_000
/** Of it, for the signs that close a piece of code at the end of a message and open it again in the next one. */
const FENCES = 40
/** `[our bank](https://…)` would hide where a link goes. */
const shownOf = (text: Json | undefined): string => String(text).replaceAll('](', ']\\(')
function textOf({ text }: JsonObject): string {
  const sent = shownOf(text)
  if (squeezed(sent) === '' || sent.length > LONGEST) throw new BadInput('A message in Discord has 1 to 2,000 characters.')
  return sent
}

const PAIRS = [/\*\*/g, /__/g, /~~/g, /\|\|/g, /(?<!`)`(?!`)/g]
const isEven = (text: string, sign: RegExp): boolean => (text.match(sign)?.length ?? 0) % 2 === 0
/** Words in bold, or a piece of code, stay in one message when there is a place before or behind them. */
function staysWhole(text: string): boolean {
  if (!isEven(text, /```/g)) return false
  const last = text.slice(text.lastIndexOf('\n\n') + 1)
  return PAIRS.every((sign) => isEven(last, sign))
}
/** A long text as several messages. Code that is longer than one of them is closed at its end, and opened again in the next one. */
export function inMessages(input: Json | undefined): string[] {
  const text = shownOf(input)
  if (squeezed(text) === '') throw new BadInput('A message in Discord has at least one sign that people can see.')
  if (text.length <= LONGEST) return [text]
  let open: string | null = null
  return piecesOf(text, LONGEST - FENCES, (from, at) => staysWhole(text.slice(from, at))).map(({ from, to }) => {
    const [part, before] = [text.slice(from, to), open]
    for (const [, language] of part.matchAll(/```([\w+#-]{0,20})/g)) open = open === null ? `\`\`\`${language}` : null
    return `${before === null ? '' : `${before}\n`}${part}${open === null ? '' : '\n```'}`
  })
}

/** At most 25 characters, so the 32 digits of the attempt are written with letters. Each message of a long text has the next number. */
const nonceOf = (run: Run, index = 0): string => ((BigInt(`0x${String(run.attempt).replaceAll('-', '')}`) + BigInt(index)) & ((1n << 128n) - 1n)).toString(36).padStart(25, '0')

interface Author { id: string; username: string; global_name?: string | null; bot?: boolean }
interface Message { id: string; content: string; nonce?: string | number; author: Author; timestamp: string; channel_id: string; attachments?: Array<{ filename: string; size: number }> }
/** The number of whatever is made there begins with its time: https://docs.discord.com/developers/reference#snowflakes */
const EPOCH_MS = 1_420_070_400_000
const numberAt = (ms: number): string => String(BigInt(ms - EPOCH_MS) << 22n)
const madeAt = (id: string): number => Number(BigInt(id) >> 22n) + EPOCH_MS
const isOfAttempt = (run: Run, id: string): boolean => madeAt(id) >= Date.parse(attemptAt(run)) - CLOCKS_MS
const as = <Of>(value: Json | undefined): Of => value as unknown as Of
const [PAGE, PAGES] = [100, 10]

/** Always from the newest to the oldest. */
const written = async (ask: Ask, channel: string, query: Record<string, string>): Promise<Message[]> => as((await ask({ method: 'GET', path: '/channels/{channel}/messages', query }, { channel })).value)

/** What our bot has written there since the attempt began. */
async function ours(ask: Ask, run: Run, channel: string): Promise<Message[]> {
  const { value: me } = await ask({ method: 'GET', path: '/users/@me' })
  const all: Message[] = []
  let from = numberAt(Date.parse(attemptAt(run)) - CLOCKS_MS)
  for (let page = 1; ; page++) {
    const there = await written(ask, channel, { after: from, limit: String(PAGE) })
    all.push(...there)
    if (there.length < PAGE) break
    if (page === PAGES) throw new BadInput('So much was written in this channel since then that nobody can say whether the message is there.')
    from = there[0]!.id
  }
  return all.filter(({ author }) => author.id === (me as JsonObject).id)
}
/** Discord does not promise to show the number again. Then what stands in the message says it. */
const foundIn = (there: readonly Message[], nonce: string, isSame: (one: Message) => boolean): Message | undefined =>
  there.find((one) => String(one.nonce) === nonce) ?? there.findLast((one) => one.nonce === undefined && isSame(one))
const hasText = (text: string) => ({ content }: Message): boolean => squeezed(content) === squeezed(text)

/** So that no text calls anybody: names such as @everyone stay words. "replied_user": whoever wrote what is answered. */
const callsNobody = { parse: [] }
const sentAs = ({ id, channel_id: channel, timestamp }: Message): JsonObject => ({ message: id, channel, at: timestamp.replace(/\+00:00$/, 'Z') })
const asMany = (all: readonly Message[]): JsonObject => ({ ...sentAs(all[0]!), ...(all.length > 1 && { messages: all.map(({ id }) => id) }) })

/** How long two messages of one text are apart: "rate limits should not be hard coded", and a channel takes about five in five seconds. */
const APART_MS = 1_000

const sends = (answers: 'answerTo' | 'message'): AppFunction => async ({ input, run, known, writeDown, ask }) => {
  const [channel, parts] = [channelIn(input), inMessages(input.text)]
  const to = isText(input[answers]) ? messageIn(input[answers]) : null
  // the answer of an earlier try was lost, and a part of the text may stand there
  const there = known ? await ours(ask, run, channel) : []
  const all: Message[] = []
  for (const [index, text] of parts.entries()) {
    const nonce = nonceOf(run, index)
    const before = foundIn(there, nonce, hasText(text))
    if (before) {
      all.push(before)
      continue
    }
    if (parts.length > 1) await writeDown({ sent: all.length })
    // flag 4: no previews of links
    const body = { content: '${input.text}', nonce: '${input.nonce}', enforce_nonce: true, allowed_mentions: { ...callsNobody, ...(input.callsAuthor === true && { replied_user: true }) }, flags: 4, message_reference: '${input.reply}' }
    const values = { channel, text, nonce, ...(to !== null && index === 0 && { reply: { message_id: to } }) }
    all.push(as((await ask({ method: 'POST', path: '/channels/{channel}/messages', body }, values, parts.length > 1 ? { spaced: { of: channel, ms: APART_MS } } : {})).value))
  }
  return asMany(all)
}
const sent: AppFunction = async ({ input, run, ask }) => {
  const parts = inMessages(input.text)
  const there = await ours(ask, run, channelIn(input))
  const all = parts.map((text, index) => foundIn(there, nonceOf(run, index), hasText(text)))
  if (all.every((one) => one !== undefined)) return { found: [asMany(all)] }
  return { found: [], ...(all.some((one) => one !== undefined) && { goesOn: true }) }
}

/** As one message, for whoever still names the first version of "send-message". */
const oneMessage = ({ input, run }: Pick<PrepareParts, 'input' | 'run'>): JsonObject => ({ text: textOf(input), channel: channelIn(input), nonce: nonceOf(run), ...(isText(input.answerTo) && { reply: { message_id: messageIn(input.answerTo) } }) })
const oneSent: AppFunction = async ({ input, run, ask }) => {
  const one = foundIn(await ours(ask, run, channelIn(input)), nonceOf(run), hasText(textOf(input)))
  return { found: one === undefined ? [] : [one as unknown as Json] }
}

// ── Files ───────────────────────────────────────────────────────────────────────

const MIB = 1024 * 1024
/** "The default limit is 20 MiB for all users, but may be higher … by the server's Boost Tier", https://docs.discord.com/developers/reference#uploading-files */
const MOST_FILE = 20 * MIB
/** "The maximum request size when sending a message is 25 MiB", https://docs.discord.com/developers/resources/message#create-message. Its other fields need some of it. */
const MOST_REQUEST = 25 * MIB - 16 * 1024
/** From this level on, a server takes files of 50 MB and more: https://support.discord.com/hc/en-us/articles/360028038352 */
const LARGE_FILES_FROM = 2

async function fileFits(ask: Ask, channel: string, { name, size }: { name: string; size: number }): Promise<void> {
  if (size === 0) throw new BadInput(`"${name}" is empty.`)
  if (size <= MOST_FILE) return
  const has = `"${name}" has ${Math.ceil((size / MIB) * 10) / 10} MiB`
  if (size > MOST_REQUEST) throw new BadInput(`${has}, and Discord takes no more than 25 MiB from a program at once.`)
  const { guild_id: server } = as<{ guild_id?: string }>((await ask({ method: 'GET', path: '/channels/{channel}' }, { channel })).value)
  const { premium_tier: level = 0 } = server === undefined ? {} : as<{ premium_tier?: number }>((await ask({ method: 'GET', path: '/guilds/{server}' }, { server })).value)
  if (level < LARGE_FILES_FROM) throw new BadInput(`${has}. Discord takes files of up to 20 MiB, and larger ones only in a server with the boost level 2.`)
}
const sendFile: AppFunction = async ({ input, run, file, ask }) => {
  const [channel, one] = [channelIn(input), file(input.file)]
  const text = isText(input.text) ? textOf(input) : undefined
  await fileFits(ask, channel, one)
  const payload = JSON.stringify({ content: text, nonce: nonceOf(run), enforce_nonce: true, allowed_mentions: callsNobody, flags: 4, ...(isText(input.answerTo) && { message_reference: { message_id: messageIn(input.answerTo) } }) })
  return sentAs(as((await ask({ method: 'POST', path: '/channels/{channel}/messages', as: 'multipart', body: { payload_json: '${input.payload}', 'files[0]': { file: '${input.file}' } } }, { channel, payload, file: input.file! })).value))
}
const fileSent: AppFunction = async ({ input, run, file, ask }) => {
  const { size } = file(input.file)
  const one = foundIn(await ours(ask, run, channelIn(input)), nonceOf(run), ({ attachments = [] }) => attachments.some((there) => there.size === size))
  return { found: one === undefined ? [] : [sentAs(one)] }
}

// ── Messages that are there ─────────────────────────────────────────────────────

const read: AppFunction = async ({ input, limit, ask }) => {
  const [channel, all] = [channelIn(input), [] as Message[]]
  for (let page = PAGE; page === PAGE && all.length <= limit; ) {
    const there = await written(ask, channel, { ...(all.length > 0 && { before: all.at(-1)!.id }), limit: String(Math.min(PAGE, limit + 1 - all.length)) })
    all.push(...there)
    page = there.length
  }
  // Discord says it of programs only
  return all.map((one) => ({ ...one, author: { bot: false, ...one.author } })) as unknown as Json
}

const ONE = '/channels/{channel}/messages/{message}'
/** The bot has written it. An administrator may let it do more, and the others can never see that it was a program that changed their words. */
async function ownOne({ ask, me }: Pick<FunctionParts, 'ask' | 'me'>, at: { channel: string; message: string }): Promise<Message> {
  const one = as<Message>((await ask({ method: 'GET', path: ONE }, at)).value)
  if (one.author.id !== (await me())) throw new KeptClosed('Somebody else has written this message. The bot changes and deletes only its own ones.')
  return one
}
const change: AppFunction = async ({ input, known, writeDown, ask, me }) => {
  const [at, text] = [{ channel: channelIn(input), message: messageIn(input.message) }, textOf(input)]
  const { content } = await ownOne({ ask, me }, at)
  const before = isText(known?.before) ? known.before : content
  if (!known) await writeDown({ before }, 'before')
  if (content !== text) await ask({ method: 'PATCH', path: ONE, body: { content: '${input.text}', allowed_mentions: callsNobody } }, { ...at, text }, { mayRepeat: true })
  return { ...at, before }
}
const putBack: AppFunction = async ({ input, ...parts }) => {
  const { before: _, ...at } = (await change({ ...parts, input: { ...input, text: input.before! } })) as JsonObject
  return at
}
const remove: AppFunction = async ({ input, known, writeDown, ask, me }) => {
  const at = { channel: channelIn(input), message: messageIn(input.message) }
  try {
    await ownOne({ ask, me }, at)
  } catch (error) {
    // it was asked for before, and is gone
    if (known && isNotThere(error)) return {}
    throw error
  }
  if (!known) await writeDown({ begun: true })
  await ask({ method: 'DELETE', path: ONE }, at)
  return {}
}

/** "To use custom emoji, you must encode it in the format name:id", https://docs.discord.com/developers/resources/message#create-reaction */
function emojiIn(value: Json | undefined): string {
  const emoji = String(value).trim()
  if (/^\w{2,32}:\d{17,20}$/.test(emoji) || (/^(?:\p{Extended_Pictographic}|\p{Regional_Indicator}|[0-9#*]\ufe0f?\u20e3)/u.test(emoji) && [...new Intl.Segmenter('und', { granularity: 'grapheme' }).segment(emoji)].length === 1)) return emoji
  throw new BadInput('A reaction is one emoji, such as 👍, or one of the server as its name and its number: "gate:1100000000000000001".')
}
const reacts = (method: 'PUT' | 'DELETE'): AppFunction => async ({ input, ask }) => {
  const at = { channel: channelIn(input), message: messageIn(input.message) }
  await ask({ method, path: `${ONE}/reactions/{emoji}/@me` }, { ...at, emoji: emojiIn(input.emoji) }, { mayRepeat: true })
  return at
}

// ── The server and its channels ─────────────────────────────────────────────────

interface Role { id: string; name: string; permissions: string; managed: boolean; position: number }
interface Channel { id: string; type: number; guild_id?: string; name: string; topic?: string | null; parent_id?: string | null; position?: number; owner_id?: string; permission_overwrites?: Array<{ id: string; type: number; allow: string; deny: string }>; thread_metadata?: { archived: boolean } }

/** https://docs.discord.com/developers/topics/permissions#permissions-bitwise-permission-flags */
const BIT = { see: 1n << 10n, write: 1n << 11n } as const
/** Whoever has one of these can let themselves and others do everything else, or change what the server is. No program gives them away. */
const ADMINISTERS: ReadonlyArray<readonly [bigint, string]> = [[1n << 3n, 'Administrator'], [1n << 5n, 'Manage Server'], [1n << 28n, 'Manage Roles']]
const administers = ({ permissions }: Role): string[] => ADMINISTERS.filter(([bit]) => (BigInt(permissions) & bit) !== 0n).map(([, name]) => name)

/** What people see of a kind of channel: https://docs.discord.com/developers/resources/channel#channel-object-channel-types */
const KINDS: Readonly<Record<number, string>> = { 0: 'text', 2: 'voice', 4: 'category', 5: 'announcements', 10: 'thread', 11: 'thread', 12: 'thread', 13: 'stage', 15: 'forum', 16: 'media' }

const rolesOf = async (ask: Ask, server: string): Promise<Role[]> => as((await ask({ method: 'GET', path: '/guilds/{server}/roles' }, { server })).value)
/** From the highest to the lowest, without the one that everybody has: its number is the one of the server. */
const inOrder = (roles: readonly Role[], server: string): Role[] => roles.filter(({ id }) => id !== server).toSorted((a, b) => b.position - a.position)

const readServer: AppFunction = async ({ input, ask }) => {
  const server = serverIn(input)
  const there = as<{ name: string; description?: string | null; approximate_member_count?: number; preferred_locale?: string; premium_tier?: number; roles: Role[] }>((await ask({ method: 'GET', path: '/guilds/{server}', query: { with_counts: 'true' } }, { server })).value)
  return {
    server, name: there.name, about: there.description ?? null, members: there.approximate_member_count ?? null, language: there.preferred_locale ?? null, mostOfAFile: (there.premium_tier ?? 0) < LARGE_FILES_FROM ? MOST_FILE : MOST_REQUEST,
    roles: inOrder(there.roles, server).map((role) => ({ role: role.id, name: role.name, isAdministrator: administers(role).length > 0, isOfProgram: role.managed })),
  }
}

const isClosed = (server: string, { permission_overwrites: own = [] }: Channel): boolean => own.some(({ id, deny }) => id === server && (BigInt(deny) & BIT.see) !== 0n)
const channelAs = (server: string, one: Channel): JsonObject => ({ channel: one.id, name: one.name, kind: KINDS[one.type] ?? 'other', under: one.parent_id ?? null, topic: isText(one.topic) ? one.topic : null, isClosed: one.type === 12 || isClosed(server, one) })
const listChannels: AppFunction = async ({ input, limit, ask }) => {
  const server = serverIn(input)
  const [channels, { threads }] = [as<Channel[]>((await ask({ method: 'GET', path: '/guilds/{server}/channels' }, { server })).value), as<{ threads: Channel[] }>((await ask({ method: 'GET', path: '/guilds/{server}/threads/active' }, { server })).value)]
  // as people see them: a category, the channels in it, and the threads below each
  const below = (parent: string | null): Channel[] => channels.filter((one) => (one.parent_id ?? null) === parent).toSorted((a, b) => (a.position ?? 0) - (b.position ?? 0)).flatMap((one) => [one, ...threads.filter(({ parent_id: at }) => at === one.id), ...(one.type === 4 ? below(one.id) : [])])
  const seen = below(null)
  // the bot may see a channel and not the category around it
  const rest = channels.filter((one) => !seen.includes(one))
  return [...seen, ...rest].slice(0, limit + 1).map((one) => channelAs(server, one))
}

/** Discord writes the names of its channels in small letters, with "-" in place of a space. */
const asNamed = (name: string): string => name.trim().toLowerCase().replace(/\s+/g, '-')
/** What has this name there and was made about now: by this attempt, or for another case a moment before it. */
const channelsNamed = async (input: JsonObject, server: string, run: Run, ask: Ask): Promise<Channel[]> => as<Channel[]>((await ask({ method: 'GET', path: '/guilds/{server}/channels' }, { server })).value)
  .filter((one) => one.type === 0 && asNamed(one.name) === asNamed(String(input.name)) && (one.parent_id ?? null) === (input.under ?? null) && isOfAttempt(run, one.id))
const makeChannel: AppFunction = async ({ input, run, writeDown, ask, me }) => {
  const server = serverIn(input)
  const [roles, people] = [((input.onlyForRoles ?? []) as string[]).map(roleIn), ((input.onlyForPeople ?? []) as string[]).map(personIn)]
  const opens = async (): Promise<JsonObject[]> => [
    { id: server, type: 0, deny: String(BIT.see) }, { id: await me(), type: 1, allow: String(BIT.see | BIT.write) },
    ...roles.map((id) => ({ id, type: 0, allow: String(BIT.see) })), ...people.map((id) => ({ id, type: 1, allow: String(BIT.see) })),
  ]
  const values = { server, name: String(input.name).trim(), ...(isText(input.topic) && { topic: input.topic }), ...(isText(input.under) && { under: channelIn({ channel: input.under }) }), ...(roles.length + people.length > 0 && { opens: await opens() }) }
  const body = { name: '${input.name}', type: 0, topic: '${input.topic}', parent_id: '${input.under}', permission_overwrites: '${input.opens}' }
  await writeDown({ before: (await channelsNamed(input, server, run, ask)).map(({ id }) => id) })
  return channelAs(server, as((await ask({ method: 'POST', path: '/guilds/{server}/channels', body }, values)).value))
}
const channelMade: AppFunction = async ({ input, known, run, ask }) => {
  const [server, before] = [serverIn(input), beforeIn(known)]
  return { found: (await channelsNamed(input, server, run, ask)).filter(({ id }) => !before.has(id)).map((one) => channelAs(server, one)) }
}

/** https://docs.discord.com/developers/resources/channel#start-thread-from-message */
const QUIET_MINUTES: Readonly<Record<string, number>> = { hour: 60, day: 1_440, three_days: 4_320, week: 10_080 }
const threadAs = ({ id, name, parent_id: under }: Channel): JsonObject => ({ thread: id, name, channel: under ?? null })
const threadsNamed = async (input: JsonObject, channel: string, run: Run, ask: Ask, me: () => Promise<string>): Promise<Channel[]> => {
  const { guild_id: server } = as<Channel>((await ask({ method: 'GET', path: '/channels/{channel}' }, { channel })).value)
  const [{ threads }, own] = [as<{ threads: Channel[] }>((await ask({ method: 'GET', path: '/guilds/{server}/threads/active' }, { server: inAnswer(server, 'the server of the channel') })).value), await me()]
  return threads.filter((one) => one.parent_id === channel && one.owner_id === own && one.name === String(input.name).trim() && isOfAttempt(run, one.id))
}
const makeThread: AppFunction = async ({ input, run, writeDown, ask, me }) => {
  const [channel, isOfMessage] = [channelIn(input), isText(input.message)]
  if (isOfMessage && input.isClosed === true) throw new BadInput('A thread that belongs to a message is open to everybody who sees the channel. Leave out "message" for a closed one.')
  const values = { channel, name: String(input.name).trim(), minutes: QUIET_MINUTES[String(input.quietFor ?? 'three_days')]!, ...(isOfMessage && { message: messageIn(input.message) }), ...(!isOfMessage && { type: input.isClosed === true ? 12 : 11 }) }
  const body = { name: '${input.name}', auto_archive_duration: '${input.minutes}', type: '${input.type}' }
  if (!isOfMessage) await writeDown({ before: (await threadsNamed(input, channel, run, ask, me)).map(({ id }) => id) })
  return threadAs(as((await ask({ method: 'POST', path: isOfMessage ? `${ONE}/threads` : '/channels/{channel}/threads', body }, values)).value))
}
const threadMade: AppFunction = async ({ input, known, run, ask, me }) => {
  const channel = channelIn(input)
  if (isText(input.message)) {
    // "The id of the created thread will be the same as the id of the source message"
    const there = await ask({ method: 'GET', path: '/channels/{thread}' }, { thread: messageIn(input.message) }, { takes: [404] })
    return { found: there.status === 404 ? [] : [threadAs(as(there.value))] }
  }
  const before = beforeIn(known)
  return { found: (await threadsNamed(input, channel, run, ask, me)).filter(({ id }) => !before.has(id)).map(threadAs) }
}
const removeChannel: AppFunction = async ({ input, known, writeDown, ask }) => {
  const channel = channelIn(input)
  if (!known) await writeDown({ begun: true })
  await ask({ method: 'DELETE', path: '/channels/{channel}' }, { channel }, known ? { takes: [404] } : {})
  return {}
}

// ── People and their roles ──────────────────────────────────────────────────────

interface Member { user: Author; nick?: string | null; roles: string[]; joined_at: string | null }
const nameOf = ({ user, nick }: Member): string => nick || user.global_name || user.username
const memberAs = (one: Member, roles: readonly Role[], server: string): JsonObject => ({
  person: one.user.id, name: nameOf(one), userName: one.user.username, isBot: one.user.bot === true, joinedAt: one.joined_at,
  roles: inOrder(roles, server).filter(({ id }) => one.roles.includes(id)).map(({ id, name }) => ({ role: id, name })),
})
const [MEMBERS, MEMBER_PAGES] = [1_000, 20]
const listMembers: AppFunction = async ({ input, limit, ask }) => {
  const [server, role] = [serverIn(input), isText(input.role) ? roleIn(input.role) : null]
  const all: Member[] = []
  const add = (there: readonly Member[]): number => all.push(...there.filter((one) => role === null || one.roles.includes(role)))
  if (isText(input.beginsWith)) add(as<Member[]>((await ask({ method: 'GET', path: '/guilds/{server}/members/search', query: { query: '${input.words}', limit: String(role === null ? Math.min(MEMBERS, limit + 1) : MEMBERS) } }, { server, words: input.beginsWith })).value))
  else {
    let after: string | undefined
    for (let page = 1; all.length <= limit; page++) {
      if (page > MEMBER_PAGES) throw new BadInput(`Among the first ${MEMBERS * MEMBER_PAGES} members there are fewer than ${limit} with this role. Ask with "beginsWith".`)
      const size = role === null ? Math.min(MEMBERS, limit + 1 - all.length) : MEMBERS
      const there = as<Member[]>((await ask({ method: 'GET', path: '/guilds/{server}/members', query: { limit: String(size), after: '${input.after}' } }, { server, ...(after !== undefined && { after }) })).value)
      add(there)
      if (there.length < size) break
      after = there.at(-1)!.user.id
    }
  }
  const roles = await rolesOf(ask, server)
  return all.slice(0, limit + 1).map((one) => memberAs(one, roles, server))
}
const MEMBER = '/guilds/{server}/members/{person}'
const memberIn = async (ask: Ask, server: string, person: string): Promise<Member> => as((await ask({ method: 'GET', path: MEMBER }, { server, person })).value)
const readMember: AppFunction = async ({ input, ask }) => {
  const [server, person] = [serverIn(input), personIn(input.person)]
  return memberAs(await memberIn(ask, server, person), await rolesOf(ask, server), server)
}

/** Who gets which role. Whatever the settings of the area say: one with which somebody administers the server is never given and never taken by a program. */
async function roleChange({ input, ask }: Pick<FunctionParts, 'input' | 'ask'>): Promise<{ at: { server: string; person: string; role: string }; role: Role; member: Member; had: boolean }> {
  const at = { server: serverIn(input), person: personIn(input.person), role: roleIn(input.role) }
  if (at.role === at.server) throw new BadInput('This is the role that everybody in the server has.')
  const role = (await rolesOf(ask, at.server)).find(({ id }) => id === at.role)
  if (role === undefined) throw new BadInput('The server has no role with this number. "read-server" lists them.')
  const rights = administers(role)
  if (rights.length > 0) throw new KeptClosed(`With the role "${role.name}" somebody administers the server (${rights.join(', ')}). No program gives or takes such a role, also when the settings of the area name it. A person does it in Discord.`)
  if (role.managed) throw new NotAllowed(`The role "${role.name}" belongs to a program or to a subscription, and only Discord gives it.`)
  const member = await memberIn(ask, at.server, at.person)
  return { at, role, member, had: member.roles.includes(at.role) }
}
const changesRole = (method: 'PUT' | 'DELETE'): AppFunction => async ({ input, known, writeDown, ask }) => {
  const { at, role, member, had } = await roleChange({ input, ask })
  const before = typeof known?.had === 'boolean' ? known.had : had
  if (!known) await writeDown({ had })
  if (had !== (method === 'PUT')) await ask({ method, path: `${MEMBER}/roles/{role}` }, at, { mayRepeat: true })
  return { person: at.person, name: nameOf(member), role: at.role, roleName: role.name, changed: before !== (method === 'PUT') }
}
const showsRole = (gives: boolean): Show => async ({ input, ask }) => {
  const { role, member, had } = await roleChange({ input, ask })
  return { parts: [], rights: [{ who: nameOf(member), ...(isText(member.user.username) && { about: `@${member.user.username}` }), before: had ? role.name : null, after: gives ? role.name : null }], facts: [] }
}

/** A thread lies in a channel, and a channel may lie in a category. */
export const PLACES: Readonly<Record<string, PlaceReader>> = {
  above: async (value, { ask }) => {
    const above: string[] = []
    for (let id: string | null | undefined = value; id && ID.test(id) && above.length < 2; ) {
      // one that is not there, or that the bot does not see, stands under nothing that an administrator has allowed
      const { status, value: there } = await ask({ method: 'GET', path: '/channels/{channel}' }, { channel: id }, { takes: [403, 404] })
      id = status === 200 ? as<Channel>(there).parent_id : null
      if (id) above.push(id)
    }
    return above
  },
}

export const PREPARE: AppPrepares[string] = { message: oneMessage }
export const SHOWS: Readonly<Record<string, Show>> = { 'role-given': showsRole(true), 'role-taken': showsRole(false) }
export const RUN: AppFunctions[string] = {
  send: sends('answerTo'), sent, answer: sends('message'), 'one-sent': oneSent, 'send-file': sendFile, 'file-sent': fileSent, read, change, 'put-text-back': putBack, delete: remove, react: reacts('PUT'), 'take-reaction-back': reacts('DELETE'),
  'read-server': readServer, 'list-channels': listChannels, 'make-channel': makeChannel, 'channel-made': channelMade, 'make-thread': makeThread, 'thread-made': threadMade, 'delete-channel': removeChannel,
  'list-members': listMembers, 'read-member': readMember, 'give-role': changesRole('PUT'), 'take-role': changesRole('DELETE'),
}
