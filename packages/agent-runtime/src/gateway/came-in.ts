/**
 * The cancellation came on 30 November, and it is booked for 2 December (#2215, docs/agents/came-in.md). A period counts from the day on which something was
 * with the company, and an agent writes the day on which it works. Here the day in a field or in a sentence is held against the days on which something of this
 * case came in, as its start and the systems say them. An agent hears the right one first. When it stays with the other one, a person decides.
 */
import { dayWritten, isDayOfReceipt, isOfGoods, namesDay, saidToHaveCome, saidTooLate } from '@nexgile/agent-spec/came-in'
import { passedOn } from '@nexgile/agent-spec/passed-on'
import type { DataSchema } from '@nexgile/agent-spec/schema'
import { textsOfInput } from '@nexgile/agent-spec/unfinished'
import { signsIn } from '../content-checks/signs.ts'
import type { Approvals, CameIn, Json, JsonObject, Refusal, RunScope, SeenThrough } from '../contracts/index.ts'
import { isLetter, isOurs } from '../person-requests/letters.ts'
import { colleaguesIn } from '../people/ours.ts'
import { openRow, readCaseKey, type RuntimeKeys } from '../record/index.ts'
import { getRun, listEventsOfFamily, type RunRow, startOfRun, type Store } from '../store/index.ts'
import { heardBefore } from './heard.ts'
import { goesOut } from './of-others.ts'
import type { PreparedAction } from './release.ts'
import type { Said, SaidAmounts } from './said-amounts.ts'
import { dayIn, saidByPeople } from './taken.ts'

export const CAME_EARLIER: Refusal = 'came_earlier'
const MOST_SAID = 5
const MOST_DAYS = 3
/** So many runs above one another are looked at. */
const MOST_ABOVE = 20
/** Somebody who sends us each letter at once is no later than this. What is in a list that goes out once in a night came in when the letter itself says it. */
const AT_ONCE_MS = 3_600_000

export interface CameInParts {
  store: Store
  keys: RuntimeKeys
  approvals: Pick<Approvals, 'get'>
  said: Pick<SaidAmounts, 'each'>
}
export interface CameInAsked {
  scope: RunScope
  requestKey: string
  tool: Pick<PreparedAction, 'id' | 'title' | 'input' | 'action'>
  /** With the signs of what is hidden. */
  input: JsonObject
  /** The fields in which something stands that a model has given. Left out: an agent asks, and has written all of it. */
  fields?: readonly string[]
  /** On what the action rests. */
  observationIds: readonly string[]
  timeZone: string
  now: Date
  /** When the run began: an agent can have counted from there as well as from today. */
  startedAt: string
  /** Whether a read was made with the access of this person. */
  isTheirs: (read: SeenThrough, forPerson: string | null) => boolean
  /** A person was asked about this very action, and their word is looked for after this. */
  isAnswered: boolean
}
export interface CameInFit {
  shown: CameIn
  /** It says another day than the one on which something came in, and not only that it was too late. */
  asks: boolean
  /** The agent has been told so in this run. */
  isHeard: boolean
}

export class DaysOfReceipt {
  constructor(private readonly parts: CameInParts) {}

