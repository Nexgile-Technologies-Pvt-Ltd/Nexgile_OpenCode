/**
 * Workday over its REST services and its reports: people, units of the company, absences, and where a request stands.
 *
 * - The services: https://community.workday.com/sites/default/files/file-hosting/restapi/index.html
 * - Reports as a service: https://doc.workday.com/admin-guide/en-us/reporting-and-analytics/custom-reports-and-analytics/reports-as-a-service-raas-/dan1370797813643.html
 *
 * Everything that changes something in Workday is a business process with a number of its own. A request for an absence is one, and by this number
 * somebody follows it and takes it back.
 *
 * Workday takes no key of ours and shows none. An absence is known by what it is: the person, the kind and the days. So the days are looked at before
 * anything is asked for, and an entry of the same kind on one of them is refused. Then one that stands there after a lost answer is ours.
 *
 * What is about a person and nobody has asked for is left out here: Workday sends the birth date along with a person.
 */
import { BadInput } from '../calls/fill.ts'
import type { Json, JsonObject } from '../json.ts'
import { fieldNameOf } from '../names.ts'
import { type Asks, each, got, instant, jsonIn, type Query, sent } from './asking.ts'
import { attemptAt, CLOCKS_MS, isText, isTooEarly, squeezed } from './common.ts'
import { nameOrNumber, type ChoicesOf } from './choices.ts'
import { DAY, dateOf, dayOf, weekday } from './clock.ts'
import type { AppFunction, FieldReader, FunctionParts } from './index.ts'
import { quantityFrom, quantityOf } from './money.ts'
import { dayIn } from './odata.ts'

const [ABSENCES, PROCESSES, REPORTS] = ['absences', 'processes', 'reports'] as const
/** "The maximum is 100." */
const PAGE = 100

/** Something that Workday points to: its number, and how people see it. */
type Named = { id?: Json; descriptor?: Json }
const named = (value: Json | undefined): { id: string | null; name: string | null } => {
  const { id, descriptor } = (typeof value === 'object' && value !== null && !Array.isArray(value) ? value : {}) as Named
  return { id: isText(id) ? id : null, name: isText(descriptor) ? descriptor : null }
}
const textOr = (value: Json | undefined): string | null => (isText(value) ? value : null)

/** A number of Workday (WID). It stands in an address. */
function numberIn(value: Json | undefined, name: string): string {
  const text = typeof value === 'string' ? value.trim().toLowerCase() : ''
  if (!/^[0-9a-f]{32}$/.test(text)) throw new BadInput(`"${name}" has to be a number of Workday with 32 signs, such as "3aa5550b7fe348b98d7b5741afc65534".`)
  return text
}
const isMe = (value: Json | undefined): boolean => typeof value === 'string' && value.trim().toLowerCase() === 'me'
async function personIn({ input, isProgram, me }: Pick<FunctionParts, 'input' | 'isProgram' | 'me'>): Promise<string> {
  if (!isMe(input.person)) return numberIn(input.person, 'person')
  if (isProgram) throw new BadInput('This connection works as a program, so there is no "me". Say whom you mean.')
  return me()
}

interface Asked { at?: string; path: string; values?: JsonObject; query?: Query }
/** What a list has, page by page. */
async function* pagesOf(parts: Asks, { at, path, values, query }: Asked): AsyncGenerator<JsonObject[]> {
  for (let had = 0; ; ) {
    const { data, total } = (await got(parts, path, { ...(at !== undefined && { at }), ...(values && { values }), query: { ...query, limit: PAGE, offset: had } })) as { data?: JsonObject[]; total?: Json }
    if (!Array.isArray(data) || typeof total !== 'number') throw new TypeError('no list')
    yield data
    had += data.length
    if (data.length === 0 || had >= total) return
  }
}
/** So many of them that `fits` takes. `pages`: how many are read at most, and then nobody knows whether there are more. */
async function rowsOf(parts: Asks, asked: Asked, most = Infinity, fits: (row: JsonObject) => boolean = () => true, pages = 50): Promise<{ rows: JsonObject[]; more: boolean }> {
  const rows: JsonObject[] = []
  let read = 0
  for await (const page of pagesOf(parts, asked)) {
    rows.push(...page.filter(fits))
    if (rows.length > most) return { rows: rows.slice(0, most), more: true }
    if (++read === pages && page.length > 0) return { rows, more: true }
  }
  return { rows, more: false }
}
/** Where one that is missing would lead to a wrong answer. */
async function allOf(parts: Asks, asked: Asked, what: string): Promise<JsonObject[]> {
  const { rows, more } = await rowsOf(parts, asked)
  if (more) throw new BadInput(`Workday has more than ${rows.length} ${what} there. Ask for less at once.`)
  return rows
}

