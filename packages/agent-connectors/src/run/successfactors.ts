/**
 * SAP SuccessFactors over its OData services: people, departments, absences, and who still has to approve one.
 *
 * - The services: https://api.sap.com/package/SuccessFactorsEmployeeCentral/overview
 * - An absence that is asked for and taken back: https://userapps.support.sap.com/sap/support/knowledge/en/3288045
 *
 * An absence is one record (EmployeeTime), whose state changes with the workflow that begins when somebody has to approve it. Its external code is
 * given by whoever makes it. So the key of a call stands in it, and the same call finds its own absence again.
 *
 * An upsert answers with 200 also when it has done nothing. What became of it stands inside, and the absence is read again afterwards.
 *
 * SuccessFactors sends every column of a person when nobody says which, with the salary and the birth date. So each question names its columns, and
 * whether it means those who work there now: without that, somebody who has left would be missing here and there at random.
 */
import { BadInput, NotDone } from '../calls/fill.ts'
import type { Json, JsonObject } from '../json.ts'
import { type Asks, each, got, sent } from './asking.ts'
import { inAnswer, isText, textOrNull } from './common.ts'
import { type ChoicesOf, meant, nameOrNumber } from './choices.ts'
import type { AppFunction, FunctionParts } from './index.ts'
import { quantityFrom, quantityOf } from './money.ts'
import { below, dayFromSap, dayIn, dayLiteral, daysIn, quoted, recordIn, rowsOf, timeFromSap, timeLiteral } from './odata.ts'

type Read = Parameters<typeof rowsOf>[1]
/** "The maximum page size is 1000 records." */
const PAGE = 1_000
const someOf = (parts: Asks, read: Read, most: number): Promise<JsonObject[]> => rowsOf(parts, { ...read, page: PAGE }, most)
/** Nobody reads more rows than these for one answer. */
const MOST = 5_000
/** Where one that is missing would lead to a wrong answer. */
async function allOf(parts: Asks, read: Read, what: string): Promise<JsonObject[]> {
  const rows = await someOf(parts, read, MOST)
  if (rows.length > MOST) throw new BadInput(`SuccessFactors has more than ${MOST} ${what} there. Ask for less at once.`)
  return rows
}
const textOr = (value: Json | undefined): string | null => (isText(value) ? value : null)
const inner = (row: JsonObject, name: string): JsonObject => { const value = row[name]; return typeof value === 'object' && value !== null && !Array.isArray(value) ? value : {} }
/** The words of a name. "%" and "_" stand for other signs over there. */
const wordsIn = (value: Json | undefined): string[] => (isText(value) ? value.toLowerCase().split(/[\s,;%_\p{Cc}]+/u).filter((one) => one !== '') : [])
const has = (word: string, ...columns: readonly string[]): string => `(${columns.map((one) => `tolower(${one}) like ${quoted(`%${word}%`)}`).join(' or ')})`
/** One of these. A question gets long, so they are asked for in parts. */
const AT_ONCE = 50
const inParts = (all: readonly string[]): string[][] => Array.from({ length: Math.ceil(all.length / AT_ONCE) }, (_, at) => all.slice(at * AT_ONCE, (at + 1) * AT_ONCE))
const oneOf = (column: string, values: readonly string[]): string => `${column} in ${values.map(quoted).join(',')}`

/** The user ID. It stands in an address as in quotes. */
function idIn(value: Json | undefined, name: string): string {
  const id = typeof value === 'string' ? value.trim() : ''
  if (id === '' || /\p{Cc}/u.test(id)) throw new BadInput(`"${name}" is empty.`)
  return id
}
function personIn({ input }: Pick<FunctionParts, 'input'>): string {
  const id = idIn(input.person, 'person')
  if (id.toLowerCase() === 'me') throw new BadInput('This connection works as an account of its own, so there is no "me". Say whom you mean, with the user ID.')
  return id
}
const inAddress = (id: string): string => id.replaceAll("'", "''")

// ── People and departments ────────────────────────────────────────────────────────────────

const PERSON = ['userId', 'defaultFullName', 'firstName', 'lastName', 'title', 'email', 'businessPhone', 'department'] as const
const WORKS = "status in 't'"
const ANYBODY = "status in 't','f','T','F'"
const nameOf = (row: JsonObject): string => textOr(row.defaultFullName) ?? [row.firstName, row.lastName].filter(isText).join(' ')

