/**
 * What happens around a person: calls, meetings, emails and tasks, the lists in which they are, what they think of us, and their wish to be forgotten.
 *
 * - https://developers.hubspot.com/docs/api-reference/latest/crm/activities/calls/guide, and the same for meetings, emails and tasks
 * - https://developers.hubspot.com/docs/api-reference/latest/crm/lists/guide
 * - https://developers.hubspot.com/docs/api-reference/latest/crm/objects/feedback-submissions/guide
 * - https://developers.hubspot.com/docs/api-reference/latest/crm/objects/contacts/guide#permanently-delete-a-contact-gdpr-compliant
 *
 * An event can have no property with a value that is there once only. So it is known by its time to the thousandth of a second, which is that of our
 * attempt, as a note is.
 */
import { BadInput } from '../../calls/fill.ts'
import { asText } from '../../calls/html.ts'
import { isObject, type Json, type JsonObject } from '../../json.ts'
import { attemptAt, CLOCKS_MS, inAnswer, isText, squeezed, textOrNull } from '../common.ts'
import type { AppFunction, FunctionParts, PrepareParts } from '../index.ts'
import type { Show } from '../shown.ts'
import { namedBy, nameFrom, objectOf } from './kinds.ts'
import { asItWasRead, type Asks, beside, CRM, inParts, is, joinedTo, numberOf, numbersOf, QUESTION, readAll, type Row, searched, since, textOr, time } from './shared.ts'
import { htmlIn } from '../texts/letter.ts'

// ── Calls, meetings, emails, tasks and notes ──────────────────────────────────────────────────

type Around = 'contact' | 'company' | 'deal' | 'ticket'
const AROUND: Readonly<Record<Around, string>> = { contact: 'contacts', company: 'companies', deal: 'deals', ticket: 'tickets' }
interface Event {
  many: string
  title: string | null
  text: string
  /** The numbers of the associations: https://developers.hubspot.com/docs/api-reference/latest/crm/associations/associate-records/guide#association-type-id-values */
  on: Readonly<Record<Around, number>>
  /** What else is read. */
  names: readonly string[]
}
const EVENTS: Readonly<Record<string, Event>> = {
  call: { many: 'calls', title: 'hs_call_title', text: 'hs_call_body', on: { contact: 194, company: 182, deal: 206, ticket: 220 }, names: ['hs_call_direction', 'hs_call_duration', 'hs_call_status'] },
  meeting: { many: 'meetings', title: 'hs_meeting_title', text: 'hs_meeting_body', on: { contact: 200, company: 188, deal: 212, ticket: 226 }, names: ['hs_meeting_start_time', 'hs_meeting_end_time', 'hs_meeting_location', 'hs_meeting_outcome'] },
  email: { many: 'emails', title: 'hs_email_subject', text: 'hs_email_html', on: { contact: 198, company: 186, deal: 210, ticket: 224 }, names: ['hs_email_text', 'hs_email_direction', 'hs_email_status', 'hs_email_from_email', 'hs_email_to_email'] },
  task: { many: 'tasks', title: 'hs_task_subject', text: 'hs_task_body', on: { contact: 204, company: 192, deal: 216, ticket: 230 }, names: ['hs_task_status', 'hs_task_priority', 'hs_task_type'] },
  note: { many: 'notes', title: null, text: 'hs_note_body', on: { contact: 202, company: 190, deal: 214, ticket: 228 }, names: [] },
}
const namesOf = ({ title, text, names }: Event): string[] => ['hs_timestamp', 'hubspot_owner_id', ...(title === null ? [] : [title]), text, ...names]
const OUTCOMES: Readonly<Record<string, string>> = { planned: 'SCHEDULED', took_place: 'COMPLETED', moved: 'RESCHEDULED', nobody_came: 'NO_SHOW', called_off: 'CANCELED' }
const KINDS_OF_TASK: Readonly<Record<string, string>> = { to_do: 'TODO', call: 'CALL', email: 'EMAIL' }
const PRIORITIES: Readonly<Record<string, string>> = { low: 'LOW', medium: 'MEDIUM', high: 'HIGH' }
const wordFor = (words: Readonly<Record<string, string>>, value: string | null | undefined): string | null => Object.entries(words).find(([, its]) => its === value)?.[0] ?? null

