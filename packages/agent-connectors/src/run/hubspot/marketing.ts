/**
 * Campaigns, and the marketing emails that belong to them: written, tried in two versions, counted and sent.
 *
 * - https://developers.hubspot.com/docs/api-reference/latest/marketing/campaigns/guide
 * - https://developers.hubspot.com/docs/api-reference/latest/marketing/marketing-emails/guide
 * - Who wants which mail: https://developers.hubspot.com/docs/api-reference/latest/communication-preferences/guide
 *
 * **To whom an email goes.** A list of HubSpot changes by itself, so between the yes of a person and the moment in which HubSpot sends, other people can
 * have come into it. So the people are read one by one before the yes: who is in the lists, who wants none, whose address is gone. A person sees how
 * many are left, and exactly these get a list of their own, which nothing changes by itself. If one of them has said no meanwhile, nothing goes out.
 */
import { BadInput, ChangedThere, NotReady } from '../../calls/fill.ts'
import { asText } from '../../calls/html.ts'
import { isObject, type Json, type JsonObject } from '../../json.ts'
import { preparedOnce } from '../asking.ts'
import { asAsked, asHtml, attemptAt, CLOCKS_MS, filled, inAnswer, isText, NOTHING_BEGUN, stillComing, versionOf, withId } from '../common.ts'
import type { AppFunction, FunctionParts, PrepareParts } from '../index.ts'
import { amountFrom, quantityFrom } from '../money.ts'
import type { Show, ShownBefore, ShownPart } from '../shown.ts'
import { nameFrom } from './kinds.ts'
import { type Asks, inParts, isStillThat, listOf, numberOf, numbersOf, QUESTION, readAll, type Row, textOr } from './shared.ts'

const CAMPAIGNS = '/marketing/campaigns/2026-09'
const EMAILS = '/marketing/emails/2026-09'
const LISTS = '/crm/lists/2026-09'
type Paged<T> = { results: T[]; total?: number; paging?: { next?: { after?: string } } }

// ── Campaigns ─────────────────────────────────────────────────────────────────────────────────

