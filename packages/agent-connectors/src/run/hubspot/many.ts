/**
 * Up to a thousand records in one step: read, made, changed or put into the archive, in parts of a hundred, each with its own result.
 *
 * - The parts: https://developers.hubspot.com/docs/api-reference/latest/crm/using-object-apis#batch-actions
 * - One answer for many (207), and which part of it is whose: https://developers.hubspot.com/docs/api-reference/error-handling#multi-status-errors
 * - The limits: https://developers.hubspot.com/docs/developer-tooling/platform/usage-guidelines
 *
 * Everything that can be seen beforehand is looked at before the first part leaves, so one wrong value does not hold up a hundred others. Behind each
 * part it is written down what became of it. When an answer is lost, the records of that part are read, and only those go out again that do not
 * stand there yet: nothing is written twice.
 */
import { startOf } from '@nexgile/agent-spec/cut'
import { BadInput, NotReady, NotYet } from '../../calls/fill.ts'
import { isObject, type Json, type JsonObject } from '../../json.ts'
import { inAnswer, isSameText, isText, NOTHING_BEGUN, stillComing, versionOf } from '../common.ts'
import { type RecordKind, writtenFields } from '../fields.ts'
import type { AppFunction, AskedAnswer, FunctionParts } from '../index.ts'
import type { Show } from '../shown.ts'
import { KINDS, namedBy, nameFrom, objectOf } from './kinds.ts'
import { sharedQuotes } from './offers.ts'
import { type Asks, BATCH, CRM, HUBSPOT_MARK, inParts, inTexts, link, LINKS, listOf, namesOf, numberOf, QUESTION, readAll, type Row } from './shared.ts'

export const MOST_AT_ONCE = 1_000

/** `not_sent`: HubSpot takes no more today, or somebody keeps the record closed. Everything else is a no of HubSpot, or of our own look before. */
type No = 'refused' | 'not_found' | 'not_sent'
interface Wrong { state: No; field?: string; why: string; /** The record that has this value already. */ there?: string }
interface Wanted { place: number; record?: string; values: Record<string, string>; links: JsonObject[]; digest: string; wrong?: Wrong }
/** What is known of the work so far. The places are those of the list of the input. */
interface Noted {
  of: string
  begunAt: string
  /** Of these nobody knows yet. */
  under: number[]
  /** The record behind each place that is done. */
  done: Record<string, string>
  wrong: Record<string, Wrong>
  calls: number
  again: number
  /** What each place wanted, for another call of the same run. */
  digests: Record<string, string>
  answer?: JsonObject
}

// ── What HubSpot says of one of many ──────────────────────────────────────────────────────────

interface Problem { message?: string; category?: string; context?: Record<string, string[] | string>; errors?: Array<{ message?: string; code?: string; context?: Record<string, string[] | string> }> }
interface Many { results?: Array<Row & { objectWriteTraceId?: string }>; errors?: Problem[]; message?: string; category?: string; policyName?: string }
const allOf = (value: string[] | string | undefined): string[] => (value === undefined ? [] : Array.isArray(value) ? value.map(String) : [String(value)])

/** The name of the property in it. HubSpot says it in more than one way. */
function fieldIn({ message = '', context = {}, errors = [] }: Problem): string | undefined {
  for (const one of [context, ...errors.map(({ context: its = {} }) => its)]) for (const name of ['propertyName', 'properties', 'name']) { const [found] = allOf(one[name]); if (found) return found }
  return /"name":\s*"([a-z0-9_]+)"/i.exec(message)?.[1] ?? /Property "([a-z0-9_]+)"/i.exec(message)?.[1]
}
/** What a person can do something with. The list of objects that HubSpot writes behind a sentence is for programs. */
const wordsOf = ({ message = '', errors = [] }: Problem): string => {
  const inside = /"message":\s*"((?:[^"\\]|\\.)*)"/.exec(message)?.[1]
  return startOf((inside ?? errors[0]?.message ?? message).replaceAll('\\"', '"'), 300) || 'HubSpot refuses it, and does not say why.'
}
function wrongOf(problem: Problem): Wrong {
  const { category = '', message = '' } = problem
  const there = /Existing ID:\s*(\d+)/i.exec(message)?.[1]
  const field = fieldIn(problem) ?? (there !== undefined && /contact/i.test(message) ? 'email' : undefined)
  return { state: /NOT_FOUND/.test(category) ? 'not_found' : 'refused', ...(field !== undefined && { field }), why: wordsOf(problem), ...(there !== undefined && { there }) }
}
/** Whose problem it is: the mark that went with the record, or its number. */
const placesOf = ({ context = {} }: Problem, some: readonly Wanted[]): number[] => {
  const marks = allOf(context.objectWriteTraceId)
  if (marks.length > 0) return marks.map(Number)
  const ids = new Set([...allOf(context.ids), ...allOf(context.id)])
  return some.filter(({ record }) => record !== undefined && ids.has(record)).map(({ place }) => place)
}