function personFrom(row: JsonObject): JsonObject {
  if (!isText(row.userId)) throw new TypeError('This is nobody.')
  return { person: row.userId, name: nameOf(row), jobTitle: textOr(row.title), mail: textOr(row.email), phone: textOr(row.businessPhone), unitName: textOr(row.department) }
}
const people = async (parts: Asks, filter: readonly string[], limit: number): Promise<{ people: JsonObject[]; more: boolean }> => {
  const rows = await someOf(parts, { set: 'User', select: PERSON, filter: [...filter, WORKS] }, limit)
  return { people: rows.slice(0, limit).map(personFrom), more: rows.length > limit }
}
/** The names behind user IDs, also of somebody who has left. */
async function namesOf(parts: Asks, ids: readonly Json[]): Promise<(id: Json | undefined) => string | null> {
  const names = new Map<string, string>()
  const wanted = [...new Set(ids.filter(isText))]
  for (const some of inParts(wanted)) for (const row of await allOf(parts, { set: 'User', select: ['userId', 'defaultFullName', 'firstName', 'lastName'], filter: [oneOf('userId', some), ANYBODY] }, 'people')) names.set(String(row.userId), nameOf(row))
  return (id) => (isText(id) ? (names.get(id) ?? null) : null)
}

const findPeople: AppFunction = async (parts) => {
  const { input, limit } = parts
  const [words, mail] = [wordsIn(input.words), isText(input.mail) ? input.mail.trim().toLowerCase() : null]
  if (words.length === 0 && mail === null && !isText(input.unit)) throw new BadInput('Say whom to look for: "words", "mail" or "unit".')
  const filter = [...words.map((word) => has(word, 'firstName', 'lastName')), ...(mail === null ? [] : [`tolower(email) eq ${quoted(mail)}`])]
  if (!isText(input.unit)) return people(parts, filter, limit)
  // the department in a profile is a text for people to read. Whose job is in it stands in the jobs
  const jobs = await allOf(parts, { set: 'EmpJob', select: ['userId'], filter: [`department eq ${quoted(input.unit.trim())}`] }, 'people')
  const found: JsonObject[] = []
  for (const some of inParts([...new Set(jobs.map(({ userId }) => String(inAnswer(userId, 'the number of a person'))))])) {
    const { people: next, more } = await people(parts, [oneOf('userId', some), ...filter], limit - found.length)
    found.push(...next)
    if (more) return { people: found, more }
  }
  return { people: found, more: false }
}

/** The job on this day. After a change on the same day there are two, and the later one holds. */
async function jobOf(parts: Asks, person: string, on: string): Promise<JsonObject | null> {
  const { results } = recordIn({ value: await got(parts, '/EmpJob', { query: { $select: 'userId,seqNumber,department,timeTypeProfileCode', $filter: `userId eq ${quoted(person)}`, asOfDate: on } }) })
  if (!Array.isArray(results)) throw new TypeError('no rows')
  return (results as JsonObject[]).toSorted((a, b) => Number(b.seqNumber) - Number(a.seqNumber))[0] ?? null
}
const readPerson: AppFunction = async (parts) => {
  const person = personIn(parts)
  const select = [...PERSON, 'status', 'location', 'manager/userId', 'manager/defaultFullName'].join(',')
  const row = recordIn({ value: await got(parts, "/User('{person}')", { values: { person: inAddress(person) }, query: { $select: select, $expand: 'manager' } }) })
  const [job, manager] = [await jobOf(parts, person, todayOf(parts)), inner(row, 'manager')]
  return { ...personFrom(row), unit: textOr(job?.department), place: textOr(row.location), manager: textOr(manager.userId), managerName: textOr(manager.defaultFullName), works: textOr(row.status)?.toLowerCase() === 't' }
}
const findTeam: AppFunction = (parts) => people(parts, [`manager/userId eq ${quoted(personIn(parts))}`], parts.limit)

