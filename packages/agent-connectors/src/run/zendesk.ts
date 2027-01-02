/**
 * Zendesk: a question in the words of its search, numbers in place of texts, the fields that a company has added to its tickets, and what a
 * macro does.
 *
 * - The search: https://support.zendesk.com/hc/en-us/articles/4408886879258
 * - The fields: https://developer.zendesk.com/api-reference/ticketing/tickets/ticket_fields/
 * - A macro is never "run". Zendesk says how the ticket would look, and an update writes that:
 *   https://developer.zendesk.com/api-reference/ticketing/business-rules/macros/#show-changes-to-ticket
 */
import { BadInput } from '../calls/fill.ts'
import type { Json, JsonObject } from '../json.ts'
import { fieldNameOf } from '../names.ts'
import { type Answered, answersOf } from './answered.ts'
import { type FieldType, noKind, type RecordField, writtenFields } from './fields.ts'
import type { AppFunction, FieldReader, PrepareParts, Prepare } from './index.ts'
import { markdownForStrangers } from './texts/there.ts'
import { readConversation, readFiles } from './zendesk-talk.ts'

/** Its search takes at most 64 words. */
const MOST_WORDS = 50
/** Between quotes nothing is an operator and nothing a wildcard. Its search knows no way to write a quote, and reads none in a ticket. */
const quoted = (value: string): string => `"${value.replaceAll('"', ' ').trim()}"`
/** Quotes would find every address that begins in the same way, so an address stands there bare, and has to be one. */
function address(value: string): string {
  if (!/^[^\s"*:<>(),@]+@[^\s"*:<>(),@]+$/.test(value)) throw new BadInput('This is no mail address that Zendesk could look for.')
  return value
}
const isText = (value: Json | undefined): value is string => typeof value === 'string' && value.replaceAll('"', ' ').trim() !== ''

const question: Prepare = ({ input }) => {
  const { words, status, priority, customer, assignee, organisation, tag, changedSince, madeSince } = input
  const all = isText(words) ? words.replaceAll('"', ' ').trim().split(/\s+/) : []
  if (all.length > MOST_WORDS) throw new BadInput(`Zendesk looks for at most ${MOST_WORDS} words at once.`)
  const parts = [
    ...all.map(quoted),
    // one property twice means one or the other
    ...(Array.isArray(status) ? status.map((one) => `status:${String(one)}`) : []),
    ...(isText(priority) ? [`priority:${priority}`] : []),
    ...(isText(customer) ? [`requester:${address(customer)}`] : []),
    ...(isText(assignee) ? [`assignee:${address(assignee)}`] : []),
    ...(isText(organisation) ? [`organization:${quoted(organisation)}`] : []),
    ...(isText(tag) ? [`tags:${quoted(tag)}`] : []),
    ...(isText(changedSince) ? [`updated>=${changedSince}`] : []),
    ...(isText(madeSince) ? [`created>=${madeSince}`] : []),
  ]
  if (parts.length === 0) throw new BadInput('Say what to look for: nothing here narrows the search.')
  return { query: parts.join(' ') }
}

const person: Prepare = ({ input: { mail, name } }) => {
  if (!isText(mail) && !isText(name)) throw new BadInput('Give a mail address or a name.')
  return { query: [...(isText(mail) ? [`email:${address(mail)}`] : []), ...(isText(name) ? [`name:${quoted(name)}`] : [])].join(' ') }
}

/** `{ group: 98738 }` from the texts of the input. */
function numbers(input: JsonObject, names: readonly string[]): JsonObject {
  return Object.fromEntries(names.flatMap((name): Array<[string, Json]> => {
    const value = input[name]
    if (value === undefined || value === null) return []
    if (typeof value !== 'string' || !/^\d{1,15}$/.test(value)) throw new BadInput(`"${name}" has to be a number of Zendesk, with digits only.`)
    return [[name, Number(value)]]
  }))
}

/** As a ticket takes them: `[{ id: 27642, value: "745" }]`. */
async function ownFields({ input: { more }, fields }: PrepareParts, isNew: boolean): Promise<JsonObject> {
  if (typeof more !== 'object' || more === null || Array.isArray(more) || Object.keys(more).length === 0) return {}
  const kind = await fields('ticket', Object.keys(more))
  return { fields: Object.entries(writtenFields(kind, more, { isNew })).map(([id, value]) => ({ id: Number(id), value })) }
}

/** Zendesk reads the Markdown of an agent itself. What it does not know is written in words, and a link that shows another address says where it leads. */
const said = ({ input: { text } }: Pick<PrepareParts, 'input'>): JsonObject => (typeof text === 'string' ? { text: markdownForStrangers(text) } : {})

/** With the time of what was read, Zendesk refuses the change when somebody was faster. Without a time this word means nothing. */
const safely = ({ run }: Pick<PrepareParts, 'run'>): JsonObject => (typeof run.version === 'string' ? { isSafe: true } : {})

