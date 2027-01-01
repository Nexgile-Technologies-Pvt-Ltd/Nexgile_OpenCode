/**
 * Campaigns, marketing emails, lists, consent and forms of the made-up HubSpot (ACT-7, #2141). What is sent stands in `sent`, one entry for each
 * person, so that a test sees to whom an email really went.
 *
 * - https://developers.hubspot.com/docs/api-reference/latest/marketing/campaigns/guide
 * - https://developers.hubspot.com/docs/api-reference/latest/marketing/marketing-emails/guide
 * - https://developers.hubspot.com/docs/api-reference/latest/crm/lists/guide
 * - https://developers.hubspot.com/docs/api-reference/latest/communication-preferences/guide
 * - https://developers.hubspot.com/docs/api-reference/legacy/marketing/forms/guide
 * - https://knowledge.hubspot.com/forms/how-can-i-allow-form-submissions-without-email-addresses-to-create-contacts-in-hubspot
 */
import { BadCommand, isRecord, onlyFields, partsOf, textIn, type Answer, type AppCall, type Command, type Input } from '../core.ts'
import { invalid, No, type Item, type Kind } from './tables.ts'

export interface Around {
  now(): Date
  next(): number
  items(): readonly Item[]
  kind(name: string): Kind
  asks(call: AppCall, scope: string): unknown
  body(call: AppCall): Input
  write(item: Item, values: Readonly<Record<string, string | null>>): void
  begin(kind: string, values: Record<string, string>): unknown
}
interface Campaign { id: string; properties: Record<string, string>; createdAt: string; updatedAt: string }
interface Email { id: string; at: Input; state: string; createdAt: string; updatedAt: string; publishedAt?: string; other?: string; isVariation?: true; clonedFrom?: string; counters: Record<string, number> }
interface List { id: string; name: string; way: 'MANUAL' | 'DYNAMIC' | 'SNAPSHOT'; number: string; members: Map<string, string>; createdAt: string; updatedAt: string }
interface Sent { email: string; subject: string; to: string; contact: string; at: string }

const VERSION = '2026-09'
const [CAMPAIGNS, EMAILS, LISTS] = [`/marketing/campaigns/${VERSION}`, `/marketing/emails/${VERSION}`, `/crm/lists/${VERSION}`]
const CAMPAIGN = ['hs_name', 'hs_start_date', 'hs_end_date', 'hs_campaign_status', 'hs_audience', 'hs_notes', 'hs_currency_code', 'hs_owner', 'hs_utm']
const STATES = ['planned', 'in_progress', 'active', 'paused', 'completed']
export const KINDS_OF_MAIL = [{ id: '1001', name: 'Marketing Information' }, { id: '1002', name: 'Newsletter' }] as const
const FORM = { id: '7f3c1a52-0b9e-4c8d-9a53-3d1f0e6c2b11', name: 'Kontakt', fields: [['email', 'Email', true], ['firstname', 'First name', false], ['message', 'Ihre Nachricht', false]] } as const
const missing = (what: string) => new No(404, 'OBJECT_NOT_FOUND', `There is no ${what} with this ID`)
const texts = (value: unknown): string[] => (Array.isArray(value) ? value.map(String) : [])
const size = (call: AppCall, usual: number, most: number): number => {
  const asked = Number(call.query.get('limit') ?? usual)
  if (!Number.isInteger(asked) || asked < 1 || asked > most) throw invalid(`limit is at most ${most}`, 'INVALID_PAGE')
  return call.pageSize ?? asked
}
/** A part of a list, as every page of the newer interfaces has it. */
function paged<T>(call: AppCall, all: readonly T[], most: number, show: (one: T) => unknown): Record<string, unknown> {
  const from = Number(call.query.get('after') ?? 0)
  if (!Number.isInteger(from)) throw invalid('after is not one that this list gave', 'INVALID_PAGE')
  const many = size(call, Math.min(100, most), most)
  return { total: all.length, results: all.slice(from, from + many).map(show), ...(from + many < all.length && { paging: { next: { after: String(from + many) } } }) }
}

