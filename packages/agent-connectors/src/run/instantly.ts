/**
 * Instantly: mail campaigns, the people in them, what comes back, and the mailboxes that send. https://developer.instantly.ai/
 *
 * A campaign writes to many people by itself, for weeks. So whatever makes it write to somebody shows a person first how the mails will look and who gets
 * them, and while it runs nothing of what it writes changes. Instantly takes no key for most changes: what was there before is written down, and after a
 * lost answer the same question says what became of it.
 */
import { asText } from '../calls/html.ts'
import { BadInput, ChangedThere, NotYet } from '../calls/fill.ts'
import { isObject, type Json, type JsonObject } from '../json.ts'
import { startOf } from '@nexgile/agent-spec/cut'
import { withoutMark } from '@nexgile/agent-spec/mail-text'
import type { LeftOut } from '@nexgile/agent-spec/shown-before'
import { each, got, isAddress, isSameJson, type Query, sent, textsIn, timeIn } from './asking.ts'
import { type ChoicesOf, eachOnce, meant, nameOrNumber } from './choices.ts'
import { type Answered, answersOf } from './answered.ts'
import { CLOCKS_MS, isText, squeezed, stillComing } from './common.ts'
import type { AppFunctions, FunctionParts, PrepareParts } from './index.ts'
import type { AppShows, ShownBefore, ShownPart, ShowParts } from './shown.ts'
import { htmlWith, wordsWith } from './texts/below.ts'
import { htmlIn, isOurs, wordsIn } from './texts/letter.ts'
import { type Apart, apartBy, saidIn, wholeGiven } from './texts/mail.ts'

type Asks = Pick<PrepareParts, 'ask'>
const PER_PAGE = 100
const DAY = 86_400_000
/** A question that Instantly wants as a POST. It changes nothing. */
const READS = { prepares: true, mayRepeat: true } as const
/** So many people of a campaign are looked at one by one before it starts. */
const MOST_LOOKED_AT = 2_000

// ── What Instantly answers ─────────────────────────────────────────

interface Variant { subject?: string; body?: string; v_disabled?: boolean }
interface Step { type: string; delay?: number; delay_unit?: string; variants?: Variant[] }
interface Times { name?: string; timing: { from: string; to: string }; days: Record<string, boolean>; timezone: string }
interface Schedule { start_date?: string | null; end_date?: string | null; schedules?: Times[] }
interface Campaign {
  id: string; name: string; status: number; not_sending_status?: number | null; campaign_schedule?: Schedule; sequences?: Array<{ steps?: Step[] }>; email_list?: string[]; daily_limit?: number | null; daily_max_leads?: number | null; stop_on_reply?: boolean | null
  open_tracking?: boolean | null; link_tracking?: boolean | null; timestamp_created: string; timestamp_updated: string
}
interface Numbers {
  campaign_id: string; leads_count?: number; contacted_count?: number; emails_sent_count?: number; open_count?: number; open_count_unique?: number; reply_count?: number; reply_count_unique?: number; reply_count_automatic?: number; link_click_count?: number; link_click_count_unique?: number
  bounced_count?: number; unsubscribed_count?: number; completed_count?: number; total_opportunities?: number
}
interface StepNumbers { step?: string | null; variant?: string | null; sent?: number; opened?: number; unique_opened?: number; clicks?: number; unique_clicks?: number; replies?: number; unique_replies?: number }
interface Lead {
  id: string; status: number; campaign?: string | null; list_id?: string | null; email?: string | null; first_name?: string | null; last_name?: string | null; company_name?: string | null; job_title?: string | null; phone?: string | null; website?: string | null; personalization?: string | null
  payload?: JsonObject | null; lt_interest_status?: number | null; email_open_count?: number; email_click_count?: number; email_reply_count?: number; timestamp_last_contact?: string | null; timestamp_last_reply?: string | null; timestamp_created: string
}
interface Mail {
  id: string; thread_id?: string | null; ue_type?: number | null; is_auto_reply?: number | null; from_address_email?: string | null; to_address_email_list?: string | null; cc_address_email_list?: string | null; subject?: string | null; body?: { text?: string; html?: string } | null; content_preview?: string | null
  body_fallback_reason?: string | null; attachment_json?: { files?: Array<{ filename?: string }> } | null; is_unread?: number | null; lead?: string | null; lead_id?: string | null; eaccount: string; campaign_id?: string | null; timestamp_email?: string; timestamp_created: string
}
interface Account { email: string; first_name?: string; last_name?: string; status?: number; status_message?: { e_message?: string; response?: string } | null; provider_code?: number; daily_limit?: number | null; warmup_status?: number; stat_warmup_score?: number | null; reply_to?: string | null; timestamp_created: string }
interface Check { email?: string; verification_status?: string; catch_all?: boolean | string | null; credits?: number | null }
interface List { id: string; name: string; timestamp_created: string }

const half = () => new TypeError('Instantly gave half an answer.')
/** An answer that holds what was asked for. Half an answer must not become "nobody" or "nothing". */
function said<Answer>(value: Json | undefined, isWhole: (answer: Answer) => boolean): Answer {
  if (!isObject(value) || !isWhole(value as Answer)) throw half()
  return value as Answer
}
const isWholeOne = ({ id }: { id?: string }): boolean => isText(id)
const isNumber = (text: string): boolean => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(text.trim())
const textOf = (value: unknown): string | null => (typeof value === 'string' && value.trim() !== '' ? value.trim() : null)
const count = (...values: unknown[]): number => { const one = values.find((value) => typeof value === 'number' && Number.isFinite(value)); return one === undefined ? 0 : Math.round(one as number) }
const whole = (value: unknown): number | null => (typeof value === 'number' && Number.isFinite(value) ? Math.round(value) : null)
const timeOf = (value: unknown): string => { const ms = typeof value === 'string' ? Date.parse(value) : Number.NaN; if (Number.isNaN(ms)) throw half(); return new Date(ms).toISOString() }
const maybeTime = (value: unknown): string | null => (textOf(value) === null ? null : timeOf(value))
const addressesOf = (value: string | null | undefined): string[] => (value ?? '').split(',').map((one) => one.trim()).filter(Boolean)

interface Page<One> { items?: One[]; next_starting_after?: string | null }
/** Page after page, until there are enough. Each entry comes once, also when the list has moved meanwhile. */
async function listed<One>(asked: (after: string | undefined, limit: number) => Promise<Json | undefined>, keyOf: (one: One) => string, most: number): Promise<{ all: One[]; more: boolean }> {
  const all = new Map<string, One>()
  for (let after: string | undefined; ; ) {
    const page = said<Page<One>>(await asked(after, Math.min(PER_PAGE, most + 1)), ({ items }) => Array.isArray(items))
    for (const one of page.items!) {
      const key = keyOf(one)
      if (!isText(key)) throw half()
      if (all.size === most && !all.has(key)) return { all: [...all.values()], more: true }
      all.set(key, one)
    }
    const next = textOf(page.next_starting_after) ?? undefined
    if (next === undefined || next === after || page.items!.length === 0) return { all: [...all.values()], more: false }
    after = next
  }
}
const listBy = <One>(parts: Asks, path: string, query: Query, keyOf: (one: One) => string, most: number, at?: string) => listed<One>((after, limit) => got(parts, path, { ...(at !== undefined && { at }), query: { ...query, limit, starting_after: after } }), keyOf, most)

// ── Campaigns ──────────────────────────────────────────────────────

const STATES: ReadonlyArray<readonly [number, string]> = [[0, 'draft'], [1, 'running'], [2, 'paused'], [3, 'finished'], [4, 'follow_ups_run'], [-1, 'accounts_unhealthy'], [-2, 'too_many_bounces'], [-99, 'suspended']]
const stateOf = (status: number): string => { const found = STATES.find(([one]) => one === status); if (!found) throw new TypeError(`Instantly has a state of a campaign that is not known here: ${String(status).slice(0, 20)}.`); return found[1] }
/** Those in which nothing goes out until somebody starts it. Every other one goes on by itself, some of them as soon as a mailbox works again. */
const STANDS_STILL = [0, 2, 3, -99]
const isAtWork = ({ status }: Campaign): boolean => !STANDS_STILL.includes(status)
const NOT_SENDING: Readonly<Record<number, string>> = { 1: 'not_its_time', 2: 'waits_for_people', 3: 'limit_of_day', 4: 'limit_of_senders', 99: 'error' }
const DAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'] as const

const campaignsBy = (parts: Asks, query: Query, most: number) => listBy<Campaign>(parts, '/campaigns', { sort_column: 'timestamp_created', sort_order: 'desc', ...query }, ({ id }) => id, most)
const campaignAt = async (parts: Asks, id: string): Promise<Campaign> => said<Campaign>(await got(parts, '/campaigns/{id}', { values: { id: id.trim() } }), isWholeOne)
/** The one that somebody means by its name or its number. */
async function campaignNamed(parts: Asks, value: Json | undefined): Promise<Campaign> {
  const text = String(value).trim()
  if (isNumber(text)) return campaignAt(parts, text)
  const some = (await campaignsBy(parts, { search: text }, 500)).all
  return meant(some.length > 0 ? some : (await campaignsBy(parts, {}, 100)).all, text, 'campaigns', 'Instantly')
}

