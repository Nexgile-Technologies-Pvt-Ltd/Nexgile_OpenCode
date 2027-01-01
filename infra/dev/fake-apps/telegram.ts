/**
 * A made-up Telegram for one bot (BAS-3, #1982): the Bot API with a webhook and its secret, texts with their markup, files both ways,
 * buttons, private chats and one group. In one thing it is the "local Bot API server" of the documents: a webhook may be an address
 * of this machine over HTTP, on any port. Every other address without HTTPS is refused.
 *
 * Sources: `guide` at the end of this file. The texts of the errors are not in the documents ("its contents are subject to change
 * in the future"), so a program reads the number, `error_code` and `parameters`.
 */
import { BadCommand, filesIn, formOf, idOf, isRecord, jsonOf, mediaType, numberOf, onlyFields, partsOf, PEOPLE, personOf, textIn, typeOf, type Answer, type AppCall, type AppService, type Around, type FileIn, type Input, type Person, type SentAnswer, type ShownMessage } from './core.ts'

export const DEV_TELEGRAM_BOT = { token: '700000001:made-up-telegram-token', id: 700000001, username: 'nexgile_agents_bot', name: 'Nexgile Agents' } as const
export const telegramUser = (person: Person): number => numberOf(`telegram/${person.email}`)
export const GROUP = { id: -1_001_700_000_001, title: 'Drivers North' } as const
/** The number that the group had before it became a supergroup. Whoever still writes it is told the new one. */
const GROUP_BEFORE = -700_000_001
const SECRET_HEADER = 'x-telegram-bot-api-secret-token'
/** "The maximum file size to download is 20 MB", "50 MB for other files", "10 MB max size for photos". */
const MB = 1024 * 1024
/** What an administrator may do: https://core.telegram.org/bots/api#chatmemberadministrator */
const ADMIN_MAY = ['can_delete_messages', 'can_invite_users', 'can_pin_messages', 'can_change_info', 'can_restrict_members', 'can_promote_members'] as const

interface TgFile { id: string; unique: string; name: string; type: string; bytes: Uint8Array; path: string; until: number }
interface TgMessage { album: string | null; other: Record<string, unknown> | null; id: number; chat: number; from: number; bot: boolean; date: number; text: string; entities: unknown[]; caption: boolean; file: string | null; photo: boolean; voice: number | null; keyboard: Array<Array<Record<string, unknown>>> | null; edited: number | null; replyTo: number | null; deleted: boolean }

/** "Incoming updates are stored on the server until the bot receives them either way, but they will not be kept longer than 24 hours." */
const KEPT_MS = 86_400_000
/** "We will repeat the request and give up after a reasonable number of attempts." Not documented: after how long each time. */
const AGAIN_MS = [1000, 5000, 30_000, 120_000, 600_000, 3_600_000, 14_400_000, 43_200_000]

class No extends Error {
  constructor(readonly code: number, readonly description: string, readonly parameters?: Record<string, unknown>) {
    super(description)
  }
}
const bad = (what: string) => new No(400, `Bad Request: ${what}`)

/** What a bot can say itself about a part of its text, in place of a markup. https://core.telegram.org/bots/api#messageentity */
const LOOKS = new Set(['bold', 'italic', 'underline', 'strikethrough', 'spoiler', 'blockquote', 'expandable_blockquote', 'code', 'pre', 'text_link', 'text_mention', 'custom_emoji', 'date_time', 'mention', 'hashtag', 'cashtag', 'bot_command', 'url', 'email', 'phone_number', 'bank_card_number', 'ton_address'])
/** What people send that is no text and no file, as it stands in a message. */
const OTHER: Record<string, Record<string, unknown>> = {
  sticker: { sticker: { file_id: 'made-up-sticker', file_unique_id: 'made-up-sticker', type: 'regular', width: 512, height: 512, is_animated: false, is_video: false, emoji: '👍' } },
  location: { location: { latitude: 52.52, longitude: 13.405 } },
  contact: { contact: { phone_number: '+49 30 0000000', first_name: 'Made up' } },
  video: { video: { file_id: 'made-up-video', file_unique_id: 'made-up-video', width: 640, height: 480, duration: 5, mime_type: 'video/mp4', file_size: 1000 } },
  animation: { animation: { file_id: 'made-up-animation', file_unique_id: 'made-up-animation', width: 640, height: 480, duration: 5, mime_type: 'video/mp4', file_size: 1000 }, document: { file_id: 'made-up-animation', file_unique_id: 'made-up-animation', file_name: 'a.mp4', mime_type: 'video/mp4', file_size: 1000 } },
  pinned: { pinned_message: { message_id: 1, date: 0 } },
}

const TAGS = new Set(['b', 'strong', 'i', 'em', 'u', 'ins', 's', 'strike', 'del', 'span', 'tg-spoiler', 'a', 'tg-emoji', 'tg-time', 'code', 'pre', 'blockquote'])

