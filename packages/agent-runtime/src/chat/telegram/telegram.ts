/**
 * Agents in Telegram (CHN-4): what Telegram sends as events of the desk, and what the desk says as messages of Telegram. The bot answers in chats with
 * one person alone. Approvals are only named there, with a way to the Console: what is written in Telegram lies with another company.
 *
 * No library is needed for the few methods that are called here. Telegram signs nothing: it sends a word with each event that only it and this program
 * know. That word is made out of the token of the bot, so nobody has to give or keep a second secret. The token stands in every address, so no address
 * is ever said in an error.
 *
 * Read on 28 December 2026: https://core.telegram.org/bots/api (version 10.5), https://core.telegram.org/bots/webhooks and
 * https://core.telegram.org/bots/faq
 */
import { createHmac, timingSafeEqual } from 'node:crypto'
import type { Fetch } from '../http.ts'
import { addressOf, answerIn, askFor, bytesOf, type Json, listIn, objectIn, readObject, wordIn } from '../calls.ts'
import { type AtOnce, type Button, type Channel, type ChannelEvent, ChannelProblem, type Message, type OutgoingFile, type Proof, type RawEvent, type Read, type ReceivedFile } from '../channel.ts'
import { addressIn, flatOf, inPieces, meant, namedIn, piecesOf, type Run, wordsOf } from '../markdown.ts'

const HOST = 'api.telegram.org'
const SECOND = 1000
const WITHIN_MS = 10 * SECOND
const FILE_WITHIN_MS = 25 * SECOND
/** "Text of the message to be sent, 1-4096 characters after entities parsing": counted as the entities are, in units of UTF-16. */
export const LONGEST = 4096
/** Of it, for the sources and the name of the agent below an answer. */
const FOOT = 1000
/** "The API will not allow bulk notifications to more than ~30 users per second": the changes of growing answers take most of it, and leave some. */
const GROWS_EVERY_MS = 50
const HEARS = ['message', 'edited_message', 'callback_query', 'my_chat_member']
const SPOKEN = ['voice', 'audio', 'video_note']
/** The rest of what people send, in the words of the API. A note of Telegram itself, such as that somebody has pinned a message, is not among it, and gets no answer. */
const OTHER = ['animation', 'video', 'paid_media', 'sticker', 'story', 'rich_message', 'widget', 'checklist', 'contact', 'dice', 'game', 'poll', 'venue', 'location']

export interface TelegramBot {
  /** As BotFather gives it, `700000001:AAE…`. Null: nobody has given one, or no administrator has agreed that texts go to Telegram. */
  token(): Promise<string | null>
  /** Where Telegram sends its events. */
  address: string
  /** Larger files are not read. */
  mostOfAFile: number
}
export interface TelegramDeps {
  fetch: Fetch
  /** For a made-up service: `<at>/api.telegram.org/…` stands for `https://api.telegram.org/…`. */
  at?: string
}

/** The word that Telegram sends with each event to this address. */
export const wordFor = (token: string, address: string): string => createHmac('sha256', token).update(`events to ${address}`).digest('base64url')

export class TelegramChannel implements Channel {
  readonly kind = 'telegram'
  readonly title = 'Telegram'
  readonly files = 'everywhere'
  readonly takesCards = 'names'
  readonly isForOne = true
  readonly growsEveryMs = GROWS_EVERY_MS
  chatLink?: string
  /** The token with which this program has told Telegram the address for its events. */
  private hearsWith: string | null = null

  constructor(
    private readonly bot: TelegramBot,
    private readonly deps: TelegramDeps,
  ) {}

  private async token(): Promise<string> {
    const token = await this.bot.token()
    if (token === null) throw new ChannelProblem('login', 'no_token')
    return token
  }

  private async call(method: string, values: object | FormData = {}, token?: string): Promise<unknown> {
    const isForm = values instanceof FormData
    const answer = await askFor(this.deps.fetch, `${addressOf(HOST, this.deps.at)}/bot${token ?? (await this.token())}/${method}`, {
      method: 'POST', body: isForm ? values : JSON.stringify(values), ...(!isForm && { headers: { 'content-type': 'application/json' } }), redirect: 'error', signal: AbortSignal.timeout(isForm ? FILE_WITHIN_MS : WITHIN_MS),
    })
    const { ok, result, description, parameters } = await answerIn(answer)
    if (answer.ok && ok === true) return result
    // the same text once more: it says already what it should say
    if (answer.status === 400 && /message is not modified/i.test(wordIn(description))) return null
    throw problemOf(answer.status, Number(objectIn(parameters).retry_after))
  }