export class Marketing {
  private campaigns: Campaign[] = []
  private emails: Email[] = []
  private lists: List[] = []
  /** What an address has said about a kind of mail. */
  private said = new Map<string, 'SUBSCRIBED' | 'UNSUBSCRIBED'>()
  private submissions: Array<{ form: string; at: number; id: string; page: string; values: Array<{ name: string; value: string }> }> = []
  sent: Sent[] = []
  /** Whether the account has the plan in which a program can send. */
  mayPublish = true
  /** What happens to a list right after its next page was read. */
  private moves: Array<() => void> = []
  constructor(private readonly here: Around) {}

  private uuid(): string { return `c0de0000-0000-4000-8000-${String(this.here.next()).padStart(12, '0')}` }
  private readonly id = (): string => String(50_000_000_000 + this.here.next())
  private contacts(): Item[] { return this.here.items().filter(({ kind, archived }) => kind === 'contacts' && !archived) }
  private contactOf(mail: string): Item {
    const found = this.contacts().find(({ values }) => values.get('email')?.toLowerCase() === mail.toLowerCase())
    if (!found) throw new BadCommand(`there is no contact ${mail}`)
    return found
  }

  reset(): void {
    const at = new Date(this.here.now().getTime() - 30 * 86_400_000).toISOString()
    this.said.clear()
    this.submissions = []
    this.sent = []
    this.mayPublish = true
    this.moves = []
    const mails = this.contacts().map(({ values }) => values.get('email')!)
    for (const mail of mails.slice(0, 3)) this.said.set(`${mail}/1002`, 'SUBSCRIBED')
    this.campaigns = [{ id: 'f0e1d2c3-b4a5-4968-8776-5a4b3c2d1e0f', properties: { hs_name: 'Frühjahr 2027', hs_start_date: '2027-03-01', hs_end_date: '2027-05-31', hs_campaign_status: 'active', hs_currency_code: 'EUR' }, createdAt: at, updatedAt: at }]
    this.lists = [
      { id: '11', name: 'Newsletter', way: 'MANUAL', number: '0-1', members: new Map(this.contacts().map(({ id }) => [id, at])), createdAt: at, updatedAt: at },
      { id: '12', name: 'Alle Kunden', way: 'DYNAMIC', number: '0-1', members: new Map(), createdAt: at, updatedAt: at },
      { id: '13', name: 'Mitarbeiter', way: 'MANUAL', number: '0-1', members: new Map(), createdAt: at, updatedAt: at },
    ]
    this.emails = [{
      id: '60000000001', state: 'DRAFT', createdAt: at, updatedAt: at, counters: {},
      at: {
        name: 'Newsletter April', subject: 'Neue Drucker im April', type: 'BATCH_EMAIL', language: 'de', campaign: 'f0e1d2c3-b4a5-4968-8776-5a4b3c2d1e0f', from: { fromName: 'Acme', replyTo: 'news@acme.test' }, subscriptionDetails: { subscriptionId: '1002' },
        to: { contactIds: { include: [], exclude: [] }, contactIlsLists: { include: ['11'], exclude: ['13'] }, suppressGraymail: false, limitSendFrequency: false },
        content: { templatePath: '@hubspot/email/dnd/welcome.html', widgets: { hello: { body: { html: '<p>Guten Tag,</p>' } }, body: { body: { html: '<p>im April gibt es <b>drei</b> neue Drucker.</p>' } } }, plainTextVersion: '' },
      },
    }]
  }

  // ── Lists ────────────────────────────────────────────────────────────────────────────

