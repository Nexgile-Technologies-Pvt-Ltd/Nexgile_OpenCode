/**
 * Intercom: its questions, the fields of the company, in whose name an answer goes out, and how a change of ours is found again.
 *
 * - The searches: https://developers.intercom.com/docs/references/rest-api/api.intercom.io/conversations/searchconversations
 * - The fields: https://developers.intercom.com/docs/references/rest-api/api.intercom.io/data-attributes/lisdataattributes
 * - Kinds of tickets: https://developers.intercom.com/docs/references/rest-api/api.intercom.io/ticket-types/listtickettypes
 *
 * Intercom knows no key against repeats. A message is known by its text and by being younger than the attempt, and a ticket by its kind, its title,
 * its text and the time that we gave it. When our account has written another message there since then, nobody can say. Its searches need some
 * minutes: until then "not found" is no answer.
 */
import { startOf } from '@nexgile/agent-spec/cut'
import { BadInput, ChangedThere } from '../calls/fill.ts'
import { asText } from '../calls/html.ts'
import type { Json, JsonObject } from '../json.ts'
import { fieldNameOf } from '../names.ts'
import { asHtml, attemptAt, CLOCKS_MS, filled, inAnswer, isNotThere, isSameText, isText, isTooEarly, squeezed, textOrNull } from './common.ts'
import { type FieldType, type KindName, noKind, type RecordField, type RecordKind, writtenFields } from './fields.ts'
import { type Answered, answersOf } from './answered.ts'
import type { AppFunction, FieldReader, FunctionParts, Prepare, PrepareParts } from './index.ts'
import { type Attachment, filed, load, withPictures } from './intercom-files.ts'
import { htmlIn, isOurs, wordsIn } from './texts/letter.ts'
import { filesOf, FIRST, listedOf, type WithFiles } from './ticket-files.ts'

type Asks = Pick<FunctionParts, 'ask'>
const isObject = (value: Json | undefined): value is JsonObject => typeof value === 'object' && value !== null && !Array.isArray(value)

/** The numbers of customers and companies have letters in them, all others only digits. */
function numberOf(value: Json | undefined, what: string, looks = /^\d{1,18}$/): string {
  if (typeof value !== 'string' || !looks.test(value)) throw new BadInput(`"${what}" has to be a number of Intercom.`)
  return value
}
const recordOf = (value: Json | undefined, what: string): string => numberOf(value, what, /^[0-9a-zA-Z]{1,40}$/)
const secondsOf = (time: string, what: string): number => {
  const at = Date.parse(time)
  if (Number.isNaN(at)) throw new BadInput(`"${what}" is no time.`)
  return Math.floor(at / 1000)
}

// ── Questions ───────────────────────────────────────────────────────────────

interface Filter extends JsonObject { field: string; operator: string; value: Json }
const is = (field: string, value: Json): Filter => ({ field, operator: '=', value })
/** Its documents say of ">" once that it takes the same second too, and once that it does not. A second earlier it does in any case. */
const since = (field: string, seconds: number): Filter => ({ field, operator: '>', value: seconds - 1 })
const MOST_FILTERS = 15
function all(filters: Filter[]): JsonObject {
  if (filters.length === 0) throw new BadInput('Say what to look for: nothing here narrows the search.')
  if (filters.length > MOST_FILTERS) throw new BadInput(`Intercom takes at most ${MOST_FILTERS} conditions at once. Look for fewer words.`)
  return { operator: 'AND', value: filters }
}
/** What both conversations and tickets have. */
const common = ({ customer, assignee, team, changedSince, madeSince }: JsonObject): Filter[] => [
  ...(isText(customer) ? [is('contact_ids', recordOf(customer, 'customer'))] : []),
  ...(isText(assignee) ? [is('admin_assignee_id', Number(numberOf(assignee, 'assignee')))] : []),
  ...(isText(team) ? [is('team_assignee_id', Number(numberOf(team, 'team')))] : []),
  ...(isText(changedSince) ? [since('updated_at', secondsOf(changedSince, 'changedSince'))] : []),
  ...(isText(madeSince) ? [since('created_at', secondsOf(madeSince, 'madeSince'))] : []),
]
const findConversations: Prepare = ({ input }) => {
  const { state, tag, words } = input
  // each word for itself: a whole sentence would find nothing
  const wanted = isText(words) ? [...new Set(words.match(/[\p{L}\p{N}]+/gu) ?? [])] : []
  if (isText(words) && wanted.length === 0) throw new BadInput('The words to look for have no letter and no digit.')
  return { query: all([...(isText(state) ? [is('state', state)] : []), ...(isText(tag) ? [is('tag_ids', numberOf(tag, 'tag'))] : []), ...common(input), ...wanted.map((word) => is('source.body', word))]) }
}
const findTickets: Prepare = ({ input }) => {
  const { type, state, title } = input
  return { query: all([...(isText(type) ? [is('ticket_type_id', Number(numberOf(type, 'type')))] : []), ...(isText(state) ? [is('state', state)] : []), ...(isText(title) ? [{ field: 'title', operator: '~', value: title.trim() }] : []), ...common(input)]) }
}
const findCustomers: Prepare = ({ input: { mail, name, phone, ourNumber } }) => ({
  query: all([
    ...(isText(mail) ? [is('email', mail.trim())] : []), ...(isText(name) ? [{ field: 'name', operator: '~', value: name.trim() }] : []), ...(isText(phone) ? [is('phone', phone.trim())] : []), ...(isText(ourNumber) ? [is('external_id', ourNumber.trim())] : []),
  ]),
})
const findCompanies: Prepare = ({ input: { name, ourNumber } }) =>
  ({ query: all([...(isText(name) ? [{ field: 'name', operator: '~', value: name.trim() }] : []), ...(isText(ourNumber) ? [is('company_id', ourNumber.trim())] : [])]) })