// ── What is wanted ────────────────────────────────────────────────────────────────────────────

/** The records that nobody may write in this way: what a customer sees has actions of its own, which show it before. */
export function kindToWrite(value: Json | undefined): string {
  const object = objectOf(value)
  if (object === 'quotes') throw new BadInput('Quotes have actions of their own: "make-quote-for-deal", "change-quote" and "share-quote".')
  if (object === 'feedback_submissions') throw new BadInput('Feedback can only be read.')
  return object
}
/** To what a new record belongs, with the number of the association: https://developers.hubspot.com/docs/api-reference/latest/crm/associations/associate-records/guide */
const BELONGS: Readonly<Record<string, Readonly<Record<string, number>>>> = { ...Object.fromEntries(KINDS.map(({ many, belongsTo }) => [many, belongsTo])), line_items: { deal: 20, quote: 68 } }

/** Each record as HubSpot takes it, or why it cannot be. */
async function wantedIn(parts: FunctionParts, object: string, isNew: boolean): Promise<Wanted[]> {
  const { input, run, fields } = parts
  const given = input.records as JsonObject[]
  if (given.length > MOST_AT_ONCE) throw new BadInput(`At most ${MOST_AT_ONCE} records go in one step.`)
  const names = given.flatMap(({ values }) => (values as JsonObject[]).map(({ field }) => String(field)))
  const kind = await fields(object, [...new Set(names), ...(isNew ? [HUBSPOT_MARK] : [])])
  if (isNew && !kind.fields.some(({ name }) => name === HUBSPOT_MARK)) throw new BadInput(`HubSpot has no property "${HUBSPOT_MARK}" for ${object} with a value that is there once only. An administrator of HubSpot makes it: docs/agents/customer-systems.md says how.`)
  const [ids, mails] = [new Map<string, number>(), new Map<string, number>()]
  const digests = await Promise.all(given.map((one) => versionOf([object, one])))
  // one after the other: of two that are the same, the first in the list gets it
  return given.map((one, place): Wanted => {
    const wanted: Wanted = { place, values: {}, links: [], digest: digests[place]!.slice(0, 12), ...(typeof one.record === 'string' && { record: one.record }) }
    const wrong = (why: string, field?: string): Wanted => ({ ...wanted, wrong: { state: 'refused', why, ...(field !== undefined && { field }) } })
    try {
      if (!isNew) {
        const id = numberOf(one.record, 'record')
        const first = ids.get(id)
        if (first !== undefined) return wrong(`This record stands in the list twice. Its values of place ${first + 1} are taken.`)
        ids.set(id, place)
      }
      wanted.links = Object.entries(BELONGS[object] ?? {}).filter(([name]) => isText(one[name])).map(([name, type]) => link(numberOf(one[name], name), type))
    } catch (error) {
      if (error instanceof BadInput) return wrong(error.message)
      throw error
    }
    for (const { field, value = null } of one.values as JsonObject[]) {
      const name = String(field)
      try {
        const [[key, its]] = Object.entries(inTexts(writtenFields(kind, { [name]: asKind(kind, name, value) }, { isNew: false }))) as [[string, string]]
        if (Object.hasOwn(wanted.values, key)) return wrong(`"${name}" stands there twice.`, name)
        wanted.values[key] = its
      } catch (error) {
        if (error instanceof BadInput) return wrong(error.message, name)
        throw error
      }
    }
    if (isNew) {
      const mail = object === 'contacts' ? wanted.values.email?.trim().toLowerCase() : undefined
      const first = mail ? mails.get(mail) : undefined
      if (first !== undefined) return wrong(`This mail address stands in the list twice. Place ${first + 1} gets it.`, 'email')
      if (mail) mails.set(mail, place)
      wanted.values[HUBSPOT_MARK] = `${run.attempt}.${place}`
    }
    return wanted
  })
}
/** A list says every value as a text. "true" is a yes for a field that takes one, and choices stand between ";". */
function asKind({ fields }: RecordKind, name: string, value: Json): Json {
  const type = fields.find((one) => one.name === name)?.type
  if (typeof value !== 'string') return value
  if (value === '') return null
  if (type === 'boolean' && (value === 'true' || value === 'false')) return value === 'true'
  return type === 'choices' ? value.split(';').map((one) => one.trim()).filter((one) => one !== '') : value
}