function eventFrom(kind: string, { id, properties: at, createdAt, updatedAt }: Row): JsonObject {
  const { title, text } = EVENTS[kind]!
  const body = at[text] || (kind === 'email' ? at.hs_email_text : null)
  const milliseconds = Number(at.hs_call_duration ?? Number.NaN)
  const isIn = kind === 'call' ? at.hs_call_direction === 'INBOUND' : kind === 'email' ? at.hs_email_direction === 'INCOMING_EMAIL' : null
  const when = at.hs_timestamp ?? createdAt
  return {
    kind, event: id, title: title === null ? null : textOr(at[title]), text: body ? asText(body) : null, at: when, endsAt: textOr(at.hs_meeting_end_time), owner: textOr(at.hubspot_owner_id),
    isIncoming: (kind === 'call' && at.hs_call_direction) || (kind === 'email' && at.hs_email_direction) ? isIn : null, minutes: Number.isNaN(milliseconds) || kind !== 'call' ? null : Math.round(milliseconds / 60_000),
    from: textOr(at.hs_email_from_email), to: textOr(at.hs_email_to_email), place: textOr(at.hs_meeting_location), outcome: wordFor(OUTCOMES, at.hs_meeting_outcome),
    isDone: kind === 'task' ? at.hs_task_status === 'COMPLETED' : null, priority: wordFor(PRIORITIES, at.hs_task_priority), way: wordFor(KINDS_OF_TASK, at.hs_task_type), madeAt: createdAt, changedAt: updatedAt,
  }
}
const eventOf = (value: Json | undefined): Event => {
  const found = isText(value) && Object.hasOwn(EVENTS, value) ? EVENTS[value] : undefined
  if (!found) throw new BadInput('"kind" has to be call, meeting, email, task or note.')
  return found
}

/** The time to the second as somebody says it, and the thousandth of our attempt: nobody sees it, and it tells ours from every other. */
const marked = (value: string, run: PrepareParts['run']): string => new Date(Math.floor(Number(time(value)) / 1_000) * 1_000 + (Date.parse(attemptAt(run)) % 1_000)).toISOString()