  /** Null: no day in it says when something came in, or it is the right one, or nobody knows. */
  async look(asked: CameInAsked): Promise<CameInFit | null> {
    const { scope, requestKey, tool, input, fields, timeZone, now, startedAt, isAnswered } = asked
    const isOfModel = (path: string): boolean => fields === undefined || fields.includes(path.split('/')[1] ?? '')
    const today = dayIn(now.toISOString(), timeZone)
    const texts = textsOfInput({ id: tool.id, title: tool.title, description: tool.action.description }, tool.input, input).texts.filter(({ path, isTemplate }) => !isTemplate && isOfModel(path))
    const inFields = isOfGoods(`${tool.id} ${tool.title}`) ? [] : daysOfReceipt(tool.input, input, timeZone).filter(({ path }) => isOfModel(path))
    // a day that the area hides from its models stands there as another one
    const inTexts = texts.flatMap(({ path, text }) => saidToHaveCome(text, today).flatMap(({ written, day }) => (signsIn(written).length > 0 ? [] : [{ path, written, day }])))
    const late = goesOut(tool, input) ? texts.flatMap(({ text }) => saidTooLate(text).map(({ written }) => ({ written, text }))) : []
    if (inFields.length + inTexts.length + late.length === 0) return null

    const known = await this.known(asked, today)
    const came = [...known.came.keys()].sort()
    const first = came[0]
    // of a mailbox that somebody has read through nobody knows which mail is meant
    if (first === undefined || came.length > MOST_DAYS) return null
    // whoever works on it today takes today for it, and a record that was made for it today has the same day
    const isOfWork = (day: string): boolean => day === today || day === dayIn(startedAt, timeZone)
    const given = isAnswered ? new Set<string>() : (await saidByPeople(this.parts, scope)).values
    const says = [...inFields, ...inTexts].filter(({ day, written }) => !known.came.has(day) && !known.byUs.has(day) && !(isOfWork(day) ? known.onDay : known.named)(day) && !given.has(day) && !(written !== null && [...given].some((text) => text.includes(written))))
    // whoever reads the day in the letter can count for themselves
    const lates = first < today && !came.includes(today) ? late.filter(({ text }) => !came.some((day) => namesDay(text, day))) : []
    if (says.length + lates.length === 0) return null
    const isHeard = !isAnswered && (await heardBefore(this.parts, { scope, requestKey }, CAME_EARLIER)).length > 0
    if (says.length === 0 && isHeard) return null
    return {
      shown: { says: says.slice(0, MOST_SAID), late: lates.slice(0, MOST_SAID).map(({ written }) => written), came: came.filter((day) => known.came.get(day) === false) },
      asks: says.length > 0, isHeard,
    }
  }

  private async known(asked: CameInAsked, today: string): Promise<Known> {
    const { scope, observationIds, timeZone, isTheirs } = asked
    const came = new Map<string, boolean>()
    const add = (days: Iterable<string>, isHidden = false): void => {
      for (const day of days) if (day <= today) came.set(day, isHidden && came.get(day) !== false)
    }
    const { starts, later } = await this.arrivals(scope)
    const all = await this.parts.said.each(scope, observationIds)
    const isColleague = await colleaguesIn(this.parts.store, scope.areaId, [...starts.map(({ input }) => input), ...later.map(({ input }) => input), ...all.map(({ value }) => value)])
    const how = { timeZone, today, isColleague }
    // the mail that this run is about says more than the night in which a run above it has read the mailbox
    add(starts.map((one) => daysOfStart(one, how)).find((days) => days.length > 0) ?? [])
    for (const one of later) add(daysOfStart(one, how))
    const byUs = new Set<string>()
    const systems: Json[] = []
    const inSystems: Array<Arrival & { isHidden: boolean }> = []
    for (const one of all) {
      const { by, value, texts, read, at, isOutside } = one
      if (by === 'person' || (by === 'answer' && !isOutside)) {
        for (const text of value === undefined ? texts : stringsIn(value)) for (const day of sayOfUs(text, at === undefined ? today : dayIn(at.toISOString(), timeZone))) byUs.add(day)
      } else if (by === 'answer' && at !== undefined) add([dayIn(at.toISOString(), timeZone)])
      else if (by === 'rule' && value !== undefined) for (const text of stringsIn(value)) for (const day of daysOfValue(text, timeZone, today)) byUs.add(day)
      else if (by === 'system' && value !== undefined && read) {
        if (read.tool.kind !== 'action') inSystems.push(...arrivalsIn(value, how).map((arrival) => ({ ...arrival, isHidden: isTheirs(read.tool, read.forPerson) })))
        systems.push(value)
      }
    }
    // whoever does something with the contract 4711 means the letter about that one
    const given = new Set(namesIn(asked.input))
    const meant = inSystems.filter(({ names }) => names.some((name) => given.has(name)))
    for (const { day, isHidden } of meant.length > 0 ? meant : came.size > 0 ? [] : inSystems) add([day], isHidden)
    return { came, byUs, named: (day) => all.some((one) => one.by !== 'agent' && namedIn(one, day, timeZone)), onDay: (day) => systems.some((value) => saysOfItself(value, day, how)) }
  }

