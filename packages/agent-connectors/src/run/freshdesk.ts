/**
 * Freshdesk: its search language, the fields of the company, and how a change of ours is found again.
 *
 * - The search: https://developers.freshdesk.com/api/#filter_tickets
 * - The fields: https://developers.freshdesk.com/api/#list_all_ticket_fields
 * - Prepared answers: https://developers.freshdesk.com/api/#get_details_of_canned_responses_in_folders
 *
 * Freshdesk knows no key against repeats. A new ticket gets our number in a field that the company makes for it. A customer has their mail address
 * once and a company its name once, so Freshdesk itself refuses a second one. An answer or a note has no place for a number: it is known by its
 * text and by being younger than the attempt, and when our account has written anything else there since then, nobody can say.
 */
import { startOf } from '@nexgile/agent-spec/cut'
import { BadInput, ChangedThere } from '../calls/fill.ts'
import type { Json, JsonObject } from '../json.ts'
import { fieldNameOf } from '../names.ts'
import { attemptAt, CLOCKS_MS, inAnswer, isNotThere, isSameText, isText, squeezed } from './common.ts'
import { type FieldType, noKind, type RecordField, writtenFields } from './fields.ts'
import { type Answered, answersOf } from './answered.ts'
import { type Attachment, filesAt, load, readTicket, withPictures } from './freshdesk-files.ts'
import type { AppFunction, FieldReader, FunctionParts, Prepare, PrepareParts } from './index.ts'
import { htmlIn, isOurs } from './texts/letter.ts'
import { apartBy, saidIn } from './texts/mail.ts'
import { filesOf } from './ticket-files.ts'

/** The field of a ticket with the number of the attempt. An administrator makes it once, as a single line of text that is called "nexgile_attempt". */
export const FRESHDESK_MARK = 'cf_nexgile_attempt'

/** Our own number of a record. A name or a path would ask for something else. */
function numberOf(value: Json | undefined, what: string): number {
  if (typeof value !== 'string' || !/^\d{1,15}$/.test(value)) throw new BadInput(`"${what}" has to be a number of Freshdesk, with digits only.`)
  return Number(value)
}
/** `open` came as "2" already. What is no number then is a word that nobody knows. */
function statusOf(value: Json): number {
  if (typeof value !== 'string' || !/^\d{1,15}$/.test(value)) throw new BadInput('"status" has to be open, pending, solved, closed, or the number of a status that your company has made.')
  return Number(value)
}

// ── A question ──────────────────────────────────────────────────────────────