const stepsOf = ({ sequences }: Pick<Campaign, 'sequences'>): Step[] => sequences?.[0]?.steps ?? []
const wordingsOf = ({ variants = [] }: Step): Variant[] => variants.filter(({ v_disabled: isOff }) => isOff !== true)
const unitOf = ({ delay_unit: unit }: Step): string => (unit === 'hours' || unit === 'minutes' ? unit : 'days')
const mailsOf = (campaign: Pick<Campaign, 'sequences'>): JsonObject[] => {
  const steps = stepsOf(campaign)
  return steps.map((step, index) => {
    const [first, ...others] = wordingsOf(step).map(({ subject, body }) => ({ subject: subject ?? '', text: asText(body ?? '') }))
    // over there, a mail says how long the next one waits
    const before = steps[index - 1]
    return { subject: first?.subject ?? '', text: first?.text ?? '', after: before ? count(before.delay) : 0, afterIn: before ? unitOf(before) : 'days', ...(others.length > 0 && { alsoTry: others }) }
  })
}

/** Instantly knows some zones only by the name of a place with the same time. */
const ALSO_CALLED: ReadonlyArray<readonly [string, string]> = [['Arctic/Longyearbyen', 'Europe/Berlin'], ['Europe/Isle_of_Man', 'Europe/London'], ['America/Detroit', 'America/New_York']]
const ZONES = `Etc/GMT+12 Etc/GMT+11 Etc/GMT+10 America/Anchorage America/Dawson America/Creston America/Chihuahua America/Boise America/Belize America/Chicago America/Bahia_Banderas America/Regina America/Bogota America/Detroit America/Indiana/Marengo America/Caracas
America/Asuncion America/Glace_Bay America/Campo_Grande America/Anguilla America/Santiago America/St_Johns America/Sao_Paulo America/Argentina/La_Rioja America/Araguaina America/Godthab America/Montevideo America/Bahia America/Noronha America/Scoresbysund Atlantic/Cape_Verde
Africa/Casablanca America/Danmarkshavn Europe/Isle_of_Man Atlantic/Canary Africa/Abidjan Arctic/Longyearbyen Europe/Belgrade Africa/Ceuta Europe/Sarajevo Africa/Algiers Africa/Windhoek Asia/Nicosia Asia/Beirut Africa/Cairo Asia/Damascus Europe/Bucharest Africa/Blantyre
Europe/Helsinki Europe/Istanbul Asia/Jerusalem Africa/Tripoli Asia/Amman Asia/Baghdad Europe/Kaliningrad Asia/Aden Africa/Addis_Ababa Europe/Kirov Europe/Astrakhan Asia/Tehran Asia/Dubai Asia/Baku Indian/Mahe Asia/Tbilisi Asia/Yerevan Asia/Kabul Antarctica/Mawson
Asia/Yekaterinburg Asia/Karachi Asia/Kolkata Asia/Colombo Asia/Kathmandu Antarctica/Vostok Asia/Dhaka Asia/Rangoon Antarctica/Davis Asia/Novokuznetsk Asia/Hong_Kong Asia/Krasnoyarsk Asia/Brunei Australia/Perth Asia/Taipei Asia/Choibalsan Asia/Irkutsk Asia/Dili
Asia/Pyongyang Australia/Adelaide Australia/Darwin Australia/Brisbane Australia/Melbourne Antarctica/DumontDUrville Australia/Currie Asia/Chita Antarctica/Macquarie Asia/Sakhalin Pacific/Auckland Etc/GMT-12 Pacific/Fiji Asia/Anadyr Asia/Kamchatka Etc/GMT-13 Pacific/Apia`.split(/\s+/)
const known = (zone: string): string => ALSO_CALLED.find(([theirs]) => theirs === zone)?.[1] ?? zone

/** What the clocks of a zone show against UTC for the next two years, and the hour of each change. Null: there is no such zone. */
function clocksOf(zone: string, now: Date): string | null {
  try {
    const clock = new Intl.DateTimeFormat('en', { timeZone: zone, timeZoneName: 'longOffset' })
    const shown = (at: number): string => clock.formatToParts(at).find(({ type }) => type === 'timeZoneName')!.value
    const [first, HOUR] = [Math.floor(now.getTime() / 3_600_000), 3_600_000]
    let before = shown(first * HOUR)
    const all = [before]
    // a change can be undone within a month, as where people fast in summer
    for (let week = 1; week <= 105; week++) {
      const after = shown((first + week * 168) * HOUR)
      if (after === before) continue
      let [from, to] = [first + (week - 1) * 168, first + week * 168]
      while (to - from > 1) { const middle = Math.floor((from + to) / 2); if (shown(middle * HOUR) === before) from = middle; else to = middle }
      all.push(`${to} ${after}`)
      before = after
    }
    return all.join(' ')
  } catch {
    return null
  }
}
/** The name that Instantly has for this zone, or for another place whose clocks show the same for the next two years. */
export function zoneFor(zone: string, now: Date): string {
  const asked = zone.trim()
  const same = ALSO_CALLED.find(([, ours]) => ours.toLowerCase() === asked.toLowerCase())?.[0] ?? ZONES.find((one) => one.toLowerCase() === asked.toLowerCase())
  if (same !== undefined) return same
  const clocks = clocksOf(asked, now)
  if (clocks === null) throw new BadInput(`There is no time zone "${startOf(asked, 60)}". One is such as Europe/Berlin.`)
  const other = ZONES.find((one) => clocksOf(one, now) === clocks)
  if (other === undefined) throw new BadInput(`Instantly has no time zone whose clocks show the same as those of ${asked}.`)
  return other
}

const hour = (value: Json | undefined, name: string): string | undefined => {
  if (!isText(value)) return undefined
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(value.trim())) throw new BadInput(`"${name}" is a time such as 09:00.`)
  return value.trim()
}
/** A day, `null` for none, or nothing said about it. */
const dayIn = (value: Json | undefined) => value as string | null | undefined

/** Our text as Instantly sends it: every sign stays what it is, and a line stays a line. "Use <br/> tags for delivered email line breaks" */
const asMail = (text: string): string => text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replace(/\r?\n/g, '<br/>')
function stepsFrom(mails: Json[]): JsonObject[] {
  const all = mails as JsonObject[]
  if (all[0]!.after !== undefined && all[0]!.after !== 0) throw new BadInput('The first mail goes out as soon as it is its time, so nothing comes before it. Leave out "after" there.')
  return all.map(({ subject, text, alsoTry }, index) => {
    const next = all[index + 1]
    const variants = [{ subject, text }, ...((alsoTry as JsonObject[] | undefined) ?? [])].map((one) => ({ subject: isText(one.subject) ? one.subject.trim() : '', body: asMail(String(one.text)) }))
    if (index === 0 && variants.some((one) => one.subject === '')) throw new BadInput(variants.length > 1 ? 'Every wording of the first mail needs a subject.' : 'The first mail needs a subject.')
    return { type: 'email', delay: Number(next?.after ?? 0), delay_unit: String(next?.afterIn ?? 'days'), variants }
  })
}
/** The times of sending: what is not said stays as it was. */
function scheduleFrom(input: JsonObject, before: Schedule | null, now: Date): JsonObject {
  const old = before?.schedules ?? []
  const [from, to] = [hour(input.from, 'from') ?? old[0]?.timing.from ?? '09:00', hour(input.to, 'to') ?? old[0]?.timing.to ?? '17:00']
  if (from >= to) throw new BadInput(`It would send from ${from} until ${to}. The end has to come after the beginning.`)
  const isAboutTimes = ['days', 'from', 'to', 'zone'].some((name) => input[name] !== undefined)
  if (isAboutTimes && old.length > 1) throw new BadInput(`This campaign has ${old.length} different times of sending. Such a one can only be changed in Instantly.`)
  const days = Array.isArray(input.days) ? (input.days as string[]) : null
  const [first, last] = [dayIn(input.firstDay), dayIn(input.lastDay)]
  const [start, end] = [first === undefined ? (before?.start_date ?? null) : first, last === undefined ? (before?.end_date ?? null) : last]
  if (start !== null && end !== null && end < start) throw new BadInput(`It would end on ${end}, before it begins on ${start}.`)
  const times = {
    name: old[0]?.name ?? 'Times of sending', timing: { from, to }, days: days === null ? (old[0]?.days ?? { 1: true, 2: true, 3: true, 4: true, 5: true }) : Object.fromEntries(DAYS.flatMap((day, index) => (days.includes(day) ? [[String(index), true]] : []))),
    timezone: isText(input.zone) ? zoneFor(input.zone, now) : (old[0]?.timezone ?? zoneFor('Europe/Berlin', now)),
  }
  return { start_date: start, end_date: end, schedules: (isAboutTimes || old.length === 0 ? [times] : old) as unknown as Json }
}
const TIMES = ['days', 'from', 'to', 'zone', 'firstDay', 'lastDay']