/** The words of a text, without their marks: "Müller" and "muller" are one. */
const folded = (text: string): string => text.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase()
const wordsIn = (value: Json | undefined): string[] => (isText(value) ? folded(value).split(/[\s,;\p{Cc}]+/u).filter((one) => one !== '') : [])
const hasAll = (text: string, words: readonly string[]): boolean => { const all = folded(text); return words.every((one) => all.includes(one)) }

// ── People and units ─────────────────────────────────────────────────────────────────────────

function personFrom(row: JsonObject): JsonObject {
  const [{ id, name }, unit] = [named(row), named(row.primarySupervisoryOrganization)]
  if (id === null) throw new TypeError('This is nobody.')
  return {
    person: id, name: name ?? '', jobTitle: textOr(row.businessTitle), mail: textOr(row.primaryWorkEmail), phone: textOr(row.primaryWorkPhone),
    isManager: typeof row.isManager === 'boolean' ? row.isManager : null, unit: unit.id, unitName: unit.name,
  }
}

/** Workday finds everybody who has one of the words. Whoever writes a first name and a last name means both. */
const findPeople: AppFunction = async (parts) => {
  const { input, limit } = parts
  const [words, mail] = [wordsIn(input.words), isText(input.mail) ? input.mail.trim().toLowerCase() : null]
  if (words.length === 0 && mail === null && !isText(input.unit)) throw new BadInput('Say whom to look for: "words", "mail" or "unit".')
  const fits = (row: JsonObject): boolean => hasAll(named(row).name ?? '', words) && (mail === null || (textOr(row.primaryWorkEmail) ?? '').toLowerCase() === mail)
  // no search looks into the addresses, but most of them have the name in it
  const search = words.length > 0 ? words : (mail ?? '').split('@', 1)[0]!.split(/[^\p{L}\p{N}]+/u).filter((one) => one !== '')
  const { rows, more } = isText(input.unit)
    ? await rowsOf(parts, { path: '/supervisoryOrganizations/{unit}/workers', values: { unit: numberIn(input.unit, 'unit') } }, limit, fits)
    : await rowsOf(parts, { path: '/workers', query: { search: search.join(' ') } }, limit, fits)
  return { people: rows.map(personFrom), more }
}

const readPerson: AppFunction = async (parts) => {
  const row = (await got(parts, '/workers/{person}', { values: { person: await personIn(parts) } })) as JsonObject
  const person = personFrom(row)
  const read = { ...person, place: named(row.location).name, address: textOr(row.primaryWorkAddressText) }
  if (person.unit === null) return { ...read, manager: null, managerName: null }
  const { status, value } = await parts.ask({ method: 'GET', path: '/supervisoryOrganizations/{unit}' }, { unit: person.unit! }, { takes: [403, 404] })
  if (status !== 200) {
    parts.note('Workday does not show the unit of this person to the account, so the manager is missing. This does not mean that there is none.')
    return read
  }
  const { manager, managerName } = unitFrom(value as JsonObject)
  return { ...read, ...(manager === person.person ? { manager: null, managerName: null } : { manager: manager!, managerName: managerName! }) }
}

const findTeam: AppFunction = async (parts) => {
  const { rows, more } = await rowsOf(parts, { path: '/workers/{person}/directReports', values: { person: await personIn(parts) } }, parts.limit)
  return { people: rows.map(personFrom), more }
}