const CAMPAIGN: Readonly<Record<string, string>> = { name: 'hs_name', startsOn: 'hs_start_date', endsOn: 'hs_end_date', state: 'hs_campaign_status', audience: 'hs_audience', notes: 'hs_notes', currency: 'hs_currency_code', owner: 'hs_owner', utm: 'hs_utm' }
const CAMPAIGN_NAMES = [...Object.values(CAMPAIGN), 'hs_budget_items_sum_amount', 'hs_spend_items_sum_amount'].join(',')
interface Campaign { id: string; properties: Record<string, string | null>; createdAt: string; updatedAt: string }
const day = (value: string | null | undefined): string | null => (value ? (/^\d+$/.test(value) ? new Date(Number(value)).toISOString() : value).slice(0, 10) : null)
const campaignFrom = ({ id, properties: at, createdAt, updatedAt }: Campaign): JsonObject => ({
  campaign: id, name: at.hs_name ?? '', state: textOr(at.hs_campaign_status), startsOn: day(at.hs_start_date), endsOn: day(at.hs_end_date), audience: textOr(at.hs_audience), notes: textOr(at.hs_notes), owner: textOr(at.hs_owner), utm: textOr(at.hs_utm),
  currency: textOr(at.hs_currency_code), budget: amountFrom(at.hs_budget_items_sum_amount, at.hs_currency_code ?? undefined), spent: amountFrom(at.hs_spend_items_sum_amount, at.hs_currency_code ?? undefined), madeAt: createdAt, changedAt: updatedAt,
})
/** Its number is a long name with dashes. */
function campaignOf(value: Json | undefined): string {
  if (typeof value !== 'string' || !/^[0-9a-fA-F-]{8,64}$/.test(value)) throw new BadInput('"campaign" has to be the number of a campaign, as "find-campaigns" says it.')
  return value
}
export async function campaigns({ ask }: Asks, asked: { words?: string; sort?: string }, limit: number): Promise<Campaign[]> {
  const found: Campaign[] = []
  for (let after: string | undefined; ;) {
    const { value } = await ask({ method: 'GET', path: CAMPAIGNS, query: { name: '${input.words}', sort: '${input.sort}', properties: '${input.names}', limit: 100, after: '${input.after}' } }, { ...asked, names: CAMPAIGN_NAMES, ...(after !== undefined && { after }) })
    const { results, paging } = value as unknown as Paged<Campaign>
    found.push(...results)
    after = paging?.next?.after
    if (after === undefined || found.length > limit) return found
  }
}
const findCampaigns: AppFunction = async (parts) => ({ campaigns: (await campaigns(parts, { sort: '-createdAt', ...(isText(parts.input.words) && { words: parts.input.words.trim() }) }, parts.limit)).map(campaignFrom) })
const readOne = async ({ ask }: Asks, campaign: string): Promise<Campaign> => (await ask({ method: 'GET', path: `${CAMPAIGNS}/{campaign}`, query: { properties: '${input.names}' } }, { campaign, names: CAMPAIGN_NAMES })).value as unknown as Campaign
const readCampaign: AppFunction = async (parts) => campaignFrom(await readOne(parts, campaignOf(parts.input.campaign)))
function campaignValues(input: JsonObject): JsonObject {
  if (isText(input.startsOn) && isText(input.endsOn) && input.startsOn > input.endsOn) throw new BadInput('The campaign ends before it begins.')
  if (isText(input.currency) && !/^[A-Z]{3}$/.test(input.currency)) throw new BadInput('A currency has three capital letters, such as "EUR".')
  return Object.fromEntries(Object.entries(CAMPAIGN).flatMap(([name, property]): Array<[string, Json]> => (input[name] === undefined ? [] : [[property, input[name] ?? '']])))
}
const makeCampaign: AppFunction = async ({ input, ask }) => campaignFrom((await ask({ method: 'POST', path: CAMPAIGNS, body: { properties: '${input.values}' } }, { values: campaignValues(input) })).value as unknown as Campaign)
const madeCampaign: AppFunction = async (parts) => {
  const from = Date.parse(attemptAt(parts.run)) - CLOCKS_MS
  return { found: (await campaigns(parts, { words: String(parts.input.name), sort: '-createdAt' }, 100)).filter(({ properties, createdAt }) => properties.hs_name === parts.input.name && Date.parse(createdAt) >= from).map(campaignFrom) }
}
const changeCampaign: AppFunction = async (parts) => {
  const { input, ask, run } = parts
  const values = campaignValues(input)
  if (Object.keys(values).length === 0) throw new BadInput('Say what to change: the input has nothing beside the campaign.')
  const campaign = campaignOf(input.campaign)
  if (isText(run.version ?? undefined)) isStillThat(run.version, (await readOne(parts, campaign)).updatedAt)
  return campaignFrom((await ask({ method: 'PATCH', path: `${CAMPAIGNS}/{campaign}`, body: { properties: '${input.values}' } }, { campaign, values })).value as unknown as Campaign)
}
const changedCampaign: AppFunction = async (parts) => {
  const there = await readOne(parts, campaignOf(parts.input.campaign))
  const isSo = Object.entries(campaignValues(parts.input)).every(([name, value]) => (name.endsWith('_date') ? day(there.properties[name]) ?? '' : (there.properties[name] ?? '')) === String(value))
  return { found: isSo ? [campaignFrom(there)] : [] }
}
/** What belongs to it stays: its emails, its forms and its pages. */
const deleteCampaign: AppFunction = async (parts) => {
  const { id } = withId(await readOne(parts, campaignOf(parts.input.campaign)), 'the number of the campaign')
  await parts.ask({ method: 'DELETE', path: `${CAMPAIGNS}/{campaign}` }, { campaign: id })
  return { campaign: id }
}
const deletedCampaign: AppFunction = async ({ input, ask }) => {
  const campaign = campaignOf(input.campaign)
  return { found: (await ask({ method: 'GET', path: `${CAMPAIGNS}/{campaign}` }, { campaign }, { takes: [404] })).status === 404 ? [{ campaign }] : [] }
}
/** A number that stands in the answer twice: how many people somebody touched, and what came of it. Not every account may see the money. */
const readCampaignNumbers: AppFunction = async (parts) => {
  const { input, ask, note } = parts
  const values = { campaign: campaignOf(input.campaign), ...(isText(input.since) && { since: input.since }), ...(isText(input.until) && { until: input.until }) }
  const query = { startDate: '${input.since}', endDate: '${input.until}' }
  const { value } = await ask({ method: 'GET', path: `${CAMPAIGNS}/{campaign}/reports/metrics`, query }, values)
  const { sessions = 0, newContactsFirstTouch = 0, newContactsLastTouch = 0, influencedContacts = 0 } = value as Record<string, number>
  const { status, value: money } = await ask({ method: 'GET', path: `${CAMPAIGNS}/{campaign}/reports/revenue`, query }, values, { takes: [403] })
  if (status === 403) note('The account of the connection may not see the revenue of a campaign.')
  const { currencyCode, dealAmount, dealsNumber, revenueAmount } = (status === 403 ? {} : (money ?? {})) as Record<string, string | number | undefined>
  const currency = currencyCode === undefined ? null : String(currencyCode)
  return {
    campaign: values.campaign, visits: sessions, newContactsFirst: newContactsFirstTouch, newContactsLast: newContactsLastTouch, contacts: influencedContacts, deals: dealsNumber === undefined ? null : Number(dealsNumber),
    dealAmount: amountFrom(dealAmount ?? null, currency ?? undefined), revenue: amountFrom(revenueAmount ?? null, currency ?? undefined), currency,
  }
}

// ── Emails ────────────────────────────────────────────────────────────────────────────────────

interface Email {
  id: string
  name?: string
  subject?: string
  state?: string
  type?: string
  isAb?: boolean
  isPublished?: boolean
  archived?: boolean
  createdAt?: string
  updatedAt?: string
  publishDate?: string
  publishedAt?: string
  clonedFrom?: string
  campaign?: string
  campaignName?: string
  language?: string
  from?: { fromName?: string; replyTo?: string; customReplyTo?: string }
  to?: { contactIds?: Sides; contactIlsLists?: Sides; suppressGraymail?: boolean; limitSendFrequency?: boolean }
  subscriptionDetails?: { subscriptionId?: string; subscriptionName?: string }
  testing?: { isAbVariation?: boolean; testId?: string; abTestPercentage?: number; hoursToWait?: number; abSuccessMetric?: string }
  content?: { widgets?: Record<string, { body?: JsonObject }>; plainTextVersion?: string; templatePath?: string } & JsonObject
}
interface Sides { include?: string[]; exclude?: string[] }
const WINS_BY: Readonly<Record<string, string>> = { opens: 'OPENS_BY_DELIVERED', clicks: 'CLICKS_BY_DELIVERED', clicks_of_opens: 'CLICKS_BY_OPENS' }