const UNIT = ['externalCode', 'name', 'parent', 'headOfUnit'] as const
async function unitsFrom(parts: Asks, rows: readonly JsonObject[]): Promise<JsonObject[]> {
  const names = await namesOf(parts, rows.map((row) => row.headOfUnit ?? null))
  return rows.map(({ externalCode, name, parent, headOfUnit }) => {
    if (!isText(externalCode)) throw new TypeError('This is no department.')
    return { unit: externalCode, name: textOr(name) ?? externalCode, above: textOr(parent), manager: textOr(headOfUnit), managerName: names(headOfUnit) }
  })
}
const findUnits: AppFunction = async (parts) => {
  const rows = await someOf(parts, { set: 'FODepartment', select: UNIT, filter: ["status eq 'A'", ...wordsIn(parts.input.words).map((word) => has(word, 'name', 'externalCode'))] }, parts.limit)
  return { units: await unitsFrom(parts, rows.slice(0, parts.limit)), more: rows.length > parts.limit }
}
const readUnit: AppFunction = async (parts) => {
  const [row] = await someOf(parts, { set: 'FODepartment', select: UNIT, filter: [`externalCode eq ${quoted(idIn(parts.input.unit, 'unit'))}`] }, 1)
  // it is asked for by its code alone, because an address needs the day of its last change too
  if (!row) throw new BadInput('There is no department with this code. "Find departments of the company" gives the codes.')
  return (await unitsFrom(parts, [row]))[0]!
}

// ── Kinds of absence and what is left ──────────────────────────────────────────────────

const todayOf = ({ now }: Pick<FunctionParts, 'now'>): string => now().toISOString().slice(0, 10)
const onDay = (parts: FunctionParts): string => (isText(parts.input.on) ? dayIn(parts.input.on, 'on') : todayOf(parts))
const unitIn = (value: Json | undefined): 'days' | 'hours' | null => (value === 'DAYS' ? 'days' : value === 'HOURS' ? 'hours' : null)
const titleOf = (row: JsonObject): string | null => textOr(row.externalName_localized) ?? textOr(row.externalName_defaultValue)

const KIND = ['externalCode', 'externalName_localized', 'externalName_defaultValue', 'unit', 'category', 'loaStartEventReason', 'workflowConfiguration'] as const
interface Kind { id: string; name: string; isLeave: boolean; unit: 'days' | 'hours' | null; needsApproval: boolean }
/** What a person is away with. Null: it is work, such as a training. */
function kindFrom(row: JsonObject): Kind | null {
  if (!isText(row.externalCode)) throw new TypeError('This is no kind of absence.')
  if (row.category !== 'ABSENCE') return null
  return { id: row.externalCode, name: titleOf(row) ?? row.externalCode, isLeave: isText(row.loaStartEventReason), unit: unitIn(row.unit), needsApproval: isText(row.workflowConfiguration) }
}
/** Those that somebody can ask for. They stand in the profile of the job, whose versions of before are there too. */
async function kindsFor(parts: Asks, person: string, on: string): Promise<Kind[]> {
  const job = await jobOf(parts, person, on)
  if (!job) throw new BadInput(`SuccessFactors shows no job of this person on ${on}, so there is no absence to ask for.`)
  if (!isText(job.timeTypeProfileCode)) throw new BadInput('The job of this person has no time type profile, so SuccessFactors takes no absence for them.')
  const version = 'TimeTypeProfile_mdfSystemEffectiveStartDate'
  const rows = (await allOf(parts, { set: 'AvailableTimeType', select: ['timeType', 'enabledInEssScenario', version, ...KIND.map((one) => `timeTypeNav/${one}`)], expand: 'timeTypeNav', filter: [`TimeTypeProfile_externalCode eq ${quoted(job.timeTypeProfileCode)}`] }, 'kinds of absence'))
    .map((row) => ({ row, from: dayFromSap(row[version]) ?? '' })).filter(({ from }) => from <= on)
  const holds = rows.reduce((last, { from }) => (from > last ? from : last), '')
  return rows.flatMap(({ row, from }) => (from === holds && row.enabledInEssScenario !== false ? (kindFrom(inner(row, 'timeTypeNav')) ?? []) : []))
}
const kindsThere = async (parts: Asks): Promise<Kind[]> => (await allOf(parts, { set: 'TimeType', select: KIND, filter: ["category eq 'ABSENCE'"] }, 'kinds of absence')).flatMap((row) => kindFrom(row) ?? [])

const findAbsenceTypes: AppFunction = async (parts) => ({
  types: (await kindsFor(parts, personIn(parts), onDay(parts))).map(({ id, name, isLeave, unit, needsApproval }) => ({ type: id, name, kind: isLeave ? 'leave' : 'time_off', unit, needsApproval })),
})