/** The text without its markup and what the markup said. Markup that is not right is refused, as Telegram does. https://core.telegram.org/bots/api#formatting-options */
export function parseMarkup(text: string, mode: unknown): { text: string; entities: Array<{ type: string; offset: number; length: number }> } {
  const wrong = (what: string) => bad(`can't parse entities: ${what}`)
  if (mode === undefined || mode === '') return { text, entities: [] }
  let out = ''
  const entities: Array<{ type: string; offset: number; length: number }> = []
  const open: Array<{ type: string; offset: number; at: number }> = []
  const close = (type: string): void => {
    const last = open.pop()!
    if (out.length > last.offset) entities.push({ type, offset: last.offset, length: out.length - last.offset })
  }
  if (mode === 'HTML') {
    for (let i = 0; i < text.length; ) {
      const c = text[i]!
      if (c === '&') {
        const entity = /^&(lt|gt|amp|quot|#\d+|#x[0-9a-f]+);/i.exec(text.slice(i))
        if (entity) {
          const name = entity[1]!.toLowerCase()
          out += name.startsWith('#') ? String.fromCodePoint(name[1] === 'x' ? parseInt(name.slice(2), 16) : Number(name.slice(1))) : { lt: '<', gt: '>', amp: '&', quot: '"' }[name]!
          i += entity[0].length
          continue
        }
      }
      if (c !== '<') {
        out += c
        i++
        continue
      }
      const tag = /^<(\/?)([a-zA-Z][a-zA-Z0-9-]*)((?:\s+[a-zA-Z-]+(?:="[^"]*")?)*)\s*>/.exec(text.slice(i))
      if (!tag) throw wrong(`Unsupported start tag "${/^<\/?([^\s>]*)/.exec(text.slice(i))?.[1]?.slice(0, 30) ?? ''}" at byte offset ${Buffer.byteLength(text.slice(0, i))}`)
      const name = tag[2]!.toLowerCase()
      if (!TAGS.has(name)) throw wrong(`Unsupported start tag "${name}" at byte offset ${Buffer.byteLength(text.slice(0, i))}`)
      if (tag[1] === '') open.push({ type: name, offset: out.length, at: i })
      else {
        if (open.length === 0) throw wrong(`Unexpected end tag at byte offset ${Buffer.byteLength(text.slice(0, i))}`)
        if (open.at(-1)!.type !== name) throw wrong(`Unmatched end tag at byte offset ${Buffer.byteLength(text.slice(0, i))}, expected "</${open.at(-1)!.type}>", found "</${name}>"`)
        close({ b: 'bold', strong: 'bold', i: 'italic', em: 'italic', u: 'underline', ins: 'underline', s: 'strikethrough', strike: 'strikethrough', del: 'strikethrough', a: 'text_link', code: 'code', pre: 'pre', blockquote: 'blockquote' }[name] ?? 'spoiler')
      }
      i += tag[0].length
    }
    if (open.length > 0) throw wrong(`Can't find end tag corresponding to start tag "${open.at(-1)!.type}"`)
    return { text: out, entities }
  }
  if (mode === 'MarkdownV2') {
    const RESERVED = '_*[]()~`>#+-=|{}.!'
    const MARKS: Array<[string, string]> = [['```', 'pre'], ['||', 'spoiler'], ['__', 'underline'], ['*', 'bold'], ['_', 'italic'], ['~', 'strikethrough'], ['`', 'code']]
    const noEnd = () => {
      const { type, at } = open.at(-1)!
      const name = MARKS.find(([sign]) => sign === type)![1]
      return wrong(`Can't find end of ${name[0]!.toUpperCase()}${name.slice(1)} entity at byte offset ${Buffer.byteLength(text.slice(0, at))}`)
    }
    for (let i = 0; i < text.length; ) {
      const inCode = open.at(-1)?.type === '`' || open.at(-1)?.type === '```'
      if (text[i] === '\\' && i + 1 < text.length && text.charCodeAt(i + 1) <= 126) {
        out += text[i + 1]
        i += 2
        continue
      }
      const mark = MARKS.find(([sign]) => text.startsWith(sign, i) && (!inCode || open.at(-1)!.type === sign))
      if (mark) {
        const [sign, type] = mark
        if (open.at(-1)?.type === sign) close(type)
        else {
          if (open.some(o => o.type === sign)) throw noEnd()
          open.push({ type: sign, offset: out.length, at: i })
        }
        i += sign.length
        continue
      }
      if (inCode) {
        out += text[i++]
        continue
      }
      const link = /^!?\[/.exec(text.slice(i))
      if (link) {
        const end = /^!?\[((?:\\.|[^\]\\])*)\]\(((?:\\.|[^)\\])*)\)/.exec(text.slice(i))
        if (!end) throw wrong(`Can't find end of a URL at byte offset ${Buffer.byteLength(text.slice(0, i))}`)
        const inner = parseMarkup(end[1]!, mode)
        entities.push(...inner.entities.map(e => ({ ...e, offset: e.offset + out.length })), { type: 'text_link', offset: out.length, length: inner.text.length })
        out += inner.text
        i += end[0].length
        continue
      }
      if (text[i] === '>' && (i === 0 || text[i - 1] === '\n')) {
        i++
        continue
      }
      if (RESERVED.includes(text[i]!)) throw wrong(`Character '${text[i]}' is reserved and must be escaped with the preceding '\\'`)
      out += text[i++]
    }
    if (open.length > 0) throw noEnd()
    return { text: out, entities }
  }
  if (mode === 'Markdown') return { text, entities: [] }
  throw bad('unsupported parse_mode')
}

export function createTelegram(around: Around): AppService {
  const { now, at, limits } = around
  let hook: { url: string; secret: string; allowed: string[] | null; lastError: { at: number; text: string } | null; ip: string }
  let chats: Map<number, { started: boolean; blocked: boolean; deleted: boolean }>
  let group: { hasBot: boolean; isAdmin: boolean; may: string[]; pinned: number[] }
  let polls: Map<string, { question: string; options: string[]; isAnonymous: boolean; several: boolean; isClosed: boolean; closes: number | null; votes: Map<number, number[]> }>
  let links: Map<string, { chat: number; name: string | null; until: number | null; most: number | null; asks: boolean; isRevoked: boolean }>
  /** So many requests answer nothing: the bot asks for its updates somewhere else too. */
  let twice = 0
  let messages: TgMessage[]
  let files: Map<string, TgFile>
  let queries: Map<string, { from: number; until: number; answered: boolean }>
  /** "Incoming updates are stored on the server until the bot receives them either way": from here a webhook or `getUpdates` takes them. */
  let pending: Array<{ body: { update_id: number } & Record<string, unknown>; at: number; trying: boolean }>
  let drafts: Map<string, string>
  let actions: string[]
  let commands: unknown[]
  let privacy: boolean
  let languages: Map<number, string>
  let updateId = 0
  let messageId = 0
  let ended = false

  function reset(): void {
    hook = { url: '', secret: '', allowed: null, lastError: null, ip: '127.0.0.1' }
    chats = new Map()
    group = { hasBot: false, isAdmin: false, may: [], pinned: [] }
    polls = new Map()
    links = new Map()
    twice = 0
    messages = []
    files = new Map()
    queries = new Map()
    pending = []
    drafts = new Map()
    actions = []
    commands = []
    privacy = true
    languages = new Map()
    ended = false
  }
  reset()

  const seconds = () => Math.floor(now().getTime() / 1000)
  const people = () => PEOPLE
  const personAt = (id: number) => people().find(p => telegramUser(p) === id)
  const userShown = (id: number) => {
    if (id === DEV_TELEGRAM_BOT.id) return { id, is_bot: true, first_name: DEV_TELEGRAM_BOT.name, username: DEV_TELEGRAM_BOT.username }
    const person = personAt(id)!
    const [first, ...rest] = person.name.split(' ')
    // A name in Telegram is what the person wrote there: it proves nothing about who it is in the company
    return { id, is_bot: false, first_name: first!, last_name: rest.join(' '), username: `${person.key}_made_up`, language_code: languages.get(id) ?? 'en' }
  }
  const chatShown = (id: number) => {
    if (id === GROUP.id) return { id, title: GROUP.title, type: 'supergroup' }
    const { is_bot: _bot, language_code: _language, ...rest } = userShown(id) as Record<string, unknown>
    return { ...rest, type: 'private' }
  }
  const fileShown = (f: TgFile) => ({ file_id: f.id, file_unique_id: f.unique, file_size: f.bytes.byteLength })
  function messageShown(m: TgMessage): Record<string, unknown> {
    const file = m.file === null ? null : files.get(m.file)!
    const reply = m.replyTo === null ? undefined : messages.find(o => o.chat === m.chat && o.id === m.replyTo)
    return {
      message_id: m.id, from: userShown(m.from), chat: chatShown(m.chat), date: m.date, ...(m.album === null ? {} : { media_group_id: m.album }), ...m.other, ...(m.edited === null ? {} : { edit_date: m.edited }), ...(reply ? { reply_to_message: { ...messageShown({ ...reply, replyTo: null }) } } : {}),
      ...(file ? (m.voice !== null ? { voice: { duration: m.voice, mime_type: file.type, ...fileShown(file) } } : m.photo ? { photo: [{ ...fileShown(file), width: 1280, height: 960 }] } : { document: { file_name: file.name, mime_type: file.type, ...fileShown(file) } }) : {}),
      ...(m.text === '' ? {} : { [m.caption ? 'caption' : 'text']: m.text }), ...(m.entities.length > 0 ? { [m.caption ? 'caption_entities' : 'entities']: m.entities } : {}), ...(m.keyboard ? { reply_markup: { inline_keyboard: m.keyboard } } : {}),
    }
  }
  function add(of: Partial<TgMessage> & Pick<TgMessage, 'chat' | 'from' | 'text'>): TgMessage {
    const message: TgMessage = { album: null, other: null, id: ++messageId, bot: of.from === DEV_TELEGRAM_BOT.id, date: seconds(), entities: [], caption: false, file: null, photo: false, voice: null, keyboard: null, edited: null, replyTo: null, deleted: false, ...of }
    messages.push(message)
    return message
  }
  function keep(file: FileIn): TgFile {
    const n = String(around.next())
    const kept: TgFile = { id: `made-up-file-${idOf('', n, 20)}`, unique: idOf('AQAD', n, 8), name: file.name, type: file.type || typeOf(file.name), bytes: file.bytes, path: '', until: 0 }
    files.set(kept.id, kept)
    return kept
  }

  // ── Updates ───────────────────────────────────────────────────────────────────────────────────────────────────────

  const USUAL = ['message', 'edited_message', 'callback_query', 'poll', 'poll_answer', 'my_chat_member']
  const waitingNow = () => (pending = pending.filter(u => now().getTime() - u.at < KEPT_MS))
  async function update(kind: string, value: Record<string, unknown>): Promise<SentAnswer | null> {
    if (!(hook.allowed ?? USUAL).includes(kind)) return null
    const entry = { body: { update_id: 900_000_000 + ++updateId, [kind]: value }, at: now().getTime(), trying: false }
    pending.push(entry)
    return deliver(entry, kind, 1)
  }
  /** One attempt at the webhook that is set now. An update that it does not take waits. */
  async function deliver(entry: (typeof pending)[number], kind: string, attempt: number): Promise<SentAnswer | null> {
    entry.trying = hook.url !== '' && waitingNow().includes(entry)
    if (!entry.trying) return null
    const { secret } = hook
    const answer = await around.send({
      service: 'telegram', kind: `update/${kind}`, url: hook.url, body: JSON.stringify(entry.body), timeoutMs: 60_000, attempt,
      // Telegram signs nothing: whoever knows the secret is Telegram. So an old message carries the same one
      headers: signed => ({ 'content-type': 'application/json', 'accept-encoding': 'gzip, deflate', ...(secret === '' ? {} : { [SECRET_HEADER]: signed === 'wrong' ? 'another-secret' : secret }) }),
    })
    if (answer.status < 200 || answer.status > 299) {
      hook.lastError = { at: seconds(), text: answer.status === 0 ? (answer.problem === 'timeout' ? 'Read timeout expired' : 'Connection refused') : `Wrong response from the webhook: ${answer.status}` }
      const wait = AGAIN_MS[attempt - 1]
      if (wait === undefined) pending = pending.filter(u => u !== entry)
      else around.later(() => deliver(entry, kind, attempt + 1), wait)
      return answer
    }
    pending = pending.filter(u => u !== entry)
    // "You can perform a request to the Bot API while sending an answer to the webhook"
    const asked = jsonOf(Buffer.from(answer.body))
    if (isRecord(asked) && typeof asked.method === 'string') {
      const { method, ...args } = asked
      try {
        run(method, args, { pageSize: null })
      } catch (error) {
        if (!(error instanceof No)) throw error
      }
    }
    return answer
  }

  // ── The Bot API ───────────────────────────────────────────────────────────────────────────────────────────────────

  function chatOf(value: unknown): number {
    const id = Number(value)
    if (value === undefined || value === '') throw bad('chat_id is empty')
    if (id === GROUP_BEFORE) throw new No(400, 'Bad Request: group chat was upgraded to a supergroup chat', { migrate_to_chat_id: GROUP.id })
    if (id === GROUP.id) {
      if (!group.hasBot) throw new No(403, 'Forbidden: bot is not a member of the supergroup chat')
      return id
    }
    if (!personAt(id)) throw bad('chat not found')
    const chat = chats.get(id)
    if (!chat?.started) throw new No(403, "Forbidden: bot can't initiate conversation with a user")
    if (chat.deleted) throw new No(403, 'Forbidden: user is deactivated')
    if (chat.blocked) throw new No(403, 'Forbidden: bot was blocked by the user')
    return id
  }
  /** "avoid sending more than one message per second" in a chat, "20 messages per minute" in a group, "about 30 messages per second" together. */
  function pace(chat: number): void {
    const wait = limits.take('telegram/all', 30, 30) ?? (chat === GROUP.id ? limits.take(`telegram/${chat}`, 20, 20 / 60) : limits.take(`telegram/${chat}`, 5, 1))
    if (wait !== null) throw new No(429, `Too Many Requests: retry after ${wait}`, { retry_after: wait })
  }
  /** JSON in a form or a query; an empty text is nothing. A text that is no JSON stays a text, which no method takes. */
  const parsed = (value: unknown) => {
    if (typeof value !== 'string') return value
    const found = value === '' ? undefined : jsonOf(Buffer.from(value))
    return found === undefined && value !== '' ? value : found
  }
  function keyboardOf(value: unknown): TgMessage['keyboard'] {
    const markup = parsed(value)
    if (markup === undefined || markup === null) return null
    if (!isRecord(markup)) throw bad("can't parse reply keyboard markup JSON object")
    if (markup.inline_keyboard === undefined) return null
    const rows = markup.inline_keyboard
    if (!Array.isArray(rows) || rows.some(row => !Array.isArray(row))) throw bad("can't parse inline keyboard button")
    for (const button of rows.flat() as unknown[]) {
      if (!isRecord(button) || typeof button.text !== 'string' || button.text === '') throw bad("can't parse inline keyboard button: Text buttons are unallowed in the inline keyboard")
      if (button.callback_data === undefined && button.url === undefined && button.web_app === undefined && button.copy_text === undefined) throw bad("can't parse inline keyboard button: Text buttons are unallowed in the inline keyboard")
      // "Data to be sent in a callback query to the bot when the button is pressed, 1-64 bytes"
      if (button.callback_data !== undefined && (typeof button.callback_data !== 'string' || button.callback_data === '' || Buffer.byteLength(button.callback_data) > 64)) throw bad('BUTTON_DATA_INVALID')
      if (button.url !== undefined && !/^(https?|tg):\/\//.test(String(button.url))) throw bad(`inline keyboard button URL '${String(button.url).slice(0, 60)}' is invalid: Wrong HTTP URL`)
    }
    return rows as Array<Array<Record<string, unknown>>>
  }
  /** Not documented: whether a character is one of Unicode or one of UTF-16. The stricter count is taken: UTF-16, as for the entities. */
  function textOf(value: unknown, mode: unknown, longest: number, what: string, given?: unknown): { text: string; entities: unknown[] } {
    const found = parseMarkup(value === undefined ? '' : String(value), mode)
    if (found.text.length > longest) throw bad(what)
    return given === undefined || (mode !== undefined && mode !== '') ? found : { text: found.text, entities: entitiesOf(parsed(given), found.text) }
  }
  /** "A JSON-serialized list of special entities that appear in message text, which can be specified instead of parse_mode". The real one leaves out what is not right; here it is refused, so that a test sees it. */
  function entitiesOf(given: unknown, text: string): unknown[] {
    if (!Array.isArray(given)) throw bad("can't parse entities: expected an Array of MessageEntity")
    for (const one of given as unknown[]) {
      if (!isRecord(one) || !LOOKS.has(String(one.type))) throw bad("can't parse entities: unsupported type specified")
      const [offset, length] = [one.offset, one.length]
      if (typeof offset !== 'number' || typeof length !== 'number' || !Number.isInteger(offset) || !Number.isInteger(length) || offset < 0 || length < 1 || offset + length > text.length) throw bad('ENTITY_BOUNDS_INVALID')
      if (one.type === 'text_link' && !/^(https?|tg|mailto):/.test(String(one.url))) throw bad("can't parse entities: field \"url\" must be a link")
    }
    return given
  }
  function replyOf(args: Record<string, unknown>, chat: number): number | null {
    const given = parsed(args.reply_parameters)
    if (given !== undefined && !isRecord(given)) throw bad("can't parse reply parameters JSON object")
    const id = isRecord(given) ? given.message_id : args.reply_to_message_id
    if (id === undefined) return null
    if (messages.some(m => m.chat === chat && m.id === Number(id) && !m.deleted)) return Number(id)
    if (isRecord(given) && given.allow_sending_without_reply === true) return null
    throw bad('message to be replied not found')
  }
  /** "The bot must be an administrator in the chat for this to work and must have the appropriate administrator rights". */
  const mustBe = (chat: number, right: (typeof ADMIN_MAY)[number], what: string): void => {
    if (chat === GROUP.id && !(group.isAdmin && group.may.includes(right))) throw bad(`not enough rights to ${what}`)
  }
  const thereIn = (args: Record<string, unknown>, chat: number, what: string): TgMessage => {
    const found = messages.find(m => m.chat === chat && m.id === Number(args.message_id) && !m.deleted)
    if (!found) throw bad(`message to ${what} not found`)
    return found
  }
  const pollOf = (message: TgMessage): string | undefined => (message.other?.poll as { id: string } | undefined)?.id
  /** A poll goes with its message. */
  const pollsThere = (): Record<string, unknown> => Object.fromEntries(messages.flatMap(message => {
    const id = message.deleted ? undefined : pollOf(message)
    return id === undefined ? [] : [[id, pollShown(id)]]
  }))
  /** "True: the poll needs to be anonymous, defaults to True": then nobody is told who has chosen what. */
  function pollShown(id: string): Record<string, unknown> {
    const poll = polls.get(id)!
    if (poll.closes !== null && poll.closes <= seconds()) poll.isClosed = true
    const count = (index: number) => [...poll.votes.values()].filter(chosen => chosen.includes(index)).length
    return {
      id, question: poll.question, options: poll.options.map((text, index) => ({ persistent_id: `${id}-${index}`, text, voter_count: count(index) })), total_voter_count: poll.votes.size, is_closed: poll.isClosed,
      is_anonymous: poll.isAnonymous, type: 'regular', allows_multiple_answers: poll.several, allows_revoting: true, members_only: false, ...(poll.closes === null ? {} : { close_date: poll.closes }),
    }
  }
  const isTrue = (value: unknown) => String(value) === 'true'
  const linkShown = (link: string) => {
    const { name, until, most, asks, isRevoked } = links.get(link)!
    return { invite_link: link, creator: userShown(DEV_TELEGRAM_BOT.id), creates_join_request: asks, is_primary: false, is_revoked: isRevoked, ...(name === null ? {} : { name }), ...(until === null ? {} : { expire_date: until }), ...(most === null ? {} : { member_limit: most }) }
  }
  const memberShown = (id: number) => {
    const all = (may: readonly string[]) => ({ can_be_edited: false, is_anonymous: false, ...Object.fromEntries(ADMIN_MAY.map(right => [right, may.includes(right)])), can_manage_chat: true })
    if (id === DEV_TELEGRAM_BOT.id) return { status: !group.hasBot ? 'left' : group.isAdmin ? 'administrator' : 'member', user: userShown(id), ...(group.hasBot && group.isAdmin ? all(group.may) : {}) }
    const person = personAt(id)
    if (!person || !person.email.endsWith('@acme.test')) throw bad('member not found')
    return person.key === 'olivia' ? { status: 'creator', user: userShown(id), is_anonymous: false, custom_title: 'Head of drivers' } : person.key === 'adam' ? { status: 'administrator', user: userShown(id), ...all(['can_delete_messages', 'can_invite_users', 'can_pin_messages']) } : { status: 'member', user: userShown(id) }
  }
  /** A message of the bot with something in it that is no text and no file. */
  function sendOther(args: Record<string, unknown>, chat: number, other: Record<string, unknown>): Record<string, unknown> {
    const keyboard = keyboardOf(args.reply_markup)
    const replyTo = replyOf(args, chat)
    pace(chat)
    return messageShown(add({ chat, from: DEV_TELEGRAM_BOT.id, text: '', other, keyboard, replyTo }))
  }
  function placeOf(args: Record<string, unknown>): { latitude: number; longitude: number } {
    const [latitude, longitude] = [Number(args.latitude), Number(args.longitude)]
    if (args.latitude === undefined || args.longitude === undefined || !(Math.abs(latitude) <= 90) || !(Math.abs(longitude) <= 180)) throw bad('wrong latitude or longitude specified')
    return { latitude, longitude }
  }
  const ownMessage = (args: Record<string, unknown>, to: string): TgMessage => {
    const chat = chatOf(args.chat_id)
    const found = messages.find(m => m.chat === chat && m.id === Number(args.message_id) && !m.deleted)
    if (!found) throw bad(`message to ${to} not found`)
    // "Bots can delete incoming messages in private chats", and "a message can only be deleted if it was sent less than 48 hours ago"
    if (to === 'delete' ? (!found.bot && chat === GROUP.id && !(group.isAdmin && group.may.includes('can_delete_messages'))) || seconds() - found.date >= 48 * 3600 : !found.bot) throw bad(`message can't be ${to === 'edit' ? 'edited' : 'deleted'}`)
    return found
  }
  function sendFile(args: Record<string, unknown>, field: 'document' | 'photo'): Record<string, unknown> {
    const chat = chatOf(args.chat_id)
    const given = args[field]
    if (given === undefined || given === '') throw bad(`there is no ${field} in the request`)
    const caption = textOf(args.caption, args.parse_mode, 1024, 'message caption is too long', args.caption_entities)
    let file: TgFile
    if (typeof given === 'string') {
      const known = files.get(given)
      // Not played: Telegram would load an address by itself
      if (!known) throw bad(/^https?:/.test(given) ? 'failed to get HTTP URL content' : 'wrong file identifier/HTTP URL specified')
      file = known
    } else {
      const { bytes } = given as FileIn
      if (bytes.byteLength === 0) throw bad('file must be non-empty')
      if (bytes.byteLength > (field === 'photo' ? 10 : 50) * MB) throw new No(413, 'Request Entity Too Large')
      file = keep(given as FileIn)
    }
    const keyboard = keyboardOf(args.reply_markup)
    const replyTo = replyOf(args, chat)
    pace(chat)
    return messageShown(add({ chat, from: DEV_TELEGRAM_BOT.id, text: caption.text, entities: caption.entities, caption: true, file: file.id, photo: field === 'photo', keyboard, replyTo }))
  }

  type Run = (args: Record<string, unknown>, call: Pick<AppCall, 'pageSize'>) => unknown
  const METHODS: Record<string, Run> = {
    getme: () => ({ ...userShown(DEV_TELEGRAM_BOT.id), can_join_groups: true, can_read_all_group_messages: !privacy, supports_inline_queries: false }),
    setwebhook(args) {
      const url = String(args.url ?? '')
      if (url !== '') {
        const parsedUrl = URL.canParse(url) ? new URL(url) : null
        if (!parsedUrl || !/^https?:$/.test(parsedUrl.protocol)) throw bad('bad webhook: invalid webhook URL specified')
        // Only this machine: the made-up services call nothing else
        if (!['127.0.0.1', 'localhost', '[::1]'].includes(parsedUrl.hostname)) throw bad(parsedUrl.protocol === 'http:' ? 'bad webhook: An HTTPS URL must be provided for webhook' : 'bad webhook: Failed to resolve host: the made-up Telegram reaches only this machine')
        const secret = String(args.secret_token ?? '')
        if (!/^[A-Za-z0-9_-]{0,256}$/.test(secret)) throw bad('secret token contains unallowed characters')
        const allowed = parsed(args.allowed_updates)
        if (allowed !== undefined && !Array.isArray(allowed)) throw bad("can't parse allowed_updates")
        hook = { ...hook, url, secret, allowed: Array.isArray(allowed) && allowed.length > 0 ? allowed.map(String) : null, lastError: null }
      } else hook = { ...hook, url: '', secret: '' }
      if (String(args.drop_pending_updates) === 'true') pending = []
      // What waited goes to the new webhook
      for (const entry of waitingNow().filter(u => !u.trying)) around.later(() => (entry.trying ? null : deliver(entry, Object.keys(entry.body)[1]!, 1)), 0)
      return true
    },
    deletewebhook(args) {
      hook = { ...hook, url: '', secret: '' }
      if (String(args.drop_pending_updates) === 'true') pending = []
      return true
    },
    getwebhookinfo: () => ({ url: hook.url, has_custom_certificate: false, pending_update_count: waitingNow().length, max_connections: 40, ip_address: hook.ip, ...(hook.allowed ? { allowed_updates: hook.allowed } : {}), ...(hook.lastError ? { last_error_date: hook.lastError.at, last_error_message: hook.lastError.text } : {}) }),
    getupdates(args, call) {
      if (hook.url !== '') throw new No(409, "Conflict: can't use getUpdates method while webhook is active; use deleteWebhook to delete the webhook first")
      if (twice > 0) {
        twice--
        throw new No(409, 'Conflict: terminated by other getUpdates request; make sure that only one bot instance is running')
      }
      const allowed = parsed(args.allowed_updates)
      if (allowed !== undefined) {
        if (!Array.isArray(allowed)) throw bad("can't parse allowed_updates")
        hook.allowed = allowed.length > 0 ? allowed.map(String) : null
      }
      const offset = Number(args.offset ?? 0)
      // "The negative value can be specified to retrieve updates starting from -offset update from the end of the updates queue. All previous updates will be forgotten."
      pending = offset < 0 ? waitingNow().slice(offset) : pending.filter(u => u.body.update_id >= offset)
      return waitingNow().slice(0, Math.min(Number(args.limit ?? 100), 100, call.pageSize ?? Infinity)).map(u => u.body)
    },
    sendmessage(args) {
      const chat = chatOf(args.chat_id)
      const { text, entities } = textOf(args.text, args.parse_mode, 4096, 'message is too long', args.entities)
      if (text.trim() === '') throw bad('message text is empty')
      const keyboard = keyboardOf(args.reply_markup)
      const replyTo = replyOf(args, chat)
      pace(chat)
      return messageShown(add({ chat, from: DEV_TELEGRAM_BOT.id, text, entities, keyboard, replyTo }))
    },
    sendmessagedraft(args) {
      const chat = chatOf(args.chat_id)
      if (chat === GROUP.id) throw bad('the method is available for private chats only')
      if (!Number.isInteger(Number(args.draft_id)) || Number(args.draft_id) === 0) throw bad('DRAFT_ID_INVALID')
      drafts.set(`${chat}/${String(args.draft_id)}`, textOf(args.text, args.parse_mode, 4096, 'message is too long').text)
      return true
    },
    editmessagetext(args) {
      const message = ownMessage(args, 'edit')
      const { text, entities } = textOf(args.text, args.parse_mode, 4096, 'message is too long', args.entities)
      if (text.trim() === '') throw bad('message text is empty')
      if (message.file !== null) throw bad('there is no text in the message to edit')
      const keyboard = keyboardOf(args.reply_markup)
      if (text === message.text && JSON.stringify(entities) === JSON.stringify(message.entities) && JSON.stringify(keyboard) === JSON.stringify(message.keyboard)) throw bad('message is not modified: specified new message content and reply markup are exactly the same as a current content and reply markup of the message')
      pace(message.chat)
      Object.assign(message, { text, entities, keyboard, edited: seconds() })
      return messageShown(message)
    },
    editmessagecaption(args) {
      const message = ownMessage(args, 'edit')
      const { text, entities } = textOf(args.caption, args.parse_mode, 1024, 'message caption is too long', args.caption_entities)
      if (message.file === null) throw bad('there is no caption in the message to edit')
      const keyboard = keyboardOf(args.reply_markup)
      if (text === message.text && JSON.stringify(entities) === JSON.stringify(message.entities) && JSON.stringify(keyboard) === JSON.stringify(message.keyboard)) throw bad('message is not modified: specified new message content and reply markup are exactly the same as a current content and reply markup of the message')
      pace(message.chat)
      Object.assign(message, { text, entities, keyboard, edited: seconds() })
      return messageShown(message)
    },
    forwardmessage(args) {
      const [chat, from] = [chatOf(args.chat_id), chatOf(args.from_chat_id)]
      const before = thereIn(args, from, 'forward')
      pace(chat)
      return messageShown(add({ chat, from: DEV_TELEGRAM_BOT.id, text: before.text, entities: before.entities, caption: before.caption, file: before.file, photo: before.photo, voice: before.voice, other: Object.defineProperties({ forward_origin: { type: 'user', sender_user: userShown(before.from), date: before.date } }, Object.getOwnPropertyDescriptors(before.other ?? {})) }))
    },
    sendlocation: args => sendOther(args, chatOf(args.chat_id), { location: placeOf(args) }),
    sendvenue(args) {
      const [chat, location, title, address] = [chatOf(args.chat_id), placeOf(args), String(args.title ?? ''), String(args.address ?? '')]
      if (title === '' || address === '') throw bad('venue title and address must be non-empty')
      return sendOther(args, chat, { location, venue: { location, title, address } })
    },
    sendpoll(args) {
      const chat = chatOf(args.chat_id)
      const question = String(args.question ?? '')
      if (question === '' || question.length > 300) throw bad('poll question must be 1-300 characters')
      const options = parsed(args.options)
      if (!Array.isArray(options) || options.length < 1 || options.length > 12) throw bad('poll must have at least 1 and at most 12 options')
      const texts = options.map((one: unknown) => (isRecord(one) ? String(one.text ?? '') : String(one)))
      if (texts.some(text => text === '' || text.length > 100)) throw bad('poll options must be 1-100 characters')
      const closes = args.close_date === undefined ? null : Number(args.close_date)
      // "Must be at least 5 and no more than 2628000 seconds in the future."
      if (closes !== null && (!Number.isInteger(closes) || closes - seconds() < 5 || closes - seconds() > 2_628_000)) throw bad('wrong poll close date specified')
      const id = String(5_400_000_000_000_000_000n + BigInt(numberOf(`poll/${around.next()}`)))
      polls.set(id, { question, options: texts, isAnonymous: args.is_anonymous === undefined || isTrue(args.is_anonymous), several: isTrue(args.allows_multiple_answers), isClosed: false, closes, votes: new Map() })
      return sendOther(args, chat, { get poll() { return pollShown(id) } })
    },
    stoppoll(args) {
      const message = ownMessage(args, 'edit')
      const id = pollOf(message)
      if (id === undefined) throw bad('message with poll to stop not found')
      if (pollShown(id).is_closed === true) throw bad('poll has already been closed')
      polls.get(id)!.isClosed = true
      return pollShown(id)
    },
    pinchatmessage(args) {
      const chat = chatOf(args.chat_id)
      const message = thereIn(args, chat, 'pin')
      mustBe(chat, 'can_pin_messages', 'manage pinned messages in the chat')
      group.pinned = [...group.pinned.filter(id => id !== message.id), message.id]
      return true
    },
    unpinchatmessage(args) {
      const chat = chatOf(args.chat_id)
      const message = thereIn(args, chat, 'unpin')
      mustBe(chat, 'can_pin_messages', 'manage pinned messages in the chat')
      group.pinned = group.pinned.filter(id => id !== message.id)
      return true
    },
    getchatmember(args) {
      const [chat, id] = [chatOf(args.chat_id), Number(args.user_id)]
      return chat === GROUP.id ? memberShown(id) : { status: 'member', user: userShown(id) }
    },
    getchatadministrators(args) {
      if (chatOf(args.chat_id) !== GROUP.id) throw bad('there are no administrators in the private chat')
      const all = people().filter(({ key, email }) => ['olivia', 'adam'].includes(key) && email.endsWith('@acme.test')).map(person => memberShown(telegramUser(person)))
      return [...all, ...(group.isAdmin ? [memberShown(DEV_TELEGRAM_BOT.id)] : [])]
    },
    getchatmembercount: args => (chatOf(args.chat_id) === GROUP.id ? people().filter(({ email }) => email.endsWith('@acme.test')).length + 1 : 2),
    createchatinvitelink(args) {
      const chat = chatOf(args.chat_id)
      if (chat !== GROUP.id) throw bad('chat invite links are not available in private chats')
      mustBe(chat, 'can_invite_users', 'manage chat invite link')
      const [name, until, most, asks] = [args.name === undefined ? null : String(args.name), args.expire_date === undefined ? null : Number(args.expire_date), args.member_limit === undefined ? null : Number(args.member_limit), isTrue(args.creates_join_request)]
      if (name !== null && name.length > 32) throw bad('invite link name is too long')
      if (most !== null && (!Number.isInteger(most) || most < 1 || most > 99_999)) throw bad('wrong member limit specified')
      // "True, if users joining the chat via the link need to be approved by chat administrators. If True, member_limit can't be specified."
      if (asks && most !== null) throw bad("member limit can't be specified for links requiring administrator approval")
      const link = `https://t.me/+${idOf('', `invite/${around.next()}`, 16)}`
      links.set(link, { chat, name, until, most, asks, isRevoked: false })
      return linkShown(link)
    },
    revokechatinvitelink(args) {
      const [chat, link] = [chatOf(args.chat_id), String(args.invite_link)]
      mustBe(chat, 'can_invite_users', 'manage chat invite link')
      if (links.get(link)?.chat !== chat) throw bad('invite link not found')
      links.get(link)!.isRevoked = true
      return linkShown(link)
    },
    editmessagereplymarkup(args) {
      const message = ownMessage(args, 'edit')
      const keyboard = keyboardOf(args.reply_markup)
      if (JSON.stringify(keyboard) === JSON.stringify(message.keyboard)) throw bad('message is not modified: specified new message content and reply markup are exactly the same as a current content and reply markup of the message')
      Object.assign(message, { keyboard, edited: seconds() })
      return messageShown(message)
    },
    deletemessage(args) {
      ownMessage(args, 'delete').deleted = true
      return true
    },
    senddocument: args => sendFile(args, 'document'),
    sendphoto: args => sendFile(args, 'photo'),
    sendchataction(args) {
      const chat = chatOf(args.chat_id)
      if (!['typing', 'upload_photo', 'record_video', 'upload_video', 'record_voice', 'upload_voice', 'upload_document', 'choose_sticker', 'find_location', 'record_video_note', 'upload_video_note'].includes(String(args.action))) throw bad('wrong parameter action in request')
      actions.push(`${String(args.action)} in ${chat}`)
      return true
    },
    getfile(args) {
      const file = files.get(String(args.file_id))
      if (!file) throw bad('invalid file_id')
      if (file.bytes.byteLength > 20 * MB) throw bad('file is too big')
      // "It is guaranteed that the link will be valid for at least 1 hour"
      file.until = now().getTime() + 3600_000
      file.path = `documents/${file.unique}.${/\.([a-z0-9]+)$/i.exec(file.name)?.[1] ?? 'bin'}`
      return { ...fileShown(file), file_path: file.path }
    },
    answercallbackquery(args) {
      const query = queries.get(String(args.callback_query_id))
      if (!query || query.until < now().getTime()) throw bad('query is too old and response timeout expired or query ID is invalid')
      if (String(args.text ?? '').length > 200) throw bad('MESSAGE_TOO_LONG')
      query.answered = true
      return true
    },
    getchat(args) {
      const chat = chatOf(args.chat_id)
      const pinned = messages.find(m => m.chat === chat && m.id === group.pinned.at(-1) && !m.deleted)
      const facts = { description: 'Who drives where, and what is in the way', permissions: { can_send_messages: true, can_send_documents: true, can_send_photos: true, can_send_polls: true, can_invite_users: false, can_pin_messages: false, can_change_info: false }, slow_mode_delay: 10 }
      return { ...chatShown(chat), accent_color_id: 0, max_reaction_count: 11, ...(chat === GROUP.id ? facts : {}), ...(pinned ? { pinned_message: messageShown(pinned) } : {}) }
    },
    leavechat(args) {
      if (Number(args.chat_id) !== GROUP.id) throw bad('chat member status can\'t be changed in private chats')
      chatOf(args.chat_id)
      group.hasBot = false
      return true
    },
    setmycommands(args) {
      const list = parsed(args.commands)
      if (!Array.isArray(list) || list.length > 100 || list.some(c => !isRecord(c) || !/^[a-z0-9_]{1,32}$/.test(String(c.command)) || String(c.description ?? '').length < 1 || String(c.description).length > 256)) throw bad('BOT_COMMAND_INVALID')
      commands = list
      return true
    },
    getmycommands: () => commands,
  }
  function run(name: string, args: Record<string, unknown>, call: Pick<AppCall, 'pageSize'>): unknown {
    // "All methods in the Bot API are case-insensitive"
    const method = METHODS[name.toLowerCase()]
    if (!method) throw new No(404, 'Not Found')
    return method(args, call)
  }

  const refusal = (no: No): Answer => ({ status: no.code, ...(no.code === 429 ? { headers: { 'retry-after': String(no.parameters?.retry_after ?? 1) } } : {}), body: { ok: false, error_code: no.code, description: no.description, ...(no.parameters ? { parameters: no.parameters } : {}) } })

  // ── What a person does ────────────────────────────────────────────────────────────────────────────────────────────

  const outcome = (answer: SentAnswer | null) => (answer === null ? { sent: false, why: hook.url === '' ? 'no webhook is set: the update waits for getUpdates' : 'the bot did not ask for this kind of update' } : { sent: true, answer: { status: answer.status, problem: answer.problem, body: answer.body.slice(0, 2000) } })
  async function say(input: Input): Promise<unknown> {
    onlyFields(input, 'person', 'text', 'files', 'voice', 'in_group', 'reply_to', 'other', 'entities')
    const person = personOf(input.person)
    const from = telegramUser(person)
    const text = textIn(input, 'text', '')
    const given = filesIn(input)
    const { other } = input
    if (other !== undefined && (typeof other !== 'string' || !Object.hasOwn(OTHER, other) || given.length > 0)) throw new BadCommand(`other is one of ${Object.keys(OTHER).join(', ')}, without files`)
    if (text === '' && given.length === 0 && other === undefined) throw new BadCommand('say something: text, files or other')
    if (text.length > 4096) throw new BadCommand('a person cannot send more than 4,096 characters in a message: Telegram cuts it into several')
    if (given.length > 10) throw new BadCommand('an album has at most 10 files')
    const { voice } = input
    if (voice !== undefined && (typeof voice !== 'number' || !Number.isInteger(voice) || voice < 1 || given.length !== 1)) throw new BadCommand('voice is the length of a voice message in whole seconds, and files holds its sound')
    if (chats.get(from)?.deleted) throw new BadCommand(`${person.name} has no account any more`)
    const chat = input.in_group === true ? GROUP.id : from
    if (chat === GROUP.id && !group.hasBot) throw new BadCommand(`the bot is not in the group: POST /_dev/telegram/group { "person": "${person.key}", "add": true }`)
    if (chat !== GROUP.id) chats.set(from, { started: true, blocked: false, deleted: false })
    const replyTo = input.reply_to === undefined ? null : Number(input.reply_to)
    // An album is several messages of the same moment, and only the first has the words
    const album = given.length > 1 ? String(numberOf(crypto.randomUUID())) : null
    const file = given[0] ? keep(voice === undefined ? given[0] : { ...given[0], type: 'audio/ogg' }) : null
    const command = /^\/[a-z0-9_]+(@[a-z0-9_]+)?/i.exec(text)?.[0]
    const message = add({ chat, from, text, caption: file !== null || other !== undefined, file: file?.id ?? null, photo: file?.type.startsWith('image/') === true, voice: voice ?? null, replyTo, album, other: other === undefined ? null : OTHER[other]!, entities: input.entities !== undefined ? entitiesOf(input.entities, text) : command ? [{ type: 'bot_command', offset: 0, length: command.length }] : [] })
    // Privacy mode, which every new bot has: in a group it gets commands, mentions and answers to its own messages only
    const answersBot = replyTo !== null && messages.some(m => m.chat === chat && m.id === replyTo && m.bot)
    if (chat === GROUP.id && privacy && !command && !answersBot && !text.includes(`@${DEV_TELEGRAM_BOT.username}`)) return { chat_id: chat, message_id: message.id, sent: false, why: 'the bot has privacy mode: it does not see this message of the group' }
    const first = outcome(await update('message', messageShown(message)))
    for (const one of given.slice(1)) {
      const next = keep(one)
      await update('message', messageShown(add({ chat, from, text: '', caption: true, file: next.id, photo: next.type.startsWith('image/'), album })))
    }
    return { chat_id: chat, message_id: message.id, ...first }
  }

  return {
    name: 'telegram',
    label: 'Telegram: one bot, private chats and a group',
    hosts: ['api.telegram.org'],
    async handle(call) {
      const asked = partsOf(call.path, '/bot{token}/{method}')
      const file = partsOf(call.path, '/file/bot{token}/{+path}')
      try {
        if ((asked ?? file)?.token === undefined) throw new No(404, 'Not Found')
        if ((asked ?? file)!.token !== DEV_TELEGRAM_BOT.token || ended) throw new No(401, 'Unauthorized')
        if (file) {
          const found = [...files.values()].find(f => f.path === file.path && f.until > now().getTime())
          if (!found || call.method !== 'GET') throw new No(404, 'Not Found')
          // "This function may not preserve the original file name and MIME type"
          return { status: 200, headers: { 'content-type': 'application/octet-stream' }, body: found.bytes }
        }
        const args: Record<string, unknown> = Object.fromEntries(call.query)
        if (call.method === 'POST' && call.body.byteLength > 0) {
          if (mediaType(call.headers) === 'application/json') {
            const body = jsonOf(call.body)
            if (!isRecord(body)) throw bad("can't parse JSON object")
            Object.assign(args, body)
          } else {
            const form = await formOf(call)
            if (form) Object.assign(args, Object.fromEntries(form))
          }
        } else if (call.method !== 'GET' && call.method !== 'POST') throw new No(404, 'Not Found')
        return { status: 200, body: { ok: true, result: run(asked!.method!, args, call) } }
      } catch (error) {
        if (error instanceof No) return refusal(error)
        throw error
      }
    },
    failure(kind, _call, retryAfter) {
      if (kind === 'limit_429') return refusal(new No(429, `Too Many Requests: retry after ${retryAfter}`, { retry_after: retryAfter }))
      if (kind === 'error_500') return refusal(new No(500, 'Internal Server Error'))
      // The token of a bot has no end; it stops working when its owner makes a new one
      ended = true
      return refusal(new No(401, 'Unauthorized'))
    },
    state: () => ({ webhook: { url: hook.url, has_secret: hook.secret !== '', allowed_updates: hook.allowed, last_error: hook.lastError }, waiting_updates: waitingNow().length, chats: Object.fromEntries([...chats].map(([id, c]) => [`${id}`, { person: personAt(id)!.key, ...c }])), group: { ...GROUP, before: GROUP_BEFORE, ...group }, polls: pollsThere(), invitations: [...links.keys()].map(linkShown), messages: messages.map(m => ({ ...m, file: m.file === null ? null : files.get(m.file)!.name })), files: [...files.values()].map(f => ({ id: f.id, name: f.name, type: f.type, size: f.bytes.byteLength, ...(f.bytes.byteLength <= 4096 ? { text: Buffer.from(f.bytes).toString('utf8') } : {}) })), actions, drafts: Object.fromEntries(drafts), commands, answered: [...queries.values()].filter(q => q.answered).length }),
    signIns: () => ({ bot: DEV_TELEGRAM_BOT, api: `${at('api.telegram.org')}/bot<token>/<method>`, files: `${at('api.telegram.org')}/file/bot<token>/<file_path>`, group: GROUP, people: Object.fromEntries(people().map(p => [p.key, telegramUser(p)])) }),
    guide: {
      follows: ['https://core.telegram.org/bots/api', 'https://core.telegram.org/bots/webhooks', 'https://core.telegram.org/bots/faq'],
      read: '2026-12-31',
      notPlayed: ['channels, payments, inline mode, games and mini apps', 'a file that Telegram loads from an address', 'parse_mode Markdown (the old one) is taken as plain text', 'rich messages (sendRichMessage)', 'the texts of errors are not documented and are written from what the server is known to say'],
      refusals: [
        { what: 'A wrong token of the bot', answer: '401 Unauthorized', document: 'https://core.telegram.org/bots/api#authorizing-your-bot' },
        { what: 'A text with more than 4,096 characters, a caption with more than 1,024', answer: '400', document: 'https://core.telegram.org/bots/api#sendmessage' },
        { what: 'Markup with a character that is not escaped, or a tag without its end', answer: "400 can't parse entities", document: 'https://core.telegram.org/bots/api#formatting-options' },
        { what: 'A message to a person who never wrote to the bot, who blocked it, or whose account is gone', answer: '403', document: 'https://core.telegram.org/bots/faq#how-can-i-message-all-of-my-bots-subscribers-at-once' },
        { what: 'A webhook over HTTP to another machine, or a secret with other signs than A-Z a-z 0-9 _ -', answer: '400', document: 'https://core.telegram.org/bots/api#setwebhook' },
        { what: 'getUpdates while a webhook is set', answer: '409', document: 'https://core.telegram.org/bots/api#getupdates' },
        { what: 'A file above 20 MB to load, above 50 MB to send, a photo above 10 MB', answer: '400, 413', document: 'https://core.telegram.org/bots/api#getfile' },
        { what: 'The number that a group had before it became a supergroup', answer: '400 with parameters.migrate_to_chat_id', document: 'https://core.telegram.org/bots/api#responseparameters' },
        { what: 'To pin, to invite and to delete the messages of others without the right of an administrator', answer: '400 not enough rights', document: 'https://core.telegram.org/bots/api#chatmemberadministrator' },
        { what: 'A poll with more than 12 choices, a question above 300 characters, a choice above 100', answer: '400', document: 'https://core.telegram.org/bots/api#sendpoll' },
        { what: 'A second getUpdates at the same moment', answer: '409', document: 'https://core.telegram.org/bots/api#getupdates' },
        { what: 'A button with more than 64 bytes of data', answer: '400', document: 'https://core.telegram.org/bots/api#inlinekeyboardbutton' },
        { what: 'More than one message a second in a chat, 20 a minute in a group', answer: '429 with parameters.retry_after', document: 'https://core.telegram.org/bots/faq#my-bot-is-hitting-limits-how-do-i-avoid-this' },
      ],
    },
    commands: {
      say: { takes: '{ person, text, files?, voice?, in_group?, reply_to?, other?, entities? } a person writes to the bot, or in the group. With voice: 4 the file is a voice message of 4 seconds, several files are an album, and other: "sticker" (location, contact, video, animation, pinned) is what is no text and no file', run: say },
      edit: {
        takes: '{ person, message_id, text } a person changes the words of a message',
        async run(input) {
          onlyFields(input, 'person', 'message_id', 'text')
          const from = telegramUser(personOf(input.person))
          const message = messages.find(m => m.id === Number(input.message_id) && m.from === from && !m.deleted)
          if (!message) throw new BadCommand('this person has no such message')
          Object.assign(message, { text: textIn(input, 'text', ''), entities: [], edited: seconds() })
          return outcome(await update('edited_message', messageShown(message)))
        },
      },
      language: {
        takes: '{ person, code } the language of the app of a person, such as "de"',
        run(input) {
          onlyFields(input, 'person', 'code')
          languages.set(telegramUser(personOf(input.person)), textIn(input, 'code', 'en'))
        },
      },
      start: {
        takes: '{ person, payload? } a person opens the bot by a link (https://t.me/<bot>?start=<payload>) and presses Start',
        run(input) {
          onlyFields(input, 'person', 'payload')
          const payload = textIn(input, 'payload', '')
          if (!/^[A-Za-z0-9_-]{0,64}$/.test(payload)) throw new BadCommand('payload has at most 64 of the signs A-Z a-z 0-9 _ -')
          return say({ person: input.person, text: payload === '' ? '/start' : `/start ${payload}` })
        },
      },
      press: {
        takes: '{ person, message_id, data } a person presses a button of a message',
        async run(input) {
          onlyFields(input, 'person', 'message_id', 'data')
          const person = personOf(input.person)
          const from = telegramUser(person)
          const message = messages.find(m => m.id === Number(input.message_id) && (m.chat === from || m.chat === GROUP.id) && !m.deleted)
          if (!message?.keyboard?.flat().some(b => b.callback_data === input.data)) throw new BadCommand('this message has no such button for this person')
          const id = `${around.next()}${numberOf(crypto.randomUUID())}`
          queries.set(id, { from, until: now().getTime() + 15 * 60_000, answered: false })
          return outcome(await update('callback_query', { id, from: userShown(from), message: messageShown(message), chat_instance: String(numberOf(String(message.chat))), data: input.data }))
        },
      },
      vote: {
        takes: '{ person, message_id, choices } a person votes in a poll, with the numbers of the choices from 0. An empty list takes the vote back',
        async run(input) {
          onlyFields(input, 'person', 'message_id', 'choices')
          const from = telegramUser(personOf(input.person))
          const message = messages.find(m => m.id === Number(input.message_id) && (m.chat === from || m.chat === GROUP.id) && !m.deleted)
          const id = message && pollOf(message)
          if (id === undefined) throw new BadCommand('this message has no poll for this person')
          const poll = polls.get(id)!
          const { choices } = input
          if (pollShown(id).is_closed === true) throw new BadCommand('the poll is over')
          if (!Array.isArray(choices) || choices.some(one => typeof one !== 'number' || poll.options[one] === undefined) || (choices.length > 1 && !poll.several)) throw new BadCommand(`choices are numbers from 0 to ${poll.options.length - 1}${poll.several ? '' : ', and one only'}`)
          if (choices.length === 0) poll.votes.delete(from)
          else poll.votes.set(from, choices as number[])
          const shown = outcome(await update('poll', pollShown(id)))
          // "This object represents an answer of a user in a non-anonymous poll"
          if (!poll.isAnonymous) await update('poll_answer', { poll_id: id, user: userShown(from), option_ids: choices, option_persistent_ids: (choices as number[]).map(index => `${id}-${index}`) })
          return shown
        },
      },
      admin: {
        takes: '{ may? } the owner of the group makes the bot an administrator, with these of its rights, or with all of them. An empty list: it is one no more',
        run(input) {
          onlyFields(input, 'may')
          const may = input.may ?? [...ADMIN_MAY]
          if (!Array.isArray(may) || may.some(one => !(ADMIN_MAY as readonly unknown[]).includes(one))) throw new BadCommand(`may has names of ${ADMIN_MAY.join(', ')}`)
          Object.assign(group, { hasBot: true, isAdmin: may.length > 0, may })
        },
      },
      elsewhere: {
        takes: '{ times? } another program asks for the updates of this bot at the same moment, so many times',
        run(input) {
          onlyFields(input, 'times')
          twice = Number(input.times ?? 1)
        },
      },
      group: {
        takes: '{ person, add } a person adds the bot to the group, or takes it out with add: false',
        async run(input) {
          onlyFields(input, 'person', 'add')
          const from = telegramUser(personOf(input.person))
          const before = group.hasBot
          group = { ...group, hasBot: input.add !== false, isAdmin: false, may: [] }
          const member = (is: boolean) => ({ user: userShown(DEV_TELEGRAM_BOT.id), status: is ? 'member' : 'left' })
          return outcome(await update('my_chat_member', { chat: chatShown(GROUP.id), from: userShown(from), date: seconds(), old_chat_member: member(before), new_chat_member: member(group.hasBot) }))
        },
      },
      block: {
        takes: '{ person, blocked? } a person blocks the bot, or takes that back with blocked: false',
        async run(input) {
          onlyFields(input, 'person', 'blocked')
          const from = telegramUser(personOf(input.person))
          const blocked = input.blocked !== false
          chats.set(from, { started: chats.get(from)?.started ?? false, blocked, deleted: false })
          const member = (is: boolean) => ({ user: userShown(DEV_TELEGRAM_BOT.id), status: is ? 'member' : 'kicked' })
          return outcome(await update('my_chat_member', { chat: chatShown(from), from: userShown(from), date: seconds(), old_chat_member: member(blocked), new_chat_member: member(!blocked) }))
        },
      },
      delete_account: {
        takes: '{ person } a person deletes their account in Telegram. The bot is not told',
        run(input) {
          onlyFields(input, 'person')
          chats.set(telegramUser(personOf(input.person)), { started: true, blocked: false, deleted: true })
        },
      },
      privacy: {
        takes: '{ on } the privacy mode of the bot, which its owner sets in Telegram',
        run(input) {
          onlyFields(input, 'on')
          privacy = input.on !== false
        },
      },
    },
    messages(): ShownMessage[] {
      return messages.filter(m => !m.deleted).map(m => ({ at: new Date(m.date * 1000).toISOString(), from: m.bot ? DEV_TELEGRAM_BOT.name : personAt(m.from)!.name, place: m.chat === GROUP.id ? GROUP.title : `private chat with ${personAt(m.chat)!.name}`, text: m.text || String((m.other?.poll as { question?: string } | undefined)?.question ?? (m.other?.venue as { title?: string } | undefined)?.title ?? ''), more: [`message ${m.id}`, m.file ? files.get(m.file)!.name : '', m.keyboard ? `buttons: ${m.keyboard.flat().map(b => String(b.text)).join(', ')}` : '', m.edited ? 'changed' : ''].filter(t => t !== '').join(' · ') }))
    },
    reset,
  }
}
