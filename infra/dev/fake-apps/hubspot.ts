/**
 * A made-up HubSpot (CNX-8, #2016): contacts, companies, deals, tickets and notes with the properties of a company, the search that needs a
 * moment, pipelines, colleagues, conversations with customers, the sign-in with OAuth, and signed lists of events.
 *
 * A message in a conversation goes to the customer as a mail. So the state has a list of `mails`: a note that stands there would be a mistake
 * that nobody can take back. Sources: `guide` at the end of this file. Where a document leaves something open, the code says `Not documented`
 * and takes the stricter way.
 */
import { createHmac } from 'node:crypto'
import { BadCommand, isRecord, jsonOf, mediaType, onlyFields, partsOf, PEOPLE, personOf, textIn, type Answer, type AppCall, type AppService, type Around, type Input, type Person, type SentAnswer } from './core.ts'
import { COMPANIES, customerOf, CUSTOMERS, DeskHook, deskId, DeskSignIn, maybeText, plainText, type SignedIn } from './desk.ts'
import { html } from './oauth.ts'

const KINDS = ['contacts', 'companies', 'deals', 'tickets', 'notes'] as const
type Kind = (typeof KINDS)[number]
const ONE: Readonly<Record<Kind, string>> = { contacts: 'contact', companies: 'company', deals: 'deal', tickets: 'ticket', notes: 'note' }

export const DEV_HUBSPOT = {
  clientId: 'made-up-hubspot-client',
  clientSecret: 'made-up-hubspot-client-secret',
  portal: 1234567,
  /** The property with which Nexgile finds what it made. An administrator makes it once. */
  mark: 'nexgile_attempt',
  scopes: ['oauth', ...['contacts', 'companies', 'deals', 'tickets'].flatMap(kind => [`crm.objects.${kind}.read`, `crm.objects.${kind}.write`]), 'crm.objects.owners.read', 'conversations.read', 'conversations.write'],
  lasts: 1800,
} as const

const DOCS = 'https://developers.hubspot.com/docs'
const [API, LOGIN, PAGES] = ['api.hubapi.com', 'api.hubspot.com', 'app.hubspot.com']
const VERSION = '2026-09'
/** "newly created or updated CRM objects may take a few moments to appear in search results" */
const INDEX_MS = 20_000
const DAY_CALLS = 250_000

interface Property { name: string; label: string; type: string; fieldType: string; description?: string; options?: ReadonlyArray<readonly [value: string, label: string]>; own?: true; calculated?: true; hidden?: true; unique?: true }
const text = (name: string, label: string, more: Partial<Property> = {}): Property => ({ name, label, type: 'string', fieldType: 'text', ...more })
const choice = (name: string, label: string, options: Property['options'], more: Partial<Property> = {}): Property => ({ name, label, type: 'enumeration', fieldType: 'select', options, ...more })
const owner = (label: string): Property => ({ name: 'hubspot_owner_id', label, type: 'enumeration', fieldType: 'select' })
const MARK = text(DEV_HUBSPOT.mark, 'Nexgile attempt', { own: true, unique: true })
const LEVEL = choice('contract_level', 'Contract level', [['gold', 'Gold'], ['silver', 'Silver'], ['none', 'Ohne Vertrag']], { own: true, description: 'What the customer pays for' })

const PIPELINES = {
  deals: [{ id: 'default', label: 'Sales Pipeline', stages: [['appointmentscheduled', 'Appointment Scheduled', false], ['contractsent', 'Contract Sent', false], ['closedwon', 'Closed Won', true], ['closedlost', 'Closed Lost', true]] }],
  tickets: [
    { id: '0', label: 'Support Pipeline', stages: [['1', 'New', false], ['2', 'Waiting on contact', false], ['3', 'Waiting on us', false], ['4', 'Closed', true]] },
    { id: '7', label: 'Reklamationen', stages: [['71', 'Neu', false], ['72', 'Erledigt', true]] },
  ],
} as const
const stagesOf = (kind: 'deals' | 'tickets'): Array<[string, string]> => PIPELINES[kind].flatMap(({ label, stages }) => stages.map(([id, name]): [string, string] => [id, `${name} (${label})`]))

const PROPERTIES: Readonly<Record<Kind, readonly Property[]>> = {
  contacts: [
    MARK, LEVEL, text('serial_numbers', 'Serial numbers', { own: true }),
    text('email', 'Email'), text('firstname', 'First Name'), text('lastname', 'Last Name'), text('phone', 'Phone Number', { fieldType: 'phonenumber' }), text('jobtitle', 'Job Title'),
    choice('lifecyclestage', 'Lifecycle Stage', [['lead', 'Lead'], ['opportunity', 'Opportunity'], ['customer', 'Customer']], { fieldType: 'radio' }), owner('Contact owner'),
  ],
  companies: [MARK, LEVEL, text('name', 'Company name'), text('domain', 'Company Domain Name'), text('phone', 'Phone Number', { fieldType: 'phonenumber' }), text('city', 'City'), text('country', 'Country/Region'), text('description', 'Description', { fieldType: 'textarea' }), owner('Company owner')],
  deals: [
    MARK, { name: 'discount', label: 'Discount', type: 'number', fieldType: 'number', own: true },
    text('dealname', 'Deal Name'), { name: 'amount', label: 'Amount', type: 'number', fieldType: 'number' }, choice('dealstage', 'Deal Stage', stagesOf('deals'), { fieldType: 'radio' }), choice('pipeline', 'Pipeline', PIPELINES.deals.map(({ id, label }) => [id, label])),
    { name: 'closedate', label: 'Close Date', type: 'datetime', fieldType: 'date' }, text('description', 'Deal Description', { fieldType: 'textarea' }), owner('Deal owner'),
  ],
  tickets: [
    MARK, LEVEL,
    choice('parts', 'Parts', [['paper', 'Paper'], ['ink', 'Ink'], ['roller', 'Walze']], { own: true, fieldType: 'checkbox' }),
    text('serial', 'Serial number', { own: true }),
    { name: 'printers', label: 'Number of printers', type: 'number', fieldType: 'number', own: true },
    { name: 'visit', label: 'Day of the visit', type: 'date', fieldType: 'date', own: true },
    { name: 'on_site', label: 'On site', type: 'bool', fieldType: 'booleancheckbox', options: [['true', 'Yes'], ['false', 'No']], own: true },
    { name: 'hours_open', label: 'Hours open', type: 'number', fieldType: 'calculation_equation', own: true, calculated: true },
    text('secret_word', 'Secret word', { own: true, hidden: true }),
    text('subject', 'Ticket name'), text('content', 'Ticket description', { fieldType: 'textarea' }), choice('hs_pipeline_stage', 'Ticket status', stagesOf('tickets')), choice('hs_pipeline', 'Pipeline', PIPELINES.tickets.map(({ id, label }) => [id, label])),
    choice('hs_ticket_priority', 'Priority', [['LOW', 'Low'], ['MEDIUM', 'Medium'], ['HIGH', 'High'], ['URGENT', 'Urgent']]), owner('Ticket owner'),
  ],
  notes: [text('hs_note_body', 'Note body', { fieldType: 'html' }), { name: 'hs_timestamp', label: 'Activity date', type: 'datetime', fieldType: 'date' }, owner('Activity assigned to')],
}
/** What a search with words looks into. */
const SEARCHED: Readonly<Record<Kind, readonly string[]>> = { contacts: ['firstname', 'lastname', 'email', 'phone'], companies: ['phone', 'name', 'domain'], deals: ['dealname', 'pipeline', 'dealstage', 'description'], tickets: ['subject', 'content', 'hs_pipeline_stage'], notes: ['hs_note_body'] }
/** What a new record has to have. One of each group. */
const NEEDED: Readonly<Record<Kind, readonly (readonly string[])[]>> = { contacts: [['email', 'firstname', 'lastname']], companies: [['name', 'domain']], deals: [['dealname'], ['dealstage']], tickets: [['subject'], ['hs_pipeline_stage']], notes: [['hs_timestamp']] }
/** The numbers of the links that HubSpot has by itself, from the kind that is made. */
const LINKS: Readonly<Partial<Record<Kind, Partial<Record<Kind, number>>>>> = {
  contacts: { companies: 1 }, deals: { contacts: 3, companies: 5 }, tickets: { contacts: 16, companies: 26 }, notes: { contacts: 202, companies: 190, deals: 214, tickets: 228 },
}
const changedName = (kind: Kind): string => (kind === 'contacts' ? 'lastmodifieddate' : 'hs_lastmodifieddate')