/** So long a search may need. Its documents say "a few minutes" of customers, and nothing of the others. */
const SEARCH_BEHIND_MS = 10 * 60_000
/** What came already is known by its name, so asking for some minutes twice costs nothing. */
const news = (field: 'created_at' | 'updated_at'): Prepare => ({ run }) => ({ query: all([since(field, secondsOf(run.since!, 'since') - SEARCH_BEHIND_MS / 1000)]) })

// ── Who writes, and what ───────────────────────────────────────────────────────────

/** Intercom wants to know in whose name something is done. Without another one, it is the colleague to whom the token belongs. */
async function adminOf({ input: { colleague }, ask }: Asks & { input: JsonObject }): Promise<string> {
  if (isText(colleague)) return numberOf(colleague, 'colleague')
  const { value } = await ask({ method: 'GET', path: '/me' })
  const { id } = value as JsonObject
  if (!isText(id)) throw new TypeError('The answer of Intercom does not say whose token this is.')
  return id
}
const byAdmin: Prepare = async (parts) => ({ admin: await adminOf(parts) })

/** `{{user.name|fallback:"there"}}`: Intercom fills such a gap in on its own pages, and nobody says that it does so here. The customer would read it as it stands. */
const GAP = /\{\{\s*[a-z_][.\w]*\s*(?:\|[^{}]*)?\}\}|<attribute\b[^<>]*>/i
function written(text: Json | undefined): string {
  if (!isText(text)) throw new BadInput('The text is empty.')
  const found = GAP.exec(text)
  if (found) throw new BadInput(`"${startOf(found[0], 80)}" stands in the text, and Intercom does not fill it in here. Put the right words in its place.`)
  return text
}

const assigned: Prepare = async (parts) => {
  const { to, type } = wantedAssignee(parts.input)
  return { to, type, admin: await adminOf(parts) }
}
function wantedAssignee({ assignee, team, nobody }: JsonObject): { to: string; type: 'admin' | 'team' } {
  if ([isText(assignee), isText(team), nobody === true].filter(Boolean).length !== 1) throw new BadInput('Say one of these: the number of a colleague, the number of a team, or that nobody has it.')
  return isText(team) ? { to: numberOf(team, 'team'), type: 'team' } : { to: nobody === true ? '0' : numberOf(assignee, 'assignee'), type: 'admin' }
}

// ── The company's fields ─────────────────────────────────────────────────────────

type Kind = 'contact' | 'company' | 'conversation'

interface Attribute {
  name: string
  label?: string
  description?: string | null
  data_type: string
  archived?: boolean
  custom?: boolean
  default?: boolean
  api_writable?: boolean
  required_to_create?: boolean
  options?: Array<string | { id: string; label: string; archived?: boolean }>
  input_options?: { list_items?: Array<{ id: string; name: string }> } | null
}
interface TicketType { id: string; name: string; category: string; archived?: boolean; ticket_type_attributes: { data: Attribute[] } }
const TYPES: Readonly<Record<string, FieldType>> = { string: 'text', integer: 'integer', float: 'decimal', decimal: 'decimal', boolean: 'boolean', date: 'date', datetime: 'date-time', list: 'choice' }

const listIn = <T>(value: Json | undefined): T[] => (value as unknown as { data: T[] }).data
const ticketTypes = async ({ ask }: Asks): Promise<TicketType[]> => listIn<TicketType>((await ask({ method: 'GET', path: '/ticket_types' })).value)

