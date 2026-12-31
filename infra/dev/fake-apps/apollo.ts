/**
 * A made-up Apollo (APP-1, #2146): the people and companies that Apollo knows, what the team has saved of them, deals, sequences, tasks, calls, and the
 * credits that it costs to learn more.
 *
 * Sources: `guide` at the end of this file. Where a document leaves something open, the code says `Not documented` and takes the stricter way: an unknown
 * field, a list where one value belongs or a number of credits that is not there anymore is a refusal, and nothing is done by half.
 */
import { createHash } from 'node:crypto'
import { BadCommand, isRecord, jsonOf, mediaType, onlyFields, PEOPLE, textIn, type Answer, type AppCall, type AppService, type Around, type Input } from './core.ts'
import { COMPANIES, CUSTOMERS, plainText } from './desk.ts'

const DOCS = 'https://docs.apollo.io'
const HOST = 'api.apollo.io'
const DAY = 86_400_000

/** The key of a team. Whoever made it, it "acts as the workspace's oldest admin". */
export const apolloKey = (team: 'fabrikam' | 'globex' = 'fabrikam'): string => createHash('sha256').update(`apollo/key/${team}`).digest('base64url').replace(/[-_]/g, 'x').slice(0, 22)
/** Every number is 24 signs long, and tells nobody what it is the number of. */
export const apolloId = (of: string): string => createHash('sha256').update(`apollo/${of}`).digest('hex').slice(0, 24)

// ── What Apollo knows ────────────────────────────────────────────────

interface Site { street: string; postal: string; city: string; state: string; country: string }
interface Organization { id: string; key: string; name: string; domain: string; employees: number | null; industry: string; founded: number | null; phone: string | null; about: string; keywords: string[]; site: Site; revenue: number | null; subsidiaries: number }
const organization = (key: string, name: string, domain: string, site: Site, more: Partial<Organization> = {}): Organization => ({ id: apolloId(`organization/${key}`), key, name, domain, employees: 40, industry: 'furniture', founded: null, phone: null, about: '', keywords: [], site, revenue: null, subsidiaries: 0, ...more })
const place = (street: string, postal: string, city: string, state: string, country = 'Germany'): Site => ({ street, postal, city, state, country })
const nameOf = (key: string): string => COMPANIES.find((one) => one.key === key)!.name
const ORGANIZATIONS: readonly Organization[] = [
  organization('northwind', 'Northwind Lamps', 'northwind.test', place('Industriestraße 12', '53721', 'Siegburg', 'North Rhine-Westphalia'), { employees: 420, industry: 'electrical/electronic manufacturing', founded: 2003, phone: '+49 2241 0000001', about: 'Lamps for halls and offices, from two sites.', keywords: ['lamps', 'lighting', 'offices'], revenue: 61_000_000, subsidiaries: 1 }),
  // the same name, another company
  organization('northwind2', 'Northwind Lamps', 'northwind-lamps.test', place('1 Harbour Road', 'D01 X0Y0', 'Dublin', 'Leinster', 'Ireland'), { employees: 12, industry: 'retail', founded: 2019, about: 'A shop for old lamps.', keywords: ['lamps', 'antiques'] }),
  organization('kunde', nameOf('kunde'), 'kunde.test', place('Sternstraße 60', '53111', 'Bonn', 'North Rhine-Westphalia'), { employees: 85, phone: '+49 228 0000002', keywords: ['tables'] }),
  organization('oneill', nameOf('oneill'), 'oneill.test', place('Hafenstraße 4', '50676', 'Köln', 'North Rhine-Westphalia'), { employees: null, industry: 'retail', keywords: [] }),
  organization('muster', 'Muster Fairs', 'muster.test', place('Messeplatz 1', '10115', 'Berlin', 'Berlin'), { employees: 1_200, industry: 'events services', founded: 1998, keywords: ['trade fairs', 'lighting'], revenue: 140_000_000 }),
]
const organizationOf = (key: string): Organization => ORGANIZATIONS.find((one) => one.key === key)!

const SENIORITIES = ['owner', 'founder', 'c_suite', 'partner', 'vp', 'head', 'director', 'manager', 'senior', 'entry', 'intern'] as const
type Seniority = (typeof SENIORITIES)[number]
interface Known { id: string; key: string; first: string; last: string; title: string; seniority: Seniority; departments: string[]; mail: string | null; mailState: 'verified' | 'unverified' | 'unavailable'; organization: Organization; before: string | null; city: string; state: string; country: string; linkedin: string | null; mobile: string | null }
const known = (key: string, first: string, last: string, title: string, seniority: Seniority, at: string, more: Partial<Known> = {}): Known => {
  const company = organizationOf(at)
  return { id: apolloId(`person/${key}`), key, first, last, title, seniority, departments: ['operations'], mail: `${plainText(first)}.${plainText(last).replace(/[^a-z]/g, '')}@${company.domain}`, mailState: 'verified', organization: company, before: null, city: company.site.city, state: company.site.state, country: company.site.country, linkedin: `http://www.linkedin.com/in/${plainText(first)}-${plainText(last).replace(/[^a-z]/g, '')}-${key}`, mobile: null, ...more }
}
const mailOf = (key: string): string => CUSTOMERS.find((one) => one.key === key)!.email
const KNOWN: readonly Known[] = [
  known('otto', 'Otto', 'Outside', 'Head of Purchasing', 'head', 'northwind', { departments: ['operations', 'finance'], mail: mailOf('otto'), mobile: '+49 170 0000004' }),
  known('kim2', 'Kim', 'Kunde', 'Lighting Engineer', 'senior', 'northwind', { departments: ['engineering'], mail: mailOf('kim2') }),
  // nobody knows a mail of this person
  known('nele', 'Nele', 'Nordmann', 'Managing Director', 'c_suite', 'northwind', { departments: ['c_suite'], mail: null, mailState: 'unavailable', mobile: '+49 170 0000005' }),
  known('kim', 'Kim', 'Kunde', 'Buyer', 'manager', 'kunde', { mail: mailOf('kim') }),
  known('una', 'Una', "O'Neill", 'Owner', 'owner', 'oneill', { departments: ['c_suite'], mail: mailOf('una'), mailState: 'unverified' }),
  // more than one request can take
  ...Array.from({ length: 120 }, (_, index) => known(`guest${index + 1}`, ['Ada', 'Bo', 'Cleo', 'Dee', 'Eli', 'Fay'][index % 6]!, `Sample ${String.fromCharCode(65 + Math.floor(index / 6))}`, index % 10 === 0 ? 'Fair Manager' : 'Exhibitor Support', index % 10 === 0 ? 'manager' : 'entry', 'muster', { mail: index % 40 === 39 ? null : `guest${index + 1}@muster.test`, mailState: index % 40 === 39 ? 'unavailable' : 'verified' })),
]

// ── What a team has saved ────────────────────────────────────────────

interface User { id: string; key: string; first: string; last: string; email: string; isGone?: boolean }
interface Stage { id: string; name: string; order: number }
interface DealStage extends Stage { isWon: boolean; isClosed: boolean; probability: number; pipeline: string }
interface Label { id: string; name: string; modality: 'contacts' | 'accounts' }
interface Account { id: string; name: string; domain: string | null; organization: Organization | null; owner: string | null; creator: string | null; stage: string; phone: string | null; address: string | null; labels: string[]; made: number; changed: number }
interface Status { sequence: string; state: 'active' | 'paused' | 'finished'; from: string; added: number; why: string | null; step: number | null }
interface Contact { id: string; first: string | null; last: string | null; title: string | null; mail: string | null; mailState: 'verified' | 'unverified' | 'unavailable' | null; company: string | null; organization: Organization | null; account: string | null; person: string | null; stage: string; owner: string; creator: string; address: string | null; phones: Array<{ type: string; number: string }>; labels: string[]; made: number; changed: number; isUnsubscribed: boolean; statuses: Status[]; isGone: boolean; source: string }
interface Deal { id: string; name: string; owner: string; account: string | null; amount: number | null; stage: string; close: string | null; made: number; changed: number; creator: string }
interface Mailbox { id: string; user: string; email: string; isActive: boolean }
interface Sequence { id: string; name: string; owner: string; isActive: boolean; isArchived: boolean; steps: number; made: number; numbers: Record<string, number> }
interface Task { id: string; user: string; contact: string | null; type: string; priority: string; status: string; due: number; title: string; note: string | null; made: number }
interface Call { id: string; user: string; contact: string | null; account: string | null; to: string | null; from: string | null; status: string | null; start: number; end: number; duration: number | null; note: string | null; purpose: string | null; outcome: string | null; isLogged: boolean; made: number }
interface Credits { limit: number; used: number }
interface Team {
  key: 'fabrikam' | 'globex'; id: string; users: User[]; contactStages: Stage[]; accountStages: Stage[]; dealStages: DealStage[]; labels: Label[]; accounts: Account[]; contacts: Contact[]; deals: Deal[]; mailboxes: Mailbox[]; sequences: Sequence[]; tasks: Task[]; calls: Call[]
  /** `mail` pays for everything on a plan with one pool. */
  credits: { mail: Credits; mobile: Credits; export: Credits; ai: Credits }
  /** Every person and company that was paid for, as often as it was. */
  paid: string[]
  plan: 'free' | 'paid'
  phoneRequests: Map<string, { person: Known; readyAt: number; made: number }>
}
interface Key { value: string; team: Team; /** Null: a master key. */ paths: readonly string[] | null; isEnded: boolean }

/** What a key can be held to, and the rights of a program (OAuth), as the pages of the interface name them. */
export const APOLLO_PATHS = {
  me: 'api/v1/users/api_profile', users: 'api/v1/users/search', findPeople: 'api/v1/mixed_people/api_search', findCompanies: 'api/v1/mixed_companies/search', match: 'api/v1/people/match', matchMany: 'api/v1/people/bulk_match', phones: 'api/v1/webhook_result/show',
  enrichCompany: 'api/v1/organizations/enrich', findContacts: 'api/v1/contacts/search', contact: 'api/v1/contacts/show', makeContact: 'api/v1/contacts/create', changeContact: 'api/v1/contacts/update', contactStages: 'api/v1/contact_stages/index',
  findAccounts: 'api/v1/accounts/search', account: 'api/v1/accounts/show', makeAccount: 'api/v1/accounts/create', changeAccount: 'api/v1/accounts/update', accountStages: 'api/v1/account_stages/index',
  findDeals: 'deals/api/v1/opportunities/search', deal: 'deals/api/v1/opportunities/show', makeDeal: 'deals/api/v1/opportunities/create', changeDeal: 'deals/api/v1/opportunities/update', dealStages: 'deals/api/v1/opportunity_stages/index',
  findSequences: 'api/v1/emailer_campaigns/search', addToSequence: 'api/v1/emailer_campaigns/add_contact_ids', takeOut: 'api/v1/emailer_campaigns/remove_or_stop_contact_ids', mailboxes: 'api/v1/email_accounts/index', labels: 'api/v1/labels/index',
  makeTask: 'api/v1/tasks/create', findTasks: 'api/v1/tasks/search', makeCall: 'api/v1/phone_calls/create', findCalls: 'api/v1/phone_calls/search', credits: 'api/v1/usage_stats/credit_usage_stats',
} as const
type PathName = keyof typeof APOLLO_PATHS
/** "Master API key" stands alone on their pages: no other key can have them. */
const ONLY_MASTER: readonly PathName[] = ['makeCall', 'findCalls']

/** Paid plans: https://docs.apollo.io/reference/rate-limits. Each of a minute, for each team and each address of the interface. */
const PER_MINUTE = { paid: 200, free: 50 } as const
const MANY_PER_MINUTE = 1_000

