/**
 * What people have to do and what they know: notes, tasks, events, and which contact belongs to which company beside their own.
 *
 * - https://developer.salesforce.com/docs/atlas.en-us.object_reference.meta/object_reference/sforce_api_objects_task.htm
 * - https://developer.salesforce.com/docs/atlas.en-us.object_reference.meta/object_reference/sforce_api_objects_event.htm
 * - https://developer.salesforce.com/docs/atlas.en-us.object_reference.meta/object_reference/sforce_api_objects_contentnote.htm
 * - https://developer.salesforce.com/docs/atlas.en-us.object_reference.meta/object_reference/sforce_api_objects_accountcontactrelation.htm
 */
import { asText } from '../../calls/html.ts'
import { BadInput, NotDone } from '../../calls/fill.ts'
import type { Json, JsonObject } from '../../json.ts'
import { inAnswer, isText, squeezed } from '../common.ts'
import type { AppFunction, FunctionParts, Prepare, PrepareParts } from '../index.ts'
import { base64Of } from '../files.ts'
import { kindOfId } from './kinds.ts'
import { kindOfPerson } from './people.ts'
import { among, asked, changed, changes, deleted, found, idOf, isDay, type Kind, like, listOf, made, moment, OWNER, quoted, read, rowsOf, saidIn, seenOf, TIMES } from './records.ts'

const NAMED = { personName: { by: 'WhoId', path: 'Who.Name' }, aboutName: { by: 'WhatId', path: 'What.Name' }, ...OWNER }
/** "If the WhoId refers to a lead, the WhatId has to be empty": Salesforce says so with words that nobody understands. */
export function besideLead({ person, about }: JsonObject): void {
  if (isText(person) && isText(about) && kindOfPerson(idOf(person, 'person'), 'person') === 'Lead') throw new BadInput('With a lead there can be no other record in Salesforce. Leave "about" out, or take the contact.')
}
const day = (value: Json | undefined, what: string): string => {
  if (typeof value !== 'string' || !isDay(value)) throw new BadInput(`"${what}" has to be a day, such as "2027-03-31".`)
  return value
}

// ── Tasks ───────────────────────────────────────────────────────────────────────────────────

export const TASK: Kind = {
  one: 'task', object: 'Task', words: 'Subject', fixed: ['type', 'isDone', 'doneAt', 'madeAt', 'changedAt'],
  fields: { title: 'Subject', text: 'Description', status: 'Status', priority: 'Priority', dueOn: 'ActivityDate', person: 'WhoId', about: 'WhatId', type: 'TaskSubtype', isDone: 'IsClosed', doneAt: 'CompletedDateTime', owner: 'OwnerId', ...TIMES },
  linked: NAMED,
  span: ({ dueFrom, dueUntil }) => [...(isText(dueFrom) ? [`ActivityDate >= ${day(dueFrom, 'dueFrom')}`] : []), ...(isText(dueUntil) ? [`ActivityDate <= ${day(dueUntil, 'dueUntil')}`] : [])],
}
/** Which state says that a task is done, each company has set up itself. */
export async function stateDone(parts: Pick<PrepareParts, 'ask'>, wanted?: Json): Promise<string> {
  const states = (await rowsOf(parts, 'SELECT ApiName FROM TaskStatus WHERE IsClosed = true ORDER BY SortOrder ASC')).flatMap(({ ApiName }) => (isText(ApiName) ? [ApiName] : []))
  if (states.length === 0) throw new BadInput('Salesforce has no state here that says that a task is done.')
  if (wanted === undefined) return states[0]!
  if (!states.includes(String(wanted))) throw new BadInput(`A task that is done has one of these states: ${states.map((one) => `"${one}"`).join(', ')}.`)
  return String(wanted)
}
/** The answer has the state before, so that the task can be opened again. */
const finishTask: AppFunction = async (parts) => {
  const { input, ask, known, writeDown } = parts
  const task = (await read(TASK)({ ...parts, own: [] })) as JsonObject
  const id = inAnswer(task.Id, 'the number of the task')
  const status = await stateDone(parts, input.status)
  const before = isText(known?.status) ? known.status : String(inAnswer(task.Status, 'the state of the task'))
  if (task.IsClosed === true) return { task: id, status: before, wasDone: known === null }
  if (known === null) await writeDown({ status: before })
  await ask({ method: 'PATCH', path: '/sobjects/Task/{id}', body: { Status: '${input.status}' } }, { id, status }, { mayRepeat: true })
  return { task: id, status: before, wasDone: false }
}
const changeTask: Prepare = (parts) => { besideLead(parts.input); return changes(TASK, parts) }