function fieldOf({ name, label = name, description, data_type: type, options, input_options: input, api_writable: mayWrite, required_to_create: isNeeded }: Attribute): RecordField {
  const safe = fieldNameOf(name)
  const names = options?.filter((one) => typeof one === 'string' || one.archived !== true).map((one) => (typeof one === 'string' ? one : one.label)) ?? input?.list_items?.map((one) => one.name)
  return {
    name: safe, ...(safe !== name && { key: name }), title: label, type: names ? 'choice' : Object.hasOwn(TYPES, type) ? TYPES[type]! : 'other',
    ...(names && { choices: names.filter(isText).map((one) => ({ value: one, title: one })) }),
    ...(isNeeded === true && { isNeeded: true as const }), ...(mayWrite === false && { isFixed: true as const }),
    ...(isText(description) && description !== label && { about: description }),
  }
}
const TITLES: Readonly<Record<Kind, string>> = { contact: 'Customer', company: 'Company', conversation: 'Conversation' }

export const FIELDS: FieldReader = {
  async kinds(parts) {
    const types = await ticketTypes(parts)
    return [...Object.entries(TITLES).map(([kind, title]): KindName => ({ kind, title })), ...types.filter(({ archived }) => archived !== true).map(({ id, name }): KindName => ({ kind: id, title: name }))]
  },
  async of(kind, parts) {
    if (/^\d{1,18}$/.test(kind)) {
      const type = (await ticketTypes(parts)).find(({ id }) => id === kind)
      if (!type) throw noKind('Intercom', kind)
      // the title and the text have fields of their own in every action
      return { kind, title: type.name, fields: type.ticket_type_attributes.data.filter((one) => one.archived !== true && one.default !== true).map(fieldOf) }
    }
    if (!Object.hasOwn(TITLES, kind)) throw noKind('Intercom', kind)
    const { value } = kind === 'conversation' ? await parts.ask({ method: 'GET', path: '/conversations/attributes' }) : await parts.ask({ method: 'GET', path: '/data_attributes', query: { model: '${input.model}' } }, { model: kind })
    // what every record has, such as its mail address, is no field of the company: the actions name it themselves
    return { kind, title: TITLES[kind as Kind], fields: listIn<Attribute>(value).filter((one) => one.archived !== true && one.custom !== false).map(fieldOf) }
  },
}

/** The values as Intercom takes them. Its documents want seconds since 1970 for a day and a time. */
async function ownFields(kind: string, { input: { more }, fields }: PrepareParts, isNew: boolean): Promise<{ values: JsonObject; types: Map<string, FieldType> } | null> {
  const own = isObject(more) ? more : {}
  if (!isNew && Object.keys(own).length === 0) return null
  const there = await fields(kind, Object.keys(own))
  const types = new Map(there.fields.map(({ name, key = name, type }) => [key, type]))
  const values = Object.entries(writtenFields(there, own, { isNew })).map(([key, value]): [string, Json] => [key, value !== null && ['date', 'date-time'].includes(types.get(key)!) ? secondsOf(String(value), key) : value])
  return { values: Object.fromEntries(values), types }
}
const attributesOf = (own: { values: JsonObject } | null): JsonObject => (own && Object.keys(own.values).length > 0 ? { custom_attributes: own.values } : {})

/** Our names, and those of Intercom. */
const NAMES = {
  contact: { mail: 'email', name: 'name', phone: 'phone', ourNumber: 'external_id', owner: 'owner_id', language: 'language_override' },
  company: { name: 'name', website: 'website', industry: 'industry', plan: 'plan', employees: 'size', spendsMonthly: 'monthly_spend' },
  conversation: { title: 'title' },
} as const
const usual = (kind: Kind, input: JsonObject): JsonObject =>
  Object.fromEntries(Object.entries(NAMES[kind]).flatMap(([name, key]): Array<[string, Json]> => (input[name] === undefined ? [] : [[key, name === 'owner' && input[name] !== null ? numberOf(input[name], name) : input[name]!]])))
async function changed(kind: Kind, parts: PrepareParts): Promise<JsonObject> {
  const changes = { ...usual(kind, parts.input), ...attributesOf(await ownFields(kind, parts, false)) }
  if (Object.keys(changes).length === 0) throw new BadInput('Say what to change: the input has nothing beside the number.')
  return changes
}

const makeCompany: Prepare = async (parts) => {
  const { input: { ourNumber }, ask } = parts
  if (!isText(ourNumber)) throw new BadInput('"ourNumber" is empty. Intercom knows a company by the number that you give it.')
  const values = { ...usual('company', parts.input), ...attributesOf(await ownFields('company', parts, true)) }
  try {
    await ask({ method: 'GET', path: '/companies', query: { company_id: '${input.ourNumber}' } })
  } catch (error) {
    if (isNotThere(error)) return { values: { ...values, company_id: ourNumber.trim() } }
    throw error
  }
  // it would be changed, and nobody would hear of it
  throw new BadInput(`Intercom has a company with the number ${ourNumber.trim()} already. Change that one.`)
}

// ── Tickets ──────────────────────────────────────────────────────────────────