// ── One part after the other ──────────────────────────────────────────────────────────────────

/** So long HubSpot wants to be left alone. For the day: nothing more goes out. */
const REST_MS: Readonly<Record<string, number>> = { SECONDLY: 1_000, TEN_SECONDLY_ROLLING: 10_000 }
const CLOSED_MS = 2_000
const TRIES = 3

/** The lines of a quote that is shared stay as the customer sees them. */
async function closedLines(parts: Asks, ids: readonly string[]): Promise<Set<string>> {
  const quoteOf = new Map<string, string>()
  for (const some of inParts(ids)) {
    const { value } = await parts.ask({ method: 'POST', path: `${LINKS}/line_items/quotes/batch/read`, body: { inputs: '${input.inputs}' } }, { inputs: some.map((id) => ({ id })) }, QUESTION)
    for (const { from, to } of (value as unknown as { results: Array<{ from: { id: string }; to: Array<{ toObjectId: string | number }> }> }).results) if (to[0]) quoteOf.set(inAnswer(from.id, 'the number of a record'), String(inAnswer(to[0].toObjectId, 'the number of a quote')))
  }
  const shared = await sharedQuotes(parts, [...new Set(quoteOf.values())])
  return new Set([...quoteOf].filter(([, quote]) => shared.has(quote)).map(([line]) => line))
}
const IS_SHARED = 'The quote of this line is shared, and the customer may be reading it. Take it back first with "take-quote-back".'

/** Those of them that stand in HubSpot as they are wanted, with the number of each. */
async function thereNow(parts: FunctionParts, object: string, some: readonly Wanted[], isNew: boolean): Promise<Map<number, string>> {
  if (some.length === 0) return new Map()
  if (isNew) {
    const rows = await readAll(parts, object, some.map(({ values }) => values[HUBSPOT_MARK]!), [HUBSPOT_MARK], { by: HUBSPOT_MARK })
    const byMark = new Map(rows.map(({ id, properties }) => [properties[HUBSPOT_MARK], id]))
    return new Map(some.flatMap(({ place, values }) => { const id = byMark.get(values[HUBSPOT_MARK]!); return id === undefined ? [] : [[place, id] as const] }))
  }
  const names = [...new Set(some.flatMap(({ values }) => Object.keys(values)))]
  const types = new Map((await parts.fields(object)).fields.map(({ name, key = name, type }) => [key, type]))
  const rows = new Map((await readAll(parts, object, some.map(({ record }) => record!), names)).map((one) => [one.id, one]))
  return new Map(some.flatMap(({ place, record, values }) => {
    const row = rows.get(record!)
    return row && Object.entries(values).every(([name, value]) => isSameText(types.get(name) ?? 'text', value, row.properties[name])) ? [[place, row.id] as const] : []
  }))
}