interface Item { id: string; kind: Kind; values: Map<string, string>; createdAt: string; updatedAt: string; archived: boolean; links: Set<string> }
interface Message { id: string; thread: string; type: 'MESSAGE' | 'COMMENT' | 'WELCOME_MESSAGE'; at: string; from: string; name: string; address: string | null; text: string; subject: string | null; direction: 'INCOMING' | 'OUTGOING' | null }
interface Thread { id: string; ticket: string; contact: string; channel: '1000' | '1002'; assigned: string | null; spam: boolean; messages: Message[] }

/** An error in the words of the API. */
class No extends Error {
  constructor(readonly status: number, readonly category: string, message: string, readonly more: Record<string, unknown> = {}) {
    super(message)
  }
}
const invalid = (message: string, code: string, propertyName?: string) => new No(400, 'VALIDATION_ERROR', message, { errors: [{ message, code, ...(propertyName !== undefined && { context: { propertyName: [propertyName] } }) }] })
const notFound = () => new No(404, 'OBJECT_NOT_FOUND', 'Object not found. objectId are usually numeric.')
const overLimit = (policy: 'DAILY' | 'TEN_SECONDLY_ROLLING' | 'SECONDLY') => new No(429, 'RATE_LIMITS', `You have reached your ${policy.toLowerCase()} limit.`, { errorType: 'RATE_LIMIT', policyName: policy })

const agentsOf = () => PEOPLE.filter(({ outside, email }) => !outside && email.endsWith('@acme.test'))
const ownerId = (person: Person) => String(deskId('hubspot/owner', person.email))
const userId = (person: Person) => String(deskId('hubspot/user', person.email))
const START_FIELDS = ['customer', 'subject', 'text', 'stage', 'priority', 'owner', 'fields'] as const