// ── Events ──────────────────────────────────────────────────────────────────────────────────

/** The day of a time in its own zone. One moment before midnight is the day before. */
function dayOf(time: string, less = 0): string {
  const zone = /([+-])(\d\d):?(\d\d)$/.exec(time)
  const minutes = zone ? Number(`${zone[1]}1`) * (Number(zone[2]) * 60 + Number(zone[3])) : 0
  return new Date(Date.parse(time) + minutes * 60_000 - less).toISOString().slice(0, 10)
}
const either = (all: string[]): string => `(${all.join(' OR ')})`
export const EVENT: Kind = {
  one: 'event', object: 'Event', words: 'Subject', fixed: ['madeAt', 'changedAt'],
  fields: { title: 'Subject', text: 'Description', place: 'Location', startsAt: 'StartDateTime', endsAt: 'EndDateTime', minutes: 'DurationInMinutes', isAllDay: 'IsAllDayEvent', showAs: 'ShowAs', isPrivate: 'IsPrivate', person: 'WhoId', about: 'WhatId', owner: 'OwnerId', ...TIMES },
  linked: NAMED,
  // all that is on in this time, also what has begun before it. A whole day has no zone, and stands there with midnight of UTC
  span({ from, until }) {
    const [starts, ends] = [isText(from) ? moment(from, 'from') : null, isText(until) ? moment(until, 'until') : null]
    if (starts !== null && ends !== null && Date.parse(ends) <= Date.parse(starts)) throw new BadInput('"until" has to be after "from".')
    return [
      ...(starts === null ? [] : [either([`(IsAllDayEvent = false AND (StartDateTime >= ${starts} OR EndDateTime > ${starts}))`, `(IsAllDayEvent = true AND EndDateTime >= ${dayOf(String(from))}T00:00:00Z)`])]),
      ...(ends === null ? [] : [either([`(IsAllDayEvent = false AND StartDateTime < ${ends})`, `(IsAllDayEvent = true AND StartDateTime <= ${dayOf(String(until), 1)}T00:00:00Z)`])]),
    ]
  },
}
const DAY_MS = 86_400_000
const written = (ms: number): string => new Date(ms).toISOString().replace('.000Z', 'Z')
/** An event has two times, or whole days: their number stands in its length, "1440" for one. */
const inTimes = (row: JsonObject): JsonObject => {
  const { StartDateTime: starts, DurationInMinutes: minutes, IsAllDayEvent: isAllDay } = row
  if (isAllDay !== true || !isText(starts)) return { ...row, StartsOn: null, EndsOn: null }
  const days = Math.max(1, Math.round(Number(minutes ?? 1_440) / 1_440))
  return { ...row, StartDateTime: null, EndDateTime: null, StartsOn: starts.slice(0, 10), EndsOn: written(Date.parse(starts) + (days - 1) * DAY_MS).slice(0, 10) }
}
const findEvents: AppFunction = async (parts) => ({ found: ((await found(EVENT)(parts)) as { found: JsonObject[] }).found.map(inTimes) })
const readEvent: AppFunction = async (parts) => inTimes((await read(EVENT)(parts)) as JsonObject)