/** The properties of an event as HubSpot takes them. `there`: for a change, the one that is there. */
function eventValues(kind: string, input: JsonObject, run: PrepareParts['run'], isNew: boolean): JsonObject {
  const { title, text } = EVENTS[kind]!
  const values: JsonObject = {}
  if (title !== null && isText(input.title)) values[title] = input.title
  if (input.text !== undefined) values[text] = htmlIn(input)
  if (isText(input.owner)) values.hubspot_owner_id = numberOf(input.owner, 'owner')
  else if (input.owner === null) values.hubspot_owner_id = ''
  // a change keeps the thousandth that is there, because it is asked for by the number
  const when = (value: string): string => (isNew ? marked(value, run) : new Date(Number(time(value))).toISOString())
  if (isText(input.at)) values.hs_timestamp = when(input.at)
  else if (isNew) values.hs_timestamp = attemptAt(run)
  if (kind === 'call') {
    if (typeof input.minutes === 'number') values.hs_call_duration = String(Math.round(input.minutes * 60_000))
    if (typeof input.isIncoming === 'boolean' || isNew) values.hs_call_direction = input.isIncoming === true ? 'INBOUND' : 'OUTBOUND'
    if (isNew) values.hs_call_status = 'COMPLETED'
  }
  if (kind === 'meeting') {
    // "The value for this property should match the value for hs_timestamp"
    if (values.hs_timestamp !== undefined) values.hs_meeting_start_time = values.hs_timestamp
    if (isText(input.endsAt)) {
      if (isText(input.at) && Number(time(input.endsAt)) <= Number(time(input.at))) throw new BadInput('The meeting ends before it begins.')
      values.hs_meeting_end_time = new Date(Number(time(input.endsAt))).toISOString()
    }
    if (input.place !== undefined) values.hs_meeting_location = input.place ?? ''
    if (isText(input.outcome)) values.hs_meeting_outcome = OUTCOMES[input.outcome]!
  }
  if (kind === 'email') {
    if (isNew) values.hs_email_status = 'SENT'
    if (typeof input.isIncoming === 'boolean' || isNew) values.hs_email_direction = input.isIncoming === true ? 'INCOMING_EMAIL' : 'EMAIL'
    // HubSpot fills in from whom and to whom out of these: https://developers.hubspot.com/docs/api-reference/latest/crm/activities/emails/guide#set-email-headers
    if (isText(input.from) || isText(input.to)) values.hs_email_headers = JSON.stringify({ ...(isText(input.from) && { from: { email: input.from } }), to: isText(input.to) ? [{ email: input.to }] : [], cc: [], bcc: [] })
  }
  if (kind === 'task') {
    if (isText(input.priority)) values.hs_task_priority = PRIORITIES[input.priority]!
    if (isText(input.way) || isNew) values.hs_task_type = KINDS_OF_TASK[String(input.way ?? 'to_do')]!
    if (typeof input.isDone === 'boolean' || isNew) values.hs_task_status = input.isDone === true ? 'COMPLETED' : 'NOT_STARTED'
  }
  return values
}
/** On which records it stands. One at least: an event of nobody is found by nobody. */
const onOf = (input: JsonObject): Array<[Around, string]> => (Object.keys(AROUND) as Around[]).filter((name) => isText(input[name])).map((name) => [name, numberOf(input[name], name)])
const writeDown = (kind: string): AppFunction => async (parts) => {
  const { input, run, ask } = parts
  const { many, on } = EVENTS[kind]!
  const records = onOf(input)
  if (records.length === 0) throw new BadInput('Say with whom it was: a contact, a company, a deal or a ticket.')
  const { value } = await ask({ method: 'POST', path: `${CRM}/{many}`, body: { properties: '${input.values}', associations: '${input.associations}' } }, {
    many, values: eventValues(kind, input, run, true), associations: records.map(([name, id]) => ({ to: { id }, types: [{ associationCategory: 'HUBSPOT_DEFINED', associationTypeId: on[name] }] })),
  })
  return { kind, event: textOrNull((value as JsonObject).id) }
}
/** Ours has the thousandth of our attempt, is younger than it, and has the same title. */
const wroteDown = (kind: string): AppFunction => async (parts) => {
  const { input, run, ask } = parts
  const { many, title } = EVENTS[kind]!
  const [[around, id]] = onOf(input) as [[Around, string]]
  const { value } = await ask({ method: 'GET', path: `${CRM}/{object}/{id}`, query: { associations: '${input.many}', properties: 'hs_object_id' } }, { object: AROUND[around], id, many })
  // the newest ones have the highest numbers
  const newest = beside(value as unknown as Row, many).reverse().slice(0, 100)
  const wanted = eventValues(kind, input, run, true)
  const from = Date.parse(attemptAt(run)) - CLOCKS_MS
  const rows = await readAll(parts, many, newest, ['hs_timestamp', ...(title === null ? [] : [title])])
  return { found: rows.filter(({ properties: at, createdAt }) => Date.parse(at.hs_timestamp ?? '') === Date.parse(String(wanted.hs_timestamp)) && Date.parse(createdAt) >= from && (title === null || (at[title] ?? '') === String(wanted[title] ?? ''))).map((one) => ({ kind, event: one.id })) }
}