  /** A list that follows a rule holds whoever meets it now. */
  private inList({ way, members }: List): string[] {
    const there = new Set(this.here.items().filter(({ archived }) => !archived).map(({ id }) => id))
    return (way === 'DYNAMIC' ? this.contacts().filter(({ values }) => values.get('lifecyclestage') === 'customer').map(({ id }) => id) : [...members.keys()]).filter(id => there.has(id)).sort((a, b) => Number(a) - Number(b))
  }
  private readonly shownList = (list: List, isSearch = false) => ({
    listId: list.id, name: list.name, processingType: list.way, processingStatus: 'COMPLETE', objectTypeId: list.number, createdAt: list.createdAt, updatedAt: list.updatedAt, listVersion: 1, ...(isSearch && { additionalProperties: { hs_list_size: String(this.inList(list).length) } }),
  })
  private listOf(id: string | undefined): List {
    const found = this.lists.find(one => one.id === id)
    if (!found) throw missing('list')
    return found
  }
  private callLists(call: AppCall): Answer {
    const { method } = call
    const path = call.path.slice(LISTS.length)
    const { asks, body } = this.here
    if (method === 'POST' && path === '/search') {
      asks(call, 'crm.lists.read')
      const { query = '', processingTypes, offset = 0, count = 20 } = body(call)
      if (typeof offset !== 'number' || typeof count !== 'number' || count < 1 || count > 500) throw invalid('count is at most 500, and offset is a number', 'INVALID_PAGE')
      const all = this.lists.filter(({ name, way }) => name.toLowerCase().includes(String(query).toLowerCase()) && (processingTypes === undefined || texts(processingTypes).includes(way)))
      const many = call.pageSize ?? count
      return { status: 200, body: { offset: offset + many, hasMore: offset + many < all.length, total: all.length, lists: all.slice(offset, offset + many).map(one => this.shownList(one, true)) } }
    }
    if (method === 'POST' && (path === '/' || path === '')) {
      asks(call, 'crm.lists.write')
      const { name, objectTypeId, processingType } = body(call)
      if (typeof name !== 'string' || name === '' || typeof objectTypeId !== 'string' || !['MANUAL', 'DYNAMIC', 'SNAPSHOT'].includes(String(processingType))) throw invalid('A list needs a name, an objectTypeId and a processingType', 'REQUIRED_FIELD')
      if (this.lists.some(one => one.name === name)) throw invalid(`A list with the name ${name} exists already`, 'DUPLICATE_LIST_NAMES')
      const at = this.here.now().toISOString()
      const list: List = { id: String(100 + this.here.next()), name, way: processingType as List['way'], number: this.here.kind(objectTypeId).number, members: new Map(), createdAt: at, updatedAt: at }
      this.lists.push(list)
      return { status: 200, body: { list: this.shownList(list) } }
    }
    const named = method === 'GET' ? partsOf(path, '/object-type-id/{number}/name/{name}') : null
    if (named) {
      asks(call, 'crm.lists.read')
      const list = this.lists.find(({ name, number }) => name === named.name && number === named.number)
      if (!list) throw missing('list')
      return { status: 200, body: { list: this.shownList(list) } }
    }
    const one = partsOf(path, '/{list}')
    if (one && (method === 'GET' || method === 'DELETE')) {
      asks(call, method === 'GET' ? 'crm.lists.read' : 'crm.lists.write')
      const list = this.listOf(one.list)
      if (method === 'GET') return { status: 200, body: { list: this.shownList(list) } }
      this.lists = this.lists.filter(other => other !== list)
      return { status: 204 }
    }
    const members = method === 'GET' ? partsOf(path, '/{list}/memberships') : null
    if (members) {
      asks(call, 'crm.lists.read')
      const list = this.listOf(members.list)
      const answer = paged(call, this.inList(list), 250, id => ({ recordId: id, membershipTimestamp: list.members.get(id) ?? list.createdAt }))
      for (const move of this.moves.splice(0)) move()
      return { status: 200, body: answer }
    }
    const change = method === 'PUT' ? partsOf(path, '/{list}/memberships/{way}') : null
    if (change && (change.way === 'add' || change.way === 'remove')) {
      asks(call, 'crm.lists.write')
      const list = this.listOf(change.list)
      if (list.way === 'DYNAMIC') throw invalid('Records cannot be added to or removed from a list with the processing type DYNAMIC', 'INVALID_LIST_TYPE')
      const ids = JSON.parse(new TextDecoder().decode(call.body)) as unknown
      if (!Array.isArray(ids) || ids.length > 100_000) throw invalid('The body is a list of record IDs', 'INVALID_JSON')
      const there = new Set(this.here.items().filter(({ archived, kind }) => !archived && this.here.kind(kind).number === list.number).map(({ id }) => id))
      const [done, lost]: [string[], string[]] = [[], []]
      for (const id of new Set(ids.map(String))) {
        if (!there.has(id)) lost.push(id)
        else if (change.way === 'add' ? !list.members.has(id) : list.members.delete(id)) { done.push(id); if (change.way === 'add') list.members.set(id, this.here.now().toISOString()) }
      }
      return { status: 200, body: { recordsIdsAdded: change.way === 'add' ? done : [], recordIdsRemoved: change.way === 'remove' ? done : [], recordIdsMissing: lost } }
    }
    throw new No(404, 'NOT_FOUND', 'Not found')
  }

  // ── Campaigns ────────────────────────────────────────────────────────────────────────