const stateOf = ({ state = '', publishDate }: Email, now: Date): string => {
  if (/DRAFT/.test(state)) return 'draft'
  if (/^AUTOMATED|^RSS|^BLOG/.test(state)) return 'by_itself'
  if (/OR_/.test(state)) return publishDate && Date.parse(publishDate) > now.getTime() ? 'planned' : 'sent'
  if (/^SCHEDULED/.test(state)) return 'planned'
  if (/PROCESSING|SENDING/.test(state)) return 'on_its_way'
  return state === 'ERROR' ? 'failed' : 'sent'
}
/** What people read in it: each block with a text of its own, by the name that HubSpot has for it. */
const textsOf = ({ content = {} }: Email): Array<{ place: string; text: string }> =>
  Object.entries((content.widgets ?? {}) as Record<string, { body?: JsonObject }>).flatMap(([place, { body = {} }]) => { const text = typeof body.html === 'string' ? asText(body.html) : typeof body.value === 'string' ? body.value : null; return text !== null ? [{ place, text }] : [] })
const emailFrom = (one: Email, now: Date): JsonObject => ({
  email: one.id, name: one.name ?? '', subject: textOr(one.subject), state: stateOf(one, now), fromName: textOr(one.from?.fromName), from: textOr(one.from?.replyTo), replyTo: textOr(one.from?.customReplyTo), lists: one.to?.contactIlsLists?.include ?? [], notLists: one.to?.contactIlsLists?.exclude ?? [],
  leavesOutUnengaged: one.to?.suppressGraymail === true, limitsFrequency: one.to?.limitSendFrequency === true, subscription: textOr(one.subscriptionDetails?.subscriptionId), subscriptionName: textOr(one.subscriptionDetails?.subscriptionName),
  campaign: textOr(one.campaign), campaignName: textOr(one.campaignName), language: textOr(one.language), goesOutAt: textOr(one.publishDate), sentAt: textOr(one.publishedAt), isTestVersion: one.testing?.isAbVariation === true, copyOf: textOr(one.clonedFrom),
  madeAt: textOr(one.createdAt), changedAt: textOr(one.updatedAt), texts: textsOf(one),
})
async function emails({ ask }: Asks, asked: JsonObject, limit: number): Promise<Email[]> {
  const found: Email[] = []
  for (let after: string | undefined; ;) {
    const { value } = await ask({ method: 'GET', path: EMAILS, query: { createdAfter: '${input.madeSince}', isPublished: '${input.isOut}', campaign: '${input.campaign}', sort: '-createdAt', limit: 100, after: '${input.after}' } }, { ...asked, ...(after !== undefined && { after }) })
    const { results, paging } = value as unknown as Paged<Email>
    found.push(...results)
    after = paging?.next?.after
    if (after === undefined || found.length > limit) return found
  }
}
const FIND_AT_MOST = 1_000
const findEmails: AppFunction = async (parts) => {
  const { input, limit, now } = parts
  const words = isText(input.words) ? input.words.trim().toLowerCase().split(/\s+/) : []
  const asked = { ...(isText(input.madeSince) && { madeSince: input.madeSince }), ...(typeof input.isOut === 'boolean' && { isOut: input.isOut }), ...(input.campaign !== undefined && { campaign: campaignOf(input.campaign) }) }
  // HubSpot takes no words here, so they are looked for in the newest ones
  const all = await emails(parts, asked, words.length > 0 ? FIND_AT_MOST : limit)
  if (words.length > 0 && all.length > FIND_AT_MOST) parts.note(`Looked for in the ${FIND_AT_MOST} newest emails. There are more: say since when it was made.`)
  return { emails: all.filter(({ name = '', subject = '' }) => words.every((word) => `${name} ${subject}`.toLowerCase().includes(word))).map((one) => { const { texts: _, ...head } = emailFrom(one, now()); return head }) }
}
const emailOf = async ({ ask }: Asks, email: string): Promise<Email> => asAsked((await ask({ method: 'GET', path: `${EMAILS}/{email}` }, { email })).value as unknown as Email, email)
/** The other version of a test, or null. */
async function otherOf({ ask }: Asks, { id, isAb, testing }: Email): Promise<Email | null> {
  if (isAb !== true && testing?.testId === undefined) return null
  const { status, value } = await ask({ method: 'GET', path: `${EMAILS}/{email}/ab-test/get-variation` }, { email: id }, { takes: [404] })
  return status === 404 || !isObject(value) || String(value.id) === id ? null : (value as unknown as Email)
}
const whole = async (parts: Asks & Pick<PrepareParts, 'now'>, one: Email): Promise<JsonObject> => {
  const other = await otherOf(parts, one)
  const { testing } = one
  return { ...emailFrom(one, parts.now()), testVersion: other?.id ?? null, test: other && testing ? { share: testing.abTestPercentage ?? null, hours: testing.hoursToWait ?? null, winsBy: Object.entries(WINS_BY).find(([, its]) => its === testing.abSuccessMetric)?.[0] ?? null } : null }
}
const readEmail: AppFunction = async (parts) => whole(parts, await emailOf(parts, numberOf(parts.input.email, 'email')))