/** All kinds in one list, the newest first. HubSpot asks for each kind by itself. */
const findEvents: AppFunction = async (parts) => {
  const { input, limit } = parts
  const kinds = Array.isArray(input.kinds) && input.kinds.length > 0 ? (input.kinds as string[]) : Object.keys(EVENTS)
  const records = onOf(input)
  if (records.length === 0) throw new BadInput('Say around whom: a contact, a company, a deal or a ticket.')
  const filters = [
    ...records.map(([name, id]) => is(`associations.${name}`, id)), ...(isText(input.since) ? [since('hs_timestamp', time(input.since))] : []), ...(isText(input.until) ? [{ propertyName: 'hs_timestamp', operator: 'LTE', value: time(input.until) }] : []),
  ]
  const all: JsonObject[] = []
  for (const kind of kinds) {
    const its = eventOf(kind)
    all.push(...(await searched(parts, its.many, { filters, names: namesOf(its), sort: 'hs_timestamp', ...(isText(input.words) && { words: input.words }) }, limit)).map((one) => eventFrom(kind, one)))
  }
  return { events: all.sort((a, b) => Date.parse(String(b.at)) - Date.parse(String(a.at))).slice(0, limit + 1) }
}
async function readEvent(parts: Asks & Pick<PrepareParts, 'input'>): Promise<{ kind: string; row: Row }> {
  const { input, ask } = parts
  const its = eventOf(input.kind)
  const { value } = await ask({ method: 'GET', path: `${CRM}/{many}/{event}`, query: { properties: '${input.names}', associations: 'contacts,companies,deals,tickets' } }, { many: its.many, event: numberOf(input.event, 'event'), names: namesOf(its).join(',') })
  return { kind: String(input.kind), row: value as unknown as Row }
}
const read: AppFunction = async (parts) => {
  const { kind, row } = await readEvent(parts)
  return { ...eventFrom(kind, row), contacts: beside(row, 'contacts'), companies: beside(row, 'companies'), deals: beside(row, 'deals'), tickets: beside(row, 'tickets') }
}
const change: AppFunction = async (parts) => {
  const { input, run, ask } = parts
  const its = eventOf(input.kind)
  const values = eventValues(String(input.kind), input, run, false)
  if (Object.keys(values).length === 0) throw new BadInput('Say what to change: nothing here is something that an event of this kind has.')
  const event = numberOf(input.event, 'event')
  await asItWasRead(parts, its.many, event)
  await ask({ method: 'PATCH', path: `${CRM}/{many}/{event}`, body: { properties: '${input.values}' } }, { many: its.many, event, values })
  return { kind: input.kind!, event: input.event! }
}
const isSo = (wanted: string, there: string | null | undefined): boolean => {
  if (wanted === (there ?? '')) return true
  if (/^\d{4}-\d\d-\d\dT/.test(wanted)) return Date.parse(wanted) === Date.parse(there ?? '')
  return squeezed(asText(wanted)) === squeezed(asText(there ?? ''))
}
const changed: AppFunction = async (parts) => {
  const { input, run, ask } = parts
  const its = eventOf(input.kind)
  const { hs_email_headers: _, ...values } = eventValues(String(input.kind), input, run, false)
  const { value } = await ask({ method: 'GET', path: `${CRM}/{many}/{event}`, query: { properties: '${input.names}' } }, { many: its.many, event: numberOf(input.event, 'event'), names: Object.keys(values).join(',') })
  const { properties: there } = value as unknown as Row
  return { found: Object.entries(values).every(([name, one]) => isSo(String(one), there[name])) ? [{ kind: input.kind!, event: input.event! }] : [] }
}
const remove: AppFunction = async (parts) => {
  const { input, ask } = parts
  const its = eventOf(input.kind)
  const event = numberOf(input.event, 'event')
  // a 204 comes also for what is not there
  if ((await readAll(parts, its.many, [event], ['hs_object_id'])).length === 0) throw new BadInput('HubSpot has no such event, or it is deleted already.')
  await ask({ method: 'DELETE', path: `${CRM}/{many}/{event}` }, { many: its.many, event }, { mayRepeat: true })
  return { kind: input.kind!, event }
}
const removed: AppFunction = async (parts) => ({ found: (await readAll(parts, eventOf(parts.input.kind).many, [numberOf(parts.input.event, 'event')], ['hs_object_id'], { archived: true })).map(({ id }) => ({ kind: parts.input.kind!, event: id })) })

// ── Lists ─────────────────────────────────────────────────────────────────────────────────────