interface When { startsAt?: string; endsAt?: string; minutes?: number; isAllDay?: boolean }
/** What the input says about the time, in the fields that Salesforce has for it. `there`: an event that is to be moved keeps its length. */
function timesOf({ startsAt, endsAt, startsOn, endsOn }: JsonObject, there: JsonObject | null): When {
  const [isTimed, isWhole] = [startsAt !== undefined || endsAt !== undefined, startsOn !== undefined || endsOn !== undefined]
  if (isTimed && isWhole) throw new BadInput('An event has either times ("startsAt", "endsAt") or whole days ("startsOn", "endsOn").')
  if (!isTimed && !isWhole) {
    if (there === null) throw new BadInput('Say when it is: "startsAt" and "endsAt", or "startsOn" for a whole day.')
    return {}
  }
  const was = there && (there.IsAllDayEvent === true) === isWhole ? { starts: Date.parse(String(there.StartDateTime)), length: Number(there.DurationInMinutes ?? 0) * 60_000 } : null
  const at = (value: Json | undefined, what: string): number | null => (value === undefined ? null : isWhole ? Date.parse(`${day(value, what)}T00:00:00Z`) : Date.parse(moment(String(value), what)))
  const [starts, ends] = isWhole ? [at(startsOn, 'startsOn'), at(endsOn, 'endsOn')] : [at(startsAt, 'startsAt'), at(endsAt, 'endsAt')]
  const begins = starts ?? was?.starts
  if (begins === undefined) throw new BadInput(`Say in "${isWhole ? 'startsOn' : 'startsAt'}" when it begins.`)
  // the last day belongs to it
  const finishes = (isWhole && ends !== null ? ends + DAY_MS : ends) ?? (was ? begins + was.length : isWhole ? begins + DAY_MS : null)
  if (finishes === null) throw new BadInput('Say in "endsAt" when it ends.')
  if (finishes < begins || (isWhole && finishes === begins)) throw new BadInput('The event ends before it begins.')
  if (finishes - begins > 14 * DAY_MS) throw new BadInput('An event in Salesforce is 14 days long at the most.')
  return { startsAt: written(begins), ...(isWhole ? { minutes: (finishes - begins) / 60_000 } : { endsAt: written(finishes) }), isAllDay: isWhole }
}
/** Our words for the time and those of Salesforce say the same. */
function onlyOnce(input: JsonObject): void {
  const { more, startsAt, endsAt, startsOn, endsOn, ...others } = input
  saidIn(EVENT, { ...others, more: more ?? {} })
  const ours: JsonObject = { ...(startsAt !== undefined && { startsAt }), ...(endsAt !== undefined && { endsAt }), ...(startsOn !== undefined && { startsOn }), ...(endsOn !== undefined && { endsOn }) }
  const theirs = Object.keys((more ?? {}) as JsonObject)
  for (const [one, there] of [['startsAt', 'StartDateTime'], ['endsAt', 'EndDateTime'], ['startsOn', 'StartDateTime'], ['endsOn', 'EndDateTime']] as const) if (ours[one] !== undefined && theirs.includes(there)) throw new BadInput(`"${there}" stands in the input twice.`)
}
const makeEvent: Prepare = async (parts) => {
  onlyOnce(parts.input)
  const { startsAt: _starts, endsAt: _ends, startsOn: _on, endsOn: _until, ...others } = parts.input
  besideLead(others)
  return made(EVENT)({ ...parts, input: { ...others, ...timesOf(parts.input, null) } })
}
const changeEvent = async (parts: PrepareParts): Promise<PrepareParts> => {
  onlyOnce(parts.input)
  const { startsAt, endsAt, startsOn, endsOn, ...others } = parts.input
  besideLead(others)
  const isMoved = [startsAt, endsAt, startsOn, endsOn].some((one) => one !== undefined)
  const [there = null] = isMoved ? await rowsOf(parts, `SELECT Id, StartDateTime, DurationInMinutes, IsAllDayEvent FROM Event WHERE Id = ${quoted(idOf(others.event, 'event'))}`) : []
  return { ...parts, input: { ...others, ...timesOf(parts.input, there ?? {}) } as JsonObject }
}

// ── Notes ───────────────────────────────────────────────────────────────────────────────────

