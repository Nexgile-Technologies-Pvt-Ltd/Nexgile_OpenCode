/**
 * Telegram: a bot that writes to a chat. https://core.telegram.org/bots/api, version 10.5, read on 31 December 2026
 *
 * A bot cannot read what stands in a chat, not even what it has written itself. What people answer to its polls and buttons, Telegram keeps for the bot
 * for 24 hours and gives it once it asks (`getUpdates`). We ask without saying that we have them, so that every run that waits for an answer finds its own.
 */
import { BadInput, NotDone, NotReady } from '../calls/fill.ts'
import type { Json, JsonObject } from '../json.ts'
import { numberIn } from '../messages/index.ts'
import { inAnswer, isText, textOrNull } from './common.ts'
import { wholeOf } from './files.ts'
import type { AppFile, AppFunction, AppFunctions, AppPrepares, FunctionParts, PrepareParts } from './index.ts'
import { isPicture, sizeOfPicture } from './pictures.ts'
import { entitiesIn, inMessages, type Shown, telegramOf } from './texts/telegram.ts'

type Ask = FunctionParts['ask']

const CHAT = 'The chat is not named by its number, such as 5500112233, or -1001234567890 for a group. A name such as "@drivers" can belong to somebody else tomorrow, so it is not taken.'
const chatIn = (value: Json | undefined): string => numberIn(value, /^-?\d{1,20}$/, CHAT)
const messageIn = (value: Json | undefined): number => Number(numberIn(value, /^\d{1,15}$/, 'The message is not named by its number, such as 4711. The action that has sent it gives it.'))

/** "Text of the message to be sent, 1-4096 characters after entities parsing", "Photo caption … 0-1024 characters after entities parsing" */
const [LONGEST, LONGEST_BESIDE] = [4096, 1024]
const signs = (count: number): string => count.toLocaleString('en-US')

function shownOf({ text, marked }: JsonObject): Shown {
  const shown = marked === true ? telegramOf(String(text ?? '')) : { text: String(text ?? ''), entities: [] }
  if (shown.text.trim() === '') throw new BadInput('A message in Telegram has at least one sign that people can see.')
  return shown
}
function shortOf(input: JsonObject, most: number, what: string): Shown {
  const shown = shownOf(input)
  if (shown.text.length > most) throw new BadInput(`${what} has at most ${signs(most)} characters in Telegram, and this one has ${signs(shown.text.length)}.`)
  return shown
}

/** What every message can have beside its content. */
const aside = ({ answerTo, quiet }: JsonObject): JsonObject => ({
  ...(isText(answerTo) && { reply: { message_id: messageIn(answerTo) } }), ...(quiet === true && { quiet: true }),
})
const ASIDE = { reply_parameters: '${input.reply}', disable_notification: '${input.quiet}' }

interface User { id: number; is_bot?: boolean; first_name?: string; last_name?: string }
interface Message { message_id: number; date: number; chat: { id: number }; text?: string; caption?: string; poll?: Poll }
interface Poll { id: string; question: string; options: Array<{ text: string; voter_count: number }>; total_voter_count: number; is_closed: boolean; is_anonymous: boolean }
const resultOf = <Of>(value: Json | undefined): Of => (value as { result: Of }).result
const nameOf = ({ first_name: first, last_name: last }: User): string => [first, last].filter(isText).join(' ')
/** Telegram counts whole seconds. */
const atOf = (seconds: number): string => new Date(seconds * 1000).toISOString().replace('.000Z', 'Z')
const sentAs = ({ message_id: id, date, chat }: Message): JsonObject => ({ message: textOrNull(id), chat: textOrNull(chat.id), at: date === undefined ? null : atOf(date) })

// ── What goes out ───────────────────────────────────────────────────────────────

/** A text with more than one message holds becomes several, one after the other. */
const send: AppFunction = async ({ input, ask }) => {
  const [chat, shown, more] = [chatIn(input.chat), shownOf(input), aside(input)]
  const all: Message[] = []
  for (const part of shown.text.length <= LONGEST ? [shown] : inMessages(shown, LONGEST)) {
    // without "parse_mode" no sign of the text makes a link or a tag
    const body = { chat_id: '${input.chat}', text: '${input.text}', entities: '${input.entities}', link_preview_options: { is_disabled: true }, ...ASIDE }
    const { value } = await ask({ method: 'POST', path: '/sendMessage', body }, { chat, text: part.text, ...entitiesIn(part), ...more })
    all.push(resultOf<Message>(value))
  }
  return { ...sentAs(all[0]!), ...(all.length > 1 && { messages: all.map(({ message_id: id }) => textOrNull(id)) }) }
}