const newTicket: Prepare = async (parts) => {
  const { customer, customerName, isNote } = parts.input
  if (isText(customerName) && !isText(customer)) throw new BadInput('A name alone names no customer. Give the mail address too.')
  return {
    isPublic: isNote !== true,
    ...said(parts),
    ...(isText(customer) && { requester: { email: address(customer), ...(isText(customerName) && { name: customerName }) } }),
    ...numbers(parts.input, ['group', 'assignee']),
    ...(await ownFields(parts, true)),
  }
}

const changedTicket: Prepare = async (parts) => {
  const { ticket: _, ...changes } = parts.input
  if (Object.values(changes).every((value) => value === undefined || (typeof value === 'object' && value !== null && !Array.isArray(value) && Object.keys(value).length === 0))) throw new BadInput('Say what to change: the input has nothing beside the number of the ticket.')
  return { ...numbers(parts.input, ['group', 'assignee']), ...(await ownFields(parts, false)), ...safely(parts) }
}

/** What a macro can set, and what the ticket takes for it. */
const OF_MACRO = ['subject', 'status', 'custom_status_id', 'priority', 'type', 'tags', 'group_id', 'assignee_id', 'brand_id', 'ticket_form_id'] as const
/** These say only which ticket it is, or say the same once more. */
const SAYS_NOTHING = new Set(['id', 'url', 'fields', 'custom_fields', 'comment'])

/** `isForCustomer`: what somebody has allowed when they chose the action. The macro may have been changed since then, so its own word counts. */
const macro = (isForCustomer: boolean): Prepare => async (parts) => {
  const { value } = await parts.ask({ method: 'GET', path: '/tickets/{ticket}/macros/{macro}/apply' })
  const result = (value as { result?: { ticket?: JsonObject } } | undefined)?.result?.ticket
  if (typeof result !== 'object' || result === null) throw new BadInput('Zendesk does not say what this macro does.')
  const { comment, fields = result.custom_fields } = result
  const said = typeof comment === 'object' && comment !== null && !Array.isArray(comment) ? comment : {}
  const body = typeof said.body === 'string' && said.body.trim() !== '' ? said.body : null
  // without a word about it, a comment is public
  const isPublic = body !== null && said.public !== false
  if (isPublic && !isForCustomer) throw new BadInput('This macro writes to the customer. Use "answer-with-macro" for it, or another macro.')
  if (!isPublic && isForCustomer) throw new BadInput('This macro writes nothing to the customer. Use "use-macro" for it, or another macro.')
  const unknown = Object.keys(result).filter((name) => !SAYS_NOTHING.has(name) && !(OF_MACRO as readonly string[]).includes(name))
  if (unknown.length > 0) throw new BadInput(`This macro also changes ${unknown.map((name) => `"${name}"`).join(', ')}, which cannot be done from here. Somebody has to use it in Zendesk.`)
  const changes: JsonObject = {
    ...Object.fromEntries(OF_MACRO.flatMap((name) => (result[name] === undefined ? [] : [[name, result[name]]]))),
    ...(body !== null && { comment: { body, public: isPublic } }),
    ...(Array.isArray(fields) && fields.length > 0 && { custom_fields: fields }),
  }
  if (Object.keys(changes).length === 0) throw new BadInput('This macro changes nothing in this ticket.')
  return { ...changes, ...safely(parts) }
}

/** The export refuses a time that is less than a minute ago. What changed in this minute it leaves out: the next look has it. */
const EXPORT_BEHIND_S = 62
/** The export takes the time in seconds, and gives what has changed since. */
const since: Prepare = ({ run }) => {
  const [from, until] = [run.since!, run.until!].map((time) => Math.floor(Date.parse(time) / 1_000)) as [number, number]
  return { start: Math.min(from, until - EXPORT_BEHIND_S) }
}

export const PREPARE: Readonly<Record<string, Prepare>> = {
  question, person, since,
  safe: (parts) => ({ ...said(parts), ...safely(parts) }),
  'new-ticket': newTicket,
  'changed-ticket': changedTicket,
  'macro-inside': macro(false),
  'macro-answer': macro(true),
}