class No extends Error {
  constructor(readonly status: number, readonly body: Record<string, unknown>, readonly headers: Record<string, string> = {}) { super(JSON.stringify(body)) }
}
interface Details { code: string; message: string; suggestions?: unknown[]; context?: Record<string, { value: unknown; description: string }> }
/** "Until 16 February 2027, most migrated errors also return deprecated root-level fields": https://docs.apollo.io/reference/status-codes. This copy is past that day. */
const no = (status: number, { code, message, suggestions = [], context = {} }: Details, headers: Record<string, string> = {}) => new No(status, { error_details: { code, message, suggestions, context } }, headers)
/** Errors that Apollo has not moved to `error_details` yet. */
const bad = (error: string, status = 422, more: Record<string, unknown> = {}) => new No(status, { error, ...more })
const notAnId = (value: unknown) => bad(`Parameters misconfigured. ${String(value).slice(0, 60)} is not a valid ID`)
const keyMissing = () => no(401, { code: 'AUTH.AUTHENTICATION.CREDENTIALS_MISSING', message: 'This request carried no credential Apollo could authenticate.', suggestions: [{ label: 'Send your API key in the X-Api-Key header', header: 'X-Api-Key' }] })
const keyWrong = () => no(401, { code: 'AUTH.AUTHENTICATION.API_KEY_INVALID', message: 'This API key is not valid.', suggestions: [{ label: 'Send a valid API key in the X-Api-Key header', header: 'X-Api-Key' }, { label: 'Check how to create and send an Apollo API key', url: `${DOCS}/reference/authentication` }] })
const denied = (path: string) => no(403, { code: 'AUTH.AUTHORIZATION.ENDPOINT_ACCESS_DENIED', message: 'Your team is not permitted to call this endpoint.', suggestions: [{ label: 'Contact support@apollo.io if you need access to this endpoint', url: 'https://knowledge.apollo.io' }], context: { endpoint: { value: path, description: 'The endpoint your request named' } } })
const onlyPaid = () => new No(403, { message: 'This endpoint is only available to Apollo users on paid plans.' })
const tooMany = (window: 'minute' | 'hour' | 'day', seconds: number) => no(429, { code: 'USAGE.RATE_LIMIT.API_RATE_LIMIT_EXCEEDED', message: 'You have made more API requests than your plan allows in this time window.', suggestions: [{ label: 'Wait until the rate limit resets, then retry the API request.' }], context: { window: { value: window, description: 'The rate limit window that was exhausted, such as "minute" or "hour"' } } }, { 'retry-after': String(seconds) })
/** "This is not related to your plan limits", and comes without `Retry-After`. */
const crowded = () => no(429, { code: 'USAGE.RATE_LIMIT.PLATFORM_RATE_LIMIT', message: 'Apollo is temporarily rejecting API requests because of unusually high load across the platform. This is not related to your plan limits.' })
/** Documented for conversations. Not documented for people and companies: this copy takes the same words, and does nothing by half. */
const noCredits = () => bad('Insufficient credits. Please upgrade your plan.')

const ID = /^[0-9a-f]{24}$/
const stamp = (ms: number): string => new Date(ms).toISOString()
/** Some of their times are written another way: "2025-02-15T10:00:00.000+00:00". */
const stampOf = (ms: number): string => new Date(ms).toISOString().replace('Z', '+00:00')
const sanitized = (phone: string | null): string | null => {
  const digits = (phone ?? '').replace(/[^\d+]/g, '')
  return digits === '' ? null : digits.startsWith('+') ? digits : `+1${digits}`
}
const TASK_TYPES = ['call', 'outreach_manual_email', 'linkedin_step_connect', 'linkedin_step_message', 'linkedin_step_view_profile', 'linkedin_step_interact_post', 'action_item']
const CALL_STATES = ['queued', 'ringing', 'in-progress', 'completed', 'no_answer', 'failed', 'busy']

