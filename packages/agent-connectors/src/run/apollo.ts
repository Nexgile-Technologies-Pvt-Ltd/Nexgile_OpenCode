/**
 * Apollo: people and companies, what a team has saved of them, deals, sequences, tasks, calls. https://docs.apollo.io/reference/openapi-specification
 *
 * To learn more about somebody costs credits, and Apollo can take them again for the same person. So what was paid for is written down as soon as it is
 * there, and how many credits were used before each question. When an answer is lost, that number says whether Apollo took them.
 */
import { BadInput, NotDone, NotReady, NotYet } from '../calls/fill.ts'
import { isObject, type Json, type JsonObject } from '../json.ts'
import type { LeftOut } from '@nexgile/agent-spec/shown-before'
import { type ChoicesOf, eachOnce, folded, meant, nameOrNumber } from './choices.ts'
import { attemptAt, CLOCKS_MS, isText, isTooEarly } from './common.ts'
import type { AppFunctions, AskedAnswer, FunctionParts, PrepareParts } from './index.ts'
import type { AppShows, ShownPart } from './shown.ts'

type Ask = FunctionParts['ask']
type AskToRead = PrepareParts['ask']
const [MINUTE, PER_PAGE, MOST_AT_ONCE] = [60_000, 100, 10]
/** A question that Apollo wants as a POST. It changes nothing and costs nothing. */
const READS = { prepares: true, mayRepeat: true } as const

/** An answer that holds what was asked for. Half an answer must not become "nobody" or "nothing". */
function said<Answer>({ value }: { value?: Json }, isWhole: (answer: Answer) => boolean = () => true): Answer {
  if (!isObject(value) || !isWhole(value as Answer)) throw new TypeError('Apollo gave half an answer.')
  return value as Answer
}
const textOf = (value: unknown): string | null => (typeof value === 'string' && value.trim() !== '' ? value.trim() : null)
const wholeNumber = (value: unknown): number | null => (typeof value === 'number' && Number.isInteger(value) ? value : null)
/** Apollo writes some of its times with "+00:00" and some with "Z". */
const timeOf = (value: unknown): string | null => { const ms = typeof value === 'string' ? Date.parse(value) : Number.NaN; return Number.isNaN(ms) ? null : new Date(ms).toISOString() }
const timeIn = (value: unknown): string => { const time = timeOf(value); if (time === null) throw new TypeError('Apollo gave half an answer.'); return time }
const onlyTexts = (all: unknown): string[] => (Array.isArray(all) ? all.filter((one): one is string => typeof one === 'string' && one !== '') : [])
const listIn = (value: Json | undefined): Json[] | undefined => (Array.isArray(value) && value.length > 0 ? value : undefined)

/** What stands behind "?", each value behind the name that Apollo has for it. What is not given does not stand there. */
function behind(given: Record<string, Json | undefined>): { query: Record<string, string>; values: JsonObject } {
  const there = Object.entries(given)
  return { query: Object.fromEntries(there.map(([name], index) => [name, `\${input.v${index}}`])), values: bodyOf(Object.fromEntries(there.map(([, value], index) => [`v${index}`, value]))) }
}
const bodyOf = (given: Record<string, Json | undefined>): JsonObject => Object.fromEntries(Object.entries(given).filter((one): one is [string, Json] => one[1] !== undefined))

interface Pages { pagination?: { page?: number | string; total_pages?: number; total_entries?: number }; total_entries?: number }
/** Page after page, until there are enough or `isOver` says that no entry after this one counts. Each entry comes once, also when the list has moved meanwhile. */
async function listed<Entry extends { id?: string }>(asked: (page: number) => Promise<AskedAnswer>, list: string, most: number, isOver: (one: Entry) => boolean = () => false): Promise<{ all: Entry[]; more: boolean }> {
  const all = new Map<string, Entry>()
  for (let page = 1; ; page++) {
    const answer = said<Pages & Record<string, Entry[]>>(await asked(page), (one) => Array.isArray(one[list]))
    const entries = answer[list]!
    for (const one of entries) {
      if (!isText(one.id)) throw new TypeError('Apollo gave half an answer.')
      if (isOver(one)) return { all: [...all.values()], more: false }
      if (all.size === most && !all.has(one.id)) return { all: [...all.values()], more: true }
      all.set(one.id, one)
    }
    const inAll = answer.pagination?.total_pages ?? Math.ceil((answer.total_entries ?? 0) / PER_PAGE)
    // "display limit of 50,000 records"
    if (entries.length === 0 || page >= inAll || page * PER_PAGE >= 50_000) return { all: [...all.values()], more: page < inAll && entries.length > 0 }
  }
}

// ── What the team has set up ─────────────────────────────────────────────

const TOLD = new WeakMap<AskToRead, Map<string, Promise<unknown>>>()
/** What the team has set up is asked for once in an action, however often it is needed there. */
function once<Told>(ask: AskToRead, what: string, read: () => Promise<Told>): Promise<Told> {
  const told = TOLD.get(ask) ?? new Map<string, Promise<unknown>>()
  if (!told.has(what)) TOLD.set(ask, told.set(what, read()))
  return told.get(what) as Promise<Told>
}

interface Named { id: string; name: string }
const STAGES = { people: ['/contact_stages', 'contact_stages'], companies: ['/account_stages', 'account_stages'], deals: ['/opportunity_stages', 'opportunity_stages'] } as const
const stagesOf = (ask: AskToRead, kind: keyof typeof STAGES): Promise<Named[]> => once(ask, kind, async () => {
  const [path, list] = STAGES[kind]
  return said<Record<string, Array<{ id: string; name?: string; display_name?: string }>>>(await ask({ method: 'GET', path }, {}), (answer) => Array.isArray(answer[list]))[list]!.map(({ id, name, display_name: shown }) => ({ id, name: shown ?? name ?? '' }))
})
const stageNamed = async (ask: AskToRead, kind: keyof typeof STAGES, value: Json | undefined): Promise<string | undefined> => (isText(value) ? meant(await stagesOf(ask, kind), value, 'stages', 'Apollo').id : undefined)

interface User { id: string; name: string; email?: string; deleted?: boolean }
const usersOf = (ask: AskToRead): Promise<User[]> => once(ask, 'users', async () =>
  (await listed<{ id: string; first_name?: string; last_name?: string; name?: string; email?: string; deleted?: boolean }>((page) => ask({ method: 'GET', path: '/users/search', query: { page: '${input.page}', per_page: PER_PAGE } }, { page }), 'users', 5_000)).all
    .map(({ id, name, first_name: first, last_name: last, email, deleted }) => ({ id, name: textOf(name) ?? [first, last].filter(textOf).join(' '), ...(email !== undefined && { email }), ...(deleted === true && { deleted }) })))
/** A colleague by the mail address, the name or the number. Whoever has left can look after nothing new. */
async function userNamed(ask: AskToRead, value: Json | undefined): Promise<string | undefined> {
  if (!isText(value)) return undefined
  const all = (await usersOf(ask)).filter(({ deleted }) => deleted !== true)
  const byMail = all.filter(({ email }) => email?.toLowerCase() === value.trim().toLowerCase())
  return byMail.length === 1 ? byMail[0]!.id : meant(all, value, 'colleagues', 'Apollo').id
}
/** The names behind the numbers in records. They are asked for once, and only when there is a record. */
interface Names { stage(id: unknown): string | null; owner(id: unknown): JsonObject | null }
async function namesFor(ask: AskToRead, kind: keyof typeof STAGES, records: readonly unknown[]): Promise<Names> {
  const [stages, users] = records.length === 0 ? [[], []] : [await stagesOf(ask, kind), await usersOf(ask)]
  return { stage: (id) => stages.find((one) => one.id === id)?.name ?? null, owner: ownerIn(users) }
}
const ownerIn = (users: readonly User[]) => (id: unknown): JsonObject | null => {
  const one = users.find((user) => user.id === id)
  return one ? { name: one.name, ...(one.email !== undefined && { mail: one.email }) } : null
}
interface Label { id: string; name: string; modality?: string }
async function labelsOf(ask: AskToRead, modality: 'contacts' | 'accounts'): Promise<Label[]> {
  const { value } = await ask({ method: 'GET', path: '/labels' }, {})
  if (!Array.isArray(value)) throw new TypeError('Apollo gave half an answer.')
  return (value as unknown as Label[]).filter((one) => one.modality === modality)
}

// ── What people look like ────────────────────────────────────────────────

const MAIL_STATES: Readonly<Record<string, string>> = { verified: 'verified', unverified: 'unverified', 'likely to engage': 'likely', unavailable: 'unavailable' }
const mailState = (value: unknown): string => MAIL_STATES[String(value ?? '').toLowerCase()] ?? 'unknown'