const findBalances: AppFunction = async (parts) => {
  const [person, on] = [personIn(parts), onDay(parts)]
  // the balances are worked out for one day, and take no other question than this one
  const { results } = recordIn({ value: await got(parts, '/EmpTimeAccountBalance', { query: { $filter: oneOf('userId', [person]), balanceAsOfDate: on } }) })
  if (!Array.isArray(results)) throw new TypeError('no rows')
  const open = (results as JsonObject[]).filter(({ accountClosed }) => accountClosed !== true)
  const types = [...new Set(open.map(({ timeAccountType }) => timeAccountType).filter(isText))]
  const named = types.length === 0 ? [] : await allOf(parts, { set: 'TimeAccountType', select: ['externalCode', 'externalName_localized', 'externalName_defaultValue'], filter: [oneOf('externalCode', types)] }, 'kinds of account')
  const names = new Map(named.map((row) => [row.externalCode, titleOf(row)]))
  return { balances: open.map(({ timeAccount, timeAccountType, balance, timeUnit }) => ({ account: textOrNull(timeAccount), name: names.get(timeAccountType!) ?? textOrNull(timeAccountType), quantity: quantityFrom(balance), unit: unitIn(timeUnit), on })) }
}

// ── Absences ──────────────────────────────────────────────────────────────────────────

type State = 'asked' | 'approved' | 'refused' | 'withdrawn' | 'other'
/** One that is to be taken back stands until somebody has agreed to that. */
const STATES: Readonly<Record<string, State>> = { PENDING: 'asked', APPROVED: 'approved', REJECTED: 'refused', CANCELLED: 'withdrawn', PENDING_CANCELLATION: 'approved' }
const stateOf = (row: JsonObject): State => STATES[String(row.approvalStatus)] ?? 'other'

const ABSENCE = [
  'externalCode', 'userId', 'timeType', 'startDate', 'endDate', 'undeterminedEndDate', 'approvalStatus', 'quantityInDays', 'quantityInHours', 'comment', 'createdBy', 'createdDateTime', 'lastModifiedDateTime',
  'workflowRequestId', 'cancellationWorkflowRequestId', ...KIND.map((one) => `timeTypeNav/${one}`),
] as const
const isAbsence = (row: JsonObject): boolean => kindFrom(inner(row, 'timeTypeNav')) !== null
function absenceFrom(row: JsonObject): JsonObject & { request: string; state: State; stateName: string | null; quantity: string | null; unit: string | null } {
  const [kind, from] = [kindFrom(inner(row, 'timeTypeNav')), dayFromSap(row.startDate)]
  if (!isText(row.externalCode) || !kind || from === null) throw new TypeError('This is no absence.')
  return {
    request: row.externalCode, kind: kind.isLeave ? 'leave' : 'time_off', type: kind.id, typeName: kind.name, from, to: row.undeterminedEndDate === true ? null : dayFromSap(row.endDate),
    quantity: quantityFrom(kind.unit === 'hours' ? row.quantityInHours : row.quantityInDays), unit: kind.unit, state: stateOf(row), stateName: textOr(row.approvalStatus), comment: textOr(row.comment),
  }
}
const absencesWhere = async (parts: Asks, filter: readonly string[]): Promise<JsonObject[]> => (await allOf(parts, { set: 'EmployeeTime', select: ABSENCE, expand: 'timeTypeNav', filter }, 'absences')).filter(isAbsence)
const absenceIs = async (parts: Asks, request: string): Promise<JsonObject> => recordIn({ value: await got(parts, "/EmployeeTime('{request}')", { values: { request: inAddress(request) }, query: { $select: ABSENCE.join(','), $expand: 'timeTypeNav' } }) })
const outcome = (row: JsonObject) => { const { request, state, stateName } = absenceFrom(row); return { request, state, stateName } }

const findAbsences: AppFunction = async (parts) => {
  const [person, { from, to }] = [personIn(parts), daysIn(parts.input)]
  const rows = await absencesWhere(parts, [`userId eq ${quoted(person)}`, `startDate le ${dayLiteral(to)}`, `endDate ge ${dayLiteral(from)}`])
  return { absences: rows.map(absenceFrom).sort((a, b) => String(a.from).localeCompare(String(b.from))) }
}