const accountsBy = (parts: Asks, query: Query, most: number) => listBy<Account>(parts, '/accounts', query, ({ email }) => email, most)
const SENDER_STATES: Readonly<Record<number, string>> = { 1: 'active', 2: 'paused', 3: 'under_repair', [-1]: 'no_connection', [-2]: 'mails_come_back', [-3]: 'cannot_send' }
/** The mailboxes with these addresses. One that is not there is a mistake. */
async function sendersOf(parts: Asks, addresses: readonly string[]): Promise<Account[]> {
  const all = [...new Map(addresses.map((one) => [one.trim().toLowerCase(), one.trim()])).values()]
  const found = (await accountsBy(parts, { emails: all.join(',') }, all.length)).all
  const missing = all.filter((one) => !found.some(({ email }) => email.toLowerCase() === one.toLowerCase()))
  if (missing.length === 0) return found
  const there = (await accountsBy(parts, {}, 20)).all.map(({ email }) => email)
  throw new BadInput(`Instantly has no mailbox ${missing.map((one) => `"${startOf(one, 100)}"`).join(', ')}. ${there.length === 0 ? 'There is none yet.' : `There is ${there.join(', ')}.`}`)
}
const isBroken = ({ status = 1 }: Account): boolean => status < 0
const noteBroken = (parts: Pick<FunctionParts, 'note'>, senders: readonly Account[]): void => {
  const broken = senders.filter(isBroken).map(({ email }) => email)
  if (broken.length > 0) parts.note(`Nothing goes out from ${broken.join(', ')} until somebody connects ${broken.length === 1 ? 'this mailbox' : 'these mailboxes'} again in Instantly.`)
}

/** What a change of a campaign is about, in the names of Instantly. */
const FIELDS = ['name', 'sequences', 'email_list', 'campaign_schedule', 'daily_limit', 'daily_max_leads', 'stop_on_reply', 'open_tracking', 'link_tracking'] as const
type Field = (typeof FIELDS)[number]
/** While it writes to people, only this changes: no other text, sender or time than a person has seen. */
const WHILE_AT_WORK: readonly Field[] = ['name', 'daily_limit', 'daily_max_leads']
const onlyFields = (campaign: Campaign, names: readonly string[]): JsonObject => Object.fromEntries(FIELDS.filter((name) => names.includes(name)).map((name) => [name, ((campaign as unknown as JsonObject)[name] ?? null)]))
/** Its mails and its times with only what we have written, because Instantly puts more beside it. */
const contentOf = (one: Pick<Campaign, 'sequences' | 'email_list'>): Json => ({ steps: stepsOf(one).map((step, index, all) => ({ wordings: wordingsOf(step).map(({ subject = '', body = '' }) => [subject, squeezed(asText(body))]), wait: index === all.length - 1 ? 0 : count(step.delay), unit: unitOf(step) })), senders: [...(one.email_list ?? [])].map((email) => email.toLowerCase()).sort() })

async function changeCampaign(parts: FunctionParts, campaign: Campaign, body: JsonObject, before: JsonObject): Promise<JsonObject> {
  const closed = Object.keys(body).filter((name) => !WHILE_AT_WORK.includes(name as Field))
  if (closed.length > 0 && isAtWork(campaign)) throw new BadInput('This campaign is running, so only its name and its limits can change. Pause it first. When it is started again, a person sees the new mails.')
  if (!parts.known) await parts.writeDown({ before }, 'before')
  // whoever got all its mails already gets no more, also when there is one more now: nobody has said yes to that
  const { value } = await sent(parts, 'PATCH', '/campaigns/{id}', { values: { id: campaign.id }, body: { ...body, ...('sequences' in body && { skip_lead_reactivation: true }) }, how: { mayRepeat: true } })
  return onlyFields(said<Campaign>(value, isWholeOne), Object.keys(body))
}

// ── People ─────────────────────────────────────────────────────────

const listsBy = (parts: Asks, query: Query, most: number) => listBy<List>(parts, '/lead-lists', query, ({ id }) => id, most)
async function listNamed(parts: Asks, value: Json | undefined): Promise<List> {
  const text = String(value).trim()
  if (isNumber(text)) return said<List>(await got(parts, '/lead-lists/{id}', { values: { id: text } }), isWholeOne)
  const some = (await listsBy(parts, { search: text }, 500)).all
  return meant(some.length > 0 ? some : (await listsBy(parts, {}, 100)).all, text, 'lists', 'Instantly')
}
const leadsBy = (parts: Asks, asked: JsonObject, most: number) => listed<Lead>(async (after, limit) => (await sent(parts, 'POST', '/leads/list', { body: { ...asked, limit, ...(after !== undefined && { starting_after: after }) }, how: READS })).value, ({ id }) => id, most)
const leadAt = async (parts: Asks, id: Json | undefined): Promise<Lead> => said<Lead>(await got(parts, '/leads/{id}', { values: { id: String(id).trim() } }), isWholeOne)

const LEAD_STATES: Readonly<Record<number, string>> = { 1: 'active', 2: 'paused', 3: 'finished', [-1]: 'bounced', [-2]: 'wants_no_more', [-3]: 'skipped' }
const INTERESTS: ReadonlyArray<readonly [string, number]> = [['interested', 1], ['meeting_booked', 2], ['meeting_held', 3], ['customer', 4], ['away', 0], ['not_interested', -1], ['wrong_person', -2], ['lost', -3], ['did_not_come', -4]]
const interestOf = (value: unknown): string | null => (typeof value !== 'number' ? null : (INTERESTS.find(([, number]) => number === value)?.[0] ?? 'own_label'))
const FILTERS: Readonly<Record<string, string>> = {
  were_written_to: 'FILTER_VAL_CONTACTED', were_not_written_to: 'FILTER_VAL_NOT_CONTACTED', answered: 'FILTER_VAL_REPLIED', opened_without_answer: 'FILTER_VAL_OPENED_NO_REPLY', got_all_without_answer: 'FILTER_VAL_COMPLETED_NO_REPLY', opened_nothing: 'FILTER_VAL_NO_OPENS', pressed_a_link: 'FILTER_VAL_LINK_CLICKED',
  are_interested: 'FILTER_LEAD_INTERESTED', are_not_interested: 'FILTER_LEAD_NOT_INTERESTED', booked_a_meeting: 'FILTER_LEAD_MEETING_BOOKED', had_a_meeting: 'FILTER_LEAD_MEETING_COMPLETED', became_customers: 'FILTER_LEAD_CLOSED', are_away: 'FILTER_LEAD_OUT_OF_OFFICE', are_the_wrong_person: 'FILTER_LEAD_WRONG_PERSON',
  want_no_more: 'FILTER_VAL_UNSUBSCRIBED', bounced: 'FILTER_VAL_BOUNCED',
}
/** Our names for what Instantly itself knows of somebody, its own, and how it is called in a text. */
const OF_LEAD = [['firstName', 'first_name', 'firstName'], ['lastName', 'last_name', 'lastName'], ['company', 'company_name', 'companyName'], ['title', 'job_title', 'jobTitle'], ['phone', 'phone', 'phone'], ['website', 'website', 'website'], ['opening', 'personalization', 'personalization']] as const
const IN_TEXTS: readonly string[] = ['email', ...OF_LEAD.map(([, , name]) => name)]
const ownOf = ({ payload }: Lead): Array<{ name: string; value: string }> => Object.entries(payload ?? {}).filter(([name, value]) => !IN_TEXTS.includes(name) && ['string', 'number', 'boolean'].includes(typeof value) && value !== '').map(([name, value]) => ({ name, value: String(value) }))
const leadFrom = (one: Lead): JsonObject => {
  const state = LEAD_STATES[one.status]
  if (state === undefined) throw half()
  return {
    lead: one.id, mail: textOf(one.email), ...Object.fromEntries(OF_LEAD.map(([ours, theirs]) => [ours, textOf(one[theirs])])), fields: ownOf(one), state, interest: interestOf(one.lt_interest_status), opened: count(one.email_open_count), clicked: count(one.email_click_count), answers: count(one.email_reply_count),
    writtenToAt: maybeTime(one.timestamp_last_contact), answeredAt: maybeTime(one.timestamp_last_reply), campaign: textOf(one.campaign), list: textOf(one.list_id), madeAt: timeOf(one.timestamp_created),
  }
}
const nameOf = (one: { first_name?: string | null; last_name?: string | null; email?: string | null }): string => [[one.first_name, one.last_name].filter((part) => textOf(part) !== null).join(' '), textOf(one.email)].filter(isText).join(', ')

