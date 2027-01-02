/**
 * A made-up Zendesk (CNX-8, #2016): tickets with public answers and notes, the fields of a company, macros, customers, help articles, the
 * search that needs a while, the export of what has changed, the sign-in with OAuth, and signed events.
 *
 * A public comment goes to the customer as a mail. So the state has a list of `mails`: a note that stands there would be a mistake that
 * nobody can take back. Sources: `guide` at the end of this file. Where a document leaves something open, the code says `Not documented`
 * and takes the stricter way.
 */
import { createHmac } from 'node:crypto'
import { BadCommand, isRecord, jsonOf, mediaType, onlyFields, partsOf, PEOPLE, personOf, textIn, type Answer, type AppCall, type AppService, type Around, type Input, type Person, type SentAnswer } from './core.ts'
import { COMPANIES, cursorOf, customerOf, CUSTOMERS, type DeskFile, DeskFiles, DeskHook, deskId, DeskSignIn, fromCursor, inSeconds, maybeText, pageOf, plainText, sizeOf } from './desk.ts'
import { html } from './oauth.ts'

export const DEV_ZENDESK = {
  site: 'acme',
  clientId: 'made-up-zendesk-client',
  clientSecret: 'made-up-zendesk-client-secret',
  /** Each webhook has one of its own. An administrator reads it on its page. */
  webhookSecret: 'dGhpc19zZWNyZXRfaXNfbWFkZV91cA==', // gitleaks:allow: a test value, not a secret (OPS-05)
  scopes: ['read', 'write', 'tickets:read', 'tickets:write', 'users:read', 'users:write', 'macros:read', 'hc:read', 'account_settings:read', 'webhooks:read'],
  /** "For clients created on or after April 30, 2026, there is a default expires_in value of 30 minutes" */
  lasts: 1800,
} as const

const DOCS = 'https://developer.zendesk.com'
const HOST = `${DEV_ZENDESK.site}.zendesk.com`
/** Where Zendesk keeps the files. The number in front is the one of a group of servers. */
const STORE = 'p19.zdusercontent.com'
/** "It can take up to a few minutes for new tickets, users, and other resources to be indexed for search." */
const INDEX_MS = 2 * 60_000
/** "the ticket and ticket event export endpoints will not return data for the most recent minute" */
const EXPORT_BEHIND_MS = 60_000

const STATUSES = ['new', 'open', 'pending', 'hold', 'solved', 'closed']
const PRIORITIES = ['low', 'normal', 'high', 'urgent']
const TYPES = ['problem', 'incident', 'question', 'task']

type FieldValue = string | number | boolean | string[] | null
interface Field { id: number; type: string; title: string; description?: string; options?: ReadonlyArray<readonly [value: string, name: string]>; active?: false; fixed?: true }
const field = (key: string) => deskId('zendesk/field', key)
/** The fields that this company has added, and some that every ticket has. */
const FIELDS: readonly Field[] = [
  { id: field('subject'), type: 'subject', title: 'Subject', fixed: true },
  { id: field('status'), type: 'status', title: 'Status', fixed: true },
  { id: field('contract'), type: 'tagger', title: 'Contract', description: 'Which contract the customer has', options: [['contract_gold', 'Gold'], ['contract_silver', 'Silver'], ['contract_none', 'Ohne Vertrag']] },
  { id: field('parts'), type: 'multiselect', title: 'Parts', options: [['paper', 'Paper'], ['ink', 'Ink'], ['roller', 'Walze']] },
  { id: field('serial'), type: 'text', title: 'Serial number' },
  { id: field('printers'), type: 'integer', title: 'Number of printers' },
  { id: field('refund'), type: 'decimal', title: 'Refund in euros' },
  { id: field('visit'), type: 'date', title: 'Day of the visit' },
  { id: field('on_site'), type: 'checkbox', title: 'On site' },
  { id: field('score'), type: 'integer', title: 'Score of the machine', fixed: true, description: 'Written by another program' },
  { id: field('old'), type: 'text', title: 'Fax number', active: false },
]
export const zendeskField = (key: 'contract' | 'parts' | 'serial' | 'printers' | 'refund' | 'visit' | 'on_site' | 'score'): string => `field_${field(key)}`
const isOwn = ({ type }: Field) => !['subject', 'status'].includes(type)

const GROUPS = ['Support', 'Billing'].map(name => ({ id: deskId('zendesk/group', name), name }))
interface User { id: number; name: string; email: string; phone: string | null; role: 'end-user' | 'agent' | 'admin'; organization: number | null; tags: string[]; locale: string }
/** `html`: as it came in a mail. Without it, the text says everything. */
interface Comment { id: number; author: number; body: string; html?: string; isPublic: boolean; at: string; files: DeskFile[] }
interface Audit { id: number; author: number; at: string; custom: Record<string, unknown> }
interface Ticket { id: number; externalId: string | null; subject: string; description: string; status: string; priority: string | null; type: string | null; tags: string[]; requester: number; assignee: number | null; group: number | null; organization: number | null; createdAt: string; updatedAt: string; fields: Map<number, FieldValue>; comments: Comment[]; audits: Audit[]; deleted: boolean }
interface Macro { id: number; title: string; description: string | null; active: boolean; does: { status?: string; priority?: string; tags?: string[]; comment?: string; isPublic?: boolean; fields?: Array<[string, FieldValue]>; more?: Record<string, unknown> } }

const MACROS: readonly Macro[] = [
  { id: deskId('zendesk/macro', 'pull'), title: 'Customer: pull the plug', description: 'The first answer when something is hot', active: true, does: { status: 'pending', comment: 'Hallo {{ticket.requester.name}},\n\nbitte ziehen Sie den Stecker. Wir melden uns.', isPublic: true } },
  { id: deskId('zendesk/macro', 'escalate'), title: 'Escalate', description: 'For the second line. The customer sees nothing.', active: true, does: { priority: 'urgent', tags: ['second_line'], comment: 'Escalated, please look at ticket {{ticket.id}} today.', isPublic: false, fields: [['on_site', true]] } },
  { id: deskId('zendesk/macro', 'close'), title: 'Solve', description: null, active: true, does: { status: 'solved' } },
  { id: deskId('zendesk/macro', 'follow'), title: 'Tell a colleague', description: 'It adds a follower', active: true, does: { status: 'open', more: { followers: [{ user_id: '1', action: 'put' }] } } },
  { id: deskId('zendesk/macro', 'old'), title: 'Old answer', description: null, active: false, does: { status: 'open' } },
]
export const zendeskMacro = (key: 'pull' | 'escalate' | 'close' | 'follow'): string => String(deskId('zendesk/macro', key))

const ARTICLES = [
  { key: 'fire', title: 'Was tun, wenn der Drucker brennt?', body: '<p>Ziehen Sie den Stecker &amp; rufen Sie uns an.</p>', locale: 'de', labels: ['printer', 'safety'] },
  { key: 'refund', title: 'How a refund works', body: '<p>We pay a refund within <strong>14 days</strong>.</p>', locale: 'en-us', labels: ['refund'] },
  { key: 'draft', title: 'Refund, new rules (draft)', body: '<p>Not decided yet.</p>', locale: 'en-us', labels: ['refund'], draft: true },
].map(one => ({ draft: false, ...one, id: deskId('zendesk/article', one.key) }))