interface Organization {
  id?: string
  name?: string
  primary_domain?: string
  website_url?: string
  linkedin_url?: string
  industry?: string
  keywords?: string[]
  estimated_num_employees?: number
  founded_year?: number
  short_description?: string
  annual_revenue_printed?: string
  num_suborganizations?: number
  technology_names?: string[]
  phone?: string
  primary_phone?: { number?: string }
  raw_address?: string
  street_address?: string
  postal_code?: string
  city?: string
  state?: string
  country?: string
  account_id?: string
}
const phoneOf = (one: Organization): string | null => textOf(one.primary_phone?.number) ?? textOf(one.phone)
function shortCompany(one: Organization | null | undefined): JsonObject | null {
  if (!one || !isText(one.id) || !isText(one.name)) return null
  return { company: one.id, name: one.name, domain: textOf(one.primary_domain), industry: textOf(one.industry), employees: wholeNumber(one.estimated_num_employees), address: textOf(one.raw_address), phone: phoneOf(one) }
}
/** All that Apollo knows about a company. */
const companyFrom = (one: Organization): JsonObject => ({
  website: textOf(one.website_url), about: textOf(one.short_description), industry: textOf(one.industry), keywords: onlyTexts(one.keywords), employees: wholeNumber(one.estimated_num_employees), foundedIn: wholeNumber(one.founded_year), revenue: textOf(one.annual_revenue_printed), companiesBelow: wholeNumber(one.num_suborganizations),
  phone: phoneOf(one), address: textOf(one.raw_address), street: textOf(one.street_address), postalCode: textOf(one.postal_code), town: textOf(one.city), state: textOf(one.state), country: textOf(one.country), linkedin: textOf(one.linkedin_url), technologies: onlyTexts(one.technology_names),
})

interface Person {
  id?: string
  first_name?: string
  last_name?: string
  name?: string
  title?: string
  seniority?: string
  departments?: string[]
  email?: string
  email_status?: string
  linkedin_url?: string
  city?: string
  state?: string
  country?: string
  match_confidence?: string
  contact_id?: string
  organization?: Organization
  employment_history?: Array<{ organization_name?: string; title?: string; start_date?: string; end_date?: string; current?: boolean }>
}
const SURENESS = ['high', 'medium', 'low']
function personFrom(one: Person): JsonObject {
  if (!isText(one.id) || !isText(one.name)) throw new TypeError('Apollo gave half an answer.')
  return {
    person: one.id, name: one.name, firstName: textOf(one.first_name), lastName: textOf(one.last_name), title: textOf(one.title), level: textOf(one.seniority), departments: onlyTexts(one.departments), mail: textOf(one.email), mailState: mailState(one.email_status), linkedin: textOf(one.linkedin_url),
    town: textOf(one.city), state: textOf(one.state), country: textOf(one.country), ...(SURENESS.includes(one.match_confidence ?? '') && { sureness: one.match_confidence! }), contact: textOf(one.contact_id), company: shortCompany(one.organization),
    jobs: (one.employment_history ?? []).map((job) => ({ company: textOf(job.organization_name), title: textOf(job.title), from: textOf(job.start_date), to: job.current === true ? null : textOf(job.end_date) })),
  }
}

interface Contact {
  id: string
  person_id?: string
  name?: string
  first_name?: string
  last_name?: string
  title?: string
  email?: string
  email_status?: string
  email_unsubscribed?: boolean
  organization_name?: string
  account_id?: string
  phone_numbers?: Array<{ raw_number?: string; sanitized_number?: string; type?: string }>
  contact_stage_id?: string
  owner_id?: string
  present_raw_address?: string
  linkedin_url?: string
  label_ids?: string[]
  contact_campaign_statuses?: Array<{ emailer_campaign_id?: string; status?: string; send_email_from_email_address?: string; added_at?: string }>
  created_at?: string
  updated_at?: string
}
const nameOf = (one: Contact): string => textOf(one.name) ?? ([one.first_name, one.last_name].filter(textOf).join(' ') || (textOf(one.email) ?? 'Without a name'))
const contactFrom = (one: Contact, names: Names): JsonObject => ({
  contact: one.id, person: textOf(one.person_id), name: nameOf(one), firstName: textOf(one.first_name), lastName: textOf(one.last_name), title: textOf(one.title), mail: textOf(one.email), mailState: mailState(one.email_status), wantsNoMail: one.email_unsubscribed === true,
  company: textOf(one.organization_name), account: textOf(one.account_id), phones: (one.phone_numbers ?? []).flatMap(({ raw_number: raw, sanitized_number: clean, type }) => { const number = textOf(clean) ?? textOf(raw); return number === null ? [] : [{ kind: textOf(type), number }] }),
  stage: names.stage(one.contact_stage_id), owner: names.owner(one.owner_id), address: textOf(one.present_raw_address), linkedin: textOf(one.linkedin_url), madeAt: timeIn(one.created_at), changedAt: timeIn(one.updated_at ?? one.created_at),
})
const contactThere = async (ask: AskToRead, contact: Json): Promise<Contact> => said<{ contact: Contact }>(await ask({ method: 'GET', path: '/contacts/{contact}' }, { contact }), (answer) => isText(answer.contact?.id)).contact
/** The newest first. */
const contactsBy = (ask: Ask, given: Record<string, Json | undefined>, most: number, isOver?: (one: Contact) => boolean) =>
  listed<Contact>((page) => ask({ method: 'POST', path: '/contacts/search', body: '${input.body}' }, { body: bodyOf({ ...given, sort_by_field: 'contact_created_at', sort_ascending: false, per_page: PER_PAGE, page }) }, READS), 'contacts', most, isOver)

// ── What costs credits ───────────────────────────────────────────────────

/** Somebody or something that was paid for. `keys`: what it can be named by. Null: Apollo does not know it, and took nothing. */
interface Paid { keys: string[]; got: JsonObject | null; hasPhone?: boolean }
/** What a change that costs credits writes down. `open`: a question that is out, and how many credits were used before it. */
interface Bill { of: 'people' | 'companies' | 'pages'; paid: Paid[]; lost: string[][]; taken: number; open?: { keys: string[][]; used: number | null; at: string } }
const billIn = (known: JsonObject | null, of: Bill['of']): Bill => (known?.of === of ? (structuredClone(known) as unknown as Bill) : { of, paid: [], lost: [], taken: 0 })
const kept = (parts: Pick<FunctionParts, 'writeDown'>, bill: Bill): Promise<void> => parts.writeDown(bill as unknown as JsonObject, 'paid')

interface Use { limit?: number; consumed?: number; left_over?: number }
interface Uses { credit_usage_stats?: Record<string, Use>; current_credit_cycle?: { start_date?: string; end_date?: string } }
/** How many credits are used and left. Null: the key may not read it, so nobody can say it before. */
async function creditsNow(ask: AskToRead): Promise<{ used: number; left: number } | null> {
  const { status, value } = await ask({ method: 'POST', path: '/usage_stats/credit_usage_stats' }, {}, { ...READS, takes: [403] } as { takes: number[] })
  if (status === 403) return null
  const { consumed, left_over: left } = said<Uses>({ value }, (answer) => typeof answer.credit_usage_stats?.lead_credit?.consumed === 'number').credit_usage_stats!.lead_credit!
  return { used: consumed!, left: left ?? 0 }
}
const costsText = (credits: number): string => `${credits} credit${credits === 1 ? '' : 's'} at most`
/** Colleagues use credits too, and nobody has to say yes again because of ten of them. So a number that is large enough is told by its first digit. */
function leftText(left: number, needed: number): string {
  if (left < needed) return `${left}. Whoever comes after them is not asked for`
  const step = 10 ** Math.max(0, String(left).length - 1)
  return `At least ${Math.max(needed, Math.floor(left / step) * step)}`
}
const billFacts = async (ask: AskToRead, credits: number) => {
  const now = await creditsNow(ask)
  return [{ kind: 'costs' as const, value: costsText(credits) }, ...(now ? [{ kind: 'left' as const, value: leftText(now.left, credits) }] : [])]
}