/** What stands between {{ and }}, for one person. A mailbox and Instantly itself fill in some more, which nobody can miss. */
const VALUE = /\{\{\s*([\p{L}_][\p{L}\p{N}_ -]*?)\s*\}\}/gu
const valuesOf = (one: Lead): Record<string, string> => ({ ...Object.fromEntries(Object.entries(one.payload ?? {}).filter(([, value]) => value !== null && value !== '').map(([name, value]) => [name, String(value)])), ...(isText(one.email ?? undefined) && { email: one.email! }), ...Object.fromEntries(OF_LEAD.flatMap(([, theirs, name]) => (textOf(one[theirs]) === null ? [] : [[name, textOf(one[theirs])!]]))) })
const filled = (text: string, values: Record<string, string>): string => text.replace(VALUE, (all, name: string) => values[name] ?? all)
const namesIn = (steps: readonly Step[]): string[] => [...new Set(steps.flatMap(wordingsOf).flatMap(({ subject = '', body = '' }) => [...`${subject} ${asText(body)}`.matchAll(VALUE)].map(([, name]) => name!)))].filter((name) => !/^(sending|account)/i.test(name))
/** For how many of these people something is not known that the texts want: "Hello ," is what they would read. */
function lacking(steps: readonly Step[], people: ReadonlyArray<Record<string, string>>, of: number): Array<{ kind: 'lacks'; value: string }> {
  return namesIn(steps).flatMap((name) => { const without = people.filter((one) => !isText(one[name])).length; return without === 0 ? [] : [{ kind: 'lacks' as const, value: `${name}: ${without} of ${of}` }] })
}