  private callCampaigns(call: AppCall): Answer {
    const { method, query } = call
    const path = call.path.slice(CAMPAIGNS.length)
    const { asks, body } = this.here
    const names = (query.get('properties') ?? 'hs_name').split(',')
    const shown = ({ id, properties, createdAt, updatedAt }: Campaign) => ({ id, properties: Object.fromEntries(names.map(name => [name, properties[name] ?? null])), createdAt, updatedAt })
    const read = (isNew: boolean): Record<string, string> => {
      const { properties } = body(call)
      if (!isRecord(properties)) throw invalid('properties is not an object', 'INVALID_JSON')
      const odd = Object.keys(properties).find(name => !CAMPAIGN.includes(name))
      if (odd) throw invalid(`Property "${odd}" does not exist`, 'PROPERTY_DOESNT_EXIST', odd)
      const values = properties as Record<string, string>
      if (isNew && !values.hs_name) throw invalid('hs_name is needed', 'REQUIRED_FIELD', 'hs_name')
      if (values.hs_campaign_status && !STATES.includes(values.hs_campaign_status)) throw invalid(`hs_campaign_status is one of ${STATES.join(', ')}`, 'INVALID_OPTION', 'hs_campaign_status')
      for (const name of ['hs_start_date', 'hs_end_date']) if (values[name] && !/^\d{4}-\d\d-\d\d$/.test(values[name])) throw invalid(`${name} is a day (YYYY-MM-DD)`, 'INVALID_DATE', name)
      return values
    }
    if (path === '' && method === 'GET') {
      asks(call, 'marketing.campaigns.read')
      const words = query.get('name')?.toLowerCase() ?? ''
      const all = this.campaigns.filter(({ properties }) => properties.hs_name!.toLowerCase().includes(words)).sort((a, b) => a.createdAt.localeCompare(b.createdAt) * (query.get('sort')?.startsWith('-') ? -1 : 1))
      return { status: 200, body: paged(call, all, 100, shown) }
    }
    if (path === '' && method === 'POST') {
      asks(call, 'marketing.campaigns.write')
      const at = this.here.now().toISOString()
      const campaign: Campaign = { id: this.uuid(), properties: read(true), createdAt: at, updatedAt: at }
      this.campaigns.push(campaign)
      return { status: 201, body: { ...shown(campaign), properties: campaign.properties } }
    }
    const report = method === 'GET' ? partsOf(path, '/{id}/reports/{which}') : null
    const { id } = report ?? partsOf(path, '/{id}') ?? {}
    asks(call, report?.which === 'revenue' ? 'marketing.campaigns.revenue.read' : method === 'GET' ? 'marketing.campaigns.read' : 'marketing.campaigns.write')
    const campaign = this.campaigns.find(one => one.id === id)
    if (!campaign) throw missing('campaign')
    if (report?.which === 'metrics') return { status: 200, body: { sessions: 1200, newContactsFirstTouch: 34, newContactsLastTouch: 21, influencedContacts: 87 } }
    if (report?.which === 'revenue') return { status: 200, body: { contactsNumber: 87, dealAmount: 25_000.5, dealsNumber: 4, revenueAmount: 17_999.9, currencyCode: 'EUR' } }
    if (report || !['GET', 'PATCH', 'DELETE'].includes(method)) throw new No(404, 'NOT_FOUND', 'Not found')
    if (method === 'DELETE') { this.campaigns = this.campaigns.filter(one => one !== campaign); return { status: 204 } }
    if (method === 'PATCH') { for (const [name, value] of Object.entries(read(false))) { if (value === '') delete campaign.properties[name]; else campaign.properties[name] = value } campaign.updatedAt = this.here.now().toISOString(); return { status: 200, body: { ...shown(campaign), properties: campaign.properties } } }
    return { status: 200, body: shown(campaign) }
  }

  // ── Emails ───────────────────────────────────────────────────────────────────────────