  /**
   * With what this run and those above it have begun, this one first, and what came for the case later. What a person, a schedule or another workflow has
   * started came in at a time that this does not say. A run that repeats another one is of the day of the first one.
   */
  private async arrivals(scope: RunScope): Promise<{ starts: Start[]; later: Start[] }> {
    const { store, keys } = this.parts
    const { areaId, runId } = scope
    const { runs, key, events } = await store.inArea(areaId, async (tx) => {
      const { events } = await listEventsOfFamily(tx, runId, ['case.came_again'])
      const runs = []
      for (let id: string | null = runId; id !== null && runs.length < MOST_ABOVE; ) {
        const run: RunRow | null = await getRun(tx, id)
        if (!run) break
        id = run.parentRunId ?? run.repeats?.runId ?? null
        runs.push({ input: run.input, at: id === null && isOfOthers(run.startedBy.kind) ? run.createdAt : null, happenedAt: id === null ? ((await startOfRun(tx, run.id))?.happenedAt ?? null) : null })
      }
      return { runs, key: await readCaseKey(keys, tx, scope), events }
    }, 'gateway.came-in')
    const starts: Start[] = []
    for (const { input, at, happenedAt } of runs) starts.push({ input: await store.load(areaId, input), at: happenedAt ?? at, isSure: happenedAt !== null })
    const later: Start[] = []
    for (const row of events) {
      const { event } = await openRow(store, { areaId, caseId: row.caseId, runId: row.runId }, row, key)
      if (event.type === 'case.came_again') later.push({ input: event.input, at: isOfOthers(event.startedBy.kind) ? row.at : null, isSure: false })
    }
    return { starts, later }
  }
}

/** With what something has begun, and when that was. `isSure`: a system says when it came in over there. */
interface Start {
  input: Json
  at: Date | null
  isSure: boolean
}

interface Known {
  /** The days on which something of the case came in. True: that was read with the access of a person, and only they may see it. */
  came: ReadonlyMap<string, boolean>
  /** What a colleague or a rule says. */
  byUs: ReadonlySet<string>
  /** Whether this day stands anywhere in the case. */
  named: (day: string) => boolean
  /** Whether a system says that something happened there on this day, besides that it was written down. */
  onDay: (day: string) => boolean
}

const isOfOthers = (kind: string): boolean => kind === 'event' || kind === 'api'

/** When that came in with which a run has begun: as it says itself, as the system says from which it was fetched, or when it was here. */
function daysOfStart({ input, at, isSure }: Start, how: HowDaysAreRead): string[] {
  const { timeZone } = how
  const said = arrivalsIn(input, how)
  const received = said.filter(({ isReceived }) => isReceived).map(({ day }) => day)
  if (received.length > 0) return received
  const here = at === null ? [] : [dayIn(at.toISOString(), timeZone)]
  if (isSure) return here
  // a program that only opens the door, such as an agent of another platform, brings nothing that could have come in
  if (!stringsIn(input).some((text) => text.trim() !== '')) return []
  const sent = said.flatMap((one) => (one.at === undefined ? [] : [{ day: one.day, at: one.at }]))
  return sent.length === 0 ? here : at !== null && sent.some((one) => Math.abs(at.getTime() - one.at) < AT_ONCE_MS) ? [...sent.map(({ day }) => day), ...here] : sent.map(({ day }) => day)
}