/** Its documents name no way to write a quote inside of a text. */
function quoted(value: string, what: string): string {
  if (/['"\\]/.test(value)) throw new BadInput(`Freshdesk cannot look for a "${what}" with a quote or a backslash in it.`)
  return `'${value.trim()}'`
}
const DAY = /^\d{4}-\d\d-\d\d$/
function day(value: string, what: string): string {
  if (!DAY.test(value) || Number.isNaN(Date.parse(value))) throw new BadInput(`"${what}" has to be a day, such as "2027-03-31".`)
  return `'${value}'`
}
const MOST_SIGNS = 512
const WORDS: Readonly<Record<string, number>> = { open: 2, pending: 3, solved: 4, closed: 5 }

const findTickets: Prepare = ({ input: { status, priority, kind, tag, assignee, group, changedSince, madeSince } }) => {
  // the words of a list stay ours, only those of one value come as signs
  const states = Array.isArray(status) ? status.map((one) => `status:${typeof one === 'string' && Object.hasOwn(WORDS, one) ? WORDS[one] : statusOf(one)}`) : []
  const parts = [
    ...(states.length > 0 ? [states.length === 1 ? states[0]! : `(${states.join(' OR ')})`] : []),
    ...(priority !== undefined && priority !== null ? [`priority:${String(priority)}`] : []),
    ...(isText(kind) ? [`type:${quoted(kind, 'kind')}`] : []),
    ...(isText(tag) ? [`tag:${quoted(tag, 'tag')}`] : []),
    ...(isText(assignee) ? [`agent_id:${numberOf(assignee, 'assignee')}`] : []),
    ...(isText(group) ? [`group_id:${numberOf(group, 'group')}`] : []),
    ...(isText(changedSince) ? [`updated_at:>${day(changedSince, 'changedSince')}`] : []),
    ...(isText(madeSince) ? [`created_at:>${day(madeSince, 'madeSince')}`] : []),
  ]
  if (parts.length === 0) throw new BadInput('Say what to look for: nothing here narrows the search.')
  const query = `"${parts.join(' AND ')}"`
  if (query.length > MOST_SIGNS) throw new BadInput(`Freshdesk takes a question of at most ${MOST_SIGNS} characters. Look for less at once.`)
  return { query }
}

/** Without a time, Freshdesk gives only tickets of the last 30 days, and does not say so. */
const ALWAYS = '2000-01-01T00:00:00Z'
const ticketsOfCustomer: Prepare = ({ input: { mail, customer, company, changedSince } }) => {
  if (![mail, customer, company].some(isText)) throw new BadInput('Give a mail address, the number of a customer or that of a company.')
  if (isText(changedSince) && Number.isNaN(Date.parse(changedSince))) throw new BadInput('"changedSince" is no time.')
  return {
    ...(isText(mail) && { mail: mail.trim() }), ...(isText(customer) && { customer: numberOf(customer, 'customer') }), ...(isText(company) && { company: numberOf(company, 'company') }),
    since: isText(changedSince) ? new Date(changedSince).toISOString().replace(/\.\d+Z$/, 'Z') : ALWAYS,
  }
}
const customers: Prepare = ({ input: { mail, phone, mobile, company } }) => {
  if (![mail, phone, mobile, company].some(isText)) throw new BadInput('Say what to look for: a mail address, a phone number or the number of a company.')
  return { ...(isText(mail) && { mail: mail.trim() }), ...(isText(phone) && { phone: phone.trim() }), ...(isText(mobile) && { mobile: mobile.trim() }), ...(isText(company) && { company: numberOf(company, 'company') }) }
}
const byName: Prepare = ({ input: { name } }) => {
  if (!isText(name) || !/[\p{L}\p{N}]/u.test(name)) throw new BadInput('The name to look for has no letter and no digit.')
  return { name: name.trim() }
}

// ── What is written ────────────────────────────────────────────────────────────

const isObject = (value: Json | undefined): value is JsonObject => typeof value === 'object' && value !== null && !Array.isArray(value)

/** Our names, and those of Freshdesk. */
const NAMES = {
  ticket: { subject: 'subject', status: 'status', priority: 'priority', kind: 'type', tags: 'tags', group: 'group_id', assignee: 'responder_id' },
  contact: { name: 'name', mail: 'email', phone: 'phone', mobile: 'mobile', jobTitle: 'job_title', company: 'company_id', language: 'language', about: 'description' },
  company: { name: 'name', domains: 'domains', about: 'description', note: 'note', industry: 'industry' },
} as const
type Kind = keyof typeof NAMES
const NUMBERS: readonly string[] = ['group_id', 'responder_id', 'company_id']

/** The company's fields as Freshdesk takes them: `{ cf_contract_level: "Gold" }`. */
async function ownFields(kind: Kind, { input: { more }, fields }: PrepareParts, isNew: boolean): Promise<JsonObject> {
  const own = isObject(more) ? more : {}
  // what a new record needs is asked for in any case. A change of the usual fields needs no list of the others
  if (!isNew && Object.keys(own).length === 0) return {}
  return writtenFields(await fields(kind, Object.keys(own)), own, { isNew, given: [FRESHDESK_MARK] })
}
async function changesOf(kind: Kind, parts: PrepareParts, isNew: boolean): Promise<JsonObject> {
  const { input } = parts
  const usual = Object.entries(NAMES[kind]).flatMap(([name, property]): Array<[string, Json]> => {
    const value = input[name]
    if (value === undefined) return []
    if (value === null) return [[property, null]]
    return [[property, property === 'status' ? statusOf(value) : NUMBERS.includes(property) ? numberOf(value, name) : value]]
  })
  const own = await ownFields(kind, parts, isNew)
  return { ...Object.fromEntries(usual), ...(Object.keys(own).length > 0 && { custom_fields: own }) }
}
const changed = async (kind: Kind, parts: PrepareParts): Promise<JsonObject> => {
  const changes = await changesOf(kind, parts, false)
  if (Object.keys(changes).length === 0) throw new BadInput('Say what to change: the input has nothing beside the number.')
  return changes
}

const makeTicket: Prepare = async (parts) => {
  const { input: { text, customer }, run, fields } = parts
  const kind = await fields('ticket', [FRESHDESK_MARK])
  if (!kind.fields.some(({ name }) => name === FRESHDESK_MARK)) throw new BadInput('Freshdesk has no ticket field "nexgile_attempt", or the account may not see it. An administrator of Freshdesk makes it once: docs/agents/customer-systems.md says how.')
  if (!isText(customer) || !/^[^\s@<>]+@[^\s@<>]+$/.test(customer.trim())) throw new BadInput('"customer" is no mail address.')
  const { status = 2, priority = 1, group_id: group, responder_id: assignee, custom_fields: own } = await changesOf('ticket', parts, true)
  return {
    customer: customer.trim(), html: htmlOf(parts.input), status, priority,
    ...(group !== undefined && { group }), ...(assignee !== undefined && { assignee }),
    fields: { ...(isObject(own) ? own : {}), [FRESHDESK_MARK]: run.attempt! },
  }
}

/** `{{ticket.agent.name}}`: Freshdesk fills such a word in on its own pages, and nobody says that it does so here. The customer would read it as it stands. */
const PLACE = /\{\{\s*(?:ticket|comment|agent|contact|company|helpdesk|portal|survey)\b[^{}]*\}\}/i
function written(text: Json | undefined): string {
  if (!isText(text)) throw new BadInput('The text is empty.')
  const found = PLACE.exec(text)
  if (found) throw new BadInput(`"${startOf(found[0], 80)}" stands in the text, and Freshdesk does not fill it in here. Put the right words in its place.`)
  return text
}

const htmlOf = (input: JsonObject): string => htmlIn({ ...input, text: written(input.text) })

/** Freshdesk takes no condition with a change. So one that rests on what was read asks right before it whether the record is still the one of then. Its clock knows seconds only. */
async function asItWasRead(kind: Kind, { ask, run }: PrepareParts): Promise<void> {
  if (!isText(run.version ?? undefined)) return
  const { value } = await ask({ method: 'GET', path: PATHS[kind] })
  if ((value as JsonObject).updated_at !== run.version) throw new ChangedThere('Somebody has changed this record in Freshdesk since it was read. Read it again.')
}
const change = (kind: Kind): Prepare => async (parts) => {
  const changes = await changed(kind, parts)
  await asItWasRead(kind, parts)
  return { changes }
}

export const PREPARE: Readonly<Record<string, Prepare>> = {
  'find-tickets': findTickets, 'find-tickets-of-customer': ticketsOfCustomer, 'find-customers': customers, 'by-name': byName,
  'make-ticket': makeTicket,
  message: ({ input }) => ({ html: htmlOf(input) }),
  'change-ticket': change('ticket'),
  'make-customer': async (parts) => ({ changes: await changesOf('contact', parts, true) }),
  'change-customer': change('contact'),
  'make-company': async (parts) => ({ changes: await changesOf('company', parts, true) }),
  'change-company': change('company'),
}

// ── What is found again ───────────────────────────────────────────────────────────

type Asks = Pick<FunctionParts, 'ask'>
const FULL = 100
/** The pages of a list that begins with the first entry, as long as `goesOn` says so. */
async function pagesOf<T>({ ask }: Asks, path: string, query: Record<string, Json>, most: number, goesOn: (page: T[]) => boolean = () => true): Promise<{ all: T[]; isWhole: boolean }> {
  const all: T[] = []
  for (let page = 1; page <= most; page++) {
    const { value } = await ask({ method: 'GET', path, query: { ...query, per_page: FULL, page } as never })
    if (!Array.isArray(value)) throw new TypeError('no list')
    all.push(...(value as T[]))
    if (value.length < FULL || !goesOn(value as T[])) return { all, isWhole: true }
  }
  return { all, isWhole: false }
}
const after = (run: FunctionParts['run']): number => Date.parse(attemptAt(run)) - CLOCKS_MS

interface Ticket { id: number; created_at: string; custom_fields?: JsonObject; deleted?: boolean }
/** Its search needs some minutes, and its list has a new ticket at once. After an hour the search knows it surely, and the list could be long. */
const SEARCH_BEHIND_MS = 60 * 60_000
const madeTicket: AppFunction = async (parts) => {
  const { run } = parts
  const isOurs = ({ custom_fields: own }: Ticket) => own?.[FRESHDESK_MARK] === run.attempt
  const { value } = await parts.ask({ method: 'GET', path: '/search/tickets', query: { query: '${input.query}' } }, { query: `"${FRESHDESK_MARK}:'${run.attempt!}'"` })
  const found = (value as unknown as { results: Ticket[] }).results.filter(isOurs)
  if (found.length > 0) return { found: found as unknown as Json }
  const from = after(run)
  const { all, isWhole } = await pagesOf<Ticket>(parts, '/tickets', { updated_since: new Date(from).toISOString().replace(/\.\d+Z$/, 'Z'), order_by: 'created_at', order_type: 'desc' }, 10, (page) => Date.parse(page.at(-1)!.created_at) >= from)
  const ours = all.filter(isOurs)
  const oldest = all.at(-1)
  if (ours.length === 0 && !isWhole && oldest && Date.parse(oldest.created_at) - from > SEARCH_BEHIND_MS) throw new BadInput('So many tickets came since then that nobody can say yet whether this one is among them.')
  return { found: ours as unknown as Json }
}

interface Message { id: number; body?: string | null; attachments?: Attachment[]; body_text: string | null; created_at: string; private: boolean; incoming: boolean; user_id: number | null; source?: number }
const said = (isPrivate: boolean): AppFunction => async (parts) => {
  const { input, run, ask } = parts
  const { all, isWhole } = await pagesOf<Message>(parts, '/tickets/{ticket}/conversations', {}, 20)
  const from = after(run)
  const since = all.filter((one) => one.private === isPrivate && !one.incoming && Date.parse(one.created_at) >= from)
  const [ours] = since.filter(({ body_text: there }) => isOurs(input, there ?? ''))
  if (ours) return { found: [ours] as unknown as Json }
  if (!isWhole) throw new BadInput('This ticket has too many messages to look through all of them.')
  if (since.length > 0) {
    const { value } = await ask({ method: 'GET', path: '/agents/me' })
    // the text may have been changed over there: once more could tell the customer the same thing twice
    if (since.some(({ user_id: by }) => by === (value as { id: number }).id)) throw new BadInput('The account has written something to this ticket since then, and it is not the same text. Somebody has to look there.')
  }
  return { found: [] }
}

/** A mail that was passed on to somebody else: https://developers.freshdesk.com/api/#conversations */
const PASSED_ON = 8
/** Who it was, when the account may see that. */
async function nameOfAgent({ ask }: Pick<PrepareParts, 'ask'>, id: number): Promise<string | null> {
  const { status, value } = await ask({ method: 'GET', path: '/agents/{agent}' }, { agent: id }, { takes: [403, 404] })
  const name = status >= 400 ? null : (value as { contact?: { name?: Json } } | undefined)?.contact?.name
  return isText(name ?? undefined) ? (name as string) : null
}
const answeredSince: Answered = async (parts) => {
  const from = Date.parse(parts.since)
  const { all, isWhole } = await pagesOf<Message>(parts, '/tickets/{ticket}/conversations', {}, 50)
  // the newest stand at the end, so of more than that nobody knows them
  if (!isWhole) throw new BadInput('This ticket has too many messages to look whether somebody has answered already.')
  const found = all.filter((one) => !one.private && !one.incoming && one.source !== PASSED_ON && Date.parse(one.created_at) > from)
  const answers = answersOf(String(parts.input.ticket), found.map((one) => ({ message: String(one.id), by: null, text: one.body_text ?? '', at: Date.parse(one.created_at) })), parts)
  const names = new Map<number, string | null>()
  for (const answer of answers.answers) {
    const who = found.find(({ id }) => String(id) === answer.message)!.user_id
    if (who === null) continue
    if (!names.has(who)) names.set(who, await nameOfAgent(parts, who))
    answer.by = names.get(who)!
  }
  return answers
}
export const ANSWERED: Readonly<Record<string, Answered>> = { 'answered-since': answeredSince }

async function conversationOf(parts: Pick<FunctionParts, 'ask' | 'note'>): Promise<Message[]> {
  const { all, isWhole } = await pagesOf<Message>(parts, '/tickets/{ticket}/conversations', {}, 50)
  if (!isWhole) parts.note('Only the first 5,000 messages of the ticket were read.')
  return all.sort((a, b) => Date.parse(a.created_at) - Date.parse(b.created_at))
}
const readConversation: AppFunction = async (parts) => {
  const all = await conversationOf(parts)
  return { messages: all.map((one) => ({ ...one, ...saidIn({ page: one.body ?? '', pictureOf: withPictures(one.body ?? '', one.attachments).pictureOf }, apartBy(parts)), body_text: one.body_text ?? '', isPublic: !one.private })) as unknown as Json }
}

const PATHS: Readonly<Record<Kind, string>> = { ticket: '/tickets/{ticket}', contact: '/contacts/{customer}', company: '/companies/{company}' }
const TYPE_OF: Readonly<Record<string, FieldType>> = { tags: 'choices', domains: 'choices', status: 'integer', priority: 'integer', group_id: 'integer', responder_id: 'integer', company_id: 'integer' }
const asText = (value: Json | undefined): string => (value === null || value === undefined ? '' : Array.isArray(value) ? value.map(String).join('\n') : String(value))

/** Whether a record stands as the change wants it. Then it was made, and once more would change nothing. */
const stands = (kind: Kind): AppFunction => async (parts) => {
  const { custom_fields: own, ...wanted } = await changed(kind, parts)
  const { value } = await parts.ask({ method: 'GET', path: PATHS[kind] })
  const there = value as JsonObject
  const custom = isObject(there.custom_fields) ? there.custom_fields : {}
  const types = isObject(own) ? new Map((await parts.fields(kind)).fields.map(({ name, key = name, type }) => [key, type])) : new Map<string, FieldType>()
  const isSame = (type: FieldType, asked: Json, found: Json | undefined) => isSameText(type, asText(asked), asText(found), '\n')
  const all = [...Object.entries(wanted).map(([name, one]) => isSame(TYPE_OF[name] ?? 'text', one, there[name])), ...(isObject(own) ? Object.entries(own).map(([name, one]) => isSame(types.get(name) ?? 'text', one, custom[name])) : [])]
  return { found: all.every(Boolean) ? [there] : [] }
}
/** Whether it lies among the deleted ones, or is gone altogether. */
const isDeleted = async (kind: Kind, { ask }: Asks): Promise<boolean> => {
  try {
    const { value } = await ask({ method: 'GET', path: PATHS[kind] })
    return (value as { deleted?: boolean }).deleted === true
  } catch (error) {
    if (isNotThere(error)) return true
    throw error
  }
}
const deleted = (kind: Kind): AppFunction => async (parts) => ({ found: (await isDeleted(kind, parts)) ? [{}] : [] })
const restored = (kind: Kind): AppFunction => async (parts) => ({ found: (await isDeleted(kind, parts)) ? [] : [{}] })

interface Made { id: number; name: string; created_at: string }
const isYoung = (run: FunctionParts['run']) => ({ created_at: at }: Made): boolean => Date.parse(at) >= after(run)
/** One that was there before is none of ours, and Freshdesk refuses a second one with this address or name. */
const madeCustomer: AppFunction = async ({ input, run, ask }) => {
  const { value } = await ask({ method: 'GET', path: '/contacts', query: { email: '${input.mail}' } }, { mail: String(input.mail).trim() })
  return { found: (value as unknown as Made[]).filter(isYoung(run)) as unknown as Json }
}
const madeCompany: AppFunction = async ({ input, run, ask }) => {
  const name = String(input.name)
  const { value } = await ask({ method: 'GET', path: '/companies/autocomplete', query: { name: '${input.name}' } }, { name })
  const same = (value as unknown as { companies: Array<{ id: number; name: string }> }).companies.find((one) => squeezed(one.name).toLowerCase() === squeezed(name).toLowerCase())
  if (!same) return { found: [] }
  const { value: company } = await ask({ method: 'GET', path: '/companies/{company}' }, { company: inAnswer(same.id, 'the number of the company') })
  return { found: [company as unknown as Made].filter(isYoung(run)) as unknown as Json }
}

// ── Prepared answers ────────────────────────────────────────────────────────────

const MOST_FOLDERS = 40
const preparedAnswers: AppFunction = async ({ input: { words }, ask, note }) => {
  const { value } = await ask({ method: 'GET', path: '/canned_response_folders' })
  const folders = value as unknown as Array<{ id: number; name: string; responses_count?: number }>
  const full = folders.filter(({ responses_count: count }) => count !== 0)
  if (full.length > MOST_FOLDERS) note(`Only the first ${MOST_FOLDERS} of ${full.length} folders with prepared answers were read.`)
  const wanted = isText(words) ? squeezed(words).toLowerCase().split(' ') : []
  const answers: JsonObject[] = []
  for (const { id, name: folder } of full.slice(0, MOST_FOLDERS)) {
    const { value: inside } = await ask({ method: 'GET', path: '/canned_response_folders/{folder}/responses' }, { folder: String(inAnswer(id, 'the number of a folder')) })
    for (const one of inside as unknown as Array<JsonObject & { title: string; content: string }>) {
      const text = `${one.title}\n${one.content}`.toLowerCase()
      if (wanted.every((word) => text.includes(word))) answers.push({ ...one, folder })
    }
  }
  return { answers }
}

export const RUN: Readonly<Record<string, AppFunction>> = {
  'read-ticket': readTicket, 'read-conversation': readConversation, 'read-files': filesOf(filesAt(conversationOf), load), 'find-prepared-answers': preparedAnswers,
  'made-ticket': madeTicket, answered: said(false), noted: said(true),
  'changed-ticket': stands('ticket'), 'changed-customer': stands('contact'), 'changed-company': stands('company'),
  'deleted-ticket': deleted('ticket'), 'restored-ticket': restored('ticket'), 'deleted-customer': deleted('contact'), 'restored-customer': restored('contact'), 'deleted-company': deleted('company'),
  'made-customer': madeCustomer, 'made-company': madeCompany,
}

// ── The fields of the company ────────────────────────────────────────────────────────

type Choices = Array<string | { value?: string; label?: string } | { [name: string]: Choices }> | { [name: string]: unknown }
interface Field {
  name: string
  label: string
  type: string
  default?: boolean
  description?: string | null
  required_for_agents?: boolean
  agents_can_edit?: boolean
  choices?: Choices
  nested_ticket_fields?: Array<{ name: string; label: string }>
}
const TYPES: Readonly<Record<string, FieldType>> = {
  custom_text: 'text', custom_paragraph: 'text', custom_url: 'text', custom_phone_number: 'text', custom_checkbox: 'boolean', custom_number: 'integer', custom_decimal: 'decimal', custom_date: 'date', custom_dropdown: 'choice', nested_field: 'choice',
}
const KINDS: Readonly<Record<Kind, readonly [string, string]>> = { ticket: ['Ticket', '/ticket_fields'], contact: ['Customer', '/contact_fields'], company: ['Company', '/company_fields'] }

/** The names of the choices, from every way in which Freshdesk writes them. Level 0: those of the field itself, 1: those behind each of them. */
function choicesAt(choices: Choices | undefined, level: number): string[] {
  if (choices === undefined || choices === null) return []
  const all = (Array.isArray(choices) ? choices : [choices]).flatMap((one): Array<[string, Choices]> =>
    typeof one === 'string' ? [[one, []]] : typeof (one as { value?: unknown }).value === 'string' ? [[(one as { value: string }).value, []]] : (Object.entries(one) as Array<[string, Choices]>))
  return level === 0 ? all.map(([name]) => name) : all.flatMap(([, behind]) => choicesAt(behind, level - 1))
}

export const FIELDS: FieldReader = {
  async of(kind, { ask }) {
    if (!Object.hasOwn(KINDS, kind)) throw noKind('Freshdesk', kind)
    const [title, path] = KINDS[kind as Kind]
    const { value } = await ask({ method: 'GET', path })
    // what every record has, such as its status, is no field of the company: the actions name it themselves
    const all = (value as unknown as Field[]).filter((one) => one.default !== true)
    // the usual ones are always there: without them nobody has told us anything
    if (all.length === (value as unknown as Field[]).length) throw new TypeError('no fields')
    return { kind, title, fields: all.flatMap((one) => [fieldOf(one, one, 0), ...(one.nested_ticket_fields ?? []).map((inner, index) => fieldOf(inner, one, index + 1))]) }
  },
}
function fieldOf({ name, label }: { name: string; label: string }, { type, choices, description, required_for_agents: isNeeded, agents_can_edit: mayEdit }: Field, level: number): RecordField {
  const [safe, known] = [fieldNameOf(name), Object.hasOwn(TYPES, type) ? TYPES[type]! : 'other']
  return {
    name: safe, ...(safe !== name && { key: name }), title: label, type: known,
    ...(known === 'choice' && { choices: [...new Set(choicesAt(choices, level))].map((one) => ({ value: one, title: one })) }),
    ...(type === 'custom_text' && { most: 255 }),
    ...(isNeeded === true && level === 0 && { isNeeded: true as const }),
    // our own number is written by the action alone
    ...((mayEdit === false || name === FRESHDESK_MARK) && { isFixed: true as const }),
    ...(typeof description === 'string' && description !== '' && description !== label && { about: description }),
  }
}