  private readonly shownEmail = ({ id, at, state, createdAt, updatedAt, publishedAt, other, isVariation, clonedFrom }: Email) => {
    const subscription = (at.subscriptionDetails as Input | undefined)?.subscriptionId
    const campaign = this.campaigns.find(one => one.id === at.campaign)
    return {
      ...at, id, state, createdAt, updatedAt, archived: false, isPublished: publishedAt !== undefined, isAb: other !== undefined, ...(publishedAt !== undefined && { publishedAt }), ...(clonedFrom !== undefined && { clonedFrom }),
      ...(campaign && { campaignName: campaign.properties.hs_name }), ...(subscription !== undefined && { subscriptionDetails: { subscriptionId: String(subscription), subscriptionName: KINDS_OF_MAIL.find(one => one.id === String(subscription))?.name } }),
      ...(other !== undefined && { testing: { ...(at.testing as Input | undefined), testId: `test-${[id, other].sort()[0]}`, isAbVariation: isVariation === true } }),
    }
  }
  private emailOf(id: string | undefined): Email {
    const found = this.emails.find(one => one.id === id)
    if (!found) throw missing('email')
    return found
  }
  private readEmail(input: Input): Input {
    const known = ['name', 'subject', 'campaign', 'language', 'from', 'to', 'subscriptionDetails', 'content', 'testing', 'publishDate', 'sendOnPublish', 'templatePath', 'activeDomain', 'webversion', 'archived']
    const odd = Object.keys(input).find(name => !known.includes(name))
    if (odd) throw invalid(`Invalid input JSON: ${odd} is not known`, 'INVALID_JSON')
    const subscription = (input.subscriptionDetails as Input | undefined)?.subscriptionId
    if (subscription !== undefined && !KINDS_OF_MAIL.some(({ id }) => id === String(subscription))) throw invalid('This subscription type does not exist', 'INVALID_SUBSCRIPTION')
    for (const list of [((input.to as Input | undefined)?.contactIlsLists as Input | undefined) ?? {}].flatMap(({ include, exclude }) => [...texts(include), ...texts(exclude)])) this.listOf(list)
    if (input.campaign && !this.campaigns.some(({ id }) => id === input.campaign)) throw invalid('This campaign does not exist', 'INVALID_CAMPAIGN')
    return input
  }
  /** Whoever gets an email when it goes out: the people of its lists who have not said no, with an address that takes mail. Whoever has said nothing gets it too. */
  private send(email: Email): void {
    const { to = {}, subscriptionDetails } = email.at as { to?: Input; subscriptionDetails?: Input }
    const [people, lists] = [(to as Input).contactIds as Input | undefined, (to as Input).contactIlsLists as Input | undefined]
    const of = (which: 'include' | 'exclude') => new Set([...texts(people?.[which]), ...texts(lists?.[which]).flatMap(id => this.inList(this.listOf(id)))])
    const [include, exclude] = [of('include'), of('exclude')]
    const seen = new Set<string>()
    const all = this.contacts().filter(({ id, values }) => {
      const mail = values.get('email')?.toLowerCase()
      if (!include.has(id) || exclude.has(id) || !mail || seen.has(mail) || values.get('hs_email_optout') === 'true' || values.get('hs_marketable_status') === 'false' || values.has('hs_email_hard_bounce_reason_enum')) return false
      seen.add(mail)
      return this.said.get(`${mail}/${String(subscriptionDetails?.subscriptionId)}`) !== 'UNSUBSCRIBED'
    })
    const at = this.here.now().toISOString()
    const versions = [email, ...this.emails.filter(({ id }) => id === email.other)]
    all.forEach(({ id, values }, place) => { const version = versions[place % versions.length]!; this.sent.push({ email: version.id, subject: String(version.at.subject), to: values.get('email')!, contact: id, at }) })
    for (const one of versions) Object.assign(one, { state: 'PUBLISHED', publishedAt: at, counters: { ...one.counters, sent: this.sent.filter(({ email: its }) => its === one.id).length, delivered: this.sent.filter(({ email: its }) => its === one.id).length } })
  }
  /** What was planned goes out when its time has come. */
  tick(): void {
    for (const one of this.emails) if (one.state === 'SCHEDULED' && !one.isVariation && Date.parse(String(one.at.publishDate)) <= this.here.now().getTime()) this.send(one)
  }
  private callEmails(call: AppCall): Answer {
    const { method, query } = call
    const path = call.path.slice(EMAILS.length)
    const { body, now } = this.here
    this.here.asks(call, 'marketing-email')
    this.tick()
    if (path === '' && method === 'GET') {
      const [since, isOut, campaign] = [query.get('createdAfter'), query.get('isPublished'), query.get('campaign')]
      const all = this.emails.filter(one => (since === null || Date.parse(one.createdAt) > Date.parse(since)) && (isOut === null || (one.publishedAt !== undefined) === (isOut === 'true')) && (campaign === null || one.at.campaign === campaign))
      return { status: 200, body: paged(call, all.sort((a, b) => b.createdAt.localeCompare(a.createdAt) || Number(b.id) - Number(a.id)), 100, this.shownEmail) }
    }
    const make = (at: Input, more: Partial<Email> = {}): Email => {
      const when = now().toISOString()
      const email: Email = { id: this.id(), state: 'DRAFT', createdAt: when, updatedAt: when, counters: {}, at, ...more }
      this.emails.push(email)
      return email
    }
    if (path === '' && method === 'POST') {
      const { templatePath, ...input } = this.readEmail(body(call))
      if (typeof input.name !== 'string' || input.name === '') throw invalid('name is needed', 'REQUIRED_FIELD', 'name')
      const content = { templatePath: templatePath ?? '@hubspot/email/dnd/welcome.html', widgets: { body: { body: { html: '' } } }, plainTextVersion: '' }
      return { status: 201, body: this.shownEmail(make({ type: 'BATCH_EMAIL', to: { contactIds: { include: [], exclude: [] }, contactIlsLists: { include: [], exclude: [] }, suppressGraymail: false }, content, ...input })) }
    }
    if (path === '/clone' && method === 'POST') {
      const { id, cloneName, language } = body(call)
      const from = this.emailOf(String(id))
      const { publishDate: _, testing: __, ...at } = structuredClone(from.at)
      return { status: 200, body: this.shownEmail(make({ ...at, name: cloneName ?? `${String(at.name)} (clone)`, ...(language !== undefined && { language }) }, { clonedFrom: from.id })) }
    }
    if (path === '/ab-test/create-variation' && method === 'POST') {
      const { contentId, variationName } = body(call)
      const from = this.emailOf(String(contentId))
      if (from.state !== 'DRAFT' || from.other !== undefined) throw invalid('Only a draft without a variation can get one', 'INVALID_STATE')
      from.state = 'DRAFT_AB'
      const other = make({ ...structuredClone(from.at), name: variationName }, { state: 'DRAFT_AB_VARIANT', other: from.id, isVariation: true })
      from.other = other.id
      from.at.testing = { abTestPercentage: 50, hoursToWait: 4, abSuccessMetric: 'OPENS_BY_DELIVERED' }
      return { status: 201, body: this.shownEmail(other) }
    }
    if (path === '/statistics/list' && method === 'GET') {
      const [from, until] = [query.get('startTimestamp'), query.get('endTimestamp')]
      if (from === null || until === null || Number.isNaN(Date.parse(from)) || Number.isNaN(Date.parse(until))) throw invalid('startTimestamp and endTimestamp are needed', 'REQUIRED_FIELD')
      const all = query.getAll('emailIds').map(id => this.emailOf(id))
      const counters: Record<string, number> = {}
      for (const { counters: its } of all) for (const [name, value] of Object.entries(its)) counters[name] = (counters[name] ?? 0) + value
      return { status: 200, body: { emails: all.map(({ id }) => Number(id)), aggregate: { counters, ratios: {}, deviceBreakdown: {}, qualifierStats: {} }, campaignAggregations: {} } }
    }
    const variation = method === 'GET' ? partsOf(path, '/{id}/ab-test/get-variation') : null
    if (variation) {
      const { other } = this.emailOf(variation.id)
      if (other === undefined) throw missing('variation')
      return { status: 200, body: this.shownEmail(this.emailOf(other)) }
    }
    const does = method === 'POST' ? partsOf(path, '/{id}/{does}') : null
    if (does?.does === 'publish') {
      const email = this.emailOf(does.id)
      // "To publish … Marketing Hub Enterprise account or the transactional email add-on"
      if (!this.mayPublish) throw new No(403, 'MISSING_SCOPES', 'This account cannot publish emails with the API.')
      if (!/^DRAFT/.test(email.state)) throw invalid('Only a draft can be published', 'INVALID_STATE')
      if (!email.at.subject || !(email.at.from as Input | undefined)?.replyTo) throw invalid('An email needs a subject and a sender', 'REQUIRED_FIELD')
      if (email.at.sendOnPublish === false) {
        if (Number.isNaN(Date.parse(String(email.at.publishDate)))) throw invalid('publishDate is needed', 'REQUIRED_FIELD', 'publishDate')
        email.state = 'SCHEDULED'
      } else this.send(email)
      return { status: 204 }
    }
    if (does?.does === 'unpublish') {
      const email = this.emailOf(does.id)
      if (email.state !== 'SCHEDULED') throw invalid('This email has gone out', 'INVALID_STATE')
      email.state = email.other === undefined ? 'DRAFT' : 'DRAFT_AB'
      return { status: 204 }
    }
    const one = partsOf(path, '/{id}')
    if (!one || !['GET', 'PATCH', 'DELETE'].includes(method)) throw new No(404, 'NOT_FOUND', 'Not found')
    const email = this.emailOf(one.id)
    if (method === 'DELETE') {
      this.emails = this.emails.filter(other => other !== email)
      const pair = this.emails.find(({ id }) => id === email.other)
      if (pair) { delete pair.other; pair.state = 'DRAFT'; delete pair.at.testing }
      return { status: 204 }
    }
    if (method === 'PATCH') {
      const changes = this.readEmail(body(call))
      if (!/^DRAFT/.test(email.state)) throw invalid('This email has been published', 'INVALID_STATE')
      const { testing, ...rest } = changes
      Object.assign(email.at, structuredClone(rest), isRecord(testing) && { testing: { ...(email.at.testing as Input | undefined), ...testing } })
      email.updatedAt = now().toISOString()
    }
    return { status: 200, body: this.shownEmail(email) }
  }