const ISO = /^\d{4}-\d{2}-\d{2}(?:[T ]\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?\s?(?:Z|[+-]\d{2}:?\d{2})?)?$/iu
/** "Mon, 30 Nov 2026 23:50:00 +0100", as it stands in a mail. */
const OF_MAIL = /^(?:\p{L}{3},\s)?\d{1,2}\s\p{L}{3}\s\d{4}\s\d{2}:\d{2}/u
/** What a system calls the time at which a mail or a message was sent. */
const SENT = /^(?:date|time|timestamp|date_?time|(?:sent|posted|submitted|message|internal)_?(?:at|on|date|time|date_?time)?)$/iu
/** A mail or a message, and no order that has a day as well. */
const OF_LETTER = /^(?:subject|from|sender|from_?address|reply_?to|betreff|absender|objet|asunto|oggetto|onderwerp|assunto|temat)$/iu
/** When somebody wrote it down, or when it was read. That says nothing about what happened there. */
const OF_RECORD = /^(?:created|made|opened|entered|registered|added|logged|booked|recorded|updated|modified|changed|edited|fetched|read|checked|exported|generated|printed|now|today|as_?of|current|angelegt|erstellt|erfasst|geaendert|geändert|heute)(?:_?(?:at|on|date|time|am|date_?time))?$|_(?:created|updated|modified)$/iu

interface HowDaysAreRead {
  timeZone: string
  today: string
  /** Whether somebody with this address belongs to the company: what they pass on was here on the day on which it was sent to them. */
  isColleague: (address: string) => boolean
}
interface Arrival {
  day: string
  /** The moment at which it was sent. Left out: only a day stands there. */
  at?: number
  /** Somebody says that it came in then, and not only that it was sent. */
  isReceived: boolean
  /** By what something else can name it, such as the number of the ticket or the address of its sender. */
  names: string[]
}

/** The days in a value on which something came in, as its fields say it: `received_at`, or `date` in a mail. */
function arrivalsIn(value: Json, { timeZone, today, isColleague }: HowDaysAreRead): Arrival[] {
  const found: Arrival[] = []
  const look = (one: Json | undefined, around: string, above: readonly string[]): void => {
    if (Array.isArray(one)) for (const each of one) look(each, around, above)
    if (typeof one !== 'object' || one === null || Array.isArray(one)) return
    // what we have answered came in nowhere
    if (isOurs(one)) return
    const names = [...above, ...namesIn(Object.fromEntries(Object.entries(one).filter(([, each]) => typeof each !== 'object')))]
    const letter = passedOn(one, isColleague)
    if (letter !== null && letter.days.length > 0) {
      found.push(...letter.days.map((day) => ({ day, isReceived: true, names: [...names, letter.from] })))
      return
    }
    const isMail = isLetter(one) || Object.keys(one).some((name) => OF_LETTER.test(name))
    for (const [name, each] of Object.entries(one)) {
      if (typeof each === 'string' && isDayOfReceipt(name, around)) found.push(...daysOfValue(each, timeZone, today).map((day) => ({ day, isReceived: true, names })))
      else if (typeof each === 'string' && isMail && SENT.test(name) && !isOfGoods(around)) {
        const at = momentOf(each)
        if (at !== null) found.push({ day: dayIn(new Date(at).toISOString(), timeZone), at, isReceived: false, names })
      } else look(each, `${around} ${name}`, names)
    }
  }
  look(value, '', [])
  return found
}
/** The numbers and words of a value by which something can be named, and no day, no sentence and nothing as short as "EUR". */
const namesIn = (value: Json): string[] =>
  typeof value === 'number' ? (value >= 1_000 ? [String(value)] : []) : typeof value === 'string' ? (/^(?=.*[\d@])\S{4,200}$/u.test(value.trim()) && !ISO.test(value.trim()) ? [value.trim().toLowerCase()] : []) : typeof value === 'object' && value !== null ? Object.values(value).flatMap(namesIn) : []
/** Null: it is none, or nobody can tell when that was. */
function momentOf(text: string): number | null {
  const value = text.trim()
  const at = (ISO.test(value) && /\d(?:Z|[+-]\d{2}:?\d{2})$/iu.test(value.slice(10))) || OF_MAIL.test(value) ? Date.parse(value) : Number.NaN
  return Number.isNaN(at) ? null : at
}
/** The day that a value of a system is, and none when it is something else. A time without a zone is the one of the place where it was written. */
function daysOfValue(text: string, timeZone: string, today: string): string[] {
  const value = text.trim()
  const at = momentOf(value)
  if (at !== null) return [dayIn(new Date(at).toISOString(), timeZone)]
  if (ISO.test(value)) return [value.slice(0, 10)]
  const day = /\d/u.test(value) ? dayWritten(value, today) : null
  return day === null ? [] : [day]
}