/** So many pages of a hundred, the newest first. */
const MOST_PAGES = 5
interface Comment { id: number; author_id: number; public: boolean; plain_body?: string; created_at: string; audit_id?: number; via?: { channel?: string | number } }
interface Audit { id: number; metadata?: { custom?: { nexgile_attempt?: string } } }
interface User { id: number; name?: string; role?: string }
type Asks = Pick<PrepareParts, 'ask'>
/** Of a list that begins with the newest: as far back as `from`. */
async function newestOf<One extends { created_at: string }>({ ask }: Asks, path: string, list: string, query: Record<string, string>, from: number): Promise<{ all: One[]; users: User[] }> {
  const [all, users]: [One[], User[]] = [[], []]
  for (let after: string | null = '', page = 0; after !== null && page < MOST_PAGES; page++) {
    const { value } = await ask({ method: 'GET', path, query: { ...query, sort: '-created_at', 'page[size]': 100, ...(after !== '' && { 'page[after]': after }) } })
    const { [list]: found, users: people = [], meta } = value as unknown as { [list: string]: One[] } & { users?: User[]; meta?: { has_more?: boolean; after_cursor?: string | null } }
    if (!Array.isArray(found)) throw new TypeError('no list')
    all.push(...found)
    users.push(...people)
    after = meta?.has_more === true && Date.parse(found.at(-1)?.created_at ?? '') > from ? (meta.after_cursor ?? null) : null
  }
  return { all, users }
}
/** A trigger and an automation write by themselves that something has come in. That answers nobody: https://developer.zendesk.com/documentation/ticketing/reference-guides/via-types/ */
const OF_A_RULE: ReadonlyArray<string | number | undefined> = ['rule', 8, 62]
/**
 * The comments that the customer sees: https://developer.zendesk.com/api-reference/ticketing/tickets/ticket_comments/#list-comments. Who is a colleague, the list of
 * the people beside them says. Without it, whoever has neither asked nor stands in copy is one. Our number stands in the audit of a comment.
 */
const answeredSince: Answered = async (parts) => {
  const from = Date.parse(parts.since)
  const { all, users } = await newestOf<Comment>(parts, '/tickets/{ticket}/comments', 'comments', { include: 'users' }, from)
  const those = all.filter((one) => one.public && Date.parse(one.created_at) > from && !OF_A_RULE.includes(one.via?.channel))
  const people = new Map(users.map((one) => [one.id, one]))
  let customers: number[] = []
  if (those.some(({ author_id: by }) => people.get(by)?.role === undefined)) {
    const { ticket } = (await parts.ask({ method: 'GET', path: '/tickets/{ticket}' })).value as unknown as { ticket: { requester_id: number; email_cc_ids?: number[] } }
    customers = [ticket.requester_id, ...(ticket.email_cc_ids ?? [])]
  }
  const isColleague = (by: number) => (people.get(by)?.role === undefined ? !customers.includes(by) : people.get(by)!.role !== 'end-user')
  const found = those.filter(({ author_id: by }) => isColleague(by))
  const marks = found.length === 0 || parts.ours.length === 0 ? [] : (await newestOf<Audit & { created_at: string }>(parts, '/tickets/{ticket}/audits', 'audits', {}, from)).all
  const markOf = new Map(marks.map(({ id, metadata }) => [id, metadata?.custom?.nexgile_attempt]))
  return answersOf(String(parts.input.ticket), found.map(({ id, author_id: by, plain_body: text = '', created_at: at, audit_id: audit }) => ({
    message: String(id), by: people.get(by)?.name ?? null, text, at: Date.parse(at), ...(audit !== undefined && markOf.get(audit) !== undefined && { mark: markOf.get(audit)! }),
  })), parts)
}
export const ANSWERED: Readonly<Record<string, Answered>> = { 'answered-since': answeredSince }
export const RUN: Readonly<Record<string, AppFunction>> = { 'read-conversation': readConversation, 'read-files': readFiles }

const TYPES: Readonly<Record<string, FieldType>> = { text: 'text', textarea: 'text', regexp: 'text', integer: 'integer', decimal: 'decimal', checkbox: 'boolean', date: 'date', tagger: 'choice', multiselect: 'choices', lookup: 'record', multi_lookup: 'other', partialcreditcard: 'other' }
interface TicketField {
  id: number
  type: string
  title: string
  active: boolean
  agent_can_edit?: boolean
  agent_description?: string | null
  description?: string | null
  custom_field_options?: Array<{ name: string; value: string }>
}

export const FIELDS: FieldReader = {
  async of(kind, { ask }) {
    if (kind !== 'ticket') throw noKind('Zendesk', kind)
    const all: RecordField[] = []
    for (let after: string | null = '', page = 0; after !== null && page < 50; page++) {
      const { value } = await ask({ method: 'GET', path: '/ticket_fields', query: { 'page[size]': 100, ...(after !== '' && { 'page[after]': after }) } })
      const { ticket_fields: found, meta } = value as unknown as { ticket_fields: TicketField[]; meta?: { has_more?: boolean; after_cursor?: string | null } }
      // what every ticket has, such as its status, is no field of the company: it has a type of its own
      for (const one of found) if (one.active && Object.hasOwn(TYPES, one.type)) all.push(fieldOf(one))
      after = meta?.has_more === true ? (meta.after_cursor ?? null) : null
    }
    return { kind, title: 'Ticket', fields: all }
  },
}

function fieldOf({ id, type, title, custom_field_options: options, agent_can_edit: mayEdit, agent_description: note, description }: TicketField): RecordField {
  const about = [note, description].find((one) => typeof one === 'string' && one !== '' && one !== title)
  return {
    name: fieldNameOf(id), key: String(id), title, type: TYPES[type]!,
    ...(options && { choices: options.map(({ name, value }) => ({ value, title: name })) }),
    ...(mayEdit === false && { isFixed: true as const }),
    ...(about && { about }),
  }
}