  // ── Consent and forms ────────────────────────────────────────────────────────────────

  /** Null: this address belongs to another part. */
  answer(call: AppCall): Answer | null {
    const { method, path, query } = call
    if (path.startsWith(LISTS)) return this.callLists(call)
    if (path.startsWith(CAMPAIGNS)) return this.callCampaigns(call)
    if (path.startsWith(EMAILS)) return this.callEmails(call)
    if (path === `/communication-preferences/${VERSION}/statuses/batch/read` && method === 'POST') {
      this.here.asks(call, 'communication_preferences.statuses.batch.read')
      const { inputs } = this.here.body(call)
      if (query.get('channel') !== 'EMAIL') throw invalid('channel is EMAIL', 'REQUIRED_FIELD', 'channel')
      if (!Array.isArray(inputs) || inputs.length > 100) throw invalid('inputs is a list of at most 100 addresses', 'INVALID_JSON')
      const at = this.here.now().toISOString()
      return { status: 200, body: { status: 'COMPLETE', startedAt: at, completedAt: at, results: inputs.map(String).map(mail => ({ subscriberIdString: mail, statuses: KINDS_OF_MAIL.map(({ id, name }) => ({ channel: 'EMAIL', subscriberIdString: mail, subscriptionId: Number(id), subscriptionName: name, status: this.said.get(`${mail.toLowerCase()}/${id}`) ?? 'NOT_SPECIFIED', source: 'Made up', timestamp: at })) })) } }
    }
    if (path === '/marketing/v3/forms' && method === 'GET') {
      this.here.asks(call, 'forms')
      return { status: 200, body: paged(call, [FORM], 100, ({ id, name, fields }) => ({ id, name, formType: 'hubspot', archived: false, createdAt: '2026-01-02T08:00:00.000Z', updatedAt: '2026-01-02T08:00:00.000Z', fieldGroups: fields.map(([field, label, required]) => ({ groupType: 'default_group', fields: [{ objectTypeId: '0-1', name: field, label, required, hidden: false }] })) })) }
    }
    const form = method === 'GET' ? partsOf(path, '/form-integrations/v1/submissions/forms/{form}') : null
    if (form) {
      this.here.asks(call, 'forms')
      if (form.form !== FORM.id) throw missing('form')
      // "sorted in reverse-chronological order"
      return { status: 200, body: paged(call, this.submissions.toReversed(), 50, ({ at, id, page, values }) => ({ conversionId: id, submittedAt: at, values: values.map(one => ({ ...one, objectTypeId: '0-1' })), pageUrl: page })) }
    }
    return null
  }

