/**
 * Whose telephone rings when an action is done (docs/agents/night-rest.md#what-counts). No system says that about itself, so it is read from what stands there:
 * a telephone number in the field that says who gets it, or a number beside the word "SMS". A customer whose number is only saved somewhere hears nothing of it.
 * Pure: nothing is asked.
 */
import type { AgentPackage } from '@nexgile/agent-spec/schema'
import type { Json, JsonObject } from '../contracts/json.ts'
import { getsIt, isLetter, wordsOf } from '../said-no/marks.ts'

/** What is known of an action before anybody looks into its input. */
export interface ActionNames {
  /** In the package: `send-text`. */
  id: string
  title: string
  /** The connection, by its name in the package. */
  connection: string
  /** Of a ready connection: which system of the catalogue. */
  app?: string | undefined
  /** What the connector gets: an action of a ready connection, a method and a path, a tool of an MCP server. */
  operation: JsonObject
}

export interface Reached {
  /** Telephones with their country, as digits alone. */
  phones: string[]
  /** It reaches a telephone of which nobody knows the country: a number that is written as people write it at home, or a chat with one person. */
  isNearby: boolean
  emails: string[]
  /** Where each of these addresses stands in the input. */
  emailsAt: Array<{ path: string; address: string }>
  /** Each of these telephones and chats as it stands there, without anything between its digits: by it the one who has just written is known again. */
  asWritten: string[]
  /** Where each of these telephones stands in the input: `/to`, `/people/1/phone`. A chat is none. */
  at: Array<{ path: string; written: string }>
}

/** These say that a telephone rings. */
const BY_PHONE = new Set(['sms', 'mms', 'rcs', 'whatsapp', 'viber', 'imessage', 'phone', 'telephone', 'telefon', 'telefonat', 'call', 'calls', 'dial', 'ring', 'anruf', 'anrufen', 'voicebot', 'voicemail'])
/** And these that somebody hears of something, by whatever way. */
const TELLS = new Set(['send', 'sends', 'message', 'messages', 'messaging', 'text', 'texts', 'notify', 'notification', 'notifications', 'remind', 'reminder', 'reminders', 'alert', 'push', 'senden', 'sende', 'nachricht', 'nachrichten', 'erinnern', 'erinnerung', 'benachrichtigen', 'benachrichtigung'])
/** Something is written down or taken back, and nothing goes out: `log-call`, `write-down-call`, `create-draft`, `cancel-sms`. */
const ONLY_KEEPS = new Set(['down', 'log', 'logs', 'note', 'notes', 'record', 'protocol', 'protokoll', 'save', 'store', 'draft', 'drafts', 'entwurf', 'cancel', 'delete', 'remove'])
/** A field for a number. */
const IS_PHONE = new Set(['phone', 'phones', 'phonenumber', 'telephone', 'telefon', 'telefonnummer', 'rufnummer', 'mobile', 'mobil', 'mobilnummer', 'mobiltelefon', 'handy', 'handynummer', 'cell', 'cellphone', 'tel', 'msisdn', 'whatsapp', 'callee'])
/** The telephone from which it goes out, or to which somebody answers. */
const IS_OURS = new Set(['from', 'sender', 'von', 'absender', 'reply', 'callback', 'caller', 'back'])
/** `recipient_id`: how a system calls somebody, and no telephone. */
const IS_NAME_THERE = new Set(['id', 'ids', 'key', 'uuid', 'group', 'groups', 'list', 'lists', 'type', 'count'])

/** What reaches one person in a ready connection for a chat program. `to`: the field that says who. A chat in which colleagues are, such as Slack, is none. */
const CHATS: Readonly<Record<string, { actions: ReadonlySet<string>; to: string; isOne?(to: string): boolean }>> = {
  // a group has a minus in front
  telegram: { actions: new Set(['send-message', 'send-file', 'send-picture', 'send-place', 'forward-message', 'send-poll', 'send-choices']), to: 'chat', isOne: (chat) => /^\d+$/.test(chat) },
  x: { actions: new Set(['write-message']), to: 'to' },
}