const [TITLE, TEXT] = ['_default_title_', '_default_description_']
interface Ticket { id: string; created_at: number; ticket_attributes: JsonObject; ticket_type: TicketType; contacts: { contacts: Array<{ id: string; email: string | null }> }; open: boolean; ticket_state: { id: string }; admin_assignee_id: number; team_assignee_id: number }

/** A choice of a ticket is written with its id. */
async function ticketFields(type: string, parts: PrepareParts, isNew: boolean): Promise<JsonObject> {
  const own = await ownFields(type, parts, isNew)
  if (!own || ![...own.types].some(([key, kind]) => kind === 'choice' && isText(own.values[key]))) return own?.values ?? {}
  const there = (await ticketTypes(parts)).find(({ id }) => id === type)!.ticket_type_attributes.data
  return Object.fromEntries(Object.entries(own.values).map(([key, value]) => [key, there.find(({ name }) => name === key)?.input_options?.list_items?.find(({ name }) => name === value)?.id ?? value]))
}
/** A ticket takes the time when it was made from us. So one with the same title from another run is not taken for this one, unless both began in the same second. */
const startedAt = (run: FunctionParts['run']): number => Math.floor(Date.parse(attemptAt(run)) / 1000)
const makeTicket: Prepare = async (parts) => {
  const { type, title, text, customer, customerMail, assignee, team } = parts.input
  if (isText(customer) && isText(customerMail)) throw new BadInput('Name the customer once: by the number or by the mail address.')
  if (isText(customerMail) && !/^[^\s@<>]+@[^\s@<>]+$/.test(customerMail.trim())) throw new BadInput('"customerMail" is no mail address.')
  const to = { ...(isText(assignee) && { admin_assignee_id: numberOf(assignee, 'assignee') }), ...(isText(team) && { team_assignee_id: numberOf(team, 'team') }) }
  return {
    type: numberOf(type, 'type'), at: startedAt(parts.run), attributes: { [TITLE]: title!, ...(isText(text) && { [TEXT]: text }), ...(await ticketFields(numberOf(type, 'type'), parts, true)) },
    ...(isText(customer) && { contacts: [{ id: recordOf(customer, 'customer') }] }), ...(isText(customerMail) && { contacts: [{ email: customerMail.trim() }] }), ...(Object.keys(to).length > 0 && { to }),
  }
}
/** The fields of another kind have the same names at times, and mean something else. */
function isOfKind({ ticket_type: { id, name } }: Ticket, type: Json | undefined): void {
  if (inAnswer(id, 'the kind of the ticket') !== type) throw new BadInput(`This ticket is of the kind ${id}${filled` ("${name}")` ?? ''}, and not of the kind ${String(type)}.`)
}
async function changedTicket(parts: PrepareParts): Promise<JsonObject> {
  const { title, text, state, isOpen, assignee, team, more, type } = parts.input
  if (isText(assignee) && isText(team)) throw new BadInput('Intercom takes a colleague or a team in one change, not both.')
  if (isObject(more) && Object.keys(more).length > 0) isOfKind((await parts.ask({ method: 'GET', path: '/tickets/{ticket}' })).value as unknown as Ticket, type)
  const attributes = { ...(title !== undefined && { [TITLE]: title }), ...(text !== undefined && { [TEXT]: text }), ...(await ticketFields(numberOf(type, 'type'), parts, false)) }
  const changes = {
    ...(Object.keys(attributes).length > 0 && { ticket_attributes: attributes }), ...(isText(state) && { ticket_state_id: numberOf(state, 'state') }), ...(isOpen !== undefined && isOpen !== null && { open: isOpen }),
    ...(isText(assignee) && { assignee_id: numberOf(assignee, 'assignee') }), ...(isText(team) && { assignee_id: numberOf(team, 'team') }),
  }
  if (Object.keys(changes).length === 0) throw new BadInput('Say what to change: the input has nothing beside the number.')
  return changes
}

/** Intercom takes no condition with a change. So one that rests on what was read asks right before it whether the record is still the one of then. Its clock knows seconds only. */
async function asItWasRead(path: string, { ask, run }: PrepareParts): Promise<void> {
  if (!isText(run.version ?? undefined)) return
  const { value } = await ask({ method: 'GET', path })
  if (String((value as JsonObject).updated_at) !== run.version) throw new ChangedThere('Somebody has changed this record in Intercom since it was read. Read it again.')
}
const change = (kind: Kind): Prepare => async (parts) => {
  const changes = await changed(kind, parts)
  await asItWasRead(RECORDS[kind], parts)
  return { changes }
}
const changeTicket: Prepare = async (parts) => {
  const changes = { ...(await changedTicket(parts)), admin_id: Number(await adminOf(parts)) }
  await asItWasRead('/tickets/{ticket}', parts)
  return { changes }
}