/** The input as HubSpot takes it. The texts take the place of those that stand there, so everything beside them keeps its look. */
function emailValues(input: JsonObject, there: Email | null): JsonObject {
  const values: JsonObject = {}
  if (isText(input.name)) values.name = input.name
  if (isText(input.subject)) values.subject = input.subject
  if (isText(input.language)) values.language = input.language
  if (input.campaign !== undefined) values.campaign = input.campaign === null ? '' : campaignOf(input.campaign)
  if (isText(input.subscription)) values.subscriptionDetails = { subscriptionId: numberOf(input.subscription, 'subscription') }
  const from = { ...(isText(input.fromName) && { fromName: input.fromName }), ...(isText(input.from) && { replyTo: input.from }), ...(isText(input.replyTo) && { customReplyTo: input.replyTo }) }
  if (Object.keys(from).length > 0) values.from = { ...there?.from, ...from }
  const { lists, notLists, leavesOutUnengaged, limitsFrequency } = input
  if ([lists, notLists, leavesOutUnengaged, limitsFrequency].some((one) => one !== undefined)) {
    const { contactIlsLists = {} } = there?.to ?? {}
    values.to = {
      ...(there?.to as JsonObject | undefined), contactIlsLists: { include: lists === undefined ? (contactIlsLists.include ?? []) : numbersOf(lists, 'lists'), exclude: notLists === undefined ? (contactIlsLists.exclude ?? []) : numbersOf(notLists, 'notLists') },
      ...(typeof leavesOutUnengaged === 'boolean' && { suppressGraymail: leavesOutUnengaged }), ...(typeof limitsFrequency === 'boolean' && { limitSendFrequency: limitsFrequency }),
    }
  }
  const texts = listOf<{ place: string; text: string }>(input.texts)
  if (texts.length > 0) {
    const widgets = structuredClone((there?.content?.widgets ?? {}) as Record<string, { body?: JsonObject }>)
    for (const { place, text } of texts) {
      const widget = Object.hasOwn(widgets, place) ? widgets[place] : undefined
      if (!widget?.body || (typeof widget.body.html !== 'string' && typeof widget.body.value !== 'string')) throw new BadInput(`This email has no text "${place}". ${textsOf(there ?? { id: '' }).length > 0 ? `It has ${textsOf(there!).map((one) => `"${one.place}"`).slice(0, 20).join(', ')}.` : 'It has none that can be changed from here.'}`)
      if (typeof widget.body.html === 'string') widget.body.html = `<p>${asHtml(text)}</p>`
      else widget.body.value = text
    }
    // the plain text is made of them again
    values.content = { ...there!.content, widgets: widgets as unknown as Json, plainTextVersion: '' }
  }
  return values
}
const newerThan = async (parts: FunctionParts, is: (one: Email) => boolean): Promise<Email[]> => {
  const from = new Date(Date.parse(attemptAt(parts.run)) - CLOCKS_MS).toISOString()
  return (await emails(parts, { madeSince: from }, 100)).filter((one) => is(one) && Date.parse(one.createdAt ?? '') >= Date.parse(from))
}
const makeEmail: AppFunction = async (parts) => {
  const { input, ask } = parts
  const { value } = await ask({ method: 'POST', path: EMAILS, body: '${input.values}' }, { values: { ...emailValues(input, null), templatePath: input.template! } })
  return whole(parts, value as unknown as Email)
}
const madeEmail: AppFunction = async (parts) => ({ found: await Promise.all((await newerThan(parts, ({ name, clonedFrom }) => name === parts.input.name && !clonedFrom)).slice(0, 1).map((one) => whole(parts, one))) })
/** Nobody changes what is on its way or has arrived. */
function isDraft(one: Email, now: Date): void {
  const state = stateOf(one, now)
  if (state === 'planned') throw new BadInput('This email goes out by itself soon. Stop it first with "stop-marketing-email".')
  if (state === 'by_itself') throw new BadInput('A workflow of HubSpot sends this email by itself. It is changed there.')
  if (state !== 'draft') throw new BadInput('This email has been sent. Copy it with "copy-marketing-email", and change the copy.')
}
const patch = ({ ask }: Pick<FunctionParts, 'ask'>, email: string, values: JsonObject, how: { prepares?: true; mayRepeat?: true } = {}) => ask({ method: 'PATCH', path: `${EMAILS}/{email}`, body: '${input.values}' }, { email, values }, how)
const changeEmail: AppFunction = async (parts) => {
  const { input, now, run } = parts
  const there = await emailOf(parts, numberOf(input.email, 'email'))
  isDraft(there, now())
  isStillThat(run.version, there.updatedAt)
  const values = emailValues(input, there)
  if (Object.keys(values).length === 0) throw new BadInput('Say what to change: the input has nothing beside the email.')
  const { value } = await patch(parts, there.id, values)
  return whole(parts, value as unknown as Email)
}
const isAsWanted = (there: Json | undefined, wanted: Json): boolean => {
  if (isObject(wanted)) return isObject(there) && Object.entries(wanted).every(([name, value]) => isAsWanted(there[name], value))
  if (Array.isArray(wanted)) return JSON.stringify([...listOf<string>(there)].map(String).sort()) === JSON.stringify(wanted.map(String).sort())
  return String(there ?? '') === String(wanted)
}
const changedEmail: AppFunction = async (parts) => {
  const there = await emailOf(parts, numberOf(parts.input.email, 'email'))
  const { content, ...values } = emailValues(parts.input, there)
  const texts = listOf<{ place: string; text: string }>(parts.input.texts)
  const now = new Map(textsOf(there).map(({ place, text }) => [place, text]))
  return { found: isAsWanted(there as unknown as Json, values) && (content === undefined || texts.every(({ place, text }) => now.get(place)?.replace(/\s+/g, ' ').trim() === text.replace(/\s+/g, ' ').trim())) ? [await whole(parts, there)] : [] }
}
const copyEmail: AppFunction = async (parts) => {
  const { input, ask } = parts
  const { value } = await ask({ method: 'POST', path: `${EMAILS}/clone`, body: { id: '${input.email}', cloneName: '${input.name}', language: '${input.language}' } }, { email: numberOf(input.email, 'email'), name: input.name!, ...(isText(input.language) && { language: input.language }) })
  return whole(parts, value as unknown as Email)
}
const copiedEmail: AppFunction = async (parts) => ({ found: await Promise.all((await newerThan(parts, ({ name, clonedFrom }) => name === parts.input.name && String(clonedFrom ?? '') === parts.input.email)).slice(0, 1).map((one) => whole(parts, one))) })