function unitFrom(row: JsonObject): JsonObject {
  const [{ id, name }, manager] = [named(row), named(row.manager)]
  if (id === null) throw new TypeError('This is no unit.')
  return { unit: id, name: textOr(row.name) ?? name ?? '', code: textOr(row.code), manager: manager.id, managerName: manager.name }
}
const findUnits: AppFunction = async (parts) => {
  const words = wordsIn(parts.input.words)
  const { rows, more } = await rowsOf(parts, { path: '/supervisoryOrganizations' }, parts.limit, (row) => hasAll(`${textOr(row.name) ?? named(row).name ?? ''} ${textOr(row.code) ?? ''}`, words), 100)
  return { units: rows.map(unitFrom), more }
}
const readUnit: AppFunction = async (parts) => unitFrom((await got(parts, '/supervisoryOrganizations/{unit}', { values: { unit: numberIn(parts.input.unit, 'unit') } })) as JsonObject)

// ── What became of something ─────────────────────────────────────────────────────────────

type State = 'asked' | 'approved' | 'refused' | 'withdrawn' | 'other'
/** Workday says it in words, in the language that we ask for. One that is not known here stays what it is, and nobody guesses. */
const STATES: ReadonlyArray<[RegExp, State]> = [
  [/^(?:cancell?ed|rescinded)\b/, 'withdrawn'],
  [/^(?:denied|not approved)\b/, 'refused'],
  [/^(?:approved|successfully completed|completed)\b/, 'approved'],
  [/^(?:submitted|in progress|not submitted|sent back|saved for later|awaiting|pending)\b/, 'asked'],
]
const stateOf = (name: string | null): State => STATES.find(([pattern]) => pattern.test((name ?? '').trim().toLowerCase()))?.[1] ?? 'other'
const stated = (name: string | null): { state: State; stateName: string | null } => ({ state: stateOf(name), stateName: name })

const timeOr = (value: Json | undefined): string | null => { const at = isText(value) ? Date.parse(value) : Number.NaN; return Number.isNaN(at) ? null : instant(at) }
/** A day comes alone, or with a time or a zone behind it. */
const dayOr = (value: Json | undefined): string | null => (isText(value) ? (/^\d{4}-\d\d-\d\d/.exec(value)?.[0] ?? null) : null)

/** A business process in our words. Its name in Workday has the person in it, "Absence Request: Mia Member", and that one stands in a field of its own. */
function requestFrom(row: JsonObject): JsonObject & { state: State } {
  const [{ id, name }, status, person, by] = [named(row), named(row.status), named(row.for), named(row.initiator)]
  if (id === null) throw new TypeError('This is no business process.')
  const finishedAt = timeOr(row.completedDate)
  const { state, stateName } = stated(status.name)
  return {
    request: id, title: name === null ? null : name.split(':', 1)[0]!.trim(), state: state === 'other' && finishedAt === null ? 'asked' : state, stateName, person: person.id, personName: person.name,
    startedBy: by.id, startedByName: by.name, startedAt: timeOr(row.creationDate), finishedAt, countsFrom: dayOr(row.effectiveDate),
  }
}
const requestIs = async (parts: Asks, request: string): Promise<ReturnType<typeof requestFrom>> => requestFrom((await got(parts, '/events/{request}', { at: PROCESSES, values: { request } })) as JsonObject)

const readRequest: AppFunction = async (parts) => {
  const request = numberIn(parts.input.request, 'request')
  const read = await requestIs(parts, request)
  if (read.finishedAt !== null) return { ...read, waitsFor: [] }
  const steps = await allOf(parts, { at: PROCESSES, path: '/events/{request}/inProgressSteps', values: { request } }, 'steps')
  return {
    ...read,
    waitsFor: steps.flatMap((step) => (Array.isArray(step.awaitingPersons) ? step.awaitingPersons : []).flatMap((one): JsonObject[] => {
      const { id, name } = named(one)
      return id === null ? [] : [{ step: named(step.businessProcessStep).name ?? named(step).name, person: id, name: name ?? '' }]
    })),
  }
}

// ── Absences ──────────────────────────────────────────────────────────────────────────────

/** The numbers that Workday has given to what an absence can be. They are the same in every company. */
const LEAVE = '17bd6531c90c100016d74f8dfae007d0'
const SUBMIT = 'd9e4223e446c11de98360015c5e6daf6'