const LISTS = '/crm/lists/2026-09'
interface ListHead { listId: string; name: string; processingType: string; objectTypeId: string; updatedAt?: string; createdAt?: string; additionalProperties?: Record<string, string> }
/** `by_hand`: people put somebody in. `by_rules`: HubSpot does it by itself, and nobody else can. `once`: by rules, and since then by hand. */
const WAYS: Readonly<Record<string, string>> = { by_hand: 'MANUAL', by_rules: 'DYNAMIC', once: 'SNAPSHOT' }
const findLists: AppFunction = async (parts) => {
  const { input, limit, ask } = parts
  const lists: ListHead[] = []
  for (let offset = 0; ;) {
    const { value } = await ask({ method: 'POST', path: `${LISTS}/search`, body: { query: '${input.words}', processingTypes: '${input.ways}', additionalProperties: ['hs_list_size'], offset: '${input.offset}', count: 100, listIds: [] } }, { ...(isText(input.words) && { words: input.words.trim() }), ways: isText(input.way) ? [WAYS[input.way]!] : Object.values(WAYS), offset }, QUESTION)
    const { lists: some, hasMore, offset: next } = value as unknown as { lists: ListHead[]; hasMore: boolean; offset: number }
    lists.push(...some)
    if (!hasMore || some.length === 0 || lists.length > limit) break
    offset = next > offset ? next : offset + some.length
  }
  return { lists: lists.map((one) => { const size = Number(one.additionalProperties?.hs_list_size ?? Number.NaN); return { list: textOrNull(one.listId), name: one.name, way: wordFor(WAYS, one.processingType), object: objectOf(one.objectTypeId), size: Number.isNaN(size) ? null : size, madeAt: textOr(one.createdAt), changedAt: textOr(one.updatedAt) } }) }
}
const headOf = async ({ ask }: Asks, list: string): Promise<ListHead> => ((await ask({ method: 'GET', path: `${LISTS}/{list}` }, { list })).value as unknown as { list: ListHead }).list
/** Who is in it, with their names. */
const readList: AppFunction = async (parts) => {
  const { input, limit, ask } = parts
  const list = numberOf(input.list, 'list')
  const object = objectOf((await headOf(parts, list)).objectTypeId)
  const found = new Map<string, string>()
  for (let after: string | undefined; ;) {
    const { value } = await ask({ method: 'GET', path: `${LISTS}/{list}/memberships`, query: { limit: 250, after: '${input.after}' } }, { list, ...(after !== undefined && { after }) })
    const { results, paging } = value as unknown as { results: Array<{ recordId: string; membershipTimestamp: string }>; paging?: { next?: { after?: string } } }
    for (const { recordId, membershipTimestamp } of results) found.set(String(inAnswer(recordId, 'the number of a record')), membershipTimestamp)
    after = paging?.next?.after
    if (after === undefined || found.size > limit) break
  }
  const named = await namedBy(parts, object)
  const some = [...found].slice(0, limit + 1)
  const names = new Map((await readAll(parts, object, some.map(([id]) => id), named)).map((one) => [one.id, nameFrom(one.properties, named)]))
  return { records: some.map(([record, addedAt]) => ({ object, record, name: names.get(record) ?? null, addedAt })) }
}
const inList = (way: 'add' | 'remove'): AppFunction => async (parts) => {
  const { input, ask } = parts
  const list = numberOf(input.list, 'list')
  const records = numbersOf(input.records, 'records')
  const { processingType, name } = await headOf(parts, list)
  if (processingType === 'DYNAMIC') throw new BadInput(`"${name}" follows its rules: HubSpot puts people in and takes them out by itself. Change the record, or take a list that people fill.`)
  const all = { done: [] as string[], missing: [] as string[] }
  for (const some of inParts(records, 1_000)) {
    // whoever is in it already stays in it, so this can go again
    const { value } = await ask({ method: 'PUT', path: `${LISTS}/{list}/memberships/${way}`, body: '${input.records}' }, { list, records: some }, { mayRepeat: true })
    const { recordsIdsAdded = [], recordIdsRemoved = [], recordIdsMissing = [] } = value as unknown as Record<string, Array<string | number> | undefined>
    all.done.push(...(way === 'add' ? recordsIdsAdded : recordIdsRemoved).map(String))
    all.missing.push(...recordIdsMissing.map(String))
  }
  const [done, missing] = [new Set(all.done), new Set(all.missing)]
  return { list, [way === 'add' ? 'added' : 'taken']: [...done], [way === 'add' ? 'wereIn' : 'wereNotIn']: records.filter((one) => !done.has(one) && !missing.has(one)), notThere: [...missing] }
}

// ── Feedback ──────────────────────────────────────────────────────────────────────────────────

const SURVEYS: Readonly<Record<string, string>> = { would_recommend: 'NPS', was_easy: 'CES', is_satisfied: 'CSAT', other: 'CUSTOM' }
const FEEDBACK = ['hs_survey_name', 'hs_survey_type', 'hs_survey_channel', 'hs_value', 'hs_sentiment', 'hs_response_group', 'hs_content', 'hs_submission_timestamp']
const findFeedback: AppFunction = async (parts) => {
  const { input, limit } = parts
  const filters = [...onOf(input).map(([name, id]) => is(`associations.${name}`, id)), ...(isText(input.survey) ? [is('hs_survey_type', SURVEYS[input.survey]!)] : []), ...(isText(input.since) ? [since('hs_createdate', time(input.since))] : [])]
  const found = await searched(parts, 'feedback_submissions', { filters, names: FEEDBACK, sort: 'hs_createdate', ...(isText(input.words) && { words: input.words }) }, limit)
  return { feedback: found.map(({ id, properties: at, createdAt }) => ({ feedback: id, survey: textOr(at.hs_survey_name), kind: wordFor(SURVEYS, at.hs_survey_type) ?? textOr(at.hs_survey_type)?.toLowerCase() ?? null, rating: textOr(at.hs_value), mood: (textOr(at.hs_sentiment) ?? textOr(at.hs_response_group))?.toLowerCase() ?? null, text: textOr(at.hs_content), at: textOr(at.hs_submission_timestamp) ?? createdAt })) }
}