const inMany = (isNew: boolean): AppFunction => async (parts) => {
  const { input, known, now, ask, wait, note } = parts
  if (isObject(known?.answer)) return known.answer
  const object = kindToWrite(input.object)
  const wanted = await wantedIn(parts, object, isNew)
  const digests = Object.fromEntries(wanted.map(({ place, digest }) => [place, digest]))
  const noted: Noted = known === null ? { of: `${isNew ? 'make' : 'change'} ${object}`, begunAt: now().toISOString(), under: [], done: {}, wrong: {}, calls: 0, again: 0, digests } : (structuredClone(known) as unknown as Noted)
  const at = (place: number): Wanted => wanted[place]!
  if (noted.under.length > 0) {
    const left = stillComing(now(), noted.begunAt)
    if (left > 0) throw new NotYet('No answer came from HubSpot, and it may still be at work on a part of the records.', left)
    for (const [place, id] of await thereNow(parts, object, noted.under.map(at), isNew)) noted.done[place] = id
    noted.under = []
    noted.again++
  } else if (known === null) {
    // the same list once more in this run: those that are done and still stand so need nothing
    const before = new Map((await parts.inRun()).filter((one) => one.of === noted.of).flatMap((one) => { const { done, digests: its } = one as unknown as Noted; return Object.entries(done).map(([place, id]) => [its[place]!, id] as const) }))
    const same = wanted.filter(({ digest, wrong }) => wrong === undefined && before.has(digest))
    if (isNew) {
      const there = new Set((await readAll(parts, object, same.map(({ digest: its }) => before.get(its)!), ['hs_object_id'])).map(({ id }) => id))
      for (const { place, digest } of same) if (there.has(before.get(digest)!)) noted.done[place] = before.get(digest)!
    } else for (const [place, id] of await thereNow(parts, object, same, false)) noted.done[place] = id
    if (Object.keys(noted.done).length > 0) note(`${Object.keys(noted.done).length} of them were done before in this case and stand there. Only the others were sent.`)
  }
  for (const { place, wrong } of wanted) if (wrong) noted.wrong[place] = wrong
  const open = wanted.filter(({ place }) => noted.done[place] === undefined && noted.wrong[place] === undefined)
  if (object === 'line_items' && !isNew && open.length > 0) {
    const closed = await closedLines(parts, open.map(({ record }) => record!))
    for (const { place, record } of open) if (closed.has(record!)) noted.wrong[place] = { state: 'refused', why: IS_SHARED }
  }
  const isOpen = ({ place }: Wanted): boolean => noted.done[place] === undefined && noted.wrong[place] === undefined

  /** One request, and what became of each of its records. */
  const send = async (some: readonly Wanted[]): Promise<Many & { status: number }> => {
    noted.under = some.map(({ place }) => place)
    noted.begunAt = now().toISOString()
    noted.calls++
    await parts.writeDown(noted as unknown as JsonObject, 'before')
    const inputs = some.map(({ place, record, values, links }): JsonObject => ({ ...(record !== undefined && !isNew && { id: record }), objectWriteTraceId: String(place), properties: values, ...(links.length > 0 && { associations: links }) }))
    const { status, value }: AskedAnswer = await ask(
      { method: 'POST', path: `${CRM}/{object}/batch/${isNew ? 'create' : 'update'}`, body: { inputs: '${input.inputs}' } }, { object, inputs },
      { takes: [400, 404, 409, 423, 429], hasDone: (answer) => ((answer as Many | undefined)?.results?.length ?? 0) > 0 },
    )
    return { ...(isObject(value) ? (value as Many) : {}), status }
  }
  const queue = inParts(open.filter(isOpen))
  let isOver: string | null = null
  for (let tries = 0; queue.length > 0 && isOver === null;) {
    const some = queue.shift()!
    const { status, results = [], errors = [], ...said } = await send(some)
    if (status === 429 || status === 423) {
      const rest = status === 423 ? CLOSED_MS : REST_MS[said.policyName ?? '']
      if (rest === undefined || ++tries > TRIES) isOver = rest === undefined && said.policyName !== undefined ? 'HubSpot takes no more calls today.' : 'HubSpot takes no more calls for now.'
      else { noted.again++; await wait(rest); queue.unshift(some) }
      continue
    }
    tries = 0
    const byId = new Map(some.map((one) => [one.record, one.place]))
    for (const { id, objectWriteTraceId: mark, properties } of results) {
      const place = mark !== undefined ? Number(mark) : isNew ? Number(properties[HUBSPOT_MARK]?.split('.').at(-1)) : byId.get(id)
      if (place !== undefined && some.some((one) => one.place === place)) noted.done[place] = id
    }
    for (const problem of errors) for (const place of placesOf(problem, some)) if (noted.done[place] === undefined) noted.wrong[place] = wrongOf(problem)
    const left = some.filter(isOpen)
    if (left.length === 0) continue
    // it says no to all of them for the sake of one. The ones that it names are out, and of the others it says nothing
    if (left.length === some.length && some.length === 1) noted.wrong[some[0]!.place] = wrongOf({ ...said, errors })
    else {
      noted.again++
      queue.unshift(...(left.length < some.length ? [left] : inParts(left, Math.ceil(left.length / 2))))
    }
  }
  noted.under = []
  if (isOver !== null) {
    if (Object.keys(noted.done).length === 0) {
      // nothing is done yet, so the whole step waits, and nobody has to look for what is left
      await parts.writeDown(noted as unknown as JsonObject, 'before')
      throw new NotReady(isOver)
    }
    for (const one of wanted.filter(isOpen)) noted.wrong[one.place] = { state: 'not_sent', why: isOver }
    note(`${isOver} What was not sent stands in "left": the same step once more sends only that.`)
  }
  const done = wanted.filter(({ place }) => noted.done[place] !== undefined)
  const left = wanted.flatMap(({ place, record }) => {
    const its = noted.wrong[place]
    if (!its) return []
    return [{ place: place + 1, ...(!isNew && { record: record ?? null }), state: its.state, field: its.field ?? null, why: its.why, ...(isNew && { there: its.there ?? null }) }]
  })
  const answer: JsonObject = {
    [isNew ? 'made' : 'changed']: done.length, refused: left.filter(({ state }) => state === 'refused').length, ...(!isNew && { notFound: left.filter(({ state }) => state === 'not_found').length }), notSent: left.filter(({ state }) => state === 'not_sent').length,
    calls: noted.calls, again: noted.again, left: left as unknown as Json,
    records: done.map(({ place }) => noted.done[place]!), ...(isNew && { places: done.map(({ place }) => ({ place: place + 1, record: noted.done[place]! })) }),
    // two contacts that became one: the values went to the one that is left
    ...(!isNew && { merged: done.filter(({ place, record }) => noted.done[place] !== record).map(({ place, record }) => ({ record: record!, into: noted.done[place]! })) }),
  }
  if (done.length === 0 && noted.calls === 0 && isOver === null) throw new BadInput(`None of them can be ${isNew ? 'made' : 'changed'}. ${left.slice(0, 5).map(({ place, why }) => `${place}. ${why}`).join(' ')}${left.length > 5 ? ` And ${left.length - 5} more.` : ''}`)
  await parts.writeDown({ ...noted, answer } as unknown as JsonObject, 'before')
  return answer
}
const wasInMany: AppFunction = async (parts) => {
  const { known, now, input } = parts
  if (known === null) return NOTHING_BEGUN
  if (isObject(known.answer)) {
    // one of them is asked for, so that a look which does not reach HubSpot says nothing
    await readAll(parts, kindToWrite(input.object), Object.values((known as unknown as Noted).done).slice(0, 1), ['hs_object_id'])
    return { found: [known.answer] }
  }
  const { under, begunAt } = known as unknown as Noted
  if (under.length > 0 && stillComing(now(), begunAt) > 0) throw new NotReady('No answer came from HubSpot, and it may still be at work on a part of the records.')
  return NOTHING_BEGUN
}