const unitIn = (value: Json | undefined): 'days' | 'hours' | null => { const { name } = named(value); return /^day/i.test(name ?? '') ? 'days' : /^hour/i.test(name ?? '') ? 'hours' : null }
const todayOf = ({ now }: Pick<FunctionParts, 'now'>): string => now().toISOString().slice(0, 10)
const onDay = (parts: FunctionParts): string => (isText(parts.input.on) ? dayIn(parts.input.on, 'on') : todayOf(parts))
function daysIn({ input }: Pick<FunctionParts, 'input'>): { from: string; to: string } {
  const [from, to] = [dayIn(input.from, 'from'), dayIn(input.to, 'to')]
  if (to < from) throw new BadInput('"to" lies before "from".')
  return { from, to }
}

interface AbsenceType { row: JsonObject; id: string; name: string; isLeave: boolean }
const typesFor = async (parts: Asks, person: string, on: string): Promise<AbsenceType[]> =>
  (await allOf(parts, { at: ABSENCES, path: '/workers/{person}/eligibleAbsenceTypes', values: { person }, query: { effective: on } }, 'kinds of absence')).map((row) => {
    const { id, name } = named(row)
    if (id === null) throw new TypeError('This is no kind of absence.')
    return { row, id, name: name ?? id, isLeave: named(row.category).id === LEAVE }
  })
const reasonsOf = ({ row }: AbsenceType): Array<{ reason: string; name: string }> => (Array.isArray(row.absenceReasons) ? row.absenceReasons : []).flatMap((one) => { const { id, name } = named(one); return id === null ? [] : [{ reason: id, name: name ?? id }] })

const findAbsenceTypes: AppFunction = async (parts) => ({
  types: (await typesFor(parts, await personIn(parts), onDay(parts))).map((one) => ({
    type: one.id, name: one.name, kind: one.isLeave ? 'leave' : 'time_off', unit: unitIn(one.row.unitOfTime), dayQuantity: quantityFrom(one.row.dailyDefaultQuantity),
    needsReason: one.row.reasonRequired === true, reasons: reasonsOf(one),
  })),
})

const findBalances: AppFunction = async (parts) => {
  const rows = await allOf(parts, { at: ABSENCES, path: '/balances', query: { worker: await personIn(parts), effective: onDay(parts) } }, 'balances')
  return {
    balances: rows.flatMap((row): JsonObject[] => {
      // what has no plan of its own has nothing that can run out
      const { id, name } = named(row.absencePlan)
      return id === null ? [] : [{ account: id, name: name ?? id, quantity: quantityFrom(row.quantity), unit: unitIn(row.unit), on: dayOr(row.effectiveDate) }]
    }),
  }
}

/** The entries of time off, one for each day. What was refused or cancelled is not among them. */
const entriesOf = (parts: Asks, person: string, { from, to }: { from: string; to: string }): Promise<JsonObject[]> =>
  allOf(parts, { at: ABSENCES, path: '/workers/{person}/timeOffDetails', values: { person }, query: { fromDate: from, toDate: to } }, 'days')

/** Whether nobody would have to work between two days. */
const isWeekend = (from: number, to: number): boolean => { for (let day = from + 1; day < to; day++) if (weekday(day) < 6) return false; return true }

const added = (one: string | null, other: string | null): string | null => (one === null || other === null ? null : quantityFrom((Number(one) + Number(other)).toFixed(6)))
/** Entries of the same kind on days next to each other are one absence. */
function together(rows: readonly JsonObject[]): JsonObject[] {
  const open = new Map<string, JsonObject & { to: string; quantity: string | null }>()
  const all: JsonObject[] = []
  const entries = rows.map((row) => ({ row, day: dayOr(row.date) }))
  if (entries.some(({ day }) => day === null)) throw new TypeError('A day off without its day.')
  for (const { row, day } of entries.sort((a, b) => (a.day! < b.day! ? -1 : a.day! > b.day! ? 1 : 0))) {
    const [type, comment, quantity] = [named(row.timeOffType), textOr(row.comment), quantityFrom(row.quantity)]
    const { state, stateName } = stated(named(row.status).name)
    const key = JSON.stringify([type.id, comment, stateName, unitIn(row.unit)])
    const before = open.get(key)
    if (before && isWeekend(dayOf(before.to), dayOf(day!))) Object.assign(before, { to: day!, quantity: added(before.quantity, quantity) })
    else {
      const absence = { absence: null, kind: 'time_off', type: type.id, typeName: type.name, from: day!, to: day!, quantity, unit: unitIn(row.unit), state, stateName, comment }
      open.set(key, absence)
      all.push(absence)
    }
  }
  return all
}
function leaveFrom(row: JsonObject): JsonObject {
  const [type, from] = [named(row.leaveType), dayOr(row.firstDayOfLeave)]
  if (from === null) throw new TypeError('A leave without its first day.')
  return {
    absence: textOr(row.id), kind: 'leave', type: type.id, typeName: type.name, from, to: dayOr(row.actualLastDayOfLeave) ?? dayOr(row.estimatedLastDayOfLeave), quantity: null, unit: null,
    ...stated(named(row.status).name), comment: textOr(row.latestLeaveComment),
  }
}
const findAbsences: AppFunction = async (parts) => {
  const [person, days] = [await personIn(parts), daysIn(parts)]
  const entries = await entriesOf(parts, person, days)
  const leaves = await allOf(parts, { at: ABSENCES, path: '/workers/{person}/leavesOfAbsence', values: { person }, query: { fromDate: days.from, toDate: days.to } }, 'leaves')
  return { absences: [...together(entries), ...leaves.map(leaveFrom)].sort((a, b) => String(a.from).localeCompare(String(b.from))) }
}