export const PREPARE: Readonly<Record<string, Prepare>> = {
  'find-conversations': findConversations, 'find-tickets': findTickets, 'find-customers': findCustomers, 'find-companies': findCompanies, made: news('created_at'), changed: news('updated_at'),
  'by-admin': byAdmin, assigned,
  'make-ticket': makeTicket, 'change-ticket': changeTicket,
  'change-conversation': change('conversation'),
  // somebody who is known, and not a visitor without a name
  'make-customer': async (parts) => ({ values: { role: 'user', ...usual('contact', parts.input), ...attributesOf(await ownFields('contact', parts, true)) } }),
  'change-customer': change('contact'),
  'make-company': makeCompany, 'change-company': change('company'),
}

// ── Messages ───────────────────────────────────────────────────────────────────

interface Part { id: string; part_type: string; body: string | null; created_at: number; author: { type: string; id: string; name: string | null; is_ai_answer?: boolean }; attachments?: Attachment[] | null }
type Place = 'conversation' | 'ticket'
const PATHS: Readonly<Record<Place, string>> = { conversation: '/conversations/{conversation}', ticket: '/tickets/{ticket}' }
/** A colleague who opens a conversation again with a note has a part of a kind of its own. */
const isNote = ({ part_type: kind }: Part): boolean => kind.startsWith('note')
const partsIn = (place: Place, value: Json | undefined): Part[] =>
  place === 'ticket' ? (value as unknown as { ticket_parts: { ticket_parts: Part[] } }).ticket_parts.ticket_parts : (value as unknown as { conversation_parts: { conversation_parts: Part[] } }).conversation_parts.conversation_parts
const isOurText = (input: JsonObject) => ({ body }: Part): boolean => isOurs(input, asText(body ?? ''))

const say = (place: Place, isPrivate: boolean): AppFunction => async (parts) => {
  const { input, ask } = parts
  const text = written(input.text)
  const admin = await adminOf(parts)
  const { value } = await ask({ method: 'POST', path: `${PATHS[place]}/reply`, body: { message_type: isPrivate ? 'note' : 'comment', type: 'admin', admin_id: '${input.admin}', body: '${input.html}' } }, { ...input, admin, html: isPrivate ? htmlIn({ ...input, text }) : asHtml(wordsIn({ ...input, text })) })
  // a ticket answers with the message, a conversation with everything in it
  const made = place === 'ticket' ? (value as unknown as Part) : partsIn(place, value).findLast((one) => isNote(one) === isPrivate && isOurText({ ...input, text })(one))
  if (!made) throw new TypeError('The answer of Intercom does not have the message.')
  return { message: textOrNull(made.id) }
}
const after = (run: FunctionParts['run']): number => Date.parse(attemptAt(run)) - CLOCKS_MS
const said = (place: Place, isPrivate: boolean): AppFunction => async (parts) => {
  const { input, run, ask } = parts
  const from = after(run)
  // the last 500 messages come by themselves, and ours can only be among them
  const { value } = await ask({ method: 'GET', path: PATHS[place] })
  const young = partsIn(place, value).filter((one) => one.body !== null && one.author.type === 'admin' && isNote(one) === isPrivate && one.created_at * 1000 >= from)
  const ours = young.filter(isOurText(input))
  if (ours.length > 0) return { found: ours.map(({ id }) => ({ message: textOrNull(id) })) }
  if (young.length > 0) {
    const admin = await adminOf(parts)
    // the text may have been changed over there: once more could tell the customer the same thing twice
    if (young.some(({ author }) => author.id === admin)) throw new BadInput('The account has written something here since then, and it is not the same text. Somebody has to look there.')
  }
  return { found: [] }
}
/** What its bots write by themselves, such as "We are back at nine", answers nobody. What its own agent has answered does. */
const isAnswer = (one: Part): boolean => !isNote(one) && isText(one.body ?? undefined) && (['admin', 'team'].includes(one.author.type) || one.author.is_ai_answer === true)
const answeredSince = (place: Place): Answered => async (parts) => {
  const { value } = await parts.ask({ method: 'GET', path: PATHS[place] })
  const found = partsIn(place, value).filter(isAnswer)
  return answersOf(String(parts.input[place]), found.map(({ id, author, body, created_at: at }) => ({ message: String(id), by: isText(author.name ?? undefined) ? author.name : null, text: asText(body!), at: at * 1000 })), parts)
}
export const ANSWERED: Readonly<Record<string, Answered>> = { 'answered-since': answeredSince('conversation'), 'ticket-answered-since': answeredSince('ticket') }
const MOST_PARTS = 500
/** Somebody can send a file without a word. */
const isMessage = ({ body, attachments }: Part): boolean => isText(body ?? undefined) || (attachments ?? []).length > 0
const messagesOf = (parts: Part[]): JsonObject[] =>
  parts.filter(isMessage).map((one) => {
    const pictures = withPictures(one.body, one.attachments)
    const text = asText(one.body ?? '', { pictureOf: pictures.pictureOf })
    return {
      message: textOrNull(one.id), from: one.author.name ?? null, isFromCustomer: ['user', 'lead', 'contact'].includes(one.author.type), isPublic: !isNote(one), text, at: timeOf(one.created_at),
      files: listedOf(pictures).filter(({ isInline }) => isInline !== true).map(({ name, type, size }) => ({ name, ...(type !== null && { type }), ...(size !== null && { bytes: size }) })),
    }
  })