// ── Reading ───────────────────────────────────────────────────────────────────────────────────

/** The numbers of those that were merged into a record. HubSpot answers with the one that is left. */
const MERGED = ['hs_merged_object_ids', 'hs_calculated_merged_vids'] as const
const mergedIn = (row: Row): string[] => MERGED.flatMap((name) => (row.properties[name] ?? '').split(';').map((one) => one.split(':')[0]!.trim())).filter((one) => one !== '')
interface Then { value: string | null; timestamp: string }
/** "propertiesWithHistory" takes fifty records at once: https://developers.hubspot.com/docs/api-reference/latest/crm/using-object-apis#retrieve-records-with-property-history */
const WITH_HISTORY = 50

/** The values of each at a moment of the past, so that a change of many can be taken back. */
async function asOf({ ask }: Asks, object: string, ids: readonly string[], names: readonly string[], at: string): Promise<Map<string, Record<string, string | null>>> {
  const when = Date.parse(at)
  const all = new Map<string, Record<string, string | null>>()
  for (const some of inParts(ids, WITH_HISTORY)) {
    const { value } = await ask({ method: 'POST', path: `${CRM}/{object}/batch/read`, body: { propertiesWithHistory: '${input.names}', properties: [], inputs: '${input.inputs}' } }, { object, names: [...names], inputs: some.map((id) => ({ id })) }, QUESTION)
    for (const { id, propertiesWithHistory: past = {} } of (value as unknown as { results: Array<Row & { propertiesWithHistory?: Record<string, Then[]> }> }).results)
      all.set(id, Object.fromEntries(names.map((name) => [name, (past[name] ?? []).filter(({ timestamp }) => Date.parse(timestamp) <= when).sort((a, b) => Date.parse(b.timestamp) - Date.parse(a.timestamp))[0]?.value ?? null])))
  }
  return all
}
const readMany: AppFunction = async (parts) => {
  const { input } = parts
  const object = objectOf(input.object)
  const asked = [...new Set((input.records as string[]).map((one) => one.trim()))]
  if (asked.length > MOST_AT_ONCE) throw new BadInput(`At most ${MOST_AT_ONCE} records are read in one step.`)
  const by = isText(input.by) ? input.by.trim() : undefined
  if (by === undefined) for (const one of asked) numberOf(one, 'records')
  const own = await namesOf(object, [], parts)
  const named = await namedBy(parts, object)
  const rows = await readAll(parts, object, asked, [...new Set([...named, ...own, ...MERGED, ...(by === undefined ? [] : [by])])], by === undefined ? {} : { by })
  const found = new Map(rows.flatMap((row) => (by === undefined ? [row.id, ...mergedIn(row)] : [(row.properties[by] ?? '').toLowerCase()]).map((key) => [key, row] as const)))
  const past = isText(input.asOf) ? await asOf(parts, object, rows.map(({ id }) => id), own, input.asOf) : null
  const rowOf = (one: string): Row | undefined => found.get(by === undefined ? one : one.toLowerCase())
  return {
    records: asked.filter((one) => input.onlyThere !== true || rowOf(one)).map((one) => {
      const row = rowOf(one)
      if (!row) return { asked: one, isThere: false, record: null, name: null, madeAt: null, changedAt: null, properties: {} }
      return { asked: one, isThere: true, record: row.id, name: nameFrom(row.properties, named), madeAt: row.createdAt, changedAt: row.updatedAt, properties: past?.get(row.id) ?? row.properties }
    }),
  }
}