/** A second version, of which a part of the people get each. HubSpot sends the better one to all others. */
const makeTestVersion: AppFunction = async (parts) => {
  const { input, ask, known } = parts
  const there = await emailOf(parts, numberOf(input.email, 'email'))
  isDraft(there, parts.now())
  const before = await otherOf(parts, there)
  // the one of the call before, whose answer was lost
  if (before && !(known !== null && before.name === input.name)) throw new BadInput(`This email has a second version already${filled`: ${before.id}` ?? ''}. Change that one.`)
  emailValues({ ...(input.texts !== undefined && { texts: input.texts }) }, there)
  if (!isText(input.subject) && listOf(input.texts).length === 0) throw new BadInput('Say what is different in the second version: its "subject" or its "texts".')
  await parts.writeDown({ email: there.id })
  // until it says something else, the second version is nothing that anybody sees. But it is there, and the next try would take it for one of somebody else
  const made = () => ask({ method: 'POST', path: `${EMAILS}/ab-test/create-variation`, body: { contentId: '${input.email}', variationName: '${input.name}' } }, { email: there.id, name: input.name! }, { prepares: true })
  const other = before ?? ((await preparedOnce(made(), 'No answer came from HubSpot, and it may have made the second version.')).value as unknown as Email)
  const { share, hours, winsBy } = input
  if ([share, hours, winsBy].some((one) => one !== undefined)) await patch(parts, there.id, { testing: { ...(typeof share === 'number' && { abTestPercentage: share }), ...(typeof hours === 'number' && { hoursToWait: hours }), ...(isText(winsBy) && { abSuccessMetric: WINS_BY[winsBy]! }) } }, { prepares: true, mayRepeat: true })
  const { value } = await patch(parts, inAnswer(other.id, 'the number of the second version'), emailValues({ ...(input.subject !== undefined && { subject: input.subject }), ...(input.texts !== undefined && { texts: input.texts }) }, { ...there, ...other, content: other.content ?? there.content! }), { mayRepeat: true })
  return emailFrom(value as unknown as Email, parts.now())
}
const madeTestVersion: AppFunction = async (parts) => {
  if (parts.known === null) return NOTHING_BEGUN
  const there = await emailOf(parts, numberOf(parts.input.email, 'email'))
  const other = await otherOf(parts, there)
  const values = other && emailValues({ ...(parts.input.subject !== undefined && { subject: parts.input.subject }) }, other)
  return other && other.name === parts.input.name && isAsWanted(other as unknown as Json, values!) ? { found: [emailFrom(other, parts.now())] } : NOTHING_BEGUN
}
const deleteEmail: AppFunction = async (parts) => {
  const there = await emailOf(parts, numberOf(parts.input.email, 'email'))
  isDraft(there, parts.now())
  await parts.ask({ method: 'DELETE', path: `${EMAILS}/{email}` }, { email: there.id })
  return { email: there.id }
}
const deletedEmail: AppFunction = async ({ input, ask }) => {
  const { status, value } = await ask({ method: 'GET', path: `${EMAILS}/{email}` }, { email: numberOf(input.email, 'email') }, { takes: [404] })
  return { found: status === 404 || (value as unknown as Email).archived === true ? [{ email: String(input.email) }] : [] }
}

/** In a hundred, with one place behind the point: "0.4567" is 45.7. */
const percent = (part: number, of: number): string | null => (of === 0 ? null : quantityFrom((Math.round((part / of) * 1_000) / 10).toFixed(1)))
const readEmailNumbers: AppFunction = async (parts) => {
  const { input, ask, now } = parts
  const there = await emailOf(parts, numberOf(input.email, 'email'))
  const [since, until] = [isText(input.since) ? input.since : (there.createdAt ?? new Date(0).toISOString()), isText(input.until) ? input.until : now().toISOString()]
  const { value } = await ask({ method: 'GET', path: `${EMAILS}/statistics/list`, query: { emailIds: '${input.email}', startTimestamp: '${input.since}', endTimestamp: '${input.until}' } }, { email: there.id, since, until })
  const { counters = {} } = ((value as JsonObject).aggregate ?? {}) as { counters?: Record<string, number> }
  const of = (name: string): number => counters[name] ?? 0
  return {
    email: there.id, name: there.name ?? '', state: stateOf(there, now()), sentAt: textOr(there.publishedAt), sent: of('sent'), delivered: of('delivered'), opened: of('open'), clicked: of('click'), replied: of('reply'), bounced: of('bounce'), unsubscribed: of('unsubscribed'), spam: of('spamreport'), notSent: of('notsent') + of('dropped'),
    openedPercent: percent(of('open'), of('delivered')), clickedPercent: percent(of('click'), of('delivered')), bouncedPercent: percent(of('bounce'), of('sent')),
  }
}

// ── To whom it goes ───────────────────────────────────────────────────────────────────────────