// ── To be forgotten ───────────────────────────────────────────────────────────────────────────

/**
 * Neither the question to a person nor the answer holds a name or an address: what somebody wants to be forgotten may not go on living in our records.
 * The link leads to the contact in HubSpot, where whoever may see it sees who it is.
 */
const toForget: Show = async (parts) => {
  const contact = numberOf(parts.input.contact, 'contact')
  const [there] = await readAll(parts, 'contacts', [contact], ['createdate'])
  if (!there && parts.known === null) throw new BadInput('HubSpot has no contact with this number, or it is in the archive. Bring it back there first: only a contact that is there can be forgotten.')
  const { value } = await parts.ask({ method: 'GET', path: '/account-info/2026-09/details' })
  const { portalId, uiDomain } = value as { portalId?: number | string; uiDomain?: string }
  const link = isText(uiDomain) && portalId !== undefined ? `https://${uiDomain}/contacts/${portalId}/record/0-1/${contact}` : null
  return { parts: [{ title: contact, raw: { contact } }], people: 1, ...(link !== null && { facts: [{ kind: 'stands_in', value: link }] }) }
}
const forget: AppFunction = async (parts) => {
  const contact = numberOf(parts.input.contact, 'contact')
  await parts.ask({ method: 'POST', path: `${CRM}/contacts/gdpr-delete`, body: { objectId: '${input.contact}' } }, { contact })
  return { contact, isForgotten: true }
}
/** Neither among those that are there, nor in the archive. */
const forgotten: AppFunction = async (parts) => {
  const contact = numberOf(parts.input.contact, 'contact')
  const isThere = (await readAll(parts, 'contacts', [contact], ['hs_object_id'])).length > 0 || (await readAll(parts, 'contacts', [contact], ['hs_object_id'], { archived: true })).length > 0
  return { found: isThere ? [] : [{ contact, isForgotten: true }] }
}

// ── Forms ─────────────────────────────────────────────────────────────────────────────────────

interface Form { id: string; name: string; createdAt?: string; updatedAt?: string; archived?: boolean; fieldGroups?: Array<{ fields?: Array<{ name: string; label?: string; required?: boolean }> }> }
export async function formsOf({ ask }: Asks, limit: number): Promise<Form[]> {
  const found: Form[] = []
  for (let after: string | undefined; ;) {
    const { value } = await ask({ method: 'GET', path: '/marketing/v3/forms', query: { limit: 100, after: '${input.after}' } }, { ...(after !== undefined && { after }) })
    const { results, paging } = value as unknown as { results: Form[]; paging?: { next?: { after?: string } } }
    found.push(...results.filter(({ archived }) => archived !== true))
    after = paging?.next?.after
    if (after === undefined || found.length > limit) return found
  }
}
const listForms: AppFunction = async (parts) => ({
  forms: (await formsOf(parts, parts.limit)).map(({ id, name, createdAt, updatedAt, fieldGroups = [] }) => ({
    form: id, name, fields: fieldGroups.flatMap(({ fields = [] }) => fields).map((one) => ({ field: one.name, title: one.label ?? one.name, isNeeded: one.required === true })), madeAt: textOr(createdAt), changedAt: textOr(updatedAt),
  })),
})
const FORM = /^[0-9a-fA-F-]{8,64}$/
interface Submission { conversionId?: string; submittedAt: number; pageUrl?: string; values?: Array<{ name: string; value: string }> }
/** The newest come first, so it is read until one is older. */
const newSubmissions: AppFunction = async (parts: FunctionParts) => {
  const { input, run, limit, ask } = parts
  const form = String(input.form)
  if (!FORM.test(form)) throw new BadInput('"form" has to be the number of a form, as "list-forms" says it.')
  const from = Date.parse(run.since!)
  const found: JsonObject[] = []
  for (let after: string | undefined; ;) {
    const { value } = await ask({ method: 'GET', path: '/form-integrations/v1/submissions/forms/{form}', query: { limit: 50, after: '${input.after}' } }, { form, ...(after !== undefined && { after }) })
    const { results, paging } = value as unknown as { results: Submission[]; paging?: { next?: { after?: string } } }
    const some = results.filter(({ submittedAt }) => submittedAt >= from)
    found.push(...some.map(({ conversionId, submittedAt, pageUrl, values = [] }) => ({
      form, submission: conversionId ?? `${submittedAt}`, at: new Date(submittedAt).toISOString(), mail: values.find(({ name }) => name === 'email')?.value ?? null, page: pageUrl ?? null, values: values.map(({ name, value: said }) => ({ field: name, value: textOrNull(said) })),
    })))
    after = paging?.next?.after
    const isOver = after === undefined || some.length < results.length
    if (isOver || found.length > limit) return { submissions: found, ...(!isOver && { more: true }) }
  }
}