const timeOf = (seconds: number): string => new Date(seconds * 1000).toISOString().replace('.000Z', 'Z')
interface Conversation { created_at: number; source?: { body?: string | null; attachments?: Attachment[] | null } | null }
const conversationOf = async ({ ask, note }: Pick<FunctionParts, 'ask' | 'note'>): Promise<Conversation & JsonObject> => {
  const { value } = await ask({ method: 'GET', path: '/conversations/{conversation}' })
  if (partsIn('conversation', value).length >= MOST_PARTS) note(`Intercom gives only the last ${MOST_PARTS} messages of a conversation. Older ones are missing.`)
  return value as unknown as Conversation & JsonObject
}
const readConversation: AppFunction = async (parts) => {
  const value = await conversationOf(parts)
  const { body, attachments } = value.source ?? {}
  return { ...(value as JsonObject), ...(typeof body === 'string' && { said: asText(body, { pictureOf: withPictures(body, attachments).pictureOf }) }), messages: messagesOf(partsIn('conversation', value)) }
}
const filesAt = (parts: Part[]): WithFiles[] => parts.filter(isMessage).map((one) => ({ message: String(inAnswer(one.id, 'the number of a message')), at: timeOf(one.created_at), ...filed(one.body, one.attachments) }))
/** A conversation begins with a message of its own. */
const filesOfConversation = filesOf(async (parts) => {
  const value = await conversationOf(parts)
  return [{ message: FIRST, at: timeOf(value.created_at), ...filed(value.source?.body, value.source?.attachments) }, ...filesAt(partsIn('conversation', value))]
}, load)
/** A field of a ticket can take files: `data_type: files`. */
const isFile = (value: Json | undefined): value is Json & JsonObject => isObject(value) && value.type === 'upload'
/** A ticket begins with its form, and the files of it stand in its fields. */
const filesOfTicket = filesOf(async ({ ask }) => {
  const { value } = await ask({ method: 'GET', path: '/tickets/{ticket}' })
  const { created_at: at, ticket_attributes: { [TEXT]: text, ...fields } } = value as unknown as Ticket
  const given = Object.values(fields).flatMap((one) => (Array.isArray(one) ? one : [one])).filter(isFile)
  return [{ message: FIRST, at: timeOf(at), ...filed(typeof text === 'string' ? text : null, given as Attachment[]) }, ...filesAt(partsIn('ticket', value))]
}, load)
/** Its documents do not say whether a choice comes back with its name or with its id. */
const readTicket: AppFunction = async ({ input, ask }) => {
  const { value } = await ask({ method: 'GET', path: '/tickets/{ticket}' })
  isOfKind(value as unknown as Ticket, input.type)
  const { ticket_attributes: there, ticket_type: type } = value as unknown as Ticket
  const names = new Map(type.ticket_type_attributes.data.flatMap(({ input_options: input }) => (input?.list_items ?? []).map(({ id, name }): [Json, Json] => [id, name])))
  return { ...(value as JsonObject), ticket_attributes: Object.fromEntries(Object.entries(there).map(([key, one]) => [key, names.get(one) ?? one])), messages: messagesOf(partsIn('ticket', value)) }
}

// ── What is found again ───────────────────────────────────────────────────────────

