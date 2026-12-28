/**
 * HubSpot: a question as its search takes it, the properties of a record, a note that is found again, and an answer in the conversation of a
 * ticket.
 *
 * - The search: https://developers.hubspot.com/docs/api-reference/latest/crm/search-the-crm
 * - The properties: https://developers.hubspot.com/docs/api-reference/latest/crm/properties/guide
 * - The conversations: https://developers.hubspot.com/docs/api-reference/latest/conversations/conversations/guide
 *
 * HubSpot knows no key against repeats. A new record gets our number in a property of which each value can be there once, and HubSpot itself
 * refuses a second one. A note can have no such property, so it is known by its time to the thousandth of a second, which is that of our
 * attempt. A message is known by its text and by being younger than the attempt.
 */
import { BadInput } from '../calls/fill.ts'
import type { Json, JsonObject } from '../json.ts'
import { fieldNameOf } from '../names.ts'
import { type FieldType, noKind, type RecordField, type RecordKind, seenFields, writtenFields } from './fields.ts'
import type { AppFunction, FieldReader, FunctionParts, Prepare } from './index.ts'

/** The property with the number of the attempt. An administrator makes it once for each kind of record. */
export const HUBSPOT_MARK = 'nexgile_attempt'
const CRM = '/crm/objects/2026-09'
const TALKS = '/conversations/conversations/2026-09/threads'

interface Kind {
  one: 'contact' | 'company' | 'deal' | 'ticket'
  /** As HubSpot calls it in an address. */
  many: string
  title: string
  /** Our names, and those of the properties. */
  fields: Readonly<Record<string, string>>
  changed: string
  /** The kinds that a new one can belong to, with the number of the association (https://developers.hubspot.com/docs/api-reference/latest/crm/associations/associate-records/guide). */
  belongsTo: Readonly<Record<string, number>>
  /** The number of the association from a note. */
  note: number
}
const KINDS: readonly Kind[] = [
  { one: 'contact', many: 'contacts', title: 'Contact', fields: { mail: 'email', firstName: 'firstname', lastName: 'lastname', phone: 'phone', jobTitle: 'jobtitle', stage: 'lifecyclestage', owner: 'hubspot_owner_id' }, changed: 'lastmodifieddate', belongsTo: { company: 1 }, note: 202 },
  { one: 'company', many: 'companies', title: 'Company', fields: { name: 'name', domain: 'domain', phone: 'phone', city: 'city', country: 'country', about: 'description', owner: 'hubspot_owner_id' }, changed: 'hs_lastmodifieddate', belongsTo: {}, note: 190 },
  { one: 'deal', many: 'deals', title: 'Deal', fields: { name: 'dealname', amount: 'amount', stage: 'dealstage', pipeline: 'pipeline', closesAt: 'closedate', about: 'description', owner: 'hubspot_owner_id' }, changed: 'hs_lastmodifieddate', belongsTo: { contact: 3, company: 5 }, note: 214 },
  { one: 'ticket', many: 'tickets', title: 'Ticket', fields: { subject: 'subject', text: 'content', stage: 'hs_pipeline_stage', pipeline: 'hs_pipeline', priority: 'hs_ticket_priority', owner: 'hubspot_owner_id' }, changed: 'hs_lastmodifieddate', belongsTo: { contact: 16, company: 26 }, note: 228 },
]

const isText = (value: Json | undefined): value is string => typeof value === 'string' && value.trim() !== ''
function time(value: string): string {
  const at = Date.parse(value)
  if (Number.isNaN(at)) throw new BadInput(`"${value.slice(0, 40)}" is no time.`)
  return String(at)
}
/** Our own number of a record. A name or a path would ask for something else. */
function numberOf(value: Json | undefined, what: string): string {
  if (typeof value !== 'string' || !/^\d{1,20}$/.test(value)) throw new BadInput(`"${what}" has to be a number of HubSpot, with digits only.`)
  return value
}

// ── A question ────────────────────────────────────────────────────────────────────────────────

const is = (propertyName: string, value: string): JsonObject => ({ propertyName, operator: 'EQ', value })
const since = (propertyName: string, at: string): JsonObject => ({ propertyName, operator: 'GTE', value: at })

/** The names of the properties that come back, those of the company that the package wants among them. */
async function names(kind: Kind, { own, fields }: FunctionParts): Promise<string[]> {
  const more = own.length === 0 ? [] : seenFields(await fields(kind.many, own), own).map(({ name, key = name }) => key)
  return [...new Set([...Object.values(kind.fields), ...more])]
}

