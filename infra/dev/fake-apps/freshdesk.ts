/**
 * A made-up Freshdesk (CNX-8, #2016): tickets with answers and notes, the fields of a company, customers and their companies, prepared
 * answers, help articles, and a search that needs a while.
 *
 * An answer goes to the customer as a mail. So the state has a list of `mails`: a note that stands there would be a mistake that nobody can
 * take back. Sources: `guide` at the end of this file. Where a document leaves something open, the code says `Not documented` and takes the
 * stricter way.
 */
import { BadCommand, basicOf, isRecord, jsonOf, mediaType, onlyFields, partsOf, PEOPLE, personOf, textIn, type Answer, type AppCall, type AppService, type Around, type Input, type Person } from './core.ts'
import { COMPANIES, customerOf, CUSTOMERS, type DeskFile, DeskFiles, deskId, deskToken, inSeconds, maybeText, pageOf, plainText, sizeOf } from './desk.ts'
import { html } from './oauth.ts'

export const DEV_FRESHDESK = { site: 'acme' } as const

const DOCS = 'https://developers.freshdesk.com/api/'
const HOST = `${DEV_FRESHDESK.site}.freshdesk.com`
/** Where the files of the customers in Europe lie, and where a picture that stands in a text is asked for. */
const STORE = `${DEV_FRESHDESK.site}.attachments-euc9.freshdesk.com`
const INLINE = 'attachment.freshdesk.com'
/** "the updates will take a few minutes to get indexed, after which it will be available through API" */
const INDEX_MS = 3 * 60_000
/** "By default, only tickets that have been created within the past 30 days will be returned." */
const USUAL_DAYS = 30
/** The field in which an app writes its own number. An administrator makes it. */
const MARK = 'cf_nexgile_attempt'

const TYPES = ['Question', 'Incident', 'Problem', 'Feature Request']
/** Status 6 is one that this company has made. */
const STATUSES: ReadonlyArray<readonly [number, string]> = [[2, 'Open'], [3, 'Pending'], [4, 'Resolved'], [5, 'Closed'], [6, 'Waiting on Customer']]

type Kind = 'tickets' | 'contacts' | 'companies'
type FieldValue = string | number | boolean | null
interface Field { name: string; label: string; type: string; choices?: readonly string[]; tree?: Readonly<Record<string, readonly string[]>>; behind?: string; description?: string; isNeeded?: true }
const FIELDS: Readonly<Record<Kind, readonly Field[]>> = {
  tickets: [
    { name: MARK, label: 'nexgile_attempt', type: 'custom_text' },
    { name: 'cf_contract', label: 'Contract', type: 'custom_dropdown', choices: ['Gold', 'Silver', 'Ohne Vertrag'], description: 'Which contract the customer has' },
    { name: 'cf_machine', label: 'Machine', type: 'nested_field', tree: { Printer: ['Laser', 'Ink'], Scanner: ['Flat'] } },
    { name: 'cf_model', label: 'Model', type: 'nested', behind: 'cf_machine' },
    { name: 'cf_serial', label: 'Serial number', type: 'custom_text' },
    { name: 'cf_printers', label: 'Number of printers', type: 'custom_number' },
    { name: 'cf_refund', label: 'Refund in euros', type: 'custom_decimal' },
    { name: 'cf_visit', label: 'Day of the visit', type: 'custom_date' },
    { name: 'cf_on_site', label: 'On site', type: 'custom_checkbox' },
    { name: 'cf_history', label: 'What happened before', type: 'custom_paragraph' },
  ],
  contacts: [{ name: 'customer_number', label: 'Customer number', type: 'custom_text' }, { name: 'salutation', label: 'Salutation', type: 'custom_dropdown', choices: ['Frau', 'Herr'] }],
  companies: [{ name: 'region', label: 'Region', type: 'custom_dropdown', choices: ['Nord', 'Süd'], isNeeded: true }, { name: 'machines', label: 'Machines', type: 'custom_number' }],
}

const GROUPS = [['Support', 'The first line'], ['Billing', null]].map(([name, about]) => ({ id: deskId('freshdesk/group', name!), name: name!, about: about! as string | null }))
interface Contact { id: number; name: string; email: string | null; phone: string | null; mobile: string | null; job_title: string | null; company_id: number | null; language: string; description: string | null; custom: Map<string, FieldValue>; createdAt: string; updatedAt: string; deleted?: true }
interface Company { id: number; name: string; domains: string[]; description: string | null; note: string | null; industry: string | null; custom: Map<string, FieldValue>; createdAt: string; updatedAt: string }
/** `html`: a pasted picture stands there by its `cid`, until somebody asks for the message. */
interface Message { id: number; author: number; html: string; files: DeskFile[]; isPrivate: boolean; incoming: boolean; at: string }
interface Ticket {
  id: number; subject: string; html: string; files: DeskFile[]; status: number; priority: number; type: string | null; tags: string[]; requester: number; responder: number | null; group: number | null; company: number | null
  custom: Map<string, FieldValue>; messages: Message[]; createdAt: string; updatedAt: string; dueBy: string; deleted?: true
}

const PREPARED = [
  { folder: 'Printers', id: 'plug', title: 'Pull the plug', text: 'Hallo {{ticket.requester.name}}, bitte ziehen Sie den Stecker.' },
  { folder: 'Printers', id: 'paper', title: 'Paper jam', text: 'Open the lid & take the paper out.' },
  { folder: 'Money', id: 'refund', title: 'Refund', text: 'We pay a refund within 14 days.' },
  { folder: 'Empty', id: null, title: '', text: '' },
]
const FOLDERS = [...new Set(PREPARED.map(({ folder }) => folder))].map(name => ({ id: deskId('freshdesk/folder', name), name, answers: PREPARED.filter(({ folder, id }) => folder === name && id !== null) }))
const ARTICLES = [
  { key: 'fire', title: 'Was tun, wenn der Drucker brennt?', html: '<p>Ziehen Sie den Stecker &amp; rufen Sie uns an.</p>', status: 2, tags: ['printer', 'safety'] },
  { key: 'refund', title: 'How a refund works', html: '<p>We pay a refund within <strong>14 days</strong>.</p>', status: 2, tags: ['refund'] },
  { key: 'draft', title: 'Refund, new rules', html: '<p>Not decided yet.</p>', status: 1, tags: ['refund'] },
].map(one => ({ ...one, id: deskId('freshdesk/article', one.key) }))

/** An error in the words of the API. */
class No extends Error {
  constructor(readonly status: number, readonly body: Record<string, unknown> | undefined, readonly headers: Record<string, string> = {}) {
    super(JSON.stringify(body ?? {}))
  }
}
const invalid = (field: string, message: string, code = 'invalid_value', status = 400, more: Record<string, unknown> = {}) => new No(status, { description: 'Validation failed', errors: [{ field, message, code, ...more }] })
const missing = (field: string) => invalid(field, 'It should not be blank as this is a mandatory field', 'missing_field')
const wrongType = (field: string, wanted: string) => invalid(field, `It should be a/an ${wanted}`, 'datatype_mismatch')
const notFound = () => new No(404, undefined)
const tooMany = (seconds: number) => new No(429, { message: 'You have exceeded the limit of requests per minute' }, { 'retry-after': String(seconds) })

const asHtml = (text: string): string => `<div>${text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('\n', '<br>')}</div>`
/** What a customer reads in a mail program, and what stands in "body_text". */
const readable = (text: string): string => text.replace(/<br\s*\/?>/gi, '\n').replace(/<\/(?:p|div)>\s*(?=<)/gi, '\n').replace(/<[^>]*>/g, '').replaceAll('&lt;', '<').replaceAll('&gt;', '>').replaceAll('&quot;', '"').replaceAll('&nbsp;', ' ').replaceAll('&amp;', '&').trim()