const notYet = (what: string): BadInput => new BadInput(`Intercom needs some minutes until its search knows a new ${what}. Nobody can say yet whether it was made.`)
/** Its documents do not say whether the title and the text of a ticket come back as HTML. */
const isWritten = (there: Json | undefined, wanted: Json | undefined): boolean => [asked(there), asText(asked(there))].some((one) => squeezed(one) === squeezed(asked(wanted)))
const PAGE = 150
const madeTicket: AppFunction = async (parts) => {
  const { input, run, ask } = parts
  const at = startedAt(run)
  const { value } = await ask({ method: 'POST', path: '/tickets/search', body: { query: '${input.query}', pagination: { per_page: PAGE } } }, { query: all([is('ticket_type_id', Number(input.type)), since('created_at', at), { field: 'created_at', operator: '<', value: at + 2 }]) })
  const found = (value as unknown as { tickets: Ticket[] }).tickets.filter(({ created_at: made, ticket_attributes: is }) => made === at && isWritten(is[TITLE], input.title) && isWritten(is[TEXT], input.text))
  if (found.length === 0 && isTooEarly(parts, SEARCH_BEHIND_MS)) throw notYet('ticket')
  return { found: found as unknown as Json }
}
interface Made { id: string; created_at: number }
const isYoung = (run: FunctionParts['run']) => ({ created_at: at }: Made): boolean => at * 1000 >= after(run)
/** One that was there before is none of ours, and Intercom refuses a second one with the same address. */
const madeCustomer: AppFunction = async (parts) => {
  const { input: { ourNumber, mail }, run, ask } = parts
  if (isText(ourNumber)) return { found: (await thereOrNot(() => ask({ method: 'GET', path: '/contacts/find_by_external_id/{ourNumber}' }))).filter(isYoung(run)) as unknown as Json }
  const { value } = await ask({ method: 'POST', path: '/contacts/search', body: { query: '${input.query}' } }, { query: all([is('email', String(mail).trim())]) })
  const found = listIn<Made>(value).filter(isYoung(run))
  if (found.length === 0 && isTooEarly(parts, SEARCH_BEHIND_MS)) throw notYet('customer')
  return { found: found as unknown as Json }
}
const madeCompany: AppFunction = async ({ run, ask }) =>
  ({ found: (await thereOrNot(() => ask({ method: 'GET', path: '/companies', query: { company_id: '${input.ourNumber}' } }))).filter(isYoung(run)) as unknown as Json })
async function thereOrNot(look: () => Promise<{ value: Json | undefined }>): Promise<Made[]> {
  try {
    return [(await look()).value as unknown as Made]
  } catch (error) {
    if (isNotThere(error)) return []
    throw error
  }
}

const asked = (value: Json | undefined): string => (value === null || value === undefined ? '' : String(value))
const RECORDS: Readonly<Record<Kind, string>> = { contact: '/contacts/{customer}', company: '/companies/{company}', conversation: '/conversations/{conversation}' }
/** Whether a record stands as the change wants it. Then it was made, and once more would change nothing. */
const stands = (kind: Kind): AppFunction => async (parts) => {
  const { custom_attributes: own = {}, ...wanted } = await changed(kind, parts)
  const { value } = await parts.ask({ method: 'GET', path: RECORDS[kind], ...(kind === 'contact' && { query: { escape_identity: 'false' } }) })
  const there = value as JsonObject
  const types = Object.keys(own as JsonObject).length > 0 ? new Map((await parts.fields(kind)).fields.map(({ name, key = name, type }) => [key, type])) : new Map<string, FieldType>()
  const isUsual = ([key, one]: [string, Json]): boolean => {
    if (key === 'plan') return isSameText('text', asked(one), isObject(there.plan) ? there.plan.name : null)
    if (key === 'email') return isSameText('text', asked(one).toLowerCase(), there.email)
    // the name of a company comes with the signs of HTML
    return key === 'name' ? isWritten(there.name, one) : isSameText(key === 'size' || key === 'monthly_spend' ? 'integer' : 'text', asked(one), there[key])
  }
  const isOwn = ([key, one]: [string, Json]): boolean => {
    const type = types.get(key) ?? 'text'
    // a day is a number of seconds here
    return isSameText(type === 'date' || type === 'date-time' ? 'integer' : type, asked(one), isObject(there.custom_attributes) ? there.custom_attributes[key] : null)
  }
  return { found: Object.entries(wanted).every(isUsual) && Object.entries(own as JsonObject).every(isOwn) ? [there] : [] }
}
const ticketStands: AppFunction = async (parts) => {
  const { ticket_attributes: wanted = {}, ticket_state_id: state, open, assignee_id: to } = (await changedTicket(parts)) as { ticket_attributes?: JsonObject; ticket_state_id?: string; open?: boolean; assignee_id?: string }
  const { value } = await parts.ask({ method: 'GET', path: '/tickets/{ticket}' })
  const ticket = value as unknown as Ticket
  const attributes = ticket.ticket_type.ticket_type_attributes.data
  const isSame = (key: string, one: Json): boolean => {
    const [there, about] = [ticket.ticket_attributes[key], attributes.find(({ name }) => name === key)]
    if (key === TITLE || key === TEXT) return isWritten(there, one)
    const name = about?.input_options?.list_items?.find(({ id }) => id === one)?.name
    return isSameText(['integer', 'decimal', 'float', 'date', 'datetime'].includes(about?.data_type ?? '') ? 'decimal' : 'text', asked(one), there) || (name !== undefined && there === name)
  }
  const isThere = Object.entries(wanted).every(([key, one]) => isSame(key, one)) && (state === undefined || ticket.ticket_state.id === state) && (open === undefined || ticket.open === open) && (to === undefined || [ticket.admin_assignee_id, ticket.team_assignee_id].map(String).includes(to))
  return { found: isThere ? [{}] : [] }
}