/** The fields of an input that say when something came in, by their name or by their title. */
function daysOfReceipt(schema: DataSchema, value: Json | undefined, timeZone: string, path = '', around = ''): CameIn['says'] {
  if (value === undefined || value === null) return []
  if (schema.type === 'array') return Array.isArray(value) ? value.flatMap((one, at) => daysOfReceipt(schema.items, one, timeZone, `${path}/${at}`, around)) : []
  if (schema.type !== 'object' || typeof value !== 'object' || Array.isArray(value)) return []
  return Object.entries(schema.properties).flatMap(([name, field]): CameIn['says'] => {
    const one = Object.hasOwn(value, name) ? value[name] : undefined
    if (field.type !== 'string') return daysOfReceipt(field, one, timeZone, `${path}/${name}`, `${around} ${name}`)
    if (typeof one !== 'string' || (field.format !== 'date' && field.format !== 'date-time') || !ISO.test(one)) return []
    return isDayOfReceipt(name, around) || (field.title !== undefined && isDayOfReceipt(field.title, `${around} ${name}`)) ? [{ path: `${path}/${name}`, written: null, day: field.format === 'date' ? one : dayIn(one, timeZone) }] : []
  })
}

const stringsIn = (value: Json | undefined): string[] => (typeof value === 'string' ? [value] : typeof value === 'object' && value !== null ? Object.values(value).flatMap(stringsIn) : [])
/** What a colleague says: "The letter came in on 2 December", "2 December", or "yes, that came today". */
function sayOfUs(text: string, saidOn: string): string[] {
  const day = ISO.test(text.trim()) ? text.trim().slice(0, 10) : dayWritten(text, saidOn)
  return day === null ? saidToHaveCome(text, saidOn).map((one) => one.day) : [day]
}
const namedIn = ({ value, texts }: Said, day: string, timeZone: string): boolean =>
  (value === undefined ? texts : stringsIn(value)).some((text) => (ISO.test(text.trim()) ? daysOfValue(text, timeZone, day).includes(day) : namesDay(text, day)))
function saysOfItself(value: Json, day: string, how: HowDaysAreRead, name = ''): boolean {
  if (typeof value === 'string') return !OF_RECORD.test(name) && ISO.test(value.trim()) && daysOfValue(value, how.timeZone, day).includes(day)
  if (typeof value !== 'object' || value === null) return false
  if (Array.isArray(value)) return value.some((one) => saysOfItself(one, day, how, name))
  // on the day of this mail a colleague has passed the letter on, and nothing came in
  return (passedOn(value, how.isColleague)?.days.length ?? 0) === 0 && Object.entries(value).some(([inside, one]) => one !== undefined && saysOfItself(one, day, how, inside))
}

/** What an agent hears before a person is asked. The days are ours: no word of whoever wrote to us stands beside them. */
export function tellCameIn({ says, late, came }: CameIn, today: string): string {
  const days = came.length === 0 ? 'on another day, which you have read with the access of a person' : `on ${came.join(' and on ')}`
  const wrong = says.map(({ path, written, day }) => `- ${written === null ? '' : `“${written}” in `}"${path.slice(1).replaceAll('/', '.')}" says ${day}.`)
  const isLate = late.map((written) => `- “${written}” says that somebody was too late.`)
  return [
    ...[...wrong, ...isLate].map((line, at) => (at < wrong.length + isLate.length - 1 ? line : `${line} What this work is about came in ${days}${isLate.length > 0 ? `, and today is ${today}` : ''}.`)),
    ...(wrong.length > 0 ? ['What came in counts from the day on which it was here, and so does every period. Write that day. When you mean something else that came in on your day, send it again: then a person decides.'] : []),
    ...(isLate.length > 0 ? ['Look whether it was in time on the day on which it came in. When it was too late then as well, write that day too, and send it again.'] : []),
  ].join('\n')
}
/** What the record keeps of it. */
export const detailsOfCameIn = ({ says, came }: CameIn): JsonObject => ({ says: says.map(({ path, day }) => ({ path, day })), came })