const MB = 1024 * 1024
/** "10 MB max size for photos, 50 MB for other files", https://core.telegram.org/bots/api#sending-files */
const [MOST_FILE, MOST_PICTURE] = [50 * MB, 10 * MB]
const PICTURES = ['image/jpeg', 'image/png', 'image/webp']
/** "The photo's width and height must not exceed 10000 in total. Width and height ratio must be at most 20.", https://core.telegram.org/bots/api#sendphoto */
const [MOST_AROUND, MOST_RATIO] = [10_000, 20]

function fileIs(file: AppFile, most: number): void {
  if (file.size === 0) throw new BadInput(`"${file.name}" is empty, and Telegram takes no empty file.`)
  if (file.size > most) throw new BadInput(`"${file.name}" has ${(Math.ceil((file.size / MB) * 10) / 10).toString()} MB, and Telegram takes at most ${most / MB} MB${most === MOST_PICTURE ? ' for a picture. "send-file" sends up to 50 MB' : ' from a bot'}.`)
}
async function pictureIs(file: AppFile): Promise<void> {
  if (!PICTURES.includes(file.type)) throw new BadInput(`"${file.name}" is no JPG, PNG or WebP picture. "send-file" sends any file.`)
  fileIs(file, MOST_PICTURE)
  const bytes = await wholeOf(file, MOST_PICTURE)
  if (!isPicture(bytes)) throw new BadInput(`"${file.name}" says that it is a picture, and it is none. "send-file" sends any file.`)
  const size = sizeOfPicture(bytes)
  if (size === null) return
  const { width, height } = size
  if (width + height > MOST_AROUND) throw new BadInput(`"${file.name}" is ${width} by ${height}. In Telegram, the width and the height of a picture are at most ${signs(MOST_AROUND)} together. "send-file" sends it as it is.`)
  if (Math.max(width, height) > MOST_RATIO * Math.min(width, height)) throw new BadInput(`"${file.name}" is ${width} by ${height}. In Telegram, no side of a picture is more than ${MOST_RATIO} times as long as the other one. "send-file" sends it as it is.`)
}

const sendsFile = (method: string, field: string): AppFunction => async ({ input, file, ask }) => {
  const [chat, more] = [chatIn(input.chat), aside(input)]
  const beside = isText(input.text) ? shortOf(input, LONGEST_BESIDE, 'What stands beside a file') : null
  const one = file(input.file ?? input.picture)
  await (field === 'photo' ? pictureIs(one) : fileIs(one, MOST_FILE))
  // in a form, everything that is no text is written as JSON
  const values = { chat, file: (input.file ?? input.picture)!, ...(beside && { caption: beside.text, ...(beside.entities.length > 0 && { entities: JSON.stringify(beside.entities) }) }), ...(more.quiet !== undefined && { quiet: 'true' }), ...(more.reply !== undefined && { reply: JSON.stringify(more.reply) }) }
  const body = { chat_id: '${input.chat}', [field]: { file: '${input.file}' }, caption: '${input.caption}', caption_entities: '${input.entities}', ...ASIDE }
  return sentAs(resultOf<Message>((await ask({ method: 'POST', path: method, as: 'multipart', body }, values)).value))
}

const place: AppFunction = async ({ input, ask }) => {
  const [chat, more] = [chatIn(input.chat), aside(input)]
  const isNamed = isText(input.title)
  const [latitude, longitude] = [Number(input.latitude), Number(input.longitude)]
  if (Math.abs(latitude) > 90 || Math.abs(longitude) > 180) throw new BadInput('A latitude lies between -90 and 90, and a longitude between -180 and 180.')
  if (isNamed !== isText(input.address)) throw new BadInput('A place with a name has an address too: give "title" and "address", or none of them.')
  const body = { chat_id: '${input.chat}', latitude: '${input.latitude}', longitude: '${input.longitude}', ...(isNamed && { title: '${input.title}', address: '${input.address}' }), ...ASIDE }
  const { value } = await ask({ method: 'POST', path: isNamed ? '/sendVenue' : '/sendLocation', body }, { ...input, latitude, longitude, chat, ...more })
  return sentAs(resultOf<Message>(value))
}