/** The mails of a campaign as this person gets them, one after the other, each in all its wordings. */
function lettersFor(campaign: Campaign, one: Lead, most = Infinity): ShownPart[] {
  const [steps, values, to] = [stepsOf(campaign), valuesOf(one), nameOf(one)]
  let talk = ''
  return steps.slice(0, most).flatMap((step, index) => {
    const wordings = wordingsOf(step)
    const before = steps[index - 1]
    const when = before ? `, ${count(before.delay)} ${unitOf(before)} later` : ''
    const letters = wordings.map(({ subject = '', body = '' }, which) => {
      const title = subject.trim() === '' ? (talk === '' ? '' : `Re: ${talk}`) : filled(subject, values)
      const mark = [...(steps.length > 1 ? [`mail ${index + 1} of ${steps.length}${when}`] : []), ...(wordings.length > 1 ? [`wording ${String.fromCharCode(65 + which)}`] : [])].join(', ')
      return { to: mark === '' ? to : `${to} (${mark})`, title, text: filled(asText(body), values) }
    })
    if (talk === '' && letters.length > 0) talk = letters[0]!.title
    return letters
  })
}
const namedDays = (days: Record<string, boolean>): string => { const all = [1, 2, 3, 4, 5, 6, 0].filter((day) => days[String(day)] === true).map((day) => DAYS[day]!).map((day) => day[0]!.toUpperCase() + day.slice(1)); return all.length === 7 ? 'Every day' : all.length > 2 && all.join() === ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'].slice(0, all.length).join() ? `${all[0]} to ${all.at(-1)}` : all.join(', ') }
const whenOf = ({ campaign_schedule: schedule }: Campaign): string => {
  const [start, end] = [textOf(schedule?.start_date), textOf(schedule?.end_date)]
  return [...(schedule?.schedules ?? []).map(({ days, timing, timezone }) => `${namedDays(days)}, ${timing.from} to ${timing.to} (${known(timezone)})`), ...(start === null ? [] : [`from ${start}`]), ...(end === null ? [] : [`until ${end}`])].join('; ')
}
const senderNamed = (campaign: Campaign): { name: string } => { const all = campaign.email_list ?? []; return { name: all.length > 3 ? `${all.slice(0, 3).join(', ')} and ${all.length - 3} more` : all.join(', ') } }

async function mailsToCome(parts: ShowParts): Promise<ShownBefore> {
  // a try before may have started it, and nobody may wait for a mail any more
  if (parts.known) return { parts: [{ raw: parts.known }] }
  const campaign = await campaignNamed(parts, parts.input.campaign)
  if (isAtWork(campaign)) throw new BadInput('This campaign is running already.')
  if (campaign.status === -99) throw new BadInput('Instantly has blocked this campaign. Somebody has to look at it there.')
  const steps = stepsOf(campaign)
  if (steps.length === 0 || steps.some((step) => wordingsOf(step).length === 0)) throw new BadInput('This campaign has no text yet. Give it its mails first.')
  if ((campaign.email_list ?? []).length === 0) throw new BadInput('No mailbox sends for this campaign yet. Give it its senders first.')
  const senders = (await accountsBy(parts, { emails: campaign.email_list!.join(',') }, campaign.email_list!.length)).all
  if (senders.every(isBroken)) throw new BadInput(`None of its mailboxes can send at the moment: ${campaign.email_list!.join(', ')}. Somebody has to connect them again in Instantly.`)
  noteBroken(parts, senders)
  const { all: waiting, more } = await leadsBy(parts, { campaign: campaign.id, filter: 'FILTER_VAL_ACTIVE' }, MOST_LOOKED_AT)
  const first = waiting.find(({ email }) => textOf(email) !== null)
  if (!first) throw new BadInput('Nobody waits for a mail of this campaign. Add people first.')
  const people = more ? await stillWaiting(parts, campaign.id, waiting.length) : waiting.length
  const letters = lettersFor(campaign, first)
  return {
    as: senderNamed(campaign), parts: letters.map((one, index) => (index === 0 ? { ...one, raw: { campaign: campaign.id, name: campaign.name } } : one)), people,
    facts: [{ kind: 'belongs_to', value: campaign.name }, { kind: 'at', value: whenOf(campaign) }, ...lacking(steps, waiting.map(valuesOf), waiting.length)],
  }
}
/** Of a large campaign: everybody without those who got all of it, whose mails come back and who want no more. */
async function stillWaiting(parts: Asks, campaign: string, atLeast: number): Promise<number> {
  const one = (await numbersOf(parts, [campaign], {})).get(campaign)
  return Math.max(atLeast, count(one?.leads_count) - count(one?.completed_count) - count(one?.bounced_count) - count(one?.unsubscribed_count))
}

async function numbersOf(parts: Asks, ids: readonly string[], range: Query): Promise<Map<string, Numbers>> {
  const all: Numbers[] = []
  for (let at = 0; at < ids.length; at += 50) {
    const some = ids.slice(at, at + 50)
    const value = await got(parts, '/campaigns/analytics', { query: { ...(some.length === 1 ? { id: some[0]! } : { ids: some }), ...range } })
    if (!Array.isArray(value)) throw half()
    all.push(...(value as unknown as Numbers[]))
  }
  return new Map(all.map((one) => [one.campaign_id, one]))
}

// ── Who comes into a campaign or a list ────────────────────────────

/** What becomes of each person who is named, one letter for each: that much is written down before anything is sent. */
const WHY = { n: 'wants_none', b: 'bounced', i: 'is_so_already', o: 'in_another', t: 'twice' } as const satisfies Record<string, LeftOut>
const IN_WORDS: Readonly<Record<string, string>> = { wants_none: 'wants_no_more', bounced: 'bounced', is_so_already: 'is_in_it_already', in_another: 'is_in_another_campaign', twice: 'stands_there_twice' }
type Fate = 's' | keyof typeof WHY

async function placeOf(parts: Asks & Pick<PrepareParts, 'input'>): Promise<{ campaign: Campaign | null; list: List | null }> {
  const { input } = parts
  if (isText(input.campaign) === isText(input.list)) throw new BadInput('Say into which campaign or into which list they come: one of the two.')
  return isText(input.campaign) ? { campaign: await campaignNamed(parts, input.campaign), list: null } : { campaign: null, list: await listNamed(parts, input.list) }
}
async function fatesOf(parts: Asks, people: readonly JsonObject[], place: { campaign: Campaign | null; list: List | null }, evenInOthers: boolean): Promise<Fate[]> {
  const mails = [...new Set(people.map(({ mail }) => String(mail).trim().toLowerCase()))]
  const there = new Map<string, Lead[]>()
  const chunks = Array.from({ length: Math.ceil(mails.length / PER_PAGE) }, (_, index) => mails.slice(index * PER_PAGE, (index + 1) * PER_PAGE))
  for (const { all } of await each(chunks, (contacts) => leadsBy(parts, { contacts }, 5_000))) for (const one of all) { const key = String(one.email).toLowerCase(); there.set(key, [...(there.get(key) ?? []), one]) }
  const seen = new Set<string>()
  return people.map(({ mail }): Fate => {
    const key = String(mail).trim().toLowerCase()
    if (seen.has(key)) return 't'
    seen.add(key)
    const all = there.get(key) ?? []
    // whoever has said once that they want no more is never written to again, whichever campaign it was
    if (all.some(({ status }) => status === -2)) return 'n'
    if (all.some(({ status }) => status === -1)) return 'b'
    if (all.some((one) => (place.campaign ? one.campaign === place.campaign.id : one.list_id === place.list!.id))) return 'i'
    return place.campaign && !evenInOthers && all.some(({ campaign }) => textOf(campaign) !== null) ? 'o' : 's'
  })
}
/** Somebody as Instantly takes them. */
const personFrom = (one: JsonObject): JsonObject => {
  const own = (one.fields as Array<{ name: string; value: string }> | undefined) ?? []
  const wrong = own.find(({ name }) => IN_TEXTS.includes(name))
  if (wrong) throw new BadInput(`"${wrong.name}" is no field of your own: Instantly has it already. Give it by its name here, such as "firstName".`)
  if (!isAddress(String(one.mail).trim())) throw new BadInput(`"${startOf(String(one.mail), 100)}" is no mail address.`)
  return { email: String(one.mail).trim(), ...Object.fromEntries(OF_LEAD.flatMap(([ours, theirs]) => (isText(one[ours]) ? [[theirs, String(one[ours]).trim()]] : []))), ...(own.length > 0 && { custom_variables: Object.fromEntries(own.map(({ name, value }) => [name.trim(), value])) }) }
}
async function peopleToCome(parts: ShowParts): Promise<ShownBefore> {
  const { input } = parts
  const place = await placeOf(parts)
  const people = input.people as JsonObject[]
  const bodies = people.map(personFrom)
  const fates = isText(parts.known?.fates) ? ([...parts.known.fates] as Fate[]) : await fatesOf(parts, people, place, input.evenInOthers === true)
  const shown = bodies.map((one) => nameOf(one as unknown as Lead))
  const coming = fates.flatMap((fate, index) => (fate === 's' ? [index] : []))
  const leftOut = fates.flatMap((fate, index) => (fate === 's' ? [] : [{ name: shown[index]!, why: WHY[fate] }]))
  if (coming.length === 0) throw new BadInput(`Nobody of them can come into this ${place.campaign ? 'campaign' : 'list'}: ${[...new Set(leftOut.map(({ why }) => NOBODY[why]))].join(', ')}.`)
  const { campaign, list } = place
  const asLead = (index: number): Lead => { const { custom_variables: own, ...one } = bodies[index]!; return { ...(one as unknown as Lead), payload: (own as JsonObject | undefined) ?? {} } }
  const [letter] = campaign ? lettersFor(campaign, asLead(coming[0]!), 1) : []
  const raw = { ...(campaign && { campaign: campaign.id }), ...(list && { list: list.id }), fates: fates.join('') }
  return {
    ...(campaign && (campaign.email_list ?? []).length > 0 && { as: senderNamed(campaign) }),
    parts: coming.map((index, nth) => ({ to: shown[index]!, ...(nth === 0 && letter && { title: letter.title!, text: letter.text! }), ...(nth === 0 && { raw }) })), people: coming.length, leftOut,
    facts: [{ kind: 'into', value: campaign ? (isAtWork(campaign) ? campaign.name : `${campaign.name} (it writes nothing until somebody starts it)`) : list!.name }, ...(campaign ? lacking(stepsOf(campaign), coming.map((index) => valuesOf(asLead(index))), coming.length) : [])],
  }
}
const NOBODY: Readonly<Record<string, string>> = { wants_none: 'they want no more mails', bounced: 'mails to them come back', is_so_already: 'they are in it already', in_another: 'they are in another campaign ("evenInOthers")', twice: 'they stand there twice' }

interface Added { status?: string; created_leads?: Array<{ index: number; id: string; email?: string | null }>; in_blocklist?: number; duplicated_leads?: number; skipped_count?: number; invalid_email_count?: number; remaining_in_plan?: number | null }

// ── One person ─────────────────────────────────────────────────────

const LEAD_FIELDS = [...OF_LEAD.map(([ours]) => ours), 'fields', 'interest'] as const
/** Of somebody only what a change is about. Of the own fields only those that are named: `null` for one that is not there. */
function stateOfLead(one: Lead, about: JsonObject): JsonObject {
  const own = ownOf(one)
  return Object.fromEntries(LEAD_FIELDS.filter((name) => about[name] !== undefined).map((name): [string, Json] => {
    if (name === 'fields') return [name, (about.fields as Array<{ name: string }>).map(({ name: field }) => ({ name: field, value: own.find((some) => some.name === field)?.value ?? null }))]
    return name === 'interest' ? [name, interestOf(one.lt_interest_status)] : [name, textOf(one[OF_LEAD.find(([ours]) => ours === name)![1]])]
  }))
}
async function changeLead(parts: FunctionParts, one: Lead, next: JsonObject): Promise<JsonObject> {
  const own = (next.fields as Array<{ name: string; value: string | null }> | undefined) ?? []
  const wrong = own.find(({ name }) => IN_TEXTS.includes(name))
  if (wrong) throw new BadInput(`"${wrong.name}" is no field of your own: Instantly has it already. Give it by its name here, such as "firstName".`)
  if (next.interest === 'own_label') throw new BadInput('It had a label of your own in Instantly, and only somebody there can give it that again.')
  if (next.interest !== undefined && textOf(one.email) === null) throw new BadInput('This lead has no mail address, and Instantly finds it only by that when it is to say how it goes with somebody.')
  const body: JsonObject = { ...Object.fromEntries(OF_LEAD.flatMap(([ours, theirs]) => (next[ours] === undefined ? [] : [[theirs, isText(next[ours]) ? String(next[ours]).trim() : null]]))), ...(own.length > 0 && { custom_variables: Object.fromEntries(own.map(({ name, value }) => [name.trim(), value])) }) }
  let now = one
  if (Object.keys(body).length > 0) now = said<Lead>((await sent(parts, 'PATCH', '/leads/{id}', { values: { id: one.id }, body, how: { mayRepeat: true } })).value, isWholeOne)
  if (next.interest !== undefined && interestOf(now.lt_interest_status) !== next.interest) {
    const value = INTERESTS.find(([name]) => name === next.interest)?.[1] ?? null
    // without its campaign or its list, everybody with this address would get it, wherever they are
    await sent(parts, 'POST', '/leads/update-interest-status', { body: { lead_email: one.email!, interest_value: value, ...(isText(one.campaign ?? undefined) ? { campaign_id: one.campaign! } : isText(one.list_id ?? undefined) ? { list_id: one.list_id! } : {}) }, how: { mayRepeat: true } })
    for (const ms of [250, 500, 1_000, 2_000]) {
      now = await leadAt(parts, one.id)
      if (interestOf(now.lt_interest_status) === next.interest) break
      await parts.wait(ms)
    }
    if (interestOf(now.lt_interest_status) !== next.interest) parts.note('Instantly has taken it and writes it down a little later, so it may not stand there yet.')
  }
  return { ...stateOfLead(now, next), ...(next.interest !== undefined && { interest: next.interest }) }
}

// ── Mails ──────────────────────────────────────────────────────────

const mailsBy = (parts: Asks, query: Query, most: number) => listBy<Mail>(parts, '/emails', query, ({ id }) => id, most, 'mails')
const mailAt = async (parts: Asks, id: Json | undefined): Promise<Mail> => said<Mail>(await got(parts, '/emails/{id}', { values: { id: String(id).trim() } }), isWholeOne)
const KINDS: Readonly<Record<number, string>> = { 1: 'campaign', 2: 'came_in', 3: 'by_hand', 4: 'planned' }
const sameAddress = (one: string | null | undefined, other: string | null | undefined): boolean => isText(one ?? undefined) && one!.trim().toLowerCase() === (other ?? '').trim().toLowerCase()
const kindOf = ({ ue_type: type, from_address_email: from, eaccount }: Mail): string => KINDS[type ?? 0] ?? (sameAddress(from, eaccount) ? 'by_hand' : 'came_in')
const wordsOf = ({ body, content_preview: preview }: Mail): string => (isText(body?.text) || isText(body?.html) ? wholeGiven({ plain: body.text, page: body.html }) : (preview ?? '').trim())
const mailFrom = (one: Mail, apart: NonNullable<Apart>): JsonObject => ({
  mail: one.id, talk: textOf(one.thread_id), kind: kindOf(one), isAutomatic: one.is_auto_reply === 1, from: textOf(one.from_address_email), to: addressesOf(one.to_address_email_list), cc: addressesOf(one.cc_address_email_list), subject: one.subject ?? '', text: wordsOf(one), ...saidIn({ plain: isText(one.body?.text) || isText(one.body?.html) ? one.body.text : one.content_preview, page: one.body?.html, subject: one.subject }, apart), isCut: textOf(one.body_fallback_reason) !== null,
  files: (one.attachment_json?.files ?? []).flatMap(({ filename }) => (isText(filename) ? [filename] : [])), isUnread: one.is_unread === 1, person: textOf(one.lead), lead: textOf(one.lead_id), sender: one.eaccount, campaign: textOf(one.campaign_id), at: timeOf(one.timestamp_email ?? one.timestamp_created),
})
/** Mails that somebody has written by hand in the same talk. What a campaign sends is no answer. */
const answeredSince: Answered = async (parts) => {
  const mail = await mailAt(parts, parts.input.mail)
  const [talk, to] = [textOf(mail.thread_id), textOf(mail.from_address_email)]
  if (talk === null && to === null) return { conversation: mail.id, answers: [] }
  const { all } = await mailsBy(parts, { ...(talk === null ? { lead: to! } : { search: `thread:${talk}` }), email_type: 'manual', min_timestamp_created: parts.since }, PER_PAGE)
  const found = all.filter((one) => kindOf(one) === 'by_hand' && one.is_auto_reply !== 1)
  return answersOf(talk ?? mail.id, found.map((one) => ({ message: one.id, by: textOf(one.from_address_email), text: wordsOf(one), at: Date.parse(String(one.timestamp_email ?? one.timestamp_created)) })), parts)
}
export const ANSWERED: Readonly<Record<string, Answered>> = { 'answered-since': answeredSince }

interface Reply { mail: string; talk: string | null; to: string; sender: string; subject: string }
async function answerToCome(parts: ShowParts): Promise<ShownBefore> {
  const { input } = parts
  const mail = await mailAt(parts, input.mail)
  const to = textOf(mail.from_address_email)
  if (kindOf(mail) !== 'came_in' || to === null) throw new BadInput('Only a mail that came in can be answered, and this one went out.')
  const cc = textsIn(input.cc).map((one) => one.trim())
  const wrong = cc.find((one) => !isAddress(one))
  if (wrong !== undefined) throw new BadInput(`"${startOf(wrong, 100)}" is no mail address.`)
  const { subject: theirs } = withoutMark(mail.subject ?? '')
  const subject = isText(input.subject) ? input.subject.trim() : /^\s*(re|aw)\s*:/i.test(theirs) ? theirs.trim() : `Re: ${theirs}`.trim()
  const raw: Reply = { mail: mail.id, talk: textOf(mail.thread_id), to, sender: mail.eaccount, subject }
  return { as: { name: mail.eaccount }, parts: [{ to: [to, ...cc].join(', '), title: subject, text: String(input.text), raw: raw as unknown as JsonObject }], people: 1 + cc.length }
}

/** What the check of an address says, while it is still at work or when it has ended. */
const checkFrom = (mail: string, one: Check, wasCheckedBefore: boolean): JsonObject => ({
  mail, state: one.verification_status === 'verified' ? 'arrives' : one.verification_status === 'invalid' ? 'does_not_arrive' : 'still_checked', takesEverything: typeof one.catch_all === 'boolean' ? one.catch_all : null, wasCheckedBefore, creditsLeft: whole(one.credits),
})
async function checkBefore(parts: Asks, mail: string): Promise<Check | null> {
  const { status, value } = await parts.ask({ method: 'GET', path: '/email-verification/{mail}' }, { mail }, { takes: [404] })
  return status === 404 ? null : said<Check>(value, ({ verification_status: state }) => isText(state))
}

export const RUN: AppFunctions[string] = {
  async campaigns(parts) {
    const { input, limit } = parts
    const status = STATES.find(([, name]) => name === input.state)?.[0]
    const { all, more } = await campaignsBy(parts, { search: isText(input.name) ? input.name.trim() : undefined, status }, limit)
    const numbers = all.length === 0 ? new Map<string, Numbers>() : await numbersOf(parts, all.map(({ id }) => id), {})
    return {
      found: all.map((one) => { const of = numbers.get(one.id); return { campaign: one.id, name: one.name, state: stateOf(one.status), senders: one.email_list ?? [], people: count(of?.leads_count), sent: count(of?.emails_sent_count), answered: count(of?.reply_count_unique, of?.reply_count), madeAt: timeOf(one.timestamp_created), changedAt: timeOf(one.timestamp_updated) } }), more,
    }
  },
  async campaign(parts) {
    const one = await campaignNamed(parts, parts.input.campaign)
    const why = NOT_SENDING[one.not_sending_status ?? 0]
    return {
      campaign: one.id, name: one.name, state: stateOf(one.status), ...(why !== undefined && isAtWork(one) && { whyNotSending: why }), mails: mailsOf(one), senders: one.email_list ?? [],
      when: (one.campaign_schedule?.schedules ?? []).map(({ days, timing, timezone }) => ({ days: [1, 2, 3, 4, 5, 6, 0].filter((day) => days[String(day)] === true).map((day) => DAYS[day]!), from: timing.from, to: timing.to, zone: known(timezone) })), firstDay: textOf(one.campaign_schedule?.start_date), lastDay: textOf(one.campaign_schedule?.end_date),
      mailsADay: whole(one.daily_limit), newPeopleADay: whole(one.daily_max_leads), stopsOnAnswer: one.stop_on_reply === true, looksWhoOpens: one.open_tracking === true, looksWhoClicks: one.link_tracking === true, madeAt: timeOf(one.timestamp_created), changedAt: timeOf(one.timestamp_updated),
    }
  },
  async 'make-campaign'(parts) {
    const { input, known: before, writeDown, now } = parts
    const name = String(input.name).trim()
    const body = {
      name, sequences: [{ steps: stepsFrom(input.mails as Json[]) }], campaign_schedule: scheduleFrom(input, null, now()), email_list: textsIn(input.senders).map((one) => one.trim()), stop_on_reply: input.stopsOnAnswer !== false, open_tracking: input.looksWhoOpens === true, link_tracking: input.looksWhoClicks === true,
      // whoever wants no more can say so with one press, in every mail program
      insert_unsubscribe_header: true, ...(typeof input.mailsADay === 'number' && { daily_limit: input.mailsADay }), ...(typeof input.newPeopleADay === 'number' && { daily_max_leads: input.newPeopleADay }),
    }
    const same = async () => (await campaignsBy(parts, { search: name }, PER_PAGE)).all.filter((one) => one.name === name)
    if (before) {
      const wanted = contentOf(body as unknown as Campaign)
      const ours = (await same()).find((one) => !textsIn(before.there).includes(one.id) && Date.parse(one.timestamp_created) >= Date.parse(String(before.at)) - CLOCKS_MS && isSameJson(contentOf(one), wanted))
      if (ours) return { campaign: ours.id, name: ours.name }
      const left = stillComing(now(), before.at)
      if (left > 0) throw new NotYet('No answer came from Instantly, and its list of campaigns may not know a new one yet.', left)
    }
    noteBroken(parts, await sendersOf(parts, body.email_list))
    await writeDown({ at: now().toISOString(), there: (await same()).map(({ id }) => id) })
    const made = said<Campaign>((await sent(parts, 'POST', '/campaigns', { body: body as unknown as Json })).value, isWholeOne)
    return { campaign: made.id, name: made.name }
  },
  async 'change-campaign'(parts) {
    const { input, known: before, now } = parts
    const campaign = await campaignNamed(parts, input.campaign)
    const senders = Array.isArray(input.senders) ? await sendersOf(parts, textsIn(input.senders)) : null
    if (senders) noteBroken(parts, senders)
    const body: JsonObject = {
      ...(isText(input.name) && { name: input.name.trim() }), ...(Array.isArray(input.mails) && { sequences: [{ steps: stepsFrom(input.mails) }] }), ...(senders && { email_list: senders.map(({ email }) => email) }), ...(TIMES.some((name) => input[name] !== undefined) && { campaign_schedule: scheduleFrom(input, campaign.campaign_schedule ?? null, now()) }),
      ...(typeof input.mailsADay === 'number' && { daily_limit: input.mailsADay }), ...(input.newPeopleADay !== undefined && { daily_max_leads: input.newPeopleADay }), ...(typeof input.stopsOnAnswer === 'boolean' && { stop_on_reply: input.stopsOnAnswer }), ...(typeof input.looksWhoOpens === 'boolean' && { open_tracking: input.looksWhoOpens }),
      ...(typeof input.looksWhoClicks === 'boolean' && { link_tracking: input.looksWhoClicks }),
    }
    if (Object.keys(body).length === 0) throw new BadInput('Say what is to change: the name, the mails, the senders, when it sends, or a limit.')
    const old = isObject(before?.before) ? before.before : onlyFields(campaign, Object.keys(body))
    const next = await changeCampaign(parts, campaign, body, old)
    return { campaign: campaign.id, before: JSON.stringify(old), now: JSON.stringify(next) }
  },
  async 'put-campaign-back'(parts) {
    const [before, now] = [parts.input.before, parts.input.now].map((text) => {
      let value: Json | undefined
      try { value = JSON.parse(String(text)) as Json } catch { value = undefined }
      if (!isObject(value) || Object.keys(value).length === 0 || Object.keys(value).some((name) => !(FIELDS as readonly string[]).includes(name))) throw new BadInput('This is not what "Change a campaign" has given back.')
      return value
    }) as [JsonObject, JsonObject]
    const campaign = await campaignAt(parts, String(parts.input.campaign))
    if (!isSameJson(Object.keys(before).sort(), Object.keys(now).sort())) throw new BadInput('What comes back and what stands there now are not about the same.')
    if (!parts.known && !isSameJson(onlyFields(campaign, Object.keys(now)), now)) throw new ChangedThere('Somebody has changed this campaign in the meantime, so nothing was put back.')
    await changeCampaign(parts, campaign, before, now)
    return { campaign: campaign.id }
  },
  async 'start-campaign'(parts) {
    const { campaign, name } = (parts.agreed ?? (await mailsToCome(parts))).parts[0]!.raw as { campaign: string; name: string }
    if (!parts.known) await parts.writeDown({ campaign, name })
    const { value } = await sent(parts, 'POST', '/campaigns/{campaign}/activate', { values: { campaign }, how: { mayRepeat: true } })
    said<Campaign>(value, ({ id }) => id === campaign)
    return { campaign, name }
  },
  async 'pause-campaign'(parts) {
    const one = await campaignNamed(parts, parts.input.campaign)
    // a try before may have stopped it
    if (!parts.known && !isAtWork(one)) throw new BadInput(`This campaign does not run, so there is nothing to stop. It is ${stateOf(one.status).replaceAll('_', ' ')}.`)
    if (!parts.known) await parts.writeDown({ begun: true })
    if (one.status !== 2) await sent(parts, 'POST', '/campaigns/{id}/pause', { values: { id: one.id }, how: { mayRepeat: true } })
    return { campaign: one.id, name: one.name }
  },
  async 'delete-campaign'(parts) {
    const { campaign } = parts.agreed!.parts[0]!.raw as { campaign: string }
    if (!parts.known) await parts.writeDown({ campaign })
    // it was there, so when it is gone, a try before has done it
    await sent(parts, 'DELETE', '/campaigns/{campaign}', { values: { campaign }, how: { mayRepeat: true, takes: [404] } })
    return { campaign }
  },
  async 'numbers-of-campaign'(parts) {
    const { input } = parts
    const [from, to] = [dayIn(input.from) ?? undefined, dayIn(input.to) ?? undefined]
    if (from !== undefined && to !== undefined && to < from) throw new BadInput(`The last day, ${to}, lies before the first one, ${from}.`)
    const one = await campaignNamed(parts, input.campaign)
    // "Date-only values are interpreted as UTC midnight": the last day counts only when the range ends with the day after it
    const range = { start_date: from, end_date: to === undefined ? undefined : new Date(Date.parse(to) + DAY).toISOString().slice(0, 10) }
    const of = (await numbersOf(parts, [one.id], range)).get(one.id)
    const steps = await got(parts, '/campaigns/analytics/steps', { query: { campaign_id: one.id, ...range } })
    if (!Array.isArray(steps)) throw half()
    const isPlace = (value: unknown): boolean => typeof value === 'string' && /^\d{1,3}$/.test(value)
    return {
      campaign: one.id, name: one.name, state: stateOf(one.status), people: count(of?.leads_count), writtenTo: count(of?.contacted_count), sent: count(of?.emails_sent_count), opened: count(of?.open_count_unique, of?.open_count), clicked: count(of?.link_click_count_unique, of?.link_click_count), answered: count(of?.reply_count_unique, of?.reply_count),
      automaticAnswers: count(of?.reply_count_automatic), bounced: count(of?.bounced_count), signedOff: count(of?.unsubscribed_count), finished: count(of?.completed_count), chances: count(of?.total_opportunities),
      mails: (steps as unknown as StepNumbers[]).filter(({ step, variant }) => isPlace(step) && isPlace(variant)).sort((a, b) => Number(a.step) - Number(b.step) || Number(a.variant) - Number(b.variant))
        .map((some) => ({ mail: Number(some.step) + 1, wording: String.fromCharCode(65 + (Number(some.variant) % 26)), sent: count(some.sent), opened: count(some.unique_opened, some.opened), clicked: count(some.unique_clicks, some.clicks), answered: count(some.unique_replies, some.replies) })),
    }
  },

  async leads(parts) {
    const { input, limit } = parts
    if (isText(input.campaign) && isText(input.list)) throw new BadInput('Look in a campaign or in a list, one of the two.')
    const [campaign, list] = [isText(input.campaign) ? (await campaignNamed(parts, input.campaign)).id : undefined, isText(input.list) ? (await listNamed(parts, input.list)).id : undefined]
    const { all, more } = await leadsBy(parts, {
      ...(campaign !== undefined && { campaign }), ...(list !== undefined && { list_id: list }), ...(isText(input.words) && { search: input.words.trim() }), ...(Array.isArray(input.mails) && { contacts: textsIn(input.mails).map((one) => one.trim().toLowerCase()) }), ...(isText(input.only) && { filter: FILTERS[input.only]! }),
    }, limit)
    return { found: all.map(leadFrom), more }
  },
  async 'add-leads'(parts) {
    const { input, writeDown } = parts
    const shown = parts.agreed ?? (await peopleToCome(parts))
    const { fates, campaign, list } = shown.parts[0]!.raw as { fates: string; campaign?: string; list?: string }
    if (!parts.known) await writeDown({ fates })
    const people = input.people as JsonObject[]
    const coming = [...fates].flatMap((fate, index) => (fate === 's' ? [index] : []))
    // "A retry with the same key and the same leads does not insert the leads again, and reports the leads it already created"
    const { value } = await parts.ask({ method: 'POST', path: '/leads/add', body: { idempotency_key: '${run.key}', [campaign === undefined ? 'list_id' : 'campaign_id']: '${input.to}', leads: '${input.leads}', ...(campaign !== undefined && input.evenInOthers !== true && { skip_if_in_campaign: true }) } }, { to: campaign ?? list!, leads: coming.map((index) => personFrom(people[index]!)) }, { mayRepeat: true })
    const answer = said<Added>(value, ({ created_leads: made }) => Array.isArray(made))
    const ids = new Map(answer.created_leads!.map(({ index, id }) => [index, id]))
    const mailOf = (index: number): string => String(people[index]!.mail).trim()
    // Instantly counts only how many it has left out for which reason. With one reason, it is the one of them all
    const reasons = ([['in_blocklist', 'is_blocked'], ['duplicated_leads', 'is_in_it_already'], ['skipped_count', 'is_in_another_campaign'], ['invalid_email_count', 'not_taken']] as const).filter(([name]) => count(answer[name]) > 0)
    const why = reasons.length === 1 ? reasons[0]![1] : 'not_taken'
    if (campaign !== undefined && answer.remaining_in_plan === 0) parts.note('The plan of this workspace has no place for more people this month.')
    return {
      ...(campaign !== undefined && { campaign }), ...(list !== undefined && { list }), added: coming.flatMap((index, nth) => (ids.has(nth) ? [{ lead: ids.get(nth)!, mail: mailOf(index) }] : [])),
      leftOut: [...fates].flatMap((fate, index) => (fate === 's' ? [] : [{ mail: mailOf(index), why: IN_WORDS[WHY[fate as keyof typeof WHY]]! }])).concat(coming.flatMap((index, nth) => (ids.has(nth) ? [] : [{ mail: mailOf(index), why }]))),
    }
  },
  async 'change-lead'(parts) {
    const { input, known: before, writeDown } = parts
    const { lead: id, ...next } = input
    if (Object.keys(next).length === 0) throw new BadInput('Say what is to change: a name, the company, a field, or how it goes with them.')
    const one = await leadAt(parts, id)
    const old = isObject(before?.before) ? before.before : stateOfLead(one, next)
    if (!before) await writeDown({ before: old }, 'before')
    return { lead: one.id, before: old, now: await changeLead(parts, one, next) }
  },
  async 'put-lead-back'(parts) {
    const [before, now] = [parts.input.before, parts.input.now] as [JsonObject, JsonObject]
    const one = await leadAt(parts, parts.input.lead)
    if (Object.keys(before).length === 0 || !isSameJson(Object.keys(before).sort(), Object.keys(now).sort())) throw new BadInput('What comes back and what stands there now are not about the same.')
    if (!parts.known && !isSameJson(stateOfLead(one, now), now)) throw new ChangedThere('Somebody has changed this lead in the meantime, so nothing was put back.')
    if (!parts.known) await parts.writeDown({ before: now }, 'before')
    await changeLead(parts, one, before)
    return { lead: one.id }
  },
  async 'delete-lead'(parts) {
    const { lead } = parts.agreed!.parts[0]!.raw as { lead: string }
    if (!parts.known) await parts.writeDown({ lead })
    await sent(parts, 'DELETE', '/leads/{lead}', { values: { lead }, how: { mayRepeat: true, takes: [404] } })
    return { lead }
  },

  async mails(parts) {
    const { input, limit } = parts
    const [since, until] = [isText(input.since) ? timeIn(input.since, 'since') : null, isText(input.until) ? timeIn(input.until, 'until') : null]
    if (since !== null && until !== null && until <= since) throw new BadInput('"until" has to be later than "since".')
    const campaign = isText(input.campaign) ? (await campaignNamed(parts, input.campaign)).id : undefined
    const { all, more } = await mailsBy(parts, {
      campaign_id: campaign, email_type: { came_in: 'received', went_out: 'sent', written_by_hand: 'manual' }[String(input.what)], lead: isText(input.person) ? input.person.trim() : undefined, eaccount: isText(input.sender) ? input.sender.trim().toLowerCase() : undefined, search: isText(input.talk) ? `thread:${input.talk.trim()}` : undefined,
      is_unread: input.onlyUnread === true ? true : undefined,
      // "created after this timestamp": one that came in at this very moment counts too
      min_timestamp_created: since === null ? undefined : new Date(since - 1).toISOString(), max_timestamp_created: until === null ? undefined : new Date(until).toISOString(),
    }, limit)
    return { found: all.map((one) => mailFrom(one, apartBy(parts))), more }
  },
  mail: async (parts) => mailFrom(await mailAt(parts, parts.input.mail), apartBy(parts)),
  async 'answer-mail'(parts) {
    const { input, known: before, writeDown, now } = parts
    const { mail, talk, to, sender, subject } = (parts.agreed ?? (await answerToCome(parts))).parts[0]!.raw as unknown as Reply
    const [text, cc] = [String(input.text), textsIn(input.cc).map((one) => one.trim())]
    const done = { mail, talk, to: [to, ...cc] }
    const isThere = async (at: Json | undefined): Promise<boolean> => {
      const since = new Date(Date.parse(String(at)) - CLOCKS_MS).toISOString()
      const { all } = await mailsBy(parts, { ...(talk === null ? { lead: to } : { search: `thread:${talk}` }), email_type: 'manual', min_timestamp_created: since }, PER_PAGE)
      return all.some((one) => sameAddress(one.eaccount, sender) && isOurs(input, wordsOf(one), parts.below !== undefined))
    }
    const lost = (isUnsure: boolean, at: Json | undefined) => new NotYet(isUnsure ? 'Instantly does not know whether the mail went out, and its list does not show it. Somebody has to look into the folder "Sent" of the mailbox.' : 'No answer came from Instantly, and its list may not know a new mail yet.', isUnsure ? null : stillComing(now(), at))
    if (before) {
      if (await isThere(before.at)) return done
      // it may have gone out, and a second one would be a mail too many
      if (before.isUnsure === true || stillComing(now(), before.at) > 0) throw lost(before.isUnsure === true, before.at)
    }
    const at = now().toISOString()
    await writeDown({ at })
    const { status } = await sent(parts, 'POST', '/emails/reply', { body: { eaccount: sender, reply_to_uuid: mail, subject, body: input.marked === true ? { html: htmlWith(htmlIn(input), parts.below), text: wordsWith(wordsIn(input), parts.below) } : { html: htmlWith(asMail(text), parts.below), text: wordsWith(text, parts.below) }, ...(cc.length > 0 && { cc_address_email_list: cc.join(',') }) }, how: { takes: [400], only: ['send_outcome_unknown'] } })
    if (status !== 400) return done
    await writeDown({ at, isUnsure: true })
    if (await isThere(at)) return done
    throw lost(true, at)
  },
  async 'check-address'(parts) {
    const { input, known: before, writeDown, now } = parts
    const mail = String(input.mail).trim().toLowerCase()
    if (!isAddress(mail)) throw new BadInput(`"${startOf(mail, 100)}" is no mail address.`)
    const old = await checkBefore(parts, mail)
    // what a try before has paid for is no old check
    if (old) return checkFrom(mail, old, before === null)
    const left = before ? stillComing(now(), before.at) : 0
    if (left > 0) throw new NotYet('No answer came from Instantly. In a minute it says whether it has begun with the check.', left)
    await writeDown({ at: now().toISOString() }, 'paid')
    let one = said<Check>((await sent(parts, 'POST', '/email-verification', { body: { email: mail }, how: { costs: true } })).value, ({ verification_status: state }) => isText(state))
    for (const ms of [1_000, 2_000, 3_000]) {
      if (one.verification_status !== 'pending') break
      await parts.wait(ms)
      one = { ...one, ...((await checkBefore(parts, mail)) ?? {}) }
    }
    if (one.verification_status === 'pending') parts.note('Instantly still checks this address. Ask again in some minutes: that costs nothing.')
    return checkFrom(mail, one, false)
  },
  async senders(parts) {
    const { input, limit } = parts
    const status = Object.entries(SENDER_STATES).find(([, name]) => name === input.state)?.[0]
    const { all, more } = await accountsBy(parts, { search: isText(input.words) ? input.words.trim() : undefined, status }, limit)
    return {
      found: all.map((one) => ({
        sender: one.email, name: [one.first_name, one.last_name].filter((part) => textOf(part) !== null).join(' '), state: SENDER_STATES[one.status ?? 1] ?? 'cannot_send', problem: isBroken(one) ? (textOf(one.status_message?.e_message) ?? textOf(one.status_message?.response)) : null,
        kind: { 2: 'google', 3: 'microsoft', 4: 'amazon', 8: 'instantly', 11: 'instantly' }[one.provider_code ?? 1] ?? 'own_server', mailsADay: whole(one.daily_limit), isWarmedUp: one.warmup_status === 1, health: whole(one.stat_warmup_score), answersTo: textOf(one.reply_to), madeAt: timeOf(one.timestamp_created),
      })), more,
    }
  },
  async 'new-answers'(parts) {
    const { input, limit, run } = parts
    const campaign = isText(input.campaign) ? (await campaignNamed(parts, input.campaign)).id : undefined
    const [since, until] = [Date.parse(String(run.since)), Date.parse(String(run.until))]
    const { all, more } = await mailsBy(parts, { campaign_id: campaign, email_type: 'received', sort_order: 'asc', min_timestamp_created: new Date(since - 1).toISOString(), max_timestamp_created: new Date(until).toISOString() }, limit)
    const wanted = all.filter((one) => textOf(one.campaign_id) !== null && (input.evenAutomatic === true || one.is_auto_reply !== 1) && Date.parse(one.timestamp_created) >= since && Date.parse(one.timestamp_created) < until)
    return { found: wanted.map((one) => ({ ...mailFrom(one, apartBy(parts)), cameAt: timeOf(one.timestamp_created) })), more }
  },
}

export const SHOW: AppShows[string] = {
  'mails-of-campaign': mailsToCome,
  async 'campaign-that-goes'(parts) {
    // a try before may have deleted it already
    if (parts.known) return { parts: [{ raw: parts.known }] }
    const one = await campaignNamed(parts, parts.input.campaign)
    if (isAtWork(one)) throw new BadInput('This campaign is running. Pause it first.')
    return { parts: [{ title: one.name, raw: { campaign: one.id } }], records: 1 + count((await numbersOf(parts, [one.id], {})).get(one.id)?.leads_count) }
  },
  'who-comes-into-it': peopleToCome,
  async 'lead-that-goes'(parts) {
    if (parts.known) return { parts: [{ raw: parts.known }] }
    const one = await leadAt(parts, parts.input.lead)
    return { parts: [{ to: nameOf(one) || one.id, raw: { lead: one.id } }], records: 1 }
  },
  'answer-to-come': answerToCome,
  async 'what-a-check-costs'(parts) {
    const mail = String(parts.input.mail).trim()
    if (!isAddress(mail)) throw new BadInput(`"${startOf(mail, 100)}" is no mail address.`)
    return { parts: [{ to: mail }], facts: [{ kind: 'costs', value: parts.known === null && (await checkBefore(parts, mail.toLowerCase())) !== null ? '0 credits' : '1 credit' }] }
  },
}

export const CHOICES: ChoicesOf = {
  campaign: async (parts) => nameOrNumber((await campaignsBy(parts, {}, 2_000)).all),
  list: async (parts) => nameOrNumber((await listsBy(parts, {}, 2_000)).all),
  sender: async (parts) => eachOnce((await accountsBy(parts, {}, 2_000)).all.map((one) => ({ name: one.email, about: [one.first_name, one.last_name].filter((part) => textOf(part) !== null).join(' ') }))),
}