const question = (kind: Kind): Prepare => async (parts) => {
  const { words, changedSince, madeSince, ...others } = parts.input
  const filters = Object.entries(others).filter((one): one is [string, string] => isText(one[1])).map(([name, value]) =>
    Object.hasOwn(kind.fields, name) ? is(kind.fields[name]!, value.trim()) : is(`associations.${name}`, numberOf(value, name)))
  if (isText(changedSince)) filters.push(since(kind.changed, time(changedSince)))
  if (isText(madeSince)) filters.push(since('createdate', time(madeSince)))
  if (!isText(words) && filters.length === 0) throw new BadInput('Say what to look for: nothing here narrows the search.')
  // HubSpot finds everything for them
  if (isText(words) && !/[\p{L}\p{N}]/u.test(words)) throw new BadInput('The words to look for have no letter and no digit.')
  return {
    ...(isText(words) && { words: words.trim() }), names: await names(kind, parts), sort: 'createdate',
    // more than six filters do not fit into one group, and two groups would mean one or the other
    ...(filters.length > 0 && { groups: [{ filters: atMostSix(filters) }] }),
  }
}
function atMostSix(filters: JsonObject[]): JsonObject[] {
  if (filters.length > 6) throw new BadInput('HubSpot takes at most six conditions beside the words at once.')
  return filters
}

/** Its search is some moments behind, so what is just before is asked for once more. What came already is known by its name. */
const SEARCH_BEHIND_MS = 2 * 60_000
const news = (kind: Kind, isChange: boolean): Prepare => async (parts) => {
  const sort = isChange ? kind.changed : 'createdate'
  const { stage, owner } = parts.input
  return {
    names: await names(kind, parts), sort,
    groups: [{ filters: [since(sort, String(Date.parse(parts.run.since!) - SEARCH_BEHIND_MS)), ...(isText(stage) ? [is(kind.fields.stage!, stage)] : []), ...(isText(owner) ? [is(kind.fields.owner!, owner)] : [])] }],
  }
}

// ── A record ──────────────────────────────────────────────────────────────────────────────────

/** The properties as HubSpot takes them: every value as a text, an empty one for nothing, and a ";" between two choices. */
async function properties(kind: Kind, { input, fields }: FunctionParts, isNew: boolean): Promise<JsonObject> {
  const { more } = input
  const own = typeof more === 'object' && more !== null && !Array.isArray(more) ? more : {}
  const usual = Object.fromEntries(Object.entries(kind.fields).flatMap(([name, property]): Array<[string, Json]> => (input[name] === undefined ? [] : [[property, input[name]]])))
  const twice = Object.keys(own).find((name) => Object.hasOwn(usual, name))
  if (twice !== undefined) throw new BadInput(`"${twice}" stands in the input twice.`)
  const values = { ...usual, ...own }
  const there = await fields(kind.many, [...Object.keys(own), ...(isNew ? [HUBSPOT_MARK] : [])])
  if (isNew && !there.fields.some(({ name }) => name === HUBSPOT_MARK)) throw new BadInput(`HubSpot has no property "${HUBSPOT_MARK}" for ${kind.many} with a value that is there once only. An administrator of HubSpot makes it: docs/agents/customer-systems.md says how.`)
  const written = writtenFields(there, values, { isNew })
  return Object.fromEntries(Object.entries(written).map(([name, value]) => [name, value === null ? '' : Array.isArray(value) ? value.join(';') : String(value)]))
}

const made = (kind: Kind): Prepare => async (parts) => {
  const { input, run } = parts
  const belongs = Object.entries(kind.belongsTo).filter(([name]) => isText(input[name])).map(([name, type]) => link(numberOf(input[name], name), type))
  const values = await properties(kind, parts, true)
  if (Object.keys(values).length === 0) throw new BadInput(`Say something about the ${kind.one}: the input is empty.`)
  return { properties: { ...values, [HUBSPOT_MARK]: run.attempt! }, ...(belongs.length > 0 && { associations: belongs }) }
}
const link = (id: string, associationTypeId: number): JsonObject => ({ to: { id }, types: [{ associationCategory: 'HUBSPOT_DEFINED', associationTypeId }] })

const changes = async (kind: Kind, parts: FunctionParts): Promise<JsonObject> => {
  const values = await properties(kind, parts, false)
  if (Object.keys(values).length === 0) throw new BadInput(`Say what to change: the input has nothing beside the number of the ${kind.one}.`)
  return values
}