  /** All that is known of somebody who wants to be forgotten. */
  forget(mail: string | undefined, contact: string): void {
    for (const { members } of this.lists) members.delete(contact)
    if (mail === undefined) return
    for (const { id } of KINDS_OF_MAIL) this.said.delete(`${mail.toLowerCase()}/${id}`)
    this.submissions = this.submissions.filter(({ values }) => !values.some(({ value }) => value.toLowerCase() === mail.toLowerCase()))
    this.sent = this.sent.filter(one => one.contact !== contact)
  }
  state(): Record<string, unknown> {
    this.tick()
    return {
      campaigns: this.campaigns, marketing_emails: this.emails.map(this.shownEmail), sent: this.sent, submissions: this.submissions,
      lists: this.lists.map(one => ({ list: one.id, name: one.name, way: one.way, people: this.inList(one) })), consent: Object.fromEntries(this.said),
    }
  }
  readonly commands: Readonly<Record<'consent' | 'person' | 'list' | 'send_form' | 'numbers' | 'publishing', Command>> = {
    consent: {
      takes: '{ "email": "kim@kunde.test", "says": "yes" | "no" | null, "kind"?: "1002" }: what somebody says about a kind of mail',
      run: (input) => {
        onlyFields(input, 'email', 'says', 'kind')
        const key = `${this.contactOf(textIn(input, 'email')).values.get('email')!.toLowerCase()}/${String(input.kind ?? '1002')}`
        if (input.says === null) this.said.delete(key)
        else if (input.says === 'yes' || input.says === 'no') this.said.set(key, input.says === 'yes' ? 'SUBSCRIBED' : 'UNSUBSCRIBED')
        else throw new BadCommand('says is "yes", "no" or null')
      },
    },
    person: {
      takes: '{ "email": "kim@kunde.test", "wants_none"?: true, "bounced"?: true, "no_marketing"?: true }: why somebody gets no marketing mail',
      run: (input) => {
        onlyFields(input, 'email', 'wants_none', 'bounced', 'no_marketing')
        this.here.write(this.contactOf(textIn(input, 'email')), { hs_email_optout: input.wants_none === true ? 'true' : null, hs_email_hard_bounce_reason_enum: input.bounced === true ? 'UNKNOWN_USER' : null, hs_marketable_status: input.no_marketing === true ? 'false' : null })
      },
    },
    list: {
      takes: '{ "list": "11", "add"?: ["una@…"], "take"?: ["kim@…"], "when"?: "read" }: somebody comes or goes, at once or right after the next page of it was read',
      run: (input) => {
        onlyFields(input, 'list', 'add', 'take', 'when')
        const list = this.listOf(textIn(input, 'list'))
        const [add, take] = [texts(input.add), texts(input.take)].map(mails => mails.map(mail => this.contactOf(mail).id)) as [string[], string[]]
        const move = () => { for (const id of add) list.members.set(id, this.here.now().toISOString()); for (const id of take) list.members.delete(id) }
        if (input.when === 'read') this.moves.push(move)
        else move()
      },
    },
    send_form: {
      takes: '{ "values": { "email": "new@kunde.test", "message": "…" }, "page"?: "https://…" }: somebody sends the form "Kontakt" in',
      run: (input) => {
        onlyFields(input, 'values', 'page')
        if (!isRecord(input.values)) throw new BadCommand('values is an object, such as { "email": "new@kunde.test" }')
        const at = this.here.now().getTime()
        const id = this.uuid()
        this.submissions.push({ form: FORM.id, at, id, page: String(input.page ?? 'https://www.acme.test/kontakt'), values: Object.entries(input.values).map(([name, value]) => ({ name, value: String(value) })) })
        // "form submissions require a populated email address field to create contacts"
        const { email, firstname } = input.values as Record<string, string | undefined>
        if (email && !this.contacts().some(({ values }) => values.get('email')?.toLowerCase() === email.toLowerCase())) this.here.begin('contacts', { email, ...(firstname && { firstname }) })
        return { submission: id }
      },
    },
    numbers: {
      takes: '{ "email": "<number>", "open": 12, "click"?: 3, "bounce"?: 1, … }: what people did with an email',
      run: (input) => {
        const { email, ...counters } = input
        if (Object.values(counters).some(value => typeof value !== 'number')) throw new BadCommand('each of the numbers is a number')
        Object.assign(this.emailOf(String(email)).counters, counters)
      },
    },
    publishing: {
      takes: '{ "allowed": false }: whether the plan of the account lets a program send marketing emails',
      run: (input) => {
        onlyFields(input, 'allowed')
        if (typeof input.allowed !== 'boolean') throw new BadCommand('allowed is true or false')
        this.mayPublish = input.allowed
      },
    },
  }
}
