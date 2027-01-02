/**
 * A made-up Intercom (CNX-8, #2016): conversations with customers, notes, tickets of kinds that a company has made, customers, companies,
 * prepared answers and help articles, in the version 2.19 of its API.
 *
 * An answer goes to the customer. So the state has a list of `sent`: a note that stands there would be a mistake that nobody can take back.
 * Sources: `guide` at the end of this file. Where a document leaves something open, the code says `Not documented` and takes the stricter way.
 */
import { BadCommand, bearerOf, isRecord, jsonOf, mediaType, onlyFields, partsOf, PEOPLE, personOf, textIn, uuidOf, type Answer, type AppCall, type AppService, type Around, type Input, type Person } from './core.ts'
import { COMPANIES, cursorOf, customerOf, CUSTOMERS, type DeskFile, DeskFiles, deskId, deskToken, fromCursor, maybeText, pageOf, plainText } from './desk.ts'
import { html } from './oauth.ts'

const VERSION = '2.19'
const DOCS = 'https://developers.intercom.com/docs/references/rest-api'
const API = `${DOCS}/api.intercom.io`
const HOST = 'api.intercom.io'
/** Where a picture of a text lies, and where a file of a message does. */
const CDN = 'downloads.intercomcdn.com'
const STORE = 'acme.intercom-attachments-7.com'
/** "If a contact has recently been created, there is a possibility that it will not yet be available when searching … This delay can take a few minutes." */
const CONTACTS_BEHIND_MS = 3 * 60_000
/** Not documented for conversations and tickets. */
const OTHERS_BEHIND_MS = 60_000

type Value = string | number | boolean | null
interface Field { name: string; type: 'string' | 'integer' | 'decimal' | 'float' | 'boolean' | 'date' | 'datetime' | 'list' | 'files'; choices?: readonly string[]; isNeeded?: true; about?: string; isFixed?: true }
const CONTACT_FIELDS: readonly Field[] = [
  { name: 'customer_number', type: 'string', about: 'As in our shop' },
  { name: 'Contract level', type: 'string', choices: ['Gold', 'Silver'] },
  { name: 'orders', type: 'integer' },
  { name: 'last_visit', type: 'date' },
  { name: 'score', type: 'float', isFixed: true },
]
const COMPANY_FIELDS: readonly Field[] = [{ name: 'region', type: 'string', choices: ['Nord', 'Süd'] }, { name: 'machines', type: 'integer' }]
const CONVERSATION_FIELDS: readonly Field[] = [{ name: 'Reason', type: 'list', choices: ['Question', 'Complaint'] }, { name: 'Order number', type: 'string' }, { name: 'Refund', type: 'decimal' }]
interface TicketType { id: number; name: string; category: 'Customer' | 'Back-office' | 'Tracker'; about: string; fields: readonly Field[] }
const TYPES: readonly TicketType[] = [
  {
    id: 41, name: 'Repair', category: 'Customer', about: 'A machine that does not work',
    fields: [
      { name: 'Serial number', type: 'string', isNeeded: true, about: 'It stands on the back' }, { name: 'Machine', type: 'list', choices: ['Printer', 'Scanner'] }, { name: 'Printers', type: 'integer' }, { name: 'Refund', type: 'decimal' }, { name: 'On site', type: 'boolean' },
      { name: 'Visit', type: 'datetime' }, { name: 'Photos', type: 'files' },
    ],
  },
  { id: 42, name: 'Internal', category: 'Back-office', about: '', fields: [] },
  { id: 43, name: 'Outage', category: 'Tracker', about: 'One for many customers', fields: [] },
]
const STATES = [
  { id: '9001', category: 'submitted', name: 'Submitted' }, { id: '9002', category: 'in_progress', name: 'In progress' }, { id: '9003', category: 'waiting_on_customer', name: 'Waiting on customer' },
  { id: '9004', category: 'resolved', name: 'Resolved' },
  // one that this company has made
  { id: '9005', category: 'in_progress', name: 'At the workshop' },
] as const
const TEAMS = ['Support', 'Billing'].map(name => ({ id: String(deskId('intercom/team', name)), name }))
const TAGS = ['vip', 'printer'].map(name => ({ id: String(deskId('intercom/tag', name)), name }))
const MACROS = [
  { id: 'plug', name: 'Pull the plug', html: '<p>Hallo <attribute key="user.name" default="there"/>, bitte ziehen Sie den Stecker.</p>', text: 'Hallo {{user.name|fallback:"there"}}, bitte ziehen Sie den Stecker.' },
  { id: 'refund', name: 'Refund', html: '<p>We pay a refund within 14 days.</p>', text: 'We pay a refund within 14 days.' },
]
const ARTICLES = [
  { key: 'fire', title: 'Was tun, wenn der Drucker brennt?', html: '<p>Ziehen Sie den Stecker &amp; rufen Sie uns an.</p>', markdown: 'Ziehen Sie den Stecker & rufen Sie uns an.', state: 'published', about: 'Zuerst das hier' },
  { key: 'refund', title: 'How a refund works', html: '<p>We pay a refund within <b>14 days</b>.</p>', markdown: 'We pay a refund within **14 days**.', state: 'published', about: '' },
  { key: 'draft', title: 'Refund, new rules', html: '<p>Not decided yet.</p>', markdown: 'Not decided yet.', state: 'draft', about: '' },
].map(one => ({ ...one, id: String(deskId('intercom/article', one.key)) }))

interface Contact { id: string; role: 'user' | 'lead'; email: string | null; name: string | null; phone: string | null; external_id: string | null; owner_id: string | null; language_override: string | null; companies: string[]; custom: Map<string, Value>; madeAt: number; changedAt: number }
interface Company { id: string; company_id: string; name: string; plan: string | null; size: number | null; website: string | null; industry: string | null; monthly_spend: number; custom: Map<string, Value>; madeAt: number; changedAt: number }
interface Part { id: string; kind: string; by: { type: 'user' | 'admin'; id: string }; html: string | null; files?: DeskFile[]; at: number }
interface Talk { id: string; customer: string; subject: string; html: string; files: DeskFile[]; state: 'open' | 'closed' | 'snoozed'; title: string | null; admin: string; team: string; tags: string[]; custom: Map<string, Value>; parts: Part[]; madeAt: number; changedAt: number }
interface Ticket { id: string; number: number; type: TicketType; state: string; isOpen: boolean; title: string; text: string; customers: string[]; company: string | null; admin: string; team: string; custom: Map<string, Value>; photos?: DeskFile[]; parts: Part[]; madeAt: number; changedAt: number }

/** An error in the words of the API. */
class No extends Error {
  constructor(readonly status: number, readonly code: string, words: string, readonly headers: Record<string, string> = {}) {
    super(words)
  }
}
const invalid = (words: string, status = 400) => new No(status, 'parameter_invalid', words)
const missing = (name: string) => new No(400, 'parameter_not_found', `${name} is a required parameter`)
const notFound = (words = 'Resource Not Found') => new No(404, 'not_found', words)

const asHtml = (text: string): string => `<p>${text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('\n', '<br>\n')}</p>`
/** What a customer reads. */
const readable = (text: string): string => text.replace(/<br\s*\/?>\n?/gi, '\n').replace(/<\/(?:p|div|li)>\s*(?=<)/gi, '\n').replace(/<[^>]*>/g, '').replaceAll('&lt;', '<').replaceAll('&gt;', '>').replaceAll('&quot;', '"').replaceAll('&#39;', "'").replaceAll('&amp;', '&').trim()
/** "HTML-escaped (for example, `&` is returned as `&amp;`)" */
const escaped = (text: string): string => text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;').replaceAll("'", '&#39;')
/** "The unique identifier": 24 signs that stand for hexadecimal digits. */
const hexId = (of: string): string => uuidOf(`intercom/${of}`).replaceAll('-', '').slice(0, 24)

const adminsOf = () => PEOPLE.filter(({ outside, email }) => !outside && email.endsWith('@acme.test'))
const adminId = (person: Person) => String(deskId('intercom/admin', person.email))
const personWith = (id: string) => adminsOf().find(person => adminId(person) === id)