/** The same value, however HubSpot writes it: "100" and "100.00", a day and its midnight, choices in another order. */
function isSame(type: FieldType, asked: string, there: Json | undefined): boolean {
  const value = there === null || there === undefined ? '' : String(there)
  if (asked === value) return true
  if (asked === '' || value === '') return false
  if (type === 'integer' || type === 'decimal') return Number(asked) === Number(value)
  if (type === 'date' || type === 'date-time') return Date.parse(asked) === Date.parse(value)
  if (type === 'choices') return inOrder(asked) === inOrder(value)
  return asked.trim() === value.trim()
}
const inOrder = (choices: string): string => choices.split(';').filter((one) => one !== '').sort().join(';')
/** Whether a record stands as the change wants it. Then it was made, and once more would change nothing. */
const changed = (kind: Kind): AppFunction => async (parts) => {
  const wanted = await changes(kind, parts)
  const { value } = await parts.ask({ method: 'GET', path: `${CRM}/${kind.many}/{${kind.one}}`, query: { properties: Object.keys(wanted).join(',') } })
  const { properties: there } = value as { properties: JsonObject }
  const types = new Map((await parts.fields(kind.many)).fields.map(({ name, key = name, type }) => [key, type]))
  return { found: Object.entries(wanted).every(([name, one]) => isSame(types.get(name) ?? 'text', String(one), there[name])) ? [value!] : [] }
}

// ── Notes ─────────────────────────────────────────────────────────────────────────────────────

/** When the attempt began, to the thousandth of a second: its number begins with it (UUID version 7). */
function attemptAt({ attempt }: FunctionParts['run']): string {
  const found = /^([0-9a-f]{8})-([0-9a-f]{4})-7/i.exec(attempt ?? '')
  if (!found) throw new BadInput('This call has no number with its time in it.')
  return new Date(Number.parseInt(`${found[1]}${found[2]}`, 16)).toISOString()
}
/** A note is shown as HTML. What somebody wrote stays what they wrote, with its line breaks. */
const asHtml = (text: string): string => text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replace(/\r?\n/g, '<br>')
const bare = (html: string): string => html.replace(/<[^>]*>/g, '').replace(/&(amp|lt|gt|quot|nbsp|#39);/g, (_, name: string) => ({ amp: '&', lt: '<', gt: '>', quot: '"', nbsp: ' ', '#39': "'" })[name]!).replace(/\s+/g, '')

const note = (kind: Kind): Prepare => ({ input, run }) => ({ at: attemptAt(run), html: asHtml(String(input.text)), associations: [link(numberOf(input[kind.one], kind.one), kind.note)] })

const noted = (kind: Kind): AppFunction => async ({ input, run, ask }) => {
  const { value } = await ask({ method: 'GET', path: `${CRM}/${kind.many}/{${kind.one}}`, query: { associations: 'notes', properties: 'hs_object_id' } })
  const ids = ((value as { associations?: { notes?: { results: Array<{ id: string }> } } }).associations?.notes?.results ?? []).map(({ id }) => id)
  const found: JsonObject[] = []
  // the newest ones have the highest numbers, and a batch takes a hundred
  const newest = [...new Set(ids)].sort((a, b) => Number(b) - Number(a)).slice(0, 100)
  if (newest.length > 0) {
    const { value: notes } = await ask({ method: 'POST', path: `${CRM}/notes/batch/read`, body: { properties: ['hs_timestamp', 'hs_note_body'], inputs: newest.map((id) => ({ id })) } })
    const at = Date.parse(attemptAt(run))
    found.push(...(notes as { results: Array<JsonObject & { properties: { hs_timestamp: string } }> }).results.filter(({ properties: { hs_timestamp: when } }) => Date.parse(when) === at))
  }
  // two of the same thousandth of a second: the text says which one is ours
  return { found: found.length > 1 ? found.filter((one) => bare(String((one.properties as JsonObject).hs_note_body ?? '')) === bare(asHtml(String(input.text)))) : found }
}

// ── The conversation of a ticket ──────────────────────────────────────────────────────────────

interface Thread { id: string; assignedTo?: string | null; latestMessageTimestamp?: string; spam?: boolean; archived?: boolean }
interface Party { actorId?: string; name?: string; deliveryIdentifier?: { type: string; value: string } }
interface Message { id: string; conversationsThreadId: string; type: string; createdAt: string; text?: string; subject?: string; direction?: string; channelId?: string; channelAccountId?: string; senders?: Party[]; recipients?: Party[] }

/** The newest first. A ticket can have more than one, when the customer wrote in two ways. */
async function threadsOf({ input, ask }: Pick<FunctionParts, 'input' | 'ask'>): Promise<Thread[]> {
  const { value } = await ask({ method: 'GET', path: TALKS, query: { associatedTicketId: numberOf(input.ticket, 'ticket'), limit: 100 } })
  return (value as unknown as { results: Thread[] }).results.filter(({ spam, archived }) => spam !== true && archived !== true).sort((a, b) => (Date.parse(b.latestMessageTimestamp ?? '') || 0) - (Date.parse(a.latestMessageTimestamp ?? '') || 0))
}
/** Up to a thousand, the newest first. */
async function messagesOf({ ask }: Pick<FunctionParts, 'ask'>, thread: string, pages = 10): Promise<Message[]> {
  const all: Message[] = []
  for (let after: string | null = '', page = 0; after !== null && page < pages; page++) {
    const { value } = await ask({ method: 'GET', path: `${TALKS}/{thread}/messages`, query: { limit: 100, sort: '-createdAt', ...(after !== '' && { after }) } }, { thread })
    const { results, paging } = value as unknown as { results: Message[]; paging?: { next?: { after?: string } } }
    all.push(...results)
    after = paging?.next?.after ?? null
  }
  return all
}
const EMAIL_CHANNEL = '1002'
const SAID = ['MESSAGE', 'COMMENT']

const readConversation: AppFunction = async (parts) => {
  const all: Message[] = []
  for (const { id } of (await threadsOf(parts)).slice(0, 10)) all.push(...(await messagesOf(parts, id)))
  return {
    messages: all.filter(({ type }) => SAID.includes(type)).sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt)).map(({ id, conversationsThreadId, type, createdAt, text = '', direction, senders = [] }) => ({
      id, conversationsThreadId, createdAt, text, name: senders[0]?.name ?? null, isFromCustomer: direction === 'INCOMING', isPublic: type === 'MESSAGE',
    })),
  }
}