const EMAIL = /[\p{L}\p{N}!#$%&'*+/=?^_`{|}~.-]{1,64}@[\p{L}\p{N}-]{1,63}(?:\.[\p{L}\p{N}-]{1,63})+/u
const EMAILS = new RegExp(EMAIL, 'gu')
/** A whole value that is a number, also as `tel:` or `whatsapp:` writes it. */
const PHONE = /^(?:[a-z]{2,12}:)?\s*(\+|00)?\s*([\d][\d\s\u00a0().\/-]{4,28}\d|\([\d][\d\s\u00a0().\/-]{4,28}\d)$/iu

/** `digits` null: nobody can tell of which country it is. */
function phoneIn(value: string): { digits: string | null; isSure: boolean } | null {
  const found = PHONE.exec(value.normalize('NFKC').trim())
  if (!found) return null
  const isWhole = found[1] !== undefined
  // `+49 (0)170 …`: the 0 in brackets is for who dials it at home
  const digits = (isWhole ? found[2]!.replace(/\(0\)/, '') : found[2]!).replace(/\D/g, '')
  if (digits.length < 7 || digits.length > 15) return null
  // no country begins with a 0, so `0000047110` is the number of a customer, filled up with zeros
  if (isWhole) return digits.startsWith('0') ? null : { digits, isSure: true }
  if (digits.startsWith('0')) return { digits: null, isSure: digits.length >= 9 }
  // `491701234567`: how the services for text messages write a number. With ten digits or fewer it is one as people write it at home
  return { digits: digits.length >= 11 ? digits : null, isSure: false }
}

/** `path`: the names of the fields alone. `at`: with the places in lists too, `/people/1/phone`. */
function* leaves(value: Json, path: readonly string[] = [], at = ''): Generator<{ path: readonly string[]; at: string; value: string }> {
  if (typeof value === 'string') yield { path, at, value }
  else if (typeof value === 'number' && Number.isSafeInteger(value) && value > 0) yield { path, at, value: String(value) }
  else if (Array.isArray(value)) for (const [place, one] of value.entries()) yield* leaves(one, path, `${at}/${place}`)
  else if (value !== null && typeof value === 'object') for (const [name, one] of Object.entries(value)) yield* leaves(one, [...path, name], `${at}/${name}`)
}

const has = (words: readonly string[], among: ReadonlySet<string>): boolean => words.some((word) => among.has(word))
/** What the names of the action say, each word by itself. What it does is said by its id and by the operation, and its title is a sentence. */
function wordsOfAction({ id, title, connection, operation }: ActionNames): { does: string[]; all: string[] } {
  const does = [id, ...Object.entries(operation).flatMap(([name, value]) => (typeof value === 'string' && name !== 'key_sent_as' ? [value] : []))].flatMap(wordsOf)
  return { does, all: [...does, ...wordsOf(connection), ...wordsOf(title)] }
}

/** How a field is meant. Null: whoever stands in it hears nothing. */
function meantIn(path: readonly string[], { byPhone, tells }: { byPhone: boolean; tells: boolean }): 'gets_it' | 'phone' | null {
  const words = path.flatMap(wordsOf)
  const last = wordsOf(path.at(-1) ?? '')
  if (has(words, IS_OURS) || (has(last, IS_NAME_THERE) && !has(last, IS_PHONE))) return null
  if (getsIt({ path, inList: false })) return 'gets_it'
  return has(words, IS_PHONE) && (byPhone || tells) ? 'phone' : null
}

/** Whom an action reaches with this input. */
export function reachedBy(action: ActionNames, input: JsonObject): Reached {
  const reached: Reached = { phones: [], isNearby: false, emails: [], emailsAt: [], asWritten: [], at: [] }
  const chat = action.app !== undefined && Object.hasOwn(CHATS, action.app) ? CHATS[action.app]! : null
  if (chat) {
    const to = input[chat.to]
    const isSilent = input.quiet === true
    if (!isSilent && typeof to === 'string' && chat.actions.has(String(action.operation.action)) && (chat.isOne?.(to.trim()) ?? true)) return { ...reached, isNearby: true, asWritten: [bare(to)] }
    return reached
  }
  const { does, all } = wordsOfAction(action)
  if (has(does, ONLY_KEEPS)) return reached
  const byPhone = has(all, BY_PHONE)
  const found = [...leaves(input)]
  const isByEmail = found.some(({ value }) => EMAIL.test(value))
  const phones = new Set<string>()
  const emails = new Set<string>()
  const written = new Set<string>()
  for (const { path, at, value } of found) {
    const meant = meantIn(path, { byPhone, tells: has(all, TELLS) && !isByEmail })
    if (meant === null) continue
    if (meant === 'gets_it') for (const [address] of value.matchAll(EMAILS)) {
      emails.add(address.toLowerCase())
      reached.emailsAt.push({ path: at, address: address.toLowerCase() })
    }
    const phone = phoneIn(value)
    if (phone === null || !(phone.isSure || meant === 'phone' || byPhone || has(path.flatMap(wordsOf), IS_PHONE))) continue
    if (phone.digits === null) reached.isNearby = true
    else phones.add(phone.digits)
    written.add(bare(value))
    reached.at.push({ path: at, written: value.trim() })
  }
  return { ...reached, phones: [...phones], emails: [...emails], asWritten: [...written] }
}

/** Whether an action of a system of the company writes to somebody, whatever its fields are called: `send-reminder` with a field `customerMail`, or anything with a field for a message. */
export function writesToSomebody(action: ActionNames, input: JsonObject): boolean {
  const { does } = wordsOfAction(action)
  return action.app === undefined && !has(does, ONLY_KEEPS) && (has(does, TELLS) || isLetter(input))
}
/** Whether a ready connection writes something down with this action, or takes it back, and nothing goes out: `draft-mail`, `remove-member`. */
export const onlyKeeps = ({ app, operation }: ActionNames): boolean => app !== undefined && has(wordsOf(String(operation.action)), ONLY_KEEPS)
/** The field is for whoever sends it, or for where answers go. */
export const isOfSender = (path: string): boolean => path.split('/').some((name) => has(wordsOf(name), IS_OURS))

/** These say that it is read and not heard. */
const AS_TEXT = new Set(['sms', 'mms', 'rcs', 'text', 'texts'])
const AS_CALL = new Set(['call', 'calls', 'dial', 'ring', 'voice', 'speak', 'anruf', 'anrufen', 'telefonat', 'voicebot', 'voicemail', 'whatsapp', 'fax'])
/** A text message goes out, and no call and no message of a chat program: those reach a landline too. */
export function sendsText(action: ActionNames): boolean {
  const { all } = wordsOfAction(action)
  return has(all, AS_TEXT) && !has(all, AS_CALL)
}

/** In the name of an action, and not in its title: "Write the text of the letter" is a sentence. */
const IS_SMS = new Set(['sms', 'mms', 'rcs'])
const IS_MAIL = new Set(['email', 'emails', 'mail', 'mails', 'letter', 'letters', 'brief', 'briefe', 'courriel', 'correo'])
/** What its name alone says that goes out. Its input can say no more than the number of a customer, and the system behind it knows the address. */
export function saysItSends(action: ActionNames): 'text' | 'email' | null {
  const { does } = wordsOfAction(action)
  if (has(does, ONLY_KEEPS) || has(does, AS_CALL)) return null
  return has(does, IS_SMS) ? 'text' : has(does, IS_MAIL) ? 'email' : null
}

const SPEAKS = new Set([...AS_CALL].filter((word) => word !== 'whatsapp' && word !== 'fax'))
const WRITES = new Set([...AS_TEXT, 'whatsapp', 'viber', 'imessage', 'message', 'messages', 'messaging', 'nachricht', 'nachrichten'])
/** Whether a telephone rings until somebody answers it, or shows something to read. Null: the names of the action do not say it. */
export function wayTo(action: ActionNames): 'call' | 'text' | null {
  const { does, all } = wordsOfAction(action)
  for (const words of [does, all]) {
    const [speaks, writes] = [has(words, SPEAKS), has(words, WRITES)]
    if (speaks !== writes) return speaks ? 'call' : 'text'
  }
  return null
}

/** `+49 (0)170 1234567`, `0049 170 1234567` and `whatsapp:+491701234567` are one telephone. */
function bare(value: string): string {
  const phone = phoneIn(value)
  return phone === null ? value.trim().toLowerCase() : (phone.digits ?? value.replace(/\D/g, ''))
}

/**
 * Every value that can be a telephone number, whatever it is for. `isNamed`: only those whose field says so, and those that say their country with a `+`: an
 * answer holds numbers of orders too, and nobody knows yet what becomes of them.
 */
export function phonesAt(value: Json | undefined, { isNamed = false }: { isNamed?: boolean } = {}): Array<{ path: string; written: string }> {
  return value === undefined ? [] : [...leaves(value)].flatMap(({ path, at, value: one }) => {
    const phone = phoneIn(one)
    return phone !== null && (!isNamed || one.trim().startsWith('+') || has(path.flatMap(wordsOf), IS_PHONE)) ? [{ path: at, written: one.trim() }] : []
  })
}
/** In the middle of a text, those that say their country. */
export const phonesInText = (text: string): string[] => (text.match(/(?<![\p{L}\p{N}+])(?:\+|00)[1-9](?:[ \u00a0().\/-]{0,2}\d){6,16}(?!\d)/gu) ?? [])
/** Whether anything in a package can make a telephone ring, or send it a text. */
export const reachesPhones = ({ actions, connections }: Pick<AgentPackage, 'actions' | 'connections'>): boolean =>
  Object.entries(actions).some(([id, { title, connection, call, input }]) => ['phone', 'maybe'].includes(mayReach({ id, title, connection, app: connections?.connections[connection]?.app, operation: call }, input) ?? ''))

/** Who has written something that came in: `from` in what a service for text messages sends, and the chat of a person. */
const WROTE = new Set(['from', 'sender', 'von', 'absender', 'author', 'chat'])
export function writersIn(value: Json): Set<string> {
  const found = new Set<string>()
  for (const { path, value: one } of leaves(value)) if (has(path.flatMap(wordsOf), WROTE) && one.length <= 100) found.add(bare(one))
  return found
}

/** The fields of a schema, down to the last ones. */
type Shape = { type?: string; format?: string; properties?: Readonly<Record<string, Shape>>; items?: Shape }
function* fieldsOf(shape: Shape, path: readonly string[] = []): Generator<{ path: readonly string[]; shape: Shape }> {
  if (shape.properties) for (const [name, one] of Object.entries(shape.properties)) yield* fieldsOf(one, [...path, name])
  else if (shape.items) yield* fieldsOf(shape.items, path)
  else yield { path, shape }
}

/**
 * What can be said of an action before it is ever done, for the page on which an administrator lets it out of the rule. `maybe`: it has a field that says who
 * gets it, and its value alone says whether that is a telephone.
 */
export function mayReach(action: ActionNames, input: Shape): 'phone' | 'chat' | 'maybe' | 'email' | null {
  if (action.app !== undefined && Object.hasOwn(CHATS, action.app)) return CHATS[action.app]!.actions.has(String(action.operation.action)) ? 'chat' : null
  const { does, all } = wordsOfAction(action)
  if (has(does, ONLY_KEEPS)) return null
  const byPhone = has(all, BY_PHONE)
  const fields = [...fieldsOf(input)].filter(({ shape }) => shape.type === 'string' || shape.type === 'integer')
  const isByEmail = fields.some(({ path, shape }) => shape.format === 'email' || path.flatMap(wordsOf).some((word) => /^e?mails?$/.test(word)))
  const getsIts = fields.some(({ path }) => meantIn(path, { byPhone: false, tells: false }) === 'gets_it')
  const meant = fields.filter(({ shape }) => shape.format !== 'email').flatMap(({ path }) => meantIn(path, { byPhone, tells: has(all, TELLS) && !isByEmail }) ?? [])
  if (meant.length === 0) return isByEmail && getsIts ? 'email' : null
  const isPhone = byPhone || meant.includes('phone') || fields.some(({ path }) => getsIt({ path, inList: false }) && has(path.flatMap(wordsOf), IS_PHONE))
  if (isPhone) return 'phone'
  if (isByEmail) return getsIts ? 'email' : null
  // the systems of the catalogue are known, and the others of them reach no telephone: `to` says there where an issue is moved
  return action.app === undefined ? 'maybe' : null
}