export function createIntercom(around: Around): AppService {
  const { now, limits } = around
  const store = new DeskFiles(around, 3_600)
  let contacts: Contact[]
  let companies: Company[]
  let talks: Talk[]
  let tickets: Ticket[]
  let sent: Array<{ to: string | null; in: string; text: string; at: string }>
  /** Keys that ended, and people whose app has only the scopes for reading. */
  let ended: Set<string>
  let onlyRead: Set<string>

  const nextId = () => String(215_000_000 + around.next())
  const second = (at = now()) => Math.floor(at.getTime() / 1000)
  const shownTime = (at: number) => new Date(at * 1000).toISOString()

  function reset(): void {
    store.reset()
    const old = second() - 400 * 86_400
    ended = new Set()
    onlyRead = new Set()
    companies = COMPANIES.map(({ key, name }) => ({ id: hexId(`company/${key}`), company_id: key, name, plan: null, size: null, website: null, industry: null, monthly_spend: 0, custom: new Map(), madeAt: old, changedAt: old }))
    contacts = CUSTOMERS.map(({ key, name, email, phone, company, language }) => ({
      id: hexId(`contact/${key}`), role: 'user', email, name, phone: phone || null, external_id: `shop-${key}`, owner_id: null, language_override: language, companies: company === null ? [] : [hexId(`company/${company}`)], custom: new Map(), madeAt: old, changedAt: old,
    }))
    talks = []
    tickets = []
    sent = []
    const before = (days: number) => second() - days * 86_400
    beginTalk({ customer: 'kim', subject: 'Hilfe, mein Drucker brennt! 🔥', text: 'Die Farben sind sehr schön.\nWas soll ich tun?', tags: ['vip'], fields: { Reason: 'Complaint' }, team: 'Support' }, before(3))
    beginTalk({ customer: 'una', subject: 'Order "2027/03" is late', text: "Where is my order? It's been two weeks.", assignee: 'eddie' }, before(5))
    beginTalk({ customer: 'otto', text: 'I would like my money back.', state: 'closed' }, before(1))
    beginTicket({ customer: 'kim', type: 'Repair', title: 'The printer burns', text: 'It is hot & loud.', fields: { 'Serial number': 'X-17', Machine: 'Printer', Printers: 3, Refund: 49.9, 'On site': true } }, before(2))
    beginTicket({ customer: 'una', type: 'Repair', title: 'Paper jam', text: 'Again.', fields: { 'Serial number': 'X-18' }, state: 'Resolved' }, before(4))
  }
  const contactIn = (input: Input): Contact => contacts.find(({ email }) => email === customerOf(input.customer ?? 'kim').email)!
  function oneOf<T extends { name: string }>(all: readonly T[], input: Input, name: string): T | undefined {
    if (input[name] === undefined) return undefined
    const found = all.find(one => one.name === input[name])
    if (!found) throw new BadCommand(`${name} is one of ${all.map(one => one.name).join(', ')}`)
    return found
  }
  function beginTalk(input: Input, at: number): Talk {
    onlyFields(input, 'customer', 'subject', 'text', 'html', 'files', 'tags', 'fields', 'team', 'assignee', 'state')
    if (input.tags !== undefined && (!Array.isArray(input.tags) || input.tags.some(tag => !TAGS.some(({ name }) => name === tag)))) throw new BadCommand(`tags is a list of ${TAGS.map(({ name }) => name).join(', ')}`)
    if (input.state !== undefined && !['open', 'closed'].includes(input.state as string)) throw new BadCommand('state is open or closed')
    const { html: page, files } = store.taken(input, asHtml)
    const talk: Talk = {
      id: nextId(), customer: contactIn(input).id, subject: maybeText(input, 'subject') ?? '', html: page, files, state: (input.state as Talk['state'] | undefined) ?? 'open', title: null,
      admin: input.assignee === undefined ? '0' : adminId(personOf(input.assignee)), team: oneOf(TEAMS, input, 'team')?.id ?? '0', tags: ((input.tags as string[] | undefined) ?? []).map(tag => TAGS.find(({ name }) => name === tag)!.id),
      custom: spoken(() => customOf(CONVERSATION_FIELDS, input.fields ?? {}, new Map(), 'Conversation attribute', 'name')), parts: [], madeAt: at, changedAt: at,
    }
    talks.push(talk)
    return talk
  }
  function beginTicket(input: Input, at: number): Ticket {
    onlyFields(input, 'customer', 'type', 'title', 'text', 'fields', 'files', 'state', 'assignee')
    const type = oneOf(TYPES, { type: input.type ?? 'Repair' }, 'type')!
    const state = oneOf(STATES, input, 'state') ?? STATES[0]
    const ticket: Ticket = {
      id: nextId(), number: tickets.length + 1, type, state: state.id, isOpen: state.category !== 'resolved', title: textIn(input, 'title'), text: maybeText(input, 'text') ?? '', customers: [contactIn(input).id], company: null,
      admin: input.assignee === undefined ? '0' : adminId(personOf(input.assignee)), team: '0', custom: spoken(() => customOf(type.fields, input.fields ?? {}, new Map(), 'Ticket attribute', 'name')), parts: [], madeAt: at, changedAt: at,
    }
    if (input.files !== undefined) ticket.photos = store.taken({ text: ticket.title, files: input.files }, asHtml).files
    tickets.push(ticket)
    return ticket
  }

  // ── Who asks ─────────────────────────────────────────────────────────────

  /** The ones that change something. */
  const isChange = ({ method, path }: AppCall) => method !== 'GET' && !path.endsWith('/search')
  function asks(call: AppCall): Person {
    const given = bearerOf(call.headers.authorization)
    const person = adminsOf().find(({ key }) => deskToken('intercom', key) === given)
    if (!person || ended.has(given!)) throw new No(401, 'unauthorized', 'Access Token Invalid')
    // "Not every 429 response includes these headers"
    if (limits.take('intercom', 167, 16.7, 1) !== null) throw tooMany()
    // Not documented that it has to be there: without it, the version of the app counts, and nobody here knows which one that is
    if (call.headers['intercom-version'] !== VERSION) throw new No(400, 'intercom_version_invalid', 'The requested version could not be found')
    if (onlyRead.has(person.key) && isChange(call)) throw new No(401, 'token_unauthorized', 'Not authorized to access resource')
    return person
  }
  const tooMany = () => new No(429, 'rate_limit_exceeded', 'The rate limit for the App has been exceeded', { 'x-ratelimit-limit': '167', 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': String(second() + 10) })

  // ── What it shows ───────────────────────────────────────────────────────────

  const contactOf = (id: string) => contacts.find(one => one.id === id)
  const stateOf = (id: string) => STATES.find(one => one.id === id)!
  const authorOf = ({ type, id }: Part['by']) => {
    const [name, email] = type === 'admin' ? [personWith(id)?.name ?? null, personWith(id)?.email ?? null] : [contactOf(id)?.name ?? null, contactOf(id)?.email ?? null]
    return { type, id, name, email }
  }
  const listOf = (type: string, name: string, all: unknown[]) => ({ type, [name]: all })
  const contactsShown = (ids: readonly string[]) => listOf('contact.list', 'contacts', ids.flatMap(id => { const one = contactOf(id); return one ? [{ type: 'contact', id, external_id: one.external_id, email: one.email }] : [] }))
  /** Not documented: only the attributes that have a value stand there. */
  const shownCustom = (custom: Map<string, Value>) => Object.fromEntries([...custom].filter(([, value]) => value !== null))
  /** "The same picture has another host in the text than among the files", with the same signature. */
  const bodyShown = (body: string | null, files: readonly DeskFile[], isPlain: boolean) => (body === null ? null : isPlain ? readable(body) : store.pageWith(body, files, (file) => store.addressOf(file, CDN, 'i/o')))
  const filesShown = (files: readonly DeskFile[]) => files.map((file) => ({ type: 'upload', name: file.name, url: store.addressOf(file, STORE, 'i/o'), content_type: file.type, filesize: file.bytes.length, width: file.width, height: file.height }))
  const partShown = ({ id, kind, by, html: body, files = [], at }: Part, type: string, isPlain = false) => ({
    type, id, part_type: kind, body: bodyShown(body, files, isPlain), created_at: at, updated_at: at, notified_at: at, assigned_to: null, author: authorOf(by), attachments: filesShown(files), external_id: null, redacted: false,
  })
  const talkShown = (talk: Talk, { isPlain = false, parts }: { isPlain?: boolean; parts?: readonly Part[] } = {}) => ({
    type: 'conversation', id: talk.id, title: talk.title, created_at: talk.madeAt, updated_at: talk.changedAt, waiting_since: null, snoozed_until: null, open: talk.state === 'open', state: talk.state, read: false, priority: 'none',
    admin_assignee_id: Number(talk.admin), team_assignee_id: Number(talk.team), company: null,
    source: { type: 'conversation', id: `s${talk.id}`, delivered_as: 'customer_initiated', subject: isPlain ? talk.subject : escaped(talk.subject), body: bodyShown(talk.html, talk.files, isPlain), author: authorOf({ type: 'user', id: talk.customer }), attachments: filesShown(talk.files), url: null, redacted: false },
    contacts: contactsShown([talk.customer]), tags: listOf('tag.list', 'tags', TAGS.filter(({ id }) => talk.tags.includes(id)).map(tag => ({ type: 'tag', ...tag }))), custom_attributes: shownCustom(talk.custom), ticket: null,
    ...(parts && { conversation_parts: { type: 'conversation_part.list', conversation_parts: parts.map(one => partShown(one, 'conversation_part', isPlain)), total_count: parts.length } }),
  })
  const fieldShown = (type: TicketType, { name, type: kind, choices, isNeeded, about }: Field, order: number, isDefault = false) => ({
    type: 'ticket_type_attribute', id: String(deskId('intercom/attribute', `${type.name}/${name}`)), name, description: about ?? '', data_type: kind,
    input_options: choices ? { list_items: choices.map(one => ({ id: uuidOf(`intercom/${type.name}/${name}/${one}`), name: one })) } : kind === 'string' ? { multiline: name === '_default_description_' } : null, order, required_to_create: isNeeded === true,
    required_to_create_for_contacts: false, visible_on_create: true, visible_to_contacts: true, default: isDefault, ticket_type_id: type.id, archived: false, created_at: 1_734_537_866, updated_at: 1_734_537_866,
  })
  const stateShown = ({ id, category, name }: (typeof STATES)[number]) => ({ type: 'ticket_state', id, category, internal_label: name, external_label: name })
  const typeShown = (type: TicketType) => ({
    type: 'ticket_type', id: String(type.id), category: type.category, name: type.name, description: type.about, icon: '🎟️', workspace_id: 'acme', archived: false, is_internal: type.category !== 'Customer', created_at: 1_734_537_866, updated_at: 1_734_537_866,
    ticket_type_attributes: listOf('list', 'data', [fieldShown(type, { name: '_default_title_', type: 'string' }, 0, true), fieldShown(type, { name: '_default_description_', type: 'string' }, 1, true), ...type.fields.map((one, at) => fieldShown(type, one, at + 2))]),
    ticket_states: listOf('list', 'data', STATES.map(stateShown)),
  })
  const ticketShown = (ticket: Ticket) => ({
    type: 'ticket', id: ticket.id, ticket_id: String(ticket.number), category: ticket.type.category, ticket_attributes: { _default_title_: ticket.title, _default_description_: ticket.text, ...shownCustom(ticket.custom), ...(ticket.photos && { Photos: filesShown(ticket.photos) }) }, ticket_state: stateShown(stateOf(ticket.state)), ticket_type: typeShown(ticket.type),
    contacts: contactsShown(ticket.customers), admin_assignee_id: Number(ticket.admin), team_assignee_id: Number(ticket.team), created_at: ticket.madeAt, updated_at: ticket.changedAt, open: ticket.isOpen, snoozed_until: null, linked_objects: { type: 'list', data: [], total_count: 0, has_more: false },
    ticket_parts: { type: 'ticket_part.list', ticket_parts: ticket.parts.map(one => partShown(one, 'ticket_part')), total_count: ticket.parts.length }, is_shared: ticket.type.category === 'Customer', ...(ticket.company !== null && { company_id: ticket.company }),
  })
  const contactShown = (one: Contact, isEscaped: boolean) => ({
    type: 'contact', id: one.id, workspace_id: 'acme', external_id: one.external_id, role: one.role, email: isEscaped && one.email ? escaped(one.email) : one.email, email_domain: one.email?.split('@')[1] ?? null, phone: one.phone, name: isEscaped && one.name ? escaped(one.name) : one.name, owner_id: one.owner_id,
    has_hard_bounced: false, marked_email_as_spam: false, unsubscribed_from_emails: false, created_at: one.madeAt, updated_at: one.changedAt, signed_up_at: null, last_seen_at: null, language_override: one.language_override, custom_attributes: shownCustom(one.custom),
    companies: { type: 'list', data: one.companies.map(id => ({ type: 'company', id, url: `/companies/${id}` })), url: `/contacts/${one.id}/companies`, total_count: one.companies.length, has_more: false },
  })
  const companyShown = (one: Company) => ({
    type: 'company', id: one.id, app_id: 'acme', name: escaped(one.name), company_id: escaped(one.company_id), plan: one.plan === null ? {} : { type: 'plan', id: '1', name: one.plan }, created_at: one.madeAt, updated_at: one.changedAt, monthly_spend: one.monthly_spend, session_count: 0,
    user_count: contacts.filter(contact => contact.companies.includes(one.id)).length, size: one.size, website: one.website, industry: one.industry, custom_attributes: shownCustom(one.custom),
  })
  const attributeShown = (model: 'contact' | 'company', { name, type, choices, about, isFixed }: Field) => ({
    type: 'data_attribute', id: deskId('intercom/data', `${model}/${name}`), model, name, full_name: name, label: name, description: about ?? '', data_type: type === 'list' ? 'string' : type, ...(choices && { options: [...choices] }), api_writable: isFixed !== true, ui_writable: true,
    messenger_writable: false, custom: true, archived: false, created_at: 1_734_537_866, updated_at: 1_734_537_866,
  })
  const articleShown = ({ id, title, html: body, markdown, state, about }: (typeof ARTICLES)[number]) => ({
    id, type: 'article', workspace_id: 'acme', title, description: about, body, body_markdown: markdown, author_id: 1, state, created_at: 1_734_537_866, updated_at: 1_734_537_866, url: state === 'published' ? `https://help.acme.test/articles/${id}` : null, tags: listOf('tag.list', 'tags', []),
  })

  // ── Searches ─────────────────────────────────────────────────────────────────

  type Test<T> = (one: T) => boolean
  type Look<T> = Readonly<Record<string, { is: (one: T) => Value | string[]; takes: 'text' | 'number' | 'yes' | 'words' }>>
  const OPERATORS = ['=', '!=', 'IN', 'NIN', '<', '<=', '>', '>=', '~', '!~', '^', '$']
  function questionOf<T>(query: unknown, looks: Look<T>, depth = 0): Test<T> {
    const wrong = () => new No(400, 'invalid_query', "Invalid query. Ensure 'field', 'operator', 'value' are present for simple queries. Ensure 'operator', 'value' are present for nested queries.")
    if (!isRecord(query)) throw wrong()
    if (query.operator === 'AND' || query.operator === 'OR') {
      if (!Array.isArray(query.value) || query.value.length === 0) throw wrong()
      // "There's a limit of max 2 nested filters", "max 15 filters for each AND or OR group"
      if (depth === 2 || query.value.length > 15) throw new No(400, 'invalid_query', 'Too many filters')
      const tests = query.value.map(one => questionOf(one, looks, depth + 1))
      return query.operator === 'AND' ? one => tests.every(test => test(one)) : one => tests.some(test => test(one))
    }
    const { field, operator, value } = query
    if (typeof field !== 'string' || typeof operator !== 'string' || value === undefined) throw wrong()
    const look = Object.hasOwn(looks, field) ? looks[field]! : null
    if (!look) throw new No(400, 'invalid_field', `Invalid field for search: ${field}`)
    if (!OPERATORS.includes(operator)) throw new No(400, 'invalid_operator', `Invalid operator for search: ${operator}`)
    const many = Array.isArray(value) ? value : [value]
    if ((operator === 'IN' || operator === 'NIN') !== Array.isArray(value) || many.length > 15) throw new No(400, 'invalid_value', 'Invalid value for search')
    const wanted = many.map((one) => {
      if (look.takes === 'yes' ? typeof one !== 'boolean' : look.takes === 'number' ? !/^\d{1,18}$/.test(String(one)) : typeof one !== 'string') throw new No(400, 'invalid_value', `Invalid value for ${field}`)
      return look.takes === 'number' ? Number(one) : look.takes === 'yes' ? one as boolean : (one as string).toLowerCase()
    })
    if (['<', '<=', '>', '>='].includes(operator) && look.takes !== 'number') throw new No(400, 'invalid_operator', `Invalid operator for ${field}`)
    const isOne = (there: Value | string[], ask: Value): boolean => {
      if (there === null) return false
      // "against every element of the value separately"
      if (look.takes === 'words') return plainText(String(there)).split(/[^\p{L}\p{N}]+/u).includes(plainText(String(ask)))
      if (Array.isArray(there)) return there.some(one => one.toLowerCase() === ask)
      return look.takes === 'text' ? String(there).toLowerCase() === ask : there === ask
    }
    return (one) => {
      const there = look.is(one)
      switch (operator) {
        case '=': case 'IN': return wanted.some(ask => isOne(there, ask))
        case '!=': case 'NIN': return !wanted.some(ask => isOne(there, ask))
        case '~': return typeof there === 'string' && plainText(there).includes(plainText(String(wanted[0])))
        case '!~': return !(typeof there === 'string' && plainText(there).includes(plainText(String(wanted[0]))))
        case '^': return typeof there === 'string' && there.toLowerCase().startsWith(String(wanted[0]))
        case '$': return typeof there === 'string' && there.toLowerCase().endsWith(String(wanted[0]))
        // "Greater (or equal) than" for conversations and tickets, "compare against the exact instant" for contacts. A program has to live with both
        case '>': return Number(there) > Number(wanted[0])
        case '>=': return Number(there) >= Number(wanted[0])
        case '<': return Number(there) < Number(wanted[0])
        default: return Number(there) <= Number(wanted[0])
      }
    }
  }
  function search<T extends { madeAt: number; changedAt: number }>(call: AppCall, all: readonly T[], looks: Look<T>, { behindMs, most, name, type, show }: { behindMs: number; most: number; name: string; type: string; show: (one: T) => unknown }): Answer {
    const body = bodyOf(call, 'query', 'pagination', 'sort')
    const test = questionOf(body.query, looks)
    const pagination = isRecord(body.pagination) ? body.pagination : {}
    const size = pagination.per_page ?? 20
    if (typeof size !== 'number' || !Number.isInteger(size) || size < 1 || size > most) throw new No(400, 'invalid_per_page', `per_page must be an integer between 0 and ${most}`)
    const from = pagination.starting_after === undefined || pagination.starting_after === null ? 0 : fromCursor(String(pagination.starting_after))
    if (from === null) throw new No(400, 'invalid_starting_after', 'The starting_after cursor is invalid')
    const sort = isRecord(body.sort) ? body.sort : { field: 'updated_at', order: 'descending' }
    if (!['created_at', 'updated_at'].includes(String(sort.field))) throw new No(400, 'invalid_field', `Invalid sort field: ${String(sort.field)}`)
    if (!['ascending', 'descending'].includes(String(sort.order ?? 'descending'))) throw new No(400, 'invalid_sort_order', `Invalid sort order '${String(sort.order)}'. Must be 'ascending' or 'descending'`)
    const known = now().getTime() - behindMs
    const at = (one: T) => (sort.field === 'created_at' ? one.madeAt : one.changedAt)
    const found = all.filter(one => one.madeAt * 1000 <= known && test(one)).sort((a, b) => (sort.order === 'ascending' ? 1 : -1) * (at(a) - at(b)))
    const { part, next } = pageOf(found, from, size)
    return { status: 200, body: { type, [name]: part.map(show), total_count: found.length, pages: { type: 'pages', page: Math.floor(from / size) + 1, per_page: size, total_pages: Math.ceil(found.length / size), ...(next !== null && { next: { page: Math.floor(from / size) + 2, starting_after: cursorOf(next) } }) } } }
  }
  const TIMES = { created_at: { is: (one: { madeAt: number }) => one.madeAt, takes: 'number' }, updated_at: { is: (one: { changedAt: number }) => one.changedAt, takes: 'number' } } as const
  const TALK_LOOKS: Look<Talk> = {
    ...TIMES, id: { is: one => Number(one.id), takes: 'number' }, state: { is: one => one.state, takes: 'text' }, open: { is: one => one.state === 'open', takes: 'yes' }, contact_ids: { is: one => [one.customer], takes: 'text' }, tag_ids: { is: one => one.tags, takes: 'text' },
    admin_assignee_id: { is: one => Number(one.admin), takes: 'number' }, team_assignee_id: { is: one => Number(one.team), takes: 'number' }, 'source.body': { is: one => readable(one.html), takes: 'words' }, 'source.subject': { is: one => one.subject, takes: 'text' },
  }
  const TICKET_LOOKS: Look<Ticket> = {
    ...TIMES, id: { is: one => Number(one.id), takes: 'number' }, title: { is: one => one.title, takes: 'text' }, description: { is: one => one.text, takes: 'text' }, ticket_type_id: { is: one => one.type.id, takes: 'number' }, contact_ids: { is: one => one.customers, takes: 'text' },
    state: { is: one => stateOf(one.state).category, takes: 'text' }, open: { is: one => one.isOpen, takes: 'yes' }, admin_assignee_id: { is: one => Number(one.admin), takes: 'number' }, team_assignee_id: { is: one => Number(one.team), takes: 'number' },
  }
  const CONTACT_LOOKS: Look<Contact> = {
    ...TIMES, id: { is: one => one.id, takes: 'text' }, email: { is: one => one.email, takes: 'text' }, name: { is: one => one.name, takes: 'text' }, phone: { is: one => one.phone, takes: 'text' }, external_id: { is: one => one.external_id, takes: 'text' }, role: { is: one => one.role, takes: 'text' },
  }
  const COMPANY_LOOKS: Look<Company> = { ...TIMES, name: { is: one => one.name, takes: 'text' }, company_id: { is: one => one.company_id, takes: 'text' } }

  // ── Changes ──────────────────────────────────────────────────────────────────

  const bodyOf = (call: AppCall, ...names: string[]): Input => {
    const body = mediaType(call.headers) === 'application/json' ? jsonOf(call.body) : undefined
    if (!isRecord(body)) throw new No(400, 'bad_request', 'The body is no JSON object')
    // Not documented that a field that nobody knows is refused
    const odd = Object.keys(body).find(name => !names.includes(name))
    if (odd !== undefined) throw invalid(`Unknown parameter '${odd}'`)
    return body
  }
  function valueOf({ name, type, choices }: Field, value: unknown, by: 'id' | 'name', of: string): Value {
    const wrong = (what: string) => invalid(`'${name}' ${what}`)
    if (value === null) return null
    if (choices) {
      const found = choices.find(one => value === (by === 'id' ? uuidOf(`intercom/${of}/${name}/${one}`) : one))
      if (found === undefined) throw wrong('is not one of the options')
      return found
    }
    if (type === 'boolean' && typeof value !== 'boolean') throw wrong('is not a boolean')
    if ((type === 'integer' || type === 'date' || type === 'datetime') && !(typeof value === 'number' && Number.isInteger(value))) throw wrong(`is not a valid ${type}`)
    if ((type === 'decimal' || type === 'float') && typeof value !== 'number') throw wrong('is not a number')
    if (type === 'string' && typeof value !== 'string') throw wrong('is not a string')
    if (type === 'files') throw wrong('takes the ids of uploads')
    if (typeof value === 'number' && (type === 'date' || type === 'datetime') && value > 99_999_999_999) throw wrong('appears to be in milliseconds')
    return value as Value
  }
  function customOf(fields: readonly Field[], input: unknown, before: ReadonlyMap<string, Value>, what: string, by: 'id' | 'name', of = ''): Map<string, Value> {
    if (!isRecord(input)) throw invalid('custom attributes must be a hash')
    const all = new Map(before)
    for (const [name, value] of Object.entries(input)) {
      const field = fields.find(one => one.name === name)
      if (!field || field.isFixed) throw invalid(`${what} '${name}' does not exist`)
      all.set(name, valueOf(field, value, by, of))
    }
    return all
  }
  function textOf(input: Input, name: string): string | null | undefined {
    const value = input[name]
    if (value === undefined || value === null) return value as null | undefined
    if (typeof value !== 'string') throw new No(400, 'type_mismatch', `${name} is not a string`)
    return value
  }
  const adminIn = (value: unknown, words = 'Admin not found'): string => {
    const id = String(value)
    if (!personWith(id)) throw new No(404, 'admin_not_found', words)
    return id
  }
  /** One second later than before: to somebody who compares two versions they are not the same. */
  const touch = (one: { changedAt: number }) => { one.changedAt = Math.max(second(), one.changedAt + 1) }
  function say(place: Talk | Ticket, by: Part['by'], kind: string, body: string | null, files: DeskFile[] = []): Part {
    const part: Part = { id: nextId(), kind, by, html: body, files, at: second() }
    place.parts.push(part)
    if (kind === 'comment' && by.type === 'admin') sent.push({ to: contactOf('customer' in place ? place.customer : place.customers[0] ?? '')?.email ?? null, in: place.id, text: readable(body!), at: shownTime(part.at) })
    touch(place)
    return part
  }
  /** What `reply` takes from a colleague. */
  function reply(call: AppCall, place: Talk | Ticket): Part {
    const body = bodyOf(call, 'message_type', 'type', 'admin_id', 'body', 'skip_notifications', 'cross_post')
    if (body.type !== 'admin') throw invalid('type is invalid')
    if (body.message_type !== 'comment' && body.message_type !== 'note') throw invalid('message_type is invalid')
    if (body.admin_id === undefined) throw missing('admin_id')
    const by = adminIn(body.admin_id)
    const text = textOf(body, 'body')
    if (!text || readable(text) === '') throw missing('body')
    if ('type' in place && body.message_type === 'comment' && place.type.category !== 'Customer') throw new No(400, 'parameter_mismatch', `Comments are not allowed on ${place.type.category} tickets`)
    // "A plain `comment` still reopens a closed conversation"
    if ('state' in place && !('type' in place) && body.message_type === 'comment') (place as Talk).state = 'open'
    // the html comes back in a form of its own
    return say(place, { type: 'admin', id: by }, body.message_type, `<p>${text.replace(/^<p>|<\/p>$/g, '').replace(/<br\s*\/?>/g, '<br>\n')}</p>`)
  }
  function manage(call: AppCall, talk: Talk): void {
    const body = bodyOf(call, 'message_type', 'type', 'admin_id', 'body', 'assignee_id', 'skip_reopen', 'skip_notifications')
    if (body.admin_id === undefined) throw missing('admin_id')
    const by = { type: 'admin', id: adminIn(body.admin_id) } as const
    switch (body.message_type) {
      case 'close': case 'open':
        talk.state = body.message_type === 'close' ? 'closed' : 'open'
        say(talk, by, body.message_type, null)
        return
      case 'assignment': {
        const to = String(body.assignee_id)
        if (body.assignee_id === undefined) throw missing('assignee_id')
        if (to === '0') Object.assign(talk, { admin: '0', team: '0' })
        else if (body.type === 'team') {
          if (!TEAMS.some(({ id }) => id === to)) throw new No(404, 'assignee_not_found', 'Assignee not found')
          if (talk.team === to) throw new No(422, 'conversation_already_assigned_to_assignee', 'The conversation is already assigned to the specified assignee')
          talk.team = to
        } else if (body.type === 'admin') {
          const admin = adminIn(to, 'Assignee not found')
          if (talk.admin === admin) throw new No(422, 'conversation_already_assigned_to_assignee', 'The conversation is already assigned to the specified assignee')
          talk.admin = admin
        } else throw invalid('type is invalid')
        if (body.skip_reopen !== true) talk.state = 'open'
        say(talk, by, 'assignment', null)
        return
      }
      default: throw invalid('message_type is invalid')
    }
  }

  const CONTACT_NAMES = ['role', 'external_id', 'email', 'phone', 'name', 'owner_id', 'language_override', 'custom_attributes']
  function contactChanges(body: Input, before: Contact | null): Partial<Contact> {
    const set: Record<string, unknown> = {}
    for (const name of ['external_id', 'email', 'phone', 'name', 'language_override']) if (body[name] !== undefined) set[name] = textOf(body, name)
    if (typeof set.email === 'string') {
      set.email = set.email.toLowerCase()
      if (!/^[^\s@]+@[^\s@]+$/.test(set.email as string)) throw invalid("'email' is not a valid email address.", 422)
    }
    if (body.owner_id !== undefined) {
      if (body.owner_id !== null && !personWith(String(body.owner_id))) throw invalid('Owner is not a teammate')
      set.owner_id = body.owner_id === null ? null : String(body.owner_id)
    }
    const role = body.role ?? before?.role ?? (set.external_id ? 'user' : set.email ? 'user' : 'lead')
    if (before === null && !set.email && !set.external_id) throw invalid('contact must have at least an email or external_id')
    const same = contacts.find(one => one !== before && one.role === 'user' && role === 'user' && ((set.email && one.email === set.email) || (set.external_id && one.external_id === set.external_id)))
    if (same) throw new No(409, 'conflict', `A contact matching those details already exists with id=${same.id}`)
    if (role === 'user' || role === 'lead') set.role = role
    if (body.custom_attributes !== undefined) set.custom = customOf(CONTACT_FIELDS, body.custom_attributes, before?.custom ?? new Map(), 'Custom attribute', 'name')
    return set as Partial<Contact>
  }
  const COMPANY_NAMES = ['name', 'plan', 'size', 'website', 'industry', 'monthly_spend', 'custom_attributes']
  function companyChanges(body: Input, before: Company | null): Partial<Company> {
    const set: Record<string, unknown> = {}
    for (const name of ['name', 'plan', 'website', 'industry']) if (body[name] !== undefined) set[name] = textOf(body, name)
    for (const name of ['size', 'monthly_spend']) {
      if (body[name] === undefined) continue
      if (typeof body[name] !== 'number') throw new No(400, 'type_mismatch', `${name} is not an integer`)
      set[name] = Math.trunc(body[name] as number)
    }
    if (typeof set.name === 'string') set.name = set.name.trim()
    if (body.custom_attributes !== undefined) set.custom = customOf(COMPANY_FIELDS, body.custom_attributes, before?.custom ?? new Map(), 'Custom attribute', 'name')
    return set as Partial<Company>
  }
  function ticketChanges(type: TicketType, attributes: unknown, before: Ticket | null): Partial<Ticket> {
    if (attributes !== undefined && !isRecord(attributes)) throw invalid('ticket_attributes must be a hash')
    const { _default_title_: title, _default_description_: text, ...own } = (attributes ?? {}) as Input
    if ([title, text].some(one => one !== undefined && one !== null && typeof one !== 'string')) throw new No(400, 'type_mismatch', 'The title and the description are strings')
    const custom = customOf(type.fields, own, before?.custom ?? new Map(), 'Ticket attribute', 'id', type.name)
    const empty = before ? [] : [...(title ? [] : ['_default_title_']), ...type.fields.filter(one => one.isNeeded && (custom.get(one.name) ?? null) === null).map(({ name }) => name)]
    if (empty.length > 0) throw invalid(`Missing required attributes: ${empty.join(', ')}`)
    return { custom, ...(title !== undefined && { title: String(title ?? '') }), ...(text !== undefined && { text: String(text ?? '') }) }
  }
  /** "The ID of the admin or team to which the ticket is assigned. Set this 0 to unassign it." */
  function assign(ticket: Ticket, value: unknown): void {
    const to = String(value)
    if (to === '0') Object.assign(ticket, { admin: '0', team: '0' })
    else if (TEAMS.some(({ id }) => id === to)) ticket.team = to
    else ticket.admin = adminIn(to, 'Assignee not found')
  }
  function makeTicket(body: Input): Ticket {
    if (body.ticket_type_id === undefined) throw missing('ticket_type_id')
    const type = TYPES.find(({ id }) => String(id) === String(body.ticket_type_id))
    if (!type) throw invalid('Invalid ticket type')
    const wanted = Array.isArray(body.contacts) ? body.contacts : []
    // "Currently only one is allowed. Required for Customer and Back-office ticket types"
    if ((type.category !== 'Tracker' && wanted.length === 0) || wanted.length > 1) throw missing('contacts')
    const at = body.created_at ?? second()
    // Not documented that a time to come is refused
    if (typeof at !== 'number' || !Number.isInteger(at) || at > second() + 60) throw invalid('created_at is invalid')
    const set = ticketChanges(type, body.ticket_attributes, null)
    const { admin_assignee_id: admin, team_assignee_id: team } = isRecord(body.assignment) ? body.assignment : {}
    if (team !== undefined && !TEAMS.some(({ id }) => id === team)) throw new No(404, 'assignee_not_found', 'Assignee not found')
    const to = admin === undefined ? '0' : adminIn(admin, 'Assignee not found')
    const customers = wanted.map((one) => {
      if (!isRecord(one) || Object.keys(one).length !== 1) throw invalid('contacts is a list with one id, external_id or email in each')
      const found = contacts.find(contact => (one.id !== undefined && contact.id === one.id) || (one.external_id !== undefined && contact.external_id === one.external_id) || (typeof one.email === 'string' && contact.email === one.email.toLowerCase()))
      if (found) return found.id
      // "If a contact with this email does not exist, one will be created."
      if (typeof one.email !== 'string' || !/^[^\s@]+@[^\s@]+$/.test(one.email)) throw invalid('User Not Found')
      const made: Contact = { id: hexId(`contact/new/${around.next()}`), role: 'user', email: one.email.toLowerCase(), name: null, phone: null, external_id: null, owner_id: null, language_override: null, companies: [], custom: new Map(), madeAt: second(), changedAt: second() }
      contacts.push(made)
      return made.id
    })
    const ticket: Ticket = { id: nextId(), number: tickets.length + 1, type, state: STATES[0].id, isOpen: true, title: '', text: '', customers, company: (body.company_id as string | undefined) ?? null, admin: to, team: (team as string | undefined) ?? '0', custom: new Map(), parts: [], madeAt: at, changedAt: second(), ...set }
    tickets.push(ticket)
    return ticket
  }

  // ── The addresses ───────────────────────────────────────────────────────────────

  function api(call: AppCall): Answer {
    const by = asks(call)
    const { method, path, query } = call
    const at = (wanted: string, pattern: string) => (method === wanted ? partsOf(path, pattern) : null)
    const good = (body: unknown): Answer => ({ status: 200, body })
    const talk = (id: string) => talks.find(one => one.id === id) ?? (() => { throw notFound() })()
    const ticket = (id: string) => tickets.find(one => one.id === id) ?? (() => { throw notFound() })()
    const contact = (id: string) => contactOf(id) ?? (() => { throw notFound('User Not Found') })()
    const company = (id: string) => companies.find(one => one.id === id) ?? (() => { throw new No(404, 'company_not_found', 'Company Not Found') })()
    const isEscaped = query.get('escape_identity') !== 'false'
    const adminShown = (person: Person) => ({ type: 'admin', id: adminId(person), email: person.email, name: person.name, away_mode_enabled: false, away_mode_reassign: false, has_inbox_seat: true, team_ids: [TEAMS[0]!.id] })
    let parts: Record<string, string> | null

    if (at('GET', '/me')) return good({ type: 'admin', id: adminId(by), email: by.email, name: by.name, email_verified: true, has_inbox_seat: true, app: { type: 'app', id_code: 'acme', name: 'Acme', created_at: 1_734_537_243, secure: false, identity_verification: false, timezone: 'Europe/Berlin', region: 'US' } })
    if (at('GET', '/admins')) return good({ type: 'admin.list', admins: adminsOf().map(adminShown) })
    if (at('GET', '/teams')) return good({ type: 'team.list', teams: TEAMS.map(team => ({ type: 'team', ...team, admin_ids: adminsOf().map(person => Number(adminId(person))) })) })
    if (at('GET', '/tags')) return good({ type: 'list', data: TAGS.map(tag => ({ type: 'tag', ...tag })) })
    if (at('GET', '/ticket_types')) return good({ type: 'list', data: TYPES.map(typeShown) })
    if (at('GET', '/data_attributes')) {
      const model = query.get('model')
      if (model !== 'contact' && model !== 'company') throw invalid(`model=${model} is no longer supported. Use GET /conversations/attributes instead.`, 422)
      const usual = ['name', 'email'].map(name => ({ ...attributeShown(model, { name, type: 'string' }), custom: false }))
      return good({ type: 'list', data: [...usual, ...(model === 'contact' ? CONTACT_FIELDS : COMPANY_FIELDS).map(one => attributeShown(model, one))] })
    }
    if (at('GET', '/conversations/attributes'))
      return good({
        type: 'list', data: CONVERSATION_FIELDS.map(({ name, type, choices }) => ({
          type: 'conversation_attribute', id: deskId('intercom/conversation-attribute', name), name, description: '', data_type: type, required: false, visible_to_team_ids: [], archived: false, created_at: 1_734_537_866, updated_at: 1_734_537_866, admin_id: null,
          ...(type === 'string' && { multiline: false }), ...(choices && { options: choices.map(label => ({ id: uuidOf(`intercom/conversation/${name}/${label}`), label, archived: false })) }),
        })),
      })
    if (at('GET', '/macros')) return good({ type: 'list', data: MACROS.map(({ id, name, html: body, text }) => ({ type: 'macro', id: String(deskId('intercom/macro', id)), name, body, body_text: text, created_at: '2027-01-02T10:00:00.000Z', updated_at: '2027-01-05T10:00:00.000Z', visible_to: 'everyone', visible_to_team_ids: [], available_on: ['inbox'] })), pages: { type: 'pages', per_page: 50, next: null } })

    if (at('POST', '/conversations/search')) return search(call, talks, TALK_LOOKS, { behindMs: OTHERS_BEHIND_MS, most: 150, name: 'conversations', type: 'conversation.list', show: one => talkShown(one) })
    if ((parts = at('POST', '/conversations/{id}/reply'))) {
      const found = talk(parts.id!)
      reply(call, found)
      return good(talkShown(found, { parts: found.parts }))
    }
    if ((parts = at('POST', '/conversations/{id}/parts'))) {
      const found = talk(parts.id!)
      manage(call, found)
      return good(talkShown(found, { parts: found.parts }))
    }
    if ((parts = at('POST', '/conversations/{id}/tags') ?? at('DELETE', '/conversations/{id}/tags/{tag}'))) {
      const found = talks.find(one => one.id === parts!.id) ?? (() => { throw notFound('Conversation not found') })()
      const body = bodyOf(call, 'id', 'admin_id')
      const tag = TAGS.find(({ id }) => id === (parts!.tag ?? body.id))
      if (!tag) throw notFound('Tag not found')
      adminIn(body.admin_id)
      if (method === 'DELETE' && !found.tags.includes(tag.id)) throw notFound('Tag not found')
      found.tags = [...found.tags.filter(id => id !== tag.id), ...(method === 'POST' ? [tag.id] : [])]
      touch(found)
      return good({ type: 'tag', ...tag })
    }
    if ((parts = partsOf(path, '/conversations/{id}'))) {
      const found = talk(parts.id!)
      if (method === 'GET') {
        const since = Number(query.get('parts_created_after') ?? 0)
        // "Without `page`, the response returns the 500 most recent conversation parts."
        return good(talkShown(found, { isPlain: query.get('display_as') === 'plaintext', parts: found.parts.filter(({ at: said }) => said >= since).slice(-500) }))
      }
      if (method === 'PUT') {
        const body = bodyOf(call, 'title', 'read', 'custom_attributes', 'company_id')
        const custom = customOf(CONVERSATION_FIELDS, body.custom_attributes ?? {}, found.custom, 'Conversation attribute', 'name')
        if (body.title !== undefined) found.title = textOf(body, 'title') ?? null
        found.custom = custom
        touch(found)
        return good(talkShown(found, { parts: found.parts }))
      }
    }

    if (at('POST', '/tickets/search')) return search(call, tickets, TICKET_LOOKS, { behindMs: OTHERS_BEHIND_MS, most: 150, name: 'tickets', type: 'ticket.list', show: ticketShown })
    if (at('POST', '/tickets')) return good(ticketShown(makeTicket(bodyOf(call, 'ticket_type_id', 'contacts', 'company_id', 'created_at', 'ticket_attributes', 'assignment'))))
    if ((parts = at('POST', '/tickets/{id}/reply'))) return good(partShown(reply(call, ticket(parts.id!)), 'ticket_part'))
    if ((parts = partsOf(path, '/tickets/{id}'))) {
      const found = ticket(parts.id!)
      if (method === 'GET') return good(ticketShown(found))
      if (method === 'PUT') {
        const body = bodyOf(call, 'ticket_attributes', 'ticket_state_id', 'open', 'admin_id', 'assignee_id', 'company_id')
        const set = ticketChanges(found.type, body.ticket_attributes, found)
        const state = body.ticket_state_id === undefined ? null : STATES.find(({ id }) => id === String(body.ticket_state_id))
        if (state === undefined) throw new No(400, 'ticket_state_id_invalid', 'Ticket state id is not valid or is not associated with the ticket type.')
        if (body.open !== undefined && typeof body.open !== 'boolean') throw new No(400, 'type_mismatch', 'open is not a boolean')
        if (body.admin_id !== undefined) adminIn(body.admin_id)
        if (body.assignee_id !== undefined) assign(found, body.assignee_id)
        Object.assign(found, set, state && { state: state.id }, body.open !== undefined && { isOpen: body.open })
        touch(found)
        return good(ticketShown(found))
      }
      if (method === 'DELETE') {
        tickets = tickets.filter(one => one !== found)
        return good({ id: found.id, object: 'ticket', deleted: true })
      }
    }

    if (at('POST', '/contacts/search')) return search(call, contacts, CONTACT_LOOKS, { behindMs: CONTACTS_BEHIND_MS, most: 150, name: 'data', type: 'list', show: one => contactShown(one, isEscaped) })
    if ((parts = at('GET', '/contacts/find_by_external_id/{id}'))) return good(contactShown(contacts.find(one => one.role === 'user' && one.external_id === parts!.id) ?? contact(''), isEscaped))
    if (at('POST', '/contacts')) {
      const set = contactChanges(bodyOf(call, ...CONTACT_NAMES), null)
      const made: Contact = { id: hexId(`contact/new/${around.next()}`), role: 'user', email: null, name: null, phone: null, external_id: null, owner_id: null, language_override: null, companies: [], custom: new Map(), madeAt: second(), changedAt: second(), ...set }
      contacts.push(made)
      return good(contactShown(made, true))
    }
    if ((parts = partsOf(path, '/contacts/{id}'))) {
      const found = contact(parts.id!)
      if (method === 'GET') return good(contactShown(found, isEscaped))
      if (method === 'PUT') {
        Object.assign(found, contactChanges(bodyOf(call, ...CONTACT_NAMES), found))
        touch(found)
        return good(contactShown(found, true))
      }
      if (method === 'DELETE') {
        contacts = contacts.filter(one => one !== found)
        return good({ type: 'contact', id: found.id, external_id: found.external_id, deleted: true })
      }
    }

    if ((parts = at('POST', '/contacts/{id}/companies') ?? at('DELETE', '/contacts/{id}/companies/{company}'))) {
      const found = contact(parts.id!)
      const id = parts.company ?? textOf(bodyOf(call, 'id'), 'id')
      if (!id) throw new No(400, 'parameter_not_found', 'company not specified')
      const one = company(id)
      if (method === 'DELETE' && !found.companies.includes(one.id)) throw new No(404, 'company_not_found', 'Company Not Found')
      found.companies = [...found.companies.filter(there => there !== one.id), ...(method === 'POST' ? [one.id] : [])]
      touch(found)
      return good(companyShown(one))
    }

    // "does not include companies who have no associated users in search results"
    if (at('POST', '/companies/search')) return search(call, companies.filter(({ id }) => contacts.some(one => one.companies.includes(id))), COMPANY_LOOKS, { behindMs: OTHERS_BEHIND_MS, most: 150, name: 'data', type: 'list', show: companyShown })
    if (at('GET', '/companies')) {
      const id = query.get('company_id')
      if (id === null) throw missing('company_id')
      return good(companyShown(companies.find(one => one.company_id === id) ?? company('')))
    }
    if (at('POST', '/companies')) {
      const body = bodyOf(call, 'company_id', ...COMPANY_NAMES)
      const id = textOf(body, 'company_id')
      if (!id) throw new No(400, 'bad_request', "bad 'company_id' parameter")
      // "if found, that company will be updated"
      const there = companies.find(one => one.company_id === id) ?? null
      const set = companyChanges(body, there)
      if (there) {
        Object.assign(there, set)
        touch(there)
        return good(companyShown(there))
      }
      const made: Company = { id: hexId(`company/new/${around.next()}`), company_id: id, name: '', plan: null, size: null, website: null, industry: null, monthly_spend: 0, custom: new Map(), madeAt: second(), changedAt: second(), ...set }
      companies.push(made)
      return good(companyShown(made))
    }
    if ((parts = partsOf(path, '/companies/{id}'))) {
      const found = company(parts.id!)
      if (method === 'GET') return good(companyShown(found))
      if (method === 'PUT') {
        Object.assign(found, companyChanges(bodyOf(call, ...COMPANY_NAMES), found))
        touch(found)
        return good(companyShown(found))
      }
      if (method === 'DELETE') {
        companies = companies.filter(one => one !== found)
        for (const one of contacts) one.companies = one.companies.filter(id => id !== found.id)
        return good({ type: 'company', id: found.id, deleted: true })
      }
    }

    if (at('GET', '/articles/search')) {
      const words = plainText(query.get('phrase') ?? '').split(/\s+/).filter(word => word !== '')
      const state = query.get('state') ?? 'published'
      const page = Number(query.get('page') ?? 1)
      const size = Number(query.get('per_page') ?? 10)
      const found = ARTICLES.filter(one => (state === 'all' || one.state === state) && words.every(word => plainText(`${one.title} ${one.html}`).includes(word)))
      const { part } = pageOf(found, (page - 1) * size, size)
      // "If no articles match the search, `data` is an empty array rather than an object."
      return good({ type: 'list', total_count: found.length, data: found.length === 0 ? [] : { articles: part.map(articleShown), highlights: [] }, pages: { type: 'pages', page, total_pages: Math.ceil(found.length / size), per_page: size } })
    }
    if ((parts = at('GET', '/articles/{id}'))) return good(articleShown(ARTICLES.find(({ id }) => id === parts!.id) ?? (() => { throw notFound() })()))
    throw notFound()
  }

  const refusal = ({ status, code, message, headers }: No): Answer => ({ status, headers, body: { type: 'error.list', request_id: uuidOf(`intercom/request/${around.next()}`), errors: [{ code, message }] } })
  /** For whoever gives a command: the refusal in words. */
  function spoken<T>(work: () => T): T {
    try {
      return work()
    } catch (error) {
      if (error instanceof No) throw new BadCommand(error.message)
      throw error
    }
  }
  /** The conversation or the ticket that a command means: by its number, its subject or its title. */
  function meant<T extends Talk | Ticket>(all: readonly T[], input: Input, name: string): T {
    const text = String(input[name] ?? '')
    const found = all.find(one => one.id === text || ('subject' in one ? one.subject : (one as Ticket).title) === text)
    if (!found) throw new BadCommand(`there is no ${name} ${JSON.stringify(text.slice(0, 60))}`)
    return found
  }
  const saidIn = (parts: readonly Part[]) => parts.filter(({ html: body }) => body !== null).map(({ id, by, html: body, kind, at }) => ({ id, from: authorOf(by).email, text: readable(body!), isPublic: kind !== 'note', at: shownTime(at) }))
  const nameOf = (all: ReadonlyArray<{ id: string; name: string }>, id: string) => all.find(one => one.id === id)?.name ?? null
  reset()

  return {
    name: 'intercom',
    label: 'Intercom: conversations, notes, tickets and customers',
    hosts: [HOST, CDN, STORE],
    fixed: [`${HOST}/conversations/search`, `${HOST}/conversations/attributes`, `${HOST}/tickets/search`, `${HOST}/contacts/search`, `${HOST}/companies/search`, `${HOST}/articles/search`],
    handle(call) {
      if (call.host === CDN || call.host === STORE) return store.give(call)
      try {
        return api(call)
      } catch (error) {
        if (error instanceof No) return refusal(error)
        throw error
      }
    },
    failure(kind, call) {
      if (kind === 'limit_429') return refusal(tooMany())
      if (kind === 'error_500') return refusal(new No(500, 'server_error', 'Something went wrong (ordered)'))
      const key = bearerOf(call.headers.authorization)
      if (key !== null) ended.add(key)
      return refusal(new No(401, 'unauthorized', 'Access Token Invalid'))
    },
    state: () => ({
      conversations: talks.map(({ id, customer, subject, html: body, state, title, admin, team, tags, custom, parts, madeAt, changedAt }) => ({
        id, customer: contactOf(customer)?.email ?? null, customer_id: customer, subject, text: readable(body), state, title, assignee: personWith(admin)?.email ?? null, team: nameOf(TEAMS, team), tags: tags.map(tag => nameOf(TAGS, tag)), fields: Object.fromEntries(custom), messages: saidIn(parts),
        made_at: shownTime(madeAt), changed_at: shownTime(changedAt),
      })),
      tickets: tickets.map(({ id, type, state, isOpen, title, text, customers, admin, team, custom, parts, madeAt, changedAt }) => ({
        id, type: type.name, type_id: String(type.id), state: stateOf(state).name, open: isOpen, title, text, customers: customers.map(one => contactOf(one)?.email ?? null), assignee: personWith(admin)?.email ?? null, team: nameOf(TEAMS, team), fields: Object.fromEntries(custom), messages: saidIn(parts), made_at: shownTime(madeAt), changed_at: shownTime(changedAt),
      })),
      sent,
      customers: contacts.map(({ id, name, email, external_id: ours, custom }) => ({ id, name, email, external_id: ours, fields: Object.fromEntries(custom) })),
      companies: companies.map(({ id, company_id: ours, name, custom }) => ({ id, company_id: ours, name, fields: Object.fromEntries(custom) })),
      teams: TEAMS, tags: TAGS, colleagues: Object.fromEntries(adminsOf().map(person => [person.key, adminId(person)])),
      only_read: [...onlyRead],
    }),
    signIns: () => ({ 'access token of the app, in the name of the colleague who installed it': Object.fromEntries(adminsOf().map(({ key, email }) => [email, deskToken('intercom', key)])) }),
    guide: {
      follows: [`${DOCS}/errors/error-codes`, `${DOCS}/errors/rate-limiting`, `${API}/conversations`, `${API}/tickets`, `${API}/ticket-types`, `${API}/contacts`, `${API}/companies`, `${API}/data-attributes`, `${API}/articles`, `${API}/macros`],
      read: '2026-12-28',
      notPlayed: ['the hosts of Europe and Australia', 'OAuth: it is for programs that reach the workspaces of others', 'side conversations, ratings, merged and archived contacts, custom objects, calls, news and Fin', 'webhooks: whoever wants news asks for them', 'the other versions of the API'],
      refusals: [
        { what: 'A token that is unknown or was taken back', answer: '401 unauthorized', document: `${DOCS}/errors/error-codes` },
        { what: 'A change with a token whose app may only read', answer: '401 token_unauthorized', document: `${API}/contacts/createcontact` },
        { what: 'A call without the version 2.19 of the API', answer: '400 intercom_version_invalid', document: `${DOCS}/errors/error-codes` },
        { what: 'An attribute that nobody has made, or a value of another kind', answer: '400 parameter_invalid, with its name', document: `${API}/contacts/createcontact` },
        { what: 'A second customer with the same mail address', answer: '409 conflict, with the number of the first one', document: `${API}/contacts/createcontact` },
        { what: 'An answer to the customer on a ticket that only colleagues see', answer: '400 parameter_mismatch', document: `${API}/tickets/replyticket` },
        { what: 'Somebody has the conversation already', answer: '422 conversation_already_assigned_to_assignee', document: `${API}/conversations/manageconversation` },
        { what: 'A search for a field that it does not know', answer: '400 invalid_field', document: `${API}/tickets/searchtickets` },
        { what: 'A search for a customer who is less than three minutes old', answer: '200, without them', document: `${API}/contacts/searchcontacts` },
        { what: 'More than 1,000 calls in a minute', answer: '429 with X-RateLimit-Reset, and without Retry-After', document: `${DOCS}/errors/rate-limiting` },
      ],
    },
    commands: {
      ...store.commands,
      write: {
        takes: '{ "customer": "kim", "text": "It is hot" or "html": "<p>…<img src=\\"cid:shot\\"></p>", "files"?: [{ "name": "a.png", "base64": "…", "cid"?: "shot" }], "subject"?: "My printer", "conversation"?: "<number or subject>", "ticket"?: "<number or title>" }: the customer writes, a new conversation or once more in one',
        run(input) {
          onlyFields(input, 'customer', 'text', 'html', 'files', 'subject', 'conversation', 'ticket')
          const by = { type: 'user', id: contactIn(input).id } as const
          const place = input.conversation !== undefined ? meant(talks, input, 'conversation') : input.ticket !== undefined ? meant(tickets, input, 'ticket') : null
          const { text, html: page, files: given } = input
          if (!place) return { conversation: beginTalk({ customer: input.customer, text, html: page, files: given, ...(input.subject !== undefined && { subject: input.subject }) }, second()).id }
          if (!('type' in place)) (place as Talk).state = 'open'
          const { html: body, files } = store.taken({ text, html: page, files: given }, asHtml)
          return { message: say(place, by, 'comment', body, files).id }
        },
      },
      fill_in: {
        takes: '{ "customer": "kim", "type"?: "Repair", "title": "The printer burns", "text"?: "…", "fields"?: { "Serial number": "X-17" }, "files"?: [{ "name": "a.png", "base64": "…" }] }: the customer fills in the form of a ticket, with photos',
        run: (input) => ({ ticket: beginTicket({ fields: { 'Serial number': 'X-19' }, ...input }, second()).id }),
      },
      change: {
        takes: '{ "person": "mia", "conversation"?: "<number or subject>", "ticket"?: "<number or title>", "state"?: "closed" or "Resolved", "answer"?: "…", "note"?: "…" }: a colleague works in Intercom',
        run(input) {
          onlyFields(input, 'person', 'conversation', 'ticket', 'state', 'answer', 'note')
          const person = adminsOf().find(one => one === personOf(input.person))
          if (!person) throw new BadCommand('this person has no seat in this Intercom')
          const by = { type: 'admin', id: adminId(person) } as const
          const place = input.ticket === undefined ? meant(talks, input, 'conversation') : meant(tickets, input, 'ticket')
          if (input.state !== undefined) {
            if ('type' in place) {
              const state = oneOf(STATES, input, 'state')!
              Object.assign(place, { state: state.id, isOpen: state.category !== 'resolved' })
            } else if (['open', 'closed'].includes(input.state as string)) (place as Talk).state = input.state as 'open' | 'closed'
            else throw new BadCommand('state is open or closed')
            touch(place)
          }
          const [answer, note] = [maybeText(input, 'answer'), maybeText(input, 'note')]
          if (answer !== undefined) say(place, by, 'comment', asHtml(answer))
          if (note !== undefined) say(place, by, 'note', asHtml(note))
        },
      },
      scopes: {
        takes: '{ "person": "mia", "only_reads": true }: whether the app of this person has only the scopes for reading',
        run(input) {
          onlyFields(input, 'person', 'only_reads')
          const { key } = personOf(input.person)
          if (typeof input.only_reads !== 'boolean') throw new BadCommand('only_reads is true or false')
          if (input.only_reads) onlyRead.add(key)
          else onlyRead.delete(key)
        },
      },
      revoke: {
        takes: '{ "person": "mia" }: the person makes a new token, and the old one ends',
        run(input) {
          onlyFields(input, 'person')
          ended.add(deskToken('intercom', personOf(input.person).key))
        },
      },
    },
    messages: () => [...talks.map(one => ({ place: one.subject || readable(one.html).slice(0, 40), by: one.customer, text: readable(one.html), one })), ...tickets.map(one => ({ place: one.title, by: one.customers[0] ?? '', text: one.text, one }))].flatMap(({ place, by, text, one }) => [
      { at: shownTime(one.madeAt), from: contactOf(by)?.name ?? '', place, text },
      ...one.parts.filter(({ html: body }) => body !== null).map(({ by: who, html: body, kind, at }) => ({ at: shownTime(at), from: authorOf(who).name ?? '', place, text: readable(body!), more: kind === 'note' ? 'a note for colleagues' : '' })),
    ]),
    begin(start) {
      if (!isRecord(start) || Object.keys(start).some(name => name !== 'conversations' && name !== 'tickets') || Object.values(start).some(all => !Array.isArray(all) || all.some(one => !isRecord(one)))) throw new BadCommand('intercom begins with { "conversations": [{ "customer": "kim", "text": "It is hot" }], "tickets": [{ "type": "Repair", "title": "My printer", "fields": { "Serial number": "X-1" } }] }')
      talks = []
      tickets = []
      // an hour ago, so that the search knows them
      for (const one of (start.conversations ?? []) as Input[]) beginTalk(one, second() - 3_600)
      for (const one of (start.tickets ?? []) as Input[]) beginTicket(one, second() - 3_600)
    },
    reset,
  }
}