const agentsOf = () => PEOPLE.filter(({ outside, email }) => !outside && email.endsWith('@acme.test'))
const START_FIELDS = ['id', 'customer', 'subject', 'text', 'html', 'files', 'status', 'priority', 'type', 'tags', 'group', 'assignee', 'fields'] as const

export function createFreshdesk(around: Around): AppService {
  const { now, limits } = around
  const store = new DeskFiles(around, 300)
  let contacts: Contact[]
  let companies: Company[]
  let tickets: Ticket[]
  let mails: Array<{ to: string; ticket: number; text: string; at: string }>
  /** The tickets as the search knows them: each time a ticket changes, how it stood then. */
  let index: Map<number, Array<{ at: number; as: Ticket | null }>>
  let hasMark: boolean
  /** Keys that ended, and the people whose role lets them only read. */
  let ended: Set<string>
  let onlyRead: Set<string>

  const nextId = () => 35_000_000 + around.next()
  const stamp = (at = now()) => inSeconds(at)
  const agentId = (person: Person) => deskId('freshdesk/agent', person.email)
  const agentOf = (id: number | null) => agentsOf().find(person => agentId(person) === id)
  const contactOf = (id: number | null) => contacts.find(one => one.id === id)
  const fieldsOf = (kind: Kind) => FIELDS[kind].filter(({ name }) => name !== MARK || hasMark)

  function reset(): void {
    const old = stamp(new Date(now().getTime() - 400 * 86_400_000))
    store.reset()
    hasMark = true
    ended = new Set()
    onlyRead = new Set()
    companies = COMPANIES.map(({ key, name, domain }) => ({ id: deskId('freshdesk/company', key), name, domains: [domain], description: null, note: null, industry: null, custom: new Map([['region', 'Nord']]), createdAt: old, updatedAt: old }))
    contacts = CUSTOMERS.map(({ name, email, phone, company, language }) => ({
      id: deskId('freshdesk/contact', email), name, email, phone: phone || null, mobile: null, job_title: null, company_id: company === null ? null : deskId('freshdesk/company', company), language, description: null, custom: new Map(), createdAt: old, updatedAt: old,
    }))
    tickets = []
    mails = []
    index = new Map()
    const before = (days: number) => stamp(new Date(now().getTime() - days * 86_400_000))
    begin({ customer: 'kim', subject: 'Hilfe, mein Drucker brennt! 🔥', text: 'Die Farben sind sehr schön.\nWas soll ich tun?', status: 'Open', priority: 3, type: 'Incident', tags: ['vip'], group: 'Support', assignee: 'mia', fields: { cf_contract: 'Gold', cf_machine: 'Printer', cf_model: 'Laser', cf_serial: 'DR-4711', cf_printers: 3, cf_on_site: true } }, before(3))
    begin({ customer: 'una', subject: 'Order "2027/03" is late', text: "Where is my order? It's been two weeks.", status: 'Pending', type: 'Question', group: 'Support', assignee: 'eddie' }, before(5))
    begin({ customer: 'otto', subject: 'Refund', text: 'I would like my money back.', group: 'Billing', fields: { cf_refund: 49.9 } }, before(1))
    begin({ customer: 'kim2', subject: 'Danke', text: 'Alles gut.', status: 'Closed' }, before(60))
  }

  function begin(input: Input, at: string): Ticket {
    onlyFields(input, ...START_FIELDS)
    const { id: requester, company_id: company } = contacts.find(({ email }) => email === customerOf(input.customer ?? 'kim').email)!
    const status = STATUSES.find(([, name]) => name === (input.status ?? 'Open'))
    if (!status) throw new BadCommand(`status is one of ${STATUSES.map(([, name]) => name).join(', ')}`)
    const priority = input.priority ?? 1
    if (typeof priority !== 'number' || ![1, 2, 3, 4].includes(priority)) throw new BadCommand('priority is a number from 1 to 4')
    if (input.type !== undefined && !TYPES.includes(input.type as string)) throw new BadCommand(`type is one of ${TYPES.join(', ')}`)
    const group = input.group === undefined ? null : GROUPS.find(({ name }) => name === input.group)
    if (group === undefined) throw new BadCommand(`group is one of ${GROUPS.map(({ name }) => name).join(', ')}`)
    if (input.tags !== undefined && (!Array.isArray(input.tags) || input.tags.some(tag => typeof tag !== 'string'))) throw new BadCommand('tags is a list of texts')
    if (input.fields !== undefined && !isRecord(input.fields)) throw new BadCommand('fields is an object, such as { "cf_contract": "Gold" }')
    const id = input.id === undefined ? nextId() : Number(input.id)
    if (!Number.isInteger(id) || tickets.some(ticket => ticket.id === id)) throw new BadCommand('id is a number that no other ticket has')
    const assignee = input.assignee === undefined ? null : agentId(personOf(input.assignee))
    const custom = spoken(() => customOf('tickets', (input.fields ?? {}) as Input, new Map()))
    const { html: page, files } = store.taken(input.html === undefined ? { text: input.text ?? '', files: input.files } : input, asHtml)
    const ticket: Ticket = { id, subject: textIn(input, 'subject'), html: page, files, status: status[0], priority, type: (input.type as string | undefined) ?? null, tags: (input.tags as string[] | undefined) ?? [], requester, responder: assignee, group: group?.id ?? null, company, custom, messages: [], createdAt: at, updatedAt: at, dueBy: stamp(new Date(Date.parse(at) + 3 * 86_400_000)) }
    tickets.push(ticket)
    remember(ticket, Date.parse(at))
    return ticket
  }
  function remember(ticket: Ticket, at = now().getTime()): void {
    const copy = ticket.deleted ? null : { ...ticket, tags: [...ticket.tags], custom: new Map(ticket.custom) }
    index.set(ticket.id, [...(index.get(ticket.id) ?? []), { at, as: copy }])
  }

  // ── Who asks ───────────────────────────────────────────────────────────────────────

  function asks(call: AppCall): Person {
    const given = basicOf(call.headers.authorization)
    const person = agentsOf().find(({ key }) => deskToken('freshdesk', key) === given?.user)
    if (!person || ended.has(given!.user)) throw new No(401, { code: 'invalid_credentials', message: 'You have to be logged in to perform this action.' })
    // "400" for the plan Pro, for the whole account. Each thing that is embedded costs two more
    const embedded = call.method === 'GET' ? (call.query.get('include') ?? '').split(',').filter(one => one !== '').length : 0
    const wait = limits.take('freshdesk', 400, 400 / 60, 1 + 2 * embedded)
    if (wait !== null) throw tooMany(wait)
    if (call.method !== 'GET' && onlyRead.has(person.key)) throw new No(403, { code: 'access_denied', message: 'You are not authorized to perform this action.' })
    return person
  }

  // ── What it shows ───────────────────────────────────────────────────────────────────

  const link = (path: string) => `${around.at(HOST)}/api/v2${path}`
  /** A record has every field that is in use, and null in one that nobody has filled in. */
  const shownCustom = (kind: Kind, custom: Map<string, FieldValue>) => Object.fromEntries(fieldsOf(kind).map(({ name, type }) => [name, custom.get(name) ?? (type === 'custom_checkbox' ? false : null)]))
  /** A file at a message has its address for five minutes. One that stands in the text is not among them: only the text has its address, and that one says no name. */
  const filesOf = ({ files }: Pick<Ticket, 'files'>) => files.filter(({ cid }) => cid === null).map((file) => ({
    id: file.id, content_type: file.type, size: file.bytes.length, name: file.name, attachment_url: store.addressOf(file, STORE, 'data/helpdesk/attachments/production'), created_at: stamp(), updated_at: stamp(),
  }))
  const withPictures = ({ html: page, files }: Pick<Ticket, 'html' | 'files'>) => store.pageWith(page, files, (file) => `https://${INLINE}/inline/attachment?token=${Buffer.from(new URL(store.addressOf(file, STORE)).pathname + new URL(store.addressOf(file, STORE)).search).toString('base64url')}`)
  /** Not documented: whether the picture comes at once or from the store behind it. */
  const atPasted = ({ query, method }: AppCall): Answer => {
    const behind = Buffer.from(query.get('token') ?? '', 'base64url').toString()
    return method === 'GET' && behind.startsWith('/data/') ? { status: 302, headers: { location: `https://${STORE}${behind}` } } : html(404, 'Not here', '<h1>Not here</h1>')
  }
  const shown = (ticket: Ticket, include: readonly string[] = ['description']): Record<string, unknown> => ({
    cc_emails: [], fwd_emails: [], reply_cc_emails: [], ticket_cc_emails: [], fr_escalated: false, spam: false, email_config_id: null, group_id: ticket.group, priority: ticket.priority, requester_id: ticket.requester, responder_id: ticket.responder,
    source: 2, company_id: ticket.company, status: ticket.status, subject: ticket.subject, association_type: null, support_email: null, to_emails: null, product_id: null, id: ticket.id, type: ticket.type, due_by: ticket.dueBy, fr_due_by: ticket.dueBy, is_escalated: false,
    ...(include.includes('description') && { description: withPictures(ticket), description_text: readable(ticket.html), attachments: filesOf(ticket) }), custom_fields: shownCustom('tickets', ticket.custom), created_at: ticket.createdAt, updated_at: ticket.updatedAt, tags: ticket.tags,
    ...(ticket.deleted && { deleted: true }),
  })
  const shownMessage = (ticket: Ticket, { id, author, html: body, files, isPrivate, incoming, at }: Message) => ({
    body: withPictures({ html: body, files }), body_text: readable(body), id, incoming, private: isPrivate, user_id: author, support_email: null, source: isPrivate ? 2 : 0, category: isPrivate ? 2 : 3, ticket_id: ticket.id, to_emails: isPrivate ? [] : [contactOf(ticket.requester)?.email ?? ''],
    from_email: null, cc_emails: [], bcc_emails: [], created_at: at, updated_at: at, attachments: filesOf({ files }),
  })
  const shownContact = ({ custom, createdAt, updatedAt, deleted, ...contact }: Contact) => ({ active: false, address: null, view_all_tickets: false, other_companies: [], other_emails: [], time_zone: 'Berlin', twitter_id: null, tags: [], ...contact, custom_fields: shownCustom('contacts', custom), created_at: createdAt, updated_at: updatedAt, ...(deleted && { deleted: true }) })
  const shownCompany = ({ custom, createdAt, updatedAt, ...company }: Company) => ({ ...company, custom_fields: shownCustom('companies', custom), health_score: null, account_tier: null, renewal_date: null, created_at: createdAt, updated_at: updatedAt })
  const shownAgent = (person: Person) => ({ available: true, occasional: false, signature: null, group_ids: [], role_ids: [], id: agentId(person), ticket_scope: 1, created_at: '2026-01-05T08:00:00Z', updated_at: '2026-01-05T08:00:00Z', available_since: null, type: 'support_agent', contact: { active: true, email: person.email, job_title: null, language: 'en', last_login_at: null, mobile: null, name: person.name, phone: null, time_zone: 'Berlin', created_at: '2026-01-05T08:00:00Z', updated_at: '2026-01-05T08:00:00Z' } })
  const shownArticle = ({ id, title, html: body, status, tags }: (typeof ARTICLES)[number]) => ({ id, type: 1, category_id: 1, folder_id: 1, title, description: body, description_text: readable(body), status, tags, agent_id: agentId(personOf('adam')), hits: 3, thumbs_up: 0, thumbs_down: 0, created_at: '2027-01-02T10:00:00Z', updated_at: '2027-01-05T10:00:00Z' })
  function shownField(kind: Kind, { name, label, type, choices, tree, description = '', isNeeded }: Field) {
    const behind = fieldsOf(kind).filter(one => one.behind === name)
    return {
      id: deskId('freshdesk/field', name), name, label, description, position: 1, type, default: false, required_for_closure: false, required_for_agents: isNeeded === true, required_for_customers: false, label_for_customers: label, customers_can_edit: false, displayed_to_customers: false,
      ...(choices && { choices: kind === 'tickets' ? [...choices] : choices.map((value, index) => ({ id: index + 1, label: value, value })) }), ...(tree && { choices: Object.fromEntries(Object.entries(tree).map(([first, rest]) => [first, Object.fromEntries(rest.map(one => [one, []]))])) }),
      ...(behind.length > 0 && { nested_ticket_fields: behind.map((one, at) => ({ description: '', id: deskId('freshdesk/field', one.name), label: one.label, label_in_portal: one.label, level: at + 2, name: one.name, ticket_field_id: deskId('freshdesk/field', name), created_at: '2026-01-05T08:00:00Z', updated_at: '2026-01-05T08:00:00Z' })) }),
    }
  }
  /** What every ticket, customer and company has. */
  const usual = (name: string, label: string, type = `default_${name}`, choices?: unknown) => ({ id: deskId('freshdesk/field', name), name, label, description: '', position: 1, type, default: true, required_for_closure: false, required_for_agents: true, required_for_customers: true, ...(choices !== undefined && { choices }) })
  const USUAL: Readonly<Record<Kind, unknown[]>> = {
    tickets: [usual('requester', 'Search a requester'), usual('subject', 'Subject'), usual('status', 'Status', 'default_status', Object.fromEntries(STATUSES.map(([id, name]) => [id, [name, name]]))), usual('priority', 'Priority', 'default_priority', { Low: 1, Medium: 2, High: 3, Urgent: 4 }), usual('ticket_type', 'Type', 'default_ticket_type', TYPES), usual('description', 'Description')],
    contacts: [usual('name', 'Full name'), usual('email', 'Email')],
    companies: [usual('name', 'Company name')],
  }

  // ── Lists ────────────────────────────────────────────────────────────────────────

  function list<T>(all: readonly T[], call: AppCall, show: (one: T) => unknown): Answer {
    const size = sizeOf(call.query.get('per_page'), 30, 100)
    const page = sizeOf(call.query.get('page'), 1, 300)
    if (size === null) throw invalid('per_page', 'It should be a Positive Integer less than or equal to 100')
    if (page === null) throw invalid('page', 'It should be a Positive Integer less than or equal to 300')
    const { part, next } = pageOf(all, (page - 1) * (call.pageSize ?? size), call.pageSize ?? size)
    const query = new URLSearchParams(call.query)
    query.set('page', String(page + 1))
    // "The 'link' header in the response will hold the next page url if exists."
    return { status: 200, headers: next === null ? {} : { link: `<${around.at(HOST)}${call.path}?${query}>; rel="next"` }, body: part.map(show) }
  }
  const only = (call: AppCall, ...names: string[]): void => {
    // Not documented: a name that it does not know could also be passed over
    const odd = [...call.query.keys()].find(name => !names.includes(name))
    if (odd !== undefined) throw invalid(odd, 'Unexpected/invalid field in request', 'invalid_field')
  }

  function listed(call: AppCall): Answer {
    only(call, 'filter', 'requester_id', 'email', 'company_id', 'updated_since', 'order_by', 'order_type', 'include', 'page', 'per_page')
    const { query } = call
    const text = (name: string) => query.get(name)
    const [by, how, since, email] = [text('order_by') ?? 'created_at', text('order_type') ?? 'desc', text('updated_since'), text('email')]
    if (!['created_at', 'due_by', 'updated_at', 'status'].includes(by)) throw invalid('order_by', "It should be one of these values: 'due_by,created_at,updated_at,status'")
    if (!['asc', 'desc'].includes(how)) throw invalid('order_type', "It should be one of these values: 'asc,desc'")
    if (since !== null && Number.isNaN(Date.parse(since))) throw invalid('updated_since', "It should be in the 'combined date and time ISO8601' format")
    // Not documented for one that nobody knows: an empty list would be the other way
    const person = email === null ? undefined : contacts.find(one => one.email === email.toLowerCase() && !one.deleted)
    if (email !== null && !person) throw invalid('email', 'There is no contact matching the given email')
    if (text('requester_id') !== null && !contactOf(Number(text('requester_id')))) throw invalid('requester_id', 'There is no contact matching the given requester_id')
    if (text('company_id') !== null && !companies.some(({ id }) => id === Number(text('company_id')))) throw invalid('company_id', 'There is no company matching the given company_id')
    const include = (text('include') ?? '').split(',').filter(one => one !== '')
    if (include.some(one => !['stats', 'requester', 'description'].includes(one))) throw invalid('include', "It should be one of these values: 'requester,stats,description'")
    const isDeleted = text('filter') === 'deleted'
    const oldest = now().getTime() - USUAL_DAYS * 86_400_000
    const all = tickets.filter(ticket => (ticket.deleted === true) === isDeleted && (person === undefined || ticket.requester === person.id) && (text('requester_id') === null || ticket.requester === Number(text('requester_id'))) && (text('company_id') === null || ticket.company === Number(text('company_id')))
      && (since === null ? Date.parse(ticket.createdAt) >= oldest : Date.parse(ticket.updatedAt) >= Date.parse(since)))
    const key = (ticket: Ticket) => (by === 'status' ? String(ticket.status) : by === 'due_by' ? ticket.dueBy : by === 'updated_at' ? ticket.updatedAt : ticket.createdAt)
    const sorted = all.sort((a, b) => key(a).localeCompare(key(b)) || a.id - b.id)
    return list(how === 'asc' ? sorted : sorted.reverse(), call, ticket => shown(ticket, include))
  }

  // ── The search ───────────────────────────────────────────────────────────────────────

  type Test = (ticket: Ticket) => boolean
  const badQuery = (why: string) => invalid('query', `Given query is invalid: ${why}`)
  const OF_TICKET: Readonly<Record<string, readonly [type: 'integer' | 'string' | 'date', read: (ticket: Ticket) => FieldValue | string[]]>> = {
    agent_id: ['integer', one => one.responder], group_id: ['integer', one => one.group], priority: ['integer', one => one.priority], status: ['integer', one => one.status], tag: ['string', one => one.tags], type: ['string', one => one.type],
    due_by: ['date', one => one.dueBy], fr_due_by: ['date', one => one.dueBy], created_at: ['date', one => one.createdAt], updated_at: ['date', one => one.updatedAt],
  }
  const SEARCHED: Readonly<Record<string, 'integer' | 'string' | 'date' | 'boolean'>> = { custom_text: 'string', custom_dropdown: 'string', nested_field: 'string', nested: 'string', custom_number: 'integer', custom_checkbox: 'boolean', custom_date: 'date' }

  /** `(priority:3 OR priority:4) AND tag:'vip'`. AND binds more than OR. */
  function questionOf(text: string): Test {
    const words = [...text.matchAll(/\s*(\(|\)|AND\b|OR\b|([a-z_0-9]+)(:>|:<|:)('[^']*'|-?[\w.]+)|(\S))/g)]
    let at = 0
    const take = () => words[at++]
    const isNext = (word: string) => words[at]?.[1] === word
    const one = (): Test => {
      const word = take()
      if (!word) throw badQuery('something is missing at its end')
      if (word[1] === '(') {
        const inside = either()
        if (take()?.[1] !== ')') throw badQuery('a parenthesis is not closed')
        return inside
      }
      if (word[2] === undefined) throw badQuery(`${word[1]!.slice(0, 20)} cannot stand here`)
      return condition(word[2], word[3]!, word[4]!)
    }
    const all = (): Test => {
      const tests = [one()]
      while (isNext('AND')) at++, tests.push(one())
      return ticket => tests.every(test => test(ticket))
    }
    const either = (): Test => {
      const tests = [all()]
      while (isNext('OR')) at++, tests.push(all())
      return ticket => tests.some(test => test(ticket))
    }
    const whole = either()
    if (at < words.length) throw badQuery(`${words[at]![1]!.slice(0, 20)} cannot stand here`)
    return whole
  }
  function condition(name: string, how: string, raw: string): Test {
    const own = fieldsOf('tickets').find(field => field.name === name)
    const [type, read] = Object.hasOwn(OF_TICKET, name) ? OF_TICKET[name]! : [own && SEARCHED[own.type], (ticket: Ticket) => ticket.custom.get(name) ?? null] as const
    if (type === undefined) throw invalid(name, 'Unexpected/invalid field in request', 'invalid_field')
    const isQuoted = raw.startsWith("'")
    const value = isQuoted ? raw.slice(1, -1) : raw
    if (how !== ':' && type !== 'date' && type !== 'integer') throw badQuery(`${how} is for days and numbers`)
    if (value === 'null' && !isQuoted) return ticket => read(ticket) === null
    if (type === 'string' && !isQuoted) throw wrongType(name, 'String')
    if (type === 'integer' && (isQuoted || !/^-?\d+$/.test(value))) throw wrongType(name, 'Integer')
    if (type === 'boolean' && (isQuoted || !['true', 'false'].includes(value))) throw wrongType(name, 'Boolean')
    if (type === 'date' && (!isQuoted || !/^\d{4}-\d\d-\d\d$/.test(value))) throw invalid(name, "It should be in the 'yyyy-mm-dd' format")
    return ticket => {
      const is = read(ticket)
      if (Array.isArray(is)) return is.some(tag => tag.toLowerCase() === value.toLowerCase())
      if (type === 'boolean') return (is ?? false) === (value === 'true')
      if (is === null) return false
      if (type === 'string') return String(is).toLowerCase() === value.toLowerCase()
      const [found, wanted] = type === 'date' ? [String(is).slice(0, 10), value] : [Number(is), Number(value)]
      // "Relational operators greater than or equal to :> and less than or equal to :<"
      return how === ':>' ? found >= wanted : how === ':<' ? found <= wanted : found === wanted
    }
  }
  function search(call: AppCall): Answer {
    only(call, 'query', 'page')
    const question = call.query.get('query') ?? ''
    // "Query string must be enclosed between a pair of double quotes and can have up to 512 characters"
    if (question === '') throw missing('query')
    if (!/^"[^"]*"$/.test(question)) throw badQuery('it stands between two double quotes')
    if (question.length > 512) throw invalid('query', 'It should be a String with a maximum of 512 characters')
    // "The page number starts with 1 and should not exceed 10"
    const page = sizeOf(call.query.get('page'), 1, 10)
    if (page === null) throw invalid('page', 'It should be a Positive Integer less than or equal to 10')
    const test = questionOf(question.slice(1, -1))
    const known = now().getTime() - INDEX_MS
    const found = [...index.values()].flatMap(all => all.filter(({ at }) => at <= known).at(-1)?.as ?? []).filter(test).sort((a, b) => b.id - a.id)
    // Not documented whether the text comes too: the example has it
    return { status: 200, body: { total: found.length, results: pageOf(found, (page - 1) * 30, 30).part.map(ticket => shown(ticket)) } }
  }

  // ── Changes ───────────────────────────────────────────────────────────────────────

  function valueOf(field: Field, value: unknown, all: ReadonlyMap<string, FieldValue>): FieldValue {
    if (value === null) return null
    const oneOf = (choices: readonly string[]) => {
      if (choices.includes(value as string)) return value as string
      throw invalid(field.name, `It should be one of these values: '${choices.join(',')}'`)
    }
    switch (field.type) {
      case 'custom_dropdown': return oneOf(field.choices!)
      case 'nested_field': return oneOf(Object.keys(field.tree!))
      case 'nested': {
        const first = all.get(field.behind!)
        return oneOf(first ? (FIELDS.tickets.find(({ name }) => name === field.behind)!.tree![String(first)] ?? []) : [])
      }
      case 'custom_checkbox': if (typeof value !== 'boolean') throw wrongType(field.name, 'Boolean')
        return value
      case 'custom_number': if (typeof value !== 'number' || !Number.isInteger(value)) throw wrongType(field.name, 'Integer')
        return value
      case 'custom_decimal': if (typeof value !== 'number') throw wrongType(field.name, 'Number')
        return value
      case 'custom_date': if (typeof value !== 'string' || !/^\d{4}-\d\d-\d\d$/.test(value) || Number.isNaN(Date.parse(value))) throw invalid(field.name, "It should be in the 'yyyy-mm-dd' format")
        return value
      default: if (typeof value !== 'string') throw wrongType(field.name, 'String')
        if (field.type === 'custom_text' && value.length > 255) throw invalid(field.name, 'It should not be longer than 255 characters')
        return value
    }
  }
  function customOf(kind: Kind, input: unknown, before: ReadonlyMap<string, FieldValue>): Map<string, FieldValue> {
    if (!isRecord(input)) throw wrongType('custom_fields', 'key/value pair')
    const all = new Map(before)
    // the first level before the one behind it
    for (const field of fieldsOf(kind)) if (Object.hasOwn(input, field.name)) all.set(field.name, valueOf(field, input[field.name], all))
    const odd = Object.keys(input).find(name => !fieldsOf(kind).some(field => field.name === name))
    if (odd !== undefined) throw invalid(odd, 'Unexpected/invalid field in request', 'invalid_field')
    return all
  }
  /** What an agent has to fill in. Not documented that it is asked for here too. */
  function hasNeeded(kind: Kind, custom: ReadonlyMap<string, FieldValue>): void {
    const empty = fieldsOf(kind).find(({ name, isNeeded }) => isNeeded && (custom.get(name) ?? null) === null)
    if (empty) throw missing(empty.name)
  }
  const bodyOf = (call: AppCall, ...names: string[]): Input => {
    const body = mediaType(call.headers) === 'application/json' ? jsonOf(call.body) : undefined
    if (mediaType(call.headers) !== 'application/json') throw new No(415, { code: 'invalid_media_type', message: "Content-Type header is set to an unsupported type. It should have the 'application/json' type." })
    if (!isRecord(body)) throw new No(400, { code: 'invalid_json', message: 'Request body has invalid json format' })
    const odd = Object.keys(body).find(name => !names.includes(name))
    if (odd !== undefined) throw invalid(odd, 'Unexpected/invalid field in request', 'invalid_field')
    return body
  }
  /** Undefined: it does not stand in the input. */
  function textOf(input: Input, name: string, { most = 65_535, mayBeNull = true, isNeeded = false } = {}): string | null | undefined {
    const value = input[name]
    if (value === undefined && !isNeeded) return undefined
    if (value === undefined || ((value === null || value === '') && (isNeeded || !mayBeNull))) throw missing(name)
    if (value === null) return null
    if (typeof value !== 'string') throw wrongType(name, 'String')
    if (value.length > most) throw invalid(name, `Has ${value.length} characters, it can have maximum of ${most} characters`)
    return value
  }
  function idIn(input: Input, name: string, isKnown: (id: number) => boolean): number | null | undefined {
    const value = input[name]
    if (value === undefined || value === null) return value
    if (typeof value !== 'number' || !Number.isInteger(value)) throw wrongType(name, 'Positive Integer')
    if (!isKnown(value)) throw invalid(name, `There is no ${name.replace(/_id$/, '').replace('responder', 'agent')} matching the given ${name}`)
    return value
  }

  const TICKET_NAMES = ['subject', 'description', 'status', 'priority', 'type', 'tags', 'group_id', 'responder_id', 'custom_fields']
  /** Reads all of it before anything is changed. */
  function changes(input: Input, before: ReadonlyMap<string, FieldValue>): Partial<Ticket> {
    const set: Partial<Ticket> = {}
    const oneOf = (name: 'status' | 'priority', all: readonly number[]) => {
      if (input[name] === undefined) return
      if (typeof input[name] !== 'number') throw wrongType(name, 'Integer')
      if (!all.includes(input[name] as number)) throw invalid(name, `It should be one of these values: '${all.join(',')}'`)
      set[name] = input[name] as number
    }
    oneOf('status', STATUSES.map(([id]) => id))
    oneOf('priority', [1, 2, 3, 4])
    const [subject, description, type] = [textOf(input, 'subject', { most: 255 }), textOf(input, 'description', { mayBeNull: false }), textOf(input, 'type')]
    if (subject !== undefined) set.subject = subject ?? ''
    if (description !== undefined) set.html = description!
    if (type !== undefined) {
      if (type !== null && !TYPES.includes(type)) throw invalid('type', `It should be one of these values: '${TYPES.join(',')}'`)
      set.type = type
    }
    if (input.tags !== undefined) {
      if (!Array.isArray(input.tags) || input.tags.some(tag => typeof tag !== 'string')) throw wrongType('tags', 'Array')
      set.tags = [...new Set(input.tags as string[])]
    }
    const group = idIn(input, 'group_id', wanted => GROUPS.some(({ id }) => id === wanted))
    if (group !== undefined) set.group = group
    const responder = idIn(input, 'responder_id', wanted => agentOf(wanted) !== undefined)
    if (responder !== undefined) set.responder = responder
    if (input.custom_fields !== undefined) set.custom = customOf('tickets', input.custom_fields, before)
    return set
  }
  function requesterOf(input: Input): Contact {
    if (input.requester_id !== undefined) return contactOf(idIn(input, 'requester_id', id => contactOf(id) !== undefined)!)!
    const email = textOf(input, 'email', { isNeeded: true })!.toLowerCase()
    if (!/^[^\s@]+@[^\s@]+$/.test(email)) throw invalid('email', "It should be in the 'valid email address' format")
    const known = contacts.find(one => one.email === email)
    if (known) return known
    // "If the contact does not exist in Freshdesk, it will be created"
    const made: Contact = { id: nextId(), name: textOf(input, 'name') ?? email.split('@')[0]!, email, phone: null, mobile: null, job_title: null, company_id: companies.find(({ domains }) => domains.includes(email.split('@')[1]!))?.id ?? null, language: 'en', description: null, custom: new Map(), createdAt: stamp(), updatedAt: stamp() }
    contacts.push(made)
    return made
  }
  function make(call: AppCall): Answer {
    const input = bodyOf(call, 'email', 'name', 'requester_id', 'source', ...TICKET_NAMES)
    for (const name of ['description', 'status', 'priority']) if (input[name] === undefined || input[name] === null) throw missing(name)
    const set = changes(input, new Map())
    const requester = requesterOf(input)
    const at = stamp()
    const ticket: Ticket = { id: nextId(), subject: '', html: '', files: [], status: 2, priority: 1, type: null, tags: [], responder: null, group: null, custom: new Map(), ...set, requester: requester.id, company: requester.company_id, messages: [], createdAt: at, updatedAt: at, dueBy: stamp(new Date(now().getTime() + 3 * 86_400_000)) }
    tickets.push(ticket)
    remember(ticket)
    return { status: 201, headers: { location: link(`/tickets/${ticket.id}`) }, body: shown(ticket) }
  }
  function change(ticket: Ticket, input: Input): void {
    const set = changes(input, ticket.custom)
    if (Object.keys(input).length === 0) throw new No(400, { code: 'missing_params', message: 'Atleast one parameter is expected.' })
    Object.assign(ticket, set)
    touch(ticket)
  }
  /** Two changes in one second have two times here: to somebody who compares them they are not the same. */
  function touch(ticket: Ticket): void {
    ticket.updatedAt = stamp(new Date(Math.max(Math.floor(now().getTime() / 1000), Math.floor(Date.parse(ticket.updatedAt) / 1000) + 1) * 1000))
    remember(ticket)
  }
  function say(ticket: Ticket, author: number, body: string, isPrivate: boolean, incoming = false, files: DeskFile[] = []): Message {
    const message: Message = { id: nextId(), author, html: body, files, isPrivate, incoming, at: stamp() }
    ticket.messages.push(message)
    if (!isPrivate && !incoming) mails.push({ to: contactOf(ticket.requester)!.email!, ticket: ticket.id, text: readable(body), at: message.at })
    // a customer who writes again opens the ticket
    if (incoming && [3, 4, 5].includes(ticket.status)) ticket.status = 2
    touch(ticket)
    return message
  }

  const CONTACT_NAMES = ['name', 'email', 'phone', 'mobile', 'job_title', 'company_id', 'language', 'description', 'custom_fields']
  function contactChanges(input: Input, before: Contact | null): Partial<Contact> {
    const set: Record<string, unknown> = {}
    for (const name of ['email', 'phone', 'mobile', 'job_title', 'language', 'description']) if (input[name] !== undefined) set[name] = textOf(input, name)
    if (input.name !== undefined || before === null) set.name = textOf(input, 'name', { isNeeded: true, most: 255 })
    if (input.company_id !== undefined) set.company_id = idIn(input, 'company_id', wanted => companies.some(({ id }) => id === wanted))
    if (before === null && ['email', 'phone', 'mobile'].every(name => !set[name])) throw invalid('email', 'Please fill at least 1 of email, mobile, phone, twitter_id, unique_external_id fields.', 'missing_field')
    if (typeof set.email === 'string') {
      set.email = set.email.toLowerCase()
      if (!/^[^\s@]+@[^\s@]+$/.test(set.email as string)) throw invalid('email', "It should be in the 'valid email address' format")
      const same = contacts.find(one => one.email === set.email && one !== before)
      // "This error is applicable to fields that require unique values such as the email address in a contact"
      if (same) throw invalid('email', 'It should be a unique value', 'duplicate_value', 409, { additional_info: { user_id: same.id } })
    }
    if (input.custom_fields !== undefined || before === null) set.custom = customOf('contacts', input.custom_fields ?? {}, before?.custom ?? new Map())
    return set as Partial<Contact>
  }
  const COMPANY_NAMES = ['name', 'domains', 'description', 'note', 'industry', 'custom_fields']
  function companyChanges(input: Input, before: Company | null): Partial<Company> {
    const set: Record<string, unknown> = {}
    for (const name of ['description', 'note', 'industry']) if (input[name] !== undefined) set[name] = textOf(input, name)
    if (input.name !== undefined || before === null) {
      set.name = textOf(input, 'name', { isNeeded: true, most: 255 })
      if (companies.some(one => one.name.toLowerCase() === String(set.name).toLowerCase() && one !== before)) throw invalid('name', 'It should be a unique value', 'duplicate_value', 409)
    }
    if (input.domains !== undefined) {
      if (!Array.isArray(input.domains) || input.domains.some(one => typeof one !== 'string')) throw wrongType('domains', 'Array')
      const taken = (input.domains as string[]).find(domain => companies.some(one => one !== before && one.domains.includes(domain)))
      if (taken !== undefined) throw invalid('domains', `${taken} is already taken by the company with the company id: ${companies.find(({ domains }) => domains.includes(taken))!.id}`, 'duplicate_value', 409)
      set.domains = input.domains
    }
    if (input.custom_fields !== undefined || before === null) {
      const custom = customOf('companies', input.custom_fields ?? {}, before?.custom ?? new Map())
      hasNeeded('companies', custom)
      set.custom = custom
    }
    return set as Partial<Company>
  }

  // ── The addresses ─────────────────────────────────────────────────────────────────────

  function api(call: AppCall): Answer {
    const by = asks(call)
    const { method, query } = call
    const path = call.path.replace(/^\/api\/v2/, '')
    const at = (wanted: string, pattern: string) => (method === wanted ? partsOf(path, pattern) : null)
    const begins = (name: string, words: string) => plainText(words) !== '' && ` ${plainText(name)}`.includes(` ${plainText(words)}`)
    let parts: Record<string, string> | null
    const ticketOf = (id: string, isDeleted = false) => tickets.find(one => String(one.id) === id && (one.deleted === true) === isDeleted) ?? (() => { throw notFound() })()
    const customer = (id: string, isDeleted = false) => contacts.find(one => String(one.id) === id && (one.deleted === true) === isDeleted) ?? (() => { throw notFound() })()
    const company = (id: string) => companies.find(one => String(one.id) === id) ?? (() => { throw notFound() })()

    if (at('GET', '/agents/me')) return { status: 200, body: shownAgent(by) }
    if (at('GET', '/agents')) return only(call, 'email', 'page', 'per_page'), list(agentsOf().filter(({ email }) => query.get('email') === null || email === query.get('email')!.toLowerCase()), call, shownAgent)
    if (at('GET', '/groups')) return list(GROUPS, call, ({ id, name, about }) => ({ id, name, description: about, escalate_to: null, unassigned_for: null, agent_ids: [], created_at: '2026-01-05T08:00:00Z', updated_at: '2026-01-05T08:00:00Z' }))
    for (const [kind, address] of [['tickets', '/ticket_fields'], ['contacts', '/contact_fields'], ['companies', '/company_fields']] as const) if (at('GET', address)) return { status: 200, body: [...USUAL[kind], ...fieldsOf(kind).filter(({ behind }) => behind === undefined).map(field => shownField(kind, field))] }

    if (at('GET', '/search/tickets')) return search(call)
    if (at('GET', '/tickets')) return listed(call)
    if (at('POST', '/tickets')) return make(call)
    if ((parts = at('PUT', '/tickets/{ticket}/restore'))) {
      const ticket = ticketOf(parts.ticket!, true)
      delete ticket.deleted
      touch(ticket)
      return { status: 204 }
    }
    if ((parts = at('GET', '/tickets/{ticket}/conversations'))) {
      const ticket = ticketOf(parts.ticket!)
      return list(ticket.messages, call, one => shownMessage(ticket, one))
    }
    if ((parts = at('POST', '/tickets/{ticket}/reply'))) {
      const ticket = ticketOf(parts.ticket!)
      const { conversation_id: _, ...message } = shownMessage(ticket, say(ticket, agentId(by), textOf(bodyOf(call, 'body'), 'body', { isNeeded: true })!, false)) as Record<string, unknown>
      return { status: 201, body: { ...message, replied_to: message.to_emails } }
    }
    if ((parts = at('POST', '/tickets/{ticket}/notes'))) {
      const ticket = ticketOf(parts.ticket!)
      const input = bodyOf(call, 'body', 'private', 'incoming', 'user_id')
      if (input.private !== undefined && typeof input.private !== 'boolean') throw wrongType('private', 'Boolean')
      // "Set to true if the note is private. The default value is true." One that is not private goes out like an answer
      return { status: 201, body: shownMessage(ticket, say(ticket, agentId(by), textOf(input, 'body', { isNeeded: true })!, input.private !== false)) }
    }
    if ((parts = partsOf(path, '/tickets/{ticket}'))) {
      const { ticket: id } = parts as { ticket: string }
      // one that was deleted can still be read, and says so
      if (method === 'GET') return { status: 200, body: shown(tickets.find(one => String(one.id) === id) ?? ticketOf(id)) }
      if (method === 'PUT') {
        const ticket = ticketOf(id)
        change(ticket, bodyOf(call, ...TICKET_NAMES))
        return { status: 200, body: shown(ticket) }
      }
      if (method === 'DELETE') {
        const ticket = ticketOf(id)
        ticket.deleted = true
        touch(ticket)
        return { status: 204 }
      }
    }

    if (at('GET', '/contacts/autocomplete')) return { status: 200, body: contacts.filter(({ name, deleted }) => !deleted && begins(name, query.get('term') ?? '')).map(({ id, name }) => ({ id, name })) }
    if (at('GET', '/contacts')) {
      only(call, 'email', 'phone', 'mobile', 'company_id', 'state', 'updated_since', 'page', 'per_page')
      const is = (name: string, value: string | number | null) => query.get(name) === null || (value !== null && String(value).toLowerCase() === query.get(name)!.toLowerCase())
      return list(contacts.filter(one => !one.deleted && is('email', one.email) && is('phone', one.phone) && is('mobile', one.mobile) && is('company_id', one.company_id)), call, shownContact)
    }
    if (at('POST', '/contacts')) {
      const set = contactChanges(bodyOf(call, ...CONTACT_NAMES), null)
      const made: Contact = { id: nextId(), name: '', email: null, phone: null, mobile: null, job_title: null, company_id: null, language: 'en', description: null, custom: new Map(), ...set, createdAt: stamp(), updatedAt: stamp() }
      contacts.push(made)
      return { status: 201, headers: { location: link(`/contacts/${made.id}`) }, body: shownContact(made) }
    }
    if ((parts = at('PUT', '/contacts/{customer}/restore'))) {
      delete customer(parts.customer!, true).deleted
      return { status: 204 }
    }
    if ((parts = partsOf(path, '/contacts/{customer}'))) {
      const { customer: id } = parts as { customer: string }
      if (method === 'GET') return { status: 200, body: shownContact(contacts.find(one => String(one.id) === id) ?? customer(id)) }
      if (method === 'PUT') {
        const found = customer(id)
        Object.assign(found, contactChanges(bodyOf(call, ...CONTACT_NAMES), found), { updatedAt: stamp() })
        return { status: 200, body: shownContact(found) }
      }
      if (method === 'DELETE') {
        customer(id).deleted = true
        return { status: 204 }
      }
    }

    if (at('GET', '/companies/autocomplete')) return { status: 200, body: { companies: companies.filter(({ name }) => begins(name, query.get('name') ?? '')).map(({ id, name }) => ({ id, name })) } }
    if (at('POST', '/companies')) {
      const set = companyChanges(bodyOf(call, ...COMPANY_NAMES), null)
      const made: Company = { id: nextId(), name: '', domains: [], description: null, note: null, industry: null, custom: new Map(), ...set, createdAt: stamp(), updatedAt: stamp() }
      companies.push(made)
      return { status: 201, headers: { location: link(`/companies/${made.id}`) }, body: shownCompany(made) }
    }
    if ((parts = partsOf(path, '/companies/{company}'))) {
      const found = company(parts.company!)
      if (method === 'GET') return { status: 200, body: shownCompany(found) }
      if (method === 'PUT') {
        Object.assign(found, companyChanges(bodyOf(call, ...COMPANY_NAMES), found), { updatedAt: stamp() })
        return { status: 200, body: shownCompany(found) }
      }
      if (method === 'DELETE') {
        companies = companies.filter(one => one !== found)
        for (const one of contacts) if (one.company_id === found.id) one.company_id = null
        return { status: 204 }
      }
    }

    if (at('GET', '/canned_response_folders')) return { status: 200, body: FOLDERS.map(({ id, name, answers }) => ({ id, name, personal: false, responses_count: answers.length, created_at: '2027-01-02T10:00:00+05:30', updated_at: '2027-01-05T10:00:00+05:30' })) }
    if ((parts = at('GET', '/canned_response_folders/{folder}/responses'))) {
      const folder = FOLDERS.find(({ id }) => String(id) === parts!.folder)
      if (!folder) throw notFound()
      return { status: 200, body: folder.answers.map(({ id, title, text }) => ({ id: deskId('freshdesk/prepared', id!), title, folder_id: folder.id, content: text, content_html: asHtml(text), attachments: [], created_at: '2027-01-02T10:00:00+05:30', updated_at: '2027-01-05T10:00:00+05:30' })) }
    }
    if (at('GET', '/search/solutions')) {
      const words = plainText(query.get('term') ?? '')
      if (words === '') throw missing('term')
      return { status: 200, body: ARTICLES.filter(({ title, html: body }) => words.split(/\s+/).every(word => plainText(`${title} ${body}`).includes(word))).map(shownArticle) }
    }
    if ((parts = at('GET', '/solutions/articles/{article}'))) {
      const article = ARTICLES.find(({ id }) => String(id) === parts!.article)
      if (!article) throw notFound()
      return { status: 200, body: shownArticle(article) }
    }
    if (['/tickets', '/contacts', '/companies'].includes(path)) throw new No(405, { message: `${method} method is not allowed. It should be one of these method(s): GET, POST` })
    throw notFound()
  }

  const refusal = ({ status, headers, body }: No): Answer => ({ status, headers, ...(body && { body }) })
  /** For whoever gives a command: the refusal in words. */
  function spoken<T>(work: () => T): T {
    try {
      return work()
    } catch (error) {
      if (error instanceof No) throw new BadCommand(error.message)
      throw error
    }
  }
  /** The ticket that a command means: by its number or its subject. */
  const meant = (input: Input): Ticket => {
    const text = String(input.ticket ?? '')
    const ticket = tickets.find(one => !one.deleted && (String(one.id) === text || one.subject === text))
    if (!ticket) throw new BadCommand(`there is no ticket ${JSON.stringify(text.slice(0, 60))}`)
    return ticket
  }
  const statusName = (id: number) => STATUSES.find(([one]) => one === id)![1]
  reset()

  return {
    name: 'freshdesk',
    label: 'Freshdesk: tickets, answers, notes and customers',
    hosts: [HOST, STORE, INLINE],
    fixed: [`${HOST}/api/v2/agents/me`, `${HOST}/api/v2/contacts/autocomplete`, `${HOST}/api/v2/companies/autocomplete`, `${HOST}/api/v2/search/tickets`, `${HOST}/api/v2/search/solutions`],
    handle(call) {
      if (call.host === STORE) return store.give(call)
      if (call.host === INLINE) return atPasted(call)
      if (!call.path.startsWith('/api/v2/')) return html(404, 'Not here', '<h1>Not here</h1>')
      try {
        return api(call)
      } catch (error) {
        if (error instanceof No) return refusal(error)
        throw error
      }
    },
    failure(kind, call, retryAfter) {
      if (kind === 'limit_429') return refusal(tooMany(retryAfter))
      // Not documented: "Unexpected Server Error", without a word about its body
      if (kind === 'error_500') return { status: 500, body: { code: 'internal_error', message: 'We are sorry, but something went wrong (ordered).' } }
      const key = basicOf(call.headers.authorization)?.user
      if (key !== undefined) ended.add(key)
      return refusal(new No(401, { code: 'invalid_credentials', message: 'You have to be logged in to perform this action.' }))
    },
    state: () => ({
      tickets: tickets.filter(({ deleted }) => !deleted).map(({ html: body, custom, messages, requester, responder, group, company, status, deleted: _, ...ticket }) => ({
        ...ticket, status: statusName(status), text: readable(body), customer: contactOf(requester)!.email, assignee: agentOf(responder)?.email ?? null, group: GROUPS.find(({ id }) => id === group)?.name ?? null, company: companies.find(({ id }) => id === company)?.name ?? null,
        fields: Object.fromEntries(custom), messages: messages.map(({ id, author, html: said, isPrivate, incoming, at }) => ({ id, from: agentOf(author)?.email ?? contactOf(author)?.email ?? null, text: readable(said), html: said, isPublic: !isPrivate, incoming, at })),
      })),
      deleted: tickets.filter(({ deleted }) => deleted).map(({ id }) => id),
      mails,
      customers: contacts.filter(({ deleted }) => !deleted).map(({ id, name, email, custom }) => ({ id, name, email, fields: Object.fromEntries(custom) })),
      companies: companies.map(({ id, name, domains, custom }) => ({ id, name, domains, fields: Object.fromEntries(custom) })),
      has_mark: hasMark,
      only_read: [...onlyRead],
    }),
    signIns: () => ({ site: DEV_FRESHDESK.site, 'the key as the name of the user, and any password': Object.fromEntries(agentsOf().map(({ key, email }) => [email, deskToken('freshdesk', key)])) }),
    guide: {
      follows: [DOCS, `${DOCS}#authentication`, `${DOCS}#error`, `${DOCS}#ratelimit`, `${DOCS}#tickets`, `${DOCS}#filter_tickets`, `${DOCS}#conversations`, `${DOCS}#ticket-fields`, `${DOCS}#contacts`, `${DOCS}#companies`, `${DOCS}#canned-responses`, `${DOCS}#solutions`],
      read: '2026-12-28',
      notPlayed: ['the other hosts: only the site "acme" is there', 'products, watchers, forwarded and merged tickets, time entries, archived tickets and views', 'the ids of a customer beside mail, phone and mobile phone', 'what its automations send: they sign nothing', 'the mail that Freshdesk itself sends about a new ticket', 'the smaller limits for new tickets and for lists'],
      refusals: [
        { what: 'A key that is unknown or was taken back', answer: '401 invalid_credentials', document: `${DOCS}#authentication` },
        { what: 'A change by somebody whose role lets them only read', answer: '403 access_denied', document: `${DOCS}#error` },
        { what: 'A field that is missing or that nobody knows, a choice that it does not have, a text in a field for numbers', answer: '400, with the field and a code', document: `${DOCS}#error` },
        { what: 'A second customer with the same mail address, or a second company with the same name', answer: '409 duplicate_value', document: `${DOCS}#error` },
        { what: 'A record that is not there', answer: '404, without a word', document: `${DOCS}#error` },
        { what: 'A question without its two double quotes, or page 11 of the search', answer: '400 invalid_value', document: `${DOCS}#filter_tickets` },
        { what: 'A search for something that is less than three minutes old', answer: '200, without it', document: `${DOCS}#filter_tickets` },
        { what: 'A list of tickets without "updated_since"', answer: '200, only with those of the last 30 days', document: `${DOCS}#list_all_tickets` },
        { what: 'More than 400 calls in a minute. "include" counts as two more', answer: '429 with Retry-After', document: `${DOCS}#ratelimit` },
      ],
    },
    commands: {
      ...store.commands,
      write: {
        takes: '{ "customer": "kim", "text": "It is hot" or "html": "<p>…<img src=\\"cid:shot\\"></p>", "files"?: [{ "name": "a.png", "base64": "…", "cid"?: "shot" }], "subject"?: "My printer", "ticket"?: "<number or subject>" }: the customer writes a mail, a new ticket or once more to one',
        run({ ticket, customer: who, subject, ...mail }) {
          onlyFields(mail, 'text', 'html', 'files')
          const customer = customerOf(who)
          if (ticket !== undefined) {
            const { html: page, files } = store.taken(mail, asHtml)
            return { message: say(meant({ ticket }), contacts.find(({ email }) => email === customer.email)!.id, page, false, true, files).id }
          }
          return { ticket: begin({ customer: customer.key, subject: maybeText({ subject }, 'subject') ?? (maybeText(mail, 'text') ?? 'A mail').slice(0, 80), ...mail }, stamp()).id }
        },
      },
      change: {
        takes: '{ "person": "mia", "ticket": "<number or subject>", "status"?: "Resolved", "priority"?: 1, "answer"?: "…", "note"?: "…" }: a colleague works in Freshdesk',
        run(input) {
          onlyFields(input, 'person', 'ticket', 'status', 'priority', 'answer', 'note')
          const by = agentsOf().find(person => person === personOf(input.person))
          if (!by) throw new BadCommand('this person has no seat in this Freshdesk')
          const ticket = meant(input)
          const status = input.status === undefined ? undefined : (STATUSES.find(([, name]) => name === input.status)?.[0] ?? input.status)
          if (status !== undefined || input.priority !== undefined) spoken(() => change(ticket, { ...(status !== undefined && { status }), ...(input.priority !== undefined && { priority: input.priority }) }))
          const [answer, note] = [maybeText(input, 'answer'), maybeText(input, 'note')]
          if (answer !== undefined) say(ticket, agentId(by), asHtml(answer), false)
          if (note !== undefined) say(ticket, agentId(by), asHtml(note), true)
        },
      },
      mark: {
        takes: '{ "there": false }: whether an administrator has made the ticket field nexgile_attempt',
        run(input) {
          onlyFields(input, 'there')
          if (typeof input.there !== 'boolean') throw new BadCommand('there is true or false')
          hasMark = input.there
        },
      },
      role: {
        takes: '{ "person": "mia", "only_reads": true }: whether the role of this person lets them only read',
        run(input) {
          onlyFields(input, 'person', 'only_reads')
          const { key } = personOf(input.person)
          if (typeof input.only_reads !== 'boolean') throw new BadCommand('only_reads is true or false')
          if (input.only_reads) onlyRead.add(key)
          else onlyRead.delete(key)
        },
      },
      revoke: {
        takes: '{ "person": "mia" }: the person takes their key back',
        run(input) {
          onlyFields(input, 'person')
          ended.add(deskToken('freshdesk', personOf(input.person).key))
        },
      },
    },
    messages: () => tickets.flatMap(({ subject, html: body, requester, createdAt, messages }) => [
      { at: createdAt, from: contactOf(requester)?.name ?? '', place: subject, text: readable(body) },
      ...messages.map(({ author, html: said, isPrivate, at }) => ({ at, from: agentOf(author)?.name ?? contactOf(author)?.name ?? '', place: subject, text: readable(said), more: isPrivate ? 'a note for colleagues' : '' })),
    ]),
    begin(start) {
      if (!isRecord(start) || Object.keys(start).join() !== 'tickets' || !Array.isArray(start.tickets) || start.tickets.some(one => !isRecord(one))) throw new BadCommand('freshdesk begins with { "tickets": [{ "customer": "kim", "subject": "My printer", "text": "It is hot" }] }')
      tickets = []
      index = new Map()
      // an hour ago, so that the search knows them
      for (const one of start.tickets as Input[]) begin(one, stamp(new Date(now().getTime() - 3_600_000)))
    },
    reset,
  }
}