const answerCustomer: AppFunction = async (parts) => {
  const { input, ask } = parts
  const [thread] = await threadsOf(parts)
  if (!thread) throw new BadInput('This ticket has no conversation with a customer in which somebody could answer.')
  const last = (await messagesOf(parts, thread.id)).find(({ type, direction }) => type === 'MESSAGE' && direction === 'INCOMING')
  const to = last?.senders?.[0]
  if (!last || !to?.actorId || !to.deliveryIdentifier) throw new BadInput('The customer has not written in this conversation yet, so nobody knows where an answer would go.')
  const { user } = input
  const sender = isText(user) ? `A-${numberOf(user, 'user')}` : thread.assignedTo
  // only a person of the company can answer, and not a program
  if (!sender?.startsWith('A-')) throw new BadInput('Nobody here has this conversation. Say in "user" in whose name the answer goes out.')
  const isMail = last.channelId === EMAIL_CHANNEL
  const { value } = await ask({
    method: 'POST', path: `${TALKS}/{thread}/messages`,
    body: {
      type: 'MESSAGE', text: '${input.text}', senderActorId: '${input.sender}', channelId: '${input.channel}', channelAccountId: '${input.account}', subject: '${input.subject}',
      recipients: [{ actorId: '${input.to}', name: '${input.name}', ...(isMail && { recipientField: 'TO' }), deliveryIdentifiers: [{ type: '${input.kind}', value: '${input.address}' }] }],
    },
  }, {
    thread: thread.id, text: input.text!, sender, channel: last.channelId ?? null, account: last.channelAccountId ?? null, subject: isMail ? (last.subject ?? null) : null,
    to: to.actorId, name: to.name ?? null, kind: to.deliveryIdentifier.type, address: to.deliveryIdentifier.value,
  })
  return value!
}

/** The clock over there may be a little behind ours. */
const CLOCKS_MS = 60_000
const squeezed = (text: string): string => text.replace(/\s+/g, ' ').trim()
const answered: AppFunction = async (parts) => {
  const from = Date.parse(attemptAt(parts.run)) - CLOCKS_MS
  const text = squeezed(String(parts.input.text))
  const [thread] = await threadsOf(parts)
  const messages = thread ? await messagesOf(parts, thread.id, 1) : []
  const [ours] = messages.filter(({ type, direction, createdAt, text: said = '' }) => type === 'MESSAGE' && direction === 'OUTGOING' && Date.parse(createdAt) >= from && squeezed(said) === text)
  return { found: ours ? [{ id: ours.id }] : [] }
}

// ── What there is to choose ───────────────────────────────────────────────────────────────────