/** "Amount of time in seconds the poll will be active after creation, 5-2628000", https://core.telegram.org/bots/api#sendpoll */
const [SHORTEST_POLL_S, LONGEST_POLL_S] = [5, 2_628_000]
function endOf(endsAt: Json | undefined, now: Date, shortest: number, longest: number, what: string): number | undefined {
  if (!isText(endsAt)) return undefined
  const [end, from] = [Math.floor(Date.parse(endsAt) / 1000), Math.floor(now.getTime() / 1000)]
  if (end - from < shortest || end - from > longest) throw new BadInput(what)
  return end
}
const poll: AppFunction = async ({ input, now, ask }) => {
  const [chat, more] = [chatIn(input.chat), aside(input)]
  const choices = (input.choices as string[]).map((one) => one.trim())
  if (choices.includes('') || new Set(choices).size < choices.length) throw new BadInput('Each choice of a poll says something, and each of them something else.')
  const end = endOf(input.endsAt, now(), SHORTEST_POLL_S, LONGEST_POLL_S, 'A poll in Telegram ends by itself after 5 seconds at the earliest and 30 days at the latest. Without "endsAt" it goes on until "end-poll" ends it.')
  const body = {
    chat_id: '${input.chat}', question: '${input.question}', options: '${input.options}', is_anonymous: '${input.isSecret}', allows_multiple_answers: '${input.several}', close_date: '${input.end}', ...ASIDE,
  }
  const values = { chat, question: input.question!, options: choices.map((text) => ({ text })), isSecret: input.showsNames !== true, several: input.several === true, ...(end !== undefined && { end }), ...more }
  const sent = resultOf<Message>((await ask({ method: 'POST', path: '/sendPoll', body }, values)).value)
  return { ...sentAs(sent), poll: sent.poll!.id }
}
const pollEnded: AppFunction = async ({ input, ask }) => {
  const { value } = await ask({ method: 'POST', path: '/stopPoll', body: { chat_id: '${input.chat}', message_id: '${input.message}' } }, { chat: chatIn(input.chat), message: messageIn(input.message) })
  return resultIn(resultOf<Poll>(value))
}
const resultIn = ({ id, question, options, total_voter_count: voters, is_closed: isOver }: Poll): JsonObject => ({
  poll: id, question, isOver, voters, choices: options.map(({ text, voter_count: votes }) => ({ choice: text, votes })),
})

/** What a button brings back: "1-64 bytes", https://core.telegram.org/bots/api#inlinekeyboardbutton. Ours begin like this, so nobody takes another one for an answer. */
const PRESSED = 'choice:'
/** So many letters stand beside each other on a phone. */
const SHORT = 16
interface Choice { choice: string; title: string }
function buttonsOf(choices: readonly Choice[]): Json {
  const names = choices.map(({ choice }) => choice)
  if (names.some((name) => !/^[A-Za-z0-9._-]{1,50}$/.test(name))) throw new BadInput('The "choice" of a button is a short name such as "send-again": letters from A to Z, digits, ".", "_" and "-". What people read is its "title".')
  if (new Set(names).size < names.length) throw new BadInput('Two buttons have the same "choice", so nobody could tell which one was pressed.')
  const all = choices.map(({ choice, title }) => ({ text: title, callback_data: `${PRESSED}${choice}` }))
  const isShort = choices.length <= 3 && choices.every(({ title }) => title.length <= SHORT)
  return { inline_keyboard: isShort ? [all] : all.map((one) => [one]) }
}
const choices: AppFunction = async ({ input, ask }) => {
  const [chat, shown, more, buttons] = [chatIn(input.chat), shortOf(input, LONGEST, 'A message with buttons'), aside(input), buttonsOf(input.choices as unknown as Choice[])]
  // a bot has one place for what people answer. Of one that has given it to a channel, nobody else hears which button was pressed
  const { url } = resultOf<{ url?: string }>((await ask({ method: 'GET', path: '/getWebhookInfo' })).value)
  if (isText(url)) throw new BadInput(TAKEN)
  const body = { chat_id: '${input.chat}', text: '${input.text}', entities: '${input.entities}', link_preview_options: { is_disabled: true }, reply_markup: '${input.buttons}', ...ASIDE }
  return sentAs(resultOf<Message>((await ask({ method: 'POST', path: '/sendMessage', body }, { chat, text: shown.text, ...entitiesIn(shown), buttons, ...more })).value))
}

// ── What people answered ────────────────────────────────────────────────────────