/** A lost answer: the question can still be on its way for a minute. After that, the credits say whether Apollo took them, and what it took is not asked for again. */
async function settled({ ask, now }: Pick<FunctionParts, 'ask' | 'now'>, bill: Bill): Promise<Bill> {
  const { open, ...rest } = bill
  if (!open) return bill
  const still = Date.parse(open.at) + MINUTE - now().getTime()
  if (still > 0) throw new NotYet('The answer of Apollo was lost. In a minute, the credits say whether it did what it was asked.', still)
  const credits = await creditsNow(ask)
  if (open.used !== null && credits?.used === open.used) return rest
  return { ...rest, lost: [...rest.lost, ...open.keys] }
}
/** A call that went wrong says how: `refused` is a clear no of Apollo, and `code` what it means. */
const hasCode = (error: unknown): error is Error & { kind?: string; code?: string } => error instanceof Error && 'code' in error
/** One question that costs credits. How many are used is written down first. */
async function paidQuestion(parts: Pick<FunctionParts, 'now' | 'writeDown'>, bill: Bill, keys: string[][], used: number | null, question: () => Promise<AskedAnswer>): Promise<AskedAnswer> {
  bill.open = { keys, used, at: parts.now().toISOString() }
  await kept(parts, bill)
  const answer = await question().catch(async (error: unknown) => {
    // a clear no took nothing, so nobody has to wait for the credits
    if (hasCode(error) && error.kind === 'refused') {
      delete bill.open
      await kept(parts, bill)
    }
    throw error
  })
  delete bill.open
  return answer
}
/** "Insufficient credits. Please upgrade your plan." */
const isEmpty = ({ status, value }: AskedAnswer): boolean => status === 422 && /insufficient credits/i.test(JSON.stringify(value ?? ''))
const isOneOf = (keys: readonly string[], one: readonly string[]): boolean => one.some((key) => keys.includes(key))
/** What other changes of the same run have paid for, and about whom of these an answer was lost, so that Apollo may have taken a credit already. */
async function byOthers({ inRun, ask, now }: Pick<FunctionParts, 'inRun' | 'ask' | 'now'>, of: Bill['of'], wanted: readonly string[]): Promise<Pick<Bill, 'paid' | 'lost'>> {
  const bills = (await inRun()).filter((one) => one.of === of) as unknown as Bill[]
  const lost = bills.flatMap((one) => one.lost)
  for (const { open } of bills) {
    if (!open?.keys.some((keys) => isOneOf(keys, wanted))) continue
    if (Date.parse(open.at) + MINUTE > now().getTime()) throw new NotReady('Another step of this run has asked Apollo about the same, and its answer was lost. In a minute, the credits say whether Apollo took them.')
    if (open.used === null || (await creditsNow(ask))?.used !== open.used) lost.push(...open.keys)
  }
  return { paid: bills.flatMap((one) => one.paid), lost }
}