/** What an upsert says it has done, for the one record in it. Its reason has words of the program around it. */
async function save(parts: Asks, values: JsonObject): Promise<void> {
  const { value } = await sent(parts, 'POST', '/upsert', { query: { $format: 'json', workflowConfirmed: 'true' }, body: { __metadata: { uri: 'EmployeeTime' }, ...values } })
  const [said] = (Array.isArray((value as JsonObject).d) ? (value as { d: JsonObject[] }).d : [])
  if (said?.status === 'OK') return
  if (said?.status !== 'ERROR') throw new TypeError('SuccessFactors did not say what became of it.')
  throw new NotDone((textOr(said.message) ?? 'SuccessFactors has not saved it, and says no reason.').replace(/^Save batch MDF object failed! \d+:/, '').replace(/ with the index \d+\.?$/, '').trim())
}
const forSap = (day: string): string => `/Date(${Date.parse(day)})/`

/** The absence of this very call. Its external code is ours. */
const asked = async ({ run, ...parts }: Pick<FunctionParts, 'ask' | 'run'>): Promise<JsonObject | null> => (await absencesWhere(parts, [`externalCode eq ${quoted(run.uuid!)}`]))[0] ?? null
const askAbsence: AppFunction = async (parts) => {
  const { input, run } = parts
  const [person, { from, to }] = [personIn(parts), daysIn(input)]
  const part = isText(input.dayQuantity) ? quantityOf(input.dayQuantity, 'dayQuantity') : null
  if (part !== null && from !== to) throw new BadInput('"dayQuantity" is a part of one day, and these are several. Ask for each day by itself.')
  const kind = meant(await kindsFor(parts, person, from), String(input.type), 'kinds of absence of this person', 'SuccessFactors')
  if (kind.isLeave) throw new BadInput(`"${kind.name}" is a leave, which changes the job of the person too. It is entered in SuccessFactors itself.`)
  // the same external code once more would change the absence and begin its approval anew
  let there = await asked(parts)
  if (!there) {
    await save(parts, { externalCode: run.uuid!, userId: person, timeType: kind.id, startDate: forSap(from), endDate: forSap(to), ...(part !== null && { fractionQuantity: Number(part) }), ...(isText(input.comment) && { comment: input.comment }) })
    there = await absenceIs(parts, run.uuid!)
  }
  const { request, state, stateName, quantity, unit } = absenceFrom(there)
  if (kind.needsApproval && state === 'approved' && !isText(there.workflowRequestId)) parts.note('SuccessFactors has approved it at once, although somebody has to approve this kind of absence. This happens when the account has "Admin access to MDF OData API", or when nobody is there who could approve it.')
  return { request, state, stateName, quantity, unit }
}
const absenceAsked: AppFunction = async (parts) => { const there = await asked(parts); return { found: there ? [outcome(there)] : [] } }

const isTakenBack = (row: JsonObject): boolean => ['refused', 'withdrawn'].includes(stateOf(row)) || row.approvalStatus === 'PENDING_CANCELLATION'
const withdrawAbsence: AppFunction = async (parts) => {
  const request = idIn(parts.input.request, 'request')
  let there = await absenceIs(parts, request)
  if (!isTakenBack(there)) {
    const { userId, timeType, startDate, endDate } = there
    await save(parts, { externalCode: request, userId: userId!, timeType: timeType!, startDate: startDate!, endDate: endDate!, approvalStatus: 'CANCELLED' })
    there = await absenceIs(parts, request)
  }
  if (there.approvalStatus === 'PENDING_CANCELLATION') parts.note('Somebody has to agree in SuccessFactors that this absence is taken back. Until then it stands.')
  return outcome(there)
}
const absenceWithdrawn: AppFunction = async (parts) => { const there = await absenceIs(parts, idIn(parts.input.request, 'request')); return { found: isTakenBack(there) ? [outcome(there)] : [] } }

// ── Who has decided, and who has to ────────────────────────────────────────────────────

/** The workflow that decides about the absence as it is now: about taking it back, or about the absence itself. */
const workflowOf = (row: JsonObject): string | null => { const id = ['CANCELLED', 'PENDING_CANCELLATION'].includes(String(row.approvalStatus)) ? row.cancellationWorkflowRequestId : row.workflowRequestId; return isText(id) && /^\d+$/.test(id) ? id : null }
const isDecided = (row: JsonObject): boolean => ['APPROVED', 'REJECTED', 'CANCELLED'].includes(String(row.approvalStatus))
/** The workflow knows when it was decided. The last change of an absence can be another one, such as after a change of the calendar. */
const decidedAt = (row: JsonObject, workflow: JsonObject | undefined): string | null =>
  !isDecided(row) ? null : workflow ? timeFromSap(workflow.lastModifiedDateTime) : timeFromSap(row.approvalStatus === 'CANCELLED' ? row.lastModifiedDateTime : row.createdDateTime)