/** The columns of a kind that an administrator has to turn on first. Turned off, Salesforce has no such kind, and says nothing about a setting. */
async function columnsOf(parts: PrepareParts, object: string, names: readonly string[], without: string): Promise<string[]> {
  try {
    return await seenOf(parts as FunctionParts, object, names)
  } catch (error) {
    if (error instanceof BadInput) throw new BadInput(without)
    throw error
  }
}
const OF_NOTE = ['Id', 'Title', 'TextPreview', 'ContentSize', 'OwnerId', 'CreatedDate', 'LastModifiedDate']
const noteColumns = async (parts: PrepareParts): Promise<string[]> => [...(await columnsOf(parts, 'ContentNote', OF_NOTE, 'This Salesforce has no notes, or the account of the connection may not see them. An administrator there turns them on: "Notes Settings", "Enable Notes".')), 'Owner.Name']
/** A record has 2,000 of them at the most that anybody looks at, and one question takes the numbers of so many. */
const MOST_NOTES = 200
/** Salesforce says itself whether a record is there. Without this, "no notes" would also stand for a wrong number. */
async function mustBeThere(parts: Pick<PrepareParts, 'ask'>, id: string): Promise<void> {
  const kind = await kindOfId(parts, id)
  if (kind === undefined) throw new BadInput(`${id} is the number of nothing that Salesforce knows here.`)
  await parts.ask({ method: 'GET', path: '/sobjects/{kind}/{id}', query: { fields: 'Id' } }, { kind, id })
}
const findNotes: AppFunction = async (parts) => {
  const { input, limit } = parts
  const words = isText(input.words) ? input.words.trim().split(/\s+/).slice(0, 20) : []
  if (input.about === undefined && words.length === 0 && !isText(input.changedSince)) throw new BadInput('Say what to look for: "about", "words" or "changedSince".')
  const columns = await noteColumns(parts)
  const where = [...words.map((word) => `(Title LIKE ${like(word)} OR TextPreview LIKE ${like(word)})`), ...(isText(input.changedSince) ? [`LastModifiedDate >= ${moment(input.changedSince, 'changedSince')}`] : [])]
  if (input.about !== undefined) {
    const about = idOf(input.about, 'about')
    const links = await rowsOf(parts, `SELECT ContentDocumentId FROM ContentDocumentLink WHERE LinkedEntityId = ${quoted(about)} AND ContentDocument.FileType = 'SNOTE' ORDER BY SystemModstamp DESC LIMIT ${MOST_NOTES + 1}`)
    if (links.length > MOST_NOTES) parts.note(`This record has more than ${MOST_NOTES} notes, and only the newest ${MOST_NOTES} were looked at.`)
    if (links.length === 0) { await mustBeThere(parts, about); return { found: [] } }
    where.push(among('Id', links.slice(0, MOST_NOTES).map(({ ContentDocumentId: id }) => String(inAnswer(id, 'the number of a note')))))
  }
  return { found: await rowsOf(parts, asked(columns, 'ContentNote', where, ` ORDER BY LastModifiedDate DESC, Id ASC LIMIT ${limit + 1}`)) }
}
async function noteAt(parts: FunctionParts): Promise<JsonObject> {
  const id = idOf(parts.input.note, 'note')
  const [row] = await rowsOf(parts, asked(await noteColumns(parts), 'ContentNote', [`Id = ${quoted(id)}`], ''))
  if (row) return { ...row, Id: row.Id ?? id }
  await parts.ask({ method: 'GET', path: '/sobjects/ContentNote/{id}', query: { fields: 'Id' } }, { id })
  throw new TypeError('a note that is there and cannot be found')
}
/** Salesforce takes 50 MB. More than this is no note that anybody reads, and an answer could not hold it. */
const MOST_NOTE_BYTES = 1_000_000
async function pageAt({ ask }: Pick<FunctionParts, 'ask'>, note: string): Promise<string> {
  const { file } = await ask({ method: 'GET', path: '/sobjects/ContentNote/{note}/Content' }, { note }, { asFile: MOST_NOTE_BYTES })
  if (!file) throw new TypeError('no text')
  return new TextDecoder().decode(file.bytes)
}
const readNote: AppFunction = async (parts) => {
  const row = await noteAt(parts)
  const links = await rowsOf(parts, `SELECT LinkedEntityId, LinkedEntity.Name, LinkedEntity.Type FROM ContentDocumentLink WHERE ContentDocumentId = ${quoted(String(row.Id))}`)
  // whoever has written it is linked too, and is nothing that the note is about
  const about = links.map(({ LinkedEntityId: record, LinkedEntity: linked }) => ({ record: String(record ?? ''), name: ((linked as JsonObject | null)?.Name ?? null) as string | null, kind: ((linked as JsonObject | null)?.Type ?? null) as string | null })).filter(({ record }) => record !== '' && !record.startsWith('005'))
  return { ...row, text: asText(await pageAt(parts, String(row.Id))), about }
}
const escaped = (text: string): string => text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;').replaceAll("'", '&#39;')
/** "If the input contains … new lines, we automatically strip them out": each line is a paragraph. */
const pageOf = (text: string): string => text.split(/\r?\n/).map((line) => `<p>${line.trim() === '' ? '<br>' : escaped(line)}</p>`).join('')
const inBase64 = (page: string): string => base64Of(new TextEncoder().encode(page))