const stages = (many: string): AppFunction => async ({ ask }) => {
  const { value } = await ask({ method: 'GET', path: `/crm/pipelines/2026-09/${many}` })
  const { results } = value as unknown as { results: Array<{ id: string; label: string; displayOrder?: number; archived?: boolean; stages: Array<{ id: string; label: string; displayOrder?: number; archived?: boolean; metadata?: { isClosed?: string; ticketState?: string } }> }> }
  const inOrder = <T extends { displayOrder?: number; archived?: boolean }>(all: T[]): T[] => all.filter(({ archived }) => archived !== true).sort((a, b) => (a.displayOrder ?? 0) - (b.displayOrder ?? 0))
  return { stages: inOrder(results).flatMap((pipeline) => inOrder(pipeline.stages).map(({ id, label, metadata }) => ({ stage: id, name: label, pipeline: pipeline.id, pipelineName: pipeline.label, isClosed: metadata?.isClosed === 'true' || metadata?.ticketState === 'CLOSED' }))) }
}

const each = <T>(prefix: string, make: (kind: Kind) => T, which: (kind: Kind) => string = ({ one }) => one): Record<string, T> => Object.fromEntries(KINDS.map((kind) => [`${prefix}${which(kind)}`, make(kind)]))

export const PREPARE: Readonly<Record<string, Prepare>> = {
  ...each('find-', question, ({ many }) => many),
  ...each('read-', (kind): Prepare => async (parts) => ({ names: (await names(kind, parts)).join(',') })),
  ...each('make-', made),
  ...each('change-', (kind): Prepare => async (parts) => ({ properties: await changes(kind, parts) })),
  ...each('note-on-', note),
  ...Object.fromEntries(KINDS.flatMap((kind) => [[`${kind.one}-made`, news(kind, false)], [`${kind.one}-changed`, news(kind, true)]])),
}
export const RUN: Readonly<Record<string, AppFunction>> = {
  ...each('changed-', changed),
  ...each('noted-on-', noted),
  'list-deal-stages': stages('deals'), 'list-ticket-stages': stages('tickets'),
  'read-conversation': readConversation, 'answer-customer': answerCustomer, answered,
}

interface Property {
  name: string
  label: string
  type: string
  fieldType: string
  description?: string
  options?: Array<{ label: string; value: string; hidden?: boolean }>
  hidden?: boolean
  archived?: boolean
  calculated?: boolean
  hubspotDefined?: boolean
  hasUniqueValue?: boolean
  modificationMetadata?: { readOnlyValue?: boolean }
}
const TYPES: Readonly<Record<string, FieldType>> = { string: 'text', phone_number: 'text', number: 'decimal', bool: 'boolean', date: 'date', datetime: 'date-time', enumeration: 'choice' }

export const FIELDS: FieldReader = {
  async of(kind, { ask }): Promise<RecordKind> {
    const found = KINDS.find(({ many }) => many === kind)
    if (!found) throw noKind('HubSpot', kind)
    const { value } = await ask({ method: 'GET', path: `/crm/properties/2026-09/${found.many}` })
    const all = (value as unknown as { results: Property[] }).results.filter(({ name, hidden, archived, hasUniqueValue }) => (name === HUBSPOT_MARK ? hasUniqueValue === true : hidden !== true) && archived !== true)
    // those of the company come first: hundreds of others are there too
    return { kind, title: found.title, fields: [...all.filter(({ hubspotDefined }) => hubspotDefined !== true), ...all.filter(({ hubspotDefined }) => hubspotDefined === true)].map(fieldOf) }
  },
}

function fieldOf({ name, label, type, fieldType, description, options = [], calculated, modificationMetadata }: Property): RecordField {
  const choices = options.filter(({ hidden }) => hidden !== true).map(({ value, label: title }) => ({ value, title }))
  const known = TYPES[type] ?? 'other'
  // without choices they stand in another place, as the colleagues do
  const kind: FieldType = known !== 'choice' ? known : choices.length === 0 ? 'text' : fieldType === 'checkbox' ? 'choices' : 'choice'
  const safe = fieldNameOf(name)
  return {
    name: safe, ...(safe !== name && { key: name }), title: label, type: kind,
    ...((kind === 'choice' || kind === 'choices') && { choices }),
    ...(kind === 'text' && type === 'string' && { most: 65_536 }),
    ...((calculated === true || modificationMetadata?.readOnlyValue === true || name === HUBSPOT_MARK) && { isFixed: true as const }),
    ...(typeof description === 'string' && description !== '' && description !== label && { about: description }),
  }
}