/** The one that somebody means by its number, or by its name in any letters. */
function meant<T extends { id: string; name: string }>(all: readonly T[], value: string, what: string): T {
  const text = value.trim()
  const byNumber = all.find(({ id }) => id === text.toLowerCase())
  const found = byNumber ? [byNumber] : all.filter(({ name }) => folded(name) === folded(text))
  if (found.length === 1) return found[0]!
  if (found.length > 1) throw new BadInput(`Workday has ${found.length} ${what} with the name "${text.slice(0, 100)}". Name one by its number.`)
  throw new BadInput(`There is no "${text.slice(0, 100)}" among the ${what}. There ${all.length === 0 ? 'are none' : `is ${all.slice(0, 20).map(({ name }) => `"${name}"`).join(', ')}`}.`)
}

/** More days than these are no time off, and one question takes no more either. */
const MOST_DAYS = PAGE

const askAbsence: AppFunction = async (parts) => {
  const { input } = parts
  const [person, { from, to }] = [await personIn(parts), daysIn(parts)]
  const span = dayOf(to) - dayOf(from) + 1
  if (span > MOST_DAYS) throw new BadInput(`These are more than ${MOST_DAYS} days. Such a long leave is entered in Workday itself.`)
  const aDay = isText(input.dayQuantity) ? quantityOf(input.dayQuantity, 'dayQuantity') : null

  const type = meant(await typesFor(parts, person, from), String(input.type), 'kinds of absence of this person')
  if (type.isLeave) throw new BadInput(`"${type.name}" is a leave, and Workday takes a leave only on its own pages.`)
  const reasons = reasonsOf(type).map(({ reason, name }) => ({ id: reason, name }))
  if (!isText(input.reason) && type.row.reasonRequired === true) throw new BadInput(`"${type.name}" needs a reason. There is ${reasons.slice(0, 20).map(({ name }) => `"${name}"`).join(', ')}.`)
  const reason = isText(input.reason) ? meant(reasons, input.reason, `reasons for "${type.name}"`).id : null
  const position = positionOf(type, input.position)

  const all = Array.from({ length: span }, (_, at) => dateOf(dayOf(from) + at))
  const valid = await allOf(parts, { at: ABSENCES, path: '/workers/{person}/validTimeOffDates', values: { person }, query: { date: all, timeOff: type.id } }, 'days')
  const entries = await entriesOf(parts, person, { from, to })
  // on a day without work there is nothing to take off
  const wanted = valid.flatMap((row) => { const [day, usual] = [dayOr(row.date), quantityFrom(row.dailyDefaultQuantity)]; return day === null || usual === null || Number(usual) <= 0 ? [] : [{ day, quantity: aDay ?? usual, unit: unitIn(row.unit) }] })
  if (wanted.length === 0) throw new BadInput('The person works on none of these days, so there is nothing to take off.')
  const taken = entries.find((row) => named(row.timeOffType).id === type.id && wanted.some(({ day }) => day === dayOr(row.date)))
  if (taken) throw new BadInput(`For ${dayOr(taken.date)} there is an entry of the kind "${type.name}" already (${named(taken.status).name ?? 'without a state'}).`)

  const comment = isText(input.comment) ? input.comment : null
  const body = {
    businessProcessParameters: { action: { id: SUBMIT }, ...(comment !== null && { comment }) },
    days: wanted.map(({ day, quantity }) => ({ date: day, dailyQuantity: Number(quantity), timeOffType: { id: type.id }, ...(reason !== null && { reason: { id: reason } }), ...(position !== null && { position: { id: position } }), ...(comment !== null && { comment }) })),
  }
  // without this header, Workday says what it warns of and makes nothing
  const headers = input.despiteWarnings === true ? { headers: { 'wd-warning-action': 'updateonwarning' } } : {}
  const { value } = await parts.ask({ method: 'POST', at: ABSENCES, path: '/workers/{person}/requestTimeOff', body: '${input.body}', ...headers }, { person, body })
  const { overallBusinessProcess, overallStatus } = ((value as JsonObject).businessProcessParameters ?? {}) as JsonObject
  const { id } = named(overallBusinessProcess)
  if (id === null) throw new TypeError('Workday did not say which request this is.')
  const { state, stateName } = stated(textOr(overallStatus) ?? named(overallStatus).name)
  return {
    request: id, state: state === 'other' ? 'asked' : state, stateName, days: wanted.length,
    quantity: wanted.reduce<string | null>((sum, { quantity }) => added(sum, quantity), '0'), unit: wanted[0]!.unit ?? unitIn(type.row.unitOfTime),
  }
}
/** Who has two jobs takes time off from one of them. */
function positionOf({ row }: AbsenceType, asked: Json | undefined): string | null {
  const all = (Array.isArray(row.position) ? row.position : []).map(named).filter(({ id }) => id !== null)
  if (isText(asked)) return numberIn(asked, 'position')
  if (row.positionBased !== true || all.length === 0) return null
  if (all.length > 1) throw new BadInput(`This person has ${all.length} positions. Say in "position" which one: ${all.slice(0, 20).map(({ id, name }) => `${id}${name === null ? '' : ` (${name})`}`).join(', ')}.`)
  return all[0]!.id
}

