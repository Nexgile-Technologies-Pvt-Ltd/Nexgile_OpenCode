/**
 * A made-up HubSpot (CNX-8, #2016; in depth ACT-7, #2141): contacts, companies, deals, tickets, products, lines, quotes, records of a kind that the
 * company has made, and what happened around a person, with the properties of a company, many of them at once, joined with labels, the search that needs
 * a moment, pipelines, colleagues, conversations with customers, the sign-in with OAuth, and signed lists of events. Marketing is in
 * `hubspot/marketing.ts`, quotes are in `hubspot/offers.ts`, and what it begins with is in `hubspot/tables.ts`.
 *
 * A message in a conversation goes to the customer as a mail. So the state has a list of `mails`: a note that stands there would be a mistake
 * that nobody can take back. Sources: `guide` at the end of this file. Where a document leaves something open, the code says `Not documented`
 * and takes the stricter way.
 */
import { createHmac } from 'node:crypto'
import { BadCommand, isRecord, jsonOf, mediaType, onlyFields, partsOf, PEOPLE, personOf, textIn, type Answer, type AppCall, type AppService, type Around, type Input, type Person, type SentAnswer } from './core.ts'
import { COMPANIES, customerOf, CUSTOMERS, type DeskFile, DeskFiles, DeskHook, deskId, DeskSignIn, maybeText, plainText, type SignedIn } from './desk.ts'
import { html } from './oauth.ts'
import { Marketing } from './hubspot/marketing.ts'
import { countedIn, Offers, TAX_RATES } from './hubspot/offers.ts'
import { changedName, DEV_HUBSPOT, invalid, type Item, type Kind, keyOf, kinds, type Label, labelsBetween, No, notFound, overLimit, type Pipeline, pipelines, type Property, READ_ONLY, STAGED, wayBack } from './hubspot/tables.ts'

export { DEV_HUBSPOT }

const DOCS = 'https://developers.hubspot.com/docs'
const [API, LOGIN, PAGES] = ['api.hubapi.com', 'api.hubspot.com', 'app.hubspot.com']
const VERSION = '2026-09'
/** Where the files of this account lie. */
const STORE = `${DEV_HUBSPOT.portal}.fs1.hubspotusercontent-eu1.net`
/** "newly created or updated CRM objects may take a few moments to appear in search results" */
const INDEX_MS = 20_000
const DAY_CALLS = 250_000

/** Labels, options and lists of a page that many tests read. */
const SHOWN = ['contacts', 'companies', 'deals', 'tickets', 'notes'] as const

interface Message { id: string; thread: string; type: 'MESSAGE' | 'COMMENT' | 'WELCOME_MESSAGE'; at: string; from: string; name: string; address: string | null; text: string; /** With its form, when whoever sent it gave one. */ html?: string; files?: DeskFile[]; subject: string | null; direction: 'INCOMING' | 'OUTGOING' | null }
interface Thread { id: string; ticket: string; contact: string; channel: '1000' | '1002'; assigned: string | null; spam: boolean; messages: Message[] }

const agentsOf = () => PEOPLE.filter(({ outside, email }) => !outside && email.endsWith('@acme.test'))
const ownerId = (person: Person) => String(deskId('hubspot/owner', person.email))
const userId = (person: Person) => String(deskId('hubspot/user', person.email))
const START_FIELDS = ['customer', 'subject', 'text', 'html', 'files', 'stage', 'priority', 'owner', 'fields'] as const