  // ── what comes in ──────────────────────────────────────────────────────────

  async check({ headers }: RawEvent): Promise<Proof> {
    const token = await this.bot.token()
    if (token === null) return 'wrong'
    const [given, right] = [headers.get('x-telegram-bot-api-secret-token') ?? '', wordFor(token, this.bot.address)].map((word) => Buffer.from(word)) as [Buffer, Buffer]
    return given.length === right.length && timingSafeEqual(given, right) ? 'right' : 'wrong'
  }

  read({ body }: RawEvent): Read {
    const update = readObject(new TextDecoder().decode(body))
    const [number, query, member] = [String(update.update_id), objectIn(update.callback_query), objectIn(update.my_chat_member)]
    if (update.callback_query !== undefined) {
      // until it hears this, Telegram shows that the button is at work. It takes it as the answer to the event
      const atOnce: AtOnce = { type: 'application/json', body: JSON.stringify({ method: 'answerCallbackQuery', callback_query_id: query.id }) }
      const said = eventOf(objectIn(query.message), objectIn(query.from), { key: `press:${number}`, choice: wordIn(query.data) })
      return said.kind === 'event' ? { ...said, atOnce } : { kind: 'answer', ...atOnce }
    }
    if (update.my_chat_member !== undefined) {
      const chat = objectIn(member.chat)
      const isThere = !['left', 'kicked'].includes(wordIn(objectIn(member.new_chat_member).status))
      if (chat.type === 'channel') return { kind: 'nothing' }
      return { kind: 'event', event: { kind: isThere ? 'added' : 'removed', key: `member:${number}`, person: null, place: { id: String(chat.id), isPrivate: chat.type === 'private' }, text: '', files: [], language: languageOf(objectIn(member.from)) } }
    }
    const [message, edited] = [objectIn(update.message), objectIn(update.edited_message)]
    const isEdited = update.edited_message !== undefined
    const now = isEdited ? edited : message
    const key = `${String(objectIn(now.chat).id)}/${String(now.message_id)}`
    const [text, files] = [textIn(now), filesIn(now)]
    const cannotTake = SPOKEN.some((kind) => kind in now) ? 'voice' : files.length === 0 && OTHER.some((kind) => kind in now) ? 'other' : undefined
    if (text === null && files.length === 0 && cannotTake === undefined) return { kind: 'nothing' }
    return eventOf(now, objectIn(now.from), {
      // photos that were sent as one are kept as one, so that none of them is known by its own number
      ...(isEdited ? { kind: 'changed', key: `${key}:${number}`, about: key, ...(now.media_group_id === undefined && isTime(now.date) && { saidAt: timeOf(now.date) }) } : { key }), text: text ?? '', files, ...writtenAt(isEdited ? now.edit_date : now.date),
      ...(cannotTake && { cannotTake }), ...(!isEdited && now.media_group_id !== undefined && { together: String(now.media_group_id) }),
    })
  }

  /** "It is guaranteed that the link will be valid for at least 1 hour", "The maximum file size to download is 20 MB". */
  async file(ref: string): Promise<Uint8Array> {
    const path = wordIn(objectIn(await this.call('getFile', { file_id: ref })).file_path)
    if (!/^[\w-][\w./-]*$/.test(path) || path.includes('..')) throw new ChannelProblem('refused', 'file_elsewhere')
    const answer = await askFor(this.deps.fetch, `${addressOf(HOST, this.deps.at)}/file/bot${await this.token()}/${path}`, { redirect: 'error', signal: AbortSignal.timeout(FILE_WITHIN_MS) })
    if (answer.ok) return bytesOf(answer, this.bot.mostOfAFile)
    await answer.body?.cancel()
    throw answer.status === 404 ? new ChannelProblem('refused', 'file_is_gone') : problemOf(answer.status)
  }