const eventsOf = (parts: Asks, query: Query): Promise<JsonObject[]> => allOf(parts, { at: PROCESSES, path: '/events', query }, 'business processes')
/** Workday counts the day in the time of the company, which can be a day behind ours. The time itself is held against it afterwards. */
const dayBefore = (at: number): string => new Date(at - DAY).toISOString().slice(0, 10)

/**
 * The request behind a lost answer. Before it went out, there was no entry of this kind on these days. So one that stands there now is ours, and of the
 * business processes that this account has begun for the person since then, one belongs to it. When there are more, the comment tells them apart.
 */
const absenceAsked: AppFunction = async (parts) => {
  const { input, isProgram, me, run } = parts
  const [person, days] = [await personIn(parts), daysIn(parts)]
  const since = Date.parse(attemptAt(run)) - CLOCKS_MS
  const type = meant(await typesFor(parts, person, days.from), String(input.type), 'kinds of absence of this person')
  const entries = await entriesOf(parts, person, days)
  const events = await eventsOf(parts, { worker: person, initiatedOnOrAfter: dayBefore(since), ...(!isProgram && { initiator: [await me()] }) })
  // a program does not ask who it is. That the person has asked for it there is all that it can tell apart
  const begun = events.map(requestFrom).filter(({ startedAt, startedBy }) => startedAt !== null && Date.parse(String(startedAt)) >= since && !(isProgram && startedBy === person))
  const isThere = entries.some((row) => named(row.timeOffType).id === type.id)
  if (begun.length === 0) {
    if (isThere && isTooEarly(parts, CLOCKS_MS)) throw new BadInput('Workday shows the days, and not yet the request that they belong to.')
    return { found: [] }
  }
  const comment = isText(input.comment) ? squeezed(input.comment) : null
  const ours = comment === null ? begun : (await each(begun, async (one) => ({ one, says: await commentsOf(parts, String(one.request)) }))).filter(({ says }) => says.includes(comment)).map(({ one }) => one)
  if (ours.length === 0) return { found: [] }
  // without an entry, it was refused or taken back since then. Or this is another one, and only the comment can say so
  if (ours.length > 1 || (!isThere && comment === null)) throw new BadInput(`Since then this account has begun ${ours.length === 1 ? 'a business process' : `${ours.length} business processes`} for the person, and nobody can tell whether it is this request. Look into Workday.`)
  const { request, state, stateName } = ours[0]!
  return { found: [{ request: request!, state, stateName: stateName! }] }
}
const commentsOf = async (parts: Asks, request: string): Promise<string[]> =>
  (await allOf(parts, { at: PROCESSES, path: '/events/{request}/comments', values: { request } }, 'comments')).flatMap(({ comment }) => (isText(comment) ? [squeezed(comment)] : []))