// ── The archive ───────────────────────────────────────────────────────────────────────────────

/** HubSpot says nothing about a record that is not there, so all of them are read before. A person sees their names. */
const toArchive: Show = async (parts) => {
  const { input } = parts
  const object = kindToWrite(input.object)
  const ids = [...new Set((input.records as Json[]).map((one) => numberOf(one, 'records')))]
  if (ids.length > MOST_AT_ONCE) throw new BadInput(`At most ${MOST_AT_ONCE} records go in one step.`)
  const named = await namedBy(parts, object)
  const rows = new Map((await readAll(parts, object, ids, named)).map((one) => [one.id, one]))
  const closed = object === 'line_items' ? await closedLines(parts, [...rows.keys()]) : new Set<string>()
  const there = ids.filter((id) => rows.has(id) && !closed.has(id))
  if (there.length === 0 && parts.known === null) throw new BadInput(closed.size > 0 ? IS_SHARED : 'HubSpot has none of these records, or they are in the archive already.')
  return {
    parts: there.map((id) => { const name = nameFrom(rows.get(id)!.properties, named); return { title: name === null ? id : `${name} (${id})`, raw: { record: id } } }), records: there.length,
    leftOut: [...ids.filter((id) => !rows.has(id)).map((name) => ({ name, why: 'not_there' as const })), ...[...closed].map((name) => ({ name, why: 'not_allowed' as const }))],
  }
}
const archiveMany: AppFunction = async (parts) => {
  const { input, agreed, ask, writeDown } = parts
  const object = kindToWrite(input.object)
  const ids = (agreed?.parts ?? []).map(({ raw }) => String(raw!.record))
  const left = (its: string): string[] => (agreed?.leftOut ?? []).filter(({ why }) => why === its).map(({ name }) => name)
  const answer = { archived: ids.length, records: ids, notFound: left('not_there'), notAllowed: left('not_allowed') }
  await writeDown({ answer }, 'before')
  // once more it changes nothing, so it can go again whenever an answer was lost
  for (const some of inParts(ids, BATCH)) await ask({ method: 'POST', path: `${CRM}/{object}/batch/archive`, body: { inputs: '${input.inputs}' } }, { object, inputs: some.map((id) => ({ id })) }, { mayRepeat: true })
  return answer
}
/** Whether all of them are in the archive. */
const archivedMany: AppFunction = async (parts) => {
  const answer = parts.known?.answer as { records: string[] } | undefined
  if (!answer) return NOTHING_BEGUN
  const rows = await readAll(parts, kindToWrite(parts.input.object), answer.records, ['hs_object_id'])
  return rows.length === 0 ? { found: [answer] } : NOTHING_BEGUN
}

export const RUN: Readonly<Record<string, AppFunction>> = { 'read-many': readMany, 'make-many': inMany(true), 'change-many': inMany(false), 'was-in-many': wasInMany, 'archive-many': archiveMany, 'archived-many': archivedMany }
export const SHOW: Readonly<Record<string, Show>> = { 'to-archive': toArchive }