/** So many can be read one by one before a person has waited too long. HubSpot itself sends to more. */
const MOST_PEOPLE = 5_000
const MEMBERS = 250
interface ListHead { listId: string; name: string; processingType: string; objectTypeId: string }
const listOfId = async ({ ask }: Asks, list: string): Promise<ListHead> => ((await ask({ method: 'GET', path: `${LISTS}/{list}` }, { list })).value as unknown as { list: ListHead }).list
/** Everybody in it, each once, also when somebody comes or goes while it is read. */
export async function membersOf({ ask }: Asks, list: string, most = MOST_PEOPLE): Promise<Set<string>> {
  const all = new Set<string>()
  for (let after: string | undefined; ;) {
    const { value } = await ask({ method: 'GET', path: `${LISTS}/{list}/memberships`, query: { limit: MEMBERS, after: '${input.after}' } }, { list, ...(after !== undefined && { after }) })
    const { results, paging } = value as unknown as Paged<{ recordId: string }>
    for (const { recordId } of results) all.add(String(inAnswer(recordId, 'the number of a contact')))
    after = paging?.next?.after
    if (after === undefined || all.size > most) return all
  }
}
const CONSENT = 100
/** What each address has said about this kind of mail: https://developers.hubspot.com/docs/api-reference/latest/communication-preferences/guide */
async function saidBy({ ask }: Asks, addresses: readonly string[], subscription: string): Promise<Map<string, 'yes' | 'no' | null>> {
  const all = new Map<string, 'yes' | 'no' | null>()
  for (const some of inParts(addresses, CONSENT)) {
    const { value } = await ask({ method: 'POST', path: '/communication-preferences/2026-09/statuses/batch/read', query: { channel: 'EMAIL' }, body: { inputs: '${input.addresses}' } }, { addresses: some }, QUESTION)
    for (const { subscriberIdString: who, statuses } of (value as unknown as { results: Array<{ subscriberIdString: string; statuses: Array<{ subscriptionId: number | string; status: string }> }> }).results) {
      const its = statuses.find(({ subscriptionId }) => String(subscriptionId) === subscription)?.status
      all.set(who.toLowerCase(), its === 'SUBSCRIBED' ? 'yes' : its === 'UNSUBSCRIBED' ? 'no' : null)
    }
  }
  return all
}
const PERSON = ['firstname', 'lastname', 'email']
const PERSON_NAMES = [...PERSON, 'hs_email_optout', 'hs_marketable_status', 'hs_email_hard_bounce_reason_enum']
interface Reached { people: Array<{ contact: string; to: string }>; leftOut: NonNullable<ShownBefore['leftOut']> }
/** Who of these gets it, and why the others do not. */
async function reached(parts: Asks, ids: readonly string[], subscription: string, evenWithoutConsent: boolean): Promise<Reached> {
  const rows = new Map((await readAll(parts, 'contacts', ids, PERSON_NAMES)).map((one): [string, Row] => [one.id, one]))
  const leftOut: Reached['leftOut'] = []
  const open: Array<{ contact: string; to: string; mail: string }> = []
  const seen = new Set<string>()
  for (const id of ids) {
    const at = rows.get(id)?.properties
    const mail = at?.email?.trim() || null
    const name = at ? [nameFrom(at, PERSON.with(2, '')), mail].filter(Boolean).join(', ') || id : id
    const why = !at ? 'not_there' : mail === null ? 'no_address' : at.hs_email_optout === 'true' ? 'wants_none' : at.hs_email_hard_bounce_reason_enum ? 'bounced' : at.hs_marketable_status === 'false' ? 'no_marketing' : seen.has(mail.toLowerCase()) ? 'twice' : null
    if (why !== null) { leftOut.push({ name, why }); continue }
    seen.add(mail!.toLowerCase())
    open.push({ contact: id, to: name, mail: mail! })
  }
  const said = await saidBy(parts, open.map(({ mail }) => mail), subscription)
  const people: Reached['people'] = []
  for (const { contact, to, mail } of open) {
    const its = said.get(mail.toLowerCase()) ?? null
    if (its === 'yes' || (its === null && evenWithoutConsent)) people.push({ contact, to })
    else leftOut.push({ name: to, why: its === 'no' ? 'wants_none' : 'no_consent' })
  }
  return { people, leftOut }
}
/** What people read, and of what kind it is. To whom it goes is not in it: that stands in the list of the people. */
const versionFor = (all: readonly Email[]): Promise<string> => versionOf(all.map(({ id, subject, from, subscriptionDetails, content, testing }) => [id, subject ?? null, (from ?? null) as Json, subscriptionDetails?.subscriptionId ?? null, (content ?? null) as Json, (testing ?? null) as Json]))
/** An email that nobody can count beforehand does not go out from here. */
function canBeCounted({ to, subscriptionDetails, type, subject, from }: Email): string {
  if (type !== undefined && !/^(AB|BATCH|LOCALTIME)_EMAIL$/.test(type)) throw new BadInput('This email is not one that goes to a list at once. A workflow or a program of HubSpot sends it.')
  if (!isText(subject)) throw new BadInput('This email has no subject.')
  if (!isText(from?.replyTo) || !isText(from?.fromName)) throw new BadInput('This email does not say from whom it comes. Say "fromName" and "from" first.')
  if (to?.suppressGraymail === true) throw new BadInput('This email leaves out people who do not read their mail, and only HubSpot knows who that is. So nobody can say to how many it goes. Change it first: "leavesOutUnengaged" is false.')
  if (to?.limitSendFrequency === true) throw new BadInput('This email leaves out people who have had much mail lately, and only HubSpot knows who that is. So nobody can say to how many it goes. Change it first: "limitsFrequency" is false.')
  if (!isText(subscriptionDetails?.subscriptionId)) throw new BadInput('This email does not say of which kind it is ("subscription"), so nobody can see who wants it.')
  return subscriptionDetails.subscriptionId
}
const shownEmail = (one: Email): ShownPart => ({ title: one.subject ?? '', text: textsOf(one).map(({ text }) => text).filter(Boolean).join('\n\n') || asText(String(one.content?.plainTextVersion ?? '')) })
const emailToSend: Show = async (parts) => {
  const { input, now } = parts
  const there = await emailOf(parts, numberOf(input.email, 'email'))
  // it is under way or done already: what was seen stands in the approval, and nothing new can be shown
  if (parts.known !== null && stateOf(there, now()) !== 'draft') return { parts: [] }
  isDraft(there, now())
  const subscription = canBeCounted(there)
  if (isText(input.at) && Date.parse(input.at) <= now().getTime()) throw new BadInput('The time in "at" is over.')
  const { include = [], exclude = [] } = there.to?.contactIlsLists ?? {}
  if (include.length + (there.to?.contactIds?.include?.length ?? 0) === 0) throw new BadInput('This email goes to nobody. Say its "lists" first.')
  const heads = await Promise.all(include.map((one) => listOfId(parts, one)))
  const [ids, not] = [new Set(there.to?.contactIds?.include?.map(String) ?? []), new Set(there.to?.contactIds?.exclude?.map(String) ?? [])]
  for (const list of include) for (const one of await membersOf(parts, list)) ids.add(one)
  for (const list of exclude) for (const one of await membersOf(parts, list, Number.MAX_SAFE_INTEGER)) not.add(one)
  const wanted = [...ids].filter((one) => !not.has(one))
  if (wanted.length > MOST_PEOPLE) throw new BadInput(`More than ${MOST_PEOPLE} people are in these lists. So many cannot be looked at one by one here: send it in HubSpot, or in parts with smaller lists.`)
  const { people, leftOut } = await reached(parts, wanted, subscription, input.evenWithoutConsent === true)
  if (people.length === 0) throw new BadInput(wanted.length === 0 ? 'Nobody is in these lists.' : `Nobody of the ${wanted.length} people in these lists can get it: none of them has said yes to it, or has an address that takes mail.`)
  const other = await otherOf(parts, there)
  return {
    as: { name: there.from!.fromName!, handle: there.from!.replyTo! },
    parts: [{ ...shownEmail(there), raw: { email: there.id, version: await versionFor([there, ...(other ? [other] : [])]) } }, ...(other ? [shownEmail(other)] : []), ...people.map(({ contact, to }): ShownPart => ({ to, raw: { contact } }))],
    people: people.length, leftOut,
    facts: [
      ...heads.map(({ name }) => ({ kind: 'goes_to' as const, value: name })), ...(isText(there.campaignName) ? [{ kind: 'belongs_to' as const, value: there.campaignName }] : []), ...(isText(input.at) ? [{ kind: 'at' as const, value: input.at }] : []),
    ],
  }
}