const requestFrom = (row: JsonObject, names: (id: Json | undefined) => string | null, finishedAt: string | null): JsonObject => ({
  ...absenceFrom(row), person: textOrNull(row.userId), personName: names(row.userId), startedBy: textOr(row.createdBy), startedByName: names(row.createdBy), startedAt: timeFromSap(row.createdDateTime), finishedAt,
})
const readRequest: AppFunction = async (parts) => {
  const row = await absenceIs(parts, idIn(parts.input.request, 'request'))
  const id = workflowOf(row)
  const steps = ['stepNum', 'role', 'ownerId'] as const
  const workflow = id === null ? undefined : recordIn({ value: await got(parts, '/WfRequest({workflow}L)', { values: { workflow: id }, query: { $select: ['currentStepNum', 'lastModifiedDateTime', ...steps.map((one) => `wfRequestStepNav/${one}`)].join(','), $expand: 'wfRequestStepNav' } }) })
  const open = !workflow || isDecided(row) ? [] : below(workflow, 'wfRequestStepNav').filter(({ stepNum }) => String(stepNum) === String(workflow.currentStepNum))
  const names = await namesOf(parts, [row.userId!, row.createdBy ?? null, ...open.map(({ ownerId }) => ownerId ?? null)])
  return { ...requestFrom(row, names, decidedAt(row, workflow)), waitsFor: open.map(({ role, ownerId }) => ({ step: textOr(role), person: textOr(ownerId), name: names(ownerId) })) }
}

/** What a start asks about beside the time. */
async function onlyThese(parts: FunctionParts): Promise<string[]> {
  const { person, type } = parts.input
  return [...(isText(person) ? [`userId eq ${quoted(person.trim())}`] : []), ...(isText(type) ? [`timeType eq ${quoted(meant(await kindsThere(parts), type, 'kinds of absence', 'SuccessFactors').id)}`] : [])]
}
const told = async (parts: Asks, rows: ReadonlyArray<{ row: JsonObject; at: string | null }>): Promise<JsonObject[]> => {
  const names = await namesOf(parts, rows.flatMap(({ row }) => [row.userId!, row.createdBy ?? null]))
  return rows.map(({ row, at }) => requestFrom(row, names, at))
}
const startedRequests: AppFunction = async (parts) => {
  const rows = await absencesWhere(parts, [`createdDateTime ge ${timeLiteral(parts.run.since!)}`, ...(await onlyThese(parts))])
  // when it was decided is a question of its own, and the start for that asks it
  return { requests: (await told(parts, rows.map((row) => ({ row, at: null })))).map(({ finishedAt: _, ...one }) => one) }
}
const finishedRequests: AppFunction = async (parts) => {
  const since = parts.run.since!
  const rows = (await absencesWhere(parts, [`lastModifiedDateTime ge ${timeLiteral(since)}`, "approvalStatus in 'APPROVED','REJECTED','CANCELLED'", ...(await onlyThese(parts))]))
  // a workflow that is not among them was decided before, and the absence has changed for another reason
  const workflows = rows.some((row) => workflowOf(row) !== null) ? await allOf(parts, { set: 'WfRequest', select: ['wfRequestId', 'lastModifiedDateTime'], filter: [`lastModifiedDateTime ge ${timeLiteral(since)}`] }, 'workflows') : []
  const byId = new Map(workflows.map((one) => [String(one.wfRequestId), one]))
  const decided = rows.flatMap((row) => {
    const id = workflowOf(row)
    if (id !== null && !byId.has(id)) return []
    const at = decidedAt(row, id === null ? undefined : byId.get(id))
    return at !== null && Date.parse(at) >= Date.parse(since) ? [{ row, at }] : []
  })
  return { requests: await told(parts, decided) }
}

export const CHOICES: ChoicesOf = { type: async (parts) => nameOrNumber(await kindsThere(parts)) }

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
  'started-requests': startedRequests,
  'finished-requests': finishedRequests,
}