/** Until a request is finished it is cancelled, and afterwards it is rescinded. One that was refused or taken back counts for nothing already. */
const withdrawAbsence: AppFunction = async (parts) => {
  const request = numberIn(parts.input.request, 'request')
  const before = await requestIs(parts, request)
  if (before.state === 'withdrawn' || before.state === 'refused') return { request, state: before.state, stateName: before.stateName! }
  const { value } = await sent(parts, 'POST', `/events/{request}/${before.finishedAt === null ? 'cancel' : 'rescind'}`, { at: PROCESSES, values: { request }, body: { comment: isText(parts.input.comment) ? parts.input.comment : 'Taken back.' } })
  const { status } = value as JsonObject
  return { request, state: 'withdrawn', stateName: textOr(status) ?? named(status).name }
}
const absenceWithdrawn: AppFunction = async (parts) => {
  const { request, state, stateName } = await requestIs(parts, numberIn(parts.input.request, 'request'))
  return { found: state === 'withdrawn' || state === 'refused' ? [{ request: request!, state, stateName: stateName! }] : [] }
}

// ── What is new ───────────────────────────────────────────────────────────────────────────

const processesOf = async (parts: Asks): Promise<Array<{ id: string; name: string }>> =>
  (await allOf(parts, { at: PROCESSES, path: '/types' }, 'kinds of business process')).map((row) => { const { id, name } = named(row); if (id === null) throw new TypeError('This is no kind.'); return { id, name: name ?? id } })

function newRequests(asks: 'initiatedOnOrAfter' | 'completedOnOrAfter', when: 'startedAt' | 'finishedAt'): AppFunction {
  return async (parts) => {
    const { input, run } = parts
    const since = Date.parse(run.since!)
    const process = !isText(input.process) ? null : /^[0-9a-f]{32}$/i.test(input.process.trim()) ? input.process.trim().toLowerCase() : meant(await processesOf(parts), input.process, 'business processes').id
    const rows = await eventsOf(parts, { [asks]: dayBefore(since), ...(isText(input.person) && { worker: input.person.trim() }), ...(process !== null && { businessProcess: [process] }) })
    return {
      // a process can be a part of a larger one, which is told by itself
      requests: rows.filter((row) => { const { id } = named(row.overallBusinessProcess); return process !== null || id === null || id === named(row).id })
        .map(requestFrom).filter((one) => one[when] !== null && Date.parse(String(one[when])) >= since),
    }
  }
}

// ── Reports ───────────────────────────────────────────────────────────────────────────────

/** The owner and the name, as they stand in the address of the report. Somebody may bring the whole address. */
function reportIn(value: Json | undefined): { owner: string; report: string } {
  const text = typeof value === 'string' ? value.trim() : ''
  const [path = '', asked = ''] = (/\/customreport2\/[^/?]+\/(.+)$/.exec(text)?.[1] ?? text).split('?', 2)
  const [owner = '', report = '', ...more] = path.split('/').map(plain)
  if (owner === '' || report === '' || more.length > 0 || [owner, report].some((one) => /[\p{Cc}/\\]|^\.+$/u.test(one))) throw new BadInput('"report" has to be the owner and the name as in the address of the report, such as "lmcneil/Headcount_by_Unit".')
  if ([...new URLSearchParams(asked).keys()].some((name) => name !== 'format')) throw new BadInput('What the report asks for belongs into "prompts", and not into "report".')
  return { owner, report }
}
function plain(part: string): string {
  try {
    return decodeURIComponent(part).trim()
  } catch {
    return ''
  }
}
/** Every row with its columns. A report comes whole, however long it is. */
function columnsIn(value: Json | undefined): JsonObject[] {
  const { Report_Entry: rows } = (value ?? {}) as { Report_Entry?: Json }
  if (!Array.isArray(rows) || rows.some((row) => typeof row !== 'object' || row === null || Array.isArray(row))) throw new TypeError('This is no report.')
  return rows as JsonObject[]
}
/** A value as a text. A column with rows of its own has none. */
const cell = (value: Json): Json | undefined => (Array.isArray(value) ? (value.every((one) => typeof one !== 'object') ? value.map(String) : undefined) : typeof value === 'object' ? (value === null ? null : undefined) : String(value))