  // ── what goes out ──────────────────────────────────────────────────────────

  parts(message: Message): Message[] {
    const said = message.agent === undefined ? message : meant(message)
    return inPieces(said, piecesOf(said.text, { most: LONGEST - FOOT, sizeOf: (part) => wordsOf(flatOf(part, message.sources)).length }))
  }

  async answer(place: string, message: Message): Promise<string> {
    return String(objectIn(await this.call('sendMessage', { chat_id: place, ...shownOf(message) })).message_id)
  }

  async change(place: string, id: string, message: Message): Promise<void> {
    await this.call('editMessageText', { chat_id: place, message_id: Number(id), ...shownOf(message) })
  }

  async sendFile(place: string, { name, type, bytes }: OutgoingFile): Promise<string> {
    const form = new FormData()
    form.set('chat_id', place)
    form.set('document', new File([(await bytes()) as Uint8Array<ArrayBuffer>], name, { type }))
    return String(objectIn(await this.call('sendDocument', form)).message_id)
  }

  /** The chat with a person has the number of the person. Only the person can begin it. */
  openPrivate(personId: string): Promise<string> {
    return Promise.resolve(personId)
  }

  async works(place: string): Promise<void> {
    await this.call('sendChatAction', { chat_id: place, action: 'typing' })
  }

  async about(): Promise<{ bot: string; place: string }> {
    // nobody wants this bot here any more, or another one. A token that is over takes the address with it
    if ((await this.bot.token()) !== this.hearsWith) await this.leave().catch(() => undefined)
    const { first_name: name, username } = objectIn(await this.call('getMe'))
    this.chatLink = `https://t.me/${wordIn(username)}`
    await this.hear()
    return { bot: wordIn(name), place: `@${wordIn(username)}` }
  }

  /** Tells Telegram where its events go. A bot has one such address, so another program that takes the bot is not driven out again and again: somebody has to look. */
  private async hear(): Promise<void> {
    const [token, { url }] = [await this.token(), objectIn(await this.call('getWebhookInfo'))]
    const { address } = this.bot
    if (this.hearsWith === token && url === address) return
    if (this.hearsWith === token && url !== '') throw new ChannelProblem('login', 'used_elsewhere')
    await this.call('setWebhook', { url: address, secret_token: wordFor(token, address), allowed_updates: HEARS })
    this.hearsWith = token
  }

  async leave(): Promise<void> {
    const token = this.hearsWith
    this.hearsWith = null
    if (token !== null) await this.call('deleteWebhook', { drop_pending_updates: true }, token)
  }
}

/** Only the number of an error is documented. Its words can hold a part of a message, so nobody repeats them. */
function problemOf(status: number, waitS = Number.NaN): ChannelProblem {
  const code = status === 429 ? 'busy' : status >= 500 ? 'away' : status === 401 || status === 404 ? 'login' : status === 403 ? 'gone' : 'refused'
  return new ChannelProblem(code, `http_${status}`, Number.isFinite(waitS) ? waitS * SECOND : null)
}

const isTime = (seconds: unknown): seconds is number => typeof seconds === 'number' && seconds > 0 && seconds < 1e10
const timeOf = (seconds: number): string => new Date(seconds * SECOND).toISOString()
const writtenAt = (seconds: unknown): Pick<ChannelEvent, 'writtenAt'> => (isTime(seconds) ? { writtenAt: timeOf(seconds) } : {})
const languageOf = ({ language_code: code }: Json): 'en' | 'de' => (/^de\b/i.test(wordIn(code)) ? 'de' : 'en')

/** Nothing is heard in a group, and no other bot. */
function eventOf(message: Json, from: Json, more: Partial<ChannelEvent> & { key: string }): Read {
  const chat = objectIn(message.chat)
  if (chat.type !== 'private' || from.is_bot !== false || from.id === undefined) return { kind: 'nothing' }
  const name = [from.first_name, from.last_name].map(wordIn).filter((part) => part !== '').join(' ')
  return { kind: 'event', event: { kind: 'message', text: '', files: [], person: { id: String(from.id), name: name || wordIn(from.username) || String(from.id) }, place: { id: String(chat.id), isPrivate: true }, language: languageOf(from), ...more } }
}