/** The list of its own, which holds exactly those whom a person has seen. Its name is there once only. */
async function ownList(parts: FunctionParts, name: string, people: readonly string[]): Promise<string> {
  const { ask, known } = parts
  let list: string | null = isObject(known) ? textOr(known.list) : null
  if (list === null && known !== null) {
    const { status, value } = await ask({ method: 'GET', path: `${LISTS}/object-type-id/0-1/name/{name}` }, { name }, { takes: [404] })
    if (status !== 404) list = String(inAnswer((value as unknown as { list: ListHead }).list.listId, 'the number of the list'))
  }
  list ??= String(inAnswer(((await ask({ method: 'POST', path: `${LISTS}/`, body: { name: '${input.name}', objectTypeId: '0-1', processingType: 'MANUAL' } }, { name }, { prepares: true })).value as unknown as { list: ListHead }).list.listId, 'the number of the list'))
  for (const some of inParts(people, 1_000)) {
    const { value } = await ask({ method: 'PUT', path: `${LISTS}/{list}/memberships/add`, body: '${input.people}' }, { list, people: [...some] }, { prepares: true, mayRepeat: true })
    const { recordIdsMissing: lost = [] } = value as unknown as { recordIdsMissing?: string[] }
    if (lost.length > 0) throw new ChangedThere(`${lost.length} of the people whom somebody has said yes to are not there any more. Look at it again.`)
  }
  const there = await membersOf(parts, list, Number.MAX_SAFE_INTEGER)
  if (there.size !== people.length || people.some((one) => !there.has(one))) throw new NotReady('HubSpot has not put all people into the list yet.')
  return list
}
const sendEmail: AppFunction = async (parts) => {
  const { input, run, agreed, known, now, ask, writeDown } = parts
  if (isObject(known?.answer)) return known.answer
  const [first] = agreed?.parts ?? []
  const raw = first?.raw as { email: string; version: string } | undefined
  if (!raw) throw new TypeError('nothing that was agreed')
  const people = agreed!.parts.flatMap(({ raw: its }) => (isText(its?.contact) ? [its.contact] : []))
  const there = await emailOf(parts, raw.email)
  const other = await otherOf(parts, there)
  const answer = (one: Email, list: string): JsonObject => ({ email: one.id, state: stateOf(one, now()), people: people.length, list, goesOutAt: textOr(one.publishDate) ?? (isText(input.at) ? input.at : null) })
  if (known !== null && stateOf(there, now()) !== 'draft') return answer(there, String(known.list ?? ''))
  isDraft(there, now())
  if ((await versionFor([there, ...(other ? [other] : [])])) !== raw.version) throw new ChangedThere('Somebody has changed the email since. Look at it again.')
  const subscription = known === null ? canBeCounted(there) : there.subscriptionDetails!.subscriptionId!
  // consent is looked at once more, right before it goes: whoever has said no meanwhile gets nothing, and then nobody does
  const { people: still } = await reached(parts, people, subscription, input.evenWithoutConsent === true)
  if (still.length !== people.length) throw new ChangedThere(`${people.length - still.length} of the ${people.length} people do not want it any more, or cannot get it. Nothing was sent. Look at it again.`)
  const before = (isObject(known?.before) ? known.before : { to: there.to ?? null, publishDate: there.publishDate ?? null }) as JsonObject
  const notes = { begunAt: now().toISOString(), before, people: people.length }
  await writeDown(notes)
  const list = await ownList(parts, `Nexgile ${run.attempt}`, people)
  await writeDown({ ...notes, list })
  await patch(parts, there.id, { to: { contactIds: { include: [], exclude: [] }, contactIlsLists: { include: [list], exclude: [] }, suppressGraymail: false, limitSendFrequency: false }, sendOnPublish: !isText(input.at), ...(isText(input.at) && { publishDate: input.at }) }, { prepares: true, mayRepeat: true })
  await writeDown({ ...notes, list, begunAt: now().toISOString(), isOnItsWay: true })
  const { status, value } = await ask({ method: 'POST', path: `${EMAILS}/{email}/publish` }, { email: there.id }, { takes: [400, 403], hasDone: (answer) => !isObject(answer) || !isText(answer.message) })
  if (status >= 400) {
    // as it was: the email belongs to the company again, and the list of our own is of no use
    await patch(parts, there.id, { ...(before.to !== null && { to: before.to! }), sendOnPublish: true }, { prepares: true, mayRepeat: true })
    await ask({ method: 'DELETE', path: `${LISTS}/{list}` }, { list }, { prepares: true, mayRepeat: true, takes: [404] })
    throw new BadInput(status === 403 ? 'HubSpot sends no email for a program in this account. That needs Marketing Hub Enterprise and the right "marketing-email". The email is a draft as before: a person sends it in HubSpot.' : `HubSpot does not send it: ${String((value as JsonObject | undefined)?.message ?? 'it does not say why.')} The email is a draft as before.`)
  }
  const sent = answer(await emailOf(parts, there.id), list)
  await writeDown({ ...notes, list, answer: sent })
  return sent
}
const sentEmail: AppFunction = async (parts) => {
  const { known, input, now } = parts
  if (known === null) return NOTHING_BEGUN
  const there = await emailOf(parts, numberOf(input.email, 'email'))
  if (isObject(known.answer)) return { found: [known.answer] }
  if (stateOf(there, now()) !== 'draft') return { found: [{ email: there.id, state: stateOf(there, now()), people: known.people ?? null, list: textOr(known.list), goesOutAt: textOr(there.publishDate) }] }
  if (known.isOnItsWay === true && stillComing(now(), known.begunAt) > 0) throw new NotReady('No answer came from HubSpot, and it may still be at work on the email.')
  return NOTHING_BEGUN
}
/** Only what has not gone out can be stopped. */
const stopEmail: AppFunction = async (parts) => {
  const { input, ask, now } = parts
  const there = await emailOf(parts, numberOf(input.email, 'email'))
  const state = stateOf(there, now())
  if (state === 'draft') return { email: there.id, state }
  if (state !== 'planned') throw new BadInput('This email is on its way or has arrived. Nobody can call it back.')
  await ask({ method: 'POST', path: `${EMAILS}/{email}/unpublish` }, { email: there.id }, { mayRepeat: true })
  const after = await emailOf(parts, there.id)
  return { email: there.id, state: stateOf(after, now()) }
}
const stoppedEmail: AppFunction = async (parts) => {
  const there = await emailOf(parts, numberOf(parts.input.email, 'email'))
  return { found: stateOf(there, parts.now()) === 'draft' ? [{ email: there.id, state: 'draft' }] : [] }
}

export const RUN: Readonly<Record<string, AppFunction>> = {
  'find-campaigns': findCampaigns, 'read-campaign': readCampaign, 'make-campaign': makeCampaign, 'made-campaign': madeCampaign, 'change-campaign': changeCampaign, 'changed-campaign': changedCampaign, 'delete-campaign': deleteCampaign, 'deleted-campaign': deletedCampaign, 'read-campaign-numbers': readCampaignNumbers,
  'find-marketing-emails': findEmails, 'read-marketing-email': readEmail, 'make-marketing-email': makeEmail, 'made-marketing-email': madeEmail, 'change-marketing-email': changeEmail, 'changed-marketing-email': changedEmail,
  'copy-marketing-email': copyEmail, 'copied-marketing-email': copiedEmail, 'make-test-version': makeTestVersion, 'made-test-version': madeTestVersion, 'delete-marketing-email': deleteEmail, 'deleted-marketing-email': deletedEmail, 'read-email-numbers': readEmailNumbers,
  'send-marketing-email': sendEmail, 'sent-marketing-email': sentEmail, 'stop-marketing-email': stopEmail, 'stopped-marketing-email': stoppedEmail,
}
export const SHOW: Readonly<Record<string, Show>> = { 'email-to-send': emailToSend }