export function createHubspot(around: Around): AppService {
  const { now, limits } = around
  const store = new DeskFiles(around, 600)
  const signIn = new DeskSignIn(now, { system: 'hubspot', title: 'HubSpot', clientId: DEV_HUBSPOT.clientId, clientSecret: DEV_HUBSPOT.clientSecret, scopes: DEV_HUBSPOT.scopes, between: ' ', optional: { as: 'optional_scope', lacks: () => (isSmall ? DEV_HUBSPOT.larger : []) }, lasts: DEV_HUBSPOT.lasts, itself: null, more: ({ scopes }) => ({ hub_id: DEV_HUBSPOT.portal, scopes }) })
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
  let table: Map<string, Kind>
  let lines: Record<string, Pipeline[]>
  /** How two records belong together beside the way without a name: `quotes/1>contacts/2`. */
  let labels: Map<string, Label[]>
  /** The records that were merged into another one. */
  let merged: Map<string, string>
  let requests: Map<string, number>
  /** How many people the command `people` has made. */
  let manyMade: number
  /** How often each record was changed by a batch, also when it already stood so. */
  let batched: Map<string, number>
  /** How a batch says no: for each record, or for all of them, with or without naming the wrong ones. */
  let refuses: 'each' | 'whole' | 'unnamed'
  /** So many of the next batches find the records locked. */
  let locked: number
  /** Scopes that the plan of this account does not have. */
  let isSmall: boolean
  let threads: Thread[]
  let mails: Array<{ to: string; ticket: string; subject: string | null; text: string; html?: string; at: string }>
  /** Each time a record changes, how it stood then: the search knows it a moment later. */
  let index: Map<Item, Array<{ at: number; as: Item | null }>>
  let hasMark: boolean
  let callsLeft: number
  let events: number

  const nextId = () => String(40_000_000_000 + around.next())
  /** A kind goes by its name, by its number, and one of the company by the name with the account before it. */
  function kindOf(name: string): Kind {
    const found = [...table.values()].find(one => one.name === name || one.number === name || (one.own ? `p${DEV_HUBSPOT.portal}_${one.name}` === name : one.one === name))
    if (!found) throw invalid(`Unable to infer object type from: ${name.slice(0, 60)}`, 'INVALID_OBJECT_TYPE')
    return found
  }
  /** Those with stages have the ones of their pipelines to choose from. */
  const propertiesOf = (kind: string): Property[] => {
    const staged = STAGED[kind]
    const all = lines[kind] ?? []
    return kindOf(kind).properties.filter(one => one.name !== DEV_HUBSPOT.mark || hasMark).map(one => one.name === staged?.pipeline ? { ...one, options: all.map(({ id, label }) => [id, label] as const) }
      : one.name === staged?.stage ? { ...one, options: all.flatMap(({ label, stages }) => stages.map(({ id, label: its }) => [id, `${its} (${label})`] as const)) } : one)
  }
  const find = (kind: string, id: string, archived = false) => items.find(one => one.kind === kind && one.id === (merged.get(`${kind}/${id}`) ?? id) && one.archived === archived)
  const linked = (item: Item, kind: string) => items.filter(one => one.kind === kind && !one.archived && item.links.has(keyOf(one)))
  const pairOf = (one: Item, other: Item) => `${keyOf(one)}>${keyOf(other)}`
  const offers = new Offers({ now, next: () => around.next(), linked, signers: quote => linked(quote, 'contacts').filter(one => labels.get(pairOf(quote, one))?.some(({ typeId, category }) => typeId === 702 && category === 'HUBSPOT_DEFINED')), write })
  const marketing = new Marketing({ now, next: () => around.next(), items: () => items, kind: kindOf, asks, body: call => bodyOf(call), write, begin: (kind, values) => put(kind, values, now()) })
  const contactOf = (email: string) => items.find(one => one.kind === 'contacts' && !one.archived && one.values.get('email') === email)!

  function reset(): void {
    signIn.reset()
    store.reset()
    hook.url = null
    items = []
    manyMade = 0
    threads = []
    mails = []
    index = new Map()
    table = kinds()
    lines = pipelines()
    labels = new Map()
    merged = new Map()
    requests = new Map()
    batched = new Map()
    refuses = 'each'
    locked = 0
    isSmall = false
    offers.reset()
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
    const [printer, service] = [
      put('products', { name: 'Drucker DR-4711', hs_sku: 'DR-4711', price: '199.99', hs_cost_of_goods_sold: '120', description: 'Ein Drucker mit zwei Papierfächern', kind_of_ware: 'device' }, before(80), '70000000001'),
      put('products', { name: 'Wartung', hs_sku: 'SV-12', price: '29.9', recurringbillingfrequency: 'monthly', hs_recurring_billing_period: 'P12M', kind_of_ware: 'service' }, before(80), '70000000002'),
    ]
    for (const [product, quantity] of [[printer, '10'], [service, '1']] as const) link(put('line_items', { name: product!.values.get('name')!, hs_product_id: product!.id, price: product!.values.get('price')!, quantity, hs_line_item_currency_code: 'EUR' }, before(10)), deal, before(10).getTime())
    put('quote_templates', { hs_name: 'Angebot mit Briefkopf', hs_type: 'cpq_template' }, long, '80000000001')
    put('quote_templates', { hs_name: 'Altes Muster', hs_type: 'customizable_quote_template' }, long, '80000000002')
    const machine = put('machines', { serial: 'DR-4711-0001', model: 'DR-4711', running_hours: '1250.5', next_service: '2027-05-01', place: 'north' }, before(30), '90000000001')
    link(machine, contactOf('kim@kunde.test'), before(30).getTime())
    const feedback = put('feedback_submissions', { hs_survey_name: 'Nach dem Kauf', hs_survey_type: 'NPS', hs_survey_channel: 'EMAIL', hs_value: '9', hs_sentiment: 'POSITIVE', hs_content: 'Schnell und freundlich', hs_submission_timestamp: before(3).toISOString() }, before(3), '91000000001')
    link(feedback, contactOf('kim@kunde.test'), before(3).getTime())
    marketing.reset()
  }

  function put(kind: string, values: Record<string, string>, at: Date, id = nextId()): Item {
    const item: Item = { id, kind, values: new Map(Object.entries(values)), createdAt: at.toISOString(), updatedAt: at.toISOString(), archived: false, links: new Set(), past: Object.entries(values).map(([name, value]) => ({ name, value, at: at.toISOString() })) }
    items.push(item)
    remember(item, at.getTime())
    return item
  }
  function link(one: Item, other: Item, at?: number): void {
    one.links.add(keyOf(other))
    other.links.add(keyOf(one))
    for (const item of [one, other]) remember(item, at)
  }
  /** With their names in both directions. Those that are not named here go: "to keep that label while adding another label, include it". */
  function label(one: Item, other: Item, wanted: readonly Label[]): void {
    const [from, to] = [kindOf(one.kind), kindOf(other.kind)]
    const named = wanted.filter(({ label: name }) => name !== null)
    for (const [key, all] of [[pairOf(one, other), named], [pairOf(other, one), named.map(its => wayBack(from, to, its))]] as const) { if (all.length === 0) labels.delete(key); else labels.set(key, [...all]) }
  }
  function apart(one: Item, other: Item): void {
    label(one, other, [])
    one.links.delete(keyOf(other))
    other.links.delete(keyOf(one))
    for (const item of [one, other]) remember(item)
  }
  /** What HubSpot itself writes: also what nobody else can. */
  function write(item: Item, values: Readonly<Record<string, string | null>>): void {
    for (const [name, value] of Object.entries(values)) {
      if (value === null) item.values.delete(name)
      else item.values.set(name, value)
      item.past.push({ name, value, at: now().toISOString() })
    }
    item.updatedAt = now().toISOString()
    remember(item)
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
    const mail = input.html === undefined && input.files === undefined ? { text: maybeText(input, 'text') ?? '' } : mailIn(input)
    const said = mail.text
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
    heard(thread, mail, at)
    return ticket
  }
  function say(thread: Thread, message: Omit<Message, 'id' | 'thread' | 'at'>, at = now()): Message {
    const made: Message = { ...message, id: `made-up-message-${around.next()}`, thread: thread.id, at: at.toISOString() }
    thread.messages.push(made)
    return made
  }
  const asPage = (said: string) => `<div>${said.replaceAll('&', '&amp;').replaceAll('<', '&lt;')}</div>`
  const inWords = (page: string) => page.replace(/<br[^>]*>|<\/(?:p|div)>/g, '\n').replace(/<[^>]*>/g, '').replaceAll('&lt;', '<').replaceAll('&amp;', '&').trim()
  /** A mail of the customer, as a text or as a page with its files. */
  const mailIn = (input: Input): Pick<Message, 'text' | 'html' | 'files'> => {
    const { html: page, files } = store.taken(input, asPage)
    return { text: input.html === undefined ? textIn(input, 'text') : inWords(page), ...(input.html !== undefined && { html: page }), files }
  }
  function heard(thread: Thread, mail: Pick<Message, 'text' | 'html' | 'files'>, at = now()): Message {
    const contact = items.find(one => one.kind === 'contacts' && one.id === thread.contact)!
    const ticket = items.find(one => one.kind === 'tickets' && one.id === thread.ticket)!
    return say(thread, { type: 'MESSAGE', from: `V-${contact.id}`, name: nameOf(contact), address: contact.values.get('email') ?? null, ...mail, subject: ticket.values.get('subject') ?? null, direction: 'INCOMING' }, at)
  }
  const nameOf = ({ values }: Item) => [values.get('firstname'), values.get('lastname')].filter(Boolean).join(' ')

  // ── Who asks ─────────────────────────────────────────────────────────────────────────

  function asks(call: AppCall, scope: string | null): SignedIn {
    const who = signIn.who(call)
    if (typeof who === 'string') throw new No(401, who === 'expired' ? 'EXPIRED_AUTHENTICATION' : 'INVALID_AUTHENTICATION', who === 'expired' ? 'The OAuth token used to make this call expired.' : 'Authentication credentials not found. This API supports OAuth 2.0 authentication.')
    if (scope !== null && !who.scopes.includes(scope)) throw new No(403, 'MISSING_SCOPES', "This app hasn't been granted all required scopes to make this call.", { errors: [{ message: 'One or more of the following scopes are required.', context: { requiredGranularScopes: [scope] } }] })
    if (callsLeft <= 0) throw overLimit('DAILY')
    callsLeft--
    const asked = `${call.method} ${call.path.replace(/\/\d{2,}(?=\/|$)/g, '/{id}')}`
    requests.set(asked, (requests.get(asked) ?? 0) + 1)
    // "100 requests per 10 seconds" for a private app in the smallest plan
    if (limits.take('hubspot', 100, 10) !== null) throw overLimit('TEN_SECONDLY_ROLLING')
    return who
  }
  /** "Notes … crm.objects.contacts.read": the same holds for calls, meetings, emails and tasks. */
  const scopeOf = (kind: string, does: 'read' | 'write') => `crm.objects.${kindOf(kind).scope}.${does}`

  // ── Records ──────────────────────────────────────────────────────────────────────────

  function shown(item: Item, names: readonly string[], more: Record<string, unknown> = {}): Record<string, unknown> {
    const always: Record<string, string> = { hs_object_id: item.id, createdate: item.createdAt, [changedName(item.kind)]: item.updatedAt }
    const known = propertiesOf(item.kind)
    // a property that is not there is left out, and one without a value is null
    const counted = countedFor(item, names)
    const asked = names.flatMap((name): Array<[string, string | null]> => (Object.hasOwn(always, name) ? [[name, always[name]!]] : known.some(one => one.name === name) ? [[name, name in counted ? counted[name]! : (item.values.get(name) ?? null)]] : []))
    return { id: item.id, properties: { ...always, ...Object.fromEntries(asked) }, createdAt: item.createdAt, updatedAt: item.updatedAt, archived: item.archived, ...more }
  }

  /** What HubSpot works out by itself. */
  function countedFor(item: Item, names: readonly string[]): Record<string, string | null> {
    if (item.kind === 'line_items') return countedIn(item)
    if (item.kind === 'quotes' && names.some(name => ['hs_quote_amount', 'hs_quote_link'].includes(name))) return offers.countedIn(item)
    return item.kind === 'tickets' ? { hours_open: '12' } : {}
  }

  function writtenValue({ name, type, fieldType, options, most }: Property, value: unknown): string | null {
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
        if (most !== undefined && given.length > most) throw invalid(`Enter at most ${most} characters`, 'MAX_LENGTH_EXCEEDED', name)
        return given
    }
  }
  /** Reads all of it before anything is changed. */
  function written(kind: string, input: unknown, item?: Item): Map<string, string | null> {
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
    const staged = STAGED[kind]
    if (staged) {
      const { stage, pipeline } = staged
      const chosen = values.get(stage) ?? item?.values.get(stage)
      const line = values.get(pipeline) ?? item?.values.get(pipeline) ?? lines[kind]![0]!.id
      const there = lines[kind]!.find(({ id }) => id === line)!
      if ((values.has(stage) || values.has(pipeline)) && chosen && !there.stages.some(({ id }) => id === chosen)) throw invalid(`Stage ID "${chosen}" is not valid for pipeline ID "${line}"`, 'INVALID_OPTION', stage)
      if (!item) values.set(pipeline, line)
    }
    const after = (name: string) => (values.has(name) ? values.get(name) : item?.values.get(name))
    const missing = kindOf(kind).needed.find(group => !group.some(name => after(name)))
    if (missing) throw invalid(`Error creating ${kindOf(kind).one.toUpperCase()}. Some required properties were not set: ${missing.join(' or ')}.`, 'REQUIRED_FIELD', missing[0])
    return values
  }
  const bodyOf = (call: AppCall): Input => {
    const body = mediaType(call.headers) === 'application/json' ? jsonOf(call.body) : undefined
    if (!isRecord(body)) throw invalid('Invalid input JSON', 'INVALID_JSON')
    return body
  }

  /** The other records of a new one, each with the way in which they belong together. Read before anything is made. */
  function othersOf(kind: string, associations: unknown): Array<{ other: Item; types: Label[] }> {
    if (!Array.isArray(associations)) throw invalid('associations is not a list', 'INVALID_JSON')
    return associations.map((one: unknown) => {
      const id = isRecord(one) && isRecord(one.to) ? String(one.to.id) : ''
      const types = isRecord(one) && Array.isArray(one.types) ? one.types.filter(isRecord) : []
      const to = [...table.values()].find(its => types.length > 0 && types.every(type => labelsBetween(kindOf(kind), its).some(({ category, typeId }) => category === type.associationCategory && typeId === type.associationTypeId)))
      if (!to) throw invalid(`The association type ${JSON.stringify(types[0]?.associationTypeId)} is not valid from ${kind}`, 'INVALID_ASSOCIATION_TYPE')
      const other = find(to.name, id)
      if (!other) throw invalid(`The ${to.one} ${id.slice(0, 40)} does not exist`, 'INVALID_OBJECT_IDS')
      return { other, types: labelsBetween(kindOf(kind), to).filter(({ category, typeId }) => types.some(type => category === type.associationCategory && typeId === type.associationTypeId)) }
    })
  }
  function create(kind: string, input: Input): Item {
    const { properties, associations = [], objectWriteTraceId: _, ...rest } = input
    if (Object.keys(rest).length > 0) throw invalid(`Invalid input JSON: ${Object.keys(rest)[0]} is not known`, 'INVALID_JSON')
    if (READ_ONLY.includes(kind)) throw invalid(`${kind} cannot be made with the API`, 'READ_ONLY_OBJECT')
    const values = written(kind, properties)
    const others = othersOf(kind, associations)
    if (kind === 'line_items') {
      // "hs_product_id … the new line item takes the name and the price of the product"
      const product = values.get('hs_product_id') ? find('products', values.get('hs_product_id')!) : undefined
      if (values.get('hs_product_id') && !product) throw invalid('This product does not exist', 'INVALID_OBJECT_IDS', 'hs_product_id')
      for (const name of ['name', 'price', 'hs_sku']) if (product?.values.has(name) && !values.has(name)) values.set(name, product.values.get(name)!)
      // "Line items belong to one single parent object"
      if (others.length > 1) throw invalid('A line item belongs to one record', 'INVALID_ASSOCIATION_TYPE')
    }
    const item = put(kind, Object.fromEntries([...values].filter((one): one is [string, string] => one[1] !== null)), now())
    for (const { other, types } of others) {
      const before = labels.get(pairOf(item, other)) ?? []
      link(item, other)
      label(item, other, [...before, ...types])
    }
    if (kind === 'quotes') offers.begin(item)
    if (kind === 'emails') headersOf(item)
    void tell(item, 'creation')
    return item
  }
  /** "hs_email_headers … automatically populates" from whom an email came and to whom it went. */
  function headersOf(item: Item): void {
    const said = item.values.get('hs_email_headers')
    if (said === undefined) return
    const { from, to } = JSON.parse(said) as { from?: { email: string }; to?: Array<{ email: string }> }
    write(item, { hs_email_from_email: from?.email ?? null, hs_email_to_email: to?.map(({ email }) => email).join(';') || null })
  }
  const namesIn = (item: Item) => propertiesOf(item.kind).map(({ name }) => name).filter(name => item.values.has(name))
  function make(call: AppCall, kind: string): Answer {
    asks(call, scopeOf(kind, 'write'))
    const item = create(kind, bodyOf(call))
    return { status: 201, body: shown(item, namesIn(item)) }
  }

  function change(item: Item, input: unknown): { sent: Promise<SentAnswer> | null } {
    if (READ_ONLY.includes(item.kind)) throw invalid(`${item.kind} cannot be changed with the API`, 'READ_ONLY_OBJECT')
    const values = written(item.kind, input, item)
    const changed = [...values].filter(([name, value]) => (item.values.get(name) ?? null) !== value)
    if (changed.length === 0) return { sent: null }
    const state = item.values.get('hs_status')
    if (item.kind === 'quotes') offers.mayChange(item, new Map(changed))
    write(item, Object.fromEntries(changed))
    if (item.kind === 'quotes') offers.changed(item, state)
    if (item.kind === 'emails') headersOf(item)
    return { sent: tell(item, 'propertyChange', changed) }
  }

  /** What happened goes out as a list, one entry for each property. Notes and the like tell nothing. */
  function tell(item: Item, what: 'creation' | 'propertyChange' | 'deletion' | 'associationChange' | 'privacyDeletion' | 'merge', changed: ReadonlyArray<[string, string | null]> = [], more: Record<string, unknown> = {}): Promise<SentAnswer> | null {
    const { scope, name, one, number } = kindOf(item.kind)
    if ((scope === 'contacts' && name !== 'contacts') || READ_ONLY.includes(name) || name === 'quotes') return null
    const about = { objectId: Number(item.id), subscriptionId: 22, portalId: DEV_HUBSPOT.portal, appId: 1160452, occurredAt: now().getTime(), subscriptionType: `${one}.${what}`, attemptNumber: 0, changeSource: 'CRM_UI', ...(one === 'object' && { objectTypeId: number }), ...more }
    return hook.tell((changed.length === 0 ? [{}] : changed.map(([propertyName, value]) => ({ propertyName, propertyValue: value ?? '' }))).map(its => ({ eventId: ++events, ...about, ...its })))
  }
  const tellJoin = (one: Item, other: Item, isGone: boolean) => tell(one, 'associationChange', [], { associationType: `${kindOf(one.kind).one.toUpperCase()}_TO_${kindOf(other.kind).one.toUpperCase()}`, fromObjectId: Number(one.id), toObjectId: Number(other.id), associationRemoved: isGone, isPrimaryAssociation: false })

  // ── The search ───────────────────────────────────────────────────────────────────────

  const wordsIn = (words: string) => plainText(words).split(/[^\p{L}\p{N}]+/u).filter(one => one !== '')
  /** A property that a search can filter and sort by. */
  function propertyOf(kind: string, name: string): Property {
    const time = (one: string): Property => ({ name: one, label: '', type: 'datetime', fieldType: 'date' })
    const property = [...propertiesOf(kind), time('createdate'), ...(kindOf(kind).scope === kind && !READ_ONLY.includes(kind) ? [] : [time('hs_createdate')]), time(changedName(kind)), { name: 'hs_object_id', label: '', type: 'string', fieldType: 'text' }].find(one => one.name === name)
    if (!property) throw invalid(`There was a problem with the request. Property ${name.slice(0, 60)} does not exist`, 'PROPERTY_DOESNT_EXIST', name)
    return property
  }
  const rawOf = (item: Item, name: string): string | undefined =>
    name === 'createdate' || name === 'hs_createdate' ? item.createdAt : name === changedName(item.kind) ? item.updatedAt : name === 'hs_object_id' ? item.id : name === 'hs_quote_amount' ? (offers.amountOf(item) ?? undefined) : item.values.get(name)
  function holds(item: Item, filter: unknown): boolean {
    if (!isRecord(filter) || typeof filter.propertyName !== 'string') throw invalid('A filter needs a propertyName and an operator', 'INVALID_FILTER')
    const { propertyName: name, operator, value, values } = filter
    if (name.startsWith('associations.')) {
      if (operator !== 'EQ') throw invalid(`${name} cannot be searched like this`, 'INVALID_FILTER')
      return item.links.has(`${kindOf(name.slice(13)).name}/${String(value)}`)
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
    const isList = operator === 'IN' || operator === 'NOT_IN'
    if (isList && (!Array.isArray(values) || values.length === 0)) throw invalid(`The filter of ${name} has no values`, 'INVALID_FILTER')
    // "when using IN or NOT_IN with string properties, the searched values must be lowercase"
    const wanted = isList ? (values as unknown[]).filter(one => property.type !== 'string' || String(one) === String(one).toLowerCase()).map(worth) : [worth(value)]
    if (raw === undefined) return false
    const is = worth(raw)
    if (operator === 'CONTAINS_TOKEN' || operator === 'NOT_CONTAINS_TOKEN') {
      // "a wildcard (*) … to complete a partial search"
      const [asked, tokens] = [plainText(String(value)).split(/[^\p{L}\p{N}_*]+/u).filter(one => one !== ''), plainText(raw).split(/[^\p{L}\p{N}_]+/u)]
      const has = asked.every(one => tokens.some(token => (one.endsWith('*') ? token.startsWith(one.slice(0, -1)) : token === one)))
      return has === (operator === 'CONTAINS_TOKEN')
    }
    switch (operator) {
      case 'EQ': case 'IN': return wanted.includes(is)
      case 'NEQ': case 'NOT_IN': return !wanted.includes(is)
      case 'GT': return is > wanted[0]!
      case 'GTE': return is >= wanted[0]!
      case 'LT': return is < wanted[0]!
      case 'LTE': return is <= wanted[0]!
      default: throw invalid(`${String(operator).slice(0, 40)} is no operator here`, 'INVALID_FILTER')
    }
  }
  function search(call: AppCall, kind: string): Answer {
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
      const hay = new Set(wordsIn(kindOf(kind).searched.map(name => item.values.get(name) ?? '').join(' ')))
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

  // ── Many at once ─────────────────────────────────────────────────────────────────────

  /** "Batch … up to 100 records", and fifty when their history is asked for. */
  function inputsOf(call: AppCall, most = 100): Input[] {
    const { inputs } = bodyOf(call)
    if (!Array.isArray(inputs) || inputs.length === 0 || inputs.length > most || inputs.some(one => !isRecord(one))) throw invalid(`inputs is a list of at most ${most} objects`, 'INVALID_JSON')
    return inputs as Input[]
  }
  function readMany(call: AppCall, kind: string): Answer {
    asks(call, scopeOf(kind, 'read'))
    const { idProperty, properties = [], propertiesWithHistory = [] } = bodyOf(call)
    const archived = call.query.get('archived') === 'true'
    if (!Array.isArray(properties) || !Array.isArray(propertiesWithHistory)) throw invalid('properties is a list', 'INVALID_JSON')
    const inputs = inputsOf(call, propertiesWithHistory.length > 0 ? 50 : 100)
    if (inputs.some(({ id }) => typeof id !== 'string')) throw invalid('Each of the inputs has an id', 'INVALID_JSON')
    if (idProperty !== undefined && !(kind === 'contacts' && idProperty === 'email') && !propertiesOf(kind).some(({ name, unique }) => name === idProperty && unique)) throw invalid(`${String(idProperty).slice(0, 60)} is not a unique property`, 'INVALID_ID_PROPERTY')
    const wanted = (inputs as Array<{ id: string }>).map(({ id }) => id)
    const found = wanted.map(id => (idProperty === undefined ? find(kind, id, archived) : items.find(one => one.kind === kind && one.archived === archived && one.values.get(idProperty as string)?.toLowerCase() === id.toLowerCase())))
    const missing = wanted.filter((_, at) => !found[at])
    const at = now().toISOString()
    const history = (item: Item) => Object.fromEntries(propertiesWithHistory.map((name: string) => [name, item.past.filter(one => one.name === name).map(({ value, at: timestamp }) => ({ value: value ?? '', timestamp, sourceType: 'INTEGRATION' })).toReversed()]))
    return {
      status: missing.length === 0 ? 200 : 207,
      body: {
        // two numbers of the same record, after a merge, give it once
        status: 'COMPLETE', results: [...new Set(found)].flatMap(one => (one ? [shown(one, properties as string[], propertiesWithHistory.length > 0 ? { propertiesWithHistory: history(one) } : {})] : [])), startedAt: at, completedAt: at,
        ...(missing.length > 0 && { numErrors: 1, errors: [{ status: 'error', category: 'OBJECT_NOT_FOUND', message: `Could not get some ${kindOf(kind).one.toUpperCase()} objects, they may be deleted or not exist. Check that ids are valid.`, context: { ids: missing } }] }),
      },
    }
  }
  /**
   * https://developers.hubspot.com/docs/api-reference/error-handling#multi-status-errors: with an "objectWriteTraceId" in each input, the answer is a 207
   * that names the ones that failed. HubSpot can also refuse all of them for the sake of one, so the command `batches` plays that.
   */
  function writeMany(call: AppCall, kind: string, isNew: boolean): Answer {
    asks(call, scopeOf(kind, 'write'))
    const inputs = inputsOf(call)
    if (locked > 0) { locked--; throw new No(423, 'LOCKED', 'The records are locked by another request. Try again in two seconds.') }
    const at = now().toISOString()
    const results: unknown[] = []
    const errors: unknown[] = []
    const does = (input: Input, isTry: boolean): Item | null => {
      if (isNew) return isTry ? (written(kind, input.properties), othersOf(kind, input.associations ?? []), null) : create(kind, input)
      const item = find(kind, String(input.id))
      if (!item) throw new No(404, 'OBJECT_NOT_FOUND', `Could not get some ${kindOf(kind).one.toUpperCase()} objects, they may be deleted or not exist. Check that ids are valid.`, { context: { ids: [String(input.id)] } })
      if (isTry) written(kind, input.properties, item)
      else change(item, input.properties)
      return item
    }
    const problem = (error: No, trace: unknown) => {
      const { errors: inside = [], context, ...more } = error.more as { errors?: Array<{ message: string; context?: Record<string, string[]> }>; context?: Record<string, string[]> }
      return { status: 'error', category: error.category, message: inside[0] ? `Property values were not valid: [{"isValid":false,"message":${JSON.stringify(inside[0].message)},"name":${JSON.stringify(inside[0].context?.propertyName?.[0] ?? '')}}]` : error.message, ...more, context: { ...context, ...inside[0]?.context, ...(trace !== undefined && { objectWriteTraceId: [String(trace)] }) }, ...(inside.length > 0 && { errors: inside }) }
    }
    if (refuses !== 'each') for (const input of inputs) {
      try { does(input, true) } catch (error) {
        if (!(error instanceof No)) throw error
        const { context: _, errors: __, ...bare } = problem(error, input.objectWriteTraceId)
        return { status: 400, body: refuses === 'whole' ? problem(error, input.objectWriteTraceId) : { ...bare, category: 'VALIDATION_ERROR' } }
      }
    }
    for (const input of inputs) {
      const trace = input.objectWriteTraceId
      try {
        const item = does(input, false)!
        batched.set(keyOf(item), (batched.get(keyOf(item)) ?? 0) + 1)
        results.push(shown(item, namesIn(item), trace === undefined ? {} : { objectWriteTraceId: String(trace) }))
      } catch (error) {
        if (!(error instanceof No)) throw error
        errors.push(problem(error, trace))
      }
    }
    return { status: errors.length > 0 ? 207 : isNew ? 201 : 200, body: { status: 'COMPLETE', results, startedAt: at, completedAt: at, ...(errors.length > 0 && { numErrors: errors.length, errors }) } }
  }
  function archive(item: Item): void {
    item.archived = true
    remember(item)
    void tell(item, 'deletion')
  }

  // ── What belongs together ────────────────────────────────────────────────────────────

  const typesOf = (one: Item, other: Item): Label[] => [labelsBetween(kindOf(one.kind), kindOf(other.kind))[0]!, ...(labels.get(pairOf(one, other)) ?? [])]
  const shownType = ({ category, typeId, label: name }: Label) => ({ category, typeId, label: name })
  /** The ways that a request names, each one that there is between the two kinds. */
  function namedTypes(from: string, to: string, types: unknown): Label[] {
    const all = labelsBetween(kindOf(from), kindOf(to))
    if (!Array.isArray(types) || types.length === 0) throw invalid('At least one association type is needed', 'INVALID_JSON')
    return types.map((one: unknown) => {
      const found = isRecord(one) ? all.find(({ category, typeId }) => category === one.associationCategory && typeId === one.associationTypeId) : undefined
      if (!found) throw invalid(`This association type is not valid between ${from} and ${to}`, 'INVALID_ASSOCIATION_TYPE')
      return found
    })
  }
  /** `/{object}/{id}/associations/…` */
  function joins(call: AppCall, from: string, path: string): Answer | null {
    const { method, query } = call
    const all = method === 'GET' ? partsOf(path, '/{id}/associations/{to}') : null
    if (all) {
      asks(call, scopeOf(from, 'read'))
      const item = find(from, all.id!)
      if (!item) throw notFound()
      const others = linked(item, kindOf(all.to!).name)
      const [start, size] = [Number(query.get('after') ?? 0), call.pageSize ?? Number(query.get('limit') ?? 500)]
      if (Number.isNaN(start) || !(size >= 1 && size <= 500)) throw invalid('limit is at most 500', 'INVALID_PAGE')
      return { status: 200, body: { results: others.slice(start, start + size).map(other => ({ toObjectId: Number(other.id), associationTypes: typesOf(item, other).map(shownType) })), ...(start + size < others.length && { paging: { next: { after: String(start + size) } } }) } }
    }
    const usual = method === 'PUT' ? partsOf(path, '/{id}/associations/default/{to}/{other}') : null
    const pair = usual ?? (method === 'PUT' || method === 'DELETE' ? partsOf(path, '/{id}/associations/{to}/{other}') : null)
    if (!pair) return null
    asks(call, scopeOf(from, 'write'))
    const to = kindOf(pair.to!).name
    const [item, other] = [find(from, pair.id!), find(to, pair.other!)]
    if (!item || !other) throw notFound()
    if (labelsBetween(kindOf(from), kindOf(to)).length === 0) throw invalid(`${from} and ${to} cannot be associated`, 'INVALID_ASSOCIATION_TYPE')
    if (method === 'DELETE') {
      if (item.links.has(keyOf(other))) { apart(item, other); void tellJoin(item, other, true) }
      return { status: 204 }
    }
    const wanted = usual ? null : namedTypes(from, to, JSON.parse(new TextDecoder().decode(call.body)))
    const isNew = !item.links.has(keyOf(other))
    link(item, other)
    if (wanted) label(item, other, wanted)
    if (isNew) void tellJoin(item, other, false)
    return { status: usual ? 200 : 201, body: usual ? { status: 'COMPLETE', results: [{ from: { id: item.id }, to: { id: other.id }, associationSpec: { associationCategory: typesOf(item, other)[0]!.category, associationTypeId: typesOf(item, other)[0]!.typeId } }] } : { fromObjectTypeId: kindOf(from).number, fromObjectId: Number(item.id), toObjectTypeId: kindOf(to).number, toObjectId: Number(other.id), labels: wanted!.flatMap(({ label: name }) => name ?? []) } }
  }
  /** `/crm/associations/2026-09/{from}/{to}/…` */
  function manyJoins(call: AppCall): Answer {
    const parts = partsOf(call.path, `/crm/associations/${VERSION}/{from}/{to}/labels`) ?? partsOf(call.path, `/crm/associations/${VERSION}/{from}/{to}/batch/{does}`) ?? partsOf(call.path, `/crm/associations/${VERSION}/{from}/{to}/batch/labels/{does}`)
    if (!parts) throw new No(404, 'NOT_FOUND', 'Not found')
    const [from, to] = [kindOf(parts.from!), kindOf(parts.to!)]
    const isRead = call.method === 'GET' || (call.method === 'POST' && parts.does === 'read')
    asks(call, scopeOf(from.name, isRead ? 'read' : 'write'))
    if (parts.does === undefined && call.method === 'GET') return { status: 200, body: { results: labelsBetween(from, to).map(shownType) } }
    const inputs = inputsOf(call, 1_000)
    if (parts.does === 'read' && call.method === 'POST') {
      const at = now().toISOString()
      const found = inputs.flatMap(({ id }) => { const item = find(from.name, String(id)); const others = item ? linked(item, to.name) : []; return others.length === 0 ? [] : [{ from: { id: String(id) }, to: others.slice(0, call.pageSize ?? 500).map(other => ({ toObjectId: Number(other.id), associationTypes: typesOf(item!, other).map(shownType) })), ...(others.length > (call.pageSize ?? 500) && { paging: { next: { after: String(call.pageSize ?? 500) } } }) }] })
      const missing = inputs.map(({ id }) => String(id)).filter(id => !found.some(one => one.from.id === id))
      return { status: missing.length > 0 ? 207 : 200, body: { status: 'COMPLETE', results: found, startedAt: at, completedAt: at, ...(missing.length > 0 && { numErrors: missing.length, errors: missing.map(id => ({ status: 'error', category: 'OBJECT_NOT_FOUND', subCategory: 'crm.associations.NO_ASSOCIATIONS_FOUND', message: `No ${to.one} is associated with ${from.one} ${id}.`, context: { fromObjectId: [id] } })) }) } }
    }
    if (parts.does === 'archive' && call.method === 'POST' && call.path.endsWith('/labels/archive')) {
      for (const { from: one, to: other, types } of inputs as Array<{ from: { id: string }; to: { id: string }; types: unknown }>) {
        const [item, its] = [find(from.name, String(one.id)), find(to.name, String(other.id))]
        const gone = namedTypes(from.name, to.name, types)
        if (item && its) label(item, its, (labels.get(pairOf(item, its)) ?? []).filter(left => !gone.some(({ category, typeId }) => left.category === category && left.typeId === typeId)))
      }
      return { status: 204 }
    }
    throw new No(404, 'NOT_FOUND', 'Not found')
  }

  // ── Fields and pipelines ─────────────────────────────────────────────────────────────

  const shownProperty = (kind: Kind, { name, label: title, type, fieldType, description = '', options = [], group, own, calculated, hidden, unique, createdAt }: Property) => ({
    name, label: title, type, fieldType, description, groupName: group ?? `${kind.one}information`, options: options.map(([value, its, isHidden], displayOrder) => ({ label: its, value, displayOrder, hidden: isHidden === true })), displayOrder: -1, calculated: calculated === true, externalOptions: name === 'hubspot_owner_id',
    hasUniqueValue: unique === true, hidden: hidden === true, hubspotDefined: own !== true, ...(createdAt !== undefined && { createdAt }), ...(name === 'hubspot_owner_id' && { referencedObjectType: 'OWNER' }), modificationMetadata: { archivable: own === true, readOnlyDefinition: own !== true, readOnlyValue: calculated === true }, formField: true,
  })
  const TYPES: Readonly<Record<string, readonly string[]>> = { string: ['text', 'textarea', 'html', 'phonenumber', 'file'], number: ['number'], bool: ['booleancheckbox'], date: ['date'], datetime: ['date'], enumeration: ['select', 'radio', 'checkbox', 'booleancheckbox'] }
  const optionsIn = (options: unknown): Property['options'] => {
    if (!Array.isArray(options) || options.some(one => !isRecord(one) || typeof one.label !== 'string' || typeof one.value !== 'string')) throw invalid('Each of the options has a label and a value', 'INVALID_OPTION')
    const all = (options as Array<{ label: string; value: string; displayOrder?: number; hidden?: boolean }>).toSorted((a, b) => (a.displayOrder ?? 0) - (b.displayOrder ?? 0))
    if (new Set(all.map(({ value }) => value)).size < all.length || new Set(all.map(({ label: title }) => title)).size < all.length) throw invalid('Property option labels and values must be unique', 'INVALID_OPTION')
    return all.map(({ label: title, value, hidden }) => [value, title, hidden === true] as const)
  }
  function fields(call: AppCall): Answer {
    const { method, path } = call
    const parts = partsOf(path, `/crm/properties/${VERSION}/{kind}/{name}`) ?? partsOf(path, `/crm/properties/${VERSION}/{kind}`)
    if (!parts) throw new No(404, 'NOT_FOUND', 'Not found')
    const kind = kindOf(parts.kind!)
    // whoever may read a kind of record may read which properties it has
    asks(call, method === 'GET' ? scopeOf(kind.name, 'read') : `crm.schemas.${kind.scope}.write`)
    const known = propertiesOf(kind.name)
    if (method === 'GET' && parts.name === 'groups') return { status: 200, body: { results: [...new Set(known.map(({ group }) => group ?? `${kind.one}information`))].map((name, displayOrder) => ({ name, label: name, displayOrder, archived: false })) } }
    if (method === 'GET' && parts.name === undefined) return { status: 200, body: { results: known.map(one => shownProperty(kind, one)) } }
    if (method === 'POST' && parts.name === undefined) {
      const { name, label: title, type, fieldType, groupName, description, options, hasUniqueValue, ...rest } = bodyOf(call)
      if (Object.keys(rest).some(one => !['formField', 'hidden', 'displayOrder', 'dataSensitivity', 'externalOptions'].includes(one))) throw invalid(`Invalid input JSON: ${Object.keys(rest)[0]} is not known`, 'INVALID_JSON')
      if (typeof name !== 'string' || !/^[a-z][a-z0-9_]{0,99}$/.test(name) || typeof title !== 'string' || title === '') throw invalid('A property needs a name in small letters and a label', 'INVALID_PROPERTY_NAME', 'name')
      if (typeof type !== 'string' || !TYPES[type]?.includes(String(fieldType))) throw invalid(`fieldType ${String(fieldType)} does not fit to the type ${String(type)}`, 'INVALID_FIELD_TYPE', 'fieldType')
      if (!known.some(({ group }) => (group ?? `${kind.one}information`) === groupName)) throw invalid(`The property group ${String(groupName)} does not exist`, 'PROPERTY_GROUP_NOT_FOUND', 'groupName')
      if (kind.properties.some(one => one.name === name && (one.name !== DEV_HUBSPOT.mark || hasMark))) throw new No(409, 'CONFLICT', `Property ${name} already exists`)
      const property: Property = { name, label: title, type, fieldType: String(fieldType), own: true, createdAt: now().toISOString(), group: String(groupName), ...(typeof description === 'string' && { description }), ...(options !== undefined && { options: optionsIn(options)! }), ...(hasUniqueValue === true && { unique: true }) }
      kind.properties = [...kind.properties.filter(one => one.name !== name), property]
      if (name === DEV_HUBSPOT.mark) hasMark = true
      return { status: 201, body: shownProperty(kind, property) }
    }
    const property = known.find(({ name }) => name === parts.name)
    if (!property) throw new No(404, 'OBJECT_NOT_FOUND', `Property ${parts.name} does not exist`)
    if (method === 'GET') return { status: 200, body: shownProperty(kind, property) }
    if (!property.own) throw invalid('This property is defined by HubSpot and cannot be changed', 'READ_ONLY_PROPERTY_DEFINITION', property.name)
    const real = kind.properties.find(({ name }) => name === parts.name)!
    if (method === 'DELETE') {
      kind.properties = kind.properties.filter(one => one !== real)
      for (const item of items) if (item.kind === kind.name) item.values.delete(real.name)
      return { status: 204 }
    }
    if (method !== 'PATCH') throw new No(405, 'METHOD_NOT_ALLOWED', 'Not allowed')
    const { label: title, description, options } = bodyOf(call)
    Object.assign(real, title !== undefined && { label: String(title) }, description !== undefined && { description: String(description) }, options !== undefined && { options: optionsIn(options) })
    return { status: 200, body: shownProperty(kind, real) }
  }
  function stages(call: AppCall): Answer {
    const { method, path } = call
    const parts = partsOf(path, `/crm/pipelines/${VERSION}/{kind}/{pipeline}/stages/{stage}`) ?? partsOf(path, `/crm/pipelines/${VERSION}/{kind}/{pipeline}/stages`) ?? partsOf(path, `/crm/pipelines/${VERSION}/{kind}`)
    if (!parts) throw new No(404, 'NOT_FOUND', 'Not found')
    const kind = kindOf(parts.kind!)
    const all = lines[kind.name]
    if (!all) throw invalid(`${kind.name} has no pipelines`, 'INVALID_OBJECT_TYPE')
    asks(call, method === 'GET' ? scopeOf(kind.name, 'read') : `crm.schemas.${kind.scope}.write`)
    const shownStage = (one: Pipeline['stages'][number], displayOrder: number) => ({ id: one.id, label: one.label, displayOrder, archived: false, createdAt: one.createdAt, updatedAt: one.createdAt, metadata: kind.name === 'deals' ? { isClosed: String(one.closed), probability: one.probability } : { ticketState: one.closed ? 'CLOSED' : 'OPEN' } })
    if (method === 'GET') return { status: 200, body: { results: all.map(({ id, label: title, stages: its }, displayOrder) => ({ id, label: title, displayOrder, archived: false, stages: its.map(shownStage) })) } }
    const pipeline = all.find(({ id }) => id === parts.pipeline)
    if (!pipeline) throw new No(404, 'OBJECT_NOT_FOUND', 'This pipeline does not exist')
    const at = pipeline.stages.findIndex(({ id }) => id === parts.stage)
    if (parts.stage !== undefined && at < 0) throw new No(404, 'OBJECT_NOT_FOUND', 'This stage does not exist')
    if (method === 'DELETE') {
      const isUsed = items.some(({ kind: its, archived, values }) => its === kind.name && !archived && values.get(STAGED[its]!.stage) === parts.stage)
      if (isUsed && call.query.get('validateReferencesBeforeDelete') === 'true') throw invalid('This stage is still in use', 'STAGE_IN_USE')
      if (pipeline.stages.length === 1) throw invalid('A pipeline needs a stage', 'INVALID_PIPELINE')
      pipeline.stages.splice(at, 1)
      return { status: 204 }
    }
    const { label: title, displayOrder, metadata } = bodyOf(call)
    const said = isRecord(metadata) ? metadata : {}
    if (typeof title === 'string' && pipeline.stages.some((one, place) => one.label === title && place !== at)) throw invalid('Stage labels must be unique within a pipeline', 'DUPLICATE_STAGE_LABEL')
    if (said.probability !== undefined && !/^(0(\.\d+)?|1(\.0+)?)$/.test(String(said.probability))) throw invalid('probability is a number between 0.0 and 1.0', 'INVALID_PROBABILITY')
    if (said.ticketState !== undefined && !['OPEN', 'CLOSED'].includes(String(said.ticketState))) throw invalid('ticketState is OPEN or CLOSED', 'INVALID_TICKET_STATE')
    const closed = said.ticketState !== undefined ? said.ticketState === 'CLOSED' : said.probability !== undefined ? [0, 1].includes(Number(said.probability)) : undefined
    if (method === 'POST' && parts.stage === undefined) {
      if (typeof title !== 'string' || title === '' || typeof displayOrder !== 'number') throw invalid('A stage needs a label and a displayOrder', 'REQUIRED_FIELD')
      // "metadata … probability is required" for deals
      if (kind.name === 'deals' && said.probability === undefined) throw invalid('A stage of a deal needs a probability', 'REQUIRED_FIELD', 'probability')
      const stage = { id: String(600 + around.next()), label: title, closed: closed ?? false, probability: String(said.probability ?? '0.5'), createdAt: now().toISOString() }
      pipeline.stages.splice(Math.max(0, displayOrder), 0, stage)
      return { status: 201, body: shownStage(stage, pipeline.stages.indexOf(stage)) }
    }
    if (method !== 'PATCH') throw new No(405, 'METHOD_NOT_ALLOWED', 'Not allowed')
    const stage = pipeline.stages[at]!
    Object.assign(stage, typeof title === 'string' && { label: title }, closed !== undefined && { closed }, said.probability !== undefined && { probability: String(said.probability) })
    if (typeof displayOrder === 'number' && displayOrder !== at) { pipeline.stages.splice(at, 1); pipeline.stages.splice(displayOrder, 0, stage) }
    return { status: 200, body: shownStage(stage, pipeline.stages.indexOf(stage)) }
  }

  /** "permanently delete a contact and all associated content to follow GDPR" */
  function forget(contact: Item): void {
    const mail = contact.values.get('email')
    marketing.forget(mail, contact.id)
    const of = (item: Item) => ['notes', 'calls', 'meetings', 'emails', 'tasks', 'feedback_submissions'].includes(item.kind) && item.links.has(keyOf(contact))
    const gone = new Set([contact, ...items.filter(of)])
    items = items.filter(item => !gone.has(item))
    for (const item of gone) { index.delete(item); for (const other of items) other.links.delete(keyOf(item)) }
    for (const item of items) index.set(item, (index.get(item) ?? []).map(({ at, as }) => ({ at, as: as && { ...as, links: new Set(item.links) } })))
    for (const key of [...labels.keys()]) if ([...gone].some(item => key.split('>').includes(keyOf(item)))) labels.delete(key)
    threads = threads.filter(({ contact: its }) => its !== contact.id)
    mails = mails.filter(({ to }) => to !== mail)
    void tell(contact, 'privacyDeletion')
  }

  // ── Conversations ────────────────────────────────────────────────────────────────────

  const shownThread = (thread: Thread) => ({
    id: thread.id, createdAt: thread.messages[0]!.at, status: 'OPEN', originalChannelId: thread.channel, originalChannelAccountId: '148662', latestMessageTimestamp: thread.messages.at(-1)!.at,
    spam: thread.spam, inboxId: '481939', associatedContactId: thread.contact, archived: false, ...(thread.assigned !== null && { assignedTo: thread.assigned }),
  })
  /** "A private file's public URL returns a 404": only the signed one opens it. */
  const addressOf = ({ key, name }: DeskFile) => `https://${STORE}/hubfs/${DEV_HUBSPOT.portal}/conversations/${key}/${encodeURIComponent(name)}`
  const shownMessage = ({ channel }: Thread, { id, thread, type, at, from, name, address, text: said, html: page, files = [], subject, direction }: Message) => ({
    id, conversationsThreadId: thread, createdAt: at, createdBy: from, client: { clientType: 'HUBSPOT' }, senders: [{ actorId: from, name, senderField: 'FROM', ...(address !== null && { deliveryIdentifier: { type: 'HS_EMAIL_ADDRESS', value: address } }) }],
    recipients: [], archived: false, text: said, richText: page === undefined ? asPage(said) : store.pageWith(page, files, addressOf),
    attachments: files.map((file) => ({ type: 'FILE', fileId: String(file.id), fileUsageType: file.type.startsWith('image/') ? 'IMAGE' : 'OTHER', name: file.name, url: addressOf(file) })), ...(subject !== null && { subject }), truncationStatus: 'NOT_TRUNCATED', inReplyToId: null, channelId: channel, channelAccountId: '148662', type, ...(direction !== null && { direction }),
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
    const { type, text: said, richText, senderActorId, channelId, channelAccountId, recipients, subject } = bodyOf(call)
    const by = agentsOf().find(person => `A-${userId(person)}` === senderActorId)
    if (!by) throw invalid('senderActorId is not a user of this account', 'INVALID_SENDER')
    if (typeof said !== 'string' || said.trim() === '') throw invalid('A message needs a text', 'REQUIRED_FIELD', 'text')
    if (richText !== undefined && typeof richText !== 'string') throw invalid('richText is a text', 'INVALID_JSON')
    if (type === 'COMMENT') return { status: 201, body: shownMessage(thread, say(thread, { type, from: senderActorId as string, name: by.name, address: by.email, text: said, subject: null, direction: null })) }
    if (type !== 'MESSAGE') throw invalid('type is MESSAGE or COMMENT', 'INVALID_JSON')
    if (channelId !== thread.channel || channelAccountId !== '148662') throw invalid('channelId and channelAccountId are those of the conversation', 'INVALID_CHANNEL')
    const to = Array.isArray(recipients) ? recipients.flatMap((one: unknown) => (isRecord(one) && Array.isArray(one.deliveryIdentifiers) ? one.deliveryIdentifiers.filter(isRecord).map(({ value }) => String(value)) : [])) : []
    if (to.length === 0 || to.some(address => !/^[^\s@]+@[^\s@]+$/.test(address))) throw invalid('A message needs a recipient with a deliveryIdentifier', 'REQUIRED_FIELD', 'recipients')
    return { status: 201, body: shownMessage(thread, sayTo(thread, by, said, to, typeof subject === 'string' ? subject : null, richText)) }
  }
  function sayTo(thread: Thread, by: Person, words: string, to: readonly string[], subject: string | null, page?: string): Message {
    const message = say(thread, { type: 'MESSAGE', from: `A-${userId(by)}`, name: by.name, address: by.email, text: words, ...(page !== undefined && { html: page }), subject, direction: 'OUTGOING' })
    for (const address of to) mails.push({ to: address, ticket: thread.ticket, subject: message.subject, text: words, ...(page !== undefined && { html: page }), at: message.at })
    return message
  }

  // ── The addresses ────────────────────────────────────────────────────────────────────

  function api(call: AppCall): Answer {
    const { method, path, query } = call
    const at = (wanted: string, pattern: string) => (method === wanted ? partsOf(path, pattern) : null)
    if (at('GET', `/account-info/${VERSION}/details`)) return asks(call, null), { status: 200, body: { portalId: DEV_HUBSPOT.portal, timeZone: 'Europe/Berlin', accountType: 'STANDARD', companyCurrency: 'EUR', additionalCurrencies: [], utcOffset: '+02:00', utcOffsetMilliseconds: 7_200_000, uiDomain: 'app-eu1.hubspot.com', dataHostingLocation: 'eu1' } }
    const file = at('GET', `/files/${VERSION}/files/{file}/signed-url`)?.file
    if (file !== undefined) {
      asks(call, 'files.ui_hidden.read')
      const found = threads.flatMap(({ messages }) => messages.flatMap(({ files = [] }) => files)).find(({ id, isGone }) => String(id) === file && !isGone)
      if (!found) throw notFound()
      const [, name = found.name, extension = ''] = /^(.*)\.(\w+)$/.exec(found.name) ?? []
      return { status: 200, body: { expiresAt: new Date(now().getTime() + 600_000).toISOString(), url: store.addressOf(found, STORE, 'hubfs'), name, extension, type: found.type.startsWith('image/') ? 'IMG' : 'DOCUMENT', size: found.bytes.length, height: found.height, width: found.width } }
    }
    if (at('GET', `/crm/owners/${VERSION}`)) {
      asks(call, 'crm.objects.owners.read')
      const email = query.get('email')?.toLowerCase()
      return { status: 200, body: { results: agentsOf().filter(person => email === undefined || person.email === email).map((person) => {
        const [firstName, ...rest] = person.name.split(' ')
        return { id: ownerId(person), email: person.email, firstName, lastName: rest.join(' '), userId: Number(userId(person)), type: 'PERSON', archived: false }
      }) } }
    }
    if (at('GET', '/tax-rates/v1/tax-rates')) return asks(call, 'tax_rates.read'), { status: 200, body: { results: TAX_RATES } }
    if (path.startsWith(`/crm/pipelines/${VERSION}/`)) return stages(call)
    if (path.startsWith(`/crm/properties/${VERSION}/`)) return fields(call)
    if (path.startsWith(`/crm/associations/${VERSION}/`)) return manyJoins(call)
    if (at('GET', `/crm-object-schemas/${VERSION}/schemas`)) {
      asks(call, 'crm.schemas.custom.read')
      return { status: 200, body: { results: [...table.values()].flatMap(({ name, number, own }) => (own ? [{ id: number.split('-')[1], name, objectTypeId: number, fullyQualifiedName: `p${DEV_HUBSPOT.portal}_${name}`, labels: { singular: own.title, plural: `${own.title}s` }, description: own.about, primaryDisplayProperty: own.shown, archived: false }] : [])) } }
    }
    const marketed = marketing.answer(call)
    if (marketed) return marketed
    if (path.startsWith(`/conversations/conversations/${VERSION}/threads`)) return talks(call)
    const found = /^\/crm\/objects\/2026-09\/([a-z0-9_-]+)(\/.*)?$/.exec(path)
    if (!found) throw new No(404, 'NOT_FOUND', 'Not found')
    const { name: kind } = kindOf(found[1]!)
    const rest = found[2] ?? ''
    if (kind === 'contacts' && method === 'POST' && rest === '/gdpr-delete') {
      asks(call, scopeOf(kind, 'write'))
      const { objectId, idProperty } = bodyOf(call)
      const contact = idProperty === 'email' ? items.find(one => one.kind === kind && one.values.get('email') === objectId) : (find(kind, String(objectId)) ?? find(kind, String(objectId), true))
      if (!contact) throw notFound()
      forget(contact)
      return { status: 204 }
    }
    if (method === 'POST' && rest === '') return make(call, kind)
    if (method === 'POST' && rest === '/search') return search(call, kind)
    if (method === 'POST' && rest === '/batch/read') return readMany(call, kind)
    if (method === 'POST' && (rest === '/batch/create' || rest === '/batch/update')) return writeMany(call, kind, rest === '/batch/create')
    if (method === 'POST' && rest === '/batch/archive') {
      asks(call, scopeOf(kind, 'write'))
      // "a 204 … also for records that are not there"
      for (const { id: one } of inputsOf(call)) { const item = find(kind, String(one)); if (item) archive(item) }
      return { status: 204 }
    }
    const joined = joins(call, kind, rest)
    if (joined) return joined
    const id = partsOf(rest, '/{id}')?.id
    if (id === undefined || !['GET', 'PATCH', 'DELETE'].includes(method)) throw new No(405, 'METHOD_NOT_ALLOWED', 'Not allowed')
    asks(call, scopeOf(kind, method === 'GET' ? 'read' : 'write'))
    const by = method === 'GET' ? query.get('idProperty') : null
    if (by !== null && !(kind === 'contacts' && by === 'email') && !propertiesOf(kind).some(({ name, unique }) => name === by && unique)) throw invalid(`${by.slice(0, 60)} is not a unique property`, 'INVALID_ID_PROPERTY')
    const item = by === null ? find(kind, id, method === 'GET' && query.get('archived') === 'true') : items.find(one => one.kind === kind && !one.archived && one.values.get(by)?.toLowerCase() === id.toLowerCase())
    // "Records … deleting one that is not there": the answer is the same
    if (method === 'DELETE') {
      if (item) archive(item)
      return { status: 204 }
    }
    if (!item) throw notFound()
    if (method === 'PATCH') {
      const body = bodyOf(call)
      if (Object.keys(body).some(name => name !== 'properties')) throw invalid('Only properties can be changed here', 'INVALID_JSON')
      change(item, body.properties)
      return { status: 200, body: shown(item, Object.keys(body.properties as Input)) }
    }
    const wanted = (query.get('associations') ?? '').split(',').filter(one => one !== '').map(name => kindOf(name))
    const associations = Object.fromEntries(wanted.flatMap((other) => {
      const all = linked(item, other.name)
      const way = `${kindOf(kind).one}_to_${other.one}`
      // one with a label of its own stands there twice. The page of products shows "line items" with a space as the name of the list
      return all.length === 0 ? [] : [[other.name.replace('_', ' '), { results: all.flatMap(one => [way, `${way}_unlabeled`, ...(labels.get(pairOf(item, one)) ?? []).map(({ label: name }) => (name === 'contact_signer' ? `${way}_signer` : name!))].map(type => ({ id: one.id, type }))) }]]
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
  const there = (kind: string) => items.filter(one => one.kind === kind && !one.archived).map(shownItem)
  reset()

  return {
    name: 'hubspot',
    label: 'HubSpot: contacts, deals, tickets, quotes, marketing emails and records of any kind',
    hosts: [API!, LOGIN!, PAGES!, STORE],
    fixed: [...['search', 'gdpr-delete'].flatMap(one => [...kinds().keys()].map(kind => `${API}/crm/objects/${VERSION}/${kind}/${one}`)), `${API}/marketing/emails/${VERSION}/clone`, `${API}/crm/lists/${VERSION}/search`],
    async handle(call) {
      try {
        if (call.host === STORE) return call.query.has('signature') ? store.give(call) : { status: 404, body: '' }
        if (call.host === PAGES && call.path.startsWith('/made-up-quotes/')) return offers.page(call, items.filter(({ kind }) => kind === 'quotes'))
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
      deleted: items.filter(({ archived }) => archived).map(keyOf),
      ...Object.fromEntries([...table.keys()].filter(kind => !SHOWN.some(one => one === kind)).map(kind => [kind, there(kind).map(one => ({ ...one, ...(kind === 'line_items' && countedIn(items.find(({ id }) => id === one.id)!)) }))])),
      ...marketing.state(),
      conversations: threads.map(({ messages, ...thread }) => ({ ...thread, messages: messages.map(({ type, from, name, text: said, at, direction }) => ({ type, from, name, text: said, at, direction })) })),
      mails,
      has_mark: hasMark,
      connected: signIn.state(),
      webhook: { url: hook.url ?? '' },
    }),
    signIns: () => ({ portal: DEV_HUBSPOT.portal, ...signIn.signIns() }),
    guide: {
      follows: [`${DOCS}/api-reference/latest/crm/understanding-the-crm`, `${DOCS}/api-reference/latest/crm/search-the-crm`, `${DOCS}/api-reference/latest/crm/properties/guide`, `${DOCS}/api-reference/latest/crm/activities/notes/guide`, `${DOCS}/api-reference/latest/crm/pipelines/guide`, `${DOCS}/api-reference/latest/conversations/conversations/guide`, `${DOCS}/api-reference/latest/webhooks/guide`, `${DOCS}/apps/developer-platform/build-apps/authentication/oauth/working-with-oauth`, `${DOCS}/apps/developer-platform/build-apps/authentication/request-validation`, `${DOCS}/developer-tooling/platform/usage-guidelines`, ...['crm/objects/quotes/guide', 'crm/objects/products/guide', 'crm/objects/line-items/guide', 'crm/using-object-apis', 'crm/associations/associate-records/guide', 'crm/lists/guide', 'crm/objects/schemas/guide', 'crm/objects/feedback-submissions/guide', 'marketing/campaigns/guide', 'marketing/marketing-emails/guide', 'communication-preferences/guide'].map(one => `${DOCS}/api-reference/latest/${one}`)],
      read: '2026-12-31',
      notPlayed: [
        'orders, invoices, subscriptions, carts and other kinds of records beside those of the state', 'the schema of a kind of the company, which people make in HubSpot', 'workflows, and files that are in no conversation', 'emails as HubSpot draws them: only their texts are here',
        'which people do not read their mail (suppressGraymail) and who has had much mail (limitSendFrequency)', 'the quotes of before (CUSTOMIZABLE_QUOTE_TEMPLATE)', 'lists with filters of their own: the one with rules holds all customers', 'the search with BETWEEN',
      ],
      refusals: [
        { what: 'A token that is unknown, ended or taken back', answer: '401', document: `${DOCS}/api-reference/error-handling` },
        { what: 'A call that needs a scope the token does not have', answer: '403 MISSING_SCOPES', document: `${DOCS}/api-reference/error-handling` },
        { what: 'A property that is not there, a choice that it does not have, a text in a field for numbers, a stage of another pipeline', answer: '400 VALIDATION_ERROR', document: `${DOCS}/api-reference/latest/crm/properties/guide` },
        { what: 'A second record with the same value in a property that is there once only', answer: '409 CONFLICT', document: `${DOCS}/api-reference/latest/crm/properties/guide` },
        { what: 'A batch in which some records are not there', answer: '207, with those that are', document: `${DOCS}/api-reference/error-handling` },
        { what: 'A batch in which some records are wrong', answer: '207, and each problem names its objectWriteTraceId, or 400 for all of them', document: `${DOCS}/api-reference/error-handling` },
        { what: 'A record that another request works on', answer: '423, and again after two seconds', document: `${DOCS}/api-reference/error-handling` },
        { what: 'A quote without a line, a contact or a deal that is to be shared', answer: '400', document: `${DOCS}/api-reference/latest/crm/objects/quotes/guide` },
        { what: 'A change of a quote that is shared', answer: '400, until it is a draft again', document: `${DOCS}/api-reference/latest/crm/objects/quotes/guide` },
        { what: 'Somebody who is put into a list with rules', answer: '400', document: `${DOCS}/api-reference/latest/crm/lists/guide` },
        { what: 'An email that is sent by a program in an account without Marketing Hub Enterprise', answer: '403', document: `${DOCS}/api-reference/latest/marketing/marketing-emails/guide` },
        { what: 'A stage that is still in use', answer: '400, when the request asks for the check', document: `${DOCS}/api-reference/latest/crm/pipelines/guide` },
        { what: 'A scope that the plan of the account does not have', answer: 'left out when it was asked for as optional_scope, or else no sign-in at all', document: `${DOCS}/apps/developer-platform/build-apps/authentication/scopes` },
        { what: 'A search for something that is less than some moments old', answer: '200, without it', document: `${DOCS}/api-reference/latest/crm/search-the-crm` },
        { what: 'More than five searches in a second, or 100 calls in ten seconds', answer: '429 without Retry-After', document: `${DOCS}/developer-tooling/platform/usage-guidelines` },
        { what: 'A call when those of the day are used up', answer: '429 with policyName DAILY', document: `${DOCS}/developer-tooling/platform/usage-guidelines` },
        { what: 'A webhook that answers no success, or not within five seconds', answer: 'it comes again, ten times', document: `${DOCS}/api-reference/latest/webhooks/guide` },
      ],
    },
    commands: {
      ...store.commands,
      app: hook.command,
      write: {
        takes: '{ "customer": "kim", "text": "It is hot" or "html": "<p>…<img src=\\"cid:shot\\"></p>", "files"?: [{ "name": "a.png", "base64": "…", "cid"?: "shot" }], "subject"?: "My printer", "ticket"?: "<number or subject>" }: the customer writes a mail, a new ticket or once more to one',
        async run(input) {
          onlyFields(input, 'customer', 'text', 'html', 'files', 'subject', 'ticket')
          const customer = customerOf(input.customer)
          const { text, html: page, files } = input
          if (input.ticket !== undefined) {
            const thread = threads.find(({ ticket }) => ticket === meant(input).id)
            if (!thread) throw new BadCommand('this ticket has no conversation')
            return { message: heard(thread, mailIn({ text, html: page, files })).id }
          }
          const ticket = begin({ customer: customer.key, subject: maybeText(input, 'subject') ?? (maybeText(input, 'text') ?? 'A mail').slice(0, 80), text, html: page, files }, now())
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
      plan: {
        takes: '{ "larger": false }: whether the account has the plan for marketing campaigns, consent in lists, kinds of its own and feedback',
        run(input) {
          onlyFields(input, 'larger')
          if (typeof input.larger !== 'boolean') throw new BadCommand('larger is true or false')
          isSmall = !input.larger
        },
      },
      batches: {
        takes: '{ "refuses"?: "each" | "whole" | "unnamed", "locked"?: 1 }: how a batch says no because of one record, and how many of the next ones find the records locked',
        run(input) {
          onlyFields(input, 'refuses', 'locked')
          if (input.refuses !== undefined && !['each', 'whole', 'unnamed'].includes(String(input.refuses))) throw new BadCommand('refuses is "each", "whole" or "unnamed"')
          refuses = (input.refuses as typeof refuses | undefined) ?? refuses
          locked = Number(input.locked ?? locked)
        },
      },
      rule: {
        takes: '{ "object": "contacts", "property": "jobtitle", "most": 20 }: an administrator has HubSpot refuse longer values of a property, which nothing but its answer says',
        run(input) {
          onlyFields(input, 'object', 'property', 'most')
          const property = [...table.values()].find(({ name }) => name === input.object)?.properties.find(({ name }) => name === input.property)
          if (!property || typeof input.most !== 'number') throw new BadCommand('object and property name a text of a record, and most is a number')
          property.most = input.most
        },
      },
      requests: {
        takes: '{ "again"?: true }: how many requests of each kind came since the beginning, or since they were counted again, and how many records were changed by more than one batch',
        run(input) {
          onlyFields(input, 'again')
          const all = { requests: Object.fromEntries(requests), twice: [...batched.values()].filter(times => times > 1).length }
          if (input.again === true) [requests, batched] = [new Map(), new Map()]
          return all
        },
      },
      people: {
        takes: '{ "count": 1000, "list"?: "11", "wantsMail"?: true }: so many contacts more, person-1@many.test and so on, all of them in a list, and each has said that they want news by mail',
        async run(input) {
          onlyFields(input, 'count', 'list', 'wantsMail')
          if (typeof input.count !== 'number' || !Number.isInteger(input.count) || input.count < 1 || input.count > 20_000) throw new BadCommand('count is a whole number from 1 to 20000')
          const at = new Date(now().getTime() - 86_400_000)
          // the address of somebody who is forgotten never comes back with another person
          const before = manyMade
          manyMade += input.count
          const made = Array.from({ length: input.count }, (_, place) => put('contacts', { email: `person-${before + place + 1}@many.test`, firstname: 'Person', lastname: String(before + place + 1), lifecyclestage: 'lead' }, at))
          if (input.list !== undefined) await marketing.commands.list.run({ list: input.list, add: made.map(({ values }) => values.get('email')!) })
          if (input.wantsMail === true) for (const { values } of made) await marketing.commands.consent.run({ email: values.get('email')!, says: 'yes' })
          return { contacts: made.map(({ id }) => id) }
        },
      },
      merge: {
        takes: '{ "contact": "kim2@…", "into": "kim@…" }: a colleague makes one contact out of two',
        run(input) {
          onlyFields(input, 'contact', 'into')
          const [gone, left] = [contactOf(textIn(input, 'contact')), contactOf(textIn(input, 'into'))]
          if (!gone || !left || gone === left) throw new BadCommand('contact and into are the addresses of two contacts')
          items = items.filter(item => item !== gone)
          index.delete(gone)
          merged.set(keyOf(gone), left.id)
          write(left, { hs_merged_object_ids: [left.values.get('hs_merged_object_ids'), gone.id].filter(Boolean).join(';') })
          // https://developers.hubspot.com/docs/api-reference/webhooks-webhooks-v3/guide
          tell(left, 'merge', [], { primaryObjectId: Number(left.id), mergedObjectIds: [Number(gone.id)], newObjectId: Number(left.id), numberOfPropertiesMoved: 0 })
          return { left: left.id }
        },
      },
      quote: {
        takes: '{ "quote": "<number>", "does": "accept" } | { "approvals": true }: the customer accepts a quote, or a colleague has to say yes to each from now on',
        run(input) {
          onlyFields(input, 'quote', 'does', 'approvals')
          if (typeof input.approvals === 'boolean') { offers.hasApprovals = input.approvals; return }
          const quote = find('quotes', String(input.quote))
          if (!quote || input.does !== 'accept') throw new BadCommand('there is no such quote, or nothing that it does')
          write(quote, { hs_status: 'ACCEPTED' })
        },
      },
      write_record: {
        takes: '{ "object": "line_items", "record": "<number>", "properties": { "price": "1" } }: a colleague changes any record in HubSpot',
        async run(input) {
          onlyFields(input, 'object', 'record', 'properties')
          const item = find(textIn(input, 'object'), textIn(input, 'record'))
          if (!item) throw new BadCommand('there is no such record')
          try { return { sent: await change(item, input.properties).sent } } catch (error) {
            if (error instanceof No) throw new BadCommand(error.message)
            throw error
          }
        },
      },
      ...marketing.commands,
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