export function createApollo(around: Around): AppService {
  const { now, limits } = around
  let teams: Team[] = []
  let keys = new Map<string, Key>()
  let isCrowded = 0
  let mostMatches = Infinity
  let saysCredits = true
  let phonesAfter = 0
  let count = 0
  const fresh = (kind: string): string => apolloId(`${kind}/new/${++count}`)
  const at = () => now().getTime()

  function teamOf(key: Team['key'], people: string[]): Team {
    const users = people.map((one): User => { const person = PEOPLE.find((some) => some.key === one)!; const [first, ...last] = person.name.split(' '); return { id: apolloId(`user/${one}`), key: one, first: first!, last: last.join(' '), email: person.email } })
    const stage = (kind: string) => (name: string, order: number): Stage => ({ id: apolloId(`${key}/${kind}/${name}`), name, order })
    const deals: Array<[string, boolean, boolean, number]> = [['Qualify', false, false, 10], ['Meet & Present', false, false, 25], ['Offer', false, false, 60], ['Closed Won', true, true, 100], ['Closed Lost', false, true, 0]]
    return {
      key, id: apolloId(`team/${key}`), users,
      contactStages: ['Cold', 'Approaching', 'Replied', 'Interested', 'Do Not Contact'].map(stage('contact-stage')), accountStages: ['Cold', 'Current Client', 'Active Opportunity', 'Do Not Prospect'].map(stage('account-stage')),
      dealStages: deals.map(([name, isWon, isClosed, probability], order) => ({ ...stage('deal-stage')(name, order), isWon, isClosed, probability, pipeline: apolloId(`${key}/pipeline`) })),
      labels: [{ id: apolloId(`${key}/label/fair`), name: 'Fair in Bonn', modality: 'contacts' }, { id: apolloId(`${key}/label/north`), name: 'North', modality: 'accounts' }],
      accounts: [], contacts: [], deals: [], mailboxes: [], sequences: [], tasks: [], calls: [],
      credits: { mail: { limit: 10_000, used: 2_500 }, mobile: { limit: 1_000, used: 120 }, export: { limit: 5_000, used: 250 }, ai: { limit: 2_000, used: 75 } }, paid: [], plan: 'paid', phoneRequests: new Map(),
    }
  }
  const userOf = (team: Team, key: string): User => team.users.find((one) => one.key === key)!
  const addAccount = (team: Team, key: string, days: number, more: Partial<Account> = {}): Account => {
    const company = organizationOf(key)
    const made = at() - days * DAY
    const one: Account = { id: apolloId(`${team.key}/account/${key}`), name: company.name, domain: company.domain, organization: company, owner: team.users[0]!.id, creator: team.users[0]!.id, stage: team.accountStages[0]!.id, phone: company.phone, address: null, labels: [], made, changed: made, ...more }
    team.accounts.push(one)
    return one
  }
  const addContact = (team: Team, key: string, account: Account | null, days: number, more: Partial<Contact> = {}): Contact => {
    const person = KNOWN.find((one) => one.key === key)!
    const made = at() - days * DAY
    const one: Contact = { id: apolloId(`${team.key}/contact/${key}`), first: person.first, last: person.last, title: person.title, mail: person.mail, mailState: person.mailState, company: person.organization.name, organization: person.organization, account: account?.id ?? null, person: person.id, stage: team.contactStages[0]!.id, owner: team.users[0]!.id, creator: team.users[0]!.id, address: `${person.city}, ${person.country}`, phones: [], labels: [], made, changed: made, isUnsubscribed: false, statuses: [], isGone: false, source: 'chrome_extension', ...more }
    team.contacts.push(one)
    return one
  }

  function reset(): void {
    ;[isCrowded, mostMatches, phonesAfter, count] = [0, Infinity, 0, 0]
    saysCredits = true
    const [ours, theirs] = [teamOf('fabrikam', ['olivia', 'adam', 'eddie', 'mia', 'victor']), teamOf('globex', ['grace', 'gus'])]
    teams = [ours, theirs]
    keys = new Map(teams.map((team) => [apolloKey(team.key), { value: apolloKey(team.key), team, paths: null, isEnded: false }]))
    const [olivia, eddie, mia] = [userOf(ours, 'olivia'), userOf(ours, 'eddie'), userOf(ours, 'mia')]
    userOf(ours, 'victor').isGone = true
    const northwind = addAccount(ours, 'northwind', 300, { owner: mia.id, stage: ours.accountStages[1]!.id, labels: [ours.labels[1]!.id] })
    const kunde = addAccount(ours, 'kunde', 200, { owner: eddie.id })
    const otto = addContact(ours, 'otto', northwind, 280, { owner: mia.id, stage: ours.contactStages[2]!.id, phones: [{ type: 'work_direct', number: '+49 2241 0000004' }], labels: [ours.labels[0]!.id] })
    addContact(ours, 'kim2', northwind, 100, { owner: mia.id })
    const kim = addContact(ours, 'kim', kunde, 90, { owner: eddie.id })
    addContact(ours, 'una', null, 60, { isUnsubscribed: true })
    addContact(ours, 'nele', northwind, 30)
    const deal = (key: string, name: string, account: Account | null, amount: number | null, stage: number, close: string | null, days: number, owner = mia): Deal => ({ id: apolloId(`deal/${key}`), name, owner: owner.id, account: account?.id ?? null, amount, stage: ours.dealStages[stage]!.id, close, made: at() - days * DAY, changed: at() - (days / 2) * DAY, creator: olivia.id })
    ours.deals.push(deal('hall', 'Lamps for the hall', northwind, 9_150, 2, '2027-05-31', 40), deal('office', 'Lamps for the office', northwind, 4_200.5, 3, '2026-11-30', 200), deal('tables', 'Tables for Kunde', kunde, null, 0, null, 12, eddie), deal('nobody', 'Nobody knows whose', null, 100, 4, '2026-10-01', 300))
    ours.mailboxes.push({ id: apolloId('mailbox/mia'), user: mia.id, email: mia.email, isActive: true }, { id: apolloId('mailbox/olivia'), user: olivia.id, email: olivia.email, isActive: true }, { id: apolloId('mailbox/old'), user: eddie.id, email: 'old-sales@acme.test', isActive: false })
    const sequence = (key: string, name: string, more: Partial<Sequence> = {}): Sequence => ({ id: apolloId(`sequence/${key}`), name, owner: mia.id, isActive: true, isArchived: false, steps: 3, made: at() - 120 * DAY, numbers: { unique_scheduled: 4, unique_delivered: 120, unique_bounced: 3, unique_opened: 61, unique_replied: 14, unique_clicked: 9, unique_unsubscribed: 2 }, ...more })
    ours.sequences.push(sequence('fair', 'After the fair in Bonn'), sequence('spring', 'Spring offers for lamps', { isActive: false, steps: 5, numbers: {} }), sequence('old', 'Offers of last year', { isActive: false, isArchived: true }))
    otto.statuses.push({ sequence: apolloId('sequence/spring'), state: 'finished', from: mia.email, added: at() - 90 * DAY, why: null, step: null })
    kim.statuses.push({ sequence: apolloId('sequence/spring'), state: 'active', from: mia.email, added: at() - 3 * DAY, why: null, step: 1 })
    ours.tasks.push({ id: apolloId('task/old'), user: mia.id, contact: otto.id, type: 'call', priority: 'medium', status: 'scheduled', due: at() + 9 * DAY, title: 'Call Otto Outside', note: null, made: at() - 5 * DAY })
    ours.calls.push({ id: apolloId('call/old'), user: mia.id, contact: otto.id, account: northwind.id, to: '+4922410000004', from: null, status: 'completed', start: at() - 5 * DAY, end: at() - 5 * DAY + 180_000, duration: 180, note: 'They ask for an offer.', purpose: null, outcome: null, isLogged: true, made: at() - 5 * DAY })
    theirs.accounts.push({ id: apolloId('globex/account/northwind'), name: 'Northwind of Globex', domain: 'northwind.test', organization: organizationOf('northwind'), owner: null, creator: null, stage: theirs.accountStages[0]!.id, phone: null, address: null, labels: [], made: at() - DAY, changed: at() - DAY })
  }

  // ── What a call says ───────────────────────────────────────────

  /** `person_titles[]` is a list, `page` is one value, and nothing else is known. */
  function queryOf(call: AppCall, lists: readonly string[], ones: readonly string[]): { list(name: string): string[]; one(name: string): string | null } {
    for (const name of new Set(call.query.keys())) {
      if (name.endsWith('[]') ? !lists.includes(name.slice(0, -2)) : !ones.includes(name)) throw bad(`Parameters misconfigured. ${name} is not a known parameter`)
      if (!name.endsWith('[]') && call.query.getAll(name).length > 1) throw bad(`Parameters misconfigured. ${name} is there twice`)
    }
    return { list: (name) => call.query.getAll(`${name}[]`), one: (name) => call.query.get(name) }
  }
  /** `kinds`: what each field is. Null clears a field where that is allowed. */
  function bodyOf(call: AppCall, kinds: Record<string, 'text' | 'yes' | 'number' | 'texts' | 'object' | 'objects'>): Record<string, unknown> {
    if (mediaType(call.headers) !== 'application/json') throw bad('Parameters misconfigured. The body is no JSON', 400)
    const body = jsonOf(call.body)
    if (!isRecord(body)) throw bad('Parameters misconfigured. The body is no JSON', 400)
    for (const [name, value] of Object.entries(body)) {
      const kind = Object.hasOwn(kinds, name) ? kinds[name] : undefined
      const isIt = kind === 'text' ? typeof value === 'string' || value === null : kind === 'yes' ? typeof value === 'boolean' : kind === 'number' ? Number.isInteger(value) : kind === 'texts' ? Array.isArray(value) && value.every((one) => typeof one === 'string') : kind === 'object' ? isRecord(value) : kind === 'objects' ? Array.isArray(value) && value.every(isRecord) : false
      if (!isIt) throw bad(`Parameters misconfigured. ${name} is not a ${kind === undefined ? 'known parameter' : `valid ${kind}`}`)
    }
    return body
  }
  const noQuery = (call: AppCall): void => void queryOf(call, [], [])
  const idIn = (value: unknown): string => { if (typeof value !== 'string' || !ID.test(value)) throw notAnId(value); return value }
  const textOf = (value: unknown): string | null => (typeof value === 'string' && value.trim() !== '' ? value.trim() : null)
  /** "display limit of 50,000 records (100 records per page, up to 500 pages)" */
  function pageOf<T>(call: AppCall, all: readonly T[], page: unknown, perPage: unknown, usual: number): { shown: T[]; pagination: Record<string, unknown> } {
    const number = (value: unknown, or: number): number => { const said = value === null || value === undefined ? or : Number(value); if (!Number.isInteger(said) || said < 1) throw bad('Invalid parameter passed in. Page is not valid.'); return said }
    const [at_, size] = [number(page, 1), number(perPage, usual)]
    if (size > 100) throw bad('Per page not supported')
    if (at_ * size > 50_000) throw bad('Invalid parameter passed in. Page * per page number is over threshold.')
    const most = Math.min(size, call.pageSize ?? size)
    return { shown: all.slice((at_ - 1) * most, at_ * most), pagination: { page: at_, per_page: most, total_entries: all.length, total_pages: Math.ceil(all.length / most) } }
  }
  const has = (text: string | null | undefined, words: string): boolean => plainText(words).split(/\s+/).filter((one) => one !== '').every((word) => plainText(text ?? '').includes(word))
  const sizesOf = (ranges: string[]) => ranges.map((one) => { const found = /^(\d+),(\d*)$/.exec(one); if (!found) throw bad(`Parameters misconfigured. ${one} is not a valid range`); return [Number(found[1]), found[2] === '' ? Infinity : Number(found[2])] as const })
  const domainOf = (value: string | null): string | null => value && value.toLowerCase().replace(/^https?:\/\//, '').replace(/^www\./, '').replace(/\/.*$/, '')

  // ── How things look ────────────────────────────────────────────

  const organizationShown = (one: Organization): Record<string, unknown> => ({
    id: one.id, name: one.name, website_url: `http://www.${one.domain}`, blog_url: null, angellist_url: null, linkedin_url: `http://www.linkedin.com/company/${one.key}`, twitter_url: null, facebook_url: null, primary_phone: one.phone ? { number: one.phone, source: 'Scraped', sanitized_number: sanitized(one.phone) } : {}, languages: [], alexa_ranking: null, phone: one.phone, linkedin_uid: null,
    founded_year: one.founded, publicly_traded_symbol: null, publicly_traded_exchange: null, logo_url: null, crunchbase_url: null, primary_domain: one.domain,
  })
  const organizationInFull = (one: Organization): Record<string, unknown> => ({
    ...organizationShown(one), industry: one.industry, keywords: one.keywords, estimated_num_employees: one.employees, industries: [one.industry], secondary_industries: [], snippets_loaded: true, retail_location_count: 0, raw_address: `${one.site.street}, ${one.site.city}, ${one.site.state}, ${one.site.country}, ${one.site.postal}`, street_address: one.site.street, city: one.site.city, state: one.site.state, postal_code: one.site.postal, country: one.site.country,
    owned_by_organization_id: null, short_description: one.about === '' ? null : one.about, suborganizations: [], num_suborganizations: one.subsidiaries, annual_revenue_printed: one.revenue === null ? null : `${one.revenue / 1_000_000}M`, annual_revenue: one.revenue, technology_names: ['Email', 'Web shop'],
  })
  const accountShown = (team: Team, one: Account): Record<string, unknown> => ({
    id: one.id, domain: one.domain, name: one.name, team_id: team.id, organization_id: one.organization?.id ?? null, account_stage_id: one.stage, label_ids: one.labels, source: 'api', original_source: 'api', creator_id: one.creator, owner_id: one.owner, created_at: stamp(one.made), updated_at: stamp(one.changed), phone: one.phone, phone_status: 'no_status', sanitized_phone: sanitized(one.phone), raw_address: one.address,
    hubspot_id: null, salesforce_id: null, crm_owner_id: null, parent_account_id: null, linkedin_url: one.organization ? `http://www.linkedin.com/company/${one.organization.key}` : null, existence_level: 'full', typed_custom_fields: {}, custom_field_errors: {}, modality: 'account', source_display_name: 'Created from API', crm_record_url: null, show_intent: false,
  })
  const accountInFull = (team: Team, one: Account): Record<string, unknown> => ({ ...(one.organization && organizationInFull(one.organization)), ...accountShown(team, one), ...(one.organization && { raw_address: one.address ?? organizationInFull(one.organization).raw_address }) })
  const contactShown = (team: Team, one: Contact): Record<string, unknown> => ({
    contact_roles: [], id: one.id, first_name: one.first, last_name: one.last, name: [one.first, one.last].filter((part) => part !== null).join(' '), linkedin_url: KNOWN.find(({ id }) => id === one.person)?.linkedin ?? null, title: one.title, contact_stage_id: one.stage, owner_id: one.owner, creator_id: one.creator, person_id: one.person, organization_name: one.company, source: one.source, original_source: one.source,
    organization_id: one.organization?.id ?? null, headline: null, photo_url: null, present_raw_address: one.address, created_at: stamp(one.made), updated_at: stamp(one.changed), emailer_campaign_ids: one.statuses.map(({ sequence }) => sequence), email_status: one.mailState, account_id: one.account, last_activity_date: null, sanitized_phone: sanitized(one.phones[0]?.number ?? null), email_unsubscribed: one.isUnsubscribed ? true : null, label_ids: one.labels, existence_level: 'full',
    email: one.mail, email_from_customer: true, typed_custom_fields: {}, custom_field_errors: {}, crm_record_url: null, contact_campaign_statuses: one.statuses.map((status) => ({ id: apolloId(`status/${one.id}/${status.sequence}`), emailer_campaign_id: status.sequence, inactive_reason: status.why, status: status.state, added_at: stampOf(status.added), finished_at: null, paused_at: null, send_email_from_email_address: status.from, failure_reason: null, current_step_position: status.step })),
    account: one.account === null ? null : accountShown(team, team.accounts.find(({ id }) => id === one.account)!), phone_numbers: one.phones.map(({ type, number }, position) => ({ raw_number: number, sanitized_number: sanitized(number), type, position, status: 'no_status', dnc_status: null })), free_domain: false,
  })
  const personShown = (team: Team, one: Known, isCompany = true): Record<string, unknown> => {
    const contact = team.contacts.find(({ person, isGone }) => !isGone && person === one.id)
    return {
      id: one.id, first_name: one.first, last_name: one.last, name: `${one.first} ${one.last}`, linkedin_url: one.linkedin, title: one.title, email_status: one.mailState, photo_url: null, twitter_url: null, facebook_url: null, extrapolated_email_confidence: null, headline: `${one.title} at ${one.organization.name}`, email: one.mail, organization_id: one.organization.id, match_confidence: 'high',
      employment_history: [{ _id: apolloId(`job/${one.key}`), current: true, end_date: null, organization_id: one.organization.id, organization_name: one.organization.name, start_date: '2021-01-01', title: one.title }, ...(one.before ? [{ _id: apolloId(`job/${one.key}/before`), current: false, end_date: '2020-12-31', organization_id: null, organization_name: one.before, start_date: null, title: null }] : [])],
      state: one.state, city: one.city, country: one.country, ...(contact && { contact_id: contact.id, contact: contactShown(team, contact) }), revealed_for_current_team: true, ...(isCompany && { organization: organizationInFull(one.organization) }), departments: one.departments, subdepartments: [], seniority: one.seniority, functions: one.departments, is_likely_to_engage: false, show_intent: false,
    }
  }
  const CURRENCY = { name: 'Euro', iso_code: 'EUR', symbol: '€' }
  const dealShown = (team: Team, one: Deal, isShort = false): Record<string, unknown> => {
    const [stage, account] = [team.dealStages.find(({ id }) => id === one.stage)!, team.accounts.find(({ id }) => id === one.account)]
    return {
      id: one.id, team_id: team.id, owner_id: one.owner, salesforce_owner_id: null, amount: one.amount, closed_date: one.close === null ? null : `${one.close}T00:00:00.000+00:00`, account_id: one.account, description: null, is_closed: stage.isClosed, is_won: stage.isWon, name: one.name, stage_name: null, opportunity_stage_id: one.stage, source: 'api', created_at: stamp(one.made), updated_at: stamp(one.changed), actual_close_date: null, next_step: null, next_step_date: null,
      forecast_category: 'pipeline', deal_probability: stage.probability, created_by_id: one.creator, opportunity_pipeline_id: stage.pipeline, exchange_rate_code: 'EUR', exchange_rate_value: 1, amount_in_team_currency: one.amount, existence_level: 'full', typed_custom_fields: {}, currency: CURRENCY, ...(!isShort && { account: account ? accountShown(team, account) : null }),
    }
  }
  const taskShown = (one: Task): Record<string, unknown> => ({ emailer_campaign_id: null, id: one.id, user_id: one.user, created_at: stamp(one.made), completed_at: null, note: one.note, skipped_at: null, due_at: stampOf(one.due), due_date: stamp(one.due).slice(0, 10), adherence_status: 'open', type: one.type, priority: one.priority, status: one.status, contact_id: one.contact, person_id: null, account_id: null, created_from: 'api', title: one.title })
  const callShown = (one: Call): Record<string, unknown> => ({ id: one.id, user_id: one.user, account_id: one.account, contact_id: one.contact, voice_setting_id: null, phone_call_outcome_id: one.outcome, phone_call_purpose_id: one.purpose, recording_url: null, inbound: one.to === null && one.from !== null, from_number: one.from, to_number: one.to, start_time: stampOf(one.start), end_time: stampOf(one.end), logged: one.isLogged, note: one.note, status: one.status, duration: one.duration })

  // ── Credits ───────────────────────────────────────────────────

  const left = ({ limit, used }: Credits): number => limit - used
  /** All of it or nothing. */
  function pays(team: Team, credits: number, of: readonly string[]): void {
    if (left(team.credits.mail) < credits) throw noCredits()
    team.credits.mail.used += credits
    team.paid.push(...of)
  }

  // ── People ────────────────────────────────────────────────────

  const FILTERS = { lists: ['person_titles', 'person_locations', 'person_seniorities', 'organization_locations', 'q_organization_domains_list', 'contact_email_status', 'organization_ids', 'organization_num_employees_ranges', 'organization_industries', 'q_organization_keyword_tags'], ones: ['include_similar_titles', 'q_keywords', 'q_person_name', 'q_organization_name', 'page', 'per_page'] }
  const isAround = (site: Pick<Site, 'city' | 'state' | 'country'> & Partial<Site>, places: string[]): boolean => places.length === 0 || places.some((one) => one.split(',').every((part) => [site.city, site.state, site.country, site.postal].some((some) => some !== undefined && plainText(some) === plainText(part.trim()))))
  const isCompany = (one: Organization, query: ReturnType<typeof queryOf>): boolean => {
    const [ids, domains, sizes, industries, tags] = [query.list('organization_ids').map(idIn), query.list('q_organization_domains_list'), sizesOf(query.list('organization_num_employees_ranges')), query.list('organization_industries'), query.list('q_organization_keyword_tags')]
    for (const domain of domains) if (/^www\.|@|\//.test(domain)) throw bad(`Parameters misconfigured. ${domain} is not a valid domain`)
    return (ids.length === 0 || ids.includes(one.id)) && (domains.length === 0 || domains.includes(one.domain)) && (sizes.length === 0 || (one.employees !== null && sizes.some(([from, to]) => one.employees! >= from && one.employees! <= to))) && (industries.length === 0 || industries.includes(one.industry)) && (tags.length === 0 || tags.some((tag) => one.keywords.includes(tag.toLowerCase()))) && isAround(one.site, query.list('organization_locations'))
  }
  function findPeople(call: AppCall): Answer {
    const query = queryOf(call, FILTERS.lists.filter((one) => one !== 'q_organization_keyword_tags'), FILTERS.ones.filter((one) => one !== 'q_organization_name'))
    const [titles, seniorities, states] = [query.list('person_titles'), query.list('person_seniorities'), query.list('contact_email_status')]
    for (const one of seniorities) if (!(SENIORITIES as readonly string[]).includes(one)) throw bad(`Parameters misconfigured. ${one} is not a valid seniority`)
    const isSimilar = query.one('include_similar_titles') !== 'false'
    const all = KNOWN.filter((one) => isCompany(one.organization, query)
      && (titles.length === 0 || titles.some((title) => (isSimilar ? has(one.title, title) : plainText(one.title) === plainText(title))))
      && (seniorities.length === 0 || seniorities.includes(one.seniority)) && (states.length === 0 || states.includes(one.mailState)) && isAround(one, query.list('person_locations'))
      && has(`${one.first} ${one.last}`, query.one('q_person_name') ?? '') && has(`${one.first} ${one.last} ${one.title} ${one.organization.name} ${one.organization.keywords.join(' ')}`, query.one('q_keywords') ?? ''))
    const { shown } = pageOf(call, all, query.one('page'), query.one('per_page'), 10)
    const obscure = (last: string): string => `${last.slice(0, 2)}***${last.slice(-1)}`
    return { status: 200, body: { total_entries: all.length, people: shown.map((one) => ({ id: one.id, first_name: one.first, last_name_obfuscated: obscure(one.last), title: one.title, last_refreshed_at: '2026-11-04T23:20:32.690+00:00', has_email: one.mail !== null, has_city: true, has_state: true, has_country: true, has_direct_phone: one.mobile === null ? 'No' : 'Yes', organization: { name: one.organization.name, has_industry: true, has_phone: one.organization.phone !== null, has_city: true, has_state: true, has_country: true, has_zip_code: true, has_revenue: one.organization.revenue !== null, has_employee_count: one.organization.employees !== null } })) } }
  }
  const WHO = ['first_name', 'last_name', 'name', 'email', 'hashed_email', 'organization_name', 'domain', 'id', 'linkedin_url']
  /** One person at most: a name alone is too little when two have it. */
  function matched(said: Record<string, string | null>): Known | null {
    if (said.id) return KNOWN.find(({ id }) => id === idIn(said.id)) ?? null
    if (said.email) return KNOWN.find(({ mail }) => mail === said.email!.toLowerCase()) ?? null
    if (said.linkedin_url) return KNOWN.find(({ linkedin }) => linkedin !== null && linkedin.replace(/^https?:\/\/(www\.)?/, '') === said.linkedin_url!.replace(/^https?:\/\/(www\.)?/, '').replace(/\/$/, '')) ?? null
    const name = said.name ?? [said.first_name, said.last_name].filter((one) => one).join(' ')
    if (name === '') return null
    const found = KNOWN.filter((one) => plainText(`${one.first} ${one.last}`) === plainText(name) && (!said.domain || one.organization.domain === domainOf(said.domain)) && (!said.organization_name || has(one.organization.name, said.organization_name)))
    return found.length === 1 ? found[0]! : null
  }
  /** What was found and has something that costs. "Apollo doesn't charge a demographic credit when it can't match a person." */
  function phoneOf(team: Team, person: Known | null, wants: boolean): Record<string, unknown> {
    if (!wants) return {}
    if (person === null || person.mobile === null) return { phone_enrichment: { status: 'skipped', message: 'No phone enrichment request was created.' } }
    const request = String(1_039_995_589_705_121_900n + BigInt(++count * 7))
    team.phoneRequests.set(request, { person, readyAt: at() + phonesAfter, made: at() })
    return { request_id: Number(request), request_id_str: request, phone_enrichment: { request_id: apolloId(`request/${request}`), status: 'pending', message: 'Phone enrichment is processing asynchronously. Retrieve the result by polling the webhook result endpoint.' } }
  }
  const SWITCHES = ['run_waterfall_email', 'run_waterfall_phone', 'reveal_personal_emails', 'reveal_phone_number', 'webhook_url', 'poll_only']
  function switches(one: (name: string) => string | null): { wantsPhone: boolean } {
    if (one('run_waterfall_email') === 'true' || one('run_waterfall_phone') === 'true') throw bad('Waterfall enrichment is not played here')
    const [wantsPhone, polls, hook] = [one('reveal_phone_number') === 'true', one('poll_only') === 'true', one('webhook_url')]
    if (polls && hook !== null) throw no(400, { code: 'SEARCH.VALIDATION.WEBHOOK_URL_WITH_POLL_ONLY', message: 'Do not pass `webhook_url` with `poll_only=true`. Either poll the result (`poll_only=true`, no webhook) or register a webhook (omit `poll_only`).' })
    if (wantsPhone && !polls && hook === null) throw no(400, { code: 'SEARCH.VALIDATION.WEBHOOK_URL_REQUIRED', message: 'Enrichment results are delivered to a webhook, so the request needs a valid `webhook_url`.' })
    return { wantsPhone }
  }
  function match(call: AppCall, team: Team): Answer {
    const query = queryOf(call, [], [...WHO, ...SWITCHES])
    const { wantsPhone } = switches(query.one)
    const person = matched(Object.fromEntries(WHO.map((name) => [name, query.one(name)])))
    if (person) pays(team, 1 + (wantsPhone && person.mobile !== null ? 8 : 0), [person.key])
    return { status: 200, body: { person: person && personShown(team, person), ...phoneOf(team, person, wantsPhone) } }
  }
  function matchMany(call: AppCall, team: Team): Answer {
    const query = queryOf(call, [], SWITCHES)
    if (switches(query.one).wantsPhone) throw bad('Phones of many are not played here')
    const { details } = bodyOf(call, { details: 'objects' }) as { details?: Array<Record<string, string>> }
    const failed = (code: string, message: string) => new No(400, { status: 'failed', error_code: code, error_message: message })
    if (!details || details.length === 0) throw failed('INVALID_REQUEST', 'invalid request, missing details')
    if (details.length > 10) throw failed('RECORD_LIMIT_EXCEEDED', 'details count cannot be more than 10')
    for (const one of details) for (const [name, value] of Object.entries(one)) if (!WHO.includes(name) || typeof value !== 'string') throw bad(`Parameters misconfigured. ${name} is not a known parameter`)
    const matches = details.map((one) => matched(Object.fromEntries(WHO.map((name) => [name, one[name] ?? null]))))
    const found = [...new Set(matches.filter((one) => one !== null))]
    pays(team, found.length, found.map(({ key }) => key))
    return { status: 200, body: { status: 'success', error_code: null, error_message: null, total_requested_enrichments: details.length, unique_enriched_records: found.length, missing_records: matches.filter((one) => one === null).length, ...(saysCredits && { credits_consumed: found.length }), matches: matches.map((one) => one && personShown(team, one)).slice(0, mostMatches) } }
  }
  function phonesOf(team: Team, request: string): Answer {
    if (!/^-?\d{1,19}$/.test(request)) throw no(400, { code: 'WEBHOOK_RESULT.VALIDATION.REQUEST_ID_INVALID', message: 'The request_id is not a valid signed 64-bit integer.' })
    const one = team.phoneRequests.get(request)
    if (!one) throw no(404, { code: 'WEBHOOK_RESULT.NOT_FOUND.REQUEST_ID_UNKNOWN', message: 'No result with this request_id is known.' })
    if (at() - one.made > 30 * DAY) throw no(410, { code: 'WEBHOOK_RESULT.NOT_FOUND.REQUEST_ID_EXPIRED', message: 'This result has aged out.' })
    if (one.readyAt > at()) throw no(404, { code: 'WEBHOOK_RESULT.NOT_FOUND.RESULT_PENDING', message: 'This result is not ready yet.', suggestions: [{ label: 'Poll again later', retry_after_seconds: 5 }] })
    return { status: 200, body: { request_id: request, webhook_status: 'success', request_type: 'phone', last_dispatched_at: null, failure_reason: null, webhook_result: { status: 'success', total_requested_enrichments: 1, unique_enriched_records: 1, missing_records: 0, credits_consumed: 8, people: [{ id: one.person.id, status: 'success', phone_numbers: [{ confidence_cd: 'high', position: 0, raw_number: one.person.mobile, sanitized_number: sanitized(one.person.mobile), status_cd: 'valid_number', type_cd: 'mobile', dnc_status_cd: 'not_found' }] }] } } }
  }

  // ── Companies ──────────────────────────────────────────────────

  function findCompanies(call: AppCall, team: Team): Answer {
    if (team.plan === 'free') throw onlyPaid()
    const query = queryOf(call, FILTERS.lists.filter((one) => !one.startsWith('person_') && one !== 'contact_email_status'), ['q_organization_name', 'page', 'per_page'])
    const all = ORGANIZATIONS.filter((one) => isCompany(one, query) && has(one.name, query.one('q_organization_name') ?? ''))
    const { shown, pagination } = pageOf(call, all, query.one('page'), query.one('per_page'), 10)
    // "1 credit per page"
    pays(team, 1, ['a page of companies'])
    return { status: 200, body: { breadcrumbs: [], partial_results_only: false, has_join: false, disable_eu_prospecting: false, partial_results_limit: 10_000, pagination, accounts: [], organizations: shown.map((one) => ({ ...organizationShown(one), sanitized_phone: sanitized(one.phone), owned_by_organization_id: null })), model_ids: shown.map(({ id }) => id), num_fetch_result: null, derived_params: null } }
  }
  function enrichCompany(call: AppCall, team: Team): Answer {
    const query = queryOf(call, [], ['domain', 'linkedin_url', 'name', 'website'])
    const [domain, linkedin, name] = [domainOf(query.one('domain') ?? query.one('website')), query.one('linkedin_url'), query.one('name')]
    if (!domain && !linkedin && !name) throw no(422, { code: 'ORGANIZATION.VALIDATION.ORGANIZATION_IDENTIFIER_REQUIRED', message: 'Include a company name, domain, website URL, or LinkedIn URL to find a match.' })
    // Not documented which one a name finds that two companies have: this copy takes the first, as a program would not notice
    const one = ORGANIZATIONS.find((some) => (domain ? some.domain === domain : linkedin ? linkedin.replace(/\/$/, '').endsWith(`/company/${some.key}`) : plainText(some.name) === plainText(name!)))
    if (!one) return { status: 200, body: {} }
    pays(team, 1, [one.key])
    const account = team.accounts.find(({ organization: its }) => its?.id === one.id)
    return { status: 200, body: { organization: { ...organizationInFull(one), ...(account && { account_id: account.id, account: accountShown(team, account) }) } } }
  }

  // ── What the team has saved ─────────────────────────────────────

  const stageIn = <T extends Stage>(stages: readonly T[], value: unknown): string => { const found = stages.find(({ id }) => id === idIn(value)); if (!found) throw notAnId(value); return found.id }
  const accountIn = (team: Team, value: unknown): Account => { const found = team.accounts.find(({ id }) => id === idIn(value)); if (!found) throw notAnId(value); return found }
  const userIn = (team: Team, value: unknown): string => { const found = team.users.find(({ id }) => id === idIn(value)); if (!found) throw notAnId(value); return found.id }
  const labelsIn = (team: Team, names: unknown): string[] => (names as string[]).map((name) => {
    const found = team.labels.find((one) => one.modality === 'contacts' && one.name === name)
    if (found) return found.id
    // "Lists to which the contact belongs." A name that is not there makes a new list
    team.labels.push({ id: fresh('label'), name, modality: 'contacts' })
    return team.labels.at(-1)!.id
  })
  const CONTACT = { first_name: 'text', last_name: 'text', organization_name: 'text', title: 'text', account_id: 'text', email: 'text', website_url: 'text', label_names: 'texts', contact_stage_id: 'text', present_raw_address: 'text', direct_phone: 'text', corporate_phone: 'text', mobile_phone: 'text', home_phone: 'text', other_phone: 'text', typed_custom_fields: 'object' } as const
  const PHONES = { direct_phone: 'work_direct', corporate_phone: 'work_hq', mobile_phone: 'mobile', home_phone: 'home', other_phone: 'other' } as const
  /** "Fields you omit are left untouched", and "an empty value clears the field". */
  function writes(team: Team, one: Contact, body: Record<string, unknown>): void {
    const given = (name: string): boolean => Object.hasOwn(body, name)
    if (given('typed_custom_fields') && Object.keys(body.typed_custom_fields as object).length > 0) throw bad('Fields of the company are not played here')
    const [stage, account] = [textOf(body.contact_stage_id) === null ? null : stageIn(team.contactStages, body.contact_stage_id), textOf(body.account_id) === null ? null : accountIn(team, body.account_id)]
    if (textOf(body.email) !== null && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(textOf(body.email)!)) throw bad(`${body.email} is not a valid email address`)
    for (const [name, field] of [['first_name', 'first'], ['last_name', 'last'], ['title', 'title'], ['email', 'mail'], ['organization_name', 'company'], ['present_raw_address', 'address']] as const) if (given(name)) one[field] = textOf(body[name])
    if (given('email')) one.mailState = one.mail === null ? null : 'unverified'
    if (stage) one.stage = stage
    if (account) [one.account, one.organization, one.company] = [account.id, account.organization, one.company ?? account.name]
    for (const [name, type] of Object.entries(PHONES)) if (given(name)) { one.phones = one.phones.filter((some) => some.type !== type); const number = textOf(body[name]); if (number !== null) one.phones.push({ type, number }) }
    if (given('label_names')) one.labels = labelsIn(team, body.label_names)
    one.changed = at()
  }
  const contactOf = (team: Team, id: string): Contact => {
    const found = team.contacts.find((one) => one.id === idIn(id))
    if (!found) throw bad('Oops! This contact does not exist in Apollo.')
    return found
  }
  function makeContact(call: AppCall, team: Team): Answer {
    noQuery(call)
    const body = bodyOf(call, { ...CONTACT, run_dedupe: 'yes' })
    const mail = textOf(body.email)?.toLowerCase()
    const same = body.run_dedupe === true ? team.contacts.find((one) => !one.isGone && ((mail !== undefined && one.mail?.toLowerCase() === mail) || (mail === undefined && one.first === textOf(body.first_name) && one.last === textOf(body.last_name) && one.company === textOf(body.organization_name)))) : undefined
    const olivia = team.users[0]!.id
    const one: Contact = same ?? { id: fresh('contact'), first: null, last: null, title: null, mail: null, mailState: null, company: null, organization: null, account: null, person: null, stage: team.contactStages[0]!.id, owner: olivia, creator: olivia, address: null, phones: [], labels: [], made: at(), changed: at(), isUnsubscribed: false, statuses: [], isGone: false, source: 'api' }
    writes(team, one, body)
    if (!same) team.contacts.push(one)
    return { status: 200, body: { contact: contactShown(team, one), labels: [] } }
  }
  function changeContact(call: AppCall, team: Team, id: string): Answer {
    noQuery(call)
    const body = bodyOf(call, CONTACT)
    const one = contactOf(team, id)
    if (one.isGone) throw bad('Cannot update contact as it is deleted.', 422, { deleted_contact_ids: [id] })
    writes(team, one, body)
    return { status: 200, body: { contact: contactShown(team, one), labels: [] } }
  }
  const sorted = <T extends { made: number; changed: number }>(all: T[], by: unknown, ascending: unknown, kind: 'contact' | 'account' | 'opportunity'): T[] => {
    const known_ = [`${kind}_created_at`, `${kind}_updated_at`, ...(kind === 'opportunity' ? [] : [`${kind}_last_activity_date`])]
    if (by !== undefined && by !== null && !known_.includes(String(by))) throw bad('Invalid sort criteria', 422, { skip_alert_dialog: true })
    const field = by === `${kind}_updated_at` ? 'changed' : 'made'
    return all.toSorted((a, b) => (ascending === true || ascending === 'true' ? a[field] - b[field] : b[field] - a[field]))
  }
  function findContacts(call: AppCall, team: Team): Answer {
    noQuery(call)
    if (team.plan === 'free') throw onlyPaid()
    const body = bodyOf(call, { q_keywords: 'text', contact_stage_ids: 'texts', contact_label_ids: 'texts', sort_by_field: 'text', sort_ascending: 'yes', per_page: 'number', page: 'number' })
    const [stages, labels] = [body.contact_stage_ids as string[] | undefined, body.contact_label_ids as string[] | undefined]
    const all = team.contacts.filter((one) => !one.isGone && has(`${one.first} ${one.last} ${one.title} ${one.company} ${one.mail}`, String(body.q_keywords ?? '')) && (!stages?.length || stages.map(idIn).includes(one.stage)) && (!labels?.length || labels.map(idIn).some((label) => one.labels.includes(label))))
    const { shown, pagination } = pageOf(call, sorted(all, body.sort_by_field, body.sort_ascending, 'contact'), body.page, body.per_page, 25)
    return { status: 200, body: { contacts: shown.map((one) => contactShown(team, one)), breadcrumbs: [], partial_results_only: false, has_join: false, disable_eu_prospecting: false, partial_results_limit: 10_000, pagination, num_fetch_result: null } }
  }
  const ACCOUNT = { name: 'text', domain: 'text', owner_id: 'text', account_stage_id: 'text', phone: 'text', raw_address: 'text', typed_custom_fields: 'object' } as const
  function writesAccount(team: Team, one: Account, body: Record<string, unknown>): void {
    if (Object.hasOwn(body, 'typed_custom_fields') && Object.keys(body.typed_custom_fields as object).length > 0) throw bad('Fields of the company are not played here')
    const [owner, stage, domain] = [textOf(body.owner_id) === null ? null : userIn(team, body.owner_id), textOf(body.account_stage_id) === null ? null : stageIn(team.accountStages, body.account_stage_id), textOf(body.domain)]
    if (domain !== null && !/^(?!www\.)[a-z0-9-]+(\.[a-z0-9-]+)+$/i.test(domain)) throw bad(`Parameters misconfigured. ${domain} is not a valid domain`)
    if (textOf(body.name) !== null) one.name = textOf(body.name)!
    if (domain !== null) [one.domain, one.organization] = [domain.toLowerCase(), ORGANIZATIONS.find((some) => some.domain === domain.toLowerCase()) ?? null]
    if (owner) one.owner = owner
    if (stage) one.stage = stage
    for (const [name, field] of [['phone', 'phone'], ['raw_address', 'address']] as const) if (Object.hasOwn(body, name)) one[field] = textOf(body[name])
    one.changed = at()
  }
  function makeAccount(call: AppCall, team: Team): Answer {
    noQuery(call)
    const body = bodyOf(call, ACCOUNT)
    if (textOf(body.name) === null && textOf(body.domain) === null) throw bad('Please specify at least a name or domain.')
    const one: Account = { id: fresh('account'), name: textOf(body.name) ?? textOf(body.domain)!, domain: null, organization: null, owner: null, creator: null, stage: team.accountStages[0]!.id, phone: null, address: null, labels: [], made: at(), changed: at() }
    writesAccount(team, one, body)
    // "Apollo doesn't apply deduplication processes when you create a new account via the API."
    team.accounts.push(one)
    return { status: 200, body: { account: accountShown(team, one) } }
  }
  function findAccounts(call: AppCall, team: Team): Answer {
    noQuery(call)
    if (team.plan === 'free') throw onlyPaid()
    const body = bodyOf(call, { q_organization_name: 'text', account_stage_ids: 'texts', account_label_ids: 'texts', sort_by_field: 'text', sort_ascending: 'yes', per_page: 'number', page: 'number' })
    const [stages, labels] = [body.account_stage_ids as string[] | undefined, body.account_label_ids as string[] | undefined]
    if (stages?.some((one) => !ID.test(one))) throw bad('Your search parameters are entered incorrectly. Did you try to edit the URL directly?')
    // "Keywords should directly match at least part of an account's name."
    const all = team.accounts.filter((one) => plainText(one.name).includes(plainText(String(body.q_organization_name ?? ''))) && (!stages?.length || stages.includes(one.stage)) && (!labels?.length || labels.some((label) => one.labels.includes(label))))
    const { shown, pagination } = pageOf(call, sorted(all, body.sort_by_field, body.sort_ascending, 'account'), body.page, body.per_page, 25)
    return { status: 200, body: { breadcrumbs: [], partial_results_only: false, has_join: false, disable_eu_prospecting: false, partial_results_limit: 10_000, pagination, accounts: shown.map((one) => accountShown(team, one)), num_fetch_result: null } }
  }

  // ── Deals ─────────────────────────────────────────────────────

  const DEAL = { name: 'text', owner_id: 'text', account_id: 'text', amount: 'text', opportunity_stage_id: 'text', closed_date: 'text', typed_custom_fields: 'object' } as const
  function writesDeal(team: Team, one: Deal, body: Record<string, unknown>): void {
    if (Object.hasOwn(body, 'typed_custom_fields') && Object.keys(body.typed_custom_fields as object).length > 0) throw bad('Fields of the company are not played here')
    const [owner, account, stage, close] = [textOf(body.owner_id) === null ? null : userIn(team, body.owner_id), textOf(body.account_id) === null ? null : accountIn(team, body.account_id), textOf(body.opportunity_stage_id) === null ? null : stageIn(team.dealStages, body.opportunity_stage_id), textOf(body.closed_date)]
    if (close !== null && (!/^\d{4}-\d{2}-\d{2}$/.test(close) || Number.isNaN(Date.parse(close)))) throw bad(`Parameters misconfigured. ${close} is not a valid date`)
    if (textOf(body.name) !== null) one.name = textOf(body.name)!
    if (owner) one.owner = owner
    if (account) one.account = account.id
    if (stage) one.stage = stage
    // "Commas are not accepted and result in the deal amount being left blank."
    if (Object.hasOwn(body, 'amount')) one.amount = /^\d+(\.\d+)?$/.test(String(body.amount)) ? Number(body.amount) : null
    if (Object.hasOwn(body, 'closed_date')) one.close = close
    one.changed = at()
  }
  function findDeals(call: AppCall, team: Team): Answer {
    if (team.plan === 'free') throw onlyPaid()
    const ranges = ['opportunity_amount_range', 'opportunity_close_date_range', 'opportunity_created_at_date_range', 'opportunity_updated_at'].flatMap((one) => [`${one}[min]`, `${one}[max]`])
    const query = queryOf(call, ['account_ids', 'opportunity_owner_ids', 'opportunity_stage_ids', 'not_opportunity_stage_ids', 'opportunity_pipeline_ids'], ['q_opportunity_name', 'opportunity_is_closed', ...ranges, 'sort_by_field', 'sort_ascending', 'page', 'per_page'])
    for (const name of ranges.slice(2)) { const said = query.one(name); if (said !== null && !/^\d{4}-\d{2}-\d{2}$/.test(said)) throw bad(`Parameters misconfigured. ${said} is not a valid date`) }
    const isOf = (name: string, id: string | null): boolean => { const ids = query.list(name).map(idIn); return ids.length === 0 || (id !== null && ids.includes(id)) }
    const between = (name: string, value: string | null): boolean => { const [min, max] = [query.one(`${name}[min]`), query.one(`${name}[max]`)]; return (min === null && max === null) || (value !== null && (min === null || value >= min) && (max === null || value <= max)) }
    const all = team.deals.filter((one) => {
      const stage = team.dealStages.find(({ id }) => id === one.stage)!
      const [min, max, closed] = [query.one('opportunity_amount_range[min]'), query.one('opportunity_amount_range[max]'), query.one('opportunity_is_closed')]
      return has(`${one.name} ${team.accounts.find(({ id }) => id === one.account)?.name ?? ''}`, query.one('q_opportunity_name') ?? '') && isOf('account_ids', one.account) && isOf('opportunity_owner_ids', one.owner) && isOf('opportunity_stage_ids', one.stage) && !query.list('not_opportunity_stage_ids').includes(one.stage) && isOf('opportunity_pipeline_ids', stage.pipeline)
        && (closed === null || String(stage.isClosed) === closed) && (min === null || (one.amount !== null && one.amount >= Number(min))) && (max === null || (one.amount !== null && one.amount <= Number(max)))
        && between('opportunity_close_date_range', one.close) && between('opportunity_created_at_date_range', stamp(one.made).slice(0, 10)) && between('opportunity_updated_at', stamp(one.changed).slice(0, 10))
    })
    const { shown, pagination } = pageOf(call, sorted(all, query.one('sort_by_field'), query.one('sort_ascending'), 'opportunity'), query.one('page'), query.one('per_page'), 25)
    return { status: 200, body: { breadcrumbs: [], opportunities: shown.map((one) => dealShown(team, one)), salesforce_users: [], partial_results_only: false, has_join: false, disable_eu_prospecting: false, partial_results_limit: 10_000, pagination, num_fetch_result: null } }
  }
  function makeDeal(call: AppCall, team: Team): Answer {
    noQuery(call)
    const body = bodyOf(call, DEAL)
    if (textOf(body.name) === null) throw bad('Name is required')
    const olivia = team.users[0]!.id
    const one: Deal = { id: fresh('deal'), name: '', owner: olivia, account: null, amount: null, stage: team.dealStages[0]!.id, close: null, made: at(), changed: at(), creator: olivia }
    writesDeal(team, one, body)
    team.deals.push(one)
    return { status: 200, body: { opportunity: dealShown(team, one, true) } }
  }
  const dealOf = (team: Team, id: string): Deal => {
    if (!ID.test(id)) throw bad('Parameters misconfigured. opportunity_id is not a valid ID')
    const found = team.deals.find((one) => one.id === id)
    if (found) return found
    throw teams.some((some) => some.deals.some((one) => one.id === id)) ? bad('You are not authorized to view this page.') : new No(404, { status: 404, error: 'Not Found' })
  }

  // ── Sequences ──────────────────────────────────────────────────

  function findSequences(call: AppCall, team: Team): Answer {
    if (team.plan === 'free') throw onlyPaid()
    const query = queryOf(call, [], ['q_name', 'page', 'per_page'])
    const all = team.sequences.filter((one) => plainText(one.name).includes(plainText(query.one('q_name') ?? '')))
    const { shown, pagination } = pageOf(call, all, query.one('page'), query.one('per_page'), 25)
    const rate = (one: Sequence, what: string): number => (one.numbers.unique_delivered ? (one.numbers[what] ?? 0) / one.numbers.unique_delivered : 0)
    const NUMBERS = ['unique_scheduled', 'unique_delivered', 'unique_bounced', 'unique_opened', 'unique_replied', 'unique_clicked', 'unique_unsubscribed']
    return { status: 200, body: { pagination, breadcrumbs: [], emailer_campaigns: shown.map((one) => ({ id: one.id, name: one.name, archived: one.isArchived, created_at: stamp(one.made), max_emails_per_day: null, user_id: one.owner, label_ids: [], active: one.isActive, last_used_at: null, num_steps: one.steps, ...Object.fromEntries(NUMBERS.map((name) => [name, one.numbers[name] ?? 0])), bounce_rate: rate(one, 'unique_bounced'), open_rate: rate(one, 'unique_opened'), click_rate: rate(one, 'unique_clicked'), reply_rate: rate(one, 'unique_replied'), opt_out_rate: rate(one, 'unique_unsubscribed'), loaded_stats: true, sharing_permission: { visibility: 'everyone', access_type: 'can_edit', object_type: 'EmailerCampaign', object_id: one.id, is_owner: one.owner === team.users[0]!.id, owner_id: one.owner, sharing_accesses: [] } })) } }
  }
  const sequenceOf = (team: Team, id: unknown): Sequence => { const found = team.sequences.find((one) => one.id === idIn(id)); if (!found) throw notAnId(id); return found }
  function addToSequence(call: AppCall, team: Team, id: string): Answer {
    const FLAGS = ['sequence_no_email', 'sequence_unverified_email', 'sequence_job_change', 'sequence_active_in_other_campaigns', 'sequence_finished_in_other_campaigns', 'sequence_same_company_in_same_campaign', 'contacts_without_ownership_permission', 'add_if_in_queue', 'contact_verification_skipped']
    const query = queryOf(call, ['contact_ids', 'label_names', 'send_email_from_email_account_id'], ['emailer_campaign_id', 'send_email_from_email_account_id', 'send_email_from_email_address', 'user_id', 'status', 'auto_unpause_at', ...FLAGS])
    const [ids, boxes] = [query.list('contact_ids'), [...query.list('send_email_from_email_account_id'), ...(query.one('send_email_from_email_account_id') === null ? [] : [query.one('send_email_from_email_account_id')!])]]
    if (query.one('emailer_campaign_id') !== id || boxes.length === 0) throw bad('Please specify a emailer_campaign_id and send_email_from_email_account_id.')
    if (ids.length === 0 && query.list('label_names').length === 0) throw bad('Please specify either contact_ids or label_names.')
    const sequence = sequenceOf(team, id)
    const from = boxes.map((one) => { const found = team.mailboxes.find((some) => some.id === idIn(one)); if (!found) throw notAnId(one); return found })
    const off = from.filter(({ isActive }) => !isActive)
    if (off.length > 0) throw bad(`These mailboxes are no longer active. ${off.map(({ email }) => email).join(', ')}`)
    const state = query.one('status') ?? 'active'
    if (!['active', 'paused'].includes(state) || (query.one('auto_unpause_at') !== null && state !== 'paused')) throw bad(`Parameters misconfigured. ${state} is not a valid status`)
    const flag = (name: string): boolean => query.one(name) === 'true'
    const [added, skipped]: [Contact[], Record<string, string>] = [[], {}]
    for (const one of ids) {
      const contact = team.contacts.find((some) => some.id === idIn(one) && !some.isGone)
      const others = contact?.statuses.filter((some) => some.sequence !== id) ?? []
      const why = !contact ? 'contact_not_found' : contact.isUnsubscribed ? 'contacts_unsubscribed' : contact.statuses.some((some) => some.sequence === id) ? 'contacts_already_exists_in_current_campaign' : contact.mail === null && !flag('sequence_no_email') ? 'contacts_without_email' : contact.mailState === 'unverified' && !flag('sequence_unverified_email') ? 'contacts_unverified_email'
        : others.some((some) => some.state === 'active') && !flag('sequence_active_in_other_campaigns') ? 'contacts_active_in_other_campaigns' : others.some((some) => some.state === 'finished') && !flag('sequence_finished_in_other_campaigns') ? 'contacts_finished_in_other_campaigns' : null
      if (why) { skipped[one] = why; continue }
      contact!.statuses.push({ sequence: id, state: sequence.isActive ? (state as 'active' | 'paused') : 'paused', from: query.one('send_email_from_email_address') ?? from[0]!.email, added: at(), why: sequence.isActive ? null : 'Sequence inactive', step: 1 })
      added.push(contact!)
    }
    return { status: 200, body: { contacts: added.map((one) => contactShown(team, one)), skipped_contact_ids: skipped, emailer_campaign: { id, name: sequence.name, archived: sequence.isArchived, created_at: stamp(sequence.made), user_id: sequence.owner, active: sequence.isActive, loaded_stats: true }, emailer_steps: [], emailer_touches: [], team: { id: team.id, sequences_finder_empty: false }, signals_hash: null } }
  }
  function takeOut(call: AppCall, team: Team): Answer {
    const query = queryOf(call, ['emailer_campaign_ids', 'contact_ids'], ['mode'])
    const [sequences, ids, mode] = [query.list('emailer_campaign_ids').map((one) => sequenceOf(team, one)), query.list('contact_ids').map(idIn), query.one('mode')]
    if (sequences.length === 0 || ids.length === 0 || !['mark_as_finished', 'remove', 'stop'].includes(mode ?? '')) throw bad('Parameters misconfigured. emailer_campaign_ids, contact_ids and mode are needed')
    const found = team.contacts.filter(({ id }) => ids.includes(id))
    for (const one of found) for (const { id } of sequences) {
      if (mode === 'remove') one.statuses = one.statuses.filter((some) => some.sequence !== id)
      else for (const some of one.statuses) if (some.sequence === id) [some.state, some.why] = mode === 'stop' ? ['paused', 'manually stopped'] : ['finished', null]
    }
    return { status: 200, body: { contacts: found.map((one) => contactShown(team, one)), emailer_campaigns: sequences.map(({ id, name }) => ({ id, name })) } }
  }

  // ── Tasks and calls ─────────────────────────────────────────────

  const timeIn = (value: unknown, field: string): number => { const said = typeof value === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(value) ? Date.parse(value) : Number.NaN; if (Number.isNaN(said)) throw bad(`Parameters misconfigured. ${field} is not a valid time`); return said }
  function makeTask(call: AppCall, team: Team): Answer {
    noQuery(call)
    const body = bodyOf(call, { user_id: 'text', contact_id: 'text', type: 'text', priority: 'text', status: 'text', due_at: 'text', title: 'text', note: 'text' })
    const gaps = ['user_id', 'contact_id', 'type', 'status', 'due_at'].filter((name) => textOf(body[name]) === null)
    if (gaps.length > 0) throw bad(`Missing required fields: ${gaps.join(', ')}`)
    if (!TASK_TYPES.includes(String(body.type))) throw bad(`Parameters misconfigured. ${body.type} is not a valid type`)
    if (!['scheduled', 'completed', 'skipped'].includes(String(body.status)) || (body.priority !== undefined && !['high', 'medium', 'low'].includes(String(body.priority)))) throw bad('Parameters misconfigured. status or priority is not valid')
    const contact = contactOf(team, String(body.contact_id))
    const one: Task = { id: fresh('task'), user: userIn(team, body.user_id), contact: contact.id, type: String(body.type), priority: String(body.priority ?? 'medium'), status: String(body.status), due: timeIn(body.due_at, 'due_at'), title: textOf(body.title) ?? `Reach out to ${contact.first} ${contact.last}`, note: textOf(body.note), made: at() }
    team.tasks.push(one)
    return { status: 200, body: { task: taskShown(one) } }
  }
  function findTasks(call: AppCall, team: Team): Answer {
    if (team.plan === 'free') throw onlyPaid()
    const query = queryOf(call, ['open_factor_names'], ['sort_by_field', 'page', 'per_page'])
    const by = query.one('sort_by_field')
    if (by !== null && !['task_due_at', 'task_priority'].includes(by)) throw bad('Invalid sort criteria', 422, { skip_alert_dialog: true })
    const { shown, pagination } = pageOf(call, team.tasks.toSorted((a, b) => b.due - a.due), query.one('page'), query.one('per_page'), 25)
    return { status: 200, body: { tasks: shown.map(taskShown), pagination } }
  }
  function makeCall(call: AppCall, team: Team): Answer {
    const query = queryOf(call, ['user_id'], ['logged', 'contact_id', 'account_id', 'to_number', 'from_number', 'status', 'start_time', 'end_time', 'duration', 'phone_call_purpose_id', 'phone_call_outcome_id', 'note'])
    const [status, user, contact, account] = [query.one('status'), query.list('user_id')[0], query.one('contact_id'), query.one('account_id')]
    if (status !== null && !CALL_STATES.includes(status)) throw bad(`Parameters misconfigured. ${status} is not a valid status`)
    const start = query.one('start_time') === null ? at() : timeIn(query.one('start_time'), 'start_time')
    const [duration, end] = [query.one('duration') === null ? null : Number(query.one('duration')), query.one('end_time') === null ? null : timeIn(query.one('end_time'), 'end_time')]
    if (duration !== null && !Number.isInteger(duration)) throw bad('Parameters misconfigured. duration is not a valid number')
    const one: Call = { id: fresh('call'), user: user === undefined ? team.users[0]!.id : userIn(team, user), contact: contact === null ? null : contactOf(team, contact).id, account: account === null ? null : accountIn(team, account).id, to: query.one('to_number'), from: query.one('from_number'), status, start, end: end ?? start + (duration ?? 0) * 1_000, duration, note: query.one('note'), purpose: query.one('phone_call_purpose_id'), outcome: query.one('phone_call_outcome_id'), isLogged: query.one('logged') === 'true', made: at() }
    team.calls.push(one)
    return { status: 200, body: { phone_call: callShown(one) } }
  }
  function findCalls(call: AppCall, team: Team): Answer {
    const query = queryOf(call, ['user_ids', 'contact_label_ids', 'phone_call_purpose_ids', 'phone_call_outcome_ids'], ['date_range[min]', 'date_range[max]', 'duration[min]', 'duration[max]', 'inbound', 'q_keywords', 'page', 'per_page'])
    const [from, to, users] = [query.one('date_range[min]'), query.one('date_range[max]'), query.list('user_ids').map(idIn)]
    for (const one of [from, to]) if (one !== null && !/^\d{4}-\d{2}-\d{2}$/.test(one)) throw bad(`Parameters misconfigured. ${one} is not a valid date`)
    const all = team.calls.filter((one) => { const day = stamp(one.start).slice(0, 10); return (from === null || day >= from) && (to === null || day <= to) && (users.length === 0 || users.includes(one.user)) }).toSorted((a, b) => b.start - a.start)
    const { shown, pagination } = pageOf(call, all, query.one('page'), query.one('per_page'), 25)
    return { status: 200, body: { pagination, breadcrumbs: [], phone_calls: shown.map(callShown) } }
  }

  // ── What there is, and which way ──────────────────────────────────

  function profile(call: AppCall, team: Team): Answer {
    const query = queryOf(call, [], ['include_credit_usage'])
    const { mail, mobile, export: exports, ai } = team.credits
    const one = team.users[0]!
    return { status: 200, body: { id: one.id, team_id: team.id, first_name: one.first, last_name: one.last, title: 'Sales', email: one.email, ...(query.one('include_credit_usage') === 'true' && { num_credits_remaining: left(mail), effective_num_lead_credits: mail.limit, num_lead_credits_used: mail.used, effective_num_direct_dial_credits: mobile.limit, num_direct_dial_credits_used: mobile.used, effective_num_export_credits: exports.limit, num_export_credits_used: exports.used, effective_num_ai_credits: ai.limit, num_ai_credits_used: ai.used, total_unified_credits_used: mail.used }) } }
  }
  function creditsOf(call: AppCall, team: Team): Answer {
    noQuery(call)
    const said = (one: Credits) => ({ limit: one.limit, consumed: one.used, left_over: left(one) })
    const { mail, mobile, export: exports, ai } = team.credits
    const start = new Date(Date.UTC(now().getUTCFullYear(), now().getUTCMonth(), 1))
    return { status: 200, body: { credit_usage_stats: { lead_credit: said(mail), direct_dial_credit: said(mobile), export_credit: said(exports), conversation_credit: { limit: 0, consumed: 0, left_over: 0 }, ai_credit: said(ai), power_up_credit: { limit: 1_000, consumed: 40, left_over: 960 }, dialer: { limit: 500, consumed: 12, left_over: 488 } }, current_credit_cycle: { start_date: stamp(start.getTime()), end_date: stamp(Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + 1, 1)) } } }
  }
  function users(call: AppCall, team: Team): Answer {
    if (team.plan === 'free') throw onlyPaid()
    const query = queryOf(call, [], ['page', 'per_page'])
    const { shown, pagination } = pageOf(call, team.users, query.one('page'), query.one('per_page'), 25)
    return { status: 200, body: { pagination: { ...pagination, page: String(pagination.page), per_page: String(pagination.per_page) }, users: shown.map((one) => ({ id: one.id, team_id: team.id, first_name: one.first, last_name: one.last, title: null, email: one.email, created_at: '2026-01-01T09:00:00.000Z', deleted: one.isGone === true, name: `${one.first} ${one.last}` })) } }
  }
  const stagesShown = (team: Team, all: readonly Stage[]) => all.map(({ id, name, order }) => ({ id, team_id: team.id, display_name: name, name, display_order: order, category: null, is_meeting_set: null }))

  type Way = [method: string, pattern: RegExp, path: PathName, run: (call: AppCall, team: Team, id: string) => Answer]
  const WAYS: readonly Way[] = [
    ['GET', /^\/users\/api_profile$/, 'me', profile],
    ['GET', /^\/users\/search$/, 'users', users],
    ['POST', /^\/mixed_people\/api_search$/, 'findPeople', findPeople],
    ['POST', /^\/mixed_companies\/search$/, 'findCompanies', findCompanies],
    ['POST', /^\/people\/match$/, 'match', match],
    ['POST', /^\/people\/bulk_match$/, 'matchMany', matchMany],
    ['GET', /^\/webhook_result\/([^/]+)$/, 'phones', (call, team, id) => { noQuery(call); return phonesOf(team, id) }],
    ['GET', /^\/organizations\/enrich$/, 'enrichCompany', enrichCompany],
    ['POST', /^\/contacts\/search$/, 'findContacts', findContacts],
    ['POST', /^\/contacts$/, 'makeContact', makeContact],
    ['GET', /^\/contacts\/([^/]+)$/, 'contact', (call, team, id) => { noQuery(call); const one = contactOf(team, id); if (one.isGone) throw bad('This contact has been deleted.'); return { status: 200, body: { contact: contactShown(team, one) } } }],
    ['PATCH', /^\/contacts\/([^/]+)$/, 'changeContact', changeContact],
    ['GET', /^\/contact_stages$/, 'contactStages', (call, team) => { noQuery(call); return { status: 200, body: { contact_stages: stagesShown(team, team.contactStages) } } }],
    ['POST', /^\/accounts\/search$/, 'findAccounts', findAccounts],
    ['POST', /^\/accounts$/, 'makeAccount', makeAccount],
    ['GET', /^\/accounts\/([^/]+)$/, 'account', (call, team, id) => { noQuery(call); return { status: 200, body: { account: accountInFull(team, accountIn(team, id)) } } }],
    ['PATCH', /^\/accounts\/([^/]+)$/, 'changeAccount', (call, team, id) => { noQuery(call); const body = bodyOf(call, ACCOUNT); const one = accountIn(team, id); writesAccount(team, one, body); return { status: 200, body: { account: accountShown(team, one), labels: [] } } }],
    ['GET', /^\/account_stages$/, 'accountStages', (call, team) => { noQuery(call); return { status: 200, body: { account_stages: stagesShown(team, team.accountStages) } } }],
    ['GET', /^\/opportunities\/search$/, 'findDeals', findDeals],
    ['POST', /^\/opportunities$/, 'makeDeal', makeDeal],
    ['GET', /^\/opportunities\/([^/]+)$/, 'deal', (call, team, id) => { noQuery(call); return { status: 200, body: { opportunity: dealShown(team, dealOf(team, id)) } } }],
    ['PATCH', /^\/opportunities\/([^/]+)$/, 'changeDeal', (call, team, id) => { noQuery(call); const body = bodyOf(call, DEAL); const one = dealOf(team, id); writesDeal(team, one, body); return { status: 200, body: { opportunity: dealShown(team, one, true) } } }],
    ['GET', /^\/opportunity_stages$/, 'dealStages', (call, team) => { noQuery(call); return { status: 200, body: { opportunity_stages: team.dealStages.map((one) => ({ id: one.id, team_id: team.id, name: one.name, display_order: one.order, forecast_category_cd: 'Pipeline', is_won: one.isWon, is_closed: one.isClosed, probability: one.probability, description: null, opportunity_pipeline_id: one.pipeline, type: one.isClosed ? 'Closed' : 'Open' })) } } }],
    ['POST', /^\/emailer_campaigns\/search$/, 'findSequences', findSequences],
    ['POST', /^\/emailer_campaigns\/remove_or_stop_contact_ids$/, 'takeOut', takeOut],
    ['POST', /^\/emailer_campaigns\/([^/]+)\/add_contact_ids$/, 'addToSequence', addToSequence],
    ['GET', /^\/email_accounts$/, 'mailboxes', (call, team) => { noQuery(call); return { status: 200, body: { email_accounts: team.mailboxes.map((one) => ({ aliases: [one.email], id: one.id, user_id: one.user, email: one.email, type: 'gmail', active: one.isActive, default: true, provider_display_name: 'Gmail', revoked_at: null, inactive_reason: one.isActive ? null : 'revoked' })) } } }],
    ['GET', /^\/labels$/, 'labels', (call, team) => { noQuery(call); return { status: 200, body: team.labels.map((one) => ({ _id: one.id, id: one.id, key: one.id, name: one.name, modality: one.modality, cached_count: 0, team_id: team.id })) } }],
    ['POST', /^\/tasks$/, 'makeTask', makeTask],
    ['POST', /^\/tasks\/search$/, 'findTasks', findTasks],
    ['POST', /^\/phone_calls$/, 'makeCall', makeCall],
    ['GET', /^\/phone_calls\/search$/, 'findCalls', findCalls],
    ['POST', /^\/usage_stats\/credit_usage_stats$/, 'credits', creditsOf],
  ]

  function answer(call: AppCall): Answer {
    if (!call.path.startsWith('/api/v1/')) return { status: 404, body: { error: 'Not Found', status: 404 } }
    const said = call.headers['x-api-key']
    // a key in the address or in the body was taken long ago, and is not any more
    if (said === undefined || said === '') throw keyMissing()
    const key = keys.get(said)
    if (!key || key.isEnded) throw keyWrong()
    const path = call.path.slice('/api/v1'.length)
    const ways = WAYS.flatMap(([method, pattern, name, run]) => { const found = pattern.exec(path); return found ? [{ method, name, run, id: found[1] ?? '' }] : [] })
    const way = ways.find(({ method }) => method === call.method)
    if (!way) throw new No(404, { status: 404, error: 'Not Found' })
    if ((key.paths !== null && (ONLY_MASTER.includes(way.name) || !key.paths.includes(APOLLO_PATHS[way.name])))) throw denied(APOLLO_PATHS[way.name])
    if (isCrowded > 0) { isCrowded--; throw crowded() }
    const most = key.team.plan === 'paid' && ['match', 'matchMany', 'enrichCompany'].includes(way.name) ? MANY_PER_MINUTE : PER_MINUTE[key.team.plan]
    const wait = limits.take(`apollo/${key.team.key}/${way.name}`, most, most / 60)
    if (wait !== null) throw tooMany('minute', wait)
    return way.run(call, key.team, way.id)
  }
  const refused = (error: No): Answer => ({ status: error.status, headers: { ...error.headers }, body: error.body })
  const named = (input: Input): Team => { const key = textIn(input, 'team', 'fabrikam'); const team = teams.find((one) => one.key === key); if (!team) throw new BadCommand('team is fabrikam or globex'); return team }

  reset()
  return {
    name: 'apollo',
    label: 'Apollo: people, companies, deals, sequences, and the credits that they cost',
    hosts: [HOST],
    handle(call) {
      try {
        return answer(call)
      } catch (error) {
        if (error instanceof No) return refused(error)
        throw error
      }
    },
    failure(kind, call, retryAfter) {
      if (kind === 'limit_429') return refused(tooMany('minute', retryAfter))
      if (kind === 'error_500') return refused(new No(500, { error: 'Internal Server Error', status: 500 }))
      const key = keys.get(call.headers['x-api-key'] ?? '')
      if (key) key.isEnded = true
      return refused(keyWrong())
    },
    state: () => teams.map((team) => {
      const [user, stage] = [(id: string | null) => team.users.find((one) => one.id === id)?.key ?? null, (all: readonly Stage[], id: string) => all.find((one) => one.id === id)!.name]
      return {
        team: team.key, credits: { left: left(team.credits.mail), used: team.credits.mail.used }, paid: [...team.paid],
        accounts: team.accounts.map((one) => ({ id: one.id, name: one.name, domain: one.domain, owner: user(one.owner), stage: stage(team.accountStages, one.stage), phone: one.phone, address: one.address, made: stamp(one.made) })),
        contacts: team.contacts.filter(({ isGone }) => !isGone).map((one) => ({ id: one.id, first: one.first, last: one.last, title: one.title, mail: one.mail, company: one.company, account: team.accounts.find(({ id }) => id === one.account)?.name ?? null, stage: stage(team.contactStages, one.stage), owner: user(one.owner), phones: one.phones, lists: one.labels.map((id) => team.labels.find((label) => label.id === id)!.name), address: one.address, sequences: one.statuses.map((some) => ({ sequence: team.sequences.find(({ id }) => id === some.sequence)!.name, state: some.state, from: some.from })), made: stamp(one.made) })),
        deals: team.deals.map((one) => ({ id: one.id, name: one.name, amount: one.amount, account: team.accounts.find(({ id }) => id === one.account)?.name ?? null, owner: user(one.owner), stage: stage(team.dealStages, one.stage), close: one.close, made: stamp(one.made) })),
        tasks: team.tasks.map((one) => ({ id: one.id, title: one.title, type: one.type, priority: one.priority, status: one.status, due: stamp(one.due), user: user(one.user), contact: one.contact, note: one.note })),
        calls: team.calls.map((one) => ({ id: one.id, user: user(one.user), contact: one.contact, account: one.account, status: one.status, start: stamp(one.start), end: stamp(one.end), duration: one.duration, note: one.note, to: one.to, from: one.from, isLogged: one.isLogged })),
      }
    }),
    signIns: () => ({ api: `${around.at(HOST)}/api/v1`, keys: Object.fromEntries([...keys.values()].filter(({ isEnded }) => !isEnded).map(({ value, team, paths }) => [paths === null ? team.key : `${team.key}, held to ${paths.length} paths`, value])) }),
    guide: {
      follows: ['authentication', 'status-codes', 'error-codes', 'rate-limits', 'people-api-search', 'people-enrichment', 'bulk-people-enrichment', 'poll-webhook-result', 'organization-search', 'organization-enrichment', 'create-a-contact', 'update-a-contact', 'view-a-contact', 'search-for-contacts', 'list-contact-stages', 'create-an-account', 'update-an-account', 'view-an-account', 'search-for-accounts', 'list-account-stages', 'create-deal', 'update-deal', 'view-deal', 'list-all-deals', 'list-deal-stages', 'search-for-sequences', 'add-contacts-to-sequence', 'update-contact-status-sequence', 'get-a-list-of-email-accounts', 'get-a-list-of-all-lists', 'create-a-task', 'search-tasks', 'create-call-records', 'search-for-calls', 'get-a-list-of-users', 'get-current-user-profile', 'view-credit-usage-stats'].map((page) => `${DOCS}/reference/${page}`),
      read: '2026-12-30',
      notPlayed: ['the sign-in for partners (OAuth)', 'waterfall enrichment, and phones of many people at once', 'results that Apollo sends to a webhook', 'fields that a company has added', 'mails that a sequence sends', 'news, jobs, notes, conversations and the assistant', 'the limits of an hour and of a day'],
      refusals: [
        { what: 'No key, or one that is not right', answer: '401 AUTH.AUTHENTICATION.CREDENTIALS_MISSING, API_KEY_INVALID', document: `${DOCS}/reference/authentication` },
        { what: 'A key that is held to other addresses of the interface, and calls without a master key', answer: '403 AUTH.AUTHORIZATION.ENDPOINT_ACCESS_DENIED', document: `${DOCS}/docs/create-api-key` },
        { what: 'What only paid plans have', answer: '403 { message: "This endpoint is only available to Apollo users on paid plans." }', document: `${DOCS}/reference/search-for-contacts` },
        { what: 'A number that is not one', answer: '422 "Parameters misconfigured. … is not a valid ID"', document: `${DOCS}/reference/update-a-contact` },
        { what: 'More than ten people in one request', answer: '400 RECORD_LIMIT_EXCEEDED', document: `${DOCS}/reference/bulk-people-enrichment` },
        { what: 'More credits than there are', answer: '422 "Insufficient credits. Please upgrade your plan."', document: `${DOCS}/reference/get-conversations-info` },
        { what: 'Phones without a place for the answer', answer: '400 SEARCH.VALIDATION.WEBHOOK_URL_REQUIRED', document: `${DOCS}/reference/error-codes` },
        { what: 'A result that is not ready', answer: '404 WEBHOOK_RESULT.NOT_FOUND.RESULT_PENDING, with "retry_after_seconds"', document: `${DOCS}/reference/poll-webhook-result` },
        { what: 'Someone who cannot be in a sequence', answer: '200, and "skipped_contact_ids" says why', document: `${DOCS}/reference/add-contacts-to-sequence` },
        { what: 'A mailbox that is not connected any more', answer: '422 "These mailboxes are no longer active. …"', document: `${DOCS}/reference/add-contacts-to-sequence` },
        { what: 'More than 100 on a page, or a page behind the 50,000th', answer: '422 "Per page not supported", "Invalid parameter passed in. …"', document: `${DOCS}/reference/list-all-deals` },
        { what: 'More calls than the plan has in a minute', answer: '429 USAGE.RATE_LIMIT.API_RATE_LIMIT_EXCEEDED with Retry-After', document: `${DOCS}/reference/rate-limits` },
        { what: 'Apollo itself is too busy', answer: '429 USAGE.RATE_LIMIT.PLATFORM_RATE_LIMIT without Retry-After', document: `${DOCS}/reference/rate-limits` },
      ],
    },
    commands: {
      make_key: {
        takes: '{ "paths": ["api/v1/contacts/search"], "team"? } a key that is held to these addresses of the interface. Without paths, a master key',
        run(input: Input) {
          onlyFields(input, 'paths', 'team')
          const { paths = null } = input as { paths?: string[] | null }
          if (paths !== null && (!Array.isArray(paths) || paths.some((one) => !(Object.values(APOLLO_PATHS) as unknown[]).includes(one)))) throw new BadCommand(`paths are some of ${Object.values(APOLLO_PATHS).join(', ')}`)
          const value = createHash('sha256').update(`apollo/key/${keys.size}`).digest('base64url').replace(/[-_]/g, 'x').slice(0, 22)
          keys.set(value, { value, team: named(input), paths, isEnded: false })
          return { key: value }
        },
      },
      credits: {
        takes: '{ "left": 4, "team"? } so many credits are left',
        run(input: Input) {
          onlyFields(input, 'left', 'team')
          if (!Number.isInteger(input.left) || (input.left as number) < 0) throw new BadCommand('left is a whole number')
          const { mail } = named(input).credits
          mail.used = Math.max(0, mail.limit - (input.left as number))
          mail.limit = mail.used + (input.left as number)
        },
      },
      plan: { takes: '{ "plan": "free" | "paid", "team"? }', run(input: Input) { onlyFields(input, 'plan', 'team'); if (input.plan !== 'free' && input.plan !== 'paid') throw new BadCommand('plan is free or paid'); named(input).plan = input.plan } },
      crowded: { takes: '{ "calls": 2 } the next calls are refused because Apollo itself has too much to do', run(input: Input) { onlyFields(input, 'calls'); if (!Number.isInteger(input.calls)) throw new BadCommand('calls is a whole number'); isCrowded = input.calls as number } },
      phones_after: { takes: '{ "seconds": 5 } so long Apollo looks for a phone', run(input: Input) { onlyFields(input, 'seconds'); if (!Number.isInteger(input.seconds)) throw new BadCommand('seconds is a whole number'); phonesAfter = (input.seconds as number) * 1_000 } },
      half_an_answer: { takes: '{ "people"?: 3, "credits"?: false } the next answers about many people have only so many of them, or do not say what they have cost. Without both, all of it', run(input: Input) { onlyFields(input, 'people', 'credits'); mostMatches = (input.people as number | undefined) ?? Infinity; saysCredits = input.credits !== false } },
      contact_deleted: {
        takes: '{ "contact": "66e3…" } somebody has deleted it in Apollo',
        run(input: Input) {
          onlyFields(input, 'contact')
          const found = teams.flatMap(({ contacts }) => contacts).find(({ id }) => id === input.contact)
          if (!found) throw new BadCommand('there is no such contact')
          found.isGone = true
        },
      },
      deal_moved: {
        takes: '{ "deal": "66e0…", "stage": "Closed Won" } somebody has moved it in Apollo',
        run(input: Input) {
          onlyFields(input, 'deal', 'stage')
          const team = teams.find(({ deals }) => deals.some(({ id }) => id === input.deal))
          const stage = team?.dealStages.find(({ name }) => name === input.stage)
          if (!team || !stage) throw new BadCommand('there is no such deal or no such stage')
          Object.assign(team.deals.find(({ id }) => id === input.deal)!, { stage: stage.id, changed: at() })
        },
      },
      contact_made: {
        takes: '{ "name": "Ada Sample", "email"? } somebody has saved a person in Apollo',
        run(input: Input) {
          onlyFields(input, 'name', 'email')
          const [first, ...last] = textIn(input, 'name').split(' ')
          const [team] = teams
          const olivia = team!.users[0]!.id
          const one: Contact = { id: fresh('contact'), first: first!, last: last.join(' '), title: null, mail: typeof input.email === 'string' ? input.email : null, mailState: null, company: null, organization: null, account: null, person: null, stage: team!.contactStages[0]!.id, owner: olivia, creator: olivia, address: null, phones: [], labels: [], made: at(), changed: at(), isUnsubscribed: false, statuses: [], isGone: false, source: 'ui_form' }
          team!.contacts.push(one)
          return { contact: one.id }
        },
      },
    },
    reset,
  }
}