interface Talk { state: string; admin_assignee_id: number; team_assignee_id: number; tags: { tags: Array<{ id: string }> } }
const talkIs = (test: (talk: Talk, input: JsonObject) => boolean): AppFunction => async ({ input, ask }) => {
  const { value } = await ask({ method: 'GET', path: '/conversations/{conversation}' })
  return { found: test(value as unknown as Talk, input) ? [{}] : [] }
}
const isAssigned = ({ admin_assignee_id: admin, team_assignee_id: team }: Talk, input: JsonObject): boolean => {
  const { to, type } = wantedAssignee(input)
  return to === '0' ? admin === 0 && team === 0 : String(type === 'team' ? team : admin) === to
}
const belongs = (wanted: boolean): AppFunction => async ({ input, ask }) => {
  const { value } = await ask({ method: 'GET', path: RECORDS.contact })
  const { companies } = value as unknown as { companies: { data: Array<{ id: string }>; has_more?: boolean } }
  const isThere = companies.data.some(({ id }) => id === input.company)
  if (!isThere && companies.has_more === true) throw new BadInput('The customer belongs to many companies, and Intercom does not list all of them here.')
  return { found: isThere === wanted ? [{}] : [] }
}
const isGone = (path: string): AppFunction => async (parts) => {
  if ((await thereOrNot(() => parts.ask({ method: 'GET', path }))).length === 0) return { found: [{}] }
  // it says yes first and deletes afterwards
  if (isTooEarly(parts, SEARCH_BEHIND_MS)) throw new BadInput('It is still there. Intercom may need some minutes until it has deleted it.')
  return { found: [] }
}

// ── What people read ────────────────────────────────────────────────────────────

const MOST_MACROS = 1_000
const preparedAnswers: AppFunction = async ({ input: { words }, ask, note }) => {
  const answers: JsonObject[] = []
  let cursor: string | null = null
  do {
    const { value }: { value: Json | undefined } = await ask({ method: 'GET', path: '/macros', query: { per_page: PAGE, ...(cursor !== null && { starting_after: '${input.cursor}' }) } }, { cursor })
    const next = ((value as JsonObject).pages as { next?: { starting_after?: string } | null } | undefined)?.next?.starting_after ?? null
    answers.push(...listIn<JsonObject>(value))
    if (next === cursor) break
    cursor = next
  } while (cursor !== null && answers.length < MOST_MACROS)
  if (cursor !== null) note(`Only the ${answers.length} prepared answers that were changed last were read.`)
  const wanted = isText(words) ? squeezed(words).toLowerCase().split(' ') : []
  return { answers: answers.filter(({ name, body_text: text }) => wanted.every((word) => `${String(name)}\n${String(text)}`.toLowerCase().includes(word))) }
}
const MOST_ARTICLES = 50
const articles: AppFunction = async ({ ask, note }) => {
  const { value } = await ask({ method: 'GET', path: '/articles/search', query: { phrase: '${input.words}', state: 'all', per_page: MOST_ARTICLES } })
  const { data, total_count: count } = value as unknown as { data: { articles?: Json[] }; total_count: number }
  if (count > MOST_ARTICLES) note(`Only the first ${MOST_ARTICLES} of ${count} articles were read.`)
  // without an article it is an empty list in place of the object
  return { articles: data.articles ?? [] }
}

export const RUN: Readonly<Record<string, AppFunction>> = {
  'read-conversation': readConversation, 'read-files': filesOfConversation, 'read-ticket': readTicket, 'read-ticket-files': filesOfTicket, 'find-prepared-answers': preparedAnswers, 'find-articles': articles,
  'answer-customer': say('conversation', false), 'write-note': say('conversation', true), 'answer-ticket': say('ticket', false), 'write-note-to-ticket': say('ticket', true),
  answered: said('conversation', false), noted: said('conversation', true), 'ticket-answered': said('ticket', false), 'ticket-noted': said('ticket', true),
  'made-ticket': madeTicket, 'made-customer': madeCustomer, 'made-company': madeCompany,
  'changed-ticket': ticketStands, 'changed-conversation': stands('conversation'), 'changed-customer': stands('contact'), 'changed-company': stands('company'),
  closed: talkIs(({ state }) => state === 'closed'), opened: talkIs(({ state }) => state === 'open'), 'is-assigned': talkIs(isAssigned),
  tagged: talkIs(({ tags: { tags } }, { tag }) => tags.some(({ id }) => id === tag)), untagged: talkIs(({ tags: { tags } }, { tag }) => !tags.some(({ id }) => id === tag)),
  'belongs-to-company': belongs(true), 'left-company': belongs(false),
  'deleted-ticket': isGone('/tickets/{ticket}'), 'deleted-customer': isGone('/contacts/{customer}'), 'deleted-company': isGone('/companies/{company}'),
}