const makeNote: AppFunction = async (parts) => {
  const { input, ask, writeDown } = parts
  const about = idOf(input.about, 'about')
  if (parts.known === null) {
    await noteColumns(parts)
    await mustBeThere(parts, about)
    await writeDown({ isBegun: true })
  }
  // until it stands at the record, only whoever has written it can find it
  const { value } = await ask({ method: 'POST', path: '/ui-api/records', headers: { 'Idempotency-Key': '${run.uuid4}' }, body: { apiName: 'ContentNote', fields: { Title: '${input.title}', Content: '${input.page}' } } }, { title: String(input.title).trim(), page: inBase64(pageOf(String(input.text))) }, { prepares: true, mayRepeat: true })
  const note = idOf((value as JsonObject).id, 'id')
  const links = await rowsOf(parts, `SELECT Id FROM ContentDocumentLink WHERE ContentDocumentId = ${quoted(note)} AND LinkedEntityId = ${quoted(about)}`)
  // "Inferred permission. The user's permission is determined by the related record."
  if (links.length === 0) {
    const { status, value: said } = await ask({ method: 'POST', path: '/sobjects/ContentDocumentLink', body: { ContentDocumentId: '${input.note}', LinkedEntityId: '${input.about}', ShareType: 'I', Visibility: 'InternalUsers' } }, { note, about }, { takes: [400, 403] })
    if (status >= 400) {
      await ask({ method: 'DELETE', path: '/sobjects/ContentNote/{note}' }, { note }, { takes: [404], prepares: true, mayRepeat: true }).catch(() => parts.note('The note itself stays with the account of the connection, at no record.'))
      throw new NotDone(`Salesforce does not let this note stand at the record. It says: ${String((said as JsonObject[] | undefined)?.[0]?.message ?? 'nothing')}`)
    }
  }
  return { note }
}
/**
 * The answer has what stood there before, and only what was changed. The text with its looks is what `put-note-back` writes.
 * `page`: the text as it is written there, for this one.
 */
const changeNote: AppFunction = async (parts) => {
  const { input, ask, known, writeDown } = parts
  const title = isText(input.title) ? input.title.trim() : null
  const page = isText(input.page) ? input.page : isText(input.text) ? pageOf(input.text) : null
  if (title === null && page === null) throw new BadInput('Say what to change: the title, the text, or both.')
  const row = await noteAt(parts)
  const id = String(row.Id)
  const now = { title: String(row.Title ?? ''), page: page === null ? '' : await pageAt(parts, id) }
  const before = (known?.before as JsonObject | undefined) ?? { ...(title !== null && { title: now.title }), ...(page !== null && { page: now.page }) }
  const isSame = page === null || page === now.page || (input.page === undefined && squeezed(asText(page)) === squeezed(asText(now.page)))
  const fields = { ...(title !== null && title !== now.title && { Title: title }), ...(!isSame && { Content: inBase64(page) }) }
  if (Object.keys(fields).length > 0) {
    if (known === null) await writeDown({ before }, 'before')
    await ask({ method: 'PATCH', path: '/sobjects/ContentNote/{id}', body: '${input.fields}' }, { id, fields }, { mayRepeat: true })
  }
  return { note: id, ...before, ...(isText(before.page) && { text: asText(before.page) }) }
}

// ── Contacts of several companies ───────────────────────────────────────────────────────────