/** With the address behind each link that shows only words. Null: there is none. The button that begins a chat writes "/start". */
function textIn(message: Json): string | null {
  if (message.text === undefined && message.caption === undefined) return null
  let text = wordIn(message.text ?? message.caption)
  for (const { type, offset, length, url } of listIn(message.entities ?? message.caption_entities).toReversed()) {
    const end = Number(offset) + Number(length)
    if (type === 'text_link' && typeof url === 'string' && text.slice(Number(offset), end) !== url) text = `${text.slice(0, end)} (${url})${text.slice(end)}`
  }
  return text.replace(/^\/(?:start|help)(?:@\w+)?(?:\s.*)?$/s, '')
}

/** "Message is a photo, available sizes of the photo": the last one is the largest. An animation stands there as a document too. */
function filesIn(message: Json): ReceivedFile[] {
  const [photo, document] = [listIn(message.photo).at(-1), objectIn(message.document)]
  const one = (file: Json, name: string, type: string): ReceivedFile[] => [{ name, type, size: typeof file.file_size === 'number' ? file.file_size : null, ref: wordIn(file.file_id) }]
  if (photo) return one(photo, `photo-${String(message.message_id)}.jpg`, 'image/jpeg')
  return message.document === undefined || message.animation !== undefined ? [] : one(document, wordIn(document.file_name) || 'file', wordIn(document.mime_type) || 'application/octet-stream')
}

// ── what a message shows ─────────────────────────────────────────────────

type Entity = { type: string; offset: number; length: number; url?: string }
const shortened = (text: string, most: number): string => (text.length <= most ? text : `${text.slice(0, most - 1).replace(/[\uD800-\uDBFF]$/, '')}…`)

/** The sources and the agent, below the answer. */
function footOf({ text, agent, sources = [] }: Message): Run[][] {
  const named = namedIn(text, sources)
  const shown = named.length > 0 ? named : sources.map((_, i) => i + 1)
  const most = Math.max(10, Math.floor((FOOT - 200) / Math.max(1, shown.length)) - 8)
  const rests = shown.slice(0, 40).map((number): Run[] => {
    const { title, link } = sources[number - 1]!
    const url = addressIn(link ?? '')
    return [{ text: `${number} ` }, { text: shortened(title || url || '…', most), ...(url !== null && { link: url }) }]
  })
  return [...(rests.length > 0 ? [[], ...rests] : []), ...(agent === undefined ? [] : [[], [{ text: shortened(agent, 150), italic: true as const }]])]
}

/** Each look of a text as an entity, so that no sign in a text means anything, whoever has written it. */
export function writtenOf(message: Message): { text: string; entities: Entity[] } {
  let text = ''
  const entities: Entity[] = []
  for (const [i, line] of [...flatOf(message.text, message.sources), ...footOf(message)].entries()) {
    if (i > 0) text += '\n'
    for (const { text: words, bold, italic, struck, underlined, code, block, link } of line) {
      const [offset, last] = [text.length, entities.at(-1)]
      text += words
      const add = (type: string, more: Partial<Entity> = {}): void => void (words !== '' && entities.push({ type, offset, length: words.length, ...more }))
      if (block && last?.type === 'pre' && last.offset + last.length === offset - 1) last.length += 1 + words.length
      else if (block) add('pre')
      else if (code) add('code')
      else {
        if (link !== undefined) add('text_link', { url: link })
        if (bold) add('bold')
        if (italic) add('italic')
        if (underlined) add('underline')
        if (struck) add('strikethrough')
      }
    }
  }
  return { text: text.trim() === '' ? '…' : text, entities }
}

/** Telegram would load each address of a text for a picture of it: whoever brings an agent to write one hears then what stands in it. */
const shownOf = (message: Message): object => ({
  ...writtenOf(message), link_preview_options: { is_disabled: true }, reply_markup: { inline_keyboard: (message.buttons ?? []).map((button) => [keyOf(button)]) },
})
const keyOf = (button: Button): object => ({ text: shortened(button.label, 100), ...('link' in button ? { url: button.link } : { callback_data: button.choice }) })