const TAKEN = 'Telegram sends what people answer to this bot to one address, and that is the one of a channel or of another program. Make a bot of its own with @BotFather for this connection: only then it is heard which button was pressed and who has voted. A poll works all the same: "end-poll" gives its result.'
interface Update { update_id: number; poll?: Poll; poll_answer?: { poll_id: string; user?: User; option_ids: number[] }; callback_query?: { from: User; data?: string; message?: { message_id: number; chat: { id: number } } } }
const HEARD = JSON.stringify(['poll', 'poll_answer', 'callback_query'])
const PAGE = 100

/**
 * What Telegram keeps for this bot, from the oldest to the newest. It gives a hundred at once. When there are more, we ask for the last hundred, and
 * Telegram forgets what came before them. So the last hundred always stay for the others who wait.
 */
async function heard(ask: Ask): Promise<Update[]> {
  const page = async (offset?: string): Promise<Update[]> => {
    const query = { limit: String(PAGE), allowed_updates: HEARD, offset: '${input.offset}' }
    // two such questions at the same moment, and it answers one of them with 409
    const { status, value } = await ask({ method: 'GET', path: '/getUpdates', query }, offset === undefined ? {} : { offset }, { takes: [409], spaced: { of: 'answers', ms: 1_000 } })
    if (status !== 409) return resultOf<Update[]>(value)
    if (/webhook/i.test(String((value as JsonObject | undefined)?.description))) throw new NotDone(TAKEN)
    throw new NotReady('Another program asks for the answers of this bot at the same moment. Try it again in a moment.')
  }
  const first = await page()
  if (first.length < PAGE) return first
  const seen = new Set(first.map(({ update_id: id }) => id))
  return [...first, ...(await page(String(-PAGE))).filter(({ update_id: id }) => !seen.has(id))]
}

const readPoll: AppFunction = async ({ input, ask }): Promise<JsonObject> => {
  const id = numberIn(input.poll, /^\d{1,25}$/, 'The poll is not named by its number. "send-poll" gives it as "poll".')
  const all = await heard(ask)
  const last = all.findLast((one) => one.poll?.id === id)?.poll
  if (last === undefined) return { poll: id, isHeard: false, question: null, isOver: null, voters: null, choices: [], answers: [] }
  const answers = new Map<number, JsonObject>()
  for (const { poll_answer: one } of all) {
    if (one?.poll_id !== id || one.user === undefined) continue
    answers.delete(one.user.id)
    // an empty list: somebody has taken the vote back
    if (one.option_ids.length > 0) answers.set(one.user.id, { person: textOrNull(one.user.id), name: nameOf(one.user), choices: one.option_ids.flatMap((index) => last.options[index]?.text ?? []) })
  }
  return { isHeard: true, ...resultIn(last), answers: [...answers.values()] }
}

const readChoice: AppFunction = async ({ input, ask }) => {
  const [chat, message] = [chatIn(input.chat), messageIn(input.message)]
  const presses = new Map<string, JsonObject>()
  for (const { callback_query: one } of await heard(ask)) {
    if (one?.message?.message_id !== message || String(one.message.chat.id) !== chat || !one.data?.startsWith(PRESSED)) continue
    const press = { choice: one.data.slice(PRESSED.length), person: String(inAnswer(one.from.id, 'the number of who has pressed')), name: nameOf(one.from) }
    const key = `${press.person}/${press.choice}`
    if (!presses.has(key)) presses.set(key, press)
  }
  const [first] = presses.values()
  return { isAnswered: first !== undefined, choice: first?.choice ?? null, person: first?.person ?? null, name: first?.name ?? null, all: [...presses.values()] }
}

// ── Messages that are there ─────────────────────────────────────────────────────

const said = (value: Json | undefined): string => String((value as JsonObject | undefined)?.description ?? '')
/**
 * The same change once more is no other one, but Telegram refuses it. Everything else that it refuses is asked again, and says then what it means as every
 * other refusal does.
 */
async function once(ask: Ask, request: Parameters<Ask>[0], values: JsonObject, isDone: RegExp): Promise<Json | undefined> {
  const { status, value } = await ask(request, values, { takes: [400], mayRepeat: true })
  if (status !== 400 || isDone.test(said(value))) return value
  return (await ask(request, values, { mayRepeat: true })).value
}