const RELATION = ['Id', 'AccountId', 'ContactId', 'Roles', 'IsActive', 'IsDirect', 'StartDate', 'EndDate']
async function relationsWhere(parts: PrepareParts, where: string[], more = ''): Promise<JsonObject[]> {
  const columns = await columnsOf(parts, 'AccountContactRelation', RELATION, 'In this Salesforce a contact belongs to one company only. An administrator there can allow more: "Account Settings", "Contacts to Multiple Accounts".')
  const rows = await rowsOf(parts, asked([...columns, 'Account.Name', 'Contact.Name'], 'AccountContactRelation', where, ` ORDER BY IsDirect DESC, CreatedDate ASC, Id ASC${more}`))
  return rows.map((row) => ({ ...row, Roles: isText(row.Roles) ? row.Roles.split(';') : [] }))
}
const listRelations: AppFunction = async (parts) => {
  const { contact, company } = parts.input
  if (contact === undefined && company === undefined) throw new BadInput('Say whose: "contact", "company", or both.')
  const where = [...(contact === undefined ? [] : [`ContactId = ${quoted(idOf(contact, 'contact'))}`]), ...(company === undefined ? [] : [`AccountId = ${quoted(idOf(company, 'company'))}`])]
  const all = await relationsWhere(parts, where, ` LIMIT ${parts.limit + 1}`)
  if (all.length === 0) for (const [one, value] of Object.entries({ contact, company })) if (value !== undefined) await mustBeThere(parts, idOf(value, one))
  return { found: all }
}
const join: AppFunction = async (parts) => {
  const { input, ask, known, writeDown } = parts
  const [contact, company] = [idOf(input.contact, 'contact'), idOf(input.company, 'company')]
  if (isText(input.startsOn) && isText(input.endsOn) && day(input.endsOn, 'endsOn') < day(input.startsOn, 'startsOn')) throw new BadInput('"endsOn" is before "startsOn".')
  if (known === null) {
    const [there] = await relationsWhere(parts, [`ContactId = ${quoted(contact)}`, `AccountId = ${quoted(company)}`])
    if (there) throw new BadInput(there.IsDirect === true ? 'This is the company that the contact belongs to anyway.' : `They belong together already: ${String(there.Id)}.`)
    await writeDown({ isBegun: true })
  }
  const roles = listOf<string>(input.roles)
  const fields = { ContactId: contact, AccountId: company, ...(roles.length > 0 && { Roles: roles.join(';') }), ...(isText(input.startsOn) && { StartDate: input.startsOn }), ...(isText(input.endsOn) && { EndDate: input.endsOn }) }
  const { value } = await ask({ method: 'POST', path: '/ui-api/records', headers: { 'Idempotency-Key': '${run.uuid4}' }, body: { apiName: 'AccountContactRelation', fields: '${input.fields}' } }, { fields }, { mayRepeat: true })
  return { relation: idOf((value as JsonObject).id, 'id') }
}
/** The company to which a contact belongs anyway stands at the contact itself, and is changed there. */
const separate: AppFunction = async (parts) => {
  const relation = idOf(parts.input.relation, 'relation')
  const [row] = await relationsWhere(parts, [`Id = ${quoted(relation)}`])
  if (row?.IsDirect === true) throw new BadInput('This is the company that the contact belongs to. "change-contact" gives them another one.')
  await parts.ask({ method: 'DELETE', path: '/sobjects/AccountContactRelation/{relation}' }, { relation })
  return {}
}

export const PREPARE: Readonly<Record<string, Prepare>> = {
  'change-task': changeTask, 'make-event': makeEvent, 'change-event': async (parts) => changes(EVENT, await changeEvent(parts)),
}
export const RUN: Readonly<Record<string, AppFunction>> = {
  'find-tasks': found(TASK), 'read-task': read(TASK), 'changed-task': changed(TASK), 'finish-task': finishTask,
  'find-events': findEvents, 'read-event': readEvent, 'changed-event': async (parts) => changed(EVENT)({ ...parts, ...(await changeEvent(parts)) }), 'deleted-event': deleted('Event', 'event'),
  'find-notes': findNotes, 'read-note': readNote, 'make-note': makeNote, 'change-note': changeNote, 'put-note-back': changeNote, 'deleted-note': deleted('ContentNote', 'note'),
  'list-relations': listRelations, 'join-contact-and-company': join, 'separate-contact-and-company': separate, 'deleted-relation': deleted('AccountContactRelation', 'relation'),
}