// ── Two records belong together now ───────────────────────────────────────────────────────────

const JOINS_OF = 5_000
/**
 * HubSpot does not say when two records were joined, only that they are. So those that were changed last are looked at, and what was not joined the last
 * time is new. An event of HubSpot says it at once.
 */
const joinedNow: AppFunction = async (parts) => {
  const { input, ask, remembered, now } = parts
  const [object, toObject] = [objectOf(input.object), objectOf(input.toObject, 'toObject')]
  const rows = await searched(parts, object, { names: ['hs_object_id'], sort: object === 'contacts' ? 'lastmodifieddate' : 'hs_lastmodifieddate' }, JOINS_OF - 1)
  const pairs: Record<string, string[]> = {}
  for (const some of inParts(rows.map(({ id }) => id))) {
    const { value } = await ask({ method: 'POST', path: '/crm/associations/2026-09/{object}/{toObject}/batch/read', body: { inputs: '${input.inputs}' } }, { object, toObject, inputs: some.map((id) => ({ id })) }, QUESTION)
    for (const { from, to, paging } of (value as unknown as { results: Array<{ from: { id: string }; to: Array<{ toObjectId: string | number }>; paging?: { next?: unknown } }> }).results)
      pairs[inAnswer(from.id, 'the number of a record')] = [...new Set(paging?.next ? (await joinedTo(parts, object, from.id, toObject)).map(({ id }) => id) : to.map(({ toObjectId }) => String(inAnswer(toObjectId, 'the number of a record'))))]
  }
  const before = isObject(remembered) ? (remembered as unknown as { at: string; pairs: Record<string, string[]> }) : null
  const at = now().toISOString()
  const news = before === null ? [] : rows.flatMap(({ id: record, createdAt }) => {
    // one that was not among those of the last look is new since then, or nobody can say when it was joined
    const its = before.pairs[record] ?? (Date.parse(createdAt) >= Date.parse(before.at) - CLOCKS_MS ? [] : null)
    return its === null ? [] : (pairs[record] ?? []).filter((one) => !its.includes(one)).map((toRecord) => ({ object, record, toObject, toRecord, at }))
  })
  return { joins: news, remember: { at, pairs: Object.fromEntries(rows.map(({ id }) => [id, pairs[id] ?? []])) } }
}

const events = Object.keys(EVENTS).filter((kind) => kind !== 'note')
export const RUN: Readonly<Record<string, AppFunction>> = {
  ...Object.fromEntries(events.flatMap((kind) => [[`write-down-${kind}`, writeDown(kind)], [`wrote-down-${kind}`, wroteDown(kind)]])),
  'find-events': findEvents, 'read-event': read, 'change-event': change, 'changed-event': changed, 'delete-event': remove, 'deleted-event': removed,
  'find-lists': findLists, 'read-list': readList, 'add-to-list': inList('add'), 'take-from-list': inList('remove'), 'find-feedback': findFeedback, 'forget-person': forget, forgotten, 'list-forms': listForms,
  'new-submissions': newSubmissions, 'records-joined': joinedNow,
}
export const SHOW: Readonly<Record<string, Show>> = { 'to-forget': toForget }