const MOST_REPORT_BYTES = 50_000_000
const readReport: AppFunction = async (parts) => {
  const { input, limit, own } = parts
  const place = reportIn(input.report)
  const prompts = (Array.isArray(input.prompts) ? input.prompts : []) as Array<{ name: string; value: string }>
  const asks = prompts.map(({ name }) => name.trim())
  if (asks.some((name) => name === '' || name.toLowerCase() === 'format') || new Set(asks).size < asks.length) throw new BadInput('Each prompt has a name of its own, and none is called "format".')
  const { places, values } = { places: Object.fromEntries(asks.map((name, at) => [name, `\${input.prompt_${at}}`])), values: Object.fromEntries(prompts.map(({ value }, at) => [`prompt_${at}`, value])) }
  const answer = await parts.ask({ method: 'GET', at: REPORTS, path: '/{owner}/{report}', query: { ...places, format: 'json' } }, { ...place, ...values }, { asFile: MOST_REPORT_BYTES })
  const rows = columnsIn(jsonIn(answer))
  const names = [...new Set(rows.flatMap((row) => Object.keys(row)))]
  const inRows = new Set<string>()
  // Workday leaves out what is empty. A column that another row has is empty in this one
  const shown = rows.slice(0, limit).map((row, at) => ({
    row: at + 1,
    columns: Object.fromEntries(names.filter((name) => own.includes(fieldNameOf(name))).flatMap((name): Array<[string, Json]> => {
      const text = cell(row[name] ?? null)
      if (text === undefined) inRows.add(fieldNameOf(name))
      return text === undefined ? [] : [[name, text]]
    })),
  }))
  if (inRows.size > 0) parts.note(`${[...inRows].map((name) => `"${name}"`).join(', ')} holds rows of its own, which this action does not give. Make them columns of the report.`)
  // a report without a row shows none
  return { rows: shown, more: rows.length > limit, ...(names.length > 0 && { fields: names.map(fieldNameOf).filter((name) => !inRows.has(name)) }) }
}

/** Workday says which columns a report has only by sending it. One that is empty in every row is not among them. */
export const FIELDS: FieldReader = {
  async of(kind, parts) {
    const { value } = await parts.ask({ method: 'GET', at: REPORTS, path: '/{owner}/{report}', query: { format: 'json' } }, { ...reportIn(kind) })
    const rows = columnsIn(value)
    // one with rows of its own is none that somebody could take
    const names = [...new Set(rows.flatMap((row) => Object.keys(row)))].filter((name) => rows.every((row) => cell(row[name] ?? null) !== undefined))
    return { kind, title: reportIn(kind).report.replaceAll('_', ' '), fields: names.map((key) => ({ name: fieldNameOf(key), ...(fieldNameOf(key) !== key && { key }), title: key.replaceAll('_', ' '), type: 'text', isFixed: true })) }
  },
}

export const CHOICES: ChoicesOf = { process: async (parts) => nameOrNumber(await processesOf(parts)) }

export const RUN: Readonly<Record<string, AppFunction>> = {
  'find-people': findPeople,
  'read-person': readPerson,
  'find-team': findTeam,
  'find-units': findUnits,
  'read-unit': readUnit,
  'find-absence-types': findAbsenceTypes,
  'find-balances': findBalances,
  'find-absences': findAbsences,
  'ask-absence': askAbsence,
  'absence-asked': absenceAsked,
  'withdraw-absence': withdrawAbsence,
  'absence-withdrawn': absenceWithdrawn,
  'read-request': readRequest,
  'read-report': readReport,
  'started-requests': newRequests('initiatedOnOrAfter', 'startedAt'),
  'finished-requests': newRequests('completedOnOrAfter', 'finishedAt'),
}