/** "http://www.linkedin.com/in/otto-outside/" and "linkedin.com/in/otto-outside" are one. */
const profileOf = (value: string): string => value.trim().toLowerCase().replace(/^https?:\/\//, '').replace(/^www\./, '').replace(/[?#].*$/, '').replace(/\/+$/, '')
const domainOf = (value: string): string => value.trim().toLowerCase().replace(/^https?:\/\//, '').replace(/^www\./, '').replace(/[/?#].*$/, '')
const isDomain = (value: string): boolean => /^[^\s@]+\.[a-z]{2,}$/i.test(value.trim())

/** Somebody who is asked for: what Apollo gets, by which names it is known here, and how a person reads it. */
interface Who { details: Record<string, string>; keys: string[]; shown: string }
function whoIn(value: Json, at = ''): Who {
  const { person, mail, linkedin, name, company } = value as Record<string, Json | undefined>
  const [details, keys]: [Record<string, string>, string[]] = [{}, []]
  if (isText(person)) { details.id = person.trim(); keys.push(`id:${details.id}`) }
  if (isText(mail)) { details.email = mail.trim(); keys.push(`mail:${details.email.toLowerCase()}`) }
  if (isText(linkedin)) { details.linkedin_url = linkedin.trim(); keys.push(`in:${profileOf(linkedin)}`) }
  if (isText(name)) details.name = name.trim()
  if (isText(company)) details[isDomain(company) ? 'domain' : 'organization_name'] = isDomain(company) ? domainOf(company) : company.trim()
  if (isText(name) && isText(company)) keys.push(`name:${folded(details.name!)}|${folded(details.domain ?? details.organization_name!)}`)
  if (keys.length === 0) throw new BadInput(`${at}Apollo needs the number of the person, the mail address, the profile at LinkedIn, or the name together with the company. A name alone can be that of many people.`)
  return { details, keys, shown: [details.name ?? details.email ?? details.linkedin_url ?? `Number ${details.id}`, details.domain ?? details.organization_name].filter(isText).join(', ') }
}
/** Whoever was found is known by the number, the mail address and the profile from now on, however somebody has named them. */
const keysAfter = (keys: readonly string[], got: JsonObject): string[] =>
  [...new Set([...keys, `id:${String(got.person)}`, ...(isText(got.mail) ? [`mail:${got.mail.toLowerCase()}`] : []), ...(isText(got.linkedin) ? [`in:${profileOf(got.linkedin)}`] : [])])]
const paidPerson = (who: Who, one: Person | null, hasPhone = false): Paid => {
  const got = one && personFrom(one)
  return { keys: got ? keysAfter(who.keys, got) : who.keys, got, ...(hasPhone && { hasPhone }) }
}
const LOST = { isFound: false, why: 'answer_lost' } as const
const entryOf = (paid: Paid, wasPaidBefore: boolean): JsonObject => ({ ...(paid.got ? { isFound: true, ...paid.got } : { isFound: false, why: 'not_known' }), wasPaidBefore })

interface Phones { phone_numbers?: Array<{ raw_number?: string; sanitized_number?: string; type_cd?: string }> }
const PENDING = 'WEBHOOK_RESULT.NOT_FOUND.RESULT_PENDING'
/** Null: Apollo is still looking. */
async function phonesOf(ask: AskToRead, request: string): Promise<{ person: string | null; phones: string[] } | null> {
  const { status, value } = await ask({ method: 'GET', path: '/webhook_result/{request}' }, { request }, { takes: [404] })
  if (status === 404) {
    const code = ((value as { error_details?: { code?: string } } | undefined)?.error_details)?.code
    if (code === PENDING) return null
    throw new BadInput('Apollo knows no question for a phone with this number. It keeps them for 30 days.')
  }
  const people = said<{ webhook_result?: { people?: Array<Phones & { id?: string }> } }>({ value }).webhook_result?.people ?? []
  const phones = people.flatMap(({ phone_numbers: all = [] }) => all.flatMap(({ sanitized_number: clean, raw_number: raw }) => textOf(clean) ?? textOf(raw) ?? []))
  return { person: textOf(people[0]?.id), phones: [...new Set(phones)] }
}

async function enrichPerson(parts: FunctionParts): Promise<JsonObject> {
  const { input, ask, known, wait } = parts
  const who = whoIn(input)
  const wantsPhone = input.withMobilePhone === true
  const isIt = ({ keys, hasPhone }: Paid) => isOneOf(keys, who.keys) && (!wantsPhone || hasPhone === true)
  const others = await byOthers(parts, 'people', who.keys)
  const before = others.paid.find(isIt)
  const bill = await settled(parts, billIn(known, 'people'))
  let paid = before ?? bill.paid.find(isIt)
  if (!paid && [...bill.lost, ...others.lost].some((keys) => isOneOf(keys, who.keys))) return { ...LOST, wasPaidBefore: false }
  if (!paid) {
    const now = await creditsNow(ask)
    const { query, values } = behind({ ...who.details, ...(wantsPhone && { reveal_phone_number: true, poll_only: true }) })
    const answer = said<{ person: Person | null; request_id_str?: string; phone_enrichment?: { status?: string } }>(await paidQuestion(parts, bill, [who.keys], now?.used ?? null, () => ask({ method: 'POST', path: '/people/match', query }, values)), (one) => one.person !== undefined)
    paid = paidPerson(who, answer.person, wantsPhone)
    if (paid.got && answer.phone_enrichment?.status === 'pending' && isText(answer.request_id_str)) paid.got.phoneRequest = answer.request_id_str
    bill.paid.push(paid)
    await kept(parts, bill)
  }
  const { phoneRequest, ...entry } = entryOf(paid, before !== undefined)
  if (!wantsPhone || !paid.got) return entry
  if (!isText(phoneRequest)) return { ...entry, mobilePhones: [] }
  for (const ms of [0, 1_000, 2_000]) {
    if (ms > 0) await wait(ms)
    const found = await phonesOf(ask, phoneRequest)
    if (found) return { ...entry, mobilePhones: found.phones }
  }
  return { ...entry, mobilePhones: [], phoneRequest }
}

async function enrichMany(parts: FunctionParts): Promise<JsonObject> {
  const { input, ask, known } = parts
  const asked = (input.people as Json[]).map((one, index) => whoIn(one, `Number ${index + 1} of the list: `))
  const { paid: before, lost } = await byOthers(parts, 'people', asked.flatMap(({ keys }) => keys))
  const bill = await settled(parts, billIn(known, 'people'))
  const paidFor = (keys: readonly string[]): Paid | undefined => bill.paid.find((one) => isOneOf(one.keys, keys)) ?? before.find((one) => isOneOf(one.keys, keys))
  const isLost = (keys: readonly string[]): boolean => [...bill.lost, ...lost].some((one) => isOneOf(one, keys))
  let now = await creditsNow(ask)
  let isOut = false
  while (!isOut) {
    const next: Who[] = []
    for (const who of asked) if (next.length < Math.min(MOST_AT_ONCE, now?.left ?? MOST_AT_ONCE) && !paidFor(who.keys) && !isLost(who.keys) && !next.some((one) => isOneOf(one.keys, who.keys))) next.push(who)
    if (next.length === 0) break
    const answer = await paidQuestion(parts, bill, next.map(({ keys }) => keys), now?.used ?? null, () => ask({ method: 'POST', path: '/people/bulk_match', body: { details: '${input.details}' } }, { details: next.map(({ details }) => details) }, { takes: [422] }))
    if (isEmpty(answer)) isOut = true
    else if (answer.status === 422) throw new NotDone(`Apollo did not take the question: ${String((answer.value as { error?: string } | undefined)?.error ?? 'it says no more')}`)
    else {
      const { matches, credits_consumed: taken } = said<{ matches: Array<Person | null>; credits_consumed?: number }>(answer, (one) => Array.isArray(one.matches))
      // it gives them in the order of the question. Whoever has no place there was paid for perhaps, and is nobody whom Apollo does not know
      next.forEach((who, index) => (matches[index] === undefined ? bill.lost.push(who.keys) : bill.paid.push(paidPerson(who, matches[index]))))
      const used = taken ?? matches.filter((one) => one).length
      bill.taken += used
      now = now && { used: now.used + used, left: now.left - used }
    }
    await kept(parts, bill)
  }
  const people = asked.map((who, index): JsonObject => {
    const mine = bill.paid.find((one) => isOneOf(one.keys, who.keys))
    const paid = mine ?? before.find((one) => isOneOf(one.keys, who.keys))
    if (paid) return withoutPhone(entryOf(paid, mine === undefined || asked.slice(0, index).some((one) => isOneOf(mine.keys, one.keys))))
    return isLost(who.keys) ? { ...LOST, wasPaidBefore: false } : { isFound: false, why: 'no_credits_left', wasPaidBefore: false }
  })
  return { people, found: people.filter(({ isFound }) => isFound).length, credits: bill.taken, notAsked: people.filter(({ why }) => why === 'no_credits_left').length }
}
const withoutPhone = ({ phoneRequest: _, ...entry }: JsonObject): JsonObject => entry

// ── Companies ─────────────────────────────────────────────────────────

function companyAsked(input: JsonObject): { given: Record<string, string>; keys: string[]; shown: string } {
  if (isText(input.domain)) return { given: { domain: domainOf(input.domain) }, keys: [`domain:${domainOf(input.domain)}`], shown: domainOf(input.domain) }
  if (isText(input.linkedin)) return { given: { linkedin_url: input.linkedin.trim() }, keys: [`in:${profileOf(input.linkedin)}`], shown: input.linkedin.trim() }
  if (isText(input.name)) return { given: { name: input.name.trim() }, keys: [`name:${folded(input.name)}`], shown: input.name.trim() }
  throw new BadInput('Apollo needs the domain of the company, its page at LinkedIn, or its name.')
}
async function enrichCompany(parts: FunctionParts): Promise<JsonObject> {
  const { input, ask, known } = parts
  const { given, keys } = companyAsked(input)
  const isIt = (one: Paid) => isOneOf(one.keys, keys)
  const others = await byOthers(parts, 'companies', keys)
  const before = others.paid.find(isIt)
  const bill = await settled(parts, billIn(known, 'companies'))
  let paid = before ?? bill.paid.find(isIt)
  if (!paid && (bill.lost.length > 0 || others.lost.some((one) => isOneOf(one, keys)))) return { ...LOST, wasPaidBefore: false }
  if (!paid) {
    const now = await creditsNow(ask)
    const { query, values } = behind(given)
    const { organization: one } = said<{ organization?: Organization | null }>(await paidQuestion(parts, bill, [keys], now?.used ?? null, () => ask({ method: 'GET', path: '/organizations/enrich', query }, values, { costs: true })))
    if (one && (!isText(one.id) || !isText(one.name))) throw new TypeError('Apollo gave half an answer.')
    const got: JsonObject | null = one ? { company: one.id!, name: one.name!, domain: textOf(one.primary_domain), ...companyFrom(one), ...(isText(one.account_id) && { account: one.account_id }) } : null
    paid = { keys: [...new Set([...keys, ...(isText(got?.domain) ? [`domain:${got.domain.toLowerCase()}`] : []), ...(isText(got?.linkedin) ? [`in:${profileOf(got.linkedin)}`] : [])])], got }
    bill.paid.push(paid)
    await kept(parts, bill)
  }
  return entryOf(paid, before !== undefined)
}

const sizesOf = ({ fromPeople: from, toPeople: to }: JsonObject): string[] | undefined => {
  if (from === undefined && to === undefined) return undefined
  if (typeof from === 'number' && typeof to === 'number' && from > to) throw new BadInput('"fromPeople" is more than "toPeople".')
  return [`${String(from ?? 1)},${String(to ?? 10_000_000)}`]
}
const domainsIn = (value: Json | undefined): string[] | undefined => listIn(value)?.map((one) => domainOf(String(one)))

interface FoundPage { companies: JsonObject[]; all: number; pages: number }
async function findCompanies(parts: FunctionParts): Promise<JsonObject> {
  const { input, ask, known } = parts
  const [first, count] = [Number(input.fromPage ?? 1), Number(input.pages ?? 1)]
  const filters = { q_organization_name: input.name, 'q_organization_domains_list[]': domainsIn(input.domains), 'organization_industries[]': listIn(input.industries), 'q_organization_keyword_tags[]': listIn(input.about), 'organization_locations[]': listIn(input.in), 'organization_num_employees_ranges[]': sizesOf(input) }
  const bill = await settled(parts, billIn(known, 'pages'))
  const companies: JsonObject[] = []
  let all = 0
  for (let page = first; page < first + count; page++) {
    const key = `page:${page}`
    let paid = bill.paid.find(({ keys }) => keys.includes(key))
    if (!paid && bill.lost.some((keys) => keys.includes(key))) return { companies, all, nextPage: page, wasLost: true }
    if (!paid) {
      const now = await creditsNow(ask)
      const { query, values } = behind({ ...filters, page, per_page: PER_PAGE })
      const answer = said<Pages & { organizations: Organization[] }>(await paidQuestion(parts, bill, [[key]], now?.used ?? null, () => ask({ method: 'POST', path: '/mixed_companies/search', query }, values)), (one) => Array.isArray(one.organizations) && typeof one.pagination?.total_entries === 'number')
      const found = answer.organizations.map((one): JsonObject => {
        if (!isText(one.id) || !isText(one.name)) throw new TypeError('Apollo gave half an answer.')
        return { company: one.id, name: one.name, domain: textOf(one.primary_domain), website: textOf(one.website_url), phone: phoneOf(one), linkedin: textOf(one.linkedin_url), foundedIn: wholeNumber(one.founded_year), ...(isText(one.account_id) && { account: one.account_id }) }
      })
      const got: FoundPage = { companies: found, all: answer.pagination!.total_entries!, pages: answer.pagination!.total_pages ?? Math.ceil(answer.pagination!.total_entries! / PER_PAGE) }
      paid = { keys: [key], got: got as unknown as JsonObject }
      bill.paid.push(paid)
      await kept(parts, bill)
    }
    const got = paid.got as unknown as FoundPage
    companies.push(...got.companies)
    all = got.all
    // the credit of a page behind the last one would be for nothing
    if (page >= got.pages) return { companies, all }
  }
  return { companies, all, nextPage: first + count }
}

interface Account extends Organization {
  id: string
  domain?: string
  organization_id?: string
  account_stage_id?: string
  owner_id?: string
  created_at?: string
}
const accountFrom = (one: Account, names: Names): JsonObject => {
  if (!isText(one.id) || !isText(one.name)) throw new TypeError('Apollo gave half an answer.')
  return { account: one.id, company: textOf(one.organization_id), name: one.name, domain: textOf(one.domain) ?? textOf(one.primary_domain), phone: phoneOf(one), address: textOf(one.raw_address), stage: names.stage(one.account_stage_id), owner: names.owner(one.owner_id), madeAt: timeIn(one.created_at) }
}
const accountsBy = (ask: Ask, given: Record<string, Json | undefined>, most: number, isOver?: (one: Account) => boolean) =>
  listed<Account>((page) => ask({ method: 'POST', path: '/accounts/search', body: '${input.body}' }, { body: bodyOf({ ...given, sort_by_field: 'account_created_at', sort_ascending: false, per_page: PER_PAGE, page }) }, READS), 'accounts', most, isOver)

// ── Deals ──────────────────────────────────────────────────────────────

interface Deal { id: string; name?: string; amount?: number | string | null; currency?: { iso_code?: string }; opportunity_stage_id?: string; is_closed?: boolean; is_won?: boolean; closed_date?: string; account_id?: string; account?: { name?: string } | null; owner_id?: string; created_at?: string; updated_at?: string }
const dealFrom = (one: Deal, names: Names): JsonObject => {
  if (!isText(one.id) || !isText(one.name)) throw new TypeError('Apollo gave half an answer.')
  const amount = one.amount === null || one.amount === undefined ? null : String(one.amount)
  return {
    deal: one.id, name: one.name, amount, currency: amount === null ? null : textOf(one.currency?.iso_code), stage: names.stage(one.opportunity_stage_id), isClosed: one.is_closed === true, isWon: one.is_won === true, closesOn: textOf(one.closed_date)?.slice(0, 10) ?? null,
    account: textOf(one.account_id), company: textOf(one.account?.name), owner: names.owner(one.owner_id), madeAt: timeIn(one.created_at), changedAt: timeIn(one.updated_at ?? one.created_at),
  }
}
const dealsBy = (ask: AskToRead, given: Record<string, Json | undefined>, most: number, isOver?: (one: Deal) => boolean, by = 'opportunity_created_at') =>
  listed<Deal>((page) => { const { query, values } = behind({ ...given, sort_by_field: by, sort_ascending: false, per_page: PER_PAGE, page }); return ask({ method: 'GET', path: '/opportunities/search', query }, values) }, 'opportunities', most, isOver)
/** "Do not enter commas or currency symbols": Apollo then leaves the amount empty and says yes. */
const amountIn = (value: Json | undefined): string | undefined => {
  if (value === undefined || value === null) return undefined
  if (!/^\d+(\.\d+)?$/.test(String(value))) throw new BadInput('Apollo takes an amount only as a number from zero on, such as 9150.00.')
  return String(value)
}
async function dealFields({ input, ask }: Pick<FunctionParts, 'input' | 'ask'>): Promise<JsonObject> {
  return bodyOf({ name: input.name, amount: amountIn(input.amount), account_id: input.account, owner_id: await userNamed(ask, input.owner), opportunity_stage_id: await stageNamed(ask, 'deals', input.stage), closed_date: input.closesOn })
}

// ── Sequences ─────────────────────────────────────────────────────────

interface Sequence extends Named { active?: boolean; archived?: boolean; num_steps?: number; created_at?: string; unique_delivered?: number; unique_opened?: number; unique_replied?: number; unique_bounced?: number; unique_unsubscribed?: number }
const isNumber = (value: string): boolean => /^[0-9a-f]{24}$/i.test(value.trim())
const sequencesBy = (ask: AskToRead, name: Json | undefined, most: number) =>
  listed<Sequence>((page) => { const { query, values } = behind({ q_name: name, page, per_page: PER_PAGE }); return ask({ method: 'POST', path: '/emailer_campaigns/search', query }, values, READS as object) }, 'emailer_campaigns', most)
const sequenceNamed = async (ask: AskToRead, value: Json | undefined): Promise<Sequence> => {
  const text = String(value)
  return meant((await sequencesBy(ask, isNumber(text) ? undefined : text.trim(), 5_000)).all, text, 'sequences', 'Apollo')
}
const mailboxNamed = async (ask: AskToRead, value: Json | undefined): Promise<{ id: string; email: string }> => {
  const { email_accounts: all } = said<{ email_accounts: Array<{ id: string; email?: string; active?: boolean }> }>(await ask({ method: 'GET', path: '/email_accounts' }, {}), (answer) => Array.isArray(answer.email_accounts))
  const wanted = String(value).trim().toLowerCase()
  const found = all.find(({ id, email }) => email?.toLowerCase() === wanted || id === String(value).trim())
  const on = all.filter(({ active }) => active !== false).map(({ email }) => email).filter(isText)
  if (!found || !isText(found.email)) throw new BadInput(`No mailbox with this address is connected with Apollo. There ${on.length === 0 ? 'are none' : `is ${on.slice(0, 20).join(', ')}`}.`)
  if (found.active === false) throw new BadInput(`The mailbox ${found.email} is not connected with Apollo any more. Somebody has to connect it again there.`)
  return { id: found.id, email: found.email }
}
const statusesOf = ({ contact_campaign_statuses: all = [] }: Contact) => all.filter(({ emailer_campaign_id: id }) => isText(id))
/** Why Apollo would not add somebody, as far as it can be seen before. */
function whyNot(one: Contact, sequence: string, input: JsonObject): LeftOut | null {
  if (one.email_unsubscribed === true) return 'wants_none'
  const [here, others] = [statusesOf(one).some(({ emailer_campaign_id: id }) => id === sequence), statusesOf(one).filter(({ emailer_campaign_id: id }) => id !== sequence)]
  if (here) return 'is_so_already'
  if (!isText(one.email)) return 'no_address'
  if (mailState(one.email_status) === 'unverified' && input.evenUnverified !== true) return 'not_checked'
  if (others.some(({ status }) => status !== 'finished') && input.evenInOthers !== true) return 'in_another'
  if (others.some(({ status }) => status === 'finished') && input.evenAfterOthers !== true) return 'in_another'
  return null
}
const [ALREADY, HOW_MANY] = ['contacts_already_exists_in_current_campaign', 1_000]

// ── Tasks and calls ──────────────────────────────────────────────────────

const TASKS: Readonly<Record<string, string>> = { call: 'call', mail: 'outreach_manual_email', linkedin_connect: 'linkedin_step_connect', linkedin_message: 'linkedin_step_message', linkedin_view: 'linkedin_step_view_profile', linkedin_interact: 'linkedin_step_interact_post', other: 'action_item' }
const TASK_KINDS: Readonly<Record<string, string>> = Object.fromEntries(Object.entries(TASKS).map(([ours, theirs]) => [theirs, ours]))
interface Task { id: string; title?: string; type?: string; priority?: string; status?: string; due_at?: string; contact_id?: string; user_id?: string; note?: string; created_at?: string }
/** The latest day first, and nothing else can be asked for. */
const tasksBy = (ask: Ask, most: number, isOver?: (one: Task) => boolean) => listed<Task>((page) => ask({ method: 'POST', path: '/tasks/search', query: { sort_by_field: 'task_due_at', page: '${input.page}', per_page: PER_PAGE } }, { page }, READS), 'tasks', most, isOver)

interface Call { id: string; start_time?: string; duration?: number | null; status?: string; contact_id?: string; account_id?: string; user_id?: string; to_number?: string; note?: string }
const callsBy = (ask: Ask, given: Record<string, Json | undefined>, most: number) =>
  listed<Call>((page) => { const { query, values } = behind({ ...given, page, per_page: PER_PAGE }); return ask({ method: 'GET', path: '/phone_calls/search', query }, values) }, 'phone_calls', most)

/** So long a list of Apollo may not know yet what is new. */
const BEHIND_MS = MINUTE
/** Only what was made after the first try is ours. */
const madeSince = ({ run }: Pick<FunctionParts, 'run'>) => { const from = Date.parse(attemptAt(run)) - CLOCKS_MS; return ({ created_at: at }: { created_at?: string }): boolean => Date.parse(at ?? '') >= from }
/** An empty list says "it was not done" only when it is old enough to know. */
function foundOf(parts: Pick<FunctionParts, 'run' | 'now'>, found: JsonObject[]): { found: JsonObject[] } {
  if (found.length === 0 && isTooEarly(parts, BEHIND_MS)) throw new BadInput('Apollo may need a minute until its lists have what is new.')
  return { found }
}
const isSame = (ours: Json | undefined, there: unknown): boolean => (textOf(ours) ?? '').toLowerCase() === (textOf(there) ?? '').toLowerCase()

const PHONE_FIELDS = { directPhone: 'direct_phone', companyPhone: 'corporate_phone', mobilePhone: 'mobile_phone', homePhone: 'home_phone', otherPhone: 'other_phone' } as const
/** "An empty value clears the field". */
const emptied = (value: Json | undefined): Json | undefined => (value === null ? '' : value)
async function contactFields({ input, ask }: Pick<FunctionParts, 'input' | 'ask'>): Promise<JsonObject> {
  return bodyOf({
    first_name: input.firstName, last_name: input.lastName, email: input.mail, title: emptied(input.title), organization_name: input.company, website_url: input.website, account_id: input.account, contact_stage_id: await stageNamed(ask, 'people', input.stage), label_names: input.lists, present_raw_address: emptied(input.address),
    ...Object.fromEntries(Object.entries(PHONE_FIELDS).map(([ours, theirs]) => [theirs, emptied(input[ours])])),
  } as Record<string, Json | undefined>)
}
const accountFields = async ({ input, ask }: Pick<FunctionParts, 'input' | 'ask'>): Promise<JsonObject> =>
  bodyOf({ name: input.name, domain: isText(input.domain) ? domainOf(input.domain) : undefined, owner_id: await userNamed(ask, input.owner), account_stage_id: await stageNamed(ask, 'companies', input.stage), phone: emptied(input.phone), raw_address: emptied(input.address) })
/** The record as it is now, after a change that may go twice. */
async function changed({ input, ask, known, writeDown }: FunctionParts, path: string, field: string, body: JsonObject): Promise<JsonObject> {
  if (Object.keys(body).length === 0) throw new BadInput('Say what changes.')
  if (!known) await writeDown({ begun: true })
  await ask({ method: 'PATCH', path: `${path}/{${field}}`, body: '${input.body}' }, { [field]: input[field]!, body }, { mayRepeat: true })
  return { [field]: input[field]! }
}
const numberIn = (value: Json | undefined, at: string): string => said<Record<string, { id: string }>>({ value }, (answer) => isText(answer[at]?.id))[at]!.id

const USES: ReadonlyArray<[string, string]> = [['lead_credit', 'people_and_companies'], ['direct_dial_credit', 'mobile_phones'], ['export_credit', 'exports'], ['conversation_credit', 'recorded_talks'], ['ai_credit', 'assistant'], ['power_up_credit', 'power_ups'], ['dialer', 'dialer']]

export const RUN: AppFunctions[string] = {
  async 'find-people'({ input, ask, limit }) {
    interface Found { id: string; first_name?: string; last_name_obfuscated?: string; title?: string; has_email?: boolean; has_direct_phone?: string; organization?: { name?: string } }
    const given = {
      q_person_name: input.name, q_keywords: input.words, 'q_organization_domains_list[]': domainsIn(input.domains), 'organization_ids[]': listIn(input.companies), 'person_titles[]': listIn(input.titles), include_similar_titles: input.onlyTheseTitles === true ? false : undefined, 'person_seniorities[]': listIn(input.levels),
      'person_locations[]': listIn(input.livesIn), 'organization_locations[]': listIn(input.companyIn), 'organization_num_employees_ranges[]': sizesOf(input), 'contact_email_status[]': input.onlyWithMail === true ? ['verified'] : undefined,
    }
    if (Object.values(given).every((one) => one === undefined)) throw new BadInput('Say whom to look for: a company, a job title, a place or a word. Apollo knows more than 200 million people.')
    const { all, more } = await listed<Found>((page) => { const { query, values } = behind({ ...given, page, per_page: PER_PAGE }); return ask({ method: 'POST', path: '/mixed_people/api_search', query }, values) }, 'people', limit)
    return {
      found: all.map((one) => ({ person: one.id, firstName: textOf(one.first_name), lastNameHidden: textOf(one.last_name_obfuscated), title: textOf(one.title), company: textOf(one.organization?.name), hasMail: one.has_email === true, hasMobilePhone: /^yes/i.test(one.has_direct_phone ?? '') ? 'yes' : /^maybe/i.test(one.has_direct_phone ?? '') ? 'maybe' : 'no' })),
      more,
    }
  },
  'enrich-person': enrichPerson,
  'enrich-many': enrichMany,
  async 'read-mobile-phone'({ input, ask }) {
    const request = String(input.phoneRequest).trim()
    if (!/^-?\d{1,19}$/.test(request)) throw new BadInput('The number of a request is one such as 1039995589705121907. Learning more about a person gives it.')
    const found = await phonesOf(ask, request)
    return found ? { isReady: true, ...(found.person !== null && { person: found.person }), mobilePhones: found.phones } : { isReady: false, mobilePhones: [] }
  },
  async 'find-saved-people'({ input, ask, limit }) {
    const list = isText(input.list) ? meant(await labelsOf(ask, 'contacts'), input.list, 'lists of people', 'Apollo').id : undefined
    const stage = await stageNamed(ask, 'people', input.stage)
    const since = isText(input.madeSince) ? Date.parse(input.madeSince) : null
    const { all, more } = await contactsBy(ask, { q_keywords: input.words, contact_stage_ids: stage && [stage], contact_label_ids: list && [list] }, limit, (one) => since !== null && Date.parse(one.created_at ?? '') < since)
    const names = await namesFor(ask, 'people', all)
    return { found: all.map((one) => contactFrom(one, names)), more }
  },
  async 'read-person'({ input, ask }) {
    const one = await contactThere(ask, input.contact!)
    const names = await namesFor(ask, 'people', [one])
    const lists = one.label_ids?.length ? await labelsOf(ask, 'contacts') : []
    return { ...contactFrom(one, names), lists: (one.label_ids ?? []).flatMap((id) => lists.find((list) => list.id === id)?.name ?? []), sequences: statusesOf(one).map((some) => ({ sequence: some.emailer_campaign_id!, state: textOf(some.status), from: textOf(some.send_email_from_email_address), addedAt: timeOf(some.added_at) })) }
  },
  async 'make-contact'(parts) {
    const { input, ask, note } = parts
    if (![input.firstName, input.lastName, input.mail].some(isText)) throw new BadInput('A person needs a name or a mail address.')
    if (isText(input.mail) && input.evenIfThere !== true) {
      const { mail } = input
      const there = (await contactsBy(ask, { q_keywords: mail }, HOW_MANY)).all.find(({ email }) => isSame(mail, email))
      if (there) {
        note('A person with this mail address was saved already, so nothing was made or changed.')
        return { contact: there.id, isNew: false }
      }
    }
    const { value } = await ask({ method: 'POST', path: '/contacts', body: '${input.body}' }, { body: await contactFields(parts) })
    return { contact: numberIn(value, 'contact'), isNew: true }
  },
  async 'contacts-like-this'(parts) {
    const { input, ask } = parts
    const isNew = madeSince(parts)
    const { all } = await contactsBy(ask, {}, HOW_MANY, (one) => !isNew(one))
    return foundOf(parts, all.filter((one) => isSame(input.mail, one.email) && isSame(input.firstName, one.first_name) && isSame(input.lastName, one.last_name)).map(({ id }) => ({ contact: id, isNew: true })))
  },
  'change-contact': async (parts) => changed(parts, '/contacts', 'contact', await contactFields(parts)),

  'find-companies': findCompanies,
  'enrich-company': enrichCompany,
  async 'find-saved-companies'({ input, ask, limit }) {
    const list = isText(input.list) ? meant(await labelsOf(ask, 'accounts'), input.list, 'lists of companies', 'Apollo').id : undefined
    const stage = await stageNamed(ask, 'companies', input.stage)
    const { all, more } = await accountsBy(ask, { q_organization_name: input.name, account_stage_ids: stage && [stage], account_label_ids: list && [list] }, limit)
    const names = await namesFor(ask, 'companies', all)
    return { found: all.map((one) => accountFrom(one, names)), more }
  },
  async 'read-company'({ input, ask }) {
    const { account: one } = said<{ account: Account }>(await ask({ method: 'GET', path: '/accounts/{account}' }, { account: input.account! }), (answer) => isText(answer.account?.id))
    return { ...companyFrom(one), ...accountFrom(one, await namesFor(ask, 'companies', [one])) }
  },
  async 'make-account'(parts) {
    const { input, ask, note } = parts
    if (input.evenIfThere !== true) {
      // Apollo finds a company only by its name. Another one with this name has another domain
      const domain = isText(input.domain) ? domainOf(input.domain) : null
      const there = (await accountsBy(ask, { q_organization_name: input.name }, HOW_MANY)).all.find((one) => isSame(input.name, one.name) && (domain === null || !isText(one.domain) || domainOf(one.domain) === domain))
      if (there) {
        note('This company was saved already, so nothing was made or changed.')
        return { account: there.id, isNew: false }
      }
    }
    const { value } = await ask({ method: 'POST', path: '/accounts', body: '${input.body}' }, { body: await accountFields(parts) })
    return { account: numberIn(value, 'account'), isNew: true }
  },
  async 'accounts-like-this'(parts) {
    const { input, ask } = parts
    const isNew = madeSince(parts)
    const { all } = await accountsBy(ask, { q_organization_name: input.name }, HOW_MANY, (one) => !isNew(one))
    return foundOf(parts, all.filter((one) => isSame(input.name, one.name) && (!isText(input.domain) || isSame(domainOf(input.domain), one.domain))).map(({ id }) => ({ account: id, isNew: true })))
  },
  'change-account': async (parts) => changed(parts, '/accounts', 'account', await accountFields(parts)),

  async 'find-deals'({ input, ask, limit }) {
    const { all, more } = await dealsBy(ask, {
      q_opportunity_name: input.words, 'account_ids[]': isText(input.account) ? [input.account] : undefined, 'opportunity_owner_ids[]': isText(input.owner) ? [(await userNamed(ask, input.owner))!] : undefined, 'opportunity_stage_ids[]': isText(input.stage) ? [(await stageNamed(ask, 'deals', input.stage))!] : undefined, opportunity_is_closed: input.isClosed,
      'opportunity_close_date_range[min]': input.closesFrom, 'opportunity_close_date_range[max]': input.closesTo, 'opportunity_amount_range[min]': amountIn(input.fromAmount), 'opportunity_amount_range[max]': amountIn(input.toAmount),
    }, limit)
    const names = await namesFor(ask, 'deals', all)
    return { found: all.map((one) => dealFrom(one, names)), more }
  },
  async 'read-deal'({ input, ask }) {
    const { opportunity: one } = said<{ opportunity: Deal }>(await ask({ method: 'GET', path: '/opportunities/{deal}' }, { deal: input.deal! }), (answer) => isText(answer.opportunity?.id))
    return dealFrom(one, await namesFor(ask, 'deals', [one]))
  },
  async 'make-deal'(parts) {
    const { value } = await parts.ask({ method: 'POST', path: '/opportunities', body: '${input.body}' }, { body: await dealFields(parts) })
    return { deal: numberIn(value, 'opportunity') }
  },
  async 'deals-like-this'(parts) {
    const { input, ask, run } = parts
    const isNew = madeSince(parts)
    const { all } = await dealsBy(ask, { 'opportunity_created_at_date_range[min]': new Date(Date.parse(attemptAt(run)) - CLOCKS_MS).toISOString().slice(0, 10) }, HOW_MANY, (one) => !isNew(one))
    return foundOf(parts, all.filter((one) => isSame(input.name, one.name) && (!isText(input.account) || one.account_id === input.account)).map(({ id }) => ({ deal: id })))
  },
  'change-deal': async (parts) => changed(parts, '/opportunities', 'deal', await dealFields(parts)),

  async 'find-sequences'({ input, ask, limit }) {
    const { all, more } = await sequencesBy(ask, input.name, input.onlyActive === true ? 5_000 : limit)
    const wanted = all.filter(({ active }) => input.onlyActive !== true || active === true)
    return {
      found: wanted.slice(0, limit).map((one) => ({ sequence: one.id, name: one.name, isActive: one.active === true, isArchived: one.archived === true, steps: wholeNumber(one.num_steps), delivered: wholeNumber(one.unique_delivered), opened: wholeNumber(one.unique_opened), answered: wholeNumber(one.unique_replied), bounced: wholeNumber(one.unique_bounced), signedOff: wholeNumber(one.unique_unsubscribed), madeAt: timeIn(one.created_at) })),
      more: more || wanted.length > limit,
    }
  },
  async 'add-to-sequence'(parts) {
    const { input, ask, agreed, known, writeDown } = parts
    const { parts: letters } = agreed ?? (await SHOW['who-comes-into-it']!(parts))
    const { sequence, mailbox } = letters[0]!.raw as { sequence: string; mailbox: string }
    const contacts = letters.map(({ raw }) => String(raw!.contact))
    if (!known) await writeDown({ begun: true })
    const { query, values } = behind({
      emailer_campaign_id: sequence, 'contact_ids[]': contacts, send_email_from_email_account_id: mailbox, sequence_unverified_email: input.evenUnverified === true, sequence_active_in_other_campaigns: input.evenInOthers === true, sequence_finished_in_other_campaigns: input.evenAfterOthers === true,
      // whoever says yes sees that they work at one company
      sequence_same_company_in_same_campaign: true, status: input.isPaused === true ? 'paused' : 'active',
    })
    // whoever is in it already stays there once, so a second time adds nobody twice
    const { contacts: now, skipped_contact_ids: skipped } = said<{ contacts: Array<{ id: string }>; skipped_contact_ids?: Record<string, string> }>(await ask({ method: 'POST', path: '/emailer_campaigns/{sequence}/add_contact_ids', query }, { ...values, sequence }, { mayRepeat: true }), (answer) => Array.isArray(answer.contacts))
    const added = contacts.filter((id) => now.some((one) => one.id === id) || skipped?.[id] === ALREADY)
    const leftOut = contacts.filter((id) => !added.includes(id)).map((id) => ({ contact: id, why: skipped?.[id] ?? 'not_said' }))
    if (added.length === 0) throw new NotDone(`Apollo added nobody: ${[...new Set(leftOut.map(({ why }) => why))].join(', ')}.`)
    return { sequence, added, leftOut }
  },
  async 'take-out-of-sequence'({ input, ask, known, writeDown }) {
    const { id: sequence } = await sequenceNamed(ask, input.sequence)
    if (!known) await writeDown({ begun: true })
    const { query, values } = behind({ 'emailer_campaign_ids[]': [sequence], 'contact_ids[]': input.contacts, mode: isText(input.how) ? input.how : 'remove' })
    const { contacts } = said<{ contacts: Array<{ id: string }> }>(await ask({ method: 'POST', path: '/emailer_campaigns/remove_or_stop_contact_ids', query }, values, { mayRepeat: true }), (answer) => Array.isArray(answer.contacts))
    return { sequence, contacts: contacts.map(({ id }) => id) }
  },

  async 'find-tasks'({ input, ask, limit }) {
    const owner = await userNamed(ask, input.owner)
    const [from, to] = [input.dueFrom, input.dueTo].map((one) => (isText(one) ? Date.parse(one) : null))
    const { all, more } = await tasksBy(ask, 5_000, (one) => from !== null && from !== undefined && Date.parse(one.due_at ?? '') < from)
    const wanted = all.filter((one) => (!isText(input.contact) || one.contact_id === input.contact) && (owner === undefined || one.user_id === owner) && (input.isOpen === undefined || (one.status === 'scheduled') === input.isOpen) && (to === null || to === undefined || Date.parse(one.due_at ?? '') <= to))
    const users = wanted.length === 0 ? [] : await usersOf(ask)
    return {
      found: wanted.slice(0, limit).map((one) => ({ task: one.id, title: textOf(one.title), kind: TASK_KINDS[one.type ?? ''] ?? 'other', ...(isText(one.priority) && ['high', 'medium', 'low'].includes(one.priority) && { priority: one.priority }), state: one.status === 'scheduled' ? 'open' : one.status === 'skipped' ? 'skipped' : 'done', dueAt: timeOf(one.due_at), contact: textOf(one.contact_id), owner: ownerIn(users)(one.user_id), note: textOf(one.note), madeAt: timeIn(one.created_at) })),
      more: more || wanted.length > limit,
    }
  },
  async 'make-task'({ input, ask }) {
    const owner = (await userNamed(ask, input.owner)) ?? said<{ id: string }>(await ask({ method: 'GET', path: '/users/api_profile' }, {}), ({ id }) => isText(id)).id
    const body = bodyOf({ user_id: owner, contact_id: input.contact, type: TASKS[String(input.kind)]!, status: 'scheduled', due_at: input.dueAt, priority: isText(input.priority) ? input.priority : 'medium', title: input.title, note: input.note })
    const { value } = await ask({ method: 'POST', path: '/tasks', body: '${input.body}' }, { body })
    return { task: numberIn(value, 'task') }
  },
  async 'tasks-like-this'(parts) {
    const { input, ask } = parts
    const [isNew, due] = [madeSince(parts), Date.parse(String(input.dueAt))]
    const { all, more } = await tasksBy(ask, 5_000, (one) => Date.parse(one.due_at ?? '') < due - MINUTE)
    const found = all.filter((one) => isNew(one) && one.contact_id === input.contact && TASK_KINDS[one.type ?? ''] === input.kind && Math.abs(Date.parse(one.due_at ?? '') - due) < MINUTE && (!isText(input.title) || isSame(input.title, one.title)))
    if (found.length === 0 && more) throw new BadInput('Apollo has more tasks after this day than can be looked through.')
    return foundOf(parts, found.map(({ id }) => ({ task: id })))
  },
  async 'find-calls'({ input, ask, limit }) {
    const { all, more } = await callsBy(ask, { 'date_range[min]': input.from, 'date_range[max]': input.to }, isText(input.contact) ? 5_000 : limit)
    const wanted = all.filter((one) => !isText(input.contact) || one.contact_id === input.contact)
    const owner = ownerIn(wanted.length === 0 ? [] : await usersOf(ask))
    return {
      found: wanted.slice(0, limit).map((one) => ({ call: one.id, startedAt: timeOf(one.start_time), minutes: typeof one.duration === 'number' ? String(Math.round(one.duration / 6) / 10) : null, state: textOf(one.status)?.replaceAll('-', '_') ?? null, contact: textOf(one.contact_id), account: textOf(one.account_id), by: owner(one.user_id), to: textOf(one.to_number), note: textOf(one.note) })),
      more: more || wanted.length > limit,
    }
  },
  async 'write-down-call'({ input, ask }) {
    if (![input.contact, input.account, input.to].some(isText)) throw new BadInput('Say with whom it was: a saved person, a saved company or a number.')
    const by = await userNamed(ask, input.by)
    const seconds = typeof input.minutes === 'number' ? input.minutes * 60 : undefined
    const { query, values } = behind({
      logged: true, 'user_id[]': by && [by], contact_id: input.contact, account_id: input.account, to_number: input.to, status: isText(input.state) ? input.state : 'completed', start_time: input.startedAt,
      end_time: seconds === undefined ? undefined : new Date(Date.parse(String(input.startedAt)) + seconds * 1_000).toISOString(), duration: seconds, note: input.note,
    })
    const { value } = await ask({ method: 'POST', path: '/phone_calls', query }, values)
    return { call: numberIn(value, 'phone_call') }
  },
  // Apollo does not say when a call was written down, so the same call with the same words counts as this one
  async 'calls-like-this'(parts) {
    const { input, ask } = parts
    const start = Date.parse(String(input.startedAt))
    const day = new Date(start).toISOString().slice(0, 10)
    const { all } = await callsBy(ask, { 'date_range[min]': day, 'date_range[max]': day }, 5_000)
    return foundOf(parts, all.filter((one) => Math.abs(Date.parse(one.start_time ?? '') - start) < 1_000 && isSame(input.contact, one.contact_id) && isSame(input.note, one.note)).map(({ id }) => ({ call: id })))
  },

  async 'read-use'({ ask }) {
    const { credit_usage_stats: uses, current_credit_cycle: cycle } = said<Uses>(await ask({ method: 'POST', path: '/usage_stats/credit_usage_stats' }, {}), (answer) => answer.credit_usage_stats?.lead_credit !== undefined)
    return {
      credits: USES.flatMap(([name, ours]) => { const one = uses![name]; return one === undefined ? [] : [{ for: ours, all: one.limit ?? 0, used: one.consumed ?? 0, left: one.left_over ?? 0 }] }),
      from: timeOf(cycle?.start_date), to: timeOf(cycle?.end_date),
    }
  },

  async 'new-contacts'({ input, run, ask, limit }) {
    const [since, until] = [Date.parse(run.since!), Date.parse(run.until!)]
    const stage = await stageNamed(ask, 'people', input.stage)
    const { all, more } = await contactsBy(ask, { contact_stage_ids: stage && [stage] }, limit, (one) => Date.parse(one.created_at ?? '') < since)
    const fresh = all.filter((one) => Date.parse(one.created_at ?? '') < until)
    const names = await namesFor(ask, 'people', fresh)
    return { found: fresh.map((one) => contactFrom(one, names)), more }
  },
  async 'changed-deals'({ input, run, ask, limit }) {
    const [since, until] = [Date.parse(run.since!), Date.parse(run.until!)]
    const stage = await stageNamed(ask, 'deals', input.stage)
    const { all, more } = await dealsBy(ask, { 'opportunity_updated_at[min]': run.since!.slice(0, 10), 'opportunity_stage_ids[]': stage && [stage] }, limit, (one) => Date.parse(one.updated_at ?? '') < since, 'opportunity_updated_at')
    const fresh = all.filter((one) => Date.parse(one.updated_at ?? '') < until)
    const names = await namesFor(ask, 'deals', fresh)
    return { found: fresh.map((one) => dealFrom(one, names)), more }
  },
}

export const SHOW: AppShows[string] = {
  async 'what-a-person-costs'({ input, ask }) {
    return { parts: [{ to: whoIn(input).shown }], facts: await billFacts(ask, input.withMobilePhone === true ? 9 : 1) }
  },
  async 'what-many-cost'({ input, ask }) {
    const all = (input.people as Json[]).map((one, index) => whoIn(one, `Number ${index + 1} of the list: `))
    const [once, twice]: [Who[], Who[]] = [[], []]
    for (const who of all) (once.some(({ keys }) => isOneOf(keys, who.keys)) ? twice : once).push(who)
    return { parts: once.map(({ shown }) => ({ to: shown })), people: once.length, ...(twice.length > 0 && { leftOut: twice.map(({ shown }) => ({ name: shown, why: 'twice' as const })) }), facts: await billFacts(ask, once.length) }
  },
  async 'what-a-company-costs'({ input, ask }) {
    return { parts: [{ to: companyAsked(input).shown }], facts: await billFacts(ask, 1) }
  },
  async 'what-pages-cost'({ input, ask }) {
    const [first, count] = [Number(input.fromPage ?? 1), Number(input.pages ?? 1)]
    sizesOf(input)
    return { parts: [{ title: count === 1 ? `Page ${first} of companies` : `Pages ${first} to ${first + count - 1} of companies` }], facts: await billFacts(ask, count) }
  },
  async 'who-comes-into-it'({ input, ask, known }) {
    const [sequence, mailbox] = [await sequenceNamed(ask, input.sequence), await mailboxNamed(ask, input.from)]
    if (sequence.archived === true) throw new BadInput(`The sequence "${sequence.name}" was put away in Apollo, and writes to nobody.`)
    const parts: ShownPart[] = []
    const leftOut: Array<{ name: string; why: LeftOut }> = []
    const seen = new Set<string>()
    for (const value of input.contacts as string[]) {
      const id = value.trim()
      if (seen.has(id)) { leftOut.push({ name: id, why: 'twice' }); continue }
      seen.add(id)
      const one = await contactThere(ask, id).catch((error: unknown) => { if (hasCode(error) && error.code === 'not_found') return null; throw error })
      const why = one ? whyNot(one, sequence.id, input) : 'not_there'
      const name = one ? [nameOf(one), textOf(one.email)].filter(isText).join(', ') : id
      // a try that was begun may have added them already
      if (why !== null && !(known && why === 'is_so_already')) leftOut.push({ name, why })
      else parts.push({ to: name, raw: { contact: id, sequence: sequence.id, mailbox: mailbox.id } })
    }
    if (parts.length === 0) throw new BadInput(`Nobody of them can come into this sequence: ${[...new Set(leftOut.map(({ why }) => WHY[why]))].join(', ')}.`)
    return { as: { name: mailbox.email }, parts, people: parts.length, leftOut, facts: [{ kind: 'goes_to', value: sequence.active === true && input.isPaused !== true ? sequence.name : `${sequence.name} (it writes nothing until somebody starts it in Apollo)` }] }
  },
}
const WHY: Readonly<Record<LeftOut, string>> = {
  wants_none: 'they want no mail', no_address: 'they have no mail address', bounced: 'mail to them comes back', not_there: 'Apollo does not know them', twice: 'they stand there twice', not_allowed: 'the account may not', closed: 'it is closed', is_so_already: 'they are in it already',
  not_checked: 'nobody has checked the mail address ("evenUnverified")', in_another: 'they are or were in another sequence ("evenInOthers", "evenAfterOthers")', no_marketing: 'they get no marketing mail', no_consent: 'they have not said yes to such mail',
}

export const CHOICES: ChoicesOf = {
  'stage-of-person': async ({ ask }) => nameOrNumber(await stagesOf(ask, 'people')),
  'stage-of-company': async ({ ask }) => nameOrNumber(await stagesOf(ask, 'companies')),
  'stage-of-deal': async ({ ask }) => nameOrNumber(await stagesOf(ask, 'deals')),
  'list-of-people': async ({ ask }) => eachOnce(await labelsOf(ask, 'contacts')),
  'list-of-companies': async ({ ask }) => eachOnce(await labelsOf(ask, 'accounts')),
  sequence: async ({ ask }) => nameOrNumber((await sequencesBy(ask, undefined, 2_000)).all.filter(({ archived }) => archived !== true)),
}