/** An error in the words of the API. */
class No extends Error {
  constructor(readonly status: number, readonly body: Record<string, unknown>, readonly headers: Record<string, string> = {}) {
    super(String(body.error))
  }
}
const invalid = (name: string, description: string) => new No(422, { error: 'RecordInvalid', description: 'Record validation errors', details: { [name]: [{ description: `${name}: ${description}`, error: 'InvalidValue' }] } })
const badRequest = (title: string, message: string) => new No(400, { error: { title, message } })
const notFound = () => new No(404, { error: 'RecordNotFound', description: 'Not found' })
const forbidden = () => new No(403, { error: 'Forbidden', description: 'You are missing the following required scopes or permissions' })
const tooMany = (seconds: number) => new No(429, { error: 'APIRateLimitExceeded', description: 'Number of allowed API requests per minute exceeded' }, { 'retry-after': String(seconds) })

const agentsOf = () => PEOPLE.filter(({ outside, email }) => !outside && email.endsWith('@acme.test'))
const START_FIELDS = ['id', 'customer', 'subject', 'text', 'html', 'files', 'status', 'priority', 'type', 'tags', 'group', 'assignee', 'fields'] as const

export function createZendesk(around: Around): AppService {
  const { now, limits } = around
  const store = new DeskFiles(around, 60)
  const signIn = new DeskSignIn(now, { system: 'zendesk', title: 'Zendesk', clientId: DEV_ZENDESK.clientId, clientSecret: DEV_ZENDESK.clientSecret, scopes: DEV_ZENDESK.scopes, between: ' ', lasts: DEV_ZENDESK.lasts, replacesRefresh: true, itself: 'adam' })
  const hook = new DeskHook(around, (body) => {
    const id = crypto.randomUUID()
    return {
      service: 'zendesk', kind: `event/${String((JSON.parse(body) as { type: string }).type).replace('zen:event-type:', '')}`, timeoutMs: 12_000, again: [30_000, 60_000, 120_000],
      headers: (signed, attempt) => {
        const at = inSeconds(signed === 'old' ? new Date(now().getTime() - 10 * 60_000) : now())
        return { 'content-type': 'application/json', 'user-agent': 'Zendesk Webhook', 'x-zendesk-webhook-id': '01MADEUPWEBHOOK', 'x-zendesk-webhook-invocation-id': `${id}/${attempt}`, 'x-zendesk-webhook-signature-timestamp': at, 'x-zendesk-webhook-signature': zendeskSignature(at, body, signed === 'wrong' ? 'another secret' : DEV_ZENDESK.webhookSecret) }
      },
      // "retried up to three times if the server receiving the request returns an HTTP error code response of 409. Additionally, 429 and 503 are retried if they contain a retry-after header"
      stops: ({ status }) => status !== 0 && status !== 409 && status !== 429 && status !== 503,
    }
  })
  let users: User[]
  let tickets: Ticket[]
  let mails: Array<{ to: string; ticket: number; text: string; at: string }>
  /** The tickets as the search knows them: each time a ticket changes, how it stood then. */
  let index: Map<number, Array<{ at: number; as: Ticket | null }>>

  const nextId = () => 35_000 + around.next()
  const stamp = () => inSeconds(now())
  const userOf = (id: number | null) => users.find(one => one.id === id)
  const orgOf = (id: number | null) => COMPANIES.find(({ key }) => deskId('zendesk/org', key) === id)
  const agentId = (person: Person) => deskId('zendesk/user', person.email)

  function reset(): void {
    signIn.reset()
    store.reset()
    hook.url = null
    users = [
      ...agentsOf().map((person): User => ({ id: agentId(person), name: person.name, email: person.email, phone: null, role: ['olivia', 'adam'].includes(person.key) ? 'admin' : 'agent', organization: null, tags: [], locale: 'en-US' })),
      ...CUSTOMERS.map((one): User => ({ id: deskId('zendesk/user', one.email), name: one.name, email: one.email, phone: one.phone || null, role: 'end-user', organization: one.company === null ? null : deskId('zendesk/org', one.company), tags: one.key === 'kim' ? ['vip'] : [], locale: one.language === 'de' ? 'de' : 'en-US' })),
    ]
    tickets = []
    mails = []
    index = new Map()
    const before = (days: number) => inSeconds(new Date(now().getTime() - days * 86_400_000))
    begin({ customer: 'kim', subject: 'Hilfe, mein Drucker brennt! 🔥', text: 'Die Farben sind sehr schön.\nWas soll ich tun?', status: 'open', priority: 'high', type: 'incident', tags: ['vip'], group: 'Support', assignee: 'mia', fields: { contract: 'contract_gold', serial: 'DR-4711', printers: 3 } }, before(3))
    begin({ customer: 'una', subject: 'Order "2027/03" is late', text: "Where is my order? It's been two weeks.", status: 'pending', priority: 'normal', type: 'question', group: 'Support', assignee: 'eddie' }, before(5))
    begin({ customer: 'otto', subject: 'Refund', text: 'I would like my money back.', status: 'new', group: 'Billing', fields: { refund: '49.90' } }, before(1))
    begin({ customer: 'kim2', subject: 'Danke', text: 'Alles gut.', status: 'closed' }, before(60))
  }

  const asPage = (text: string) => `<div class="zd-comment" dir="auto">${text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('\n', '<br>')}</div>`
  /** The address of a file says which one it is, and leads on to the store for whoever may see the ticket. */
  const linkTo = ({ key, name }: DeskFile) => `https://${HOST}/attachments/token/${key}/?name=${encodeURIComponent(name)}`
  /** A mail of a customer. Its text alone has the picture in the words of Markdown. */
  function mailIn(input: Input): Required<Pick<Comment, 'body' | 'html' | 'files'>> {
    const { html: page, files } = store.taken(input, asPage)
    const shown = page.replace(/<img [^>]*src="cid:([^"]*)"[^>]*>/g, (_, cid: string) => `![](${linkTo(files.find(one => one.cid === cid)!)})`)
    return { html: page, files, body: input.html === undefined ? textIn(input, 'text') : shown.replace(/<br[^>]*>|<\/(?:p|div)>/g, '\n').replace(/<[^>]*>/g, '').replaceAll('&lt;', '<').replaceAll('&amp;', '&').trim() }
  }

  function begin(input: Input, at: string): Ticket {
    onlyFields(input, ...START_FIELDS)
    const one = (value: unknown, name: string, all: readonly string[]) => {
      if (value !== undefined && !all.includes(value as string)) throw new BadCommand(`${name} is one of ${all.join(', ')}`)
      return value as string | undefined
    }
    const customer = userOf(deskId('zendesk/user', customerOf(input.customer ?? 'kim').email))!
    const group = input.group === undefined ? undefined : GROUPS.find(({ name }) => name === input.group)
    if (input.group !== undefined && !group) throw new BadCommand(`group is one of ${GROUPS.map(({ name }) => name).join(', ')}`)
    const values = new Map<number, FieldValue>()
    if (input.fields !== undefined && !isRecord(input.fields)) throw new BadCommand('fields is an object, such as { "contract": "contract_gold" }')
    for (const [key, value] of Object.entries((input.fields ?? {}) as Input)) {
      const found = FIELDS.find(({ id, ...rest }) => isOwn({ id, ...rest }) && (field(key) === id || key === `field_${id}`))
      if (!found) throw new BadCommand(`there is no field ${JSON.stringify(key.slice(0, 40))}: there is contract, parts, serial, printers, refund, visit, on_site, score`)
      values.set(found.id, value as FieldValue)
    }
    if (input.tags !== undefined && (!Array.isArray(input.tags) || input.tags.some(tag => typeof tag !== 'string'))) throw new BadCommand('tags is a list of texts')
    const came = input.html === undefined && input.files === undefined ? null : mailIn(input)
    const text = came?.body ?? maybeText(input, 'text') ?? ''
    const id = input.id === undefined ? nextId() : Number(input.id)
    if (!Number.isInteger(id) || tickets.some(ticket => ticket.id === id)) throw new BadCommand('id is a number that no other ticket has')
    const ticket: Ticket = { id, externalId: null, subject: textIn(input, 'subject'), description: text, status: one(input.status, 'status', STATUSES) ?? 'new', priority: one(input.priority, 'priority', PRIORITIES) ?? null, type: one(input.type, 'type', TYPES) ?? null, tags: (input.tags as string[] | undefined) ?? [], requester: customer.id, assignee: input.assignee === undefined ? null : agentId(personOf(input.assignee)), group: group?.id ?? null, organization: customer.organization, createdAt: at, updatedAt: at, fields: values, comments: [{ id: nextId(), author: customer.id, body: text, ...(came && { html: came.html }), isPublic: true, at, files: came?.files ?? [] }], audits: [{ id: nextId(), author: customer.id, at, custom: {} }], deleted: false }
    tickets.push(ticket)
    remember(ticket, Date.parse(at))
    return ticket
  }
  function remember(ticket: Ticket, at = now().getTime()): void {
    const copy = ticket.deleted ? null : { ...ticket, tags: [...ticket.tags], fields: new Map(ticket.fields) }
    index.set(ticket.id, [...(index.get(ticket.id) ?? []), { at, as: copy }])
  }
  reset()

  // ── Who asks ──────────────────────────────────────────────────────────────────────────────────

  /** `write` has every right to change in it, and `read` every one to read. */
  function asks(call: AppCall, right: string): User {
    const who = signIn.who(call)
    if (typeof who === 'string') throw new No(401, { error: 'invalid_token', error_description: 'The access token provided is expired, revoked, malformed or invalid for other reasons.' }, { 'www-authenticate': 'Bearer realm="Zendesk", error="invalid_token"' })
    const { scopes } = who
    if (!scopes.includes(right) && !scopes.includes(right.endsWith(':write') ? 'write' : 'read')) throw forbidden()
    // "400" for the plan Growth, for the whole account
    const wait = limits.take('zendesk', 400, 400 / 60)
    if (wait !== null) throw tooMany(wait)
    const user = users.find(({ email }) => email === who.person.email)
    // somebody without a seat in this Zendesk
    if (!user) throw forbidden()
    return user
  }

  const shown = (ticket: Ticket): Record<string, unknown> => ({
    id: ticket.id, url: `https://${HOST}/api/v2/tickets/${ticket.id}.json`, external_id: ticket.externalId, via: { channel: 'api', source: { from: {}, to: {}, rel: null } }, created_at: ticket.createdAt, updated_at: ticket.updatedAt, type: ticket.type, subject: ticket.subject, raw_subject: ticket.subject, description: ticket.description,
    priority: ticket.priority, status: ticket.status, recipient: null, requester_id: ticket.requester, submitter_id: ticket.requester, assignee_id: ticket.assignee, organization_id: ticket.organization, group_id: ticket.group, collaborator_ids: [], follower_ids: [], email_cc_ids: [], has_incidents: false, is_public: ticket.comments[0]!.isPublic, due_at: null, tags: ticket.tags,
    // a ticket has every field that is in use, and null in one that nobody has filled in
    custom_fields: FIELDS.filter(one => isOwn(one) && one.active !== false).map(({ id, type }) => ({ id, value: ticket.fields.get(id) ?? (type === 'checkbox' ? false : null) })),
  })
  const shownUser = ({ id, name, email, phone, role, organization, tags, locale }: User) => ({ id, url: `https://${HOST}/api/v2/users/${id}.json`, name, email, phone, role, organization_id: organization, tags, locale, active: true, verified: true, suspended: false, time_zone: 'Berlin', created_at: '2026-01-05T09:00:00Z', updated_at: '2026-01-05T09:00:00Z' })
  const shownMacro = ({ id, title, description, active }: Macro) => ({ id, url: `https://${HOST}/api/v2/macros/${id}.json`, title, description, active, actions: [], restriction: null })
  const shownArticle = ({ id, title, body, locale, labels, draft }: (typeof ARTICLES)[number]) => ({ id, url: `https://${HOST}/api/v2/help_center/${locale}/articles/${id}.json`, html_url: `https://${HOST}/hc/${locale}/articles/${id}`, title, name: title, body, locale, source_locale: locale, label_names: labels, draft, outdated: false, promoted: false, created_at: '2026-06-01T09:00:00Z', updated_at: '2026-06-01T09:00:00Z' })

  const ticketOf = (id: string): Ticket => {
    const ticket = tickets.find(one => String(one.id) === id && !one.deleted)
    if (!ticket) throw notFound()
    return ticket
  }

  // ── Lists ─────────────────────────────────────────────────────────────────────────────────�

  /** "page[size]" and "page[after]", with "meta" and "links". */
  function byCursor<T>(all: readonly T[], call: AppCall, name: string, show: (one: T) => unknown, most = 100): Answer {
    const size = sizeOf(call.query.get('page[size]'), 100, most)
    if (size === null) throw badRequest('Invalid attribute', `page[size] is a number from 1 to ${most}`)
    const after = call.query.get('page[after]')
    const from = after === null ? 0 : fromCursor(after)
    if (from === null) throw badRequest('Invalid attribute', 'page[after] is not valid')
    const { part, next } = pageOf(all, from, call.pageSize ?? size)
    const query = new URLSearchParams(call.query)
    query.set('page[after]', cursorOf(from + part.length))
    // there is a next link on the last page too: only "has_more" says that nothing comes
    return { status: 200, body: { [name]: part.map(show), meta: { has_more: next !== null, after_cursor: cursorOf(from + part.length), before_cursor: null }, links: { next: `${around.at(HOST)}${call.path}?${query}`, prev: null } } }
  }
  /** "page" and "per_page", with "next_page" and "count". */
  function byNumber<T>(all: readonly T[], call: AppCall, name: string, show: (one: T) => unknown): Answer {
    const size = sizeOf(call.query.get('per_page'), 100, 100)
    const page = sizeOf(call.query.get('page'), 1, 100)
    if (size === null || page === null) throw badRequest('Invalid attribute', 'page and per_page are numbers, per_page at most 100')
    const { part, next } = pageOf(all, (page - 1) * (call.pageSize ?? size), call.pageSize ?? size)
    const query = new URLSearchParams(call.query)
    query.set('page', String(page + 1))
    return { status: 200, body: { [name]: part.map(show), next_page: next === null ? null : `${around.at(HOST)}${call.path}?${query}`, previous_page: null, count: all.length } }
  }

  // ── The search ────────────────────────────────────────────────────────────────────────────────

  /** One word of a question: `status:open`, `updated>=2027-03-01`, `"late order"`, `-refund`. */
  interface Term { property: string | null; how: ':' | '>' | '<' | '>=' | '<='; value: string; isQuoted: boolean; not: boolean }
  function termsOf(question: string): Term[] {
    const found: Term[] = []
    for (const match of question.matchAll(/(-?)(?:([a-z_]+)(:|>=|<=|>|<))?(?:"([^"]*)"|([^\s"]+))/gi)) found.push({ not: match[1] === '-', property: match[2]?.toLowerCase() ?? null, how: (match[3] as Term['how'] | undefined) ?? ':', value: match[4] ?? match[5]!, isQuoted: match[4] !== undefined })
    return found
  }
  /** "*" at the end of a word stands for more letters, but not between quotes. */
  const holds = (text: string, { value, isQuoted }: Term): boolean => {
    const [hay, wanted] = [plainText(text), plainText(value)]
    const words = (all: string) => ` ${all.replaceAll(/[^\p{L}\p{N}]+/gu, ' ').trim()} `
    if (words(wanted).trim() === '') return false
    return !isQuoted && wanted.endsWith('*') ? words(hay).includes(` ${words(wanted).trim()}`) : words(hay).includes(words(wanted))
  }
  const inTime = (at: string, { how, value }: Term): boolean => {
    const [is, than] = [Date.parse(at), Date.parse(value)]
    if (Number.isNaN(than)) throw badRequest('Invalid Query', `${value} is no time`)
    return how === '>' ? is > than : how === '<' ? is < than : how === '>=' ? is >= than : how === '<=' ? is <= than : at.startsWith(value)
  }
  const isPerson = (id: number | null, { value }: Term): boolean => {
    const user = userOf(id)
    return user === undefined ? value === 'none' : user.email === value.toLowerCase() || String(user.id) === value || plainText(user.name) === plainText(value)
  }
  const OF_TICKET: Record<string, (ticket: Ticket, term: Term) => boolean> = {
    status: (ticket, { how, value }) => {
      if (!STATUSES.includes(value)) throw badRequest('Invalid Query', `${value} is no status`)
      const [is, than] = [STATUSES.indexOf(ticket.status), STATUSES.indexOf(value)]
      return how === '>' ? is > than : how === '<' ? is < than : how === '>=' ? is >= than : how === '<=' ? is <= than : is === than
    },
    priority: (ticket, { value }) => (ticket.priority ?? 'none') === value,
    requester: (ticket, term) => isPerson(ticket.requester, term),
    assignee: (ticket, term) => isPerson(ticket.assignee, term),
    organization: (ticket, { value }) => plainText(orgOf(ticket.organization)?.name ?? 'none') === plainText(value),
    tags: (ticket, { value }) => ticket.tags.includes(value.toLowerCase()),
    updated: (ticket, term) => inTime(ticket.updatedAt, term),
    created: (ticket, term) => inTime(ticket.createdAt, term),
  }
  /** Words have to be there all; one property twice means one or the other. */
  function matches<T>(one: T, terms: readonly Term[], of: Record<string, (one: T, term: Term) => boolean>, textOf: (one: T) => string): boolean {
    const byName = new Map<string, Term[]>()
    for (const term of terms) if (term.property !== null) byName.set(`${term.not}${term.property}${/[<>]/.test(term.how) ? term.how : ''}`, [...(byName.get(`${term.not}${term.property}${/[<>]/.test(term.how) ? term.how : ''}`) ?? []), term])
    for (const all of byName.values()) {
      const test = of[all[0]!.property!]
      if (!test) throw badRequest('Invalid Query', `${all[0]!.property} is no property here`)
      if (all.some(term => test(one, term)) === all[0]!.not) return false
    }
    return terms.filter(({ property }) => property === null).every(term => holds(textOf(one), term) !== term.not)
  }
  function search(call: AppCall): Answer {
    // "This API endpoint is rate-limited to 100 requests per minute per account"
    const wait = limits.take('zendesk/search', 100, 100 / 60)
    if (wait !== null) throw tooMany(wait)
    if (call.query.get('filter[type]') !== 'ticket') throw badRequest('Invalid attribute', 'filter[type] is required, and ticket is the only one here')
    const question = call.query.get('query') ?? ''
    if (question.trim() === '') throw badRequest('Invalid attribute', 'query is required')
    const known = now().getTime() - INDEX_MS
    const there = [...index.values()].flatMap(all => all.filter(({ at }) => at <= known).at(-1)?.as ?? [])
    const terms = termsOf(question)
    return byCursor(there.filter(ticket => matches(ticket, terms, OF_TICKET, one => [one.subject, one.description, ...one.comments.map(({ body }) => body)].join(' '))).sort((a, b) => b.createdAt.localeCompare(a.createdAt)), call, 'results', ticket => ({ ...shown(ticket), result_type: 'ticket' }), 1000)
  }

  // ── Changes ───────────────────────────────────────────────────────────────────────────────�

  const number = (value: unknown, name: string): number | null => {
    if (value === null || (typeof value === 'number' && Number.isInteger(value))) return value
    throw invalid(name, 'is not a number')
  }
  function fieldValue(of: Field, value: unknown): FieldValue {
    const no = (why: string) => invalid(of.title, why)
    if (value === null || value === '') return null
    switch (of.type) {
      case 'tagger': return of.options!.some(([one]) => one === value) ? (value as string) : (() => { throw no(`${String(value).slice(0, 40)} is not a valid option`) })()
      case 'multiselect': {
        if (!Array.isArray(value) || value.some(one => !of.options!.some(([known]) => known === one))) throw no('is not a list of valid options')
        return value as string[]
      }
      case 'integer': if (!/^-?\d{1,18}$/.test(String(value))) throw no('is not a whole number')
        return String(value)
      case 'decimal': if (!/^-?\d{1,18}(\.\d+)?$/.test(String(value))) throw no('is not a number')
        return String(value)
      case 'checkbox': if (typeof value !== 'boolean') throw no('is true or false')
        return value
      case 'date': if (!/^\d{4}-\d\d-\d\d$/.test(String(value)) || Number.isNaN(Date.parse(String(value)))) throw no('is not a date')
        return String(value)
      default: if (typeof value !== 'string') throw no('is not a text')
        return value
    }
  }
  const TAKES = ['external_id', 'subject', 'comment', 'requester', 'status', 'priority', 'type', 'tags', 'group_id', 'assignee_id', 'custom_fields', 'metadata', 'updated_stamp', 'safe_update', 'custom_status_id', 'brand_id', 'ticket_form_id']

  /** Reads all of it before anything is changed. */
  function changes(input: Input): { set: Partial<Ticket>; fields: Array<[number, FieldValue]>; comment: { body: string; isPublic: boolean } | null; custom: Record<string, unknown> } {
    // Not documented: the real one passes over what it does not know, and that would hide a spelling mistake
    const odd = Object.keys(input).find(name => !TAKES.includes(name))
    if (odd !== undefined) throw invalid(odd, 'is not a property of a ticket')
    const set: Partial<Ticket> = {}
    const oneOf = (name: 'status' | 'priority' | 'type', all: readonly string[]) => {
      if (input[name] === undefined) return
      if (!(input[name] === null && name !== 'status') && !all.includes(input[name] as string)) throw invalid(name, `is not one of ${all.join(', ')}`)
      set[name] = input[name] as string
    }
    oneOf('status', STATUSES.filter(one => one !== 'closed'))
    oneOf('priority', PRIORITIES)
    oneOf('type', TYPES)
    if (input.subject !== undefined) {
      if (typeof input.subject !== 'string') throw invalid('subject', 'is not a text')
      set.subject = input.subject
    }
    if (input.external_id !== undefined) set.externalId = input.external_id === null ? null : String(input.external_id)
    if (input.tags !== undefined) {
      if (!Array.isArray(input.tags) || input.tags.some(tag => typeof tag !== 'string' || /\s/.test(tag))) throw invalid('tags', 'is not a list of tags')
      set.tags = [...new Set((input.tags as string[]).map(tag => tag.toLowerCase()))]
    }
    if (input.group_id !== undefined) {
      set.group = number(input.group_id, 'group_id')
      if (set.group !== null && !GROUPS.some(({ id }) => id === set.group)) throw invalid('group', 'is not a group')
    }
    if (input.assignee_id !== undefined) {
      set.assignee = number(input.assignee_id, 'assignee_id')
      if (set.assignee !== null && (userOf(set.assignee)?.role ?? 'end-user') === 'end-user') throw invalid('assignee', 'is not an agent')
    }
    const fields: Array<[number, FieldValue]> = []
    if (input.custom_fields !== undefined) {
      if (!Array.isArray(input.custom_fields) || input.custom_fields.some(one => !isRecord(one) || typeof one.id !== 'number')) throw invalid('custom_fields', 'is not a list of { id, value }')
      for (const { id, value } of input.custom_fields as Array<{ id: number; value: unknown }>) {
        const of = FIELDS.find(one => one.id === id && isOwn(one))
        // Not documented: the real one passes over a field that is not there
        if (!of) throw invalid('custom_fields', `there is no field ${id}`)
        if (of.fixed) throw invalid(of.title, 'cannot be edited by agents')
        fields.push([id, fieldValue(of, value)])
      }
    }
    let comment: { body: string; isPublic: boolean } | null = null
    if (input.comment !== undefined) {
      const given = input.comment
      if (!isRecord(given) || typeof given.body !== 'string') throw invalid('comment', 'has no body')
      if (given.body.trim() === '') throw invalid('comment', 'cannot be blank')
      // "true if a public comment; false if an internal note. The initial value set on ticket creation persists for any additional comment unless you change it"
      comment = { body: given.body, isPublic: given.public !== false }
    }
    const custom = isRecord(input.metadata) && isRecord(input.metadata.custom) ? input.metadata.custom : {}
    return { set, fields, comment, custom }
  }

  const bodyOf = (call: AppCall): Input => {
    const body = mediaType(call.headers) === 'application/json' ? jsonOf(call.body) : undefined
    if (!isRecord(body) || !isRecord(body.ticket)) throw badRequest('Invalid attribute', 'You passed an invalid value for the ticket attribute')
    return body.ticket
  }

  function requesterOf(value: unknown, usual: User): User {
    if (value === undefined) return usual
    const { email, name } = isRecord(value) ? value : { email: value, name: undefined }
    if (typeof email !== 'string' || !/^[^\s@]+@[^\s@]+$/.test(email)) throw invalid('requester', 'Email is not properly formatted')
    const known = users.find(one => one.email === email.toLowerCase())
    if (known) return known
    if (name !== undefined && typeof name !== 'string') throw invalid('requester', 'Name is not a text')
    // Not documented for a missing name: the part before the "@" is taken
    const made: User = { id: deskId('zendesk/user', email.toLowerCase()), name: name ?? email.split('@')[0]!, email: email.toLowerCase(), phone: null, role: 'end-user', organization: null, tags: [], locale: 'en-US' }
    users.push(made)
    return made
  }

  /** What a trigger does in every new Zendesk: the customer gets a mail of a public comment that somebody else wrote. */
  function mailTo(ticket: Ticket, comment: Comment): void {
    if (comment.isPublic && comment.author !== ticket.requester) mails.push({ to: userOf(ticket.requester)!.email, ticket: ticket.id, text: comment.body, at: comment.at })
  }

  function make(call: AppCall): Answer {
    const by = asks(call, 'tickets:write')
    const input = bodyOf(call)
    const { set, fields, comment, custom } = changes(input)
    if (comment === null) throw invalid('comment', 'Description: cannot be blank')
    const requester = requesterOf(input.requester, by)
    const at = stamp()
    const ticket: Ticket = { id: nextId(), externalId: null, subject: '', description: comment.body, status: 'new', priority: null, type: null, tags: [], assignee: null, group: null, organization: requester.organization, ...set, requester: requester.id, createdAt: at, updatedAt: at, fields: new Map(fields), comments: [], audits: [], deleted: false }
    if (ticket.assignee !== null && ticket.status === 'new') ticket.status = 'open'
    const first: Comment = { id: nextId(), author: by.id, ...comment, at, files: [] }
    ticket.comments.push(first)
    ticket.audits.push({ id: nextId(), author: by.id, at, custom })
    tickets.push(ticket)
    remember(ticket)
    mailTo(ticket, first)
    tell(ticket, 'created', {})
    return { status: 201, headers: { location: `https://${HOST}/api/v2/tickets/${ticket.id}.json` }, body: { ticket: shown(ticket), audit: shownAudit(ticket, ticket.audits[0]!) } }
  }

  function change(ticket: Ticket, by: User, input: Input): { audit: Audit; sent: Promise<SentAnswer> | null } {
    const { set, fields, comment, custom } = changes(input)
    // "Closed tickets can't be updated"
    if (ticket.status === 'closed') throw invalid('status', 'closed prevents ticket update')
    if (input.safe_update === true) {
      if (typeof input.updated_stamp !== 'string') throw invalid('updated_stamp', 'is needed for a safe update')
      if (Date.parse(input.updated_stamp) !== Date.parse(ticket.updatedAt)) throw new No(409, { error: 'UpdateConflict', description: 'Safe Update prevented the update due to outdated ticket data. Please fetch the latest ticket data and try again.' })
    }
    const old = { ...ticket }
    // two changes in one second have two times here: to somebody who compares them they are not the same
    const at = Math.max(Math.floor(now().getTime() / 1000), Math.floor(Date.parse(ticket.updatedAt) / 1000) + 1)
    Object.assign(ticket, set, { updatedAt: inSeconds(new Date(at * 1000)) })
    for (const [id, value] of fields) ticket.fields.set(id, value)
    const audit: Audit = { id: nextId(), author: by.id, at: ticket.updatedAt, custom }
    ticket.audits.push(audit)
    const events: Array<[string, Record<string, unknown>]> = []
    if (comment !== null) {
      const added: Comment = { id: nextId(), author: by.id, ...comment, at: ticket.updatedAt, files: [] }
      ticket.comments.push(added)
      mailTo(ticket, added)
      events.push(['comment_added', { comment: { id: String(added.id), body: added.body, is_public: added.isPublic, author: { id: String(by.id), is_staff: by.role !== 'end-user', name: by.name } } }])
      // a customer who writes again opens the ticket
      if (by.role === 'end-user' && ['pending', 'solved', 'hold'].includes(ticket.status)) ticket.status = 'open'
    }
    remember(ticket)
    if (ticket.status !== old.status) events.push(['status_changed', { current: ticket.status.toUpperCase(), previous: old.status.toUpperCase() }])
    if (ticket.priority !== old.priority) events.push(['priority_changed', { current: ticket.priority?.toUpperCase() ?? null, previous: old.priority?.toUpperCase() ?? null }])
    if (ticket.assignee !== old.assignee) events.push(['agent_assignment_changed', { current: ticket.assignee && String(ticket.assignee), previous: old.assignee && String(old.assignee) }])
    if (ticket.group !== old.group) events.push(['group_assignment_changed', { current: ticket.group && String(ticket.group), previous: old.group && String(old.group) }])
    if (ticket.tags.join() !== old.tags.join()) events.push(['tags_changed', { tags_added: ticket.tags.filter(tag => !old.tags.includes(tag)), tags_removed: old.tags.filter(tag => !ticket.tags.includes(tag)) }])
    for (const [id] of fields) events.push(['custom_field_changed', { field: { id: String(id) } }])
    const sent = events.map(([kind, event]) => tell(ticket, kind, event))
    return { audit, sent: sent[0] ?? null }
  }
  const shownAudit = (ticket: Ticket, { id, author, at, custom }: Audit) => ({ id, ticket_id: ticket.id, author_id: author, created_at: at, metadata: { system: { client: 'made up', location: 'Berlin' }, custom }, events: [], via: { channel: 'api' } })

  function tell(ticket: Ticket, kind: string, event: Record<string, unknown>): Promise<SentAnswer> | null {
    const text = (value: number | null) => (value === null ? null : String(value))
    return hook.tell({
      account_id: deskId('zendesk', 'account'), id: crypto.randomUUID(), type: `zen:event-type:ticket.${kind}`, subject: `zen:ticket:${ticket.id}`, time: now().toISOString(), zendesk_event_version: '2022-11-06', event,
      detail: { id: String(ticket.id), actor_id: String(ticket.audits.at(-1)?.author), subject: ticket.subject, description: ticket.description, status: ticket.status.toUpperCase(), priority: ticket.priority?.toUpperCase() ?? null, type: ticket.type?.toUpperCase() ?? null, tags: ticket.tags, requester_id: String(ticket.requester), assignee_id: text(ticket.assignee), group_id: text(ticket.group), organization_id: text(ticket.organization), external_id: ticket.externalId, is_public: ticket.comments[0]!.isPublic, created_at: ticket.createdAt, updated_at: ticket.updatedAt },
    })
  }

  /** How a ticket would look after a macro. It changes nothing. */
  function applied(ticket: Ticket, { does }: Macro): Record<string, unknown> {
    const filled = (text: string) => text.replaceAll('{{ticket.requester.name}}', userOf(ticket.requester)!.name).replaceAll('{{ticket.id}}', String(ticket.id))
    return {
      id: ticket.id, url: `https://${HOST}/api/v2/tickets/${ticket.id}.json`,
      ...(does.status && { status: does.status }), ...(does.priority && { priority: does.priority }), ...(does.tags && { tags: [...new Set([...ticket.tags, ...does.tags])] }), ...does.more,
      ...(does.comment && { comment: { body: filled(does.comment), public: does.isPublic, scoped_body: [['channel:all', filled(does.comment)]] } }),
      ...(does.fields && { fields: does.fields.map(([key, value]) => ({ id: field(key), value })) }),
    }
  }

  function exported(call: AppCall): Answer {
    // "The export endpoints are limited to 10 requests per minute", and only administrators may ask
    if (asks(call, 'tickets:read').role !== 'admin') throw forbidden()
    const wait = limits.take('zendesk/export', 10, 10 / 60)
    if (wait !== null) throw tooMany(wait)
    const { query } = call
    const cursor = query.get('cursor')
    const [start, from] = cursor === null ? [Number(query.get('start_time') ?? NaN) * 1000, 0] : (/^made-up-(\d+)-(\d+)$/.exec(Buffer.from(cursor, 'base64url').toString())?.slice(1).map(Number) ?? [NaN, NaN]) as [number, number]
    if (Number.isNaN(start)) throw badRequest('Invalid attribute', cursor === null ? 'start_time is required' : 'cursor is not valid')
    // "The time must be more than one minute in the past"
    if (cursor === null && start > now().getTime() - EXPORT_BEHIND_MS) throw new No(400, { error: 'InvalidValue', description: 'StartTimeTooRecent' })
    const size = sizeOf(query.get('per_page'), 1000, 1000)
    if (size === null) throw badRequest('Invalid attribute', 'per_page is at most 1000')
    const all = tickets.filter(ticket => Date.parse(ticket.updatedAt) >= start && Date.parse(ticket.updatedAt) <= now().getTime() - EXPORT_BEHIND_MS && !(ticket.deleted && query.get('exclude_deleted') === 'true')).sort((a, b) => a.updatedAt.localeCompare(b.updatedAt) || a.id - b.id)
    const { part, next } = pageOf(all, from, call.pageSize ?? size)
    const after = Buffer.from(`made-up-${start}-${from + part.length}`).toString('base64url')
    return { status: 200, body: { tickets: part.map(ticket => (ticket.deleted ? { ...shown(ticket), status: 'deleted' } : shown(ticket))), after_cursor: after, after_url: `${around.at(HOST)}${call.path}?cursor=${after}&per_page=${size}`, before_cursor: null, before_url: null, end_of_stream: next === null } }
  }

  // ── The addresses ─────────────────────────────────────────────────────────────────────────────�

  function api(call: AppCall): Answer {
    const { method, query } = call
    // the real one takes both forms
    const path = call.path.replace(/^\/api\/v2/, '').replace(/\.json$/, '')
    const at = (wanted: string, pattern: string) => (method === wanted ? partsOf(path, pattern) : null)
    if (at('GET', '/users/me')) return { status: 200, body: { user: shownUser(asks(call, 'users:read')) } }
    if (at('GET', '/users/search')) {
      asks(call, 'users:read')
      const terms = termsOf(query.get('query') ?? '')
      if (terms.length === 0) throw badRequest('Invalid Query', 'query is required')
      const of: Record<string, (user: User, term: Term) => boolean> = { email: (user, { value }) => user.email === value.toLowerCase(), name: (user, term) => holds(user.name, term), role: (user, { value }) => user.role === value }
      return byNumber(users.filter(user => matches(user, terms, of, one => `${one.name} ${one.email}`)), call, 'users', shownUser)
    }
    let parts = at('GET', '/users/{id}')
    if (parts) {
      asks(call, 'users:read')
      const user = users.find(({ id }) => String(id) === parts!.id)
      if (!user) throw notFound()
      return { status: 200, body: { user: shownUser(user) } }
    }
    if (at('GET', '/search/export')) return asks(call, 'tickets:read'), search(call)
    if (at('GET', '/incremental/tickets/cursor')) return exported(call)
    if (at('GET', '/ticket_fields')) {
      const by = asks(call, 'account_settings:read')
      return byCursor(FIELDS, call, 'ticket_fields', ({ id, type, title, description = '', options, active = true, fixed }) => ({ id, url: `https://${HOST}/api/v2/ticket_fields/${id}.json`, type, title, raw_title: title, description, agent_description: null, active, required: false, removable: !['subject', 'status'].includes(type), agent_can_edit: fixed !== true, editable_in_portal: false, position: 1, ...(options && { custom_field_options: options.map(([value, name], n) => ({ id: id + n + 1, name, raw_name: name, value, default: false })) }), created_at: '2026-01-05T09:00:00Z', updated_at: '2026-01-05T09:00:00Z', ...(by.role === 'admin' && { visible_in_portal: false }) }))
    }
    if (at('GET', '/macros/search')) {
      asks(call, 'macros:read')
      const words = plainText(query.get('query') ?? '')
      if (words === '') throw badRequest('Invalid attribute', 'query is required')
      const active = query.get('active')
      return byNumber(MACROS.filter(macro => plainText(macro.title).includes(words) && (active === null || String(macro.active) === active)), call, 'macros', shownMacro)
    }
    if (at('GET', '/help_center/articles/search')) {
      asks(call, 'hc:read')
      const words = query.get('query') ?? ''
      if (words === '' && query.get('label_names') === null) throw badRequest('Invalid attribute', 'one of query, category, section or label_names is required')
      const wanted = plainText(words).split(/\s+/)
      return byNumber(ARTICLES.filter(({ draft, locale, title, body }) => !draft && (query.get('locale') === null || query.get('locale')!.toLowerCase() === locale) && wanted.every(word => plainText(`${title} ${body}`).includes(word))), call, 'results', one => ({ ...shownArticle(one), snippet: one.title, result_type: 'article' }))
    }
    if ((parts = at('GET', '/help_center/articles/{id}'))) {
      asks(call, 'hc:read')
      const article = ARTICLES.find(({ id }) => String(id) === parts!.id)
      if (!article) throw notFound()
      return { status: 200, body: { article: shownArticle(article) } }
    }
    if (at('GET', '/tickets')) {
      asks(call, 'tickets:read')
      const external = query.get('external_id')
      return byNumber(tickets.filter(one => !one.deleted && (external === null || one.externalId === external)), call, 'tickets', shown)
    }
    if (at('POST', '/tickets')) return make(call)
    if ((parts = at('GET', '/tickets/{ticket}/macros/{macro}/apply'))) {
      asks(call, 'macros:read')
      const ticket = ticketOf(parts.ticket!)
      const macro = MACROS.find(({ id }) => String(id) === parts!.macro)
      if (!macro) throw notFound()
      return { status: 200, body: { result: { ticket: applied(ticket, macro) } } }
    }
    if ((parts = at('GET', '/tickets/{ticket}/comments'))) {
      asks(call, 'tickets:read')
      const ticket = ticketOf(parts.ticket!)
      const comments = query.get('sort') === '-created_at' ? [...ticket.comments].reverse() : ticket.comments
      // "When true, inline images are also listed as attachments in the response"
      const withInline = query.get('include_inline_images') === 'true'
      const page = byCursor(comments, call, 'comments', ({ id, author, body, html: kept, isPublic, at: when, files }) => ({
        id, type: 'Comment', audit_id: ticket.audits.find(one => one.at === when && one.author === author)?.id, via: { channel: kept === undefined ? 'web' : 'email', source: { from: {}, to: {}, rel: null } }, author_id: author, body, plain_body: body,
        html_body: kept === undefined ? asPage(body) : `<div class="zd-comment" dir="auto">${store.pageWith(kept, files, linkTo)}</div>`, public: isPublic, created_at: when, metadata: { system: {}, custom: {} },
        attachments: files.filter(({ cid }) => withInline || cid === null).map(file => ({
          url: `https://${HOST}/api/v2/attachments/${file.id}.json`, id: file.id, file_name: file.name, content_url: linkTo(file), mapped_content_url: linkTo(file), content_type: file.type, size: file.bytes.length, width: file.width, height: file.height,
          inline: file.cid !== null, deleted: file.isGone, malware_access_override: false, malware_scan_result: file.isBad ? 'malware_found' : 'malware_not_found', thumbnails: [],
        })),
      }), 100)
      if (query.get('include') !== 'users') return page
      const { comments: shownOnes } = page.body as { comments: Array<{ author_id: number }> }
      return { ...page, body: { ...(page.body as object), users: users.filter(({ id }) => shownOnes.some(one => one.author_id === id)).map(shownUser) } }
    }
    if ((parts = at('GET', '/tickets/{ticket}/audits'))) {
      asks(call, 'tickets:read')
      const ticket = ticketOf(parts.ticket!)
      const audits = query.get('sort') === '-created_at' ? [...ticket.audits].reverse() : ticket.audits
      return byCursor(audits, call, 'audits', one => shownAudit(ticket, one))
    }
    if ((parts = partsOf(path, '/tickets/{ticket}'))) {
      if (method === 'GET') return asks(call, 'tickets:read'), { status: 200, body: { ticket: shown(ticketOf(parts.ticket!)) } }
      if (method === 'PUT') {
        const by = asks(call, 'tickets:write')
        const ticket = ticketOf(parts.ticket!)
        const { audit } = change(ticket, by, bodyOf(call))
        return { status: 200, body: { ticket: shown(ticket), audit: shownAudit(ticket, audit) } }
      }
      if (method === 'DELETE') {
        asks(call, 'tickets:write')
        const ticket = ticketOf(parts.ticket!)
        Object.assign(ticket, { deleted: true, updatedAt: stamp() })
        remember(ticket)
        return { status: 204 }
      }
    }
    throw new No(404, { error: 'InvalidEndpoint', description: 'Not found' })
  }

  const refusal = ({ status, headers, body }: No): Answer => ({ status, headers, body })
  /** The ticket that a command means: by its number or its subject. */
  const meant = (input: Input): Ticket => {
    const text = String(input.ticket ?? '')
    const ticket = tickets.find(one => !one.deleted && (String(one.id) === text || one.subject === text))
    if (!ticket) throw new BadCommand(`there is no ticket ${JSON.stringify(text.slice(0, 60))}`)
    return ticket
  }
  const byHand = async (ticket: Ticket, by: User, input: Input): Promise<{ sent: SentAnswer | null }> => {
    try {
      return { sent: await change(ticket, by, input).sent }
    } catch (error) {
      if (error instanceof No) throw new BadCommand(JSON.stringify(error.body.details ?? error.body.description))
      throw error
    }
  }

  return {
    name: 'zendesk',
    label: 'Zendesk: tickets, answers, notes and macros',
    hosts: [HOST, STORE],
    fixed: [`${HOST}/api/v2/users/me`, `${HOST}/api/v2/users/search`, `${HOST}/api/v2/help_center/articles/search`, `${HOST}/api/v2/macros/search`],
    async handle(call) {
      try {
        if (call.path === '/oauth/authorizations/new' && call.method === 'GET') return signIn.authorize(call)
        if (call.path === '/oauth/tokens' && call.method === 'POST') return await signIn.token(call)
        if (call.host === STORE) return store.give(call)
        if (call.path.startsWith('/api/v2/')) return api(call)
        const key = /^\/attachments\/token\/([^/]+)\/?$/.exec(call.path)?.[1]
        if (key !== undefined && call.method === 'GET') {
          // as with "private attachments": whoever may not see the ticket gets no file
          asks(call, 'tickets:read')
          const file = store.file(key)
          return file && !file.isGone ? { status: 302, headers: { location: store.addressOf(file, STORE, 'attachment/10001') } } : html(404, 'Not here', '<h1>Not here</h1>')
        }
        return html(404, 'Not here', '<h1>Not here</h1>')
      } catch (error) {
        if (error instanceof No) return refusal(error)
        throw error
      }
    },
    failure(kind, call, retryAfter) {
      if (kind === 'limit_429') return refusal(tooMany(retryAfter))
      if (kind === 'error_500') return refusal(new No(500, { error: 'InternalServerError', description: 'Something went wrong (ordered)' }))
      signIn.end(call)
      return refusal(new No(401, { error: 'invalid_token', error_description: 'The access token provided is expired, revoked, malformed or invalid for other reasons.' }))
    },
    state: () => ({
      tickets: tickets.filter(({ deleted }) => !deleted).map(({ fields, comments, audits, requester, assignee, group, organization, deleted: _, ...ticket }) => ({ ...ticket, customer: userOf(requester)!.email, assignee: userOf(assignee)?.email ?? null, group: GROUPS.find(({ id }) => id === group)?.name ?? null, organization: orgOf(organization)?.name ?? null, fields: Object.fromEntries([...fields].map(([id, value]) => [FIELDS.find(one => one.id === id)!.title, value])), comments: comments.map(({ author, body, isPublic }) => ({ from: userOf(author)!.email, isPublic, body })), marks: audits.flatMap(({ custom }) => (Object.keys(custom).length > 0 ? [custom] : [])) })),
      deleted: tickets.filter(({ deleted }) => deleted).map(({ id }) => id),
      mails,
      customers: users.filter(({ role }) => role === 'end-user').map(({ name, email }) => ({ name, email })),
      connected: signIn.state(),
      webhook: { url: hook.url ?? '' },
    }),
    signIns: () => ({ site: DEV_ZENDESK.site, ...signIn.signIns(), webhook_secret: DEV_ZENDESK.webhookSecret }),
    guide: {
      follows: [`${DOCS}/api-reference/ticketing/tickets/tickets/`, `${DOCS}/api-reference/ticketing/ticket-management/search/`, `${DOCS}/api-reference/ticketing/ticket-management/incremental_exports/`, `${DOCS}/api-reference/ticketing/business-rules/macros/`, `${DOCS}/api-reference/webhooks/event-types/ticket-events/`, `${DOCS}/documentation/webhooks/verifying/`, `${DOCS}/api-reference/introduction/rate-limits/`],
      read: '2026-12-28',
      notPlayed: ['the other hosts: only the site "acme" is there', 'forms, brands, custom statuses, followers, side conversations and merged tickets', 'the search of anything but tickets, and other properties than status, priority, requester, assignee, organization, tags, updated and created', 'triggers other than the mail to the customer about a public comment'],
      refusals: [
        { what: 'A token that is unknown, ended or taken back', answer: '401 invalid_token', document: `${DOCS}/documentation/ticketing/working-with-oauth/creating-and-using-oauth-tokens-with-the-api/` },
        { what: 'A call that needs a scope the token does not have, or somebody without a seat', answer: '403 Forbidden', document: `${DOCS}/api-reference/introduction/security-and-auth/` },
        { what: 'A change with "safe_update" and the time of an older state', answer: '409 UpdateConflict', document: `${DOCS}/documentation/ticketing/managing-tickets/creating-and-updating-tickets/` },
        { what: 'A change of a closed ticket, a choice that a field does not have, a text in a field for numbers', answer: '422 RecordInvalid', document: `${DOCS}/api-reference/ticketing/tickets/tickets/` },
        { what: 'A search for something that is less than two minutes old', answer: '200, without it', document: `${DOCS}/api-reference/ticketing/ticket-management/search/` },
        { what: 'An export by somebody who is no administrator', answer: '403', document: `${DOCS}/api-reference/ticketing/ticket-management/incremental_exports/` },
        { what: 'An export from a time that is less than a minute ago', answer: '400 StartTimeTooRecent', document: `${DOCS}/api-reference/ticketing/ticket-management/incremental_exports/` },
        { what: 'More than 400 calls in a minute, 100 searches or 10 exports', answer: '429 with Retry-After', document: `${DOCS}/api-reference/introduction/rate-limits/` },
        { what: 'A webhook that answers 409, 429 or 503, or not at all', answer: 'it comes again, three times', document: `${DOCS}/api-reference/webhooks/introduction/` },
      ],
    },
    commands: {
      app: hook.command,
      write: {
        takes: '{ "customer": "kim", "text": "It is hot" or "html": "<p>…<img src=\\"cid:shot\\"></p>", "files"?: [{ "name": "a.png", "base64": "…", "cid"?: "shot" }], "subject"?: "My printer", "ticket"?: "<number or subject>" }: the customer writes, a new ticket or once more to one',
        async run(input) {
          onlyFields(input, 'customer', 'text', 'html', 'files', 'subject', 'ticket')
          const customer = users.find(({ email }) => email === customerOf(input.customer).email)!
          const { text, html: page, files } = input
          if (input.ticket !== undefined) {
            const { body, html: kept, files: came } = mailIn({ text, html: page, files })
            const ticket = meant(input)
            const done = await byHand(ticket, customer, { comment: { body, public: true } })
            Object.assign(ticket.comments.at(-1)!, { ...(page !== undefined && { html: kept }), files: came })
            return done
          }
          const ticket = begin({ customer: input.customer, subject: maybeText(input, 'subject') ?? (maybeText(input, 'text') ?? 'A mail').slice(0, 80), ...(text !== undefined && { text }), ...(page !== undefined && { html: page }), ...(files !== undefined && { files }) }, stamp())
          return { ticket: ticket.id, sent: await tell(ticket, 'created', {}) }
        },
      },
      change: {
        takes: '{ "person": "mia", "ticket": "<number or subject>", "status"?, "priority"?, "answer"?: "…", "note"?: "…" }: a colleague works in Zendesk',
        run(input) {
          onlyFields(input, 'person', 'ticket', 'status', 'priority', 'answer', 'note')
          const by = userOf(agentId(personOf(input.person)))
          if (!by) throw new BadCommand('this person has no seat in this Zendesk')
          const said = maybeText(input, 'answer') ?? maybeText(input, 'note')
          return byHand(meant(input), by, { ...(input.status !== undefined && { status: input.status }), ...(input.priority !== undefined && { priority: input.priority }), ...(said !== undefined && { comment: { body: said, public: input.answer !== undefined } }) })
        },
      },
      ...store.commands,
      ...signIn.commands,
    },
    messages: () => tickets.flatMap(({ subject, comments }) => comments.map(({ author, body, isPublic, at }) => ({ at, from: userOf(author)!.name, place: subject, text: body, more: isPublic ? '' : 'a note for colleagues' }))),
    begin(start) {
      if (!isRecord(start) || Object.keys(start).join() !== 'tickets' || !Array.isArray(start.tickets) || start.tickets.some(one => !isRecord(one))) throw new BadCommand('zendesk begins with { "tickets": [{ "customer": "kim", "subject": "My printer", "text": "It is hot" }] }')
      tickets = []
      index = new Map()
      // an hour ago, so that the search knows them
      for (const one of start.tickets as Input[]) begin(one, inSeconds(new Date(now().getTime() - 3_600_000)))
    },
    account: person => signIn.account(person),
    reset,
  }
}

/** "Sign the body and signature timestamp with the webhook secret key using SHA256, then base64 encoding the resulting digest." */
export const zendeskSignature = (timestamp: string, body: string, secret: string): string => createHmac('sha256', secret).update(timestamp + body).digest('base64')