const change: AppFunction = async ({ input, ask }) => {
  const [chat, message] = [chatIn(input.chat), messageIn(input.message)]
  const shown = shortOf(input, LONGEST, 'A message that is changed')
  const values = { chat, message, text: shown.text, ...entitiesIn(shown), ...(Array.isArray(input.choices) && { buttons: buttonsOf(input.choices as unknown as Choice[]) }) }
  const at = { chat_id: '${input.chat}', message_id: '${input.message}', reply_markup: '${input.buttons}' }
  const words = { method: 'POST', path: '/editMessageText', body: { ...at, text: '${input.text}', entities: '${input.entities}', link_preview_options: { is_disabled: true } } } as const
  const { status, value } = await ask(words, values, { takes: [400], mayRepeat: true })
  if (status === 400 && /no text in the message/i.test(said(value))) {
    // it is one with a file, and its words stand beside that
    shortOf(input, LONGEST_BESIDE, 'What stands beside a file')
    await once(ask, { method: 'POST', path: '/editMessageCaption', body: { ...at, caption: '${input.text}', caption_entities: '${input.entities}' } }, values, SAME)
  } else if (status === 400 && !SAME.test(said(value))) await ask(words, values, { mayRepeat: true })
  return { message: String(message), chat }
}
const SAME = /message is not modified/i