export function createHubspot(around: Around): AppService {
  const { now, limits } = around
  const signIn = new DeskSignIn(now, { system: 'hubspot', title: 'HubSpot', clientId: DEV_HUBSPOT.clientId, clientSecret: DEV_HUBSPOT.clientSecret, scopes: DEV_HUBSPOT.scopes, between: ' ', lasts: DEV_HUBSPOT.lasts, itself: null, more: ({ scopes }) => ({ hub_id: DEV_HUBSPOT.portal, scopes }) })
  const hook: DeskHook = new DeskHook(around, body => ({
    service: 'hubspot', kind: `event/${(JSON.parse(body) as Array<{ subscriptionType: string }>)[0]!.subscriptionType}`,
    // "your service takes longer than five seconds", "retried up to 10 times … spread out over the next 24 hours"
    timeoutMs: 5_000, again: [60_000, 300_000, 900_000, 3_600_000, 3_600_000, 7_200_000, 7_200_000, 14_400_000, 14_400_000, 28_800_000],
    headers: (signed) => {
      const at = String(now().getTime() - (signed === 'old' ? 10 * 60_000 : 0))
      return { 'content-type': 'application/json', 'user-agent': 'HubSpot Connect 2.0', 'x-hubspot-request-timestamp': at, 'x-hubspot-signature-version': 'v3', 'x-hubspot-signature-v3': hubspotSignature('POST', hook.url!, body, at, signed === 'wrong' ? 'another secret' : DEV_HUBSPOT.clientSecret) }
    },
  }))
  let items: Item[]
  let threads: Thread[]
  let mails: Array<{ to: string; ticket: string; text: string; at: string }>
  /** Each time a record changes, how it stood then: the search knows it a moment later. */
  let index: Map<Item, Array<{ at: number; as: Item | null }>>
  let hasMark: boolean
  let callsLeft: number
  let events: number

  const nextId = () => String(40_000_000_000 + around.next())
  const propertiesOf = (kind: Kind) => PROPERTIES[kind].filter(one => one !== MARK || hasMark)
  const keyOf = (kind: Kind, id: string) => `${kind}/${id}`
  const find = (kind: Kind, id: string, archived = false) => items.find(one => one.kind === kind && one.id === id && one.archived === archived)
  const linked = (item: Item, kind: Kind) => items.filter(one => one.kind === kind && !one.archived && item.links.has(keyOf(kind, one.id)))
  const contactOf = (email: string) => items.find(one => one.kind === 'contacts' && !one.archived && one.values.get('email') === email)!

  function reset(): void {
    signIn.reset()
    hook.url = null
    items = []
    threads = []
    mails = []
    index = new Map()
    hasMark = true
    callsLeft = DAY_CALLS
    events = 0
    const long = new Date(now().getTime() - 90 * 86_400_000)
    for (const one of COMPANIES) put('companies', { name: one.name, domain: one.domain, ...(one.key === 'kunde' && { contract_level: 'gold' }) }, long, String(deskId('hubspot/company', one.domain)))
    for (const one of CUSTOMERS) {
      const [firstname, ...rest] = one.name.split(' ')
      const contact = put('contacts', { email: one.email, firstname: firstname!, lastname: rest.join(' '), ...(one.phone !== '' && { phone: one.phone }), lifecyclestage: 'customer' }, long, String(deskId('hubspot/contact', one.email)))
      const company = COMPANIES.find(({ key }) => key === one.company)
      if (company) link(contact, find('companies', String(deskId('hubspot/company', company.domain)))!, long.getTime())
    }
    const before = (days: number) => new Date(now().getTime() - days * 86_400_000)
    const deal = put('deals', { dealname: 'Zehn Drucker', amount: '1999.9', dealstage: 'contractsent', pipeline: 'default', closedate: '2027-04-30T00:00:00.000Z', hubspot_owner_id: ownerId(personOf('mia')), discount: '10.5' }, before(10))
    link(deal, contactOf('kim@kunde.test'), before(10).getTime())
    begin({ customer: 'kim', subject: 'Hilfe, mein Drucker brennt! 🔥', text: 'Die Farben sind sehr schön.\nWas soll ich tun?', stage: '1', priority: 'HIGH', owner: 'mia', fields: { contract_level: 'gold', parts: 'paper;ink', serial: 'DR-4711', printers: '3', on_site: 'true', secret_word: 'swordfish' } }, before(2))
    begin({ customer: 'una', subject: 'Order "2027/03" is late', text: "Where is my order? It's been two weeks.", stage: '2', priority: 'MEDIUM', owner: 'eddie' }, before(5))
    begin({ customer: 'otto', subject: 'Refund', text: 'I would like my money back.' }, before(1))
    begin({ customer: 'kim2', subject: 'Danke', text: 'Alles gut.', stage: '4' }, before(60))
  }

  function put(kind: Kind, values: Record<string, string>, at: Date, id = nextId()): Item {
    const item: Item = { id, kind, values: new Map(Object.entries(values)), createdAt: at.toISOString(), updatedAt: at.toISOString(), archived: false, links: new Set() }
    items.push(item)
    remember(item, at.getTime())
    return item
  }
  function link(one: Item, other: Item, at?: number): void {
    one.links.add(keyOf(other.kind, other.id))
    other.links.add(keyOf(one.kind, one.id))
    for (const item of [one, other]) remember(item, at)
  }
  function remember(item: Item, at = now().getTime()): void {
    index.set(item, [...(index.get(item) ?? []), { at, as: item.archived ? null : { ...item, values: new Map(item.values), links: new Set(item.links) } }])
  }

  /** A customer writes a mail: a ticket with its conversation. */
  function begin(input: Input, at: Date): Item {
    onlyFields(input, ...START_FIELDS)
    const contact = contactOf(customerOf(input.customer ?? 'kim').email)
    if (input.fields !== undefined && !isRecord(input.fields)) throw new BadCommand('fields is an object, such as { "contract_level": "gold" }')
    const subject = textIn(input, 'subject')
    const said = maybeText(input, 'text') ?? ''
    const by = input.owner === undefined ? null : personOf(input.owner)
    const given: Record<string, unknown> = { subject, content: said, hs_pipeline_stage: maybeText(input, 'stage') ?? '1', ...(input.priority !== undefined && { hs_ticket_priority: input.priority }), ...(by && { hubspot_owner_id: ownerId(by) }), ...(input.fields as Input | undefined) }
    let values: Map<string, string | null>
    try {
      values = written('tickets', given)
    } catch (error) {
      if (error instanceof No) throw new BadCommand(error.message)
      throw error
    }
    const ticket = put('tickets', Object.fromEntries([...values].filter((one): one is [string, string] => one[1] !== null)), at)
    link(ticket, contact, at.getTime())
    const thread: Thread = { id: nextId(), ticket: ticket.id, contact: contact.id, channel: '1002', assigned: by === null ? null : `A-${userId(by)}`, spam: false, messages: [] }
    threads.push(thread)
    say(thread, { type: 'WELCOME_MESSAGE', from: 'S-hubspot', name: 'HubSpot', address: null, text: 'Hi there', subject: null, direction: null }, at)
    heard(thread, said, at)
    return ticket
  }
  function say(thread: Thread, message: Omit<Message, 'id' | 'thread' | 'at'>, at = now()): Message {
    const made: Message = { ...message, id: `made-up-message-${around.next()}`, thread: thread.id, at: at.toISOString() }
    thread.messages.push(made)
    return made
  }
  function heard(thread: Thread, words: string, at = now()): Message {
    const contact = items.find(one => one.kind === 'contacts' && one.id === thread.contact)!
    const ticket = items.find(one => one.kind === 'tickets' && one.id === thread.ticket)!
    return say(thread, { type: 'MESSAGE', from: `V-${contact.id}`, name: nameOf(contact), address: contact.values.get('email') ?? null, text: words, subject: ticket.values.get('subject') ?? null, direction: 'INCOMING' }, at)
  }
  const nameOf = ({ values }: Item) => [values.get('firstname'), values.get('lastname')].filter(Boolean).join(' ')

  // ── Who asks ─────────────────────────────────────────────────────────────────────────

  function asks(call: AppCall, scope: string | null): SignedIn {
    const who = signIn.who(call)
    if (typeof who === 'string') throw new No(401, who === 'expired' ? 'EXPIRED_AUTHENTICATION' : 'INVALID_AUTHENTICATION', who === 'expired' ? 'The OAuth token used to make this call expired.' : 'Authentication credentials not found. This API supports OAuth 2.0 authentication.')
    if (scope !== null && !who.scopes.includes(scope)) throw new No(403, 'MISSING_SCOPES', "This app hasn't been granted all required scopes to make this call.", { errors: [{ message: 'One or more of the following scopes are required.', context: { requiredGranularScopes: [scope] } }] })
    if (callsLeft <= 0) throw overLimit('DAILY')
    callsLeft--
    // "100 requests per 10 seconds" for a private app in the smallest plan
    if (limits.take('hubspot', 100, 10) !== null) throw overLimit('TEN_SECONDLY_ROLLING')
    return who
  }
  /** "Notes … crm.objects.contacts.read" */
  const scopeOf = (kind: Kind, does: 'read' | 'write') => `crm.objects.${kind === 'notes' ? 'contacts' : kind}.${does}`

  // ── Records ──────────────────────────────────────────────────────────────────────────

  function shown(item: Item, names: readonly string[], more: Record<string, unknown> = {}): Record<string, unknown> {
    const always: Record<string, string> = { hs_object_id: item.id, createdate: item.createdAt, [changedName(item.kind)]: item.updatedAt }
    const known = propertiesOf(item.kind)
    // a property that is not there is left out, and one without a value is null
    const asked = names.flatMap((name): Array<[string, string | null]> => (Object.hasOwn(always, name) ? [[name, always[name]!]] : known.some(one => one.name === name) ? [[name, name === 'hours_open' ? '12' : (item.values.get(name) ?? null)]] : []))
    return { id: item.id, properties: { ...always, ...Object.fromEntries(asked) }, createdAt: item.createdAt, updatedAt: item.updatedAt, archived: item.archived, ...more }
  }

  function writtenValue({ name, type, fieldType, options }: Property, value: unknown): string | null {
    if (value === null || value === '') return null
    if (typeof value !== 'string' && typeof value !== 'number' && typeof value !== 'boolean') throw invalid(`${name} is not a text`, 'INVALID_JSON', name)
    const given = String(value)
    switch (type) {
      case 'number': if (!/^-?\d+(\.\d+)?$/.test(given)) throw invalid(`${name} was not a valid number`, 'INVALID_INTEGER', name)
        return String(Number(given))
      case 'bool': if (!['true', 'false'].includes(given)) throw invalid(`${given} is not true or false`, 'INVALID_OPTION', name)
        return given
      case 'date': {
        // "a date must be set to midnight UTC"
        const at = /^\d{4}-\d\d-\d\d$/.test(given) ? Date.parse(given) : /^-?\d+$/.test(given) ? Number(given) : NaN
        if (Number.isNaN(at) || at % 86_400_000 !== 0) throw invalid(`${given} is not midnight UTC`, 'INVALID_DATE', name)
        return new Date(at).toISOString().slice(0, 10)
      }
      case 'datetime': {
        const at = /^-?\d+$/.test(given) ? Number(given) : /T.*(Z|[+-]\d\d:?\d\d)$/.test(given) || /^\d{4}-\d\d-\d\d$/.test(given) ? Date.parse(given) : NaN
        if (Number.isNaN(at)) throw invalid(`${given} was not a valid long.`, 'INVALID_LONG', name)
        return new Date(at).toISOString()
      }
      case 'enumeration': {
        if (name === 'hubspot_owner_id') {
          if (!agentsOf().some(person => ownerId(person) === given)) throw invalid(`Owner ${given.slice(0, 40)} does not exist`, 'INVALID_OWNER_ID', name)
          return given
        }
        const all = fieldType === 'checkbox' ? given.split(';').filter(one => one !== '') : [given]
        const odd = all.find(one => !options!.some(([known]) => known === one))
        if (odd !== undefined) throw invalid(`${odd.slice(0, 40)} was not one of the allowed options: [${options!.map(([, label]) => label).join(', ')}]`, 'INVALID_OPTION', name)
        // Not documented: which order the choices come back in
        return options!.filter(([known]) => all.includes(known)).map(([known]) => known).join(';')
      }
      default: if (given.length > 65_536) throw invalid(`${name} has more than 65,536 characters`, 'PROPERTY_VALUE_TOO_LONG', name)
        return given
    }
  }
  /** Reads all of it before anything is changed. */
  function written(kind: Kind, input: unknown, item?: Item): Map<string, string | null> {
    if (!isRecord(input)) throw invalid('Invalid input JSON: properties is not an object', 'INVALID_JSON')
    const known = propertiesOf(kind)
    const values = new Map<string, string | null>()
    for (const [name, value] of Object.entries(input)) {
      const property = known.find(one => one.name === name)
      if (!property) throw invalid(`Property "${name.slice(0, 60)}" does not exist`, 'PROPERTY_DOESNT_EXIST', name)
      if (property.calculated) throw invalid(`"${name}" is a read only property; its value cannot be set.`, 'READ_ONLY_VALUE', name)
      values.set(name, writtenValue(property, value))
    }
    for (const { name, unique } of known) {
      const value = values.get(name)
      if (!value || !(unique || (kind === 'contacts' && name === 'email'))) continue
      const other = items.find(one => one.kind === kind && one !== item && !one.archived && one.values.get(name)?.toLowerCase() === value.toLowerCase())
      if (other) throw new No(409, 'CONFLICT', `${kind === 'contacts' && name === 'email' ? 'Contact already exists' : `A record with this value of ${name} exists`}. Existing ID: ${other.id}`)
    }
    if (kind === 'deals' || kind === 'tickets') {
      const [stage, pipeline] = kind === 'deals' ? (['dealstage', 'pipeline'] as const) : (['hs_pipeline_stage', 'hs_pipeline'] as const)
      const chosen = values.get(stage) ?? item?.values.get(stage)
      const line = values.get(pipeline) ?? item?.values.get(pipeline) ?? PIPELINES[kind][0].id
      const there = PIPELINES[kind].find(({ id }) => id === line)!
      if ((values.has(stage) || values.has(pipeline)) && chosen && !there.stages.some(([id]) => id === chosen)) throw invalid(`Stage ID "${chosen}" is not valid for pipeline ID "${line}"`, 'INVALID_OPTION', stage)
      if (!item) values.set(pipeline, line)
    }
    const after = (name: string) => (values.has(name) ? values.get(name) : item?.values.get(name))
    const missing = NEEDED[kind].find(group => !group.some(name => after(name)))
    if (missing) throw invalid(`Error creating ${ONE[kind].toUpperCase()}. Some required properties were not set: ${missing.join(' or ')}.`, 'REQUIRED_FIELD', missing[0])
    return values
  }
  const bodyOf = (call: AppCall): Input => {
    const body = mediaType(call.headers) === 'application/json' ? jsonOf(call.body) : undefined
    if (!isRecord(body)) throw invalid('Invalid input JSON', 'INVALID_JSON')
    return body
  }

  function make(call: AppCall, kind: Kind): Answer {
    asks(call, scopeOf(kind, 'write'))
    const { properties, associations = [], ...rest } = bodyOf(call)
    if (Object.keys(rest).length > 0) throw invalid(`Invalid input JSON: ${Object.keys(rest)[0]} is not known`, 'INVALID_JSON')
    const values = written(kind, properties)
    if (!Array.isArray(associations)) throw invalid('associations is not a list', 'INVALID_JSON')
    const others = associations.map((one: unknown): Item => {
      const id = isRecord(one) && isRecord(one.to) ? String(one.to.id) : ''
      const types = isRecord(one) && Array.isArray(one.types) ? (one.types as unknown[]) : []
      const type = isRecord(types[0]) && types[0].associationCategory === 'HUBSPOT_DEFINED' ? types[0].associationTypeId : undefined
      const to = Object.entries(LINKS[kind] ?? {}).find(([, number]) => number === type)?.[0] as Kind | undefined
      if (!to || types.length !== 1) throw invalid(`The association type ${JSON.stringify(type)} is not valid from ${kind}`, 'INVALID_ASSOCIATION_TYPE')
      const other = find(to, id)
      if (!other) throw invalid(`The ${ONE[to]} ${id.slice(0, 40)} does not exist`, 'INVALID_OBJECT_IDS')
      return other
    })
    const item = put(kind, Object.fromEntries([...values].filter((one): one is [string, string] => one[1] !== null)), now())
    for (const other of others) link(item, other)
    void tell(item, 'creation')
    return { status: 201, body: shown(item, PROPERTIES[kind].map(({ name }) => name).filter(name => item.values.has(name))) }
  }

  function change(item: Item, input: unknown): { sent: Promise<SentAnswer> | null } {
    const values = written(item.kind, input, item)
    const changed = [...values].filter(([name, value]) => (item.values.get(name) ?? null) !== value)
    if (changed.length === 0) return { sent: null }
    for (const [name, value] of changed) {
      if (value === null) item.values.delete(name)
      else item.values.set(name, value)
    }
    item.updatedAt = now().toISOString()
    remember(item)
    return { sent: tell(item, 'propertyChange', changed) }
  }

  /** What happened goes out as a list, one entry for each property. */
  function tell(item: Item, what: 'creation' | 'propertyChange' | 'deletion', changed: ReadonlyArray<[string, string | null]> = []): Promise<SentAnswer> | null {
    if (item.kind === 'notes') return null
    const about = { objectId: Number(item.id), subscriptionId: 22, portalId: DEV_HUBSPOT.portal, appId: 1160452, occurredAt: now().getTime(), subscriptionType: `${ONE[item.kind]}.${what}`, attemptNumber: 0, changeSource: 'CRM_UI' }
    return hook.tell((changed.length === 0 ? [{}] : changed.map(([propertyName, value]) => ({ propertyName, propertyValue: value ?? '' }))).map(one => ({ eventId: ++events, ...about, ...one })))
  }

  // ── The search ───────────────────────────────────────────────────────────────────────

  const wordsIn = (words: string) => plainText(words).split(/[^\p{L}\p{N}]+/u).filter(one => one !== '')
  /** A property that a search can filter and sort by. */
  function propertyOf(kind: Kind, name: string): Property {
    const time = (one: string): Property => ({ name: one, label: '', type: 'datetime', fieldType: 'date' })
    const property = [...propertiesOf(kind), time('createdate'), time(changedName(kind)), text('hs_object_id', '')].find(one => one.name === name)
    if (!property) throw invalid(`There was a problem with the request. Property ${name.slice(0, 60)} does not exist`, 'PROPERTY_DOESNT_EXIST', name)
    return property
  }
  const rawOf = (item: Item, name: string): string | undefined =>
    name === 'createdate' ? item.createdAt : name === changedName(item.kind) ? item.updatedAt : name === 'hs_object_id' ? item.id : item.values.get(name)
  function holds(item: Item, filter: unknown): boolean {
    if (!isRecord(filter) || typeof filter.propertyName !== 'string') throw invalid('A filter needs a propertyName and an operator', 'INVALID_FILTER')
    const { propertyName: name, operator, value, values } = filter
    if (name.startsWith('associations.')) {
      const kind = KINDS.find(one => one === name.slice(13) || ONE[one] === name.slice(13))
      if (!kind || operator !== 'EQ') throw invalid(`${name} cannot be searched like this`, 'INVALID_FILTER')
      return item.links.has(keyOf(kind, String(value)))
    }
    const property = propertyOf(item.kind, name)
    const raw = rawOf(item, name)
    if (operator === 'HAS_PROPERTY') return raw !== undefined
    if (operator === 'NOT_HAS_PROPERTY') return raw === undefined
    const worth = (one: unknown): string | number => {
      if (typeof one !== 'string' && typeof one !== 'number') throw invalid(`The filter of ${name} has no value`, 'INVALID_FILTER')
      if (property.type === 'datetime' || property.type === 'date') {
        const at = /^\d+$/.test(String(one)) ? Number(one) : Date.parse(String(one))
        if (Number.isNaN(at)) throw invalid(`${String(one).slice(0, 40)} is no time`, 'INVALID_FILTER')
        return at
      }
      return property.type === 'number' ? Number(one) : plainText(String(one))
    }
    const wanted = operator === 'IN' ? (Array.isArray(values) ? values.map(worth) : []) : [worth(value)]
    if (raw === undefined) return false
    const is = worth(raw)
    switch (operator) {
      case 'EQ': case 'IN': return wanted.includes(is)
      case 'NEQ': return !wanted.includes(is)
      case 'GT': return is > wanted[0]!
      case 'GTE': return is >= wanted[0]!
      case 'LT': return is < wanted[0]!
      case 'LTE': return is <= wanted[0]!
      default: throw invalid(`${String(operator).slice(0, 40)} is no operator here`, 'INVALID_FILTER')
    }
  }
  function search(call: AppCall, kind: Kind): Answer {
    asks(call, scopeOf(kind, 'read'))
    // "The search endpoints are rate limited to five requests per second per account"
    if (limits.take('hubspot/search', 5, 5) !== null) throw overLimit('SECONDLY')
    const { query, filterGroups = [], properties = [], sorts = [], limit = 10, after = '0', ...rest } = bodyOf(call)
    if (Object.keys(rest).length > 0) throw invalid(`Invalid input JSON: ${Object.keys(rest)[0]} is not known`, 'INVALID_JSON')
    if (query !== undefined && (typeof query !== 'string' || query.length > 3_000)) throw invalid('A query has at most 3,000 characters', 'INVALID_QUERY')
    if (typeof limit !== 'number' || limit < 1 || limit > 200 || !/^\d+$/.test(String(after))) throw invalid('limit is at most 200, and after is a number', 'INVALID_PAGE')
    if (Number(after) + limit > 10_000) throw invalid('Paging beyond 10,000 results is not possible', 'INVALID_PAGE')
    if (!Array.isArray(filterGroups) || filterGroups.length > 5 || filterGroups.some(one => !isRecord(one) || !Array.isArray(one.filters) || one.filters.length > 6)) throw invalid('At most five filterGroups with six filters each', 'INVALID_FILTER')
    if (!Array.isArray(sorts) || sorts.length > 1 || !Array.isArray(properties)) throw invalid('sorts has at most one entry, and properties is a list', 'INVALID_JSON')
    const known = now().getTime() - INDEX_MS
    const there = items.filter(one => one.kind === kind).flatMap(one => index.get(one)?.filter(({ at }) => at <= known).at(-1)?.as ?? [])
    const words = wordsIn(typeof query === 'string' ? query : '')
    const found = there.filter((item) => {
      const hay = new Set(wordsIn(SEARCHED[kind].map(name => item.values.get(name) ?? '').join(' ')))
      return words.every(word => hay.has(word)) && (filterGroups.length === 0 || (filterGroups as Array<{ filters: unknown[] }>).some(({ filters }) => filters.map(one => holds(item, one)).every(Boolean)))
    })
    const [sort] = sorts as Array<{ propertyName?: unknown; direction?: unknown }>
    // any property can sort, and without a rule the oldest comes first
    const by = propertyOf(kind, sort ? String(sort.propertyName) : 'createdate').name
    found.sort((a, b) => ((rawOf(a, by) ?? '').localeCompare(rawOf(b, by) ?? '', 'en', { numeric: true }) || Number(a.id) - Number(b.id)) * (sort?.direction === 'DESCENDING' ? -1 : 1))
    const from = Number(after)
    const size = call.pageSize ?? limit
    return { status: 200, body: { total: found.length, results: found.slice(from, from + size).map(one => shown(one, properties as string[])), ...(from + size < found.length && { paging: { next: { after: String(from + size), link: '' } } }) } }
  }

  function readMany(call: AppCall, kind: Kind): Answer {
    asks(call, scopeOf(kind, 'read'))
    const { idProperty, properties = [], inputs } = bodyOf(call)
    const archived = call.query.get('archived') === 'true'
    if (!Array.isArray(inputs) || inputs.length > 100 || inputs.some(one => !isRecord(one) || typeof one.id !== 'string') || !Array.isArray(properties)) throw invalid('inputs is a list of at most 100 { id }', 'INVALID_JSON')
    if (idProperty !== undefined && !(kind === 'contacts' && idProperty === 'email') && !propertiesOf(kind).some(({ name, unique }) => name === idProperty && unique)) throw invalid(`${String(idProperty).slice(0, 60)} is not a unique property`, 'INVALID_ID_PROPERTY')
    const wanted = (inputs as Array<{ id: string }>).map(({ id }) => id)
    const found = wanted.map(id => items.find(one => one.kind === kind && one.archived === archived && (idProperty === undefined ? one.id === id : one.values.get(idProperty as string) === id)))
    const missing = wanted.filter((_, at) => !found[at])
    const at = now().toISOString()
    return {
      status: missing.length === 0 ? 200 : 207,
      body: {
        status: 'COMPLETE', results: found.flatMap(one => (one ? [shown(one, properties as string[])] : [])), startedAt: at, completedAt: at,
        ...(missing.length > 0 && { numErrors: 1, errors: [{ status: 'error', category: 'OBJECT_NOT_FOUND', message: `Could not get some ${ONE[kind].toUpperCase()} objects, they may be deleted or not exist. Check that ids are valid.`, context: { ids: missing } }] }),
      },
    }
  }

  // ── Conversations ────────────────────────────────────────────────────────────────────

  const shownThread = (thread: Thread) => ({
    id: thread.id, createdAt: thread.messages[0]!.at, status: 'OPEN', originalChannelId: thread.channel, originalChannelAccountId: '148662', latestMessageTimestamp: thread.messages.at(-1)!.at,
    spam: thread.spam, inboxId: '481939', associatedContactId: thread.contact, archived: false, ...(thread.assigned !== null && { assignedTo: thread.assigned }),
  })
  const shownMessage = ({ channel }: Thread, { id, thread, type, at, from, name, address, text: said, subject, direction }: Message) => ({
    id, conversationsThreadId: thread, createdAt: at, createdBy: from, client: { clientType: 'HUBSPOT' }, senders: [{ actorId: from, name, senderField: 'FROM', ...(address !== null && { deliveryIdentifier: { type: 'HS_EMAIL_ADDRESS', value: address } }) }],
    recipients: [], archived: false, text: said, richText: `<div>${said.replaceAll('&', '&amp;').replaceAll('<', '&lt;')}</div>`, attachments: [], ...(subject !== null && { subject }), truncationStatus: 'NOT_TRUNCATED', inReplyToId: null, channelId: channel, channelAccountId: '148662', type, ...(direction !== null && { direction }),
  })
  function talks(call: AppCall): Answer {
    const { method, query } = call
    const path = call.path.replace(`/conversations/conversations/${VERSION}/threads`, '')
    if (path === '' && method === 'GET') {
      asks(call, 'conversations.read')
      const of = query.get('associatedTicketId')
      return { status: 200, body: { results: threads.filter(({ ticket }) => of === null || ticket === of).map(shownThread) } }
    }
    const parts = partsOf(path, '/{thread}/messages')
    const thread = parts && threads.find(({ id }) => id === parts.thread)
    if (!parts || !['GET', 'POST'].includes(method)) throw new No(404, 'NOT_FOUND', 'Not found')
    asks(call, method === 'GET' ? 'conversations.read' : 'conversations.write')
    if (!thread) throw notFound()
    if (method === 'GET') {
      const all = query.get('sort') === '-createdAt' ? [...thread.messages].reverse() : thread.messages
      const [from, size] = [Number(query.get('after') ?? 0), call.pageSize ?? Number(query.get('limit') ?? 100)]
      if (Number.isNaN(from) || Number.isNaN(size) || size > 500) throw invalid('limit is at most 500', 'INVALID_PAGE')
      return { status: 200, body: { results: all.slice(from, from + size).map(one => shownMessage(thread, one)), ...(from + size < all.length && { paging: { next: { after: String(from + size) } } }) } }
    }
    const { type, text: said, senderActorId, channelId, channelAccountId, recipients, subject } = bodyOf(call)
    const by = agentsOf().find(person => `A-${userId(person)}` === senderActorId)
    if (!by) throw invalid('senderActorId is not a user of this account', 'INVALID_SENDER')
    if (typeof said !== 'string' || said.trim() === '') throw invalid('A message needs a text', 'REQUIRED_FIELD', 'text')
    if (type === 'COMMENT') return { status: 201, body: shownMessage(thread, say(thread, { type, from: senderActorId as string, name: by.name, address: by.email, text: said, subject: null, direction: null })) }
    if (type !== 'MESSAGE') throw invalid('type is MESSAGE or COMMENT', 'INVALID_JSON')
    if (channelId !== thread.channel || channelAccountId !== '148662') throw invalid('channelId and channelAccountId are those of the conversation', 'INVALID_CHANNEL')
    const to = Array.isArray(recipients) ? recipients.flatMap((one: unknown) => (isRecord(one) && Array.isArray(one.deliveryIdentifiers) ? one.deliveryIdentifiers.filter(isRecord).map(({ value }) => String(value)) : [])) : []
    if (to.length === 0 || to.some(address => !/^[^\s@]+@[^\s@]+$/.test(address))) throw invalid('A message needs a recipient with a deliveryIdentifier', 'REQUIRED_FIELD', 'recipients')
    return { status: 201, body: shownMessage(thread, sayTo(thread, by, said, to, typeof subject === 'string' ? subject : null)) }
  }
  function sayTo(thread: Thread, by: Person, words: string, to: readonly string[], subject: string | null): Message {
    const message = say(thread, { type: 'MESSAGE', from: `A-${userId(by)}`, name: by.name, address: by.email, text: words, subject, direction: 'OUTGOING' })
    for (const address of to) mails.push({ to: address, ticket: thread.ticket, text: words, at: message.at })
    return message
  }

  // ── The addresses ────────────────────────────────────────────────────────────────────

  function api(call: AppCall): Answer {
    const { method, path, query } = call
    const at = (wanted: string, pattern: string) => (method === wanted ? partsOf(path, pattern) : null)
    if (at('GET', `/account-info/${VERSION}/details`)) return asks(call, null), { status: 200, body: { portalId: DEV_HUBSPOT.portal, timeZone: 'Europe/Berlin', accountType: 'STANDARD', companyCurrency: 'EUR', additionalCurrencies: [], utcOffset: '+02:00', utcOffsetMilliseconds: 7_200_000, uiDomain: 'app-eu1.hubspot.com', dataHostingLocation: 'eu1' } }
    if (at('GET', `/crm/owners/${VERSION}`)) {
      asks(call, 'crm.objects.owners.read')
      const email = query.get('email')?.toLowerCase()
      return { status: 200, body: { results: agentsOf().filter(person => email === undefined || person.email === email).map((person) => {
        const [firstName, ...rest] = person.name.split(' ')
        return { id: ownerId(person), email: person.email, firstName, lastName: rest.join(' '), userId: Number(userId(person)), type: 'PERSON', archived: false }
      }) } }
    }
    let parts = at('GET', `/crm/pipelines/${VERSION}/{kind}`)
    if (parts) {
      const { kind } = parts
      if (kind !== 'deals' && kind !== 'tickets') throw invalid(`${kind!.slice(0, 40)} has no pipelines`, 'INVALID_OBJECT_TYPE')
      asks(call, scopeOf(kind, 'read'))
      return { status: 200, body: { results: PIPELINES[kind].map(({ id, label, stages }, displayOrder) => ({ id, label, displayOrder, archived: false, stages: stages.map(([stage, name, isClosed], order) => ({ id: stage, label: name, displayOrder: order, archived: false, metadata: kind === 'deals' ? { isClosed: String(isClosed), probability: '0.5' } : { ticketState: isClosed ? 'CLOSED' : 'OPEN' } })) })) } }
    }
    if ((parts = at('GET', `/crm/properties/${VERSION}/{kind}`))) {
      const kind = KINDS.find(one => one === parts!.kind)
      if (!kind) throw invalid('Unable to infer object type', 'INVALID_OBJECT_TYPE')
      asks(call, scopeOf(kind, 'read'))
      return { status: 200, body: { results: propertiesOf(kind).map(({ name, label, type, fieldType, description = '', options = [], own, calculated, hidden, unique }) => ({
        name, label, type, fieldType, description, groupName: `${ONE[kind]}information`, options: options.map(([value, title], displayOrder) => ({ label: title, value, displayOrder, hidden: false })), displayOrder: -1, calculated: calculated === true, externalOptions: name === 'hubspot_owner_id', hasUniqueValue: unique === true, hidden: hidden === true, hubspotDefined: own !== true,
        ...(name === 'hubspot_owner_id' && { referencedObjectType: 'OWNER' }), modificationMetadata: { archivable: own === true, readOnlyDefinition: own !== true, readOnlyValue: calculated === true }, formField: true,
      })) } }
    }
    if (path.startsWith(`/conversations/conversations/${VERSION}/threads`)) return talks(call)
    const found = /^\/crm\/objects\/2026-09\/([a-z]+)(\/.*)?$/.exec(path)
    const kind = KINDS.find(one => one === found?.[1])
    if (!found || !kind) throw new No(404, 'NOT_FOUND', 'Not found')
    const rest = found[2] ?? ''
    if (method === 'POST' && rest === '') return make(call, kind)
    if (method === 'POST' && rest === '/search') return search(call, kind)
    if (method === 'POST' && rest === '/batch/read') return readMany(call, kind)
    const id = partsOf(rest, '/{id}')?.id
    if (id === undefined || !['GET', 'PATCH', 'DELETE'].includes(method)) throw new No(405, 'METHOD_NOT_ALLOWED', 'Not allowed')
    asks(call, scopeOf(kind, method === 'GET' ? 'read' : 'write'))
    const item = find(kind, id, method === 'GET' && query.get('archived') === 'true')
    // "Records … deleting one that is not there": the answer is the same
    if (method === 'DELETE') {
      if (item) {
        item.archived = true
        remember(item)
        void tell(item, 'deletion')
      }
      return { status: 204 }
    }
    if (!item) throw notFound()
    if (method === 'PATCH') {
      const body = bodyOf(call)
      if (Object.keys(body).some(name => name !== 'properties')) throw invalid('Only properties can be changed here', 'INVALID_JSON')
      change(item, body.properties)
      return { status: 200, body: shown(item, Object.keys(body.properties as Input)) }
    }
    const wanted = (query.get('associations') ?? '').split(',').filter(one => one !== '').map((name) => {
      const other = KINDS.find(one => one === name || ONE[one] === name)
      if (!other) throw invalid(`${name.slice(0, 40)} is no object type`, 'INVALID_OBJECT_TYPE')
      return other
    })
    const associations = Object.fromEntries(wanted.flatMap((other) => {
      const all = linked(item, other)
      // one with a label of its own stands there twice
      return all.length === 0 ? [] : [[other, { results: all.flatMap(one => [`${ONE[kind]}_to_${ONE[other]}`, `${ONE[kind]}_to_${ONE[other]}_unlabeled`].map(type => ({ id: one.id, type }))) }]]
    }))
    return { status: 200, body: shown(item, (query.get('properties') ?? '').split(','), Object.keys(associations).length > 0 ? { associations } : {}) }
  }

  const refusal = ({ status, category, message, more }: No): Answer => ({ status, body: { status: 'error', message, correlationId: crypto.randomUUID(), category, ...more } })
  /** The ticket that a command means: by its number or its subject. */
  const meant = (input: Input): Item => {
    const said = String(input.ticket ?? '')
    const ticket = items.find(one => one.kind === 'tickets' && !one.archived && (one.id === said || one.values.get('subject') === said))
    if (!ticket) throw new BadCommand(`there is no ticket ${JSON.stringify(said.slice(0, 60))}`)
    return ticket
  }
  const shownItem = ({ id, values, archived, createdAt, updatedAt, links }: Item) => ({ id, ...Object.fromEntries([...values].filter(([name]) => name !== 'secret_word')), createdAt, updatedAt, archived, links: [...links] })
  const there = (kind: Kind) => items.filter(one => one.kind === kind && !one.archived).map(shownItem)
  reset()

  return {
    name: 'hubspot',
    label: 'HubSpot: contacts, companies, deals, tickets and notes',
    hosts: [API!, LOGIN!, PAGES!],
    fixed: KINDS.map(kind => `${API}/crm/objects/${VERSION}/${kind}/search`),
    async handle(call) {
      try {
        if (call.host === PAGES) return call.path === '/oauth/authorize' && call.method === 'GET' ? signIn.authorize(call) : html(404, 'Not here', '<h1>Not here</h1>')
        if (call.path === `/oauth/${VERSION}/token` && call.method === 'POST') return await signIn.token(call)
        return api(call)
      } catch (error) {
        if (error instanceof No) return refusal(error)
        throw error
      }
    },
    failure(kind, call) {
      if (kind === 'limit_429') return refusal(overLimit('TEN_SECONDLY_ROLLING'))
      if (kind === 'error_500') return refusal(new No(500, 'INTERNAL_ERROR', 'Something went wrong (ordered)'))
      signIn.end(call)
      return refusal(new No(401, 'EXPIRED_AUTHENTICATION', 'The OAuth token used to make this call expired.'))
    },
    state: () => ({
      contacts: there('contacts'), companies: there('companies'), deals: there('deals'), tickets: there('tickets'), notes: there('notes'),
      deleted: items.filter(({ archived }) => archived).map(({ kind, id }) => keyOf(kind, id)),
      conversations: threads.map(({ messages, ...thread }) => ({ ...thread, messages: messages.map(({ type, from, name, text: said, at, direction }) => ({ type, from, name, text: said, at, direction })) })),
      mails,
      has_mark: hasMark,
      connected: signIn.state(),
      webhook: { url: hook.url ?? '' },
    }),
    signIns: () => ({ portal: DEV_HUBSPOT.portal, ...signIn.signIns() }),
    guide: {
      follows: [`${DOCS}/api-reference/latest/crm/understanding-the-crm`, `${DOCS}/api-reference/latest/crm/search-the-crm`, `${DOCS}/api-reference/latest/crm/properties/guide`, `${DOCS}/api-reference/latest/crm/activities/notes/guide`, `${DOCS}/api-reference/latest/crm/pipelines/guide`, `${DOCS}/api-reference/latest/conversations/conversations/guide`, `${DOCS}/api-reference/latest/webhooks/guide`, `${DOCS}/apps/developer-platform/build-apps/authentication/oauth/working-with-oauth`, `${DOCS}/apps/developer-platform/build-apps/authentication/request-validation`, `${DOCS}/developer-tooling/platform/usage-guidelines`],
      read: '2026-12-28',
      notPlayed: ['other objects, such as products, quotes and objects of the company itself', 'associations with labels, and their change after a record is there', 'files, forms, marketing and workflows', 'the search with CONTAINS_TOKEN and BETWEEN, and its order by anything but the two times', 'what a user of an app on the level of a user may not see: every token sees the whole account', 'the signatures of the versions 1 and 2'],
      refusals: [
        { what: 'A token that is unknown, ended or taken back', answer: '401', document: `${DOCS}/api-reference/error-handling` },
        { what: 'A call that needs a scope the token does not have', answer: '403 MISSING_SCOPES', document: `${DOCS}/api-reference/error-handling` },
        { what: 'A property that is not there, a choice that it does not have, a text in a field for numbers, a stage of another pipeline', answer: '400 VALIDATION_ERROR', document: `${DOCS}/api-reference/latest/crm/properties/guide` },
        { what: 'A second record with the same value in a property that is there once only', answer: '409 CONFLICT', document: `${DOCS}/api-reference/latest/crm/properties/guide` },
        { what: 'A batch in which some records are not there', answer: '207, with those that are', document: `${DOCS}/api-reference/error-handling` },
        { what: 'A search for something that is less than some moments old', answer: '200, without it', document: `${DOCS}/api-reference/latest/crm/search-the-crm` },
        { what: 'More than five searches in a second, or 100 calls in ten seconds', answer: '429 without Retry-After', document: `${DOCS}/developer-tooling/platform/usage-guidelines` },
        { what: 'A call when those of the day are used up', answer: '429 with policyName DAILY', document: `${DOCS}/developer-tooling/platform/usage-guidelines` },
        { what: 'A webhook that answers no success, or not within five seconds', answer: 'it comes again, ten times', document: `${DOCS}/api-reference/latest/webhooks/guide` },
      ],
    },
    commands: {
      app: hook.command,
      write: {
        takes: '{ "customer": "kim", "text": "It is hot", "subject"?: "My printer", "ticket"?: "<number or subject>" }: the customer writes a mail, a new ticket or once more to one',
        async run(input) {
          onlyFields(input, 'customer', 'text', 'subject', 'ticket')
          const customer = customerOf(input.customer)
          const said = textIn(input, 'text')
          if (input.ticket !== undefined) {
            const thread = threads.find(({ ticket }) => ticket === meant(input).id)
            if (!thread) throw new BadCommand('this ticket has no conversation')
            return { message: heard(thread, said).id }
          }
          const ticket = begin({ customer: customer.key, subject: maybeText(input, 'subject') ?? said.slice(0, 80), text: said }, now())
          return { ticket: ticket.id, sent: await tell(ticket, 'creation') }
        },
      },
      change: {
        takes: '{ "person": "mia", "ticket": "<number or subject>", "properties"?: { "hs_pipeline_stage": "4" }, "answer"?: "…", "note"?: "…" }: a colleague works in HubSpot',
        async run(input) {
          onlyFields(input, 'person', 'ticket', 'properties', 'answer', 'note')
          const by = agentsOf().find(person => person === personOf(input.person))
          if (!by) throw new BadCommand('this person has no seat in this HubSpot')
          const ticket = meant(input)
          const thread = threads.find(one => one.ticket === ticket.id)
          const [answer, note] = [maybeText(input, 'answer'), maybeText(input, 'note')]
          if (answer !== undefined && !thread) throw new BadCommand('this ticket has no conversation')
          try {
            const sent = input.properties === undefined ? null : await change(ticket, input.properties).sent
            if (answer !== undefined) sayTo(thread!, by, answer, [items.find(({ kind, id }) => kind === 'contacts' && id === thread!.contact)!.values.get('email')!], ticket.values.get('subject') ?? null)
            if (note !== undefined) link(put('notes', { hs_note_body: note, hs_timestamp: now().toISOString(), hubspot_owner_id: ownerId(by) }, now()), ticket)
            return { sent }
          } catch (error) {
            if (error instanceof No) throw new BadCommand(error.message)
            throw error
          }
        },
      },
      mark: {
        takes: '{ "there": false }: whether an administrator has made the property nexgile_attempt',
        run(input) {
          onlyFields(input, 'there')
          if (typeof input.there !== 'boolean') throw new BadCommand('there is true or false')
          hasMark = input.there
        },
      },
      day: {
        takes: '{ "calls": 0 }: so many calls are left today',
        run(input) {
          onlyFields(input, 'calls')
          if (typeof input.calls !== 'number' || !Number.isInteger(input.calls) || input.calls < 0 || input.calls > DAY_CALLS) throw new BadCommand(`calls is a whole number from 0 to ${DAY_CALLS}`)
          callsLeft = input.calls
        },
      },
      ...signIn.commands,
    },
    messages: () => threads.flatMap(({ ticket, messages }) => messages.filter(({ type }) => type !== 'WELCOME_MESSAGE').map(({ name, text: said, type, at }) => ({ at, from: name, place: items.find(one => one.kind === 'tickets' && one.id === ticket)?.values.get('subject') ?? ticket, text: said, more: type === 'COMMENT' ? 'a comment for colleagues' : '' }))),
    begin(start) {
      if (!isRecord(start) || Object.keys(start).join() !== 'tickets' || !Array.isArray(start.tickets) || start.tickets.some(one => !isRecord(one))) throw new BadCommand('hubspot begins with { "tickets": [{ "customer": "kim", "subject": "My printer", "text": "It is hot" }] }')
      items = items.filter(({ kind }) => kind === 'contacts' || kind === 'companies')
      threads = []
      // an hour ago, so that the search knows them
      for (const one of start.tickets as Input[]) begin(one, new Date(now().getTime() - 3_600_000))
    },
    account: person => signIn.account(person),
    reset,
  }
}

/** "HMAC SHA-256 … requestMethod + requestUri + requestBody + timestamp", in Base64. */
export const hubspotSignature = (method: string, url: string, body: string, timestamp: string, secret: string): string => createHmac('sha256', secret).update(`${method}${url}${body}${timestamp}`).digest('base64')