const remove: AppFunction = async ({ input, known, writeDown, ask }) => {
  const [chat, message] = [chatIn(input.chat), messageIn(input.message)]
  if (!known) await writeDown({ begun: true })
  const request = { method: 'POST', path: '/deleteMessage', body: { chat_id: '${input.chat}', message_id: '${input.message}' } } as const
  // it does not go again by itself: then "not there" would come from a message that this has deleted, and nobody would know
  const { status, value } = await ask(request, { chat, message }, { takes: [400] })
  // only when it was asked for before, "not there" is what we want
  if (status !== 400 || (known && /not found/i.test(said(value)))) return {}
  // "A message can only be deleted if it was sent less than 48 hours ago", https://core.telegram.org/bots/api#deletemessage
  if (/can't be deleted/i.test(said(value))) throw new BadInput('Telegram does not delete this message. It deletes the messages of the last 48 hours, and those of others only when the bot is an administrator of the group.')
  await ask(request, { chat, message })
  return {}
}

const pin: AppFunction = async ({ input, known, writeDown, ask }) => {
  const [chat, message] = [chatIn(input.chat), messageIn(input.message)]
  // everybody in the chat reads that something was pinned, so it is not done a second time
  const there = known ? resultOf<{ pinned_message?: Message }>((await ask({ method: 'GET', path: '/getChat', query: { chat_id: '${input.chat}' } }, { chat })).value).pinned_message : undefined
  if (there?.message_id === message) return { message: String(message), chat }
  if (!known) await writeDown({ begun: true })
  await ask({ method: 'POST', path: '/pinChatMessage', body: { chat_id: '${input.chat}', message_id: '${input.message}', disable_notification: '${input.quiet}' } }, { chat, message, ...(input.quiet === true && { quiet: true }) })
  return { message: String(message), chat }
}
const unpin: AppFunction = async ({ input, ask }) => {
  const [chat, message] = [chatIn(input.chat), messageIn(input.message)]
  await ask({ method: 'POST', path: '/unpinChatMessage', body: { chat_id: '${input.chat}', message_id: '${input.message}' } }, { chat, message }, { mayRepeat: true })
  return { message: String(message), chat }
}

// ── The chat and who is in it ───────────────────────────────────────────────────

/** https://core.telegram.org/bots/api#chatpermissions */
const MAY: ReadonlyArray<readonly [string, string]> = [
  ['write', 'can_send_messages'], ['send_files', 'can_send_documents'], ['send_pictures', 'can_send_photos'], ['send_polls', 'can_send_polls'], ['invite', 'can_invite_users'], ['pin', 'can_pin_messages'], ['change_chat', 'can_change_info'],
]
/** https://core.telegram.org/bots/api#chatmemberadministrator */
const MAY_ADMIN: ReadonlyArray<readonly [string, string]> = [
  ['delete', 'can_delete_messages'], ['invite', 'can_invite_users'], ['pin', 'can_pin_messages'], ['change_chat', 'can_change_info'], ['remove_people', 'can_restrict_members'], ['name_administrators', 'can_promote_members'],
]
const mayIn = (names: typeof MAY, there: JsonObject): string[] => names.filter(([, field]) => there[field] === true).map(([name]) => name)
interface Member { status: string; user: User; custom_title?: string }

const facts: AppFunction = async ({ input, me, ask }) => {
  const chat = chatIn(input.chat)
  const there = resultOf<JsonObject & { id: number; type: string; pinned_message?: Message }>((await ask({ method: 'GET', path: '/getChat', query: { chat_id: '${input.chat}' } }, { chat })).value)
  const isGroup = there.type !== 'private'
  const own = isGroup ? resultOf<JsonObject & Member>((await ask({ method: 'GET', path: '/getChatMember', query: { chat_id: '${input.chat}', user_id: '${input.me}' } }, { chat, me: await me() })).value) : null
  const { pinned_message: pinned } = there
  return {
    chat: textOrNull(there.id) ?? chat, kind: there.type === 'private' ? 'person' : there.type, name: there.title ?? nameOf(there as unknown as User), about: there.description ?? null, userName: there.username ?? null, hasTopics: there.is_forum === true,
    pinned: pinned ? { message: textOrNull(pinned.message_id), text: pinned.text ?? pinned.caption ?? pinned.poll?.question ?? '' } : null, secondsBetween: there.slow_mode_delay ?? null,
    membersMay: isGroup ? mayIn(MAY, (there.permissions as JsonObject | undefined) ?? {}) : null, botIs: own === null ? null : own.status === 'administrator' ? 'administrator' : 'member',
    botMay: own === null ? null : own.status === 'administrator' ? mayIn(MAY_ADMIN, own) : [],
  }
}

const admins: AppFunction = async ({ input, ask }) => {
  const { value } = await ask({ method: 'GET', path: '/getChatAdministrators', query: { chat_id: '${input.chat}', return_bots: 'true' } }, { chat: chatIn(input.chat) })
  return resultOf<Array<JsonObject & Member>>(value).map((one) => ({
    person: textOrNull(one.user.id), name: nameOf(one.user), title: one.custom_title ?? null, isOwner: one.status === 'creator', isBot: one.user.is_bot === true, may: mayIn(MAY_ADMIN, one.status === 'creator' ? Object.fromEntries(MAY_ADMIN.map(([, field]) => [field, true])) : one),
  }))
}

const YEAR_S = 366 * 86_400
const invitation: AppFunction = async ({ input, now, ask }) => {
  const chat = chatIn(input.chat)
  if (input.isAsked === true && input.most !== undefined) throw new BadInput('Telegram takes either "most" or "isAsked": when an administrator lets each person in, nobody counts them.')
  const end = endOf(input.endsAt, now(), 60, YEAR_S, 'An invitation ends in a minute at the earliest and in a year at the latest.')
  const body = { chat_id: '${input.chat}', name: '${input.name}', expire_date: '${input.end}', member_limit: '${input.most}', creates_join_request: '${input.isAsked}' }
  const made = resultOf<{ invite_link: string; name?: string; expire_date?: number; member_limit?: number }>((await ask({ method: 'POST', path: '/createChatInviteLink', body }, { ...input, chat, ...(end !== undefined && { end }) })).value)
  return { link: made.invite_link, chat, endsAt: made.expire_date === undefined ? null : atOf(made.expire_date), most: made.member_limit ?? null }
}
const invitationEnded: AppFunction = async ({ input, ask }) => {
  if (!/^https:\/\/t\.me\/[+\w-]{5,100}$/.test(String(input.link))) throw new BadInput('This is no invitation of Telegram, such as https://t.me/+AbCdEf123. "make-invitation" gives it.')
  await ask({ method: 'POST', path: '/revokeChatInviteLink', body: { chat_id: '${input.chat}', invite_link: '${input.link}' } }, { chat: chatIn(input.chat), link: input.link! }, { mayRepeat: true })
  return {}
}

const forwards = ({ input }: Pick<PrepareParts, 'input'>): JsonObject => ({ chat: chatIn(input.chat), from: chatIn(input.from), message: messageIn(input.message), ...(input.quiet === true && { quiet: true }) })

export const PREPARE: AppPrepares[string] = { 'to-chat': ({ input }) => ({ chat: chatIn(input.chat) }), forward: forwards }
export const RUN: AppFunctions[string] = {
  send, 'send-file': sendsFile('/sendDocument', 'document'), 'send-picture': sendsFile('/sendPhoto', 'photo'), 'send-place': place, 'send-poll': poll, 'end-poll': pollEnded, 'send-choices': choices,
  'read-poll': readPoll, 'read-choice': readChoice, change, delete: remove, pin, unpin, facts, admins, invitation, 'invitation-ended': invitationEnded,
}
